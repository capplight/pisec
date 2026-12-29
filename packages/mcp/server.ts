/**
 * MCP server (stdio transport, JSON-RPC 2.0, newline-delimited) — read-only tools over the archive.
 * Implemented without the SDK to keep the binary small and dependency-free.
 * Spec: https://modelcontextprotocol.io/specification
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Archive, isDamaged } from "../core/src/archive.ts";
import { isCalendarDate } from "../core/src/dates.ts";
import { activeBranch, type OcaConversation, type OcaMessage } from "../core/src/oca.ts";
import { cutMasked, makePiiTransform, resolvePiiMode, type PiiMode } from "../core/src/pii.ts";
import { fmtDate, renderMarkdown, renderPart, sourceName } from "../core/src/render.ts";
import { resolveConversationId } from "../core/src/resolve.ts";
import { markSnippet, search } from "../core/src/search.ts";
import { PISEC_VERSION } from "../core/src/version.ts";

export const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpOptions {
  dataDir: string;
  /** PII filter for tool output; default comes from the archive setting `pii_mcp` (mask). */
  pii?: PiiMode;
}

type Json = Record<string, any>;
export interface RpcRequest { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Json }

export const TOOLS = [
  {
    name: "search_conversations",
    title: "Search past AI conversations",
    description: "Full-text search (Russian and English morphology) over the user's archived conversations with ChatGPT, Claude and other assistants. Returns matching conversations with source, date, snippet and id. Cite the source and date when you use a result.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to search. \"exact phrase\", -exclude, prefix* are supported." },
        source: { type: "string", description: "Only this source, e.g. chatgpt or claude" },
        from: { type: "string", description: "From date, YYYY-MM-DD" },
        to: { type: "string", description: "To date, YYYY-MM-DD (inclusive)" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_conversation",
    title: "Read a conversation",
    description: "Returns a conversation as Markdown (the active branch by default), trimmed to a token budget.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Conversation id from search_conversations" },
        branch: { type: "string", enum: ["active", "all"], default: "active" },
        max_tokens: { type: "integer", minimum: 200, maximum: 50000, default: 4000 },
      },
      required: ["id"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_messages",
    title: "Read messages around a match",
    description: "Returns the messages around one message of a conversation (for example the message_id of a search hit).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Conversation id" },
        around_message_id: { type: "string", description: "Message id to centre on" },
        window: { type: "integer", minimum: 0, maximum: 20, default: 3, description: "Messages before and after" },
      },
      required: ["id", "around_message_id"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "archive_stats",
    title: "Archive overview",
    description: "What is in the archive per source and how fresh it is (last import, newest message).",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

const INSTRUCTIONS =
  "Pisec is the user's local archive of past conversations with AI assistants (ChatGPT, Claude, ...). " +
  "Use search_conversations to find what the user discussed before, then get_messages or get_conversation for details. " +
  "Always cite the source and date of facts taken from the archive. Personal data may be masked as [email], [phone], [card], [api-key].";

const charsForTokens = (t: number) => t * 3;

/** Optional date argument: YYYY-MM-DD or an ISO date-time. */
function dateArg(a: Json, name: string): string | null {
  const v = a[name];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !isCalendarDate(v)) {
    throw new Error(`${name} must be a date like 2024-05-31`);
  }
  return v;
}

/** Integer argument (a number or a numeric string), clamped to the schema range; absent → default. */
function intArg(a: Json, name: string, def: number, min: number, max: number): number {
  const v = a[name];
  if (v === undefined || v === null || v === "") return def;
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return Math.min(Math.max(n, min), max);
}

function daysAgo(iso: string | null): string {
  if (!iso) return "never";
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
}

export class McpServer {
  private _archive: Archive;
  private _missing: boolean;
  /** Set while archive.db exists but cannot be opened as an archive (QA3-2). */
  private _damaged: string | null = null;
  piiMode: PiiMode;
  private transform: (s: string) => string;

  constructor(private readonly o: McpOptions) {
    // A missing archive is not created: Claude gets "the archive is empty" until the first import.
    // QA2-4: every call checks again, so an archive created later (pisec import, the web
    // interface) is picked up without restarting Claude.
    // QA3-1: the real archive is opened read-only. MCP never migrates, never writes and takes no
    // write locks, so it cannot get in the way of an import that is creating the archive right now.
    this._missing = true;
    this._archive = new Archive(o.dataDir, { memory: true });
    this.piiMode = resolvePiiMode(o.pii, null);
    this.transform = makePiiTransform(this.piiMode);
    this.refresh();
  }

  get archive(): Archive { return this._archive; }
  get archiveMissing(): boolean { this.refresh(); return this._missing; }
  get archiveDamaged(): string | null { this.refresh(); return this._damaged; }

  /** Switches from the empty in-memory archive to the real one once it exists, and re-reads the PII setting. */
  private refresh() {
    this._damaged = null;
    const file = join(this.o.dataDir, "archive.db");
    if (this._missing && existsSync(file)) {
      try {
        const real = new Archive(this.o.dataDir, { readonly: true });
        this._archive.close();
        this._archive = real;
        this._missing = false;
      } catch (e) {
        // QA3-2: a damaged file is reported (and not kept open). Anything else, such as an archive
        // another process is creating right now, is tried again on the next call.
        if (isDamaged(e)) this._damaged = `the archive is damaged and cannot be read: ${file} (${(e as Error).message}). Move or delete this file and import the exports again.`;
      }
    }
    // The setting can be changed in the web interface while Claude keeps this server running.
    const mode = resolvePiiMode(this.o.pii, this._archive.getSetting("pii_mcp"));
    if (mode !== this.piiMode) {
      this.piiMode = mode;
      this.transform = makePiiTransform(mode);
    }
  }

  close() {
    this._archive.close();
  }

  /** Handles one JSON-RPC message; returns the response, or null for notifications. */
  handle(msg: RpcRequest): Json | null {
    const isNotification = msg?.id === undefined || msg?.id === null;
    const reply = (result: unknown) => (isNotification ? null : { jsonrpc: "2.0", id: msg.id, result });
    const fail = (code: number, message: string) => (isNotification ? null : { jsonrpc: "2.0", id: msg?.id ?? null, error: { code, message } });
    if (!msg || typeof msg.method !== "string") return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
    try {
      switch (msg.method) {
        case "initialize": {
          const asked = msg.params?.protocolVersion;
          return reply({
            protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "pisec", title: "Pisec - archive of your AI chats", version: PISEC_VERSION },
            instructions: INSTRUCTIONS,
          });
        }
        case "notifications/initialized":
        case "notifications/cancelled":
          return null;
        case "ping":
          return reply({});
        case "tools/list":
          return reply({ tools: TOOLS });
        case "tools/call": {
          const name = msg.params?.name;
          const args = (msg.params?.arguments ?? {}) as Json;
          if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
          try {
            const r = this.run(name, args);
            return reply({ content: [{ type: "text", text: r.masked ? r.text : this.transform(r.text) }], isError: false });
          } catch (e) {
            return reply({ content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true });
          }
        }
        default:
          return fail(-32601, `Method not found: ${msg.method}`);
      }
    } catch (e) {
      return fail(-32603, (e as Error).message);
    }
  }

  /** The tool's text before the response-wide PII pass (get_conversation masks its own text). */
  callTool(name: string, a: Json): string {
    return this.run(name, a).text;
  }

  /** `masked`: the text is final and must not be masked again (QA3-4). */
  private run(name: string, a: Json): { text: string; masked: boolean } {
    this.refresh();
    if (this._damaged) throw new Error(this._damaged);
    if (name === "get_conversation") return { text: this.getConversation(a), masked: true };
    return { text: this.callOther(name, a), masked: false };
  }

  /**
   * QA2-1: mask the whole conversation first, then cut: cutting first can leave half of a value at
   * the boundary that the filter no longer recognises. QA3-4: the cut part is masked once more on
   * its own, and the truncation note is added afterwards, so the note is never taken for a value
   * (a cut right after "password=" used to turn "[truncated: …" into "[secret]").
   */
  private getConversation(a: Json): string {
    const c = this.load(a.id);
    const max = charsForTokens(intArg(a, "max_tokens", 4000, 200, 50000));
    const md = this.transform(renderMarkdown(c, { branches: a.branch === "all" ? "all" : "active", attachmentAvailable: (r) => !!(r && this.archive.blobPath(r)) }));
    if (md.length <= max) return md;
    const cut = cutMasked(md, max);
    return this.transform(cut) + `\n\n[truncated: ${md.length - cut.length} more characters. Use get_messages with a message id to read a specific part.]`;
  }

  private callOther(name: string, a: Json): string {
    switch (name) {
      case "search_conversations": {
        if (typeof a.query !== "string" || !a.query.trim()) throw new Error("query is required");
        const limit = intArg(a, "limit", 10, 1, 50);
        const r = search(this.archive.db, { query: a.query, source: a.source || null, from: dateArg(a, "from"), to: dateArg(a, "to"), limit, transform: this.transform });
        if (!r.hits.length) return `No conversations found for "${a.query}".`;
        const lines = r.hits.map((h, i) =>
          `${i + 1}. [${sourceName(h.source)}, ${fmtDate(h.message_created_at ?? h.conversation_created_at, false)}] ${h.title}\n` +
          `   ${h.in_thinking ? "(found only in the model's thinking) " : ""}${markSnippet(h.snippet)}\n` +
          `   id: ${h.conversation_id}${h.message_id ? ` · message_id: ${h.message_id}` : ""}${h.url ? ` · ${h.url}` : ""}`);
        return `Found ${r.total} conversation(s) for "${a.query}" (showing ${r.hits.length}):\n\n${lines.join("\n\n")}`;
      }
      case "get_messages": {
        const c = this.load(a.id);
        const win = intArg(a, "window", 3, 0, 20);
        const path = pathThrough(c, String(a.around_message_id ?? ""));
        if (!path) throw new Error(`message not found: ${a.around_message_id}`);
        const i = path.findIndex((m) => m.id === a.around_message_id);
        const slice = path.slice(Math.max(0, i - win), i + win + 1);
        const head = `${c.title} — ${sourceName(c.source)}, ${fmtDate(c.created_at, false)}${c.url ? ` (${c.url})` : ""}\nid: ${c.id}`;
        const body = slice.map((m) => {
          const text = m.content.map((p) => renderPart(p, { attachmentAvailable: (r) => !!(r && this.archive.blobPath(r)) })).filter((s) => s.trim()).join("\n");
          return `--- ${m.role}${m.model ? ` (${m.model})` : ""}, ${fmtDate(m.created_at)} · message_id: ${m.id}${m.id === a.around_message_id ? " <- match" : ""}\n${text}`;
        });
        return `${head}\n\n${body.join("\n\n")}`;
      }
      case "archive_stats": {
        const s = this.archive.stats();
        if (!s.conversations) return "The archive is empty. Ask the user to import a ChatGPT or Claude export (pisec import <zip> or the web interface).";
        const lines = s.sources.map((x) => `- ${sourceName(x.source)}: ${x.conversations} conversations, ${x.messages} messages; newest message ${fmtDate(x.latest_message_at, false)}; last export imported ${daysAgo(x.last_import_at)}`);
        return `Archive: ${s.conversations} conversations, ${s.messages} messages${s.demo_conversations ? ` (${s.demo_conversations} are fictional demo data)` : ""}. PII filter: ${this.piiMode}.\n${lines.join("\n")}`;
      }
    }
    throw new Error(`unknown tool ${name}`);
  }

  private load(ref: unknown): OcaConversation {
    const id = typeof ref === "string" ? resolveConversationId(this.archive, ref) : null;
    const c = id ? this.archive.getConversation(id) : null;
    if (!c) throw new Error(`conversation not found: ${String(ref)}`);
    return c;
  }
}

/** Root → message, then continue down the newest children. */
function pathThrough(c: OcaConversation, msgId: string): OcaMessage[] | null {
  const byId = new Map(c.messages.map((m) => [m.id, m]));
  const target = byId.get(msgId);
  if (!target) return null;
  const active = activeBranch(c.messages, c.active_leaf);
  if (active.some((m) => m.id === msgId)) return active;
  const up: OcaMessage[] = [];
  const seen = new Set<string>();
  for (let cur: OcaMessage | undefined = target; cur && !seen.has(cur.id); cur = cur.parent ? byId.get(cur.parent) : undefined) {
    seen.add(cur.id);
    up.unshift(cur);
  }
  const kids = new Map<string, OcaMessage[]>();
  for (const m of c.messages) if (m.parent) (kids.get(m.parent) ?? kids.set(m.parent, []).get(m.parent)!).push(m);
  let cur = target;
  while (kids.get(cur.id)?.length && up.length < 10000) {
    cur = kids.get(cur.id)!.at(-1)!;
    up.push(cur);
  }
  return up;
}

/** stdio loop: one JSON-RPC message per line on stdin, responses on stdout, logs on stderr. */
export async function runMcpStdio(o: McpOptions): Promise<void> {
  const server = new McpServer(o);
  const damaged = server.archiveDamaged;
  process.stderr.write(`pisec mcp ${PISEC_VERSION}: archive ${o.dataDir}${damaged ? ` (${damaged})` : server.archiveMissing ? " (not found: empty until the first import)" : ""}, PII filter: ${server.piiMode}\n`);
  const dec = new TextDecoder();
  let buf = "";
  const send = (obj: unknown) => process.stdout.write(JSON.stringify(obj) + "\n");
  const handleLine = (line: string) => {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    for (const m of Array.isArray(msg) ? msg : [msg]) {
      const res = server.handle(m as RpcRequest);
      if (res) send(res);
    }
  };
  const reader = Bun.stdin.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) handleLine(line);
    }
  }
  if (buf.trim()) handleLine(buf.trim());
  server.close();
}

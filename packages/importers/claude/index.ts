/**
 * Claude official export -> OCA. See README.md in this folder for the format notes.
 * Uploaded files are not part of the Claude export: attachments get `available: false`.
 */
import { attachmentEntry, conversationFiles, iso, peek, type ImportContext, type Importer } from "../../core/src/importer.ts";
import { mimeFromName } from "../../core/src/mime.ts";
import { ocaId, OCA_VERSION, type OcaAttachment, type OcaConversation, type OcaMessage, type OcaPart } from "../../core/src/oca.ts";
import { breakCycles, orderMessages } from "../../core/src/tree.ts";
import type { ZipReader } from "../../core/src/zip.ts";

export const CLAUDE_IMPORTER_VERSION = "0.1.0";
const ROOT = "00000000-0000-4000-8000-000000000000";

type Json = Record<string, any>;

function loadProjects(zip: ZipReader, ctx: ImportContext): Map<string, string> {
  const map = new Map<string, string>();
  const f = zip.names().find((n) => /(^|\/)projects\.json$/.test(n));
  if (!f) return map;
  try {
    const list = JSON.parse(zip.readText(f));
    if (Array.isArray(list)) for (const p of list) if (p?.uuid) map.set(String(p.uuid), String(p.name ?? ""));
  } catch (e) {
    ctx.warn(`projects.json: ${(e as Error).message}`);
  }
  return map;
}

/** Entries that are never conversations (other categories of the split export, account data). */
const NOT_CONVERSATIONS = /(^|\/)(users|projects|login_history|billing|payments|artifacts|time_spent)\.json$|^(projects|memories|artifacts|reflections)\//i;

/**
 * conversations.json / conversations-NNN.json; otherwise (RX-6, the split 2026 export whose inner
 * layout may change) any JSON array of objects with `uuid` and `chat_messages`, whatever its name.
 */
export function claudeConversationFiles(zip: ZipReader): string[] {
  const std = conversationFiles(zip);
  if (std.length) return std;
  return zip.names()
    .filter((n) => /\.json$/i.test(n) && !NOT_CONVERSATIONS.test(n))
    .filter((n) => {
      const head = peek(zip, n, 1 << 16).trimStart();
      return head.startsWith("[") && head.includes('"chat_messages"') && head.includes('"uuid"');
    })
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export const claudeImporter: Importer = {
  source: "claude",
  version: CLAUDE_IMPORTER_VERSION,

  detect(zip) {
    const files = claudeConversationFiles(zip);
    if (files.length === 0) return false;
    const head = peek(zip, files[0], 1 << 16);
    if (head.includes('"chat_messages"')) return true;
    return !head.includes('"mapping"') && zip.names().some((n) => /(^|\/)users\.json$/.test(n));
  },

  *parse(zip, ctx) {
    const projects = loadProjects(zip, ctx);
    for (const file of claudeConversationFiles(zip)) {
      let list: unknown;
      try {
        list = JSON.parse(zip.readText(file));
      } catch (e) {
        ctx.warn(`${file}: cannot read JSON (${(e as Error).message}); file skipped`);
        continue;
      }
      if (!Array.isArray(list)) {
        ctx.warn(`${file}: expected an array; file skipped`);
        continue;
      }
      for (const raw of list) {
        try {
          const c = convert(raw as Json, ctx, projects);
          if (c) yield c;
        } catch (e) {
          ctx.warn(`${file}: conversation skipped (${(e as Error).message})`);
        }
      }
    }
  },
};

function convertParts(m: Json, attachments: Record<string, OcaAttachment>): OcaPart[] {
  const out: OcaPart[] = [];
  const content: Json[] = Array.isArray(m.content) ? m.content : [];
  const fileList: Json[] = [...(Array.isArray(m.attachments) ? m.attachments : []), ...(Array.isArray(m.files) ? m.files : [])].filter((a) => a && typeof a === "object");
  const byUuid = new Map<string, Json>();
  for (const f of fileList) if (f.file_uuid) byUuid.set(String(f.file_uuid), f);
  const seen = new Set<string>();
  // Uploaded files are not part of the Claude export: always `missing:` (shown as "not included in the export")
  const addAttachment = (key: string, name: string, mime: string | null, size: number | null) => {
    seen.add(key);
    seen.add(name);
    const ref = `missing:${key}`;
    attachments[ref] = attachmentEntry(false, { name, mime, size });
    out.push({ type: "attachment", ref, name, mime });
  };
  if (content.length === 0) {
    if (typeof m.text === "string" && m.text) out.push({ type: "text", text: m.text });
  }
  for (const p of content) {
    if (!p || typeof p !== "object") continue;
    switch (p.type) {
      case "text":
        if (typeof p.text === "string" && p.text) out.push({ type: "text", text: p.text });
        for (const ci of Array.isArray(p.citations) ? p.citations : []) {
          out.push({ type: "citation", title: ci?.title ?? null, url: ci?.url ?? ci?.details?.url ?? null, text: ci?.text ?? null });
        }
        break;
      case "thinking": {
        // RX-6: real 2026 exports may leave `thinking` empty and keep only `summaries[].summary`
        const sums = Array.isArray(p.summaries) ? p.summaries.map((s: Json) => (typeof s?.summary === "string" ? s.summary : "")).filter(Boolean) : [];
        const text = typeof p.thinking === "string" && p.thinking ? p.thinking : sums.length ? sums.join("\n") : typeof p.text === "string" ? p.text : "";
        out.push({ type: "thinking", text });
        break;
      }
      case "image":
      case "document": {
        const fu = p.file_uuid ? String(p.file_uuid) : null;
        const f = fu ? byUuid.get(fu) : undefined;
        const name = String(f?.file_name ?? p.file_name ?? p.title ?? fu ?? p.type);
        const mime = f?.file_type ?? mimeFromName(name) ?? (p.type === "image" ? "image/*" : null);
        addAttachment(fu ?? name, name, mime, typeof f?.file_size === "number" ? f.file_size : null);
        break;
      }
      case "injected_prompt_block": {
        // text the app inserted into the prompt: kept, but hidden and never searched
        const text = typeof p.text === "string" ? p.text : typeof p.content === "string" ? p.content
          : Array.isArray(p.content) ? p.content.map((x: Json) => (typeof x?.text === "string" ? x.text : "")).filter(Boolean).join("\n") : "";
        out.push({ type: "text", text, hidden: true });
        break;
      }
      case "tool_use":
        out.push({ type: "tool_call", name: String(p.name ?? "tool"), input: p.input ?? null });
        break;
      case "tool_result": {
        const text = Array.isArray(p.content) ? p.content.map((x: Json) => (typeof x?.text === "string" ? x.text : "")).filter(Boolean).join("\n") : typeof p.content === "string" ? p.content : "";
        out.push({ type: "tool_result", name: p.name ?? null, text });
        break;
      }
      default:
        out.push({ type: "unknown", raw: p });
    }
  }
  for (const a of fileList) {
    const name = a.file_name ? String(a.file_name) : null;
    if (!name || seen.has(name) || (a.file_uuid && seen.has(String(a.file_uuid)))) continue;
    addAttachment(a.file_uuid ? String(a.file_uuid) : name, name, a.file_type ?? mimeFromName(name), typeof a.file_size === "number" ? a.file_size : null);
    if (typeof a.extracted_content === "string" && a.extracted_content.trim()) {
      out.push({ type: "text", text: `[${name}]\n${a.extracted_content}` });
    }
  }
  return out;
}

function convert(c: Json, ctx: ImportContext, projects: Map<string, string>): OcaConversation | null {
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    ctx.warn("conversation is not an object; skipped");
    return null;
  }
  const sourceId = c.uuid ? String(c.uuid) : "";
  if (!sourceId) {
    ctx.warn(`conversation without uuid (name: ${String(c.name ?? "").slice(0, 40)}); skipped`);
    return null;
  }
  const attachments: Record<string, OcaAttachment> = {};
  const raw: Json[] = Array.isArray(c.chat_messages) ? c.chat_messages.filter((m: unknown) => m && typeof m === "object") : [];
  const ids = new Set(raw.map((m) => String(m.uuid ?? "")));
  const map = new Map<string, OcaMessage>();
  let prev: string | null = null;
  raw.forEach((m, i) => {
    const id = m.uuid ? String(m.uuid) : `${sourceId}#${i}`;
    let parent: string | null;
    const p = m.parent_message_uuid;
    if (p === undefined) parent = prev; // old exports: linear
    else if (p === null || p === ROOT) parent = null;
    else if (ids.has(String(p))) parent = String(p);
    else {
      ctx.warn(`${sourceId}: message ${id} has unknown parent, attached to the previous message`);
      parent = prev;
    }
    map.set(id, {
      id,
      parent,
      role: m.sender === "human" ? "user" : m.sender === "assistant" ? "assistant" : "tool",
      model: typeof m.model === "string" ? m.model : null,
      created_at: iso(m.created_at),
      content: convertParts(m, attachments),
    });
    prev = id;
  });
  breakCycles(map);
  const messages = orderMessages([...map.values()]);
  // Claude does not export the selected branch: use the newest message
  let leaf: OcaMessage | null = null;
  for (const m of map.values()) if (!leaf || (m.created_at ?? "") >= (leaf.created_at ?? "")) leaf = m;

  const projectId = c.project_uuid ?? c.project?.uuid;
  const title = typeof c.name === "string" && c.name.trim() ? c.name : fallbackTitle(messages);
  const conv: OcaConversation = {
    oca: OCA_VERSION,
    id: ocaId("claude", sourceId),
    source: "claude",
    source_id: sourceId,
    url: `https://claude.ai/chat/${sourceId}`,
    title,
    created_at: iso(c.created_at),
    updated_at: iso(c.updated_at) ?? iso(c.created_at),
    project: projectId ? { id: String(projectId), name: projects.get(String(projectId)) ?? c.project?.name ?? null } : null,
    capture: { method: "official_export", importer: `claude@${CLAUDE_IMPORTER_VERSION}`, raw_sha256: ctx.rawSha256, captured_at: ctx.capturedAt },
    active_leaf: leaf?.id ?? null,
    messages,
    attachments,
  };
  if (typeof c.summary === "string" && c.summary) conv.meta = { summary: c.summary };
  return conv;
}

function fallbackTitle(messages: OcaMessage[]): string {
  for (const m of messages) {
    if (m.role !== "user") continue;
    const t = m.content.find((p) => p.type === "text") as { text: string } | undefined;
    if (t) return t.text.replace(/\s+/g, " ").slice(0, 60);
  }
  return "";
}

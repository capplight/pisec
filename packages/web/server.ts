/**
 * Local web interface. Listens on 127.0.0.1 only, everything is embedded in the binary
 * (no CDN, no external requests).
 *
 * Security (see SECURITY.md):
 *  - random secret token: required in the `X-Pisec-Token` header for every /api call
 *    (custom header => cross-site pages cannot send it without a CORS preflight, which we refuse);
 *  - the page itself is served only with ?t=<token> or the SameSite=Strict cookie;
 *  - `Host` header must be 127.0.0.1:<port> or localhost:<port> (DNS rebinding);
 *  - no CORS headers at all.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Archive } from "../core/src/archive.ts";
import { isCalendarDate } from "../core/src/dates.ts";
import { importDemo } from "../core/src/demo.ts";
import { importZip } from "../core/src/import.ts";
import { resolvePiiMode } from "../core/src/pii.ts";
import { maskedContextPack, renderMarkdown } from "../core/src/render.ts";
import { search } from "../core/src/search.ts";
import { PISEC_VERSION } from "../core/src/version.ts";
import { claudeCodeCommand, claudeDesktopConfigPath, mcpLaunch, writeClaudeDesktopConfig } from "../mcp/connect.ts";
import UI_RAW from "./ui/app.html" with { type: "text" };

/** The UI page, embedded into the binary as text. */
const UI_HTML = UI_RAW as unknown as string;

export interface ServerOptions {
  dataDir: string;
  port?: number;
  token?: string;
  /** Claude Desktop config file (tests override it). */
  claudeDesktopConfig?: string;
}

export interface RunningServer {
  url: string;
  port: number;
  token: string;
  archive: Archive;
  stop: () => void;
}

const MAX_UPLOAD = 8 * 1024 * 1024 * 1024; // 8 GiB

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

/** A problem with the request itself: answered with 400 and this message. */
class ClientError extends Error {}

/** Integer query parameter within [min, max]; absent → default; anything else → 400. */
function intParam(q: URLSearchParams, name: string, def: number, min: number, max: number): number {
  const v = q.get(name);
  if (v === null || v === "") return def;
  if (!/^\d+$/.test(v)) throw new ClientError(`${name} must be a whole number`);
  return Math.min(Math.max(Number(v), min), max);
}

/** Optional date parameter: YYYY-MM-DD or an ISO date-time; anything else → 400. */
function dateParam(q: URLSearchParams, name: string): string | null {
  const v = q.get(name);
  if (!v) return null;
  if (!isCalendarDate(v)) throw new ClientError(`${name} must be a date like 2024-05-31`);
  return v;
}

/** JSON object body; anything else → 400. */
async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  let v: unknown;
  try {
    v = JSON.parse(await req.text());
  } catch {
    throw new ClientError("request body is not valid JSON");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ClientError("request body must be a JSON object");
  return v as Record<string, unknown>;
}

function plain(text: string, status: number): Response {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

function same(a: string | null | undefined, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function cookieToken(req: Request): string | null {
  const m = /(?:^|;\s*)pisec_t=([0-9a-f]+)/.exec(req.headers.get("cookie") ?? "");
  return m ? m[1] : null;
}

export function startServer(o: ServerOptions): RunningServer {
  const archive = new Archive(o.dataDir);
  const token = o.token ?? randomBytes(24).toString("hex");
  let port = 0;

  const serve = () => Bun.serve({
    hostname: "127.0.0.1",
    port: o.port ?? 0,
    // QA2-2: with `development: false` Bun on Windows lets a second process bind the same port
    // (two LISTENING sockets, all requests go to the first). An explicit `reusePort: false`
    // makes the second bind fail with EADDRINUSE.
    reusePort: false,
    maxRequestBodySize: MAX_UPLOAD,
    // Never Bun's debug error page: it shows the stack, source and the working directory.
    development: false,
    error() {
      return plain("Internal error", 500);
    },
    async fetch(req) {
      // The Host check comes first: the URL is built from it and may not even parse.
      const host = (req.headers.get("host") ?? "").toLowerCase();
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return plain("Forbidden host", 403);
      let url: URL;
      try {
        url = new URL(req.url);
      } catch {
        return plain("Bad request", 400);
      }
      if (req.method === "OPTIONS") return new Response(null, { status: 403 });

      if (url.pathname === "/" && req.method === "GET") {
        const t = url.searchParams.get("t");
        if (!same(t, token) && !same(cookieToken(req), token)) {
          return new Response("Open the link printed by `pisec serve` (it contains a secret token).", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
        }
        const page = UI_HTML.replace("__PISEC_TOKEN__", token).replace("__PISEC_VERSION__", PISEC_VERSION);
        return new Response(page, {
          headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8", "set-cookie": `pisec_t=${token}; Path=/; HttpOnly; SameSite=Strict` },
        });
      }
      if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });
      if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });

      // Attachments are loaded by <img>, which cannot send headers: the cookie is accepted for GET /api/blob only.
      const headerOk = same(req.headers.get("x-pisec-token"), token);
      const blobOk = url.pathname === "/api/blob" && req.method === "GET" && same(cookieToken(req), token);
      if (!headerOk && !blobOk) return json({ error: "unauthorized" }, 401);

      try {
        return await handleApi(req, url, archive, o);
      } catch (e) {
        if (e instanceof ClientError) return json({ error: e.message }, 400);
        process.stderr.write(`pisec serve: ${req.method} ${url.pathname} failed: ${(e as Error)?.message ?? e}\n`);
        return json({ error: "internal error" }, 500);
      }
    },
  });
  let server: ReturnType<typeof serve>;
  try {
    server = serve();
  } catch (e) {
    archive.close(); // port in use: do not keep the archive open
    throw e;
  }
  port = server.port!;
  return {
    url: `http://127.0.0.1:${port}/?t=${token}`,
    port,
    token,
    archive,
    stop: () => { server.stop(true); archive.close(); },
  };
}

async function handleApi(req: Request, url: URL, a: Archive, o: ServerOptions): Promise<Response> {
  const p = url.pathname;
  const q = url.searchParams;
  const GET = req.method === "GET";
  const POST = req.method === "POST";

  if (GET && p === "/api/stats") return json({ version: PISEC_VERSION, ...a.stats() });

  if (GET && p === "/api/search") {
    const role = q.get("role");
    return json(search(a.db, {
      query: q.get("q") ?? "", source: q.get("source") || null, from: dateParam(q, "from"), to: dateParam(q, "to"),
      role: role === "user" || role === "assistant" ? role : null,
      limit: intParam(q, "limit", 30, 1, 200), offset: intParam(q, "offset", 0, 0, 1_000_000),
    }));
  }

  if (GET && p === "/api/conversations") {
    return json(a.listConversations({ source: q.get("source") || undefined, limit: intParam(q, "limit", 50, 1, 1000), offset: intParam(q, "offset", 0, 0, 1_000_000_000) }));
  }

  if (GET && p === "/api/conversation") {
    const c = a.getConversation(q.get("id") ?? "");
    if (!c) return json({ error: "not found" }, 404);
    const blobs: Record<string, boolean> = {};
    for (const ref of Object.keys(c.attachments ?? {})) blobs[ref] = !!a.blobPath(ref);
    return json({ conversation: c, blobs });
  }

  if (GET && p === "/api/export.md") {
    const c = a.getConversation(q.get("id") ?? "");
    if (!c) return json({ error: "not found" }, 404);
    const md = renderMarkdown(c, { branches: q.get("branches") === "all" ? "all" : "active", lang: q.get("lang") === "ru" ? "ru" : "en", attachmentAvailable: (r) => !!(r && a.blobPath(r)) });
    const name = (c.title || "conversation").replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 80) || "conversation";
    return new Response(md, {
      headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.md`, "cache-control": "no-store" },
    });
  }

  if (GET && p === "/api/blob") {
    const ref = q.get("ref") ?? "";
    // RX-2: an attachment the export does not contain is not an error, just absent
    if (ref.startsWith("missing:")) return json({ error: "file not included in the export", not_included: true }, 404);
    const file = a.blobPath(ref);
    if (!file) return json({ error: "not found" }, 404);
    const mime = a.blobMime(ref) ?? "application/octet-stream";
    const safe = /^image\/(png|jpeg|gif|webp)$/.test(mime) ? mime : "application/octet-stream";
    return new Response(Bun.file(file), { headers: { "content-type": safe, "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600", "content-security-policy": "default-src 'none'" } });
  }

  if (POST && p === "/api/import") {
    const bytes = new Uint8Array(await req.arrayBuffer());
    let filename: string;
    try {
      filename = decodeURIComponent(req.headers.get("x-filename") ?? "upload.zip");
    } catch {
      throw new ClientError("X-Filename is not a valid URI-encoded name");
    }
    const s = importZip(a, bytes, { filename });
    return json(s, s.ok || s.skipped ? 200 : 400);
  }

  if (POST && p === "/api/demo") return json(importDemo(a));
  if (POST && p === "/api/demo/remove") return json({ removed: a.deleteDemo() });

  if (POST && p === "/api/context") {
    const body = (await jsonBody(req)) as { ids?: unknown; messageIds?: Record<string, string[]>; topic?: string; lang?: string; pii?: string };
    if (body.ids !== undefined && (!Array.isArray(body.ids) || !body.ids.every((x) => typeof x === "string"))) throw new ClientError("ids must be an array of strings");
    if (body.messageIds !== undefined && (typeof body.messageIds !== "object" || body.messageIds === null)) throw new ClientError("messageIds must be an object");
    if (body.topic !== undefined && typeof body.topic !== "string") throw new ClientError("topic must be a string");
    const items = ((body.ids as string[] | undefined) ?? []).slice(0, 50)
      .map((id) => a.getConversation(id))
      .filter((c): c is NonNullable<typeof c> => c !== null)
      .map((c) => { const m = body.messageIds?.[c.id]; return { conversation: c, messageIds: Array.isArray(m) ? m.filter((x) => typeof x === "string") : undefined }; });
    const mode = resolvePiiMode(body.pii, a.getSetting("pii_context"));
    const r = maskedContextPack(items, { lang: body.lang === "ru" ? "ru" : "en", topic: body.topic || undefined, pii: mode });
    return json({ text: r.text, conversations: items.length, pii: mode, masked: r.masked });
  }

  if (GET && p === "/api/settings") {
    return json({ pii_context: resolvePiiMode(null, a.getSetting("pii_context")), pii_mcp: resolvePiiMode(null, a.getSetting("pii_mcp")) });
  }
  if (POST && p === "/api/settings") {
    const body = await jsonBody(req);
    for (const k of ["pii_context", "pii_mcp"]) if (body[k] === "mask" || body[k] === "off") a.setSetting(k, body[k]);
    return json({ pii_context: resolvePiiMode(null, a.getSetting("pii_context")), pii_mcp: resolvePiiMode(null, a.getSetting("pii_mcp")) });
  }

  if (GET && p === "/api/mcp-config") {
    return json({
      claudeDesktop: { file: o.claudeDesktopConfig ?? claudeDesktopConfigPath(), entry: { mcpServers: { pisec: mcpLaunch(o.dataDir) } } },
      claudeCode: claudeCodeCommand(o.dataDir),
    });
  }
  if (POST && p === "/api/connect/claude-desktop") {
    return json(writeClaudeDesktopConfig(o.claudeDesktopConfig ?? claudeDesktopConfigPath(), o.dataDir));
  }

  return json({ error: "not found" }, 404);
}

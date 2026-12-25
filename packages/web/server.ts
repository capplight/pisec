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

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: o.port ?? 0,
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
        return json({ error: (e as Error).message }, 500);
      }
    },
  });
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
      query: q.get("q") ?? "", source: q.get("source") || null, from: q.get("from") || null, to: q.get("to") || null,
      role: role === "user" || role === "assistant" ? role : null,
      limit: Number(q.get("limit") ?? 30), offset: Number(q.get("offset") ?? 0),
    }));
  }

  if (GET && p === "/api/conversations") {
    return json(a.listConversations({ source: q.get("source") || undefined, limit: Number(q.get("limit") ?? 50), offset: Number(q.get("offset") ?? 0) }));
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
    const file = a.blobPath(ref);
    if (!file) return json({ error: "not found" }, 404);
    const mime = a.blobMime(ref) ?? "application/octet-stream";
    const safe = /^image\/(png|jpeg|gif|webp)$/.test(mime) ? mime : "application/octet-stream";
    return new Response(Bun.file(file), { headers: { "content-type": safe, "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600", "content-security-policy": "default-src 'none'" } });
  }

  if (POST && p === "/api/import") {
    const bytes = new Uint8Array(await req.arrayBuffer());
    const filename = decodeURIComponent(req.headers.get("x-filename") ?? "upload.zip");
    const s = importZip(a, bytes, { filename });
    return json(s, s.ok ? 200 : 400);
  }

  if (POST && p === "/api/demo") return json(importDemo(a));
  if (POST && p === "/api/demo/remove") return json({ removed: a.deleteDemo() });

  if (POST && p === "/api/context") {
    const body = (await req.json()) as { ids?: string[]; messageIds?: Record<string, string[]>; topic?: string; lang?: string; pii?: string };
    const items = (body.ids ?? []).slice(0, 50)
      .map((id) => a.getConversation(id))
      .filter((c): c is NonNullable<typeof c> => c !== null)
      .map((c) => ({ conversation: c, messageIds: body.messageIds?.[c.id] }));
    const mode = resolvePiiMode(body.pii, a.getSetting("pii_context"));
    const r = maskedContextPack(items, { lang: body.lang === "ru" ? "ru" : "en", topic: body.topic || undefined, pii: mode });
    return json({ text: r.text, conversations: items.length, pii: mode, masked: r.masked });
  }

  if (GET && p === "/api/settings") {
    return json({ pii_context: resolvePiiMode(null, a.getSetting("pii_context")), pii_mcp: resolvePiiMode(null, a.getSetting("pii_mcp")) });
  }
  if (POST && p === "/api/settings") {
    const body = (await req.json()) as Record<string, string>;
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

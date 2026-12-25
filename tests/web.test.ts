import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { startServer, type RunningServer } from "../packages/web/server.ts";
import { tempDir } from "./helpers.ts";

let srv: RunningServer;
let base: string;
const H = () => ({ "X-Pisec-Token": srv.token });

beforeAll(() => {
  srv = startServer({ dataDir: tempDir() });
  base = `http://127.0.0.1:${srv.port}`;
});
afterAll(() => srv.stop());

describe("web server security", () => {
  test("listens on 127.0.0.1 and the page needs the token", async () => {
    expect(srv.url).toStartWith("http://127.0.0.1:");
    expect((await fetch(base + "/")).status).toBe(403);
    const r = await fetch(srv.url);
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("SameSite=Strict");
    expect(r.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await r.text();
    expect(html).toContain(srv.token);
    // nothing external: no CDN scripts, styles, fonts or images
    expect(html).not.toMatch(/(src|href)\s*=\s*["']?(https?:)?\/\//i);
    expect(html).not.toMatch(/@import|url\(\s*["']?https?:/i);
  });

  test("API requires the header token; cookie alone is not enough", async () => {
    expect((await fetch(base + "/api/stats")).status).toBe(401);
    expect((await fetch(base + "/api/stats", { headers: { cookie: `pisec_t=${srv.token}` } })).status).toBe(401);
    expect((await fetch(base + "/api/stats", { headers: { "X-Pisec-Token": "0".repeat(48) } })).status).toBe(401);
    expect((await fetch(base + "/api/stats", { headers: H() })).status).toBe(200);
  });

  test("foreign Host header is rejected (DNS rebinding)", async () => {
    const r = await fetch(base + "/api/stats", { headers: { ...H(), host: "evil.example.com" } });
    expect(r.status).toBe(403);
  });

  test("CORS preflight is refused and no CORS headers are sent", async () => {
    const r = await fetch(base + "/api/stats", { method: "OPTIONS", headers: { origin: "https://evil.example.com", "access-control-request-method": "GET" } });
    expect(r.status).toBe(403);
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("web API", () => {
  test("empty archive, demo load, search, conversation, export, context", async () => {
    const empty = await (await fetch(base + "/api/stats", { headers: H() })).json();
    expect(empty.conversations).toBe(0);
    await fetch(base + "/api/demo", { method: "POST", headers: H() });
    const st = await (await fetch(base + "/api/stats", { headers: H() })).json();
    expect(st.demo_conversations).toBeGreaterThan(0);
    const s = await (await fetch(base + "/api/search?q=" + encodeURIComponent("Кисловодск"), { headers: H() })).json();
    expect(s.hits.length).toBeGreaterThan(0);
    const id = s.hits.find((h: { source: string }) => h.source === "chatgpt").conversation_id;
    const c = await (await fetch(base + "/api/conversation?id=" + encodeURIComponent(id), { headers: H() })).json();
    expect(c.conversation.id).toBe(id);
    const md = await fetch(base + "/api/export.md?lang=ru&id=" + encodeURIComponent(id), { headers: H() });
    expect(md.headers.get("content-disposition")).toContain(".md");
    expect(await md.text()).toContain("Источник: ChatGPT");
    const ctx = await (await fetch(base + "/api/context", { method: "POST", headers: { ...H(), "content-type": "application/json" }, body: JSON.stringify({ ids: [id], lang: "ru" }) })).json();
    expect(ctx.text).toContain("Кисловодск");
    expect(ctx.text).toContain("ChatGPT, 2026-05-01");
    const rm = await (await fetch(base + "/api/demo/remove", { method: "POST", headers: H() })).json();
    expect(rm.removed).toBe(st.demo_conversations);
  });

  test("import by upload, attachments served as images only", async () => {
    const F = buildFixtureSet();
    const r = await fetch(base + "/api/import", { method: "POST", headers: { ...H(), "X-Filename": "chatgpt-parts.zip" }, body: new Blob([F["chatgpt-parts.zip"] as Uint8Array<ArrayBuffer>]) });
    const s = await r.json();
    expect(s.ok).toBe(true);
    expect(s.newConversations).toBe(24);
    const bad = await fetch(base + "/api/import", { method: "POST", headers: H(), body: new Blob([F["broken-not-a-zip.zip"] as Uint8Array<ArrayBuffer>]) });
    expect(bad.status).toBe(400);
    const ref = (srv.archive.db.query("SELECT sha256 FROM blobs LIMIT 1").get() as { sha256: string }).sha256;
    const img = await fetch(`${base}/api/blob?ref=sha256:${ref}`, { headers: { cookie: `pisec_t=${srv.token}` } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toMatch(/^image\/|octet-stream/);
    expect((await fetch(`${base}/api/blob?ref=sha256:${ref}`)).status).toBe(401);
    expect((await fetch(`${base}/api/blob?ref=../../etc/passwd`, { headers: H() })).status).toBe(404);
  });
});

describe("web UI page", () => {
  test("inline script parses and has RU and EN strings for the same keys", async () => {
    const html = await (await fetch(srv.url)).text();
    const script = html.split("<script>")[1].split("</script>")[0];
    expect(() => new Function(script)).not.toThrow();
    const dict = new Function(script.split("const I18N = ")[1].split(/\};\r?\nlet lang/)[0].replace(/^/, "return ") + "};")();
    expect(Object.keys(dict.ru).sort()).toEqual(Object.keys(dict.en).sort());
  });
});

describe("web connect", () => {
  test("mcp-config and claude-desktop connect write to the configured file", async () => {
    const dir = tempDir();
    const file = dir + "/claude_desktop_config.json";
    const s2 = startServer({ dataDir: tempDir(), claudeDesktopConfig: file });
    try {
      const h = { "X-Pisec-Token": s2.token };
      const b = `http://127.0.0.1:${s2.port}`;
      const cfg = await (await fetch(b + "/api/mcp-config", { headers: h })).json();
      expect(cfg.claudeDesktop.file).toBe(file);
      expect(cfg.claudeCode).toContain("claude mcp add pisec");
      const r = await (await fetch(b + "/api/connect/claude-desktop", { method: "POST", headers: h })).json();
      expect(r.file).toBe(file);
      expect(JSON.parse(await Bun.file(file).text()).mcpServers.pisec.args).toContain("mcp");
    } finally { s2.stop(); }
  });
});

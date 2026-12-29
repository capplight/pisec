/**
 * Runs the whole program flow with every outgoing-network API trapped.
 * Prints a JSON list of attempted non-loopback connections (must be empty).
 * Started as a separate process by no-network.test.ts.
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const attempts: string[] = [];
const isLoopback = (host: string) => /^(127\.\d+\.\d+\.\d+|localhost|::1|\[::1\])$/i.test(host);
const record = (what: string, host: string) => { if (!isLoopback(host)) attempts.push(`${what} ${host}`); };

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  record("fetch", u.hostname);
  if (!isLoopback(u.hostname)) throw new Error("network blocked by test");
  return realFetch(input, init);
}) as typeof fetch;
const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  const o = args[0];
  const host = typeof o === "object" ? o.host ?? "localhost" : typeof args[1] === "string" ? args[1] : "localhost";
  record("net.connect", String(host));
  return (origConnect as any).apply(this, args);
} as any;
for (const [name, mod] of [["http", http], ["https", https]] as const) {
  const orig = mod.request;
  (mod as any).request = (...args: any[]) => {
    const a = args[0];
    const host = typeof a === "string" ? new URL(a).hostname : a instanceof URL ? a.hostname : a?.hostname ?? a?.host ?? "localhost";
    record(`${name}.request`, String(host));
    return (orig as any)(...args);
  };
}
const origTls = tls.connect;
(tls as any).connect = (...args: any[]) => { record("tls.connect", String(args[0]?.host ?? args[1] ?? "?")); return (origTls as any)(...args); };
const origLookup = dns.lookup;
(dns as any).lookup = (host: string, ...rest: any[]) => { record("dns.lookup", host); return (origLookup as any)(host, ...rest); };
const origBunConnect = Bun.connect;
(Bun as any).connect = (o: any) => { record("Bun.connect", String(o?.hostname ?? "?")); return origBunConnect(o); };
(globalThis as any).WebSocket = class { constructor(url: string) { record("WebSocket", new URL(url).hostname); throw new Error("blocked"); } };

const { buildFixtureSet } = await import("../fixtures/generator/index.ts");
const { Archive } = await import("../packages/core/src/archive.ts");
const { importZip } = await import("../packages/core/src/import.ts");
const { importDemo } = await import("../packages/core/src/demo.ts");
const { search } = await import("../packages/core/src/search.ts");
const { renderMarkdown, contextPack } = await import("../packages/core/src/render.ts");
const { McpServer } = await import("../packages/mcp/server.ts");
const { startServer } = await import("../packages/web/server.ts");
const { runCli } = await import("../packages/cli/main.ts");
const { mkdtempSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");

const dir = mkdtempSync(join(tmpdir(), "pisec-nonet-"));
const F = buildFixtureSet();
const a = new Archive(dir);
for (const name of Object.keys(F)) importZip(a, F[name], { filename: name });
importDemo(a);
const hits = search(a.db, { query: "Кисловодск" }).hits;
const conv = a.getConversation(hits[0].conversation_id)!;
renderMarkdown(conv, { branches: "all" });
contextPack([{ conversation: conv }]);
a.close();

const mcp = new McpServer({ dataDir: dir });
for (const name of ["search_conversations", "archive_stats"]) mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { query: "борщ" } } });
mcp.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_conversation", arguments: { id: conv.id } } });
mcp.close();

const quiet = { out: () => {}, err: () => {} };
// RX-5: a Claude export manifest (with download links) and the split zips: never fetched
const { buildClaudeSplitExport } = await import("../fixtures/generator/claude-split.ts");
const { writeFileSync, mkdirSync } = await import("node:fs");
const split = buildClaudeSplitExport();
const splitDir = join(dir, "split"), lonely = join(dir, "lonely");
mkdirSync(splitDir); mkdirSync(lonely);
for (const [n, b] of Object.entries(split.files)) writeFileSync(join(splitDir, n), b);
writeFileSync(join(lonely, split.manifestName), split.files[split.manifestName]);
await runCli(["import", join(lonely, split.manifestName), "--data", dir], quiet);
await runCli(["import", splitDir, "--data", dir], quiet);
for (const argv of [["stats"], ["search", "отпуск"], ["export", conv.id], ["list"], ["connect", "claude-desktop", "--print"], ["settings"]]) await runCli([...argv, "--data", dir], quiet);

const srv = startServer({ dataDir: dir });
const h = { "X-Pisec-Token": srv.token };
const base = `http://127.0.0.1:${srv.port}`;
await (await fetch(srv.url)).text();
for (const p of ["/api/stats", "/api/search?q=borscht", "/api/conversations", "/api/settings", "/api/mcp-config", `/api/conversation?id=${encodeURIComponent(conv.id)}`, `/api/export.md?id=${encodeURIComponent(conv.id)}`]) await (await fetch(base + p, { headers: h })).text();
await fetch(base + "/api/context", { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ ids: [conv.id] }) });
srv.stop();

// sanity: the trap itself works
let trapWorks = false;
try { await fetch("https://example.com/"); } catch { trapWorks = attempts.includes("fetch example.com"); }
attempts.splice(attempts.indexOf("fetch example.com"), 1);

console.log(JSON.stringify({ attempts, trapWorks }));

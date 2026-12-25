import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { connectCommand, writeClaudeDesktopConfig } from "../packages/mcp/connect.ts";
import { McpServer, TOOLS } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

const dataDir = tempDir();
let srv: McpServer;
beforeAll(() => {
  const a = new Archive(dataDir);
  const F = buildFixtureSet();
  importZip(a, F["chatgpt-parts.zip"]);
  importZip(a, F["claude.zip"]);
  a.close();
  srv = new McpServer({ dataDir });
});
afterAll(() => srv.close());

const call = (name: string, args: Record<string, unknown>) => {
  const r = srv.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })!;
  return { text: r.result.content[0].text as string, isError: r.result.isError as boolean };
};

describe("MCP protocol", () => {
  test("initialize, tools/list, ping, errors", () => {
    const init = srv.handle({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })!;
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.capabilities.tools).toBeDefined();
    expect(init.result.serverInfo.name).toBe("pisec");
    expect(srv.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    const list = srv.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })!;
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["search_conversations", "get_conversation", "get_messages", "archive_stats"]);
    for (const t of TOOLS) expect(t.annotations.readOnlyHint).toBe(true);
    expect(srv.handle({ jsonrpc: "2.0", id: 3, method: "ping" })!.result).toEqual({});
    expect(srv.handle({ jsonrpc: "2.0", id: 4, method: "nope" })!.error.code).toBe(-32601);
    expect(srv.handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "rm_rf" } })!.error.code).toBe(-32602);
    expect(srv.handle({ jsonrpc: "2.0", id: 6, method: "initialize", params: { protocolVersion: "1999-01-01" } })!.result.protocolVersion).toBe("2025-11-25");
  });
});

describe("MCP tools", () => {
  test("search finds the fictional ChatGPT fact and cites source and date", () => {
    const r = call("search_conversations", { query: "санаторий Нарзан номер", source: "chatgpt" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("[ChatGPT, 2026-05-01] Отпуск в Кисловодске");
    expect(r.text).toContain("**");
    expect(r.text).toMatch(/message_id: \S+/);
  });

  test("get_messages around the hit and get_conversation with budget", () => {
    const s = call("search_conversations", { query: "номер 314", source: "chatgpt", limit: 1 }).text;
    const id = /id: (oca:\S+)/.exec(s)![1];
    const mid = /message_id: (\S+)/.exec(s)![1];
    const m = call("get_messages", { id, around_message_id: mid, window: 1 });
    expect(m.text).toContain("номер 314");
    expect(m.text).toContain("<- match");
    expect(m.text).toContain("ChatGPT, 2026-05-01");
    const full = call("get_conversation", { id });
    expect(full.text).toContain("# Отпуск в Кисловодске");
    const short = call("get_conversation", { id, max_tokens: 200 });
    expect(short.text).toContain("[truncated:");
    expect(call("get_conversation", { id: "nope" }).isError).toBe(true);
    expect(call("search_conversations", {}).isError).toBe(true);
  });

  test("archive_stats", () => {
    const r = call("archive_stats", {});
    expect(r.text).toContain("ChatGPT: 24 conversations");
    expect(r.text).toContain("Claude: 13 conversations");
    expect(r.text).toContain("last export imported today");
  });
});

describe("MCP over stdio (real process)", () => {
  test("newline-delimited JSON-RPC session", async () => {
    const main = join(import.meta.dir, "..", "packages", "cli", "main.ts");
    const p = Bun.spawn([process.execPath, main, "mcp", "--data", dataDir], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    const msgs = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search_conversations", arguments: { query: "Кисловодске" } } },
    ];
    p.stdin.write(msgs.map((m) => JSON.stringify(m)).join("\n") + "\nnot json\n");
    p.stdin.end();
    const out = await new Response(p.stdout).text();
    await p.exited;
    const lines = out.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(3);
    expect(lines[0].result.serverInfo.name).toBe("pisec");
    expect(lines[1].result.content[0].text).toContain("2026-05-01");
    expect(lines[2].error.code).toBe(-32700);
  }, 20000);
});

describe("connect", () => {
  test("claude-desktop: keeps other servers, writes a backup", () => {
    const dir = tempDir();
    const file = join(dir, "claude_desktop_config.json");
    writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: "x" } }, theme: "dark" }));
    const r = writeClaudeDesktopConfig(file, dataDir);
    const cfg = JSON.parse(readFileSync(file, "utf8"));
    expect(cfg.theme).toBe("dark");
    expect(cfg.mcpServers.other.command).toBe("x");
    expect(cfg.mcpServers.pisec.args).toContain("mcp");
    expect(cfg.mcpServers.pisec.args).toContain("--data");
    expect(r.backup && existsSync(r.backup)).toBe(true);
    expect(readdirSync(dir).length).toBe(2);
  });

  test("invalid config is not overwritten; claude-code prints a command", () => {
    const dir = tempDir();
    const file = join(dir, "c.json");
    writeFileSync(file, "{oops");
    const out: string[] = [];
    const io = { out: (s: string) => out.push(s), err: (s: string) => out.push(s) };
    expect(connectCommand("claude-desktop", { dataDir, print: false, config: file }, io)).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("{oops");
    expect(connectCommand("claude-code", { dataDir, print: false }, io)).toBe(0);
    expect(out.join("\n")).toContain("claude mcp add pisec --scope user --");
  });
});

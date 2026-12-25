// QA-12, QA-13: `pisec connect` and Windows-style config files and paths.
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCodeCommand, connectCommand, shellQuote } from "../packages/mcp/connect.ts";
import { tempDir } from "./helpers.ts";

describe("QA-12: config with a UTF-8 BOM", () => {
  test("is accepted and merged", () => {
    const dir = tempDir();
    const file = join(dir, "bom.json");
    writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ mcpServers: { other: { command: "x" } } }))]));
    const out: string[] = [];
    const io = { out: (s: string) => out.push(s), err: (s: string) => out.push(s) };
    expect(connectCommand("claude-desktop", { dataDir: join(dir, "data"), print: false, config: file }, io)).toBe(0);
    const cfg = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    expect(cfg.mcpServers.other.command).toBe("x");
    expect(cfg.mcpServers.pisec.args).toContain("mcp");
  });
});

describe("QA-13: paths in the claude-code command", () => {
  test("Windows: double quotes, single backslashes", () => {
    expect(shellQuote("D:\\a\\qa\\d 2", "win32")).toBe('"D:\\a\\qa\\d 2"');
    expect(shellQuote("D:\\plain", "win32")).toBe("D:\\plain");
  });

  test("POSIX: single quotes, with ' escaped", () => {
    expect(shellQuote("/home/u/my data", "linux")).toBe("'/home/u/my data'");
    expect(shellQuote("/tmp/it's", "darwin")).toBe(`'/tmp/it'\\''s'`);
    expect(shellQuote("/plain", "linux")).toBe("/plain");
  });

  test("the printed command has no doubled backslashes", () => {
    const cmd = claudeCodeCommand(join(tempDir(), "d 2"));
    expect(cmd).not.toContain("\\\\");
    expect(cmd).toContain("d 2");
  });
});

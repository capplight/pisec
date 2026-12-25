// QA3-2: a damaged archive.db must give MCP a clear error (not "the archive is empty"), and MCP
// must not keep the file open, so the user can delete or replace it while Claude is running.
import { describe, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Archive } from "../packages/core/src/archive.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

const call = (s: McpServer, name: string, args = {}) =>
  s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })!.result as { isError: boolean; content: { text: string }[] };

describe("QA3-2: damaged archive in MCP", () => {
  test("damaged file: clear error on every tool, the file is released", () => {
    const dir = tempDir();
    const s = new McpServer({ dataDir: dir });
    try {
      expect(call(s, "archive_stats").content[0].text).toContain("archive is empty");
      const file = join(dir, "archive.db");
      writeFileSync(file, "this is not a database ".repeat(200));
      for (const name of ["archive_stats", "search_conversations"]) {
        const r = call(s, name, { query: "отпуск" });
        expect(r.isError).toBe(true);
        expect(r.content[0].text).toMatch(/damaged/i);
        expect(r.content[0].text).toContain(file);
      }
      // nothing holds the file: it can be deleted (Windows refuses to delete an open file)
      rmSync(file);
      expect(existsSync(file)).toBe(false);
      expect(call(s, "archive_stats").content[0].text).toContain("archive is empty");
      // a good archive put in its place is picked up
      new Archive(dir).close();
      const r = call(s, "archive_stats");
      expect(r.isError).toBe(false);
      expect(s.archiveMissing).toBe(false);
    } finally { s.close(); }
  });

  test("damaged file already there when MCP starts: the server starts and reports it", () => {
    const dir = tempDir();
    const file = join(dir, "archive.db");
    writeFileSync(file, "garbage ".repeat(600));
    const s = new McpServer({ dataDir: dir });
    try {
      const r = call(s, "archive_stats");
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/damaged/i);
      rmSync(file);
      expect(existsSync(file)).toBe(false);
    } finally { s.close(); }
  });

  test("Archive releases the file when opening fails", () => {
    const dir = tempDir();
    const file = join(dir, "archive.db");
    writeFileSync(file, "garbage ".repeat(600));
    expect(() => new Archive(dir)).toThrow();
    expect(() => new Archive(dir, { readonly: true })).toThrow();
    rmSync(file);
    expect(existsSync(file)).toBe(false);
  });
});

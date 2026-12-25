// QA3-1: MCP touching a brand-new archive while the first import is creating it must not make
// either side fail with "database is locked". MCP only reads (it never migrates or writes), every
// connection waits for a lock instead of failing at once, and the import waits for a short lock.
import { describe, expect, test } from "bun:test";
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBigChatGpt } from "../fixtures/generator/index.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

const main = join(import.meta.dir, "..", "packages", "cli", "main.ts");

/** Another process takes the write lock of a new archive file and keeps it for `ms`. */
async function holdWriteLock(file: string, ms: number): Promise<Bun.Subprocess<"ignore", "pipe", "pipe">> {
  const code = `
    const { Database } = require("bun:sqlite");
    const db = new Database(process.env.LOCK_FILE, { create: true });
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("BEGIN IMMEDIATE");
    db.exec("CREATE TABLE being_created (x)");
    process.stdout.write("locked\\n");
    setTimeout(() => { db.exec("ROLLBACK"); db.close(); process.exit(0); }, ${ms});
  `;
  const p = Bun.spawn([process.execPath, "-e", code], { env: { ...process.env, LOCK_FILE: file }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const reader = p.stdout.getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  expect(new TextDecoder().decode(value)).toContain("locked");
  return p;
}

describe("QA3-1: MCP and the first import of a new archive", () => {
  test("opening an archive waits for a short write lock instead of failing", async () => {
    const dir = tempDir();
    const p = await holdWriteLock(join(dir, "archive.db"), 700);
    try {
      const a = new Archive(dir); // was: "database is locked" at once
      try { expect(a.stats().conversations).toBe(0); } finally { a.close(); }
    } finally { await p.exited; }
  });

  test("MCP does not fail, write or migrate while the archive is being created", async () => {
    const dir = tempDir();
    const file = join(dir, "archive.db");
    const s = new McpServer({ dataDir: dir });
    const p = await holdWriteLock(file, 700);
    try {
      const size = statSync(file).size;
      const t0 = performance.now();
      const r = s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "archive_stats", arguments: {} } })!;
      expect(r.result.isError).toBe(false);
      expect(r.result.content[0].text).toContain("archive is empty");
      expect(performance.now() - t0).toBeLessThan(10000);
      expect(statSync(file).size).toBe(size); // MCP wrote nothing
    } finally { await p.exited; }
    try {
      // after the other process finished, the archive is created normally and MCP picks it up
      new Archive(dir).close();
      expect(s.callTool("archive_stats", {})).toContain("archive is empty");
      expect(s.archiveMissing).toBe(false);
    } finally { s.close(); }
  });

  test("MCP polled constantly during a first import: neither side fails", async () => {
    const zip = join(tempDir(), "big.zip");
    writeFileSync(zip, buildBigChatGpt({ conversations: 300, messagesPerConversation: 10 }).zip);
    for (let round = 0; round < 4; round++) {
      const dir = join(tempDir(), `new-${round}`);
      const s = new McpServer({ dataDir: dir });
      const errors: string[] = [];
      try {
        const imp = Bun.spawn([process.execPath, main, "import", zip, "--data", dir], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
        let calls = 0;
        while (imp.exitCode === null) {
          for (const name of ["archive_stats", "search_conversations"]) {
            const r = s.handle({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name, arguments: { query: "отпуск" } } })!;
            if (r.error || r.result.isError) errors.push(JSON.stringify(r));
          }
          await Bun.sleep(1);
        }
        const err = await new Response(imp.stderr).text();
        expect(err).toBe("");
        expect(imp.exitCode).toBe(0);
        expect(errors).toEqual([]);
        expect(s.callTool("archive_stats", {})).toContain("Archive: 300 conversations");
      } finally { s.close(); }
    }
  }, 120000);
});

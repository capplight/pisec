// QA2-4: a running MCP server must see imports made after it started, including the case where
// the archive did not exist yet when it started (Claude Desktop starts it at launch). It must
// still create nothing while no archive exists.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Archive } from "../packages/core/src/archive.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

function conv(sid: string, text: string): OcaConversation {
  const at = "2026-03-01T10:00:00.000Z";
  return {
    oca: OCA_VERSION, id: ocaId("chatgpt", sid), source: "chatgpt", source_id: sid, title: `Разговор ${sid}`, created_at: at, updated_at: at,
    capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: "m0",
    messages: [{ id: "m0", parent: null, role: "user", created_at: at, content: [{ type: "text", text }] }],
  };
}

function importInto(dir: string, c: OcaConversation) {
  const a = new Archive(dir);
  const id = Number(a.db.query("INSERT INTO imports (source) VALUES ('chatgpt')").run().lastInsertRowid);
  a.upsertConversation(c, id);
  a.close();
}

describe("QA2-4: MCP sees imports made after it started", () => {
  test("archive created after the MCP server started", () => {
    const dir = join(tempDir(), "later");
    const s = new McpServer({ dataDir: dir });
    try {
      expect(s.callTool("archive_stats", {})).toContain("archive is empty");
      expect(s.callTool("search_conversations", { query: "отпуск" })).toContain("No conversations");
      expect(existsSync(dir)).toBe(false);

      importInto(dir, conv("a1", "Планирую отпуск в мае, мой адрес ivan.petrov@example.com"));
      expect(s.archiveMissing).toBe(false);
      expect(s.callTool("archive_stats", {})).toContain("Archive: 1 conversations");
      const hit = s.callTool("search_conversations", { query: "отпуск" });
      expect(hit).toContain("Разговор a1");
      // the PII filter still applies after switching to the real archive
      const r = s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_conversation", arguments: { id: ocaId("chatgpt", "a1") } } })!;
      expect(r.result.content[0].text).toContain("[email]");
      expect(r.result.content[0].text).not.toContain("ivan.petrov");
    } finally { s.close(); }
  });

  test("existing archive: a later import is visible without a restart", () => {
    const dir = tempDir();
    importInto(dir, conv("b1", "первый разговор про налоги"));
    const s = new McpServer({ dataDir: dir });
    try {
      expect(s.callTool("search_conversations", { query: "отпуск" })).toContain("No conversations");
      importInto(dir, conv("b2", "второй разговор про отпуск"));
      expect(s.callTool("search_conversations", { query: "отпуск" })).toContain("Разговор b2");
      expect(s.callTool("archive_stats", {})).toContain("Archive: 2 conversations");
    } finally { s.close(); }
  });

  test("the pii_mcp setting changed while MCP runs takes effect", () => {
    const dir = tempDir();
    importInto(dir, conv("c1", "почта ivan.petrov@example.com"));
    const s = new McpServer({ dataDir: dir });
    const read = () => s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_conversation", arguments: { id: ocaId("chatgpt", "c1") } } })!.result.content[0].text as string;
    try {
      const a = new Archive(dir); a.setSetting("pii_mcp", "off"); a.close();
      expect(read()).toContain("ivan.petrov@example.com");
      const b = new Archive(dir); b.setSetting("pii_mcp", "mask"); b.close();
      expect(read()).not.toContain("ivan.petrov");
    } finally { s.close(); }
  });
});

// QA3-4: when get_conversation cuts right after a label such as "password=", the
// "[truncated: N more characters …]" note must stay readable. The whole response used to be
// masked again, and "[truncated:" after "password=" was taken for the password ("[secret] 4142 more…").
import { afterAll, describe, expect, test } from "bun:test";
import { Archive } from "../packages/core/src/archive.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

// Fictional values only.
const UNIT = "password=Qwerty12345 пароль: Секрет12345 token: abcdefgh12345678 api_key=zyxwvuts98765432 ";

function conv(sid: string, text: string): OcaConversation {
  const at = "2026-03-01T10:00:00.000Z";
  return {
    oca: OCA_VERSION, id: ocaId("chatgpt", sid), source: "chatgpt", source_id: sid, title: "Пароли", created_at: at, updated_at: at,
    capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: "m0",
    messages: [{ id: "m0", parent: null, role: "user", created_at: at, content: [{ type: "text", text: "x".repeat(500) + " " + UNIT.repeat(60) }] }],
  };
}

const dataDir = tempDir();
const c = conv("p1", "");
{
  const a = new Archive(dataDir);
  a.db.query("INSERT INTO imports (id, source) VALUES (1, 'test')").run();
  a.upsertConversation(c, 1);
  a.close();
}
const mcp = new McpServer({ dataDir });
afterAll(() => mcp.close());

const NOTE = /\n\n\[truncated: (\d+) more characters\. Use get_messages with a message id to read a specific part\.\]$/;

describe("QA3-4: the truncation note is never masked", () => {
  test("every max_tokens from 200 to 1400", () => {
    const full = mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_conversation", arguments: { id: c.id, max_tokens: 50000 } } })!.result.content[0].text as string;
    expect(full).not.toContain("[truncated:");
    for (const s of ["Qwerty", "Секрет", "abcdefgh", "zyxwvuts"]) expect(full).not.toContain(s);
    let afterLabel = 0;
    for (let t = 200; t <= 1400; t++) {
      const out = mcp.handle({ jsonrpc: "2.0", id: t, method: "tools/call", params: { name: "get_conversation", arguments: { id: c.id, max_tokens: t } } })!.result.content[0].text as string;
      const m = NOTE.exec(out);
      expect(m, `max_tokens ${t}: ${out.slice(-160)}`).not.toBeNull();
      const body = out.slice(0, m!.index);
      expect(body.length + Number(m![1])).toBe(full.length);
      expect(full.startsWith(body)).toBe(true);
      for (const s of ["Qwerty", "Секрет", "abcdefgh", "zyxwvuts"]) expect(body).not.toContain(s);
      if (/(password=|пароль: |token: |api_key=)$/.test(body)) afterLabel++;
    }
    expect(afterLabel).toBeGreaterThan(0); // the cut did land right after a label
  });
});

// QA-1: the PII mask must not be bypassed by search highlighting (MCP) or by truncation (copy context).
import { afterAll, describe, expect, test } from "bun:test";
import { Archive } from "../packages/core/src/archive.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { maskedContextPack } from "../packages/core/src/render.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { startServer } from "../packages/web/server.ts";
import { tempDir } from "./helpers.ts";

// All values are fictional: example.com, a test card number, a phone with a non-existent 000 code, FAKE keys.
const PII_TEXT =
  "email ivan.petrov@example.com, телефон +7 000 123 45 67, карта 4111 1111 1111 1111, " +
  "ключ sk-ant-api03-FAKEAAAAAAAAAAAAAAAAAAAAAAAAAA, sk-proj-FAKEBBBBBBBBBBBBBBBBBBBBBBBB, password=hunter22secret";

/** Fragments that must never appear in masked output. */
const SECRETS = ["ivan", "@example", "123 45 67", "1111 1111", "FAKEAAAA", "FAKEBBBB", "hunter22", "sk-ant", "sk-proj"];

function conv(): OcaConversation {
  const at = "2026-03-01T10:00:00.000Z";
  return {
    oca: OCA_VERSION, id: ocaId("chatgpt", "pii1"), source: "chatgpt", source_id: "pii1", title: "Реквизиты", created_at: at, updated_at: at,
    capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: "m1",
    messages: [
      { id: "m0", parent: null, role: "user", created_at: at, content: [{ type: "text", text: PII_TEXT }] },
      { id: "m1", parent: "m0", role: "assistant", created_at: at, content: [{ type: "text", text: "Записал." }] },
    ],
  };
}

const dataDir = tempDir();
{
  const a = new Archive(dataDir);
  a.db.query("INSERT INTO imports (id, source) VALUES (1, 'test')").run();
  a.upsertConversation(conv(), 1);
  a.close();
}
const mcp = new McpServer({ dataDir });
afterAll(() => mcp.close());

const tool = (name: string, args: Record<string, unknown>) =>
  mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })!.result.content[0].text as string;

const QUERIES = ["4111", "123", "sk", "ant", "proj", "petrov", "example", "password", "ivan.petrov@example.com", "hunter22secret", "FAKEAAAAAAAAAAAAAAAAAAAAAAAAAA", "email"];

describe("QA-1: MCP search snippets keep PII masked", () => {
  for (const q of QUERIES) {
    test(`query ${q}`, () => {
      const out = tool("search_conversations", { query: q });
      if (!out.startsWith("No conversations")) expect(out).toContain("Реквизиты");
      for (const s of SECRETS) if (!q.includes(s)) expect(out).not.toContain(s);
      // a highlight must never sit inside a masked value
      expect(out).not.toMatch(/\*\*[^*\n]*\*\*[.@-]/);
    });
  }

  test("search hit is found and the snippet shows mask labels", () => {
    const out = tool("search_conversations", { query: "email" });
    expect(out).toContain("[email]");
    expect(out).toContain("[card]");
    expect(out).toContain("[phone]");
    expect(out).toContain("[api-key]");
  });

  test("get_messages and get_conversation are masked", () => {
    const id = /id: (oca:\S+)/.exec(tool("search_conversations", { query: "email" }))![1];
    for (const out of [tool("get_messages", { id, around_message_id: "m0" }), tool("get_conversation", { id })]) {
      for (const s of SECRETS) expect(out).not.toContain(s);
      expect(out).toContain("[card]");
    }
  });
});

describe("QA-1: web copy context keeps PII masked", () => {
  test("whole conversation, message selection and PII in the topic", async () => {
    const srv = startServer({ dataDir });
    try {
      const h = { "X-Pisec-Token": srv.token, "content-type": "application/json" };
      const b = `http://127.0.0.1:${srv.port}`;
      const id = ocaId("chatgpt", "pii1");
      for (const body of [{ ids: [id] }, { ids: [id], messageIds: { [id]: ["m0"] }, topic: "ivan.petrov@example.com 4111 1111 1111 1111" }]) {
        const r = await (await fetch(b + "/api/context", { method: "POST", headers: h, body: JSON.stringify(body) })).json();
        expect(r.pii).toBe("mask");
        for (const s of SECRETS) expect(r.text).not.toContain(s);
        expect(r.masked.card).toBeGreaterThan(0);
      }
    } finally { srv.stop(); }
  });

  test("truncation to the size limit cannot cut a value in half before masking", () => {
    for (let max = 300; max < 700; max += 7) {
      const out = maskedContextPack([{ conversation: conv() }], { maxChars: max, pii: "mask" }).text;
      for (const s of ["1111 11", "ivan.pe", "hunter22", "FAKEAAAA", "123 45"]) expect(out).not.toContain(s);
    }
  });
});

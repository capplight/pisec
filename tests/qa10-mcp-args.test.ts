// QA-10: MCP numeric arguments are validated and clamped to the schema.
import { afterAll, describe, expect, test } from "bun:test";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { ocaId, OCA_VERSION } from "../packages/core/src/oca.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

const dataDir = tempDir();
{
  const a = new Archive(dataDir);
  importZip(a, buildFixtureSet()["chatgpt-parts.zip"]);
  // ~400 000 characters: far more than 50 000 tokens * 3 chars
  const at = "2026-01-01T00:00:00.000Z";
  a.upsertConversation({
    oca: OCA_VERSION, id: ocaId("chatgpt", "big"), source: "chatgpt", source_id: "big", title: "Большой разговор", created_at: at, updated_at: at,
    capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: "m199",
    messages: Array.from({ length: 200 }, (_, i) => ({ id: `m${i}`, parent: i ? `m${i - 1}` : null, role: i % 2 ? "assistant" : "user", created_at: at, content: [{ type: "text", text: "слово ".repeat(330) }] })),
  } as never, (a.db.query("SELECT max(id) AS id FROM imports").get() as { id: number }).id);
  a.close();
}
const srv = new McpServer({ dataDir });
afterAll(() => srv.close());
const call = (name: string, args: Record<string, unknown>) => {
  const r = srv.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })!;
  return { text: r.result.content[0].text as string, isError: r.result.isError as boolean };
};
const hit = () => {
  const s = call("search_conversations", { query: "Кисловодск", limit: 1 }).text;
  return { id: /id: (oca:\S+)/.exec(s)![1], mid: /message_id: (\S+)/.exec(s)![1] };
};

describe("QA-10: MCP numbers", () => {
  test("non-numeric window / max_tokens / limit is an error, not an empty answer", () => {
    const { id, mid } = hit();
    for (const [name, args] of [
      ["get_messages", { id, around_message_id: mid, window: "abc" }],
      ["get_messages", { id, around_message_id: mid, window: 1.5 }],
      ["get_conversation", { id, max_tokens: "lots" }],
      ["search_conversations", { query: "Кисловодск", limit: "ten" }],
      ["search_conversations", { query: "Кисловодск", from: "bad-date" }],
      ["search_conversations", { query: "Кисловодск", to: "2024-13-45" }],
    ] as const) {
      const r = call(name, args as Record<string, unknown>);
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/must be (an integer|a date)/);
    }
  });

  test("max_tokens is capped at 50 000 from the schema", () => {
    const id = ocaId("chatgpt", "big");
    const r = call("get_conversation", { id, max_tokens: 999999999 });
    expect(r.isError).toBe(false);
    expect(r.text.length).toBeLessThanOrEqual(50000 * 3 + 200);
    expect(r.text).toContain("[truncated:");
    const small = call("get_conversation", { id, max_tokens: 1 });
    expect(small.text.length).toBeLessThanOrEqual(200 * 3 + 200);
  });

  test("window is clamped to 0..20 and numeric strings are accepted", () => {
    const { id, mid } = hit();
    expect(call("get_messages", { id, around_message_id: mid, window: 999 }).isError).toBe(false);
    expect(call("get_messages", { id, around_message_id: mid, window: -3 }).text).toContain("<- match");
    expect(call("get_messages", { id, around_message_id: mid, window: "2" }).text).toContain("<- match");
  });
});

// QA2-1: get_conversation must mask the full text first and only then cut it to max_tokens,
// and a cut must never land inside a mask label or leave a piece of a raw value.
import { afterAll, describe, expect, test } from "bun:test";
import { Archive } from "../packages/core/src/archive.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { cutMasked } from "../packages/core/src/pii.ts";
import { maskedContextPack } from "../packages/core/src/render.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

// Fictional values only: example.com, a test card, a phone with the non-existent 000 code.
const UNIT = "ivan.petrov@example.com 4111 1111 1111 1111 +7 000 123 45 67 ";
const RAW = ["ivan", "petrov", "example", "@", "4111", "1111", "123 45", "45 67"];

function conv(sid: string, text: string): OcaConversation {
  const at = "2026-03-01T10:00:00.000Z";
  return {
    oca: OCA_VERSION, id: ocaId("chatgpt", sid), source: "chatgpt", source_id: sid, title: "Граница", created_at: at, updated_at: at,
    capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: "m1",
    messages: [
      { id: "m0", parent: null, role: "user", created_at: at, content: [{ type: "text", text }] },
      { id: "m1", parent: "m0", role: "assistant", created_at: at, content: [{ type: "text", text: "Ок." }] },
    ],
  };
}

const dataDir = tempDir();
const boundary = conv("b1", "x".repeat(600) + " " + UNIT.repeat(40));
const many = conv("b2", Array.from({ length: 5000 }, (_, i) => `u${i}.petrov@example.com 4111 1111 1111 1111`).join("\n"));
{
  const a = new Archive(dataDir);
  a.db.query("INSERT INTO imports (id, source) VALUES (1, 'test')").run();
  a.upsertConversation(boundary, 1);
  a.upsertConversation(many, 1);
  a.close();
}
const mcp = new McpServer({ dataDir });
afterAll(() => mcp.close());

const tool = (name: string, args: Record<string, unknown>) =>
  mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })!.result.content[0].text as string;

function checkNoLeak(out: string) {
  // the "[truncated: N more characters]" note may itself contain digits such as 1111
  const body = out.split("\n\n[truncated:")[0];
  for (const s of RAW) expect(body).not.toContain(s);
  // the visible part must not end inside a label such as "[ema" or "[car"
  expect(body).not.toMatch(/\[[a-z-]*$/);
}

describe("QA2-1: get_conversation masks before truncating", () => {
  test("default max_tokens on a conversation with 5000 e-mails and cards", () => {
    const out = tool("get_conversation", { id: many.id });
    expect(out).toContain("[truncated:");
    expect(out).toContain("[email]");
    checkNoLeak(out);
  });

  test("max_tokens 50000 (the masked text is shorter than the raw one and now fits)", () => {
    const out = tool("get_conversation", { id: many.id, max_tokens: 50000 });
    checkNoLeak(out);
    expect(out.split("[email]").length - 1).toBe(5000);
  });

  test("every cut position across the values (max_tokens 200..420)", () => {
    for (let t = 200; t <= 420; t++) {
      const out = tool("get_conversation", { id: boundary.id, max_tokens: t });
      expect(out).toContain("[truncated:");
      checkNoLeak(out);
    }
  });
});

describe("QA2-1: cutMasked never splits a mask label", () => {
  test("cut inside a label backs off to the label start", () => {
    const s = "abc [email] def";
    for (let n = 5; n <= 10; n++) expect(cutMasked(s, n)).toBe("abc ");
    expect(cutMasked(s, 11)).toBe("abc [email]");
    expect(cutMasked(s, 4)).toBe("abc ");
    expect(cutMasked(s, 100)).toBe(s);
  });

  test("a bracket that is not a label is cut normally", () => {
    expect(cutMasked("see [1] and [note x] here", 14)).toBe("see [1] and [n");
  });

  test("copy context: cut never ends inside a label", () => {
    for (let max = 300; max <= 420; max++) {
      const r = maskedContextPack([{ conversation: boundary }], { pii: "mask", maxChars: max });
      for (const s of RAW) expect(r.text).not.toContain(s);
      expect(r.text).not.toMatch(/\[[a-z-]*…/);
    }
  });
});

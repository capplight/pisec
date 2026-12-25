// QA3-5: cutting text to a size limit (MCP get_conversation, "copy context") must not split a
// character: not half of a surrogate pair (an emoji became "\uD83D" → "�"), and not a grapheme
// such as a ZWJ family, a flag, a skin-tone emoji or a letter with a combining mark.
import { afterAll, describe, expect, test } from "bun:test";
import { Archive } from "../packages/core/src/archive.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { cutMasked } from "../packages/core/src/pii.ts";
import { maskedContextPack } from "../packages/core/src/render.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { tempDir } from "./helpers.ts";

const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function boundaries(s: string): Set<number> {
  const b = new Set<number>([s.length]);
  for (const g of seg.segment(s)) b.add(g.index);
  return b;
}
const loneHigh = (s: string) => /[\uD800-\uDBFF]$/.test(s);

const UNIT = "Привет 😀 семья 👨‍👩‍👧 флаг 🇰🇿 палец 👍🏽 и\u0306 почта ivan.petrov@example.com ";

describe("QA3-5: cutting never splits a character", () => {
  test("cutMasked: every limit lands on a grapheme boundary", () => {
    const s = UNIT.repeat(5);
    const b = boundaries(s);
    for (let n = 1; n <= s.length + 2; n++) {
      const cut = cutMasked(s, n);
      expect(cut.length).toBeLessThanOrEqual(n);
      expect(s.startsWith(cut)).toBe(true);
      expect(b.has(cut.length), `n=${n} cut=${JSON.stringify(cut.slice(-6))}`).toBe(true);
      expect(n - cut.length).toBeLessThan(20); // backs off only by one grapheme (or a mask label)
    }
  });

  const dataDir = tempDir();
  const c: OcaConversation = (() => {
    const at = "2026-03-01T10:00:00.000Z";
    return {
      oca: OCA_VERSION, id: ocaId("chatgpt", "e1"), source: "chatgpt", source_id: "e1", title: "Эмодзи", created_at: at, updated_at: at,
      capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: "m0",
      messages: [{ id: "m0", parent: null, role: "user", created_at: at, content: [{ type: "text", text: UNIT.repeat(80) }] }],
    };
  })();
  {
    const a = new Archive(dataDir);
    a.db.query("INSERT INTO imports (id, source) VALUES (1, 'test')").run();
    a.upsertConversation(c, 1);
    a.close();
  }
  const mcp = new McpServer({ dataDir });
  afterAll(() => mcp.close());

  test("MCP get_conversation: no half character before the truncation note", () => {
    const get = (t: number) => mcp.handle({ jsonrpc: "2.0", id: t, method: "tools/call", params: { name: "get_conversation", arguments: { id: c.id, max_tokens: t } } })!.result.content[0].text as string;
    const full = get(50000);
    const b = boundaries(full);
    for (let t = 200; t <= 1400; t++) {
      const out = get(t);
      const i = out.indexOf("\n\n[truncated: ");
      expect(i).toBeGreaterThan(0);
      const body = out.slice(0, i);
      expect(loneHigh(body)).toBe(false);
      expect(b.has(body.length), `max_tokens ${t}`).toBe(true);
      expect(out).toContain(`[truncated: ${full.length - body.length} more characters`);
    }
  });

  test("copy context: no half character at the cut", () => {
    for (let max = 400; max <= 1400; max++) {
      const r = maskedContextPack([{ conversation: c }], { lang: "ru", pii: "mask", maxChars: max });
      const cutAt = r.text.indexOf("…");
      expect(cutAt).toBeGreaterThan(0);
      expect(loneHigh(r.text.slice(0, cutAt))).toBe(false);
      expect(r.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(r.text).not.toMatch(/\u200D…/); // a ZWJ family is not cut in the middle
    }
  });
});

// QA-6: importing a very long conversation is linear, not quadratic.
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import type { OcaMessage } from "../packages/core/src/oca.ts";
import { breakCycles } from "../packages/core/src/tree.ts";
import { tempDir } from "./helpers.ts";

const msg = (id: string, parent: string | null): OcaMessage => ({ id, parent, role: "user", created_at: null, content: [] });
const chain = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`m${i}`, msg(`m${i}`, i ? `m${i - 1}` : null)] as const));

/** A linear ChatGPT conversation with n messages, in the export's mapping format. */
function longChatGptZip(n: number): Uint8Array {
  const mapping: Record<string, unknown> = { root: { id: "root", message: null, parent: null, children: ["n0"] } };
  for (let i = 0; i < n; i++) {
    mapping[`n${i}`] = {
      id: `n${i}`, parent: i ? `n${i - 1}` : "root", children: i + 1 < n ? [`n${i + 1}`] : [],
      message: { id: `n${i}`, author: { role: i % 2 ? "assistant" : "user" }, create_time: 1700000000 + i, content: { content_type: "text", parts: [`сообщение номер ${i} про длинный разговор`] }, status: "finished_successfully", metadata: {} },
    };
  }
  const conv = { id: "long-1", conversation_id: "long-1", title: "Очень длинный разговор", create_time: 1700000000, update_time: 1700000000 + n, mapping, current_node: `n${n - 1}` };
  return zipSync({ "conversations.json": strToU8(JSON.stringify([conv])), "chat.html": strToU8("<html></html>") }, { level: 1 });
}

describe("QA-6: long conversations", () => {
  test("breakCycles on a 20 000-message chain is fast and keeps every link", () => {
    const m = chain(20000);
    const t0 = performance.now();
    breakCycles(m);
    const ms = performance.now() - t0;
    expect([...m.values()].filter((x) => x.parent === null).length).toBe(1);
    expect(ms).toBeLessThan(1000); // was ~24 s
  });

  test("breakCycles still breaks cycles and keeps the tail attached", () => {
    const m = new Map([["a", msg("a", "c")], ["b", msg("b", "a")], ["c", msg("c", "b")], ["t", msg("t", "c")], ["self", msg("self", "self")]]);
    breakCycles(m);
    // exactly one link of the a→c→b→a cycle is cut, the tail t keeps its parent, the self-loop is cut
    expect(["a", "b", "c"].filter((id) => m.get(id)!.parent === null).length).toBe(1);
    expect(m.get("t")!.parent).toBe("c");
    expect(m.get("self")!.parent).toBeNull();
    // no cycles remain
    for (const start of m.values()) {
      const seen = new Set<string>();
      for (let cur: OcaMessage | undefined = start; cur; cur = cur.parent ? m.get(cur.parent) : undefined) {
        expect(seen.has(cur.id)).toBe(false);
        seen.add(cur.id);
      }
    }
  });

  test("importing a 20 000-message ChatGPT conversation takes seconds, twice", () => {
    const zip = longChatGptZip(20000);
    const a = new Archive(tempDir());
    try {
      let t0 = performance.now();
      const s = importZip(a, zip, { filename: "long.zip" });
      const first = performance.now() - t0;
      expect(s.ok).toBe(true);
      expect(s.newMessages).toBe(20000);
      t0 = performance.now();
      const again = importZip(a, zip, { filename: "long.zip" });
      const second = performance.now() - t0;
      expect(again.newMessages).toBe(0);
      // generous bounds: was 26.7 s per import on the QA laptop
      expect(first).toBeLessThan(10000);
      expect(second).toBeLessThan(10000);
    } finally { a.close(); }
  }, 60000);
});

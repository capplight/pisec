// QA2-3 / QA-8: an import must never mark other conversations as "not in the latest export".
// Exports carry no reliable account id and may be partial or older, so any automatic guess gave
// false flags (another account, a partial export, an older export imported again).
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { tempDir, withArchive } from "./helpers.ts";

function zipOf(ids: string[]): Uint8Array {
  const convs = ids.map((id, i) => ({
    id, conversation_id: id, title: `Разговор ${id}`, create_time: 1700000000 + i, update_time: 1700000001 + i, current_node: "a",
    mapping: {
      root: { id: "root", message: null, parent: null, children: ["a"] },
      a: { id: "a", parent: "root", children: [], message: { id: "a", author: { role: "user" }, create_time: 1700000000 + i, content: { content_type: "text", parts: [`текст ${id}`] }, metadata: {} } },
    },
  }));
  return zipSync({ "conversations.json": strToU8(JSON.stringify(convs)), "chat.html": strToU8("<html></html>") });
}
const ids = (p: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${p}${from + i}`);
const marked = (a: Archive) => (a.db.query("SELECT count(*) AS n FROM conversations WHERE missing = 1").get() as { n: number }).n;

describe("QA2-3: no false 'not in the latest export' marks", () => {
  test("(a) two ChatGPT accounts, then a newer export of account A", () => {
    withArchive((a) => {
      importZip(a, zipOf(ids("a", 1, 17)));
      importZip(a, zipOf(ids("b", 1, 17)));
      const s = importZip(a, zipOf(ids("a", 1, 19)));
      expect(s.ok).toBe(true);
      expect(marked(a)).toBe(0);
    });
  });

  test("(b) a partial export with 11 of 17 known conversations", () => {
    withArchive((a) => {
      importZip(a, zipOf(ids("c", 1, 17)));
      importZip(a, zipOf(ids("c", 1, 11)));
      expect(marked(a)).toBe(0);
    });
  });

  test("(c) an older export of 10 imported again after a newer one of 17", () => {
    withArchive((a) => {
      importZip(a, zipOf(ids("d", 1, 17)));
      importZip(a, zipOf(ids("d", 1, 10)));
      expect(marked(a)).toBe(0);
    });
  });

  test("marks left by an earlier version are cleared when the archive is opened", () => {
    const dir = tempDir();
    const a = new Archive(dir);
    importZip(a, zipOf(ids("e", 1, 3)));
    a.db.exec("UPDATE conversations SET missing = 1; PRAGMA user_version = 1");
    a.close();
    const b = new Archive(dir);
    try { expect(marked(b)).toBe(0); } finally { b.close(); }
  });
});

// QA2-6: an export where every conversation has no messages at all is a failure (like QA-7),
// not "✓ 17 conversations, 0 new messages" with 17 empty conversations in the archive.
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { importZip } from "../packages/core/src/import.ts";
import { count, withArchive } from "./helpers.ts";

const emptyMappings = zipSync({
  "conversations.json": strToU8(JSON.stringify(Array.from({ length: 17 }, (_, i) => ({ id: `e${i}`, conversation_id: `e${i}`, title: `Пустой ${i}`, create_time: 1700000000, update_time: 1700000000, mapping: {} })))),
  "chat.html": strToU8("<html></html>"),
});

describe("QA2-6: all conversations empty", () => {
  test("is reported as a failure and imports nothing", () => {
    withArchive((a) => {
      const s = importZip(a, emptyMappings, { filename: "empty.zip" });
      expect(s.ok).toBe(false);
      expect(s.error).toContain("no messages could be read");
      expect(count(a, "conversations")).toBe(0);
      expect(count(a, "imports")).toBe(0);
    });
  });

  test("importing the same full export twice is still fine", () => {
    withArchive((a) => {
      const F = buildFixtureSet();
      expect(importZip(a, F["chatgpt-parts.zip"]).ok).toBe(true);
      const again = importZip(a, F["chatgpt-parts.zip"]);
      expect(again.ok).toBe(true);
      expect(again.newMessages).toBe(0);
    });
  });
});

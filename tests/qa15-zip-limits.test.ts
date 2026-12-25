// QA-15: zip bombs: an entry may not inflate beyond its declared size or beyond the size limit.
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { importZip } from "../packages/core/src/import.ts";
import { MAX_ENTRY_SIZE, ZipError, ZipReader } from "../packages/core/src/zip.ts";
import { withArchive } from "./helpers.ts";

const MB = 1024 * 1024;

/** Sets the uncompressed size of every entry in the central directory (a lying zip). */
function lieAboutSize(zip: Uint8Array, size: number): Uint8Array {
  const out = zip.slice();
  const dv = new DataView(out.buffer);
  for (let i = 0; i + 46 <= out.length; i++) if (dv.getUint32(i, true) === 0x02014b50) dv.setUint32(i + 24, size, true);
  return out;
}

describe("QA-15: zip size limits", () => {
  test("the default limit is set and sane", () => {
    expect(MAX_ENTRY_SIZE).toBeGreaterThanOrEqual(256 * MB);
    expect(MAX_ENTRY_SIZE).toBeLessThanOrEqual(2048 * MB);
  });

  test("an entry above the limit is refused before inflating", () => {
    const zip = zipSync({ "big.txt": new Uint8Array(3 * MB) }, { level: 6 });
    const r = new ZipReader(zip, { maxEntrySize: 2 * MB });
    expect(() => r.read("big.txt")).toThrow(ZipError);
    expect(() => r.read("big.txt")).toThrow(/too large/);
    // under the limit it reads fine
    expect(new ZipReader(zip, { maxEntrySize: 4 * MB }).read("big.txt").length).toBe(3 * MB);
  });

  test("an entry that inflates beyond its declared size is refused", () => {
    const zip = lieAboutSize(zipSync({ "conversations.json": new Uint8Array(5 * MB).fill(32) }, { level: 6 }), 100);
    const r = new ZipReader(zip);
    expect(r.entries[0].size).toBe(100);
    expect(() => r.read("conversations.json")).toThrow(/larger than declared/);
  });

  test("importing such a zip fails cleanly", () => {
    const zip = lieAboutSize(zipSync({ "conversations.json": strToU8("[" + " ".repeat(5 * MB) + "]"), "chat.html": strToU8("<html></html>") }, { level: 6 }), 10);
    withArchive((a) => {
      const s = importZip(a, zip, { filename: "bomb.zip" });
      expect(s.ok).toBe(false);
      expect(s.error).toContain("larger than declared");
    });
  });
});

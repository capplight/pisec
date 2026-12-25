// QA-7, QA-8, QA-16: import results that tell the truth and keep the archive clean.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { runCli } from "../packages/cli/main.ts";
import { importZip } from "../packages/core/src/import.ts";
import { startServer } from "../packages/web/server.ts";
import { count, tempDir, withArchive } from "./helpers.ts";

const F = buildFixtureSet();
const full = JSON.stringify([{ id: "x", title: "t".repeat(500), mapping: {} }]);
/** conversations.json cut at 100 bytes, as in the QA scenario. */
const truncated = zipSync({ "conversations.json": strToU8(full.slice(0, 100)), "chat.html": strToU8("<html></html>") });
/** A valid export with no conversations at all. */
const empty = zipSync({ "conversations.json": strToU8("[]"), "chat.html": strToU8("<html></html>") });

function oneConversationZip(id: string): Uint8Array {
  const conv = {
    id, conversation_id: id, title: "Один разговор", create_time: 1700000000, update_time: 1700000001, current_node: "a",
    mapping: {
      root: { id: "root", message: null, parent: null, children: ["a"] },
      a: { id: "a", parent: "root", children: [], message: { id: "a", author: { role: "user" }, create_time: 1700000000, content: { content_type: "text", parts: ["привет"] }, metadata: {} } },
    },
  };
  return zipSync({ "conversations.json": strToU8(JSON.stringify([conv])), "chat.html": strToU8("<html></html>") });
}

const rawFiles = (dir: string) => (existsSync(join(dir, "raw")) ? readdirSync(join(dir, "raw")) : []);

describe("QA-7: an export where nothing could be read is a failure", () => {
  for (const [name, zip, msg] of [["truncated JSON", truncated, "no conversations could be read"], ["empty export", empty, "no conversations"]] as const) {
    test(`core: ${name}`, () => {
      withArchive((a, dir) => {
        const s = importZip(a, zip, { filename: "qa.zip" });
        expect(s.ok).toBe(false);
        expect(s.error).toContain(msg);
        expect(count(a, "imports")).toBe(0);
        expect(rawFiles(dir)).toEqual([]); // QA-16
      });
    });
  }

  test("truncated JSON: the reason is in the error", () => {
    withArchive((a) => {
      const s = importZip(a, truncated, { filename: "qa.zip" });
      expect(s.error).toContain("conversations.json");
    });
  });

  test("CLI exits with 1 and prints ✗", async () => {
    const dir = tempDir();
    const file = join(dir, "qa-truncated-json.zip");
    writeFileSync(file, truncated);
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["import", file, "--data", join(dir, "data")], { out: (s) => out.push(s), err: (s) => err.push(s) });
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("✗ qa-truncated-json.zip");
    expect(out.join("\n")).not.toContain("✓");
  });

  test("web answers 400 with ok: false", async () => {
    const srv = startServer({ dataDir: tempDir() });
    try {
      const r = await fetch(`http://127.0.0.1:${srv.port}/api/import`, { method: "POST", headers: { "X-Pisec-Token": srv.token, "x-filename": "qa.zip" }, body: truncated });
      expect(r.status).toBe(400);
      expect((await r.json()).ok).toBe(false);
    } finally { srv.stop(); }
  });
});

describe("QA-16: raw/ keeps only exports that were imported", () => {
  test("a successful import keeps its zip, a failed one does not", () => {
    withArchive((a, dir) => {
      expect(importZip(a, truncated).ok).toBe(false);
      expect(importZip(a, F["broken-unknown.zip"]).ok).toBe(false);
      expect(rawFiles(dir)).toEqual([]);
      expect(importZip(a, F["claude.zip"]).ok).toBe(true);
      expect(rawFiles(dir).length).toBe(1);
    });
  });
});

describe("QA-8: a partial export does not mark the whole archive as missing", () => {
  const missingCount = (a: Parameters<Parameters<typeof withArchive>[0]>[0]) => (a.db.query("SELECT count(*) AS n FROM conversations WHERE missing = 1").get() as { n: number }).n;

  test("a 1-conversation zip after a full export", () => {
    withArchive((a) => {
      importZip(a, F["chatgpt-parts.zip"]);
      const s = importZip(a, oneConversationZip("other-account-1"));
      expect(s.ok).toBe(true);
      expect(s.missingInThisExport).toBe(0);
      expect(missingCount(a)).toBe(0);
    });
  });

  test("a small zip with one known conversation", () => {
    withArchive((a) => {
      importZip(a, F["chatgpt-parts.zip"]);
      const known = (a.db.query("SELECT source_id FROM conversations WHERE source = 'chatgpt' LIMIT 1").get() as { source_id: string }).source_id;
      const s = importZip(a, oneConversationZip(known));
      expect(s.missingInThisExport).toBe(0);
      expect(missingCount(a)).toBe(0);
    });
  });

  test("Claude export split over several zips", () => {
    withArchive((a) => {
      importZip(a, oneConversationZip("part-1"));
      importZip(a, oneConversationZip("part-2"));
      importZip(a, oneConversationZip("part-3"));
      expect(missingCount(a)).toBe(0);
    });
  });

  // QA2-3 replaced the 50% heuristic: an older export imported after a newer one used to mark
  // the newer conversations. No import marks anything automatically now.
  test("an older export after a newer one marks nothing (QA2-3)", () => {
    withArchive((a) => {
      importZip(a, F["chatgpt-parts-newer.zip"]);
      const s = importZip(a, F["chatgpt-parts.zip"]);
      expect(s.ok).toBe(true);
      expect(s.missingInThisExport).toBe(0);
      expect(missingCount(a)).toBe(0);
    });
  });
});

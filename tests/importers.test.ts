import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { buildFixtureSet, extraCount, generateConversations } from "../fixtures/generator/index.ts";
import { importZip } from "../packages/core/src/import.ts";
import { activeBranch, validateConversation } from "../packages/core/src/oca.ts";
import { count, withArchive } from "./helpers.ts";

const F = buildFixtureSet();
const SEED = 42;

describe("ChatGPT importer", () => {
  test("imports the parts layout with branches and attachments", () => {
    withArchive((a) => {
      const s = importZip(a, F["chatgpt-parts.zip"], { filename: "chatgpt-parts.zip" });
      expect(s.error).toBeUndefined();
      expect(s.source).toBe("chatgpt");
      expect(s.conversations).toBe(24);
      expect(s.warnings).toEqual([]);
      const gen = generateConversations({ seed: SEED, count: 24, vendor: "chatgpt" });
      expect(count(a, "messages")).toBe(gen.reduce((n, c) => n + c.messages.length, 0));
      let branched = 0, available = 0, missing = 0;
      for (const g of gen) {
        const c = a.getConversation(`oca:chatgpt:${g.id}`)!;
        expect(validateConversation(c)).toEqual([]);
        expect(c.title).toBe(g.title);
        expect(c.active_leaf).toBe(g.currentNode);
        expect(c.messages.length).toBe(g.messages.length);
        const parents = new Map<string | null, number>();
        for (const m of c.messages) parents.set(m.parent, (parents.get(m.parent) ?? 0) + 1);
        if ([...parents.values()].some((n) => n > 1)) branched++;
        // the active branch ends at current_node and starts at a root
        const br = activeBranch(c.messages, c.active_leaf);
        expect(br[0].parent).toBeNull();
        expect(br.at(-1)!.id).toBe(g.currentNode);
        for (const [ref, att] of Object.entries(c.attachments ?? {})) {
          if (att.available) { available++; expect(existsSync(a.blobPath(ref)!)).toBe(true); }
          else { missing++; expect(ref.startsWith("missing:")).toBe(true); }
        }
      }
      expect(branched).toBeGreaterThan(3);
      expect(available).toBeGreaterThan(0);
      expect(missing).toBeGreaterThan(0);
    });
  });

  test("parts and legacy single-file layouts give the same result", () => {
    const dump = (zip: Uint8Array) => withArchive((a) => {
      importZip(a, zip);
      return a.db.query("SELECT conv_id, msg_id, parent, role, text FROM messages ORDER BY conv_id, msg_id").all();
    });
    expect(dump(F["chatgpt-single.zip"])).toEqual(dump(F["chatgpt-parts.zip"]));
  });

  test("code, thinking and generated images are typed parts; hidden system node is skipped", () => {
    withArchive((a) => {
      importZip(a, F["chatgpt-parts.zip"]);
      const all = a.db.query("SELECT content, role FROM messages WHERE content IS NOT NULL").all() as { content: string; role: string }[];
      const types = new Set(all.flatMap((r) => JSON.parse(r.content).map((p: { type: string }) => p.type)));
      expect(types.has("code")).toBe(true);
      expect(types.has("attachment")).toBe(true);
      expect(count(a, "messages WHERE role = 'system'")).toBe(0);
    });
  });
});

describe("re-import", () => {
  test("same zip twice adds nothing", () => {
    withArchive((a) => {
      importZip(a, F["chatgpt-parts.zip"]);
      const msgs = count(a, "messages"), convs = count(a, "conversations");
      const s = importZip(a, F["chatgpt-parts.zip"]);
      expect(s.alreadyImported).toBe(true);
      expect(s.newConversations).toBe(0);
      expect(s.newMessages).toBe(0);
      expect(count(a, "messages")).toBe(msgs);
      expect(count(a, "conversations")).toBe(convs);
      expect(count(a, "blobs")).toBeGreaterThan(0);
    });
  });

  test("newer zip adds only the new conversations and messages", () => {
    withArchive((a) => {
      importZip(a, F["chatgpt-parts.zip"]);
      const before = count(a, "messages");
      const g1 = generateConversations({ seed: SEED, count: 24, vendor: "chatgpt", generation: 1 });
      const g2 = generateConversations({ seed: SEED, count: 24, vendor: "chatgpt", generation: 2 });
      const total = (g: typeof g1) => g.reduce((n, c) => n + c.messages.length, 0);
      const s = importZip(a, F["chatgpt-parts-newer.zip"]);
      expect(s.newConversations).toBe(extraCount(24));
      expect(s.newMessages).toBe(total(g2) - total(g1));
      expect(s.updatedConversations).toBeGreaterThan(0);
      expect(count(a, "messages")).toBe(before + total(g2) - total(g1));
      const renamed = g2.find((c) => c.index === 3)!;
      expect(a.getConversation(`oca:chatgpt:${renamed.id}`)!.title).toBe(renamed.title);
      // importing the older export again changes nothing and keeps the newer title
      const back = importZip(a, F["chatgpt-parts.zip"]);
      expect(back.newMessages).toBe(0);
      expect(a.getConversation(`oca:chatgpt:${renamed.id}`)!.title).toBe(renamed.title);
      // ... and, since QA2-3, does not mark the newer conversations as "not in the latest export":
      // an older export imported again is not evidence that anything was deleted
      expect(back.missingInThisExport).toBe(0);
      expect(count(a, "conversations")).toBe(24 + extraCount(24));
      expect((a.db.query("SELECT count(*) AS n FROM conversations WHERE missing = 1").get() as { n: number }).n).toBe(0);
    });
  });

  test("claude newer export is merged by uuid", () => {
    withArchive((a) => {
      const s1 = importZip(a, F["claude.zip"]);
      const s2 = importZip(a, F["claude-newer.zip"]);
      expect(s1.newConversations).toBe(13);
      expect(s2.newConversations).toBe(extraCount(12));
      expect(s2.newMessages).toBeGreaterThan(0);
      expect(importZip(a, F["claude-newer.zip"]).newMessages).toBe(0);
    });
  });
});

describe("Claude importer", () => {
  test("imports conversations, thinking/tool parts, unknown parts kept", () => {
    withArchive((a) => {
      const s = importZip(a, F["claude.zip"]);
      expect(s.source).toBe("claude");
      expect(s.conversations).toBe(13);
      const rich = a.getConversation("oca:claude:c1a0de00-0000-4000-8000-00000000rich")!;
      expect(validateConversation(rich)).toEqual([]);
      const types = rich.messages[1].content.map((p) => p.type);
      expect(types).toEqual(["thinking", "tool_call", "tool_result", "text", "unknown"]);
      const any = a.getConversation(a.listConversations({ source: "claude" })[0].id)!;
      expect(any.url).toStartWith("https://claude.ai/chat/");
      for (const att of Object.values(any.attachments ?? {})) expect(att.available).toBe(false);
    });
  });
});

describe("broken inputs never crash", () => {
  for (const name of ["broken-not-a-zip.zip", "broken-empty.zip", "broken-unknown.zip", "broken-truncated.zip"]) {
    test(name, () => {
      withArchive((a) => {
        const s = importZip(a, F[name], { filename: name });
        expect(s.ok).toBe(false);
        expect(s.error).toBeTruthy();
        expect(count(a, "conversations")).toBe(0);
      });
    });
  }

  test("chatgpt with a broken part and weird conversations imports what it can", () => {
    withArchive((a) => {
      const s = importZip(a, F["chatgpt-broken-parts.zip"]);
      expect(s.ok).toBe(true);
      expect(s.warnings.some((w) => w.includes("conversations-001.json"))).toBe(true);
      expect(s.warnings.some((w) => w.includes("without id"))).toBe(true);
      expect(s.conversations).toBe(4 + 3);
      const w = a.getConversation("oca:chatgpt:weird-0001")!;
      expect(validateConversation(w)).toEqual([]);
      expect(w.title).toContain("Привет");
      expect(w.messages.find((m) => m.id === "b")!.parent).toBe("a");
      expect(w.messages.find((m) => m.id === "b")!.content[0].type).toBe("unknown");
      const cyc = a.getConversation("oca:chatgpt:weird-0003")!;
      expect(validateConversation(cyc)).toEqual([]);
      expect(cyc.messages.some((m) => m.parent === null)).toBe(true);
    });
  });

  test("claude weird export", () => {
    withArchive((a) => {
      const s = importZip(a, F["claude-weird.zip"]);
      expect(s.ok).toBe(true);
      expect(s.conversations).toBe(3);
      const c = a.getConversation("oca:claude:cw-2")!;
      expect(validateConversation(c)).toEqual([]);
      expect(c.messages.find((m) => m.id === "m2")!.parent).toBe("m1");
    });
  });
});

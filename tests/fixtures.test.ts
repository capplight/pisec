import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { buildFixtureSet, generateConversations, extraCount, VACATION_TIME } from "../fixtures/generator/index.ts";

const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

describe("fixture generator", () => {
  test("is deterministic for a seed", () => {
    const a = buildFixtureSet(7);
    const b = buildFixtureSet(7);
    for (const k of Object.keys(a)) expect(sha(a[k])).toBe(sha(b[k]));
    const c = buildFixtureSet(8);
    expect(sha(c["chatgpt-parts.zip"])).not.toBe(sha(a["chatgpt-parts.zip"]));
  });

  test("chatgpt parts layout has numbered parts, manifest and attachments", () => {
    const files = unzipSync(buildFixtureSet()["chatgpt-parts.zip"]);
    const names = Object.keys(files);
    expect(names).toContain("conversations-000.json");
    expect(names).toContain("conversations-001.json");
    expect(names).toContain("export_manifest.json");
    expect(names).not.toContain("conversations.json");
    expect(names.some((n) => /^file[-_][0-9a-f]+-/.test(n))).toBe(true);
    const part = JSON.parse(strFromU8(files["conversations-000.json"]));
    const conv = part[0];
    expect(conv.mapping[conv.current_node]).toBeDefined();
    expect(conv.mapping["client-created-root"].message).toBeNull();
  });

  test("legacy single-file layout", () => {
    const files = unzipSync(buildFixtureSet()["chatgpt-single.zip"]);
    expect(Object.keys(files)).toContain("conversations.json");
    expect(JSON.parse(strFromU8(files["conversations.json"])).length).toBe(24);
  });

  test("conversations contain branches, RU and EN, and the vacation fact", () => {
    const convs = generateConversations({ seed: 42, count: 24, vendor: "chatgpt" });
    const branched = convs.filter((c) => {
      const kids = new Map<string | null, number>();
      for (const m of c.messages) kids.set(m.parent, (kids.get(m.parent) ?? 0) + 1);
      return [...kids.values()].some((n) => n > 1);
    });
    expect(branched.length).toBeGreaterThan(3);
    expect(convs.some((c) => c.lang === "ru")).toBe(true);
    expect(convs.some((c) => c.lang === "en")).toBe(true);
    expect(convs[0].createTime).toBe(VACATION_TIME);
    expect(convs[0].messages.some((m) => m.text.includes("номер 314"))).toBe(true);
  });

  test("generation 2 is a superset of generation 1", () => {
    const g1 = generateConversations({ seed: 42, count: 20, vendor: "chatgpt", generation: 1 });
    const g2 = generateConversations({ seed: 42, count: 20, vendor: "chatgpt", generation: 2 });
    expect(g2.length).toBe(20 + extraCount(20));
    let grown = 0;
    g1.forEach((c, i) => {
      expect(g2[i].id).toBe(c.id);
      const ids2 = new Set(g2[i].messages.map((m) => m.id));
      for (const m of c.messages) expect(ids2.has(m.id)).toBe(true);
      if (g2[i].messages.length > c.messages.length) grown++;
    });
    expect(grown).toBeGreaterThan(0);
  });

  test("claude zip has conversations, users, projects; no file bytes", () => {
    const files = unzipSync(buildFixtureSet()["claude.zip"]);
    expect(Object.keys(files).sort()).toEqual(["conversations.json", "projects.json", "users.json"]);
    const convs = JSON.parse(strFromU8(files["conversations.json"]));
    expect(convs[0].chat_messages[0].sender).toBe("human");
  });

  test("fixtures contain only reserved contact data", () => {
    const set = buildFixtureSet();
    for (const [name, bytes] of Object.entries(set)) {
      let text = "";
      try { for (const f of Object.values(unzipSync(bytes))) text += strFromU8(f, true); } catch { continue; }
      const emails = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
      for (const e of emails) expect(e.endsWith("@example.com")).toBe(true);
      expect(name).toBeTruthy();
    }
  });
});

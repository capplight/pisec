/**
 * RX-6: the split Claude export (structure checked on a real export, Dec 2026; data fictional).
 * conversations-NNN.zip hold conversations.json in the classic format with new content types;
 * the other categories are skipped with a clear note; account data is never stored.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { buildClaudeSplitExport, SPLIT_RICH_ID } from "../fixtures/generator/claude-split.ts";
import { importZip } from "../packages/core/src/import.ts";
import { validateConversation, type OcaPart } from "../packages/core/src/oca.ts";
import { renderMarkdown } from "../packages/core/src/render.ts";
import { search } from "../packages/core/src/search.ts";
import { withArchive } from "./helpers.ts";

const X = buildClaudeSplitExport();
const RICH = `oca:claude:${SPLIT_RICH_ID}`;

describe("RX-6: Claude split export, conversations", () => {
  test("conversations-000.zip imports all conversations without warnings", () => {
    withArchive((a) => {
      const s = importZip(a, X.files["conversations-000.zip"], { filename: "conversations-000.zip" });
      expect(s.error).toBeUndefined();
      expect(s.source).toBe("claude");
      expect(s.conversations).toBe(X.conversations);
      expect(s.warnings).toEqual([]);
      for (const c of a.listConversations({ limit: 100 })) expect(validateConversation(a.getConversation(c.id))).toEqual([]);
    });
  });

  test("thinking is stored (also when only summaries are present), nothing is unknown", () => {
    withArchive((a) => {
      importZip(a, X.files["conversations-000.zip"]);
      const c = a.getConversation(RICH)!;
      const parts: OcaPart[] = c.messages.flatMap((m) => m.content);
      expect(parts.filter((p) => p.type === "unknown")).toEqual([]);
      const thinking = parts.filter((p) => p.type === "thinking").map((p) => (p as { text: string }).text);
      expect(thinking).toEqual(["Сначала оценю площадь фартука по фотографии.", "Сверяю цены плитки из договора", ""]);
      // generated conversations carry thinking too
      const n = (a.db.query("SELECT count(*) AS n FROM messages WHERE content LIKE '%\"type\":\"thinking\"%'").get() as { n: number }).n;
      expect(n).toBeGreaterThan(1);
      const md = renderMarkdown(c, { lang: "ru" });
      expect(md).toContain("Размышления:* (текст не включён в экспорт)");
    });
  });

  test("image and document blocks are attachments not included in the export, named from files[]", () => {
    withArchive((a) => {
      importZip(a, X.files["conversations-000.zip"]);
      const c = a.getConversation(RICH)!;
      const atts = c.messages[0].content.filter((p) => p.type === "attachment") as Extract<OcaPart, { type: "attachment" }>[];
      expect(atts.map((p) => p.name)).toEqual(["кухня.jpg", "договор-подряда.pdf"]);
      expect(atts.map((p) => p.mime)).toEqual(["image/jpeg", "application/pdf"]);
      for (const p of atts) expect(c.attachments![p.ref!].available).toBe(false);
      const md = renderMarkdown(c, { lang: "ru" });
      expect(md).toContain("Вложение: кухня.jpg — файл не включён в экспорт");
    });
  });

  test("injected_prompt_block is kept as hidden text and is not searched", () => {
    withArchive((a) => {
      importZip(a, X.files["conversations-000.zip"]);
      const c = a.getConversation(RICH)!;
      const hidden = c.messages[0].content.find((p) => p.type === "text" && (p as { hidden?: boolean }).hidden);
      expect(hidden).toEqual({ type: "text", text: "Служебная вставка: стиль ответа «кратко».", hidden: true });
      expect(search(a.db, { query: "Служебная вставка" }).hits).toEqual([]);
      expect(search(a.db, { query: "смету кухни" }).hits[0].conversation_id).toBe(RICH);
      expect(renderMarkdown(c, { lang: "ru" })).toContain("Скрытый служебный текст приложения:* Служебная вставка");
    });
  });

  test("several conversation parts (-000, -001) import one after another", () => {
    const two = buildClaudeSplitExport({ conversationParts: 2 });
    withArchive((a) => {
      const s0 = importZip(a, two.files["conversations-000.zip"]);
      const s1 = importZip(a, two.files["conversations-001.zip"]);
      expect(s0.conversations + s1.conversations).toBe(two.conversations);
      expect(s1.newConversations).toBe(s1.conversations);
    });
  });

  test("conversations JSON is found whatever its name", () => {
    const list = JSON.parse(new TextDecoder().decode(unzipSync(X.files["conversations-000.zip"])["conversations.json"]));
    withArchive((a) => {
      const s = importZip(a, zipSync({ "data/chats-2026.json": strToU8(JSON.stringify(list)), "projects/p.json": strToU8("{}") }));
      expect(s.error).toBeUndefined();
      expect(s.source).toBe("claude");
      expect(s.conversations).toBe(X.conversations);
    });
  });
});

describe("RX-6: other categories", () => {
  for (const [file, category] of [["projects-000.zip", "projects"], ["memories-000.zip", "memories"], ["frames-000.zip", "frames"], ["reflections-000.zip", "reflections"]] as const) {
    test(`${file}: skipped with «пока не поддерживается», not "unknown format"`, () => {
      withArchive((a, dir) => {
        const s = importZip(a, X.files[file], { filename: file });
        expect(s.ok).toBe(false);
        expect(s.skipped?.kind).toBe("claude_category");
        expect(s.skipped?.category).toBe(category);
        expect(s.skipped?.ru).toContain("пока не поддерживается");
        expect(s.error).not.toContain("unknown export format");
        expect(existsSync(join(dir, "raw"))).toBe(false);
      });
    });
  }

  test("light_metadata (logins, payments) is never imported and never copied to raw/", () => {
    withArchive((a, dir) => {
      const s = importZip(a, X.files["light_metadata-000.zip"], { filename: "light_metadata-000.zip" });
      expect(s.ok).toBe(false);
      expect(s.skipped?.kind).toBe("account_data");
      expect(s.skipped?.ru).toBe("служебные данные аккаунта (входы, платежи) не импортируются: Pisec их не читает и не хранит");
      expect(existsSync(join(dir, "raw"))).toBe(false);
      const dump = JSON.stringify(a.db.query("SELECT * FROM imports").all());
      expect(dump).not.toContain("192.0.2.10");
      expect((a.db.query("SELECT count(*) AS n FROM imports").get() as { n: number }).n).toBe(0);
    });
  });

  test("a zip with conversations and account data imports the conversations but keeps no raw copy", () => {
    const conv = unzipSync(X.files["conversations-000.zip"])["conversations.json"];
    const login = unzipSync(X.files["light_metadata-000.zip"])["login_history.json"];
    withArchive((a, dir) => {
      const s = importZip(a, zipSync({ "conversations.json": conv, "login_history.json": login }));
      expect(s.ok).toBe(true);
      expect(s.warnings.some((w) => w.includes("account service data"))).toBe(true);
      expect(existsSync(join(dir, "raw")) ? readdirSync(join(dir, "raw")) : []).toEqual([]);
    });
  });
});

describe("RX-6: CLI", () => {
  test("a skipped category is a note, not a failure; RU and EN", async () => {
    const { runCli } = await import("../packages/cli/main.ts");
    const { tempDir } = await import("./helpers.ts");
    const { writeFileSync } = await import("node:fs");
    const d = tempDir();
    const f = join(d, "memories-000.zip");
    writeFileSync(f, X.files["memories-000.zip"]);
    for (const [lang, text] of [["ru", "пока не поддерживается"], ["en", "not supported yet"]] as const) {
      const out: string[] = [];
      const code = await runCli(["import", f, "--lang", lang, "--data", join(d, "arch")], { out: (s) => out.push(s), err: (s) => out.push(s) });
      expect(code).toBe(0);
      expect(out.join("\n")).toContain(text);
      expect(out.join("\n")).not.toContain("✗");
    }
  });
});

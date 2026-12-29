/**
 * RX-5: Claude now gives a small manifest JSON (not a zip) listing the files to download. Pisec explains
 * it, never prints or opens the expiring links, and imports the listed zips when they lie next to it;
 * `pisec import <folder>` handles the whole set in one command. All data here is fictional.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildClaudeSplitExport } from "../fixtures/generator/claude-split.ts";
import { runCli } from "../packages/cli/main.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { tempDir, withArchive } from "./helpers.ts";

const X = buildClaudeSplitExport();
const ZIPS = Object.keys(X.files).filter((n) => n.endsWith(".zip"));

function folder(names: string[]): string {
  const d = tempDir("pisec-rx5-");
  for (const n of names) writeFileSync(join(d, n), X.files[n]);
  return d;
}
async function cli(...argv: string[]) {
  const out: string[] = [];
  const code = await runCli(argv, { out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join("\n") };
}
const noLinks = (text: string) => {
  expect(text).not.toContain("http");
  expect(text).not.toContain("FAKE-TOKEN");
  expect(text).not.toContain("export_url");
};
const convCount = (data: string) => {
  const a = new Archive(data, { readonly: true });
  try { return a.stats().conversations; } finally { a.close(); }
};

describe("RX-5: Claude export manifest", () => {
  test("importZip recognises the manifest and explains it (EN and RU), without links", () => {
    withArchive((a) => {
      const s = importZip(a, X.files[X.manifestName], { filename: X.manifestName });
      expect(s.ok).toBe(false);
      expect(s.skipped?.kind).toBe("claude_manifest");
      expect(s.error).not.toContain("not a zip");
      expect(s.skipped!.en).toContain("Claude export manifest");
      expect(s.skipped!.ru).toContain("манифест экспорта Claude");
      for (const z of ZIPS) { expect(s.skipped!.en).toContain(z); expect(s.skipped!.ru).toContain(z); }
      noLinks(s.skipped!.en + s.skipped!.ru);
    });
  });

  test("the manifest alone: explanation, list of files, nothing downloaded, nothing created", async () => {
    const d = folder([X.manifestName]);
    const data = join(d, "archive");
    for (const [lang, phrase] of [["en", "Pisec never downloads"], ["ru", "Pisec сам ничего не скачивает"]] as const) {
      const r = await cli("import", join(d, X.manifestName), "--lang", lang, "--data", data);
      expect(r.code).toBe(1);
      expect(r.text).toContain(phrase);
      for (const z of ZIPS) expect(r.text).toContain(z);
      noLinks(r.text);
    }
    expect(existsSync(data)).toBe(false);
  });

  test("the manifest with the zips next to it imports them; account data is skipped and not kept", async () => {
    const d = folder([X.manifestName, ...ZIPS]);
    const data = join(d, "archive");
    const r = await cli("import", join(d, X.manifestName), "--lang", "ru", "--data", data);
    expect(r.code).toBe(0);
    expect(r.text).toContain("служебные данные аккаунта (входы, платежи) не импортируются");
    expect(r.text).toContain("пока не поддерживается");
    noLinks(r.text);
    expect(convCount(data)).toBe(X.conversations);
    expect(readdirSync(join(data, "raw")).length).toBe(1); // only conversations-000.zip
  });

  test("pisec import <folder>: the whole set in one command, again adds nothing", async () => {
    const d = folder([X.manifestName, ...ZIPS]);
    const data = tempDir();
    const r = await cli("import", d, "--lang", "en", "--data", data);
    expect(r.code).toBe(0);
    expect(r.text).toContain("conversations-000.zip: Claude");
    expect(r.text).not.toContain("unknown export format");
    expect(convCount(data)).toBe(X.conversations);
    const again = await cli("import", d, "--data", data);
    expect(again.code).toBe(0);
    expect(again.text).toContain("0 new");
  });

  test("a folder whose manifest lists a missing conversations zip reports it", async () => {
    const d = folder([X.manifestName, ...ZIPS.filter((n) => !n.startsWith("conversations"))]);
    const r = await cli("import", d, "--lang", "en", "--data", join(d, "archive"));
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/missing.*conversations-000\.zip/s);
    noLinks(r.text);
  });

  test("a folder without a manifest imports every zip; extra parts are included", async () => {
    const two = buildClaudeSplitExport({ conversationParts: 2 });
    const d = tempDir("pisec-rx5-");
    for (const n of ["conversations-000.zip", "conversations-001.zip", "projects-000.zip"]) writeFileSync(join(d, n), two.files[n]);
    const data = tempDir();
    const r = await cli("import", d, "--data", data);
    expect(r.code).toBe(0);
    expect(convCount(data)).toBe(two.conversations);
  });

  test("an empty folder is an error", async () => {
    const d = tempDir("pisec-rx5-");
    mkdirSync(join(d, "sub"));
    const r = await cli("import", d, "--lang", "en", "--data", join(d, "archive"));
    expect(r.code).toBe(1);
    expect(r.text).toContain("no .zip files");
  });
});

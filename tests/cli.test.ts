import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { runCli } from "../packages/cli/main.ts";
import { tempDir } from "./helpers.ts";

const dir = tempDir();
const data = join(dir, "data");
const F = buildFixtureSet();
for (const n of ["chatgpt-parts.zip", "claude.zip", "broken-not-a-zip.zip"]) writeFileSync(join(dir, n), F[n]);
afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });

async function run(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli([...argv, "--data", data], { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("CLI", () => {
  test("help and version", async () => {
    expect((await run("help")).out).toContain("pisec import");
    expect((await run("version")).out).toMatch(/^\d+\.\d+\.\d+$/);
    expect((await run("nope")).code).toBe(2);
  });

  test("import, re-import, broken file", async () => {
    const r = await run("import", join(dir, "chatgpt-parts.zip"), join(dir, "claude.zip"));
    expect(r.code).toBe(0);
    expect(r.out).toContain("ChatGPT — 24 conversations (24 new");
    expect(r.out).toContain("Claude — 13 conversations (13 new");
    const again = await run("import", join(dir, "chatgpt-parts.zip"));
    expect(again.out).toContain("0 new messages");
    expect(again.out).toContain("imported before");
    const bad = await run("import", join(dir, "broken-not-a-zip.zip"));
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("not a zip");
  }, 30000);

  test("search text and json, with filters", async () => {
    const r = await run("search", "Кисловодск");
    expect(r.out).toContain("ChatGPT");
    expect(r.out).toContain("[Кисловодск");
    const j = JSON.parse((await run("search", "борщ", "--json", "--source", "claude")).out);
    expect(j.hits.every((h: { source: string }) => h.source === "claude")).toBe(true);
    expect((await run("search", "zzzzqqq")).out).toContain("Nothing found");
  });

  test("export markdown and json; stats; list", async () => {
    const j = JSON.parse((await run("search", "Кисловодск", "--json")).out);
    const id = j.hits[0].conversation_id as string;
    const md = await run("export", id, "--lang", "ru");
    expect(md.out).toStartWith("# ");
    expect(md.out).toContain("Источник: ChatGPT");
    const file = join(dir, "c.json");
    await run("export", id.split(":")[2].slice(0, 8), "--format", "json", "--out", file);
    expect(JSON.parse(readFileSync(file, "utf8")).id).toBe(id);
    expect((await run("export", "does-not-exist")).code).toBe(1);
    const st = JSON.parse((await run("stats", "--json")).out);
    expect(st.conversations).toBe(37);
    expect((await run("list", "--source", "claude")).out).toContain("Claude");
  });

  test("demo load and remove", async () => {
    const before = JSON.parse((await run("stats", "--json")).out).conversations;
    expect((await run("demo")).out).toContain("demo-chatgpt.zip");
    const mid = JSON.parse((await run("stats", "--json")).out);
    expect(mid.demo_conversations).toBeGreaterThan(0);
    expect((await run("demo", "--remove")).out).toContain("removed");
    expect(JSON.parse((await run("stats", "--json")).out).conversations).toBe(before);
  });
});

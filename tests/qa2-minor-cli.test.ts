// QA2-5, QA2-10 (small CLI items): a failed import or `demo --remove` must not leave a new empty
// archive behind, and "conversation not found" is a ✗ line like every other error.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { runCli } from "../packages/cli/main.ts";
import { tempDir } from "./helpers.ts";

const dir = tempDir();
const home = join(dir, "default-home");
const notZip = join(dir, "notzip.zip");
const trunc = join(dir, "trunc.zip");
const good = join(dir, "good.zip");
writeFileSync(notZip, "this is not a zip");
writeFileSync(trunc, zipSync({ "conversations.json": strToU8('[{"id":"x","title":"t'), "chat.html": strToU8("<html></html>") }));
writeFileSync(good, buildFixtureSet()["chatgpt-parts.zip"]);

let savedHome: string | undefined;
beforeAll(() => { savedHome = process.env.PISEC_HOME; process.env.PISEC_HOME = home; });
afterAll(() => { if (savedHome === undefined) delete process.env.PISEC_HOME; else process.env.PISEC_HOME = savedHome; });

async function run(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("QA2-5: nothing imported, no archive created", () => {
  for (const [name, file] of [["missing file", join(dir, "nofile.zip")], ["not a zip", notZip], ["truncated export", trunc]] as const) {
    test(name, async () => {
      const data = join(dir, `d-${name.replace(/\W/g, "")}`);
      const r = await run("import", file, "--data", data);
      expect(r.code).toBe(1);
      expect(existsSync(data)).toBe(false);
    });
  }

  test("without --data the default folder is not created either", async () => {
    const r = await run("import", join(dir, "nofile.zip"));
    expect(r.code).toBe(1);
    expect(existsSync(home)).toBe(false);
  });

  test("one good file among bad ones still creates the archive", async () => {
    const data = join(dir, "d-mixed");
    const r = await run("import", notZip, good, "--data", data);
    expect(r.code).toBe(1);
    expect(existsSync(join(data, "archive.db"))).toBe(true);
  });

  test("an existing archive is kept after a failed import", async () => {
    const data = join(dir, "d-existing");
    expect((await run("import", good, "--data", data)).code).toBe(0);
    expect((await run("import", notZip, "--data", data)).code).toBe(1);
    expect(existsSync(join(data, "archive.db"))).toBe(true);
    expect((await run("stats", "--data", data)).out).toContain("conversations");
  });

  test("demo --remove without an archive", async () => {
    const data = join(dir, "d-demo");
    const r = await run("demo", "--remove", "--data", data);
    expect(r.code).toBe(0);
    expect(r.out).toContain("removed 0 demo conversations");
    expect(existsSync(data)).toBe(false);
  });
});

describe("QA2-10: export of an unknown id", () => {
  test("prints a ✗ line", async () => {
    const data = join(dir, "d-export");
    expect((await run("import", good, "--data", data)).code).toBe(0);
    const r = await run("export", "no-such-id", "--data", data);
    expect(r.code).toBe(1);
    expect(r.err).toStartWith("✗ ");
  });
});

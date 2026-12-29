/**
 * RX-3: the archive keeps a full copy of every imported zip in raw/ (on a real 133 MB export: raw 128 MB,
 * blobs 87 MB, database 9 MB). The default stays, but `stats` shows it and it can be turned off with
 * `pisec import --no-raw` or `pisec settings keep_raw off`. Turning it off never deletes existing copies.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { runCli } from "../packages/cli/main.ts";
import { tempDir } from "./helpers.ts";

const F = buildFixtureSet();
const files = tempDir("pisec-rx3-");
const zipA = join(files, "a.zip");
const zipB = join(files, "b.zip");
writeFileSync(zipA, F["chatgpt-parts.zip"]);
writeFileSync(zipB, F["claude.zip"]);

async function cli(...argv: string[]) {
  const out: string[] = [];
  const code = await runCli(argv, { out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join("\n") };
}
const rawFiles = (d: string) => (existsSync(join(d, "raw")) ? readdirSync(join(d, "raw")) : []);

describe("RX-3: raw copies", () => {
  test("default: the zip is kept and stats shows raw, blobs and database sizes", async () => {
    const d = tempDir();
    expect((await cli("import", zipA, "--data", d)).code).toBe(0);
    expect(rawFiles(d).length).toBe(1);
    const s = await cli("stats", "--data", d);
    expect(s.text).toMatch(/raw\/ \(original zips\): 1 file\(s\), [\d.]+ (KB|MB)/);
    expect(s.text).toMatch(/attachments \(blobs\/\): [\d.]+ (KB|MB)/);
    expect(s.text).toMatch(/database: [\d.]+ (KB|MB)/);
    expect(s.text).toContain("keep_raw = on");
    const j = JSON.parse((await cli("stats", "--json", "--data", d)).text);
    expect(j.storage.raw_files).toBe(1);
    expect(j.storage.raw_bytes).toBe(F["chatgpt-parts.zip"].length);
    expect(j.storage.keep_raw).toBe(true);
    expect(j.storage.blobs_bytes).toBeGreaterThan(0);
  });

  test("--no-raw skips the copy for this import only", async () => {
    const d = tempDir();
    const r = await cli("import", zipA, "--no-raw", "--data", d);
    expect(r.code).toBe(0);
    expect(rawFiles(d)).toEqual([]);
    expect(JSON.parse((await cli("stats", "--json", "--data", d)).text).storage.raw_bytes).toBe(0);
    await cli("import", zipB, "--data", d);
    expect(rawFiles(d).length).toBe(1);
  });

  test("settings keep_raw off: no new copies, existing copies stay", async () => {
    const d = tempDir();
    await cli("import", zipA, "--data", d);
    expect(rawFiles(d).length).toBe(1);
    const set = await cli("settings", "keep_raw", "off", "--data", d);
    expect(set.code).toBe(0);
    expect(set.text).toContain("keep_raw = off");
    await cli("import", zipB, "--data", d);
    expect(rawFiles(d).length).toBe(1); // the earlier copy is not deleted
    expect((await cli("stats", "--data", d)).text).toContain("keep_raw = off");
    await cli("settings", "keep_raw", "on", "--data", d);
    const again = tempDir();
    writeFileSync(join(again, "c.zip"), F["claude-newer.zip"]);
    await cli("import", join(again, "c.zip"), "--data", d);
    expect(rawFiles(d).length).toBe(2);
  });

  test("bad keep_raw value is a usage error", async () => {
    const d = tempDir();
    await cli("import", zipA, "--data", d);
    expect((await cli("settings", "keep_raw", "maybe", "--data", d)).code).toBe(2);
  });
});

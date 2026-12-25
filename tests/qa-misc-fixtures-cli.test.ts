// QA-1 report, "по мелочи": `bun run fixtures --help` must not write files.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fixturesCli } from "../fixtures/generator/cli.ts";
import { tempDir } from "./helpers.ts";

describe("fixtures CLI", () => {
  for (const argv of [["--help"], ["-h"], ["--seed", "abc"], ["--nope"]]) {
    test(`${argv.join(" ")} writes nothing`, () => {
      const out = join(tempDir(), "out");
      const log: string[] = [];
      const code = fixturesCli(argv, out, (s) => log.push(s));
      expect(code).toBe(argv[0].startsWith("-h") || argv[0] === "--help" ? 0 : 2);
      expect(log.join("\n")).toContain("Usage");
      expect(existsSync(out)).toBe(false);
    });
  }

  test("without arguments it writes the fixture set", () => {
    const out = join(tempDir(), "out");
    expect(fixturesCli([], out, () => {})).toBe(0);
    expect(readdirSync(out)).toContain("chatgpt-parts.zip");
  });
});

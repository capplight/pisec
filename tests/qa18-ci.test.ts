// QA-18: GitHub Actions are pinned to commit SHAs; write access only where it is needed.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "..", ".github", "workflows");
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

describe("QA-18: workflows", () => {
  test("there are workflows to check", () => expect(files.length).toBeGreaterThan(0));
  for (const f of files) {
    test(`${f}: every action is pinned to a full commit SHA`, () => {
      const uses = [...readFileSync(join(dir, f), "utf8").matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/);
    });
    test(`${f}: workflow-level permissions are read-only`, () => {
      const top = readFileSync(join(dir, f), "utf8").split(/^jobs:/m)[0];
      expect(top).not.toMatch(/:\s*write/);
    });
  }
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activeBranch, messageText, validateConversation } from "../packages/core/src/oca.ts";

const specDir = join(import.meta.dir, "..", "spec");

describe("OCA spec", () => {
  test("schema is valid JSON with required fields", () => {
    const schema = JSON.parse(readFileSync(join(specDir, "oca-1.0.schema.json"), "utf8"));
    expect(schema.required).toContain("messages");
    expect(schema.$defs.part.oneOf.length).toBe(10);
  });

  test("example validates and active branch follows active_leaf", () => {
    const line = readFileSync(join(specDir, "examples", "example.jsonl"), "utf8").trim();
    const c = JSON.parse(line);
    expect(validateConversation(c)).toEqual([]);
    const branch = activeBranch(c.messages, c.active_leaf);
    expect(branch.map((m) => m.id)).toEqual(["m1", "m3"]);
    expect(messageText(branch[1])).toContain("Алматы");
  });

  test("validator catches broken trees", () => {
    const bad = {
      oca: "1.0", id: "x", source: "s", source_id: "1", title: "t",
      capture: { importer: "i" }, active_leaf: "zz",
      messages: [{ id: "a", parent: "nope", role: "robot", content: [] }],
    };
    const errs = validateConversation(bad);
    expect(errs.some((e) => e.includes("unknown parent"))).toBe(true);
    expect(errs.some((e) => e.includes("bad role"))).toBe(true);
    expect(errs.some((e) => e.includes("active_leaf"))).toBe(true);
  });
});

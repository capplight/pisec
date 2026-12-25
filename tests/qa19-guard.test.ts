// QA-19: the real-data guard also catches phone numbers and macOS home paths.
import { describe, expect, test } from "bun:test";
import { scanText } from "../scripts/guard-real-data.ts";

// samples are assembled at runtime so the repository scan does not see them
const j = (...p: string[]) => p.join("");

describe("QA-19: guard", () => {
  test("flags phone numbers in real ranges", () => {
    for (const s of [j("+7 70", "1 555 01 23"), j("8 (70", "0) 555-01-23"), j("+7(91", "2)5550123"), j("+49 30 12", "345678")]) {
      expect(scanText("x", `тел. ${s}`).some((p) => p.includes("phone"))).toBe(true);
    }
  });

  test("allows clearly fictional numbers", () => {
    for (const s of ["+7 000 555 01 23", "8 (000) 555-01-23", "+7(000)5550123", "+1 202-555-0143", "+44 20 7946 0958"]) {
      expect(scanText("x", `тел. ${s}`)).toEqual([]);
    }
  });

  test("flags macOS home folders with a user name", () => {
    expect(scanText("x", j("/Us", "ers/vasya/Downloads/x.zip")).length).toBe(1);
    expect(scanText("x", "/Users/<name>/Library and /Users/Shared/x")).toEqual([]);
  });
});

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { scanRepo, scanText } from "../scripts/guard-real-data.ts";

describe("real-data guard", () => {
  test("detects real-looking data", () => {
    // samples are assembled at runtime so the repository scan does not see them
    expect(scanText("x", "write to someone" + "@" + "gmail.com").length).toBe(1);
    expect(scanText("x", "card " + ["4556", "7375", "8689", "9855"].join(" ")).length).toBe(1);
    expect(scanText("x", ["C:", "Users", "vasya", "Downloads", "x.zip"].join("\\")).length).toBe(1);
    expect(scanText("x", "demo.user@example.com 4111 1111 1111 1111").length).toBe(0);
  });
  test("repository is clean", () => {
    expect(scanRepo(join(import.meta.dir, ".."))).toEqual([]);
  });
});

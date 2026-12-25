import { expect, test } from "bun:test";
import { PISEC_VERSION } from "../packages/core/src/version.ts";

test("version is semver", () => {
  expect(PISEC_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
});

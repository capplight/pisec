// QA-5: `bun run build` must use the bun that runs it (not another bun from PATH) and absolute paths,
// so it works from a folder with spaces and when PATH has a bun under a non-ASCII user folder.
import { describe, expect, test } from "bun:test";
import { isAbsolute } from "node:path";
import { buildPlan } from "../scripts/build.ts";

const root = "D:\\My Project\\pisec";

describe("QA-5: build script", () => {
  test("uses the bun from `bun run` (npm_execpath), not the first bun on PATH", () => {
    const p = buildPlan({ root, execPath: "C:\\Users\\<Пользователь>\\.bun\\bin\\bun.exe", npmExecPath: "D:\\tools\\bun\\bun.exe", platform: "win32" });
    expect(p.bun).toBe("D:\\tools\\bun\\bun.exe");
    expect(p.problem).toBeNull();
  });

  test("entry and output are absolute and passed as separate arguments (no shell quoting)", () => {
    const p = buildPlan({ root, execPath: "D:\\tools\\bun\\bun.exe", platform: "win32" });
    const out = p.argv[p.argv.indexOf("--outfile") + 1];
    expect(isAbsolute(out) || /^[A-Z]:\\/.test(out)).toBe(true);
    expect(out).toContain("My Project");
    expect(out.endsWith("pisec")).toBe(true);
    const entry = p.argv.find((a) => a.endsWith("main.ts"))!;
    expect(entry.startsWith(root)).toBe(true);
    expect(p.argv.slice(0, 3)).toEqual(["build", "--compile", "--minify"]);
  });

  test("a non-ASCII path to bun.exe on Windows is reported with the workaround", () => {
    const p = buildPlan({ root, execPath: "C:\\Users\\<Пользователь>\\.bun\\bin\\bun.exe", platform: "win32" });
    expect(p.problem).toContain("ASCII");
    expect(buildPlan({ root, execPath: "/home/юзер/.bun/bin/bun", platform: "linux" }).problem).toBeNull();
  });

  test("npm_execpath that is not bun (npm, node) is ignored", () => {
    const p = buildPlan({ root, execPath: "D:\\tools\\bun\\bun.exe", npmExecPath: "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js", platform: "win32" });
    expect(p.bun).toBe("D:\\tools\\bun\\bun.exe");
  });
});

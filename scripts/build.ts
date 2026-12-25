/**
 * `bun run build`: compiles the single-file binary dist/pisec(.exe).
 *
 * Runs `bun build --compile` with the bun that started `bun run` (npm_execpath), not the first
 * `bun` on PATH, and with absolute paths passed as separate arguments (no shell quoting), so it
 * works from a folder with spaces. `--compile` copies the bun executable itself, and on Windows
 * that fails with an unclear ENOENT when the path to bun.exe has non-ASCII characters: this is
 * reported up front with the workaround (see CONTRIBUTING.md).
 */
import { existsSync } from "node:fs";
import path from "node:path";

export interface BuildPlan {
  bun: string;
  argv: string[];
  /** Why the build will fail, or null. */
  problem: string | null;
}

export function buildPlan(o: { root: string; execPath: string; npmExecPath?: string; platform?: string; extra?: string[] }): BuildPlan {
  const p = o.platform === "win32" ? path.win32 : path.posix;
  const fromRun = o.npmExecPath && /(^|[\\/])bun(\.exe)?$/i.test(o.npmExecPath) ? o.npmExecPath : null;
  const bun = fromRun ?? o.execPath;
  const entry = p.join(o.root, "packages", "cli", "main.ts");
  const out = p.join(o.root, "dist", "pisec");
  const problem = o.platform === "win32" && /[^\x20-\x7e]/.test(bun)
    ? `the path to bun.exe has non-ASCII characters (${bun}); bun build --compile cannot copy it. ` +
      "Put bun.exe in an ASCII-only folder (e.g. D:\\tools\\bun), set TMP/TEMP to an ASCII-only folder and run that bun: D:\\tools\\bun\\bun.exe run build"
    : null;
  return { bun, argv: ["build", "--compile", "--minify", ...(o.extra ?? []), entry, "--outfile", out], problem };
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dir, "..");
  const plan = buildPlan({ root, execPath: process.execPath, npmExecPath: process.env.npm_execpath, platform: process.platform, extra: process.argv.slice(2) });
  if (plan.problem) {
    process.stderr.write(`✗ build: ${plan.problem}\n`);
    process.exit(1);
  }
  if (!existsSync(plan.bun)) {
    process.stderr.write(`✗ build: bun not found at ${plan.bun}\n`);
    process.exit(1);
  }
  const r = Bun.spawnSync([plan.bun, ...plan.argv], { cwd: root, stdout: "inherit", stderr: "inherit" });
  process.exit(r.exitCode ?? 1);
}

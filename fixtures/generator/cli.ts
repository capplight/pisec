/** Writes fictional fixtures to fixtures/out/ (git-ignored). Usage: bun fixtures/generator/cli.ts [--big] [--seed N] */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBigChatGpt, buildFixtureSet, DEFAULT_SEED } from "./index.ts";
import { buildClaudeSplitExport } from "./claude-split.ts";

const USAGE = "Usage: bun run fixtures [--big] [--seed N]\n  Writes fictional ChatGPT / Claude exports to fixtures/out/ (git-ignored).";

/** Returns the exit code; writes nothing for --help or bad arguments. */
export function fixturesCli(args: string[], out: string, log: (s: string) => void = console.log): number {
  if (args.includes("--help") || args.includes("-h")) { log(USAGE); return 0; }
  let seed = DEFAULT_SEED;
  let big = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--big") big = true;
    else if (args[i] === "--seed" && /^\d+$/.test(args[i + 1] ?? "")) seed = Number(args[++i]);
    else { log(`unknown or invalid argument: ${args[i]}\n${USAGE}`); return 2; }
  }
  mkdirSync(out, { recursive: true });
  for (const [name, bytes] of Object.entries(buildFixtureSet(seed))) {
    writeFileSync(join(out, name), bytes);
    log(`${name}\t${bytes.length} bytes`);
  }
  const split = join(out, "claude-split");
  mkdirSync(split, { recursive: true });
  for (const [name, bytes] of Object.entries(buildClaudeSplitExport({ seed }).files)) {
    writeFileSync(join(split, name), bytes);
    log(`claude-split/${name}\t${bytes.length} bytes`);
  }
  if (big) {
    const b = buildBigChatGpt({ seed });
    writeFileSync(join(out, "chatgpt-big.zip"), b.zip);
    log(`chatgpt-big.zip\t${b.zip.length} bytes, ${b.messages} messages, JSON ${b.jsonBytes} bytes`);
  }
  return 0;
}

if (import.meta.main) process.exit(fixturesCli(process.argv.slice(2), join(import.meta.dir, "..", "out")));

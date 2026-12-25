/** Writes fictional fixtures to fixtures/out/ (git-ignored). Usage: bun fixtures/generator/cli.ts [--big] [--seed N] */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBigChatGpt, buildFixtureSet, DEFAULT_SEED } from "./index.ts";

const args = process.argv.slice(2);
const seedIdx = args.indexOf("--seed");
const seed = seedIdx >= 0 ? Number(args[seedIdx + 1]) : DEFAULT_SEED;
const out = join(import.meta.dir, "..", "out");
mkdirSync(out, { recursive: true });
for (const [name, bytes] of Object.entries(buildFixtureSet(seed))) {
  writeFileSync(join(out, name), bytes);
  console.log(`${name}\t${bytes.length} bytes`);
}
if (args.includes("--big")) {
  const big = buildBigChatGpt({ seed });
  writeFileSync(join(out, "chatgpt-big.zip"), big.zip);
  console.log(`chatgpt-big.zip\t${big.zip.length} bytes, ${big.messages} messages, JSON ${big.jsonBytes} bytes`);
}

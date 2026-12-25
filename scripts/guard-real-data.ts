/**
 * Guard against real personal data in the repository (run in CI and in tests).
 * Fails on: e-mails outside reserved/allowed domains, Luhn-valid card numbers
 * other than well-known test cards, zip/sqlite files, and paths with a user name.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ALLOWED_EMAIL = /@(example\.(com|org|net)|[\w.-]*\.example\.(com|org)|users\.noreply\.github\.com|anthropic\.com)$/i;
const TEST_CARDS = new Set(["4111111111111111", "5555555555554444", "4012888888881881", "378282246310005", "6011111111111117"]);
const BINARY_BANNED = /\.(zip|sqlite3?|db|exe)$/i;

function luhn(d: string): boolean {
  let s = 0, alt = false;
  for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; }
  return s % 10 === 0;
}

export function scanText(name: string, text: string): string[] {
  const problems: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g)) {
    if (!ALLOWED_EMAIL.test(m[0])) problems.push(`${name}: e-mail outside reserved domains: ${m[0]}`);
  }
  for (const m of text.matchAll(/(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g)) {
    const d = m[0].replace(/\D/g, "");
    if (d.length >= 13 && luhn(d) && !TEST_CARDS.has(d) && !/^(\d)\1+$/.test(d)) problems.push(`${name}: Luhn-valid card number that is not a test card: ${m[0]}`);
  }
  if (/[A-Za-z]:\\\\?Users\\\\?(?!<|%|USERNAME|you|me\b)[^\\\s"'`<>]+/i.test(text) || /\/home\/(?!runner|user|you)[a-z][\w-]+\//.test(text)) {
    problems.push(`${name}: absolute path with a user name`);
  }
  return problems;
}

export function scanRepo(root: string): string[] {
  const files = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root }).stdout.toString().split("\0").filter(Boolean);
  const problems: string[] = [];
  for (const f of files) {
    if (BINARY_BANNED.test(f)) { problems.push(`${f}: binary archive/database must not be committed`); continue; }
    if (f === "bun.lock" || f.startsWith("scripts/guard-real-data")) continue;
    let text: string;
    try { text = readFileSync(join(root, f), "utf8"); } catch { continue; }
    problems.push(...scanText(f, text));
  }
  return problems;
}

if (import.meta.main) {
  const problems = scanRepo(join(import.meta.dir, ".."));
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log("guard: no real personal data found");
}

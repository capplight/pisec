/** Tokenizer + stemming used both at indexing and at query time. */
import { stemEnglish } from "./english.ts";
import { stemRussian } from "./russian.ts";

export { stemEnglish, stemRussian };

const TOKEN = /[\p{L}\p{N}]+/gu;
const CYR = /[\u0400-\u04ff]/;
const LATIN_ONLY = /^[a-z]+$/;

const cache = new Map<string, string>();
const CACHE_MAX = 300_000;

/** Lowercase, ё→е, strip accents from non-Cyrillic tokens. */
export function normalizeToken(t: string): string {
  let s = t.toLowerCase().replace(/ё/g, "е");
  if (!CYR.test(s) && /[^\x00-\x7f]/.test(s)) s = s.normalize("NFD").replace(/\p{M}/gu, "");
  return s;
}

export function stemToken(raw: string): string {
  const hit = cache.get(raw);
  if (hit !== undefined) return hit;
  const t = normalizeToken(raw);
  let out: string;
  if (CYR.test(t) && !/[a-z0-9]/.test(t)) out = stemRussian(t);
  else if (LATIN_ONLY.test(t)) out = stemEnglish(t);
  else out = t;
  if (cache.size > CACHE_MAX) cache.clear();
  cache.set(raw, out);
  return out;
}

export interface Token {
  text: string;
  start: number;
  end: number;
}

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN)) out.push({ text: m[0], start: m.index!, end: m.index! + m[0].length });
  return out;
}

/** Text as written into the FTS index: stems separated by spaces. */
export function stemText(text: string): string {
  const m = text.match(TOKEN);
  if (!m) return "";
  let s = "";
  for (const t of m) s += (s ? " " : "") + stemToken(t);
  return s;
}

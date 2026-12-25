/**
 * Basic personal-data filter, applied before text leaves for a cloud AI
 * ("copy context" and MCP). Masks e-mails, phone numbers, payment card numbers
 * (Luhn-checked) and API keys / secrets. Regex-based: it reduces leaks, it does
 * not guarantee their absence (names and addresses are not detected yet).
 */
export type PiiMode = "mask" | "off";

export type PiiKind = "email" | "phone" | "card" | "api-key";

export interface RedactResult {
  text: string;
  counts: Record<PiiKind, number>;
}

export function resolvePiiMode(flag: string | undefined | null, setting: string | null): PiiMode {
  const v = flag ?? setting ?? "mask";
  return v === "off" ? "off" : "mask";
}

const SECRET_PATTERNS: RegExp[] = [
  // QA3-3: the body cannot contain another BEGIN, so headers without an END do not each scan to the end
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?!-----BEGIN )[\s\S])*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g, // Anthropic
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, // OpenAI
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g, // GitLab
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, // Google API key
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\b\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g, // Telegram bot token
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\bhf_[A-Za-z0-9]{30,}/g, // Hugging Face
];

/** `Authorization: Bearer <token>` (QA2-9): keep the word, mask the token. */
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

/** `password = "…"`, `api_key: …` and similar: keep the label, mask the value. */
const LABELLED_SECRET = /((?:(?:aws_)?secret_access_key|api[_-]?key|secret(?:[_-]?key)?|access[_-]?token|auth[_-]?token|token|password|passwd|пароль|ключ)\s*[:=]\s*["']?)([^\s"'`,;]{8,})/gi;
/** Passwords are often shorter: 6+ characters after a password label (QA2-9). */
const LABELLED_PASSWORD = /((?:password|passwd|пароль)\s*[:=]\s*["']?)([^\s"'`,;]{6,})/gi;

/**
 * Letters of any script, so internationalised addresses (имя@пример.испытание) are masked too.
 * QA3-3: the lookbehind lets a match start only where a run of address characters starts. Without
 * it a long run without "@" (text from a PDF without spaces) was scanned again from every position.
 */
const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;

/** 13–19 digits, optionally grouped by spaces or dashes. */
const CARD = /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g;

/** RU/KZ (+7 / 8) and international (+NN…) phone numbers. */
const PHONE_RU = /(?<![\w+])(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g;
const PHONE_INTL = /(?<![\w+])\+\d{1,3}(?:[\s.-]?\(?\d{1,4}\)?){2,5}(?!\d)/g;

export function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function redact(text: string): RedactResult {
  const counts: Record<PiiKind, number> = { email: 0, phone: 0, card: 0, "api-key": 0 };
  let t = text;
  for (const re of SECRET_PATTERNS) t = t.replace(re, () => { counts["api-key"]++; return "[api-key]"; });
  t = t.replace(BEARER, (_m, word: string) => { counts["api-key"]++; return `${word}[api-key]`; });
  const labelled = (m: string, label: string, value: string) => {
    if (value === "[api-key]" || value === "[secret]") return m;
    counts["api-key"]++;
    return `${label}[secret]`;
  };
  t = t.replace(LABELLED_SECRET, labelled).replace(LABELLED_PASSWORD, labelled);
  t = t.replace(EMAIL, () => { counts.email++; return "[email]"; });
  t = t.replace(CARD, (m) => {
    const d = m.replace(/\D/g, "");
    if (d.length < 13 || d.length > 19 || !luhn(d) || /^(\d)\1+$/.test(d)) return m;
    counts.card++;
    return "[card]";
  });
  const phone = (m: string) => {
    const d = m.replace(/\D/g, "");
    if (d.length < 10 || d.length > 15) return m;
    counts.phone++;
    return "[phone]";
  };
  t = t.replace(PHONE_RU, phone).replace(PHONE_INTL, phone);
  return { text: t, counts };
}

export function makePiiTransform(mode: PiiMode): (s: string) => string {
  return mode === "off" ? (s) => s : (s) => redact(s).text;
}

const MASK_LABELS = ["[email]", "[phone]", "[card]", "[api-key]", "[secret]"];

/**
 * Cuts already-masked text to at most `n` characters. If the cut falls inside a mask label
 * ("[ema"), it backs off to the start of that label. Always mask the full text first and
 * cut afterwards: cutting first can leave half of a value that the filter no longer recognises.
 */
export function cutMasked(s: string, n: number): string {
  if (s.length <= n) return s;
  const open = s.lastIndexOf("[", n - 1);
  if (open >= 0 && n - open < 9) {
    for (const l of MASK_LABELS) if (s.startsWith(l, open) && open + l.length > n) return s.slice(0, open);
  }
  return s.slice(0, graphemeStart(s, n));
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * QA3-5: the largest grapheme boundary <= n, so a cut never leaves half of a surrogate pair
 * ("\uD83D" shows as "�") or splits a ZWJ emoji, a flag or a letter with a combining mark.
 * Only a short window around n is segmented: the cost does not depend on the text length.
 */
function graphemeStart(s: string, n: number): number {
  if (n <= 0 || n >= s.length) return Math.max(0, Math.min(n, s.length));
  const from = Math.max(0, n - 64);
  let start = from;
  for (const g of graphemes.segment(s.slice(from, Math.min(s.length, n + 64)))) {
    if (from + g.index > n) break;
    start = from + g.index;
  }
  // the window may begin inside a grapheme: never return less than a plain surrogate-safe cut
  if (start === from && from > 0) return /[\uD800-\uDBFF]/.test(s[n - 1]) ? n - 1 : n;
  return start;
}

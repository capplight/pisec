/**
 * Full-text search: SQLite FTS5 over *stemmed* text (Russian + English Snowball),
 * so "борщ" finds "борща" and "борщом", "running" finds "runs".
 * The index is contentless: original text lives in `messages.text`.
 */
import type { Database, Statement } from "bun:sqlite";
import { partText, type OcaPart } from "./oca.ts";
import { stemText, stemToken, tokenize } from "./stem/index.ts";

const TOKENIZE = "tokenize='unicode61 remove_diacritics 0'";

export class Indexer {
  private insMsg: Statement;
  private delMsg: Statement;
  private insTitle: Statement;
  private delTitle: Statement;

  constructor(db: Database) {
    this.insMsg = db.query("INSERT INTO messages_fts(rowid, body) VALUES (?, ?)");
    this.delMsg = db.query("DELETE FROM messages_fts WHERE rowid = ?");
    this.insTitle = db.query("INSERT INTO titles_fts(conv_id, title) VALUES (?, ?)");
    this.delTitle = db.query("DELETE FROM titles_fts WHERE conv_id = ?");
  }

  static createTables(db: Database) {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(body, content='', contentless_delete=1, ${TOKENIZE});
      CREATE VIRTUAL TABLE IF NOT EXISTS titles_fts USING fts5(conv_id UNINDEXED, title, ${TOKENIZE});
    `);
  }

  indexMessage(rowid: number, text: string) {
    const s = stemText(text);
    if (s) this.insMsg.run(rowid, s);
  }

  removeMessage(rowid: number) {
    this.delMsg.run(rowid);
  }

  indexTitle(convId: string, title: string) {
    this.delTitle.run(convId);
    const s = stemText(title ?? "");
    if (s) this.insTitle.run(convId, s);
  }

  removeTitle(convId: string) {
    this.delTitle.run(convId);
  }
}

// ---------------------------------------------------------------------------
// Query parsing

export interface ParsedQuery {
  /** FTS5 MATCH expression, or null when nothing searchable is left. */
  fts: string | null;
  /** Stems used for highlighting. */
  stems: Set<string>;
  /** Raw-word prefixes from `word*`. */
  prefixes: string[];
  /** Long stems are matched as prefixes of indexed stems (Snowball leaves e.g. "экзам" vs "экзамен"). */
  stemPrefixes: string[];
  /** Positive terms as separate MATCH expressions (for conversation-level AND). */
  terms: string[];
  hasNegative: boolean;
}

/** Max rows per term scanned for the conversation-level AND fallback. */
const CONV_AND_CAP = 50_000;

/** Stems at least this long are searched as stem prefixes. */
export const STEM_PREFIX_MIN = 5;

/** Syntax: words are ANDed; "quoted phrase"; -word excludes; word* is a prefix search. */
export function parseQuery(q: string): ParsedQuery {
  const stems = new Set<string>();
  const prefixes: string[] = [];
  const stemPrefixes: string[] = [];
  const pos: string[] = [];
  const neg: string[] = [];
  const re = /(-?)"([^"]*)"|(-?)([^\s"]+)/g;
  for (const m of q.matchAll(re)) {
    const negative = (m[1] || m[3]) === "-";
    if (m[2] !== undefined) {
      const words = tokenize(m[2]).map((t) => stemToken(t.text));
      if (!words.length) continue;
      if (!negative) words.forEach((w) => stems.add(w));
      (negative ? neg : pos).push(`"${words.join(" ")}"`);
      continue;
    }
    const raw = m[4];
    const prefix = raw.endsWith("*");
    const toks = tokenize(raw);
    if (!toks.length) continue;
    const parts = toks.map((t, i) => {
      if (prefix && i === toks.length - 1) {
        const p = t.text.toLowerCase().replace(/ё/g, "е");
        if (!negative) prefixes.push(p);
        return `"${p}"*`;
      }
      const s = stemToken(t.text);
      if (!negative) stems.add(s);
      // Snowball sometimes over-stems the base form (экзамен → экзам, экзамене → экзамен):
      // re-stemming the stem gives the shorter variant, matched exactly.
      const alt = stemToken(s);
      if (!negative && alt !== s) stems.add(alt);
      const altExpr = alt !== s ? ` OR "${alt}"` : "";
      if (toks.length === 1 && s.length >= STEM_PREFIX_MIN) {
        if (!negative) stemPrefixes.push(s);
        return altExpr ? `("${s}"*${altExpr})` : `"${s}"*`;
      }
      return altExpr ? `("${s}"${altExpr})` : `"${s}"`;
    });
    // "e-mail", "3-НДФЛ": adjacent tokens form a phrase
    const expr = parts.length > 1 ? (prefix ? `(${parts.join(" ")})` : `"${toks.map((t) => stemToken(t.text)).join(" ")}"`) : parts[0];
    (negative ? neg : pos).push(expr);
  }
  if (!pos.length) return { fts: null, stems, prefixes, stemPrefixes, terms: [], hasNegative: neg.length > 0 };
  let fts = pos.join(" AND ");
  for (const n of neg) fts = `(${fts}) NOT ${n}`;
  return { fts, stems, prefixes, stemPrefixes, terms: pos, hasNegative: neg.length > 0 };
}

// ---------------------------------------------------------------------------
// Search

export interface SearchOptions {
  query: string;
  source?: string | null;
  /** ISO date or datetime, inclusive. */
  from?: string | null;
  to?: string | null;
  role?: "user" | "assistant" | null;
  limit?: number;
  offset?: number;
  /**
   * Applied to the title and to the message text *before* the snippet is cut and highlighted
   * (e.g. the PII filter): highlight marks must never split a value the filter has to recognise.
   */
  transform?: (s: string) => string;
}

export interface Snippet {
  text: string;
  /** [start, end) offsets of highlighted words inside `text`. */
  marks: [number, number][];
}

export interface SearchHit {
  conversation_id: string;
  title: string;
  source: string;
  url: string | null;
  conversation_created_at: string | null;
  conversation_updated_at: string | null;
  message_id: string | null;
  role: string | null;
  message_created_at: string | null;
  snippet: Snippet;
  matches: number;
  title_match: boolean;
  /** RX-4: the words were found only in the model's thinking (reasoning), not in the visible text. */
  in_thinking: boolean;
  score: number;
}

/**
 * RX-4: a match only inside `thinking` parts weighs this much of a normal match (bm25 scores are
 * negative, so a factor below 1 ranks it lower). Thinking stays searchable but never outranks a
 * similar match in what the user or the assistant actually wrote.
 */
export const THINKING_WEIGHT = 0.25;

/** Visible text and thinking text of a stored message (`content` is null for plain text). */
function splitText(text: string, content: string | null): { visible: string; thinking: string } {
  if (!content) return { visible: text, thinking: "" };
  let parts: OcaPart[];
  try { parts = JSON.parse(content); } catch { return { visible: text, thinking: "" }; }
  if (!Array.isArray(parts)) return { visible: text, thinking: "" };
  const vis: string[] = [], think: string[] = [];
  for (const p of parts) {
    const s = partText(p);
    if (s) (p.type === "thinking" ? think : vis).push(s);
  }
  return { visible: vis.join("\n"), thinking: think.join("\n") };
}

export interface SearchResult {
  hits: SearchHit[];
  /** Conversations matched (within the scanned window). */
  total: number;
  took_ms: number;
}

function endOfDay(d: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T23:59:59.999Z` : d;
}

export function search(db: Database, opts: SearchOptions): SearchResult {
  const t0 = performance.now();
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const pq = parseQuery(opts.query);
  if (!pq.fts) return { hits: [], total: 0, took_ms: 0 };

  const where: string[] = [];
  const args: (string | number)[] = [pq.fts];
  if (opts.source) { where.push("c.source = ?"); args.push(opts.source); }
  if (opts.from) { where.push("coalesce(m.created_at, c.created_at) >= ?"); args.push(opts.from); }
  if (opts.to) { where.push("coalesce(m.created_at, c.created_at) <= ?"); args.push(endOfDay(opts.to)); }
  if (opts.role) { where.push("m.role = ?"); args.push(opts.role); }
  const scan = (limit + offset) * 10 + 50;

  type Row = { score: number; conv_id: string; msg_id: string; role: string; created_at: string | null; text: string; content: string | null; inThinking?: boolean };
  let rows: Row[];
  try {
    rows = db
      .query(
        `SELECT bm25(messages_fts) AS score, m.conv_id, m.msg_id, m.role, m.created_at, m.text, m.content
         FROM messages_fts f JOIN messages m ON m.rowid = f.rowid JOIN conversations c ON c.id = m.conv_id
         WHERE messages_fts MATCH ? ${where.length ? "AND " + where.join(" AND ") : ""}
         ORDER BY score LIMIT ${scan}`,
      )
      .all(...args) as Row[];
  } catch {
    return { hits: [], total: 0, took_ms: Math.round(performance.now() - t0) };
  }

  // RX-4: matches only in thinking rank lower; the snippet then comes from the thinking text
  for (const r of rows) {
    const { visible, thinking } = splitText(r.text, r.content);
    if (thinking && !hasHit(visible, pq)) { r.inThinking = true; r.score *= THINKING_WEIGHT; r.text = thinking; }
    else r.text = visible;
  }
  rows.sort((x, y) => x.score - y.score);

  const byConv = new Map<string, { best: Row | null; n: number; title: boolean; titleScore: number }>();
  for (const r of rows) {
    const g = byConv.get(r.conv_id);
    if (!g) byConv.set(r.conv_id, { best: r, n: 1, title: false, titleScore: 0 });
    else g.n++;
  }

  // Filters for title matches: the conversation must overlap the period. Used by every title query below.
  const tw: string[] = [];
  const titleFilterArgs: (string | number)[] = [];
  if (opts.source) { tw.push("c.source = ?"); titleFilterArgs.push(opts.source); }
  if (opts.from) { tw.push("coalesce(c.updated_at, c.created_at) >= ?"); titleFilterArgs.push(opts.from); }
  if (opts.to) { tw.push("coalesce(c.created_at, c.updated_at) <= ?"); titleFilterArgs.push(endOfDay(opts.to)); }
  const titleWhere = tw.length ? "AND " + tw.join(" AND ") : "";

  // Title matches (not for role-restricted searches)
  if (!opts.role) {
    const trows = db
      .query(
        `SELECT t.conv_id, bm25(titles_fts) AS score FROM titles_fts t JOIN conversations c ON c.id = t.conv_id
         WHERE titles_fts MATCH ? ${titleWhere} ORDER BY score LIMIT ${scan}`,
      )
      .all(pq.fts, ...titleFilterArgs) as { conv_id: string; score: number }[];
    for (const t of trows) {
      const g = byConv.get(t.conv_id);
      if (g) { g.title = true; g.titleScore = t.score; }
      else byConv.set(t.conv_id, { best: null, n: 0, title: true, titleScore: t.score });
    }
  }

  // Conversation-level AND: the words may be spread over several messages and the title.
  if (byConv.size < offset + limit && pq.terms.length >= 2 && !pq.hasNegative) {
    const msgWhere = where.length ? "AND " + where.join(" AND ") : "";
    const filterArgs = args.slice(1);
    const perTerm: Map<string, { rowid: number | null; score: number }>[] = [];
    for (const term of pq.terms) {
      const best = new Map<string, { rowid: number | null; score: number }>();
      const mrows = db
        .query(
          `SELECT f.rowid AS rowid, bm25(messages_fts) AS score, m.conv_id FROM messages_fts f JOIN messages m ON m.rowid = f.rowid JOIN conversations c ON c.id = m.conv_id
           WHERE messages_fts MATCH ? ${msgWhere} LIMIT ${CONV_AND_CAP}`,
        )
        .all(term, ...filterArgs) as { rowid: number; score: number; conv_id: string }[];
      for (const r of mrows) {
        const b = best.get(r.conv_id);
        if (!b || r.score < b.score) best.set(r.conv_id, { rowid: r.rowid, score: r.score });
      }
      if (!opts.role) {
        const trows = db
          .query(`SELECT t.conv_id FROM titles_fts t JOIN conversations c ON c.id = t.conv_id WHERE titles_fts MATCH ? ${titleWhere} LIMIT ${CONV_AND_CAP}`)
          .all(term, ...titleFilterArgs) as { conv_id: string }[];
        for (const t of trows) if (!best.has(t.conv_id)) best.set(t.conv_id, { rowid: null, score: -1 });
      }
      perTerm.push(best);
      if (best.size === 0) break;
    }
    if (perTerm.length === pq.terms.length) {
      perTerm.sort((x, y) => x.size - y.size);
      const msgQ = db.query("SELECT conv_id, msg_id, role, created_at, text, content FROM messages WHERE rowid = ?");
      for (const [convId, first] of perTerm[0]) {
        if (byConv.has(convId) || !perTerm.every((m) => m.has(convId))) continue;
        const score = perTerm.reduce((sum, m) => sum + m.get(convId)!.score, 0) / 2; // weaker than an in-message match
        const rowid = perTerm.map((m) => m.get(convId)!).find((x) => x.rowid !== null)?.rowid ?? first.rowid;
        const best = rowid !== null ? ({ score, ...(msgQ.get(rowid) as Omit<Row, "score">) } as Row) : null;
        if (best) {
          const { visible, thinking } = splitText(best.text, best.content);
          if (thinking && !hasHit(visible, pq)) { best.inThinking = true; best.text = thinking; } else best.text = visible;
        }
        byConv.set(convId, { best, n: pq.terms.length, title: false, titleScore: 0 });
      }
    }
  }

  const ranked = [...byConv.entries()]
    .map(([id, g]) => ({ id, g, rank: (g.best ? -g.best.score : 0) + (g.title ? 3 - g.titleScore : 0) + Math.log1p(g.n) * 0.5 }))
    .sort((a, b) => b.rank - a.rank);
  const page = ranked.slice(offset, offset + limit);

  const convQ = db.query("SELECT id, title, source, url, created_at, updated_at FROM conversations WHERE id = ?");
  const firstQ = db.query("SELECT msg_id, role, created_at, text FROM messages WHERE conv_id = ? ORDER BY ord LIMIT 1");
  type Msg = { msg_id: string; role: string; created_at: string | null; text: string };
  const hits: SearchHit[] = page.map(({ id, g, rank }) => {
    const c = convQ.get(id) as { title: string; source: string; url: string | null; created_at: string | null; updated_at: string | null };
    const msg: Msg | null = g.best ?? ((firstQ.get(id) as Msg | null) ?? null);
    const x = opts.transform ?? ((s: string) => s);
    return {
      conversation_id: id,
      title: x(c.title),
      source: c.source,
      url: c.url,
      conversation_created_at: c.created_at,
      conversation_updated_at: c.updated_at,
      message_id: msg?.msg_id ?? null,
      role: msg?.role ?? null,
      message_created_at: msg?.created_at ?? null,
      snippet: makeSnippet(x(msg?.text ?? ""), pq),
      matches: g.n,
      title_match: g.title,
      in_thinking: !!g.best?.inThinking,
      score: Math.round(rank * 1000) / 1000,
    };
  });
  return { hits, total: ranked.length, took_ms: Math.round((performance.now() - t0) * 10) / 10 };
}

/** Whether any word of the query occurs in `text` (same rules as the snippet highlighting). */
function hasHit(text: string, pq: Pick<ParsedQuery, "stems" | "prefixes" | "stemPrefixes">): boolean {
  return !!text && makeSnippet(text, pq, text.length + 1).marks.length > 0;
}

const MASK_LABEL = /\[(?:email|phone|card|api-key|secret)\]/g;

/** Builds a ~200 char window around the first matching word, with highlight offsets. */
export function makeSnippet(text: string, pq: Pick<ParsedQuery, "stems" | "prefixes" | "stemPrefixes">, width = 200): Snippet {
  const toks = tokenize(text);
  const isHit = (t: string) => {
    const st = stemToken(t);
    if (pq.stems.has(st)) return true;
    if (pq.stemPrefixes.some((p) => st.startsWith(p))) return true;
    const low = t.toLowerCase().replace(/ё/g, "е");
    return pq.prefixes.some((p) => low.startsWith(p));
  };
  // Words inside PII mask labels ([email], [api-key], ...) are never highlighted.
  const labels = [...text.matchAll(MASK_LABEL)].map((m) => [m.index!, m.index! + m[0].length]);
  const inLabel = (t: { start: number; end: number }) => labels.some(([a, b]) => t.start >= a && t.end <= b);
  const hitToks = toks.filter((t) => isHit(t.text) && !inLabel(t));
  let start = 0;
  if (hitToks.length) start = Math.max(0, hitToks[0].start - Math.floor(width / 3));
  if (start > 0) {
    const sp = text.lastIndexOf(" ", start);
    if (sp > 0 && hitToks[0].start - sp < width / 2) start = sp + 1;
  }
  let end = Math.min(text.length, start + width);
  if (end < text.length) {
    const sp = text.indexOf(" ", end);
    if (sp > 0 && sp - end < 20) end = sp;
  }
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  const body = text.slice(start, end).replace(/\s/g, " ");
  const marks: [number, number][] = hitToks
    .filter((t) => t.start >= start && t.end <= end)
    .map((t) => [t.start - start + prefix.length, t.end - start + prefix.length]);
  return { text: prefix + body + suffix, marks };
}

/** Renders a snippet with markers, e.g. **word** for Markdown. */
export function markSnippet(s: Snippet, open = "**", close = "**"): string {
  let out = "";
  let pos = 0;
  for (const [a, b] of s.marks) {
    out += s.text.slice(pos, a) + open + s.text.slice(a, b) + close;
    pos = b;
  }
  return out + s.text.slice(pos);
}

/**
 * Benchmark for the MVP criteria (АРХИТЕКТУРА.md §8):
 *   import of the big fixture < 60 s, search < 200 ms, archive.db <= 2x source JSON.
 * Usage: bun scripts/bench.ts [--conversations 5000] [--messages 40] [--json]
 * Everything is generated in a temp folder and deleted afterwards.
 */
import { mkdtempSync, rmSync, statSync, existsSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { buildBigChatGpt } from "../fixtures/generator/index.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { search } from "../packages/core/src/search.ts";

const argv = process.argv.slice(2);
const num = (k: string, d: number) => { const i = argv.indexOf(k); return i >= 0 ? Number(argv[i + 1]) : d; };
const conversations = num("--conversations", 5000);
const messages = num("--messages", 40);

const QUERIES: { q: string; source?: string; from?: string; to?: string; role?: "user" | "assistant" }[] = [
  { q: "отпуск" },
  { q: "договор аренды" },
  { q: "борщ" },
  { q: "Кисловодске санаторий" },
  { q: "налоговый вычет" },
  { q: '"второй закон Ньютона"' },
  { q: "давайте" }, // very common word
  { q: "budget" },
  { q: "marathon training" },
  { q: "React useEffect" },
  { q: "плитка", role: "user" },
  { q: "отпуск", from: "2025-03-01", to: "2025-06-30" },
  { q: "#1234-5" },
  { q: "несуществующееслово" },
];

const t = () => performance.now();
const dir = mkdtempSync(join(tmpdir(), "pisec-bench-"));
const fileSize = (f: string) => (existsSync(f) ? statSync(f).size : 0);

try {
  let t0 = t();
  const big = buildBigChatGpt({ conversations, messagesPerConversation: messages });
  const genMs = t() - t0;

  const a = new Archive(dir);
  t0 = t();
  const s1 = importZip(a, big.zip, { filename: "chatgpt-big.zip" });
  const importMs = t() - t0;
  if (!s1.ok) throw new Error(s1.error);

  t0 = t();
  const s2 = importZip(a, big.zip, { filename: "chatgpt-big.zip" });
  const reimportMs = t() - t0;

  a.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const dbBytes = fileSize(join(dir, "archive.db")) + fileSize(join(dir, "archive.db-wal"));

  // warm-up, then 5 runs per query
  for (const q of QUERIES) search(a.db, { query: q.q, ...q });
  const rows = QUERIES.map((q) => {
    const times: number[] = [];
    let hits = 0, total = 0;
    for (let i = 0; i < 5; i++) {
      const s = t();
      const r = search(a.db, { query: q.q, source: q.source, from: q.from, to: q.to, role: q.role, limit: 20 });
      times.push(t() - s);
      hits = r.hits.length;
      total = r.total;
    }
    times.sort((x, y) => x - y);
    return { query: q.q + (q.role ? ` (role=${q.role})` : "") + (q.from ? ` (${q.from}..${q.to})` : ""), median: times[2], max: times[4], hits, total };
  });
  a.close();

  const maxSearch = Math.max(...rows.map((r) => r.max));
  const result = {
    machine: { os: `${process.platform} ${process.arch}`, cpu: cpus()[0]?.model ?? "?", cores: cpus().length, ramGb: Math.round(totalmem() / 2 ** 30), bun: Bun.version },
    fixture: { conversations, messages: big.messages, jsonBytes: big.jsonBytes, zipBytes: big.zip.length, generateMs: Math.round(genMs) },
    import: { ms: Math.round(importMs), newMessages: s1.newMessages, warnings: s1.warnings.length },
    reimport: { ms: Math.round(reimportMs), newConversations: s2.newConversations, newMessages: s2.newMessages },
    db: { bytes: dbBytes, ratioToJson: Math.round((dbBytes / big.jsonBytes) * 100) / 100 },
    search: rows,
    criteria: {
      importUnder60s: importMs < 60000,
      searchUnder200ms: maxSearch < 200,
      dbAtMost2xJson: dbBytes <= 2 * big.jsonBytes,
      reimportAddsNothing: s2.newMessages === 0 && s2.newConversations === 0,
    },
  };

  if (argv.includes("--json")) console.log(JSON.stringify(result, null, 2));
  else {
    const mb = (b: number) => (b / 2 ** 20).toFixed(1) + " MiB";
    console.log(`Machine: ${result.machine.os}, ${result.machine.cpu} (${result.machine.cores} threads), ${result.machine.ramGb} GiB RAM, Bun ${result.machine.bun}`);
    console.log(`Fixture: ${conversations} conversations, ${big.messages} messages, JSON ${mb(big.jsonBytes)}, zip ${mb(big.zip.length)} (generated in ${(genMs / 1000).toFixed(1)} s)`);
    console.log(`Import: ${(importMs / 1000).toFixed(1)} s · re-import: ${(reimportMs / 1000).toFixed(1)} s, new conversations ${s2.newConversations}, new messages ${s2.newMessages}`);
    console.log(`archive.db: ${mb(dbBytes)} = ${result.db.ratioToJson}x JSON`);
    console.log("| query | median ms | max ms | hits | conversations |\n|---|---|---|---|---|");
    for (const r of rows) console.log(`| ${r.query} | ${r.median.toFixed(1)} | ${r.max.toFixed(1)} | ${r.hits} | ${r.total} |`);
    console.log(`Criteria: ${JSON.stringify(result.criteria)}`);
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

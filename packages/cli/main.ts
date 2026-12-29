#!/usr/bin/env bun
/**
 * pisec — command line entry point (also the entry of the single-file binary).
 *   pisec import <zip>...    pisec search <query>    pisec serve    pisec mcp    pisec export <id>
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { explainManifest, isNeeded, parseClaudeManifest, type ClaudeManifest } from "../core/src/claude-manifest.ts";
import { Archive } from "../core/src/archive.ts";
import { importDemo } from "../core/src/demo.ts";
import { importZip, type ImportSummary } from "../core/src/import.ts";
import { defaultDataDir } from "../core/src/paths.ts";
import { fmtDate, renderMarkdown, sourceName } from "../core/src/render.ts";
import { resolveConversationId } from "../core/src/resolve.ts";
import { markSnippet, search } from "../core/src/search.ts";
import { PISEC_VERSION } from "../core/src/version.ts";
import { choiceFlag, dateFlag, intFlag, parseArgs, str, UsageError } from "./args.ts";

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

const defaultIo: Io = {
  out: (s) => process.stdout.write(s + "\n"),
  err: (s) => process.stderr.write(s + "\n"),
};

const HELP = `Pisec ${PISEC_VERSION} — local archive of your AI chats

Usage:
  pisec import <export.zip | folder | manifest.json>... [--no-raw] [--lang ru|en]
                                   Import ChatGPT / Claude data exports (a folder: every zip in it)
                                   (--no-raw: do not keep a copy of the zip in raw/)
  pisec search <query> [options]   Search (--source chatgpt|claude, --from YYYY-MM-DD, --to YYYY-MM-DD,
                                   --role user|assistant, --limit N, --json)
  pisec list [--source X]          Recent conversations
  pisec export <id> [--format md|json] [--branches all] [--lang ru|en] [--out file]
  pisec stats [--json]             What is in the archive
  pisec demo [--remove]            Load (or remove) the fictional demo archive
  pisec serve [--port N] [--no-open]  Local web interface on 127.0.0.1
  pisec mcp [--pii mask|off]       MCP server over stdio (for Claude Desktop / Claude Code)
  pisec connect claude-desktop|claude-code [--print]   Connect the MCP server to a client
  pisec settings [pii_context|pii_mcp mask|off]       Show or change the personal-data filter
  pisec settings keep_raw on|off   Keep copies of imported zips in raw/ (default on)
  pisec version | --version | -v

Common options:
  --data <dir>   Archive folder (default: OS data folder; or set PISEC_HOME)
  --debug        Print the full error details (or set PISEC_DEBUG=1)

Search syntax: words are ANDed, "exact phrase", -exclude, prefix*.
Pisec makes no network requests: your chats stay on this computer.`;

/** Language of messages: --lang, then PISEC_LANG, then the system locale. */
function uiLang(flag: string | true | undefined): "ru" | "en" {
  const v = (typeof flag === "string" ? flag : process.env.PISEC_LANG ?? Intl.DateTimeFormat().resolvedOptions().locale ?? "").toLowerCase();
  return v.startsWith("ru") ? "ru" : "en";
}

function printSummary(io: Io, s: ImportSummary, lang: "ru" | "en" = "en") {
  if (s.skipped) {
    io.out(`– ${s.filename}: ${s.skipped[lang]}`);
    return;
  }
  if (!s.ok) {
    io.err(`✗ ${s.filename}: ${s.error}`);
    return;
  }
  io.out(`✓ ${s.filename}: ${sourceName(s.source!)} — ${s.conversations} conversations (${s.newConversations} new, ${s.updatedConversations} updated), ${s.newMessages} new messages${s.alreadyImported ? " [this file was imported before]" : ""}`);
  if (s.warnings.length) {
    io.out(`  ${s.warnings.length} warning(s):`);
    for (const w of s.warnings.slice(0, 10)) io.out(`   - ${w}`);
    if (s.warnings.length > 10) io.out(`   … and ${s.warnings.length - 10} more`);
  }
}

/**
 * Removes an archive this command has just created but not used (QA2-5, QA2-2): the whole folder
 * if the command created it, otherwise only the database files. Best effort: it is empty anyway.
 */
function removeNewArchive(dataDir: string, hadDir: boolean) {
  try {
    if (!hadDir) rmSync(dataDir, { recursive: true, force: true });
    else for (const f of ["archive.db", "archive.db-wal", "archive.db-shm"]) rmSync(join(dataDir, f), { force: true });
  } catch { /* ignore */ }
}

const BOOLEAN_FLAGS = ["json", "no-open", "remove", "help", "print", "version", "debug", "no-raw"];
const VALUE_FLAGS = ["data", "source", "from", "to", "role", "limit", "format", "branches", "lang", "out", "port", "pii", "config"];

/** An expected failure (missing archive, unwritable file...): one line, exit code 1. */
class CliError extends Error {}

const FS_ERRORS: Record<string, string> = {
  ENOENT: "no such file or folder", EACCES: "permission denied", EPERM: "permission denied", EISDIR: "it is a folder",
  ENOTDIR: "a part of the path is not a folder", EEXIST: "already exists", ENOSPC: "no space left on the disk",
  EINVAL: "invalid file name", EBUSY: "the file is in use", EROFS: "read-only file system",
};

/** A single human-readable line for any error. */
export function describeError(e: unknown): string {
  const err = e as { message?: string; code?: string; path?: string; syscall?: string };
  const code = typeof err?.code === "string" ? err.code : "";
  if (code && FS_ERRORS[code] && err.path) return `${err.syscall ? `cannot ${err.syscall}` : "file error"} ${err.path}: ${FS_ERRORS[code]}`;
  const msg = String(err?.message ?? e ?? "unknown error").split("\n")[0].trim();
  return msg || "unknown error";
}

export async function runCli(argv: string[], io: Io = defaultIo): Promise<number> {
  const before = argv.indexOf("--");
  const debug = (before < 0 ? argv : argv.slice(0, before)).includes("--debug") || /^(1|true|yes)$/i.test(process.env.PISEC_DEBUG ?? "");
  try {
    return await runCommand(argv, io);
  } catch (e) {
    if (e instanceof UsageError) { io.err(`✗ ${e.message}`); return 2; }
    io.err(`✗ ${describeError(e)}`);
    if (debug) io.err(String((e as Error)?.stack ?? e));
    return 1;
  }
}

async function runCommand(argv: string[], io: Io): Promise<number> {
  const args = parseArgs(argv, { booleans: BOOLEAN_FLAGS, values: VALUE_FLAGS, aliases: { h: "help", v: "version" } });
  const [cmd, ...rest] = args._;
  if (cmd === "version" || (args.flags.version && !cmd)) {
    io.out(PISEC_VERSION);
    return 0;
  }
  if (!cmd || cmd === "help" || args.flags.help || args.flags.version) {
    io.out(HELP);
    return 0;
  }
  const dataDir = str(args.flags.data) ?? defaultDataDir();
  const exists = () => existsSync(join(dataDir, "archive.db"));
  /** For commands that create the archive on first use (import, demo, serve). */
  const create = () => new Archive(dataDir);
  /** For commands that only make sense with an existing archive: never create one by accident. */
  const open = () => {
    if (!exists()) throw new CliError(`archive not found: ${dataDir} (import an export first with "pisec import <zip>", or pass --data <dir>)`);
    return new Archive(dataDir);
  };

  switch (cmd) {
    case "import": {
      if (!rest.length) { io.err("usage: pisec import <export.zip>..."); return 2; }
      const lang = uiLang(args.flags.lang);
      // QA2-5: the archive is created only when a file could be read, and removed again if this
      // command created it and nothing was imported (a typo in the file name leaves no trace).
      const hadDir = existsSync(dataDir);
      const hadArchive = exists();
      let a: Archive | null = null;
      let failed = 0;
      let imported = 0;
      const plan = planImport(rest, lang, io);
      failed += plan.failed;
      try {
        for (const file of plan.files) {
          let bytes: Uint8Array;
          try { bytes = readFileSync(file); } catch (e) { io.err(`✗ ${file}: ${(e as Error).message}`); failed++; continue; }
          a ??= create();
          const t0 = performance.now();
          const s = importZip(a, bytes, { filename: basename(file), ...(args.flags["no-raw"] ? { keepRaw: false } : {}) });
          printSummary(io, s, lang);
          if (s.ok) { imported++; io.out(`  took ${((performance.now() - t0) / 1000).toFixed(1)} s`); }
          else if (!s.skipped) failed++;
        }
      } finally {
        a?.close();
        if (a && !hadArchive && !imported) removeNewArchive(dataDir, hadDir);
      }
      return failed ? 1 : 0;
    }
    case "search": {
      const q = rest.join(" ");
      if (!q.trim()) { io.err("usage: pisec search <query>"); return 2; }
      const opts = {
        query: q, source: str(args.flags.source), from: dateFlag(args.flags.from, "from"), to: dateFlag(args.flags.to, "to"),
        role: choiceFlag(args.flags.role, "role", ["user", "assistant"] as const) ?? null, limit: intFlag(args.flags.limit, "limit", 20, 1, 200),
      };
      const a = open();
      try {
        const r = search(a.db, opts);
        if (args.flags.json) { io.out(JSON.stringify(r, null, 2)); return 0; }
        if (!r.hits.length) { io.out("Nothing found."); return 0; }
        for (const h of r.hits) {
          io.out(`${sourceName(h.source)} · ${fmtDate(h.message_created_at ?? h.conversation_created_at, false)} · ${h.title}`);
          io.out(`   ${h.in_thinking ? "(in thinking) " : ""}${markSnippet(h.snippet, "[", "]")}`);
          io.out(`   id: ${h.conversation_id}`);
        }
        io.out(`${r.hits.length} of ${r.total} conversations · ${r.took_ms} ms`);
      } finally { a.close(); }
      return 0;
    }
    case "list": {
      const limit = intFlag(args.flags.limit, "limit", 30, 1, 100000);
      const a = open();
      try {
        for (const c of a.listConversations({ source: str(args.flags.source), limit })) {
          io.out(`${sourceName(c.source)} · ${fmtDate(c.updated_at, false)} · ${c.title} (${c.message_count})  ${c.id}`);
        }
      } finally { a.close(); }
      return 0;
    }
    case "export": {
      const ref = rest[0];
      if (!ref) { io.err("usage: pisec export <id> [--format md|json]"); return 2; }
      const format = choiceFlag(args.flags.format, "format", ["md", "json"] as const, "md");
      const lang = choiceFlag(args.flags.lang, "lang", ["en", "ru"] as const, "en");
      const branches = choiceFlag(args.flags.branches, "branches", ["active", "all"] as const, "active");
      const a = open();
      try {
        const id = resolveConversationId(a, ref);
        const c = id ? a.getConversation(id) : null;
        if (!c) { io.err(`✗ conversation not found (or ambiguous): ${ref}`); return 1; }
        const text = format === "json"
          ? JSON.stringify(c) + "\n"
          : renderMarkdown(c, { branches, lang, attachmentAvailable: (r) => !!(r && a.blobPath(r)) });
        const outFile = str(args.flags.out);
        if (outFile) {
          try { writeFileSync(outFile, text); } catch (e) { throw new CliError(`cannot write file ${outFile}: ${FS_ERRORS[(e as { code?: string }).code ?? ""] ?? describeError(e)}`, { cause: e }); }
          io.out(`saved ${outFile}`);
        }
        else io.out(text.trimEnd());
      } finally { a.close(); }
      return 0;
    }
    case "stats": {
      const a = open();
      try {
        const s = { ...a.stats(), storage: a.storage() };
        if (args.flags.json) { io.out(JSON.stringify(s, null, 2)); return 0; }
        io.out(`Archive: ${dataDir}`);
        io.out(`${s.conversations} conversations, ${s.messages} messages${s.demo_conversations ? ` (${s.demo_conversations} demo)` : ""}`);
        for (const x of s.sources) io.out(`  ${sourceName(x.source)}: ${x.conversations} conversations, ${x.messages} messages, latest ${fmtDate(x.latest_message_at, false)}, imported ${fmtDate(x.last_import_at, false)}`);
        const st = s.storage;
        io.out(`Disk: database: ${fmtBytes(st.db_bytes)} · attachments (blobs/): ${fmtBytes(st.blobs_bytes)} · raw/ (original zips): ${st.raw_files} file(s), ${fmtBytes(st.raw_bytes)}`);
        io.out(`keep_raw = ${st.keep_raw ? "on" : "off"}  (copies of imported zips; turn off with "pisec settings keep_raw off" or "pisec import --no-raw"; existing copies are never deleted automatically)`);
      } finally { a.close(); }
      return 0;
    }
    case "demo": {
      if (args.flags.remove && !exists()) { io.out("removed 0 demo conversations"); return 0; } // QA2-5: nothing to remove, create nothing
      const a = create();
      try {
        if (args.flags.remove) { io.out(`removed ${a.deleteDemo()} demo conversations`); return 0; }
        for (const s of importDemo(a)) printSummary(io, s);
      } finally { a.close(); }
      return 0;
    }
    case "serve": {
      const { startServer } = await import("../web/server.ts");
      const port = intFlag(args.flags.port, "port", 0, 0, 65535);
      const hadDir = existsSync(dataDir);
      const isNew = !exists();
      let srv: ReturnType<typeof startServer>;
      try {
        srv = startServer({ dataDir, port });
      } catch (e) {
        // QA2-2: the server did not start, so an archive created just now is removed again
        if (isNew) removeNewArchive(dataDir, hadDir);
        const code = (e as { code?: string }).code;
        throw new CliError(code === "EADDRINUSE" || /in use/i.test(describeError(e)) ? `cannot start the server: port ${port} is already in use (try --port 0)` : `cannot start the server: ${describeError(e)}`, { cause: e });
      }
      if (isNew) io.out(`New archive: ${dataDir}`);
      io.out(`Pisec is running at ${srv.url}`);
      io.out("Press Ctrl+C to stop.");
      if (!args.flags["no-open"]) openBrowser(srv.url);
      await new Promise(() => {});
      return 0;
    }
    case "mcp": {
      const { runMcpStdio } = await import("../mcp/server.ts");
      const pii = choiceFlag(args.flags.pii, "pii", ["mask", "off"] as const);
      await runMcpStdio({ dataDir, pii });
      return 0;
    }
    case "settings": {
      const a = open();
      try {
        const [key, value] = rest;
        if (key) {
          const ok = key === "keep_raw" ? ["on", "off"].includes(value ?? "") : ["pii_context", "pii_mcp"].includes(key) && ["mask", "off"].includes(value ?? "");
          if (!ok) { io.err("usage: pisec settings pii_context|pii_mcp mask|off  |  pisec settings keep_raw on|off"); return 2; }
          a.setSetting(key, value);
        }
        for (const k of ["pii_context", "pii_mcp"]) io.out(`${k} = ${a.getSetting(k) === "off" ? "off" : "mask"}`);
        io.out(`keep_raw = ${a.keepRaw() ? "on" : "off"}`);
      } finally { a.close(); }
      return 0;
    }
    case "connect": {
      const { connectCommand } = await import("../mcp/connect.ts");
      return connectCommand(rest[0], { dataDir, print: !!args.flags.print, config: str(args.flags.config) }, io);
    }
    default:
      io.err(`unknown command: ${cmd}`);
      io.out(HELP);
      return 2;
  }
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const isManifestFile = (path: string): ClaudeManifest | null => {
  try {
    if (!/\.json$/i.test(path) || statSync(path).size > 4 * 1024 * 1024) return null;
    return parseClaudeManifest(readFileSync(path));
  } catch { return null; }
};

/**
 * RX-5: turns the arguments of `pisec import` into the list of zips to import.
 *  - a folder: the zips listed by a Claude manifest in it (in its order), then every other zip;
 *  - a Claude manifest: the zips it lists that lie next to it; missing ones are reported
 *    (a missing conversations zip is a failure, other categories are skipped anyway);
 *  - anything else: imported as is.
 */
function planImport(args: string[], lang: "ru" | "en", io: Io): { files: string[]; failed: number } {
  const files: string[] = [];
  const seen = new Set<string>();
  let failed = 0;
  const add = (p: string) => { const k = resolve(p).toLowerCase(); if (!seen.has(k)) { seen.add(k); files.push(p); } };
  const fromManifest = (path: string, m: ClaudeManifest) => {
    const dir = dirname(path);
    const present = (f: { filename: string }) => existsSync(join(dir, f.filename));
    const missing = m.files.filter((f) => !present(f));
    if (missing.length) {
      io.out(explainManifest(m, basename(path), lang, dir, present));
      const needed = missing.filter(isNeeded);
      if (needed.length || missing.length === m.files.length) {
        io.err(lang === "ru"
          ? `✗ ${basename(path)}: не хватает файлов: ${missing.map((f) => f.filename).join(", ")}`
          : `✗ ${basename(path)}: missing files: ${missing.map((f) => f.filename).join(", ")}`);
        failed++;
      }
    } else {
      io.out(lang === "ru"
        ? `${basename(path)}: манифест экспорта Claude, все ${m.files.length} файлов на месте — импортирую.`
        : `${basename(path)}: Claude export manifest, all ${m.files.length} files are here — importing.`);
    }
    for (const f of m.files) if (present(f)) add(join(dir, f.filename));
  };
  for (const arg of args) {
    let isDir = false;
    try { isDir = statSync(arg).isDirectory(); } catch { /* reported when read */ }
    if (isDir) {
      const names = readdirSync(arg).sort((x, y) => x.localeCompare(y, "en", { numeric: true }));
      const zips = names.filter((n) => /\.zip$/i.test(n) && !statSync(join(arg, n)).isDirectory());
      const manifests = names.map((n) => [n, isManifestFile(join(arg, n))] as const).filter(([, m]) => m);
      if (!zips.length && !manifests.length) {
        io.err(lang === "ru" ? `✗ ${arg}: в папке нет файлов .zip` : `✗ ${arg}: no .zip files in this folder`);
        failed++;
        continue;
      }
      for (const [n, m] of manifests) fromManifest(join(arg, n), m!);
      for (const z of zips) add(join(arg, z));
      continue;
    }
    const m = isManifestFile(arg);
    if (m) fromManifest(arg, m);
    else add(arg);
  }
  return { files, failed };
}

/** Opens the default browser (a local process, not a network request). */
function openBrowser(url: string) {
  try {
    const cmd = process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
    Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
  } catch { /* the URL is printed anyway */ }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).then((code) => { if (code) process.exit(code); }, (e) => { process.stderr.write(`✗ ${describeError(e)}\n`); process.exit(1); });
}

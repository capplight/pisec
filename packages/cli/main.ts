#!/usr/bin/env bun
/**
 * pisec — command line entry point (also the entry of the single-file binary).
 *   pisec import <zip>...    pisec search <query>    pisec serve    pisec mcp    pisec export <id>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { Archive } from "../core/src/archive.ts";
import { importDemo } from "../core/src/demo.ts";
import { importZip, type ImportSummary } from "../core/src/import.ts";
import { defaultDataDir } from "../core/src/paths.ts";
import { fmtDate, renderMarkdown, sourceName } from "../core/src/render.ts";
import { resolveConversationId } from "../core/src/resolve.ts";
import { markSnippet, search } from "../core/src/search.ts";
import { PISEC_VERSION } from "../core/src/version.ts";
import { parseArgs, str } from "./args.ts";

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
  pisec import <export.zip>...     Import ChatGPT / Claude data exports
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
  pisec version

Common options:
  --data <dir>   Archive folder (default: OS data folder; or set PISEC_HOME)

Search syntax: words are ANDed, "exact phrase", -exclude, prefix*.
Pisec makes no network requests: your chats stay on this computer.`;

function printSummary(io: Io, s: ImportSummary) {
  if (!s.ok) {
    io.err(`✗ ${s.filename}: ${s.error}`);
    return;
  }
  io.out(`✓ ${s.filename}: ${sourceName(s.source!)} — ${s.conversations} conversations (${s.newConversations} new, ${s.updatedConversations} updated), ${s.newMessages} new messages${s.alreadyImported ? " [this file was imported before]" : ""}`);
  if (s.missingInThisExport) io.out(`  ${s.missingInThisExport} conversations from earlier exports are not in this one; they stay in the archive.`);
  if (s.warnings.length) {
    io.out(`  ${s.warnings.length} warning(s):`);
    for (const w of s.warnings.slice(0, 10)) io.out(`   - ${w}`);
    if (s.warnings.length > 10) io.out(`   … and ${s.warnings.length - 10} more`);
  }
}

export async function runCli(argv: string[], io: Io = defaultIo): Promise<number> {
  const args = parseArgs(argv, ["json", "no-open", "remove", "help", "print"]);
  const [cmd, ...rest] = args._;
  const dataDir = str(args.flags.data) ?? defaultDataDir();
  if (!cmd || cmd === "help" || args.flags.help) {
    io.out(HELP);
    return 0;
  }
  if (cmd === "version") {
    io.out(PISEC_VERSION);
    return 0;
  }
  const open = () => new Archive(dataDir);

  switch (cmd) {
    case "import": {
      if (!rest.length) { io.err("usage: pisec import <export.zip>..."); return 2; }
      const a = open();
      let failed = 0;
      try {
        for (const file of rest) {
          let bytes: Uint8Array;
          try { bytes = readFileSync(file); } catch (e) { io.err(`✗ ${file}: ${(e as Error).message}`); failed++; continue; }
          const t0 = performance.now();
          const s = importZip(a, bytes, { filename: basename(file) });
          printSummary(io, s);
          if (s.ok) io.out(`  took ${((performance.now() - t0) / 1000).toFixed(1)} s`);
          else failed++;
        }
      } finally { a.close(); }
      return failed ? 1 : 0;
    }
    case "search": {
      const q = rest.join(" ");
      if (!q.trim()) { io.err("usage: pisec search <query>"); return 2; }
      const a = open();
      try {
        const role = str(args.flags.role);
        const r = search(a.db, {
          query: q, source: str(args.flags.source), from: str(args.flags.from), to: str(args.flags.to),
          role: role === "user" || role === "assistant" ? role : null, limit: Number(str(args.flags.limit) ?? 20),
        });
        if (args.flags.json) { io.out(JSON.stringify(r, null, 2)); return 0; }
        if (!r.hits.length) { io.out("Nothing found."); return 0; }
        for (const h of r.hits) {
          io.out(`${sourceName(h.source)} · ${fmtDate(h.message_created_at ?? h.conversation_created_at, false)} · ${h.title}`);
          io.out(`   ${markSnippet(h.snippet, "[", "]")}`);
          io.out(`   id: ${h.conversation_id}`);
        }
        io.out(`${r.hits.length} of ${r.total} conversations · ${r.took_ms} ms`);
      } finally { a.close(); }
      return 0;
    }
    case "list": {
      const a = open();
      try {
        for (const c of a.listConversations({ source: str(args.flags.source), limit: Number(str(args.flags.limit) ?? 30) })) {
          io.out(`${sourceName(c.source)} · ${fmtDate(c.updated_at, false)} · ${c.title} (${c.message_count})  ${c.id}`);
        }
      } finally { a.close(); }
      return 0;
    }
    case "export": {
      const ref = rest[0];
      if (!ref) { io.err("usage: pisec export <id> [--format md|json]"); return 2; }
      const a = open();
      try {
        const id = resolveConversationId(a, ref);
        const c = id ? a.getConversation(id) : null;
        if (!c) { io.err(`conversation not found (or ambiguous): ${ref}`); return 1; }
        const format = str(args.flags.format) ?? "md";
        const lang = str(args.flags.lang) === "ru" ? "ru" : "en";
        const text = format === "json"
          ? JSON.stringify(c) + "\n"
          : renderMarkdown(c, { branches: str(args.flags.branches) === "all" ? "all" : "active", lang, attachmentAvailable: (r) => !!(r && a.blobPath(r)) });
        const outFile = str(args.flags.out);
        if (outFile) { writeFileSync(outFile, text); io.out(`saved ${outFile}`); }
        else io.out(text.trimEnd());
      } finally { a.close(); }
      return 0;
    }
    case "stats": {
      const a = open();
      try {
        const s = a.stats();
        if (args.flags.json) { io.out(JSON.stringify(s, null, 2)); return 0; }
        io.out(`Archive: ${dataDir}`);
        io.out(`${s.conversations} conversations, ${s.messages} messages${s.demo_conversations ? ` (${s.demo_conversations} demo)` : ""}`);
        for (const x of s.sources) io.out(`  ${sourceName(x.source)}: ${x.conversations} conversations, ${x.messages} messages, latest ${fmtDate(x.latest_message_at, false)}, imported ${fmtDate(x.last_import_at, false)}`);
      } finally { a.close(); }
      return 0;
    }
    case "demo": {
      const a = open();
      try {
        if (args.flags.remove) { io.out(`removed ${a.deleteDemo()} demo conversations`); return 0; }
        for (const s of importDemo(a)) printSummary(io, s);
      } finally { a.close(); }
      return 0;
    }
    case "serve": {
      const { startServer } = await import("../web/server.ts");
      const port = Number(str(args.flags.port) ?? 0);
      const srv = startServer({ dataDir, port });
      io.out(`Pisec is running at ${srv.url}`);
      io.out("Press Ctrl+C to stop.");
      if (!args.flags["no-open"]) openBrowser(srv.url);
      await new Promise(() => {});
      return 0;
    }
    case "mcp": {
      const { runMcpStdio } = await import("../mcp/server.ts");
      const pii = str(args.flags.pii);
      await runMcpStdio({ dataDir, pii: pii === "off" || pii === "mask" ? pii : undefined });
      return 0;
    }
    case "settings": {
      const a = open();
      try {
        const [key, value] = rest;
        if (key) {
          if (!["pii_context", "pii_mcp"].includes(key) || !["mask", "off"].includes(value ?? "")) { io.err("usage: pisec settings pii_context|pii_mcp mask|off"); return 2; }
          a.setSetting(key, value);
        }
        for (const k of ["pii_context", "pii_mcp"]) io.out(`${k} = ${a.getSetting(k) === "off" ? "off" : "mask"}`);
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

/** Opens the default browser (a local process, not a network request). */
function openBrowser(url: string) {
  try {
    const cmd = process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
    Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
  } catch { /* the URL is printed anyway */ }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).then((code) => { if (code) process.exit(code); }, (e) => { console.error(e); process.exit(1); });
}

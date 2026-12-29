/**
 * Import pipeline: detect vendor -> keep the raw zip -> stream OCA conversations
 * into the archive, de-duplicating by (source, source_id) and message id.
 */
import { Archive } from "./archive.ts";
import { explainManifest, parseClaudeManifest } from "./claude-manifest.ts";
import { sha256Hex, type Importer } from "./importer.ts";
import { ZipError, ZipReader } from "./zip.ts";
import { chatgptImporter } from "../../importers/chatgpt/index.ts";
import { claudeImporter } from "../../importers/claude/index.ts";

export const IMPORTERS: Importer[] = [chatgptImporter, claudeImporter];

export interface ImportSummary {
  ok: boolean;
  source: string | null;
  importer: string | null;
  filename: string;
  sha256: string;
  alreadyImported: boolean;
  conversations: number;
  newConversations: number;
  updatedConversations: number;
  newMessages: number;
  /** Always 0 since QA2-3 (no automatic "not in the latest export" marks); kept in the JSON result. */
  missingInThisExport: number;
  warnings: string[];
  error?: string;
  /**
   * Set when the file is understood but deliberately not imported (RX-5/6): a Claude export manifest,
   * a category of the split Claude export Pisec does not import (yet), or account data. Not a failure.
   */
  skipped?: SkipNote;
}

export interface SkipNote {
  kind: "claude_manifest" | "claude_category" | "account_data";
  category?: string;
  en: string;
  ru: string;
}

/** Account service data (logins with IP addresses, billing, payments): never imported, never copied to raw/. */
const ACCOUNT_DATA = /(^|\/)(login_history|billing|payments)\.json$/i;

const CATEGORY_NOTES: Record<string, { en: string; ru: string }> = {
  projects: { en: "Claude projects (projects-*.zip): not supported yet, skipped", ru: "проекты Claude (projects-*.zip): пока не поддерживается, пропущено" },
  memories: { en: "Claude memory (memories-*.zip): not supported yet, skipped", ru: "память Claude (memories-*.zip): пока не поддерживается, пропущено" },
  frames: { en: "Claude artifacts (frames-*.zip): not supported yet, skipped", ru: "артефакты Claude (frames-*.zip): пока не поддерживается, пропущено" },
  reflections: { en: "Claude usage statistics (reflections-*.zip): not supported yet, skipped", ru: "статистика использования Claude (reflections-*.zip): пока не поддерживается, пропущено" },
};

/** A zip of the split Claude export that holds no conversations: which category it is. */
export function claudeSideCategory(zip: ZipReader): string | null {
  const names = zip.names();
  if (names.some((n) => ACCOUNT_DATA.test(n))) return "light_metadata";
  if (names.some((n) => /^projects\/.+\.json$/i.test(n))) return "projects";
  if (names.some((n) => /^memories\/.+\.json$/i.test(n))) return "memories";
  if (names.some((n) => /^artifacts\/artifacts\.json$/i.test(n))) return "frames";
  if (names.some((n) => /^reflections\//i.test(n))) return "reflections";
  if (names.length > 0 && names.every((n) => /(^|\/)users\.json$/i.test(n))) return "light_metadata";
  return null;
}

export function skipNoteFor(category: string): SkipNote {
  if (category === "light_metadata") {
    return {
      kind: "account_data", category,
      en: "account service data (logins, payments) is not imported: Pisec neither reads nor keeps it",
      ru: "служебные данные аккаунта (входы, платежи) не импортируются: Pisec их не читает и не хранит",
    };
  }
  return { kind: "claude_category", category, ...CATEGORY_NOTES[category] };
}

export class ImportError extends Error {}

/*
 * QA2-3: an import never marks other conversations as "not in the latest export". Exports carry no
 * reliable account id, may be one part of several zips, may have a broken part skipped, or may be
 * an older export imported again; every guess gave false marks, and a false mark is worse than none.
 */

/** Thrown inside the import transaction to roll it back. */
class NothingImported extends Error {}

export function detectImporter(zip: ZipReader): Importer | null {
  return IMPORTERS.find((i) => i.detect(zip)) ?? null;
}

export function importZip(archive: Archive, bytes: Uint8Array, opts: { filename?: string; demo?: boolean; keepRaw?: boolean } = {}): ImportSummary {
  const filename = opts.filename ?? "export.zip";
  const sha = sha256Hex(bytes);
  const summary: ImportSummary = {
    ok: false, source: null, importer: null, filename, sha256: sha, alreadyImported: false,
    conversations: 0, newConversations: 0, updatedConversations: 0, newMessages: 0, missingInThisExport: 0, warnings: [],
  };
  let zip: ZipReader;
  if (!ZipReader.isZip(bytes)) {
    const m = parseClaudeManifest(bytes);
    if (m) {
      summary.skipped = { kind: "claude_manifest", en: explainManifest(m, filename, "en"), ru: explainManifest(m, filename, "ru") };
      summary.error = summary.skipped.en;
      return summary;
    }
  }
  try {
    if (!ZipReader.isZip(bytes)) throw new ZipError("this file is not a zip archive");
    zip = new ZipReader(bytes);
  } catch (e) {
    summary.error = (e as Error).message;
    return summary;
  }
  const importer = detectImporter(zip);
  if (!importer) {
    const category = claudeSideCategory(zip);
    if (category) {
      summary.skipped = skipNoteFor(category);
      summary.error = summary.skipped.en;
      return summary;
    }
    summary.error = "unknown export format: expected a ChatGPT or Claude data export (conversations*.json not found)";
    return summary;
  }
  summary.source = importer.source;
  summary.importer = `${importer.source}@${importer.version}`;
  const db = archive.db;
  summary.alreadyImported = !!db.query("SELECT 1 FROM imports WHERE sha256 = ?").get(sha);

  const importId = Number(
    db.query("INSERT INTO imports (sha256, filename, source, importer, imported_at, is_demo) VALUES (?, ?, ?, ?, ?, ?)")
      .run(sha, filename, importer.source, summary.importer, new Date().toISOString(), opts.demo ? 1 : 0).lastInsertRowid,
  );
  const ctx = {
    rawSha256: sha,
    capturedAt: new Date().toISOString(),
    blobs: archive,
    warn: (m: string) => { if (summary.warnings.length < 1000) summary.warnings.push(m); },
  };
  let messagesRead = 0;
  const run = db.transaction(() => {
    for (const conv of importer.parse(zip, ctx)) {
      const r = archive.upsertConversation(conv, importId, opts.demo);
      messagesRead += conv.messages.length;
      summary.conversations++;
      if (r.isNew) summary.newConversations++;
      else if (r.newMessages > 0) summary.updatedConversations++;
      summary.newMessages += r.newMessages;
    }
    if (summary.conversations === 0) {
      const why = summary.warnings.slice(0, 3).join("; ");
      throw new NothingImported(why
        ? `no conversations could be read from this export: ${why}`
        : "no conversations in this export: nothing to import");
    }
    if (messagesRead === 0) {
      // QA2-6: every conversation is empty; most likely a damaged export or an unknown layout
      throw new NothingImported(`no messages could be read from this export: all ${summary.conversations} conversations are empty (the export may be damaged or in a format Pisec does not know yet)`);
    }
    db.query("UPDATE imports SET conversations = ?, new_conversations = ?, new_messages = ?, warnings = ? WHERE id = ?").run(
      summary.conversations, summary.newConversations, summary.newMessages, summary.warnings.length ? JSON.stringify(summary.warnings.slice(0, 200)) : null, importId,
    );
  });
  try {
    run();
  } catch (e) {
    db.query("DELETE FROM imports WHERE id = ?").run(importId);
    summary.error = e instanceof NothingImported ? e.message : `import failed: ${(e as Error).message}`;
    return summary;
  }
  // The original zip is kept only for exports that were really imported (RX-3: --no-raw / keep_raw off skip it).
  const accountData = zip.names().some((n) => ACCOUNT_DATA.test(n));
  if (accountData) summary.warnings.push("the original zip was not saved to raw/: it contains account service data (logins, payments)");
  if ((opts.keepRaw ?? archive.keepRaw()) && !opts.demo && !accountData) {
    try { archive.saveRaw(bytes, sha); } catch (e) { summary.warnings.push(`the original zip was not saved to raw/: ${(e as Error).message}`); }
  }
  summary.ok = true;
  return summary;
}

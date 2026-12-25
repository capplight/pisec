/**
 * Import pipeline: detect vendor -> keep the raw zip -> stream OCA conversations
 * into the archive, de-duplicating by (source, source_id) and message id.
 */
import { Archive } from "./archive.ts";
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
  missingInThisExport: number;
  warnings: string[];
  error?: string;
}

export class ImportError extends Error {}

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
  try {
    if (!ZipReader.isZip(bytes)) throw new ZipError("this file is not a zip archive");
    zip = new ZipReader(bytes);
  } catch (e) {
    summary.error = (e as Error).message;
    return summary;
  }
  const importer = detectImporter(zip);
  if (!importer) {
    summary.error = "unknown export format: expected a ChatGPT or Claude data export (conversations*.json not found)";
    return summary;
  }
  summary.source = importer.source;
  summary.importer = `${importer.source}@${importer.version}`;
  const db = archive.db;
  summary.alreadyImported = !!db.query("SELECT 1 FROM imports WHERE sha256 = ?").get(sha);
  if (opts.keepRaw !== false && !opts.demo) archive.saveRaw(bytes, sha);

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
  const run = db.transaction(() => {
    for (const conv of importer.parse(zip, ctx)) {
      const r = archive.upsertConversation(conv, importId, opts.demo);
      summary.conversations++;
      if (r.isNew) summary.newConversations++;
      else if (r.newMessages > 0) summary.updatedConversations++;
      summary.newMessages += r.newMessages;
    }
    if (summary.conversations > 0 && !opts.demo) {
      summary.missingInThisExport = db
        .query("UPDATE conversations SET missing = 1 WHERE source = ? AND is_demo = 0 AND (last_import IS NULL OR last_import <> ?)")
        .run(importer.source, importId).changes;
    }
    db.query("UPDATE imports SET conversations = ?, new_conversations = ?, new_messages = ?, warnings = ? WHERE id = ?").run(
      summary.conversations, summary.newConversations, summary.newMessages, summary.warnings.length ? JSON.stringify(summary.warnings.slice(0, 200)) : null, importId,
    );
  });
  try {
    run();
  } catch (e) {
    db.query("DELETE FROM imports WHERE id = ?").run(importId);
    summary.error = `import failed: ${(e as Error).message}`;
    return summary;
  }
  summary.ok = true;
  return summary;
}

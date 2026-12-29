/**
 * Local archive: SQLite database + content-addressed blobs + raw export copies.
 *
 *   <dir>/archive.db         conversations, messages, imports, search index
 *   <dir>/raw/<sha256>.zip   original exports, read-only
 *   <dir>/blobs/ab/<sha256>  attachments
 */
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { messageText, OCA_VERSION, type OcaAttachment, type OcaConversation, type OcaMessage, type OcaPart } from "./oca.ts";
import { sha256Hex, type BlobSink } from "./importer.ts";
import { Indexer } from "./search.ts";

/** 2: marks "not in the latest export" left by 0.1.0 builds are cleared (QA2-3). */
const SCHEMA_VERSION = 2;

export interface UpsertResult {
  isNew: boolean;
  newMessages: number;
}

/** How long a connection waits for another process's lock before SQLITE_BUSY (QA3-1). */
const BUSY_TIMEOUT_MS = 5000;

/** A read-only open of an archive whose schema another process has not finished creating yet. */
export class ArchiveNotReady extends Error {}

/** SQLite's answer for a file that is not an archive database (damaged, or some other file). */
export const isDamaged = (e: unknown) =>
  /^SQLITE_(NOTADB|CORRUPT)/.test(String((e as { code?: string })?.code ?? "")) || /file is not a database|malformed/i.test(String((e as Error)?.message));

const isBusy = (e: unknown) => (e as { code?: string })?.code === "SQLITE_BUSY" || /database is locked/i.test(String((e as Error)?.message));

/** Runs `fn`, retrying briefly while another process holds a lock the busy timeout does not cover. */
function retryBusy<T>(fn: () => T, attempts = 20): T {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (e) {
      if (!isBusy(e) || i >= attempts) throw e;
      Bun.sleepSync(50 * i);
    }
  }
}

export class Archive implements BlobSink {
  readonly db: Database;
  readonly indexer: Indexer;
  /** Schema version of the file as opened (a read-only open never migrates). */
  readonly schemaVersion: number;

  /**
   * `memory`: an empty archive that writes nothing to disk (e.g. MCP before the first import).
   * `readonly`: never writes, never migrates and takes no write locks (MCP, QA3-1).
   */
  constructor(readonly dir: string, opts: { readonly?: boolean; memory?: boolean } = {}) {
    if (!opts.readonly && !opts.memory) mkdirSync(dir, { recursive: true });
    const db = opts.memory ? new Database(":memory:") : new Database(join(dir, "archive.db"), opts.readonly ? { readonly: true } : { create: true });
    this.db = db;
    try {
      // QA3-1: wait for another process's lock instead of failing with "database is locked" at once.
      db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      if (!opts.readonly) retryBusy(() => db.exec("PRAGMA journal_mode = WAL"));
      db.exec("PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -131072;");
      if (opts.readonly) {
        this.schemaVersion = this.userVersion();
        if (this.schemaVersion < 1) throw new ArchiveNotReady("the archive is being created by another process");
      } else {
        retryBusy(() => this.migrate());
        this.schemaVersion = this.userVersion();
      }
      this.indexer = new Indexer(db);
    } catch (e) {
      // QA3-2: a damaged file must not stay open (on Windows it could not be deleted or replaced)
      db.close();
      throw e;
    }
  }

  close() {
    this.db.close();
  }

  private userVersion(): number {
    return (this.db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  }

  /** One write transaction, so two processes opening a new archive at once create the schema only once. */
  private migrate() {
    if (this.userVersion() >= SCHEMA_VERSION) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.migrateLocked(this.userVersion());
      this.db.exec("COMMIT");
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch { /* not in a transaction */ }
      throw e;
    }
  }

  private migrateLocked(v: number) {
    if (v >= SCHEMA_VERSION) return;
    if (v >= 1) {
      this.db.exec(`UPDATE conversations SET missing = 0; PRAGMA user_version = ${SCHEMA_VERSION}`);
      return;
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS imports (
        id INTEGER PRIMARY KEY,
        sha256 TEXT, filename TEXT, source TEXT, importer TEXT, imported_at TEXT,
        conversations INTEGER DEFAULT 0, new_conversations INTEGER DEFAULT 0, new_messages INTEGER DEFAULT 0,
        warnings TEXT, is_demo INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL, source_id TEXT NOT NULL,
        title TEXT, url TEXT, created_at TEXT, updated_at TEXT,
        project_id TEXT, project_name TEXT,
        active_leaf TEXT, capture TEXT, attachments TEXT, meta TEXT,
        message_count INTEGER DEFAULT 0,
        first_import INTEGER, last_import INTEGER,
        missing INTEGER DEFAULT 0, is_demo INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS conv_source_time ON conversations(source, updated_at);
      CREATE INDEX IF NOT EXISTS conv_time ON conversations(updated_at);
      CREATE TABLE IF NOT EXISTS messages (
        rowid INTEGER PRIMARY KEY,
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        msg_id TEXT NOT NULL, parent TEXT, role TEXT, model TEXT, created_at TEXT, ord INTEGER,
        text TEXT, content TEXT, meta TEXT,
        UNIQUE(conv_id, msg_id)
      );
      CREATE TABLE IF NOT EXISTS blobs (sha256 TEXT PRIMARY KEY, size INTEGER, mime TEXT);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    `);
    Indexer.createTables(this.db);
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  // ---- blobs -------------------------------------------------------------

  put(bytes: Uint8Array, mime?: string | null): string {
    const h = sha256Hex(bytes);
    const dir = join(this.dir, "blobs", h.slice(0, 2));
    const file = join(dir, h);
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, bytes);
    }
    this.db.query("INSERT OR IGNORE INTO blobs(sha256, size, mime) VALUES (?, ?, ?)").run(h, bytes.length, mime ?? null);
    return `sha256:${h}`;
  }

  blobPath(ref: string): string | null {
    const m = /^sha256:([0-9a-f]{64})$/.exec(ref);
    if (!m) return null;
    const p = join(this.dir, "blobs", m[1].slice(0, 2), m[1]);
    return existsSync(p) ? p : null;
  }

  blobMime(ref: string): string | null {
    const h = ref.replace(/^sha256:/, "");
    return (this.db.query("SELECT mime FROM blobs WHERE sha256 = ?").get(h) as { mime: string | null } | null)?.mime ?? null;
  }

  saveRaw(bytes: Uint8Array, sha: string) {
    const dir = join(this.dir, "raw");
    const file = join(dir, `${sha}.zip`);
    if (existsSync(file)) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, bytes);
  }

  // ---- conversations -----------------------------------------------------

  upsertConversation(c: OcaConversation, importId: number, isDemo = false): UpsertResult {
    const db = this.db;
    const existing = db.query("SELECT id, attachments, updated_at FROM conversations WHERE id = ?").get(c.id) as
      | { id: string; attachments: string | null; updated_at: string | null }
      | null;
    const capture = JSON.stringify(c.capture);
    const meta = c.meta && Object.keys(c.meta).length ? JSON.stringify(c.meta) : null;
    if (!existing) {
      db.query(
        `INSERT INTO conversations (id, source, source_id, title, url, created_at, updated_at, project_id, project_name, active_leaf, capture, attachments, meta, message_count, first_import, last_import, missing, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)`,
      ).run(
        c.id, c.source, c.source_id, c.title, c.url ?? null, c.created_at ?? null, c.updated_at ?? null,
        c.project?.id ?? null, c.project?.name ?? null, c.active_leaf, capture,
        c.attachments && Object.keys(c.attachments).length ? JSON.stringify(c.attachments) : null, meta,
        importId, importId, isDemo ? 1 : 0,
      );
    } else {
      const merged: Record<string, OcaAttachment> = { ...(existing.attachments ? JSON.parse(existing.attachments) : {}) };
      for (const [k, v] of Object.entries(c.attachments ?? {})) if (!merged[k] || v.available) merged[k] = v;
      const newer = !existing.updated_at || !c.updated_at || c.updated_at >= existing.updated_at;
      if (newer) {
        db.query(
          `UPDATE conversations SET title = ?, url = ?, updated_at = ?, project_id = ?, project_name = ?, active_leaf = ?, capture = ?, attachments = ?, meta = COALESCE(?, meta), last_import = ?, missing = 0 WHERE id = ?`,
        ).run(c.title, c.url ?? null, c.updated_at ?? null, c.project?.id ?? null, c.project?.name ?? null, c.active_leaf, capture,
          Object.keys(merged).length ? JSON.stringify(merged) : null, meta, importId, c.id);
      } else {
        db.query("UPDATE conversations SET attachments = ?, last_import = ?, missing = 0 WHERE id = ?").run(
          Object.keys(merged).length ? JSON.stringify(merged) : null, importId, c.id);
      }
    }

    const insert = db.query(
      `INSERT OR IGNORE INTO messages (conv_id, msg_id, parent, role, model, created_at, ord, text, content, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let newMessages = 0;
    const added: { rowid: number; text: string }[] = [];
    c.messages.forEach((m, i) => {
      const text = messageText(m);
      const content = isPlainText(m.content, text) ? null : JSON.stringify(m.content);
      const r = insert.run(c.id, m.id, m.parent, m.role, m.model ?? null, m.created_at ?? null, i, text, content,
        m.meta && Object.keys(m.meta).length ? JSON.stringify(m.meta) : null);
      if (r.changes > 0) {
        newMessages++;
        added.push({ rowid: Number(r.lastInsertRowid), text });
      }
    });
    if (existing && newMessages > 0) {
      const ord = db.query("UPDATE messages SET ord = ? WHERE conv_id = ? AND msg_id = ?");
      c.messages.forEach((m, i) => ord.run(i, c.id, m.id));
    }
    if (newMessages > 0 || !existing) {
      db.query("UPDATE conversations SET message_count = (SELECT count(*) FROM messages WHERE conv_id = ?) WHERE id = ?").run(c.id, c.id);
    }
    for (const a of added) this.indexer.indexMessage(a.rowid, a.text);
    if (!existing || existing && c.title) this.indexer.indexTitle(c.id, c.title);
    return { isNew: !existing, newMessages };
  }

  getConversation(id: string): OcaConversation | null {
    const row = this.db.query("SELECT * FROM conversations WHERE id = ?").get(id) as ConvRow | null;
    if (!row) return null;
    const msgs = this.db.query("SELECT msg_id, parent, role, model, created_at, text, content, meta FROM messages WHERE conv_id = ? ORDER BY ord, rowid").all(id) as MsgRow[];
    // a read-only open does not migrate: marks left by schema 1 are ignored instead of cleared
    if (this.schemaVersion < 2) row.missing = 0;
    return rowToConversation(row, msgs);
  }

  listConversations(opts: { source?: string; limit?: number; offset?: number } = {}): ConvSummary[] {
    const where = opts.source ? "WHERE source = ?" : "";
    const args: (string | number)[] = opts.source ? [opts.source] : [];
    return this.db
      .query(`SELECT id, source, title, created_at, updated_at, message_count, missing, is_demo FROM conversations ${where} ORDER BY updated_at DESC LIMIT ? OFFSET ?`)
      .all(...args, opts.limit ?? 50, opts.offset ?? 0) as ConvSummary[];
  }

  stats() {
    const bySource = this.db
      .query(
        `SELECT c.source, count(*) AS conversations, sum(c.message_count) AS messages, max(c.updated_at) AS latest_message_at,
                (SELECT max(imported_at) FROM imports i WHERE i.source = c.source) AS last_import_at
         FROM conversations c GROUP BY c.source ORDER BY c.source`,
      )
      .all() as { source: string; conversations: number; messages: number; latest_message_at: string | null; last_import_at: string | null }[];
    const total = this.db.query("SELECT count(*) AS conversations, coalesce(sum(message_count),0) AS messages FROM conversations").get() as { conversations: number; messages: number };
    const demo = (this.db.query("SELECT count(*) AS n FROM conversations WHERE is_demo = 1").get() as { n: number }).n;
    return { ...total, demo_conversations: demo, sources: bySource };
  }

  /** Whether imports keep a copy of the original zip in raw/ (default on; `settings keep_raw off`). */
  keepRaw(): boolean {
    return this.getSetting("keep_raw") !== "off";
  }

  /** Disk usage: database files, attachments (blobs/) and original zips (raw/). */
  storage() {
    const size = (f: string) => { try { return statSync(f).size; } catch { return 0; } };
    const db_bytes = ["archive.db", "archive.db-wal", "archive.db-shm"].reduce((n, f) => n + size(join(this.dir, f)), 0);
    const blobs_bytes = (this.db.query("SELECT coalesce(sum(size), 0) AS n FROM blobs").get() as { n: number }).n;
    let raw_files = 0, raw_bytes = 0;
    try {
      for (const f of readdirSync(join(this.dir, "raw"))) { raw_files++; raw_bytes += size(join(this.dir, "raw", f)); }
    } catch { /* no raw/ yet */ }
    return { db_bytes, blobs_bytes, raw_files, raw_bytes, keep_raw: this.keepRaw() };
  }

  deleteDemo(): number {
    const ids = this.db.query("SELECT id FROM conversations WHERE is_demo = 1").all() as { id: string }[];
    const tx = this.db.transaction(() => {
      for (const { id } of ids) this.deleteConversation(id);
      this.db.query("DELETE FROM imports WHERE is_demo = 1").run();
    });
    tx();
    return ids.length;
  }

  deleteConversation(id: string) {
    const rows = this.db.query("SELECT rowid FROM messages WHERE conv_id = ?").all(id) as { rowid: number }[];
    for (const r of rows) this.indexer.removeMessage(r.rowid);
    this.indexer.removeTitle(id);
    this.db.query("DELETE FROM messages WHERE conv_id = ?").run(id);
    this.db.query("DELETE FROM conversations WHERE id = ?").run(id);
  }

  getSetting(key: string): string | null {
    return (this.db.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null)?.value ?? null;
  }

  setSetting(key: string, value: string) {
    this.db.query("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }
}

export interface ConvSummary {
  id: string;
  source: string;
  title: string;
  created_at: string | null;
  updated_at: string | null;
  message_count: number;
  missing: number;
  is_demo: number;
}

interface ConvRow {
  id: string; source: string; source_id: string; title: string; url: string | null; created_at: string | null; updated_at: string | null;
  project_id: string | null; project_name: string | null; active_leaf: string | null; capture: string; attachments: string | null; meta: string | null;
  missing: number; is_demo: number;
}
interface MsgRow { msg_id: string; parent: string | null; role: string; model: string | null; created_at: string | null; text: string; content: string | null; meta: string | null }

function isPlainText(parts: OcaPart[], text: string): boolean {
  return parts.length === 1 && parts[0].type === "text" && parts[0].text === text;
}

function rowToConversation(r: ConvRow, msgs: MsgRow[]): OcaConversation {
  const meta: Record<string, unknown> = r.meta ? JSON.parse(r.meta) : {};
  if (r.missing) meta.missing_in_latest_export = true;
  if (r.is_demo) meta.demo = true;
  return {
    oca: OCA_VERSION,
    id: r.id,
    source: r.source,
    source_id: r.source_id,
    url: r.url,
    title: r.title,
    created_at: r.created_at,
    updated_at: r.updated_at,
    project: r.project_id ? { id: r.project_id, name: r.project_name } : null,
    capture: JSON.parse(r.capture),
    active_leaf: r.active_leaf,
    messages: msgs.map(
      (m): OcaMessage => ({
        id: m.msg_id,
        parent: m.parent,
        role: m.role as OcaMessage["role"],
        model: m.model,
        created_at: m.created_at,
        content: m.content ? JSON.parse(m.content) : m.text ? [{ type: "text", text: m.text }] : [],
        ...(m.meta ? { meta: JSON.parse(m.meta) } : {}),
      }),
    ),
    attachments: r.attachments ? JSON.parse(r.attachments) : {},
    ...(Object.keys(meta).length ? { meta } : {}),
  };
}

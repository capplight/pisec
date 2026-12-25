import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../packages/core/src/archive.ts";

export function tempDir(prefix = "pisec-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function withArchive<T>(fn: (a: Archive, dir: string) => T): T {
  const dir = tempDir();
  const a = new Archive(dir);
  try {
    return fn(a, dir);
  } finally {
    a.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may keep WAL briefly */ }
  }
}

export function count(a: Archive, table: string): number {
  return (a.db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
}

/** Search index (filled in by the search step). */
import type { Database } from "bun:sqlite";

export class Indexer {
  constructor(private db: Database) {}
  static createTables(_db: Database) {}
  indexMessage(_rowid: number, _text: string) {}
  indexTitle(_convId: string, _title: string) {}
  removeMessage(_rowid: number) {}
  removeTitle(_convId: string) {}
}

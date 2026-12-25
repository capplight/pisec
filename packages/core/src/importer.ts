/** Common importer interface. Each vendor importer lives in packages/importers/<vendor>. */
import type { OcaAttachment, OcaConversation } from "./oca.ts";
import type { ZipReader } from "./zip.ts";

export interface BlobSink {
  /** Stores bytes content-addressed and returns `sha256:<hex>`. */
  put(bytes: Uint8Array, mime?: string | null): string;
}

export interface ImportContext {
  rawSha256: string | null;
  capturedAt: string;
  blobs: BlobSink;
  warn(msg: string): void;
}

export interface Importer {
  /** Vendor key, used as OCA `source`. */
  source: string;
  version: string;
  /** Cheap check by entry names (and peeking at content if needed). */
  detect(zip: ZipReader): boolean;
  /** Yields conversations one by one; must not throw on bad items (warn and skip instead). */
  parse(zip: ZipReader, ctx: ImportContext): Generator<OcaConversation>;
}

export const iso = (v: unknown): string | null => {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v * 1000) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function attachmentEntry(available: boolean, a: Partial<OcaAttachment>): OcaAttachment {
  return { size: a.size ?? null, mime: a.mime ?? null, name: a.name ?? null, available };
}

/** Find `conversations.json` / `conversations-NNN.json` (any folder), sorted. */
export function conversationFiles(zip: ZipReader): string[] {
  return zip
    .names()
    .filter((n) => /(^|\/)conversations(-\d+)?\.json$/i.test(n))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export function sha256Hex(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

/** Peek at the first bytes of an entry as text (decompresses the entry). */
export function peek(zip: ZipReader, name: string, n = 4096): string {
  try {
    return new TextDecoder().decode(zip.read(name).subarray(0, n));
  } catch {
    return "";
  }
}

/**
 * Minimal lazy ZIP reader (central directory + on-demand inflate), with ZIP64.
 * Entries are decompressed only when read, so a multi-GB export with many
 * attachments does not have to be inflated at once.
 */
import { inflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

export class ZipError extends Error {}

/**
 * Largest entry we inflate (1 GiB): conversations.json of a big export is far smaller, and a
 * zip bomb would otherwise exhaust memory. An entry also may not inflate beyond the size
 * declared in the central directory.
 */
export const MAX_ENTRY_SIZE = 1024 * 1024 * 1024;

export class ZipReader {
  readonly entries: ZipEntry[];
  private byName = new Map<string, ZipEntry>();
  private dv: DataView;

  private maxEntrySize: number;

  constructor(private buf: Uint8Array, opts: { maxEntrySize?: number } = {}) {
    this.maxEntrySize = opts.maxEntrySize ?? MAX_ENTRY_SIZE;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.entries = this.readCentralDirectory();
    for (const e of this.entries) this.byName.set(e.name, e);
  }

  static isZip(buf: Uint8Array): boolean {
    return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5) ;
  }

  names(): string[] {
    return this.entries.filter((e) => !e.name.endsWith("/")).map((e) => e.name);
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  read(name: string): Uint8Array {
    const e = this.byName.get(name);
    if (!e) throw new ZipError(`no entry ${name}`);
    const off = e.localHeaderOffset;
    if (off + 30 > this.buf.length || this.dv.getUint32(off, true) !== 0x04034b50) throw new ZipError(`bad local header for ${name}`);
    const nameLen = this.dv.getUint16(off + 26, true);
    const extraLen = this.dv.getUint16(off + 28, true);
    const start = off + 30 + nameLen + extraLen;
    const end = start + e.compressedSize;
    if (end > this.buf.length) throw new ZipError(`entry ${name} is truncated`);
    if (e.size > this.maxEntrySize) throw new ZipError(`entry ${name} is too large (${e.size} bytes, the limit is ${this.maxEntrySize})`);
    const data = this.buf.subarray(start, end);
    if (e.method === 0) return data;
    if (e.method === 8) {
      let out: Buffer;
      try {
        out = inflateRawSync(data, { maxOutputLength: Math.max(1, e.size) });
      } catch (err) {
        if ((err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError) {
          throw new ZipError(`entry ${name} is larger than declared (${e.size} bytes): the zip is damaged or malicious`);
        }
        throw new ZipError(`entry ${name} cannot be decompressed: ${(err as Error).message}`);
      }
      if (out.length > e.size) throw new ZipError(`entry ${name} is larger than declared (${e.size} bytes)`);
      return new Uint8Array(out.buffer, out.byteOffset, out.length);
    }
    throw new ZipError(`unsupported compression method ${e.method} for ${name}`);
  }

  readText(name: string): string {
    return new TextDecoder("utf-8").decode(this.read(name));
  }

  private readCentralDirectory(): ZipEntry[] {
    const b = this.buf;
    const dv = this.dv;
    // End of central directory: search backwards (comment up to 64 KiB)
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new ZipError("not a zip file or the zip is truncated (end of central directory not found)");
    let count = dv.getUint16(eocd + 10, true);
    let cdSize = dv.getUint32(eocd + 12, true);
    let cdOff = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) {
      const loc = eocd - 20;
      if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
        const z64 = Number(dv.getBigUint64(loc + 8, true));
        if (dv.getUint32(z64, true) !== 0x06064b50) throw new ZipError("bad zip64 end record");
        count = Number(dv.getBigUint64(z64 + 32, true));
        cdSize = Number(dv.getBigUint64(z64 + 40, true));
        cdOff = Number(dv.getBigUint64(z64 + 48, true));
      }
    }
    if (cdOff + cdSize > b.length) throw new ZipError("zip is truncated (central directory out of range)");
    const out: ZipEntry[] = [];
    const dec = new TextDecoder("utf-8");
    let p = cdOff;
    for (let i = 0; i < count; i++) {
      if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw new ZipError("corrupt central directory");
      const method = dv.getUint16(p + 10, true);
      let compressedSize = dv.getUint32(p + 20, true);
      let size = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      let localHeaderOffset = dv.getUint32(p + 42, true);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, "/");
      // ZIP64 extra field
      let x = p + 46 + nameLen;
      const xEnd = x + extraLen;
      while (x + 4 <= xEnd) {
        const id = dv.getUint16(x, true);
        const len = dv.getUint16(x + 2, true);
        if (id === 0x0001) {
          let q = x + 4;
          if (size === 0xffffffff) { size = Number(dv.getBigUint64(q, true)); q += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = Number(dv.getBigUint64(q, true)); q += 8; }
          if (localHeaderOffset === 0xffffffff) { localHeaderOffset = Number(dv.getBigUint64(q, true)); q += 8; }
        }
        x += 4 + len;
      }
      out.push({ name, method, compressedSize, size, localHeaderOffset });
      p = xEnd + commentLen;
    }
    return out;
  }
}

/** Last path segment of a zip entry name. */
export function baseName(name: string): string {
  const i = name.lastIndexOf("/");
  return i >= 0 ? name.slice(i + 1) : name;
}

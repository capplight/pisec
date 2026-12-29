/**
 * RX-5: the Claude export manifest (`manifest-<uuid>-<n>-<uuid>-<date>.json`, since late 2026): a small
 * JSON, not a zip, that lists the files of the export with download links. The links expire and carry
 * tokens, so Pisec never prints them, and it never opens them (no network requests at all).
 */

export interface ManifestFile {
  filename: string;
  category: string;
  part: number | null;
}

export interface ClaudeManifest {
  version: string | null;
  totalFiles: number;
  files: ManifestFile[];
}

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

/** A plain file name (no folders, no `..`): names from the manifest are used to look next to it. */
const safeName = (s: unknown): string | null =>
  typeof s === "string" && s.trim() && !/[\\/]/.test(s) && s !== "." && s !== ".." && !s.includes("\0") ? s.trim() : null;

/** The manifest, or null when the bytes are something else. Never keeps `export_url`. */
export function parseClaudeManifest(bytes: Uint8Array): ClaudeManifest | null {
  if (bytes.length > MAX_MANIFEST_BYTES) return null;
  let i = 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0x09 || bytes[i] === 0xef || bytes[i] === 0xbb || bytes[i] === 0xbf)) i++;
  if (bytes[i] !== 0x7b) return null; // "{"
  let v: unknown;
  try { v = JSON.parse(new TextDecoder().decode(bytes.subarray(i))); } catch { return null; }
  const o = v as { version?: unknown; total_files?: unknown; data_files?: unknown };
  if (!o || typeof o !== "object" || !Array.isArray(o.data_files)) return null;
  const files: ManifestFile[] = [];
  for (const f of o.data_files as { filename?: unknown; category?: unknown; part?: unknown }[]) {
    const filename = safeName(f?.filename);
    if (!filename) continue;
    files.push({ filename, category: typeof f.category === "string" ? f.category : "", part: typeof f.part === "number" ? f.part : null });
  }
  if (!files.length && !("total_files" in o)) return null;
  return { version: typeof o.version === "string" ? o.version : null, totalFiles: typeof o.total_files === "number" ? o.total_files : files.length, files };
}

const CATEGORY: Record<string, { en: string; ru: string }> = {
  conversations: { en: "conversations", ru: "разговоры" },
  projects: { en: "projects, not imported yet", ru: "проекты, пока не импортируются" },
  memories: { en: "memory, not imported yet", ru: "память, пока не импортируется" },
  frames: { en: "artifacts, not imported yet", ru: "артефакты, пока не импортируются" },
  reflections: { en: "usage statistics, not imported yet", ru: "статистика, пока не импортируется" },
  light_metadata: { en: "account data, never imported", ru: "данные аккаунта, не импортируются" },
};

export const categoryLabel = (c: string, lang: "en" | "ru") => CATEGORY[c]?.[lang] ?? (c || "?");

/** Only the conversation zips matter for the archive; the rest are skipped anyway. */
export const isNeeded = (f: ManifestFile) => f.category === "conversations" || /^conversations/i.test(f.filename);

/**
 * The explanation shown for a manifest. `status` marks each file as found / missing next to it
 * (omitted: just the list). Never contains a link.
 */
export function explainManifest(m: ClaudeManifest, name: string, lang: "en" | "ru", folder = "<folder>", status?: (f: ManifestFile) => boolean): string {
  const n = m.files.length;
  const mark = (f: ManifestFile) => (status ? (status(f) ? (lang === "ru" ? " — есть" : " — found") : (lang === "ru" ? " — НЕТ" : " — missing")) : "");
  const list = m.files.map((f) => `  ${f.filename}  (${categoryLabel(f.category, lang)})${mark(f)}`).join("\n");
  return lang === "ru"
    ? `${name} — это манифест экспорта Claude: в нём только список файлов экспорта (${n}), самих разговоров в нём нет.\n` +
      `Скачайте перечисленные zip-файлы из письма или со страницы экспорта Claude (ссылки со временем истекают),\n` +
      `положите их рядом с этим файлом и выполните:  pisec import "${folder}"\n` +
      `Pisec сам ничего не скачивает и не выходит в сеть.\nФайлы:\n${list}`
    : `${name} is a Claude export manifest: it only lists the files of your export (${n}), it holds no conversations.\n` +
      `Download the listed zip files from the Claude export e-mail or page (the links expire after a while),\n` +
      `put them next to this file and run:  pisec import "${folder}"\n` +
      `Pisec never downloads anything itself: it makes no network requests.\nFiles:\n${list}`;
}

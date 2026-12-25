import type { Archive } from "./archive.ts";

/** Accepts a full OCA id, a vendor id, or a unique prefix of either. */
export function resolveConversationId(a: Archive, ref: string): string | null {
  const exact = a.db.query("SELECT id FROM conversations WHERE id = ? OR source_id = ? LIMIT 2").all(ref, ref) as { id: string }[];
  if (exact.length === 1) return exact[0].id;
  const like = ref.replace(/[%_\\]/g, "\\$&") + "%";
  const rows = a.db.query("SELECT id FROM conversations WHERE id LIKE ? ESCAPE '\\' OR source_id LIKE ? ESCAPE '\\' LIMIT 2").all(like, like) as { id: string }[];
  return rows.length === 1 ? rows[0].id : null;
}

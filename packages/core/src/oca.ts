/**
 * OCA v1 — Open Conversation Archive.
 * TypeScript mirror of spec/oca-1.0.schema.json. See spec/SPEC.md.
 */

export const OCA_VERSION = "1.0";

export type OcaSource =
  | "chatgpt"
  | "claude"
  | "gemini"
  | "grok"
  | "perplexity"
  | "deepseek"
  | "gigachat"
  | "copilot"
  | "manual"
  | (string & {});

export type OcaRole = "user" | "assistant" | "system" | "tool";

export type OcaPart =
  /** `hidden`: text the app inserted (e.g. Claude injected_prompt_block): kept and shown, never searched. */
  | { type: "text"; text: string; hidden?: boolean }
  | { type: "code"; text: string; language?: string | null }
  | { type: "attachment"; ref: string | null; name?: string | null; mime?: string | null }
  | { type: "image_generated"; ref: string | null; prompt?: string | null }
  | { type: "tool_call"; name: string; input?: unknown }
  | { type: "tool_result"; name?: string | null; text?: string | null; output?: unknown }
  | { type: "thinking"; text: string }
  | { type: "citation"; title?: string | null; url?: string | null; text?: string | null }
  | { type: "audio"; ref: string | null; transcript?: string | null }
  | { type: "unknown"; raw: unknown };

export interface OcaMessage {
  id: string;
  parent: string | null;
  role: OcaRole;
  model?: string | null;
  created_at?: string | null;
  content: OcaPart[];
  meta?: Record<string, unknown>;
}

export interface OcaAttachment {
  size?: number | null;
  mime?: string | null;
  name?: string | null;
  available: boolean;
}

export interface OcaCapture {
  method: "official_export" | "dom" | "manual" | (string & {});
  importer: string;
  raw_sha256?: string | null;
  captured_at: string;
}

export interface OcaConversation {
  oca: typeof OCA_VERSION;
  id: string;
  source: OcaSource;
  source_id: string;
  url?: string | null;
  title: string;
  created_at?: string | null;
  updated_at?: string | null;
  project?: { id: string; name?: string | null } | null;
  capture: OcaCapture;
  active_leaf: string | null;
  messages: OcaMessage[];
  attachments?: Record<string, OcaAttachment>;
  meta?: Record<string, unknown>;
}

/** Stable conversation id: `oca:<source>:<source_id>`. */
export function ocaId(source: string, sourceId: string): string {
  return `oca:${source}:${sourceId}`;
}

/** Plain text of a message, used for search and display. */
export function partText(p: OcaPart): string {
  switch (p.type) {
    case "text":
      return p.hidden ? "" : p.text;
    case "code":
    case "thinking":
      return p.text;
    case "tool_result":
      return p.text ?? "";
    case "citation":
      return [p.title, p.text].filter(Boolean).join(" ");
    case "attachment":
      // a vendor file id standing in for an unknown name (file-AbC123, file_00ab…) is not text
      return p.name && !/^file[-_][A-Za-z0-9]+$/.test(p.name) ? p.name : "";
    case "audio":
      return p.transcript ?? "";
    case "image_generated":
      return p.prompt ?? "";
    default:
      return "";
  }
}

export function messageText(m: OcaMessage): string {
  return m.content.map(partText).filter((s) => s.length > 0).join("\n");
}

/**
 * Messages on the path from root to `leaf` (the active branch), in order.
 * Falls back to the last message when leaf is missing.
 */
export function activeBranch(messages: OcaMessage[], leaf: string | null): OcaMessage[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  let cur = (leaf && byId.get(leaf)) || messages[messages.length - 1];
  const out: OcaMessage[] = [];
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.push(cur);
    cur = cur.parent ? byId.get(cur.parent)! : undefined!;
  }
  return out.reverse();
}

/** Minimal structural validation; returns a list of problems (empty = valid). */
export function validateConversation(c: unknown): string[] {
  const errs: string[] = [];
  const o = c as Partial<OcaConversation>;
  if (!o || typeof o !== "object") return ["not an object"];
  if (o.oca !== OCA_VERSION) errs.push(`oca must be "${OCA_VERSION}"`);
  for (const k of ["id", "source", "source_id", "title"] as const) {
    if (typeof o[k] !== "string") errs.push(`${k} must be a string`);
  }
  if (!o.capture || typeof o.capture.importer !== "string") errs.push("capture.importer required");
  if (!Array.isArray(o.messages)) {
    errs.push("messages must be an array");
    return errs;
  }
  const ids = new Set<string>();
  for (const m of o.messages) {
    if (typeof m.id !== "string") errs.push("message.id must be a string");
    else if (ids.has(m.id)) errs.push(`duplicate message id ${m.id}`);
    else ids.add(m.id);
    if (!["user", "assistant", "system", "tool"].includes(m.role)) errs.push(`bad role ${m.role}`);
    if (!Array.isArray(m.content)) errs.push(`message ${m.id}: content must be an array`);
  }
  for (const m of o.messages) {
    if (m.parent != null && !ids.has(m.parent)) errs.push(`message ${m.id}: unknown parent ${m.parent}`);
  }
  if (o.active_leaf != null && !ids.has(o.active_leaf)) errs.push(`unknown active_leaf ${o.active_leaf}`);
  return errs;
}

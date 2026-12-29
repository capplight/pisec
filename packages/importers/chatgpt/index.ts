/**
 * ChatGPT official export -> OCA. See README.md in this folder for the format notes.
 */
import {
  attachmentEntry, conversationFiles, iso, peek,
  type ImportContext, type Importer,
} from "../../core/src/importer.ts";
import { ocaId, OCA_VERSION, type OcaAttachment, type OcaConversation, type OcaMessage, type OcaPart, type OcaRole } from "../../core/src/oca.ts";
import { breakCycles, orderMessages } from "../../core/src/tree.ts";
import { baseName, type ZipReader } from "../../core/src/zip.ts";

export const CHATGPT_IMPORTER_VERSION = "0.1.0";

type Json = Record<string, any>;

const ROLES = new Set(["user", "assistant", "system", "tool"]);

/** Index attachment files by vendor file id: `file-XYZ-name.png`, `file_abc-name`, `dalle-generations/file-...`. */
function indexFiles(zip: ZipReader): Map<string, string> {
  const map = new Map<string, string>();
  for (const n of zip.names()) {
    const m = /^(file[-_][A-Za-z0-9]+)/.exec(baseName(n));
    if (m && !map.has(m[1])) map.set(m[1], n);
  }
  return map;
}

/** conversation_asset_file_names.json (2026 exports): `{ "file-<id>": "original name.png" }`. */
function loadAssetNames(zip: ZipReader, ctx: ImportContext): Map<string, string> {
  const map = new Map<string, string>();
  const f = zip.names().find((n) => /(^|\/)conversation_asset_file_names\.json$/i.test(n));
  if (!f) return map;
  try {
    const v = JSON.parse(zip.readText(f));
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k, name] of Object.entries(v)) if (typeof name === "string" && name.trim()) map.set(k, name);
    }
  } catch (e) {
    ctx.warn(`${f}: ${(e as Error).message}; original attachment names are not restored`);
  }
  return map;
}

function pointerId(p: unknown): string | null {
  if (typeof p !== "string") return null;
  const m = /^(?:file-service|sediment):\/\/(.+)$/.exec(p);
  return m ? m[1] : p || null;
}

function mimeFromName(name: string): string | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", pdf: "application/pdf", txt: "text/plain", csv: "text/csv", wav: "audio/wav", mp3: "audio/mpeg" } as Record<string, string>)[ext] ?? null;
}

function mediaMime(kind: "audio" | "video" | "image", format: string): string | null {
  const known: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", opus: "audio/ogg", webm: `${kind === "audio" ? "audio" : "video"}/webm`, mp4: kind === "audio" ? "audio/mp4" : "video/mp4", m4a: "audio/mp4", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  return known[format] ?? (/^[a-z0-9.+-]+$/.test(format) ? `${kind}/${format}` : null);
}

export const chatgptImporter: Importer = {
  source: "chatgpt",
  version: CHATGPT_IMPORTER_VERSION,

  detect(zip) {
    const files = conversationFiles(zip);
    if (files.length === 0) return false;
    const head = peek(zip, files[0], 1 << 16);
    if (head.includes('"chat_messages"')) return false;
    return head.includes('"mapping"') || zip.names().some((n) => /(^|\/)(chat\.html|message_feedback\.json|export_manifest\.json)$/.test(n)) || head.trim() === "[]";
  },

  *parse(zip, ctx) {
    const files = indexFiles(zip);
    const assetNames = loadAssetNames(zip, ctx);
    const blobCache = new Map<string, { ref: string; att: OcaAttachment }>();
    const resolve = (fileId: string, meta: { name?: string; mime?: string; size?: number }) => {
      const cached = blobCache.get(fileId);
      if (cached) return cached;
      const entry = files.get(fileId);
      let res: { ref: string; att: OcaAttachment };
      if (entry) {
        try {
          const bytes = zip.read(entry);
          // `file-<id>-<name>` (older exports) or `file-<id>.dat` (2026): `.dat` is not a name
          const fromEntry = baseName(entry).slice(fileId.length + 1);
          const name = meta.name ?? assetNames.get(fileId) ?? (fromEntry && fromEntry.toLowerCase() !== "dat" ? fromEntry : fileId);
          const mime = meta.mime ?? mimeFromName(name) ?? mimeFromName(entry);
          res = { ref: ctx.blobs.put(bytes, mime), att: attachmentEntry(true, { size: bytes.length, mime, name }) };
        } catch (e) {
          ctx.warn(`attachment ${fileId}: ${(e as Error).message}`);
          res = { ref: `missing:${fileId}`, att: attachmentEntry(false, { ...meta, name: meta.name ?? assetNames.get(fileId) ?? fileId }) };
        }
      } else {
        // not in the zip (the export simply does not include it): not an error
        const name = meta.name ?? assetNames.get(fileId) ?? fileId;
        res = { ref: `missing:${fileId}`, att: attachmentEntry(false, { name, mime: meta.mime ?? mimeFromName(name), size: meta.size }) };
      }
      blobCache.set(fileId, res);
      return res;
    };

    for (const file of conversationFiles(zip)) {
      let list: unknown;
      try {
        list = JSON.parse(zip.readText(file));
      } catch (e) {
        ctx.warn(`${file}: cannot read JSON (${(e as Error).message}); file skipped`);
        continue;
      }
      if (!Array.isArray(list)) {
        ctx.warn(`${file}: expected an array of conversations; file skipped`);
        continue;
      }
      for (const raw of list) {
        try {
          const conv = convertConversation(raw as Json, ctx, resolve);
          if (conv) yield conv;
        } catch (e) {
          ctx.warn(`${file}: conversation skipped (${(e as Error).message})`);
        }
      }
    }
  },
};

type Resolver = (fileId: string, meta: { name?: string; mime?: string; size?: number }) => { ref: string; att: OcaAttachment };

function convertConversation(c: Json, ctx: ImportContext, resolve: Resolver): OcaConversation | null {
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    ctx.warn("conversation is not an object; skipped");
    return null;
  }
  const sourceId = String(c.conversation_id ?? c.id ?? "");
  if (!sourceId) {
    ctx.warn(`conversation without id (title: ${String(c.title ?? "").slice(0, 40)}); skipped`);
    return null;
  }
  const mapping: Record<string, Json> = c.mapping && typeof c.mapping === "object" ? c.mapping : {};
  const attachments: Record<string, OcaAttachment> = {};

  // Which nodes become messages
  const keep = new Map<string, OcaMessage>();
  for (const [nodeId, node] of Object.entries(mapping)) {
    const m = node?.message;
    if (!m || typeof m !== "object") continue;
    const role0 = m.author?.role;
    const meta = m.metadata ?? {};
    const content = convertContent(m, attachments, resolve);
    if (meta.is_visually_hidden_from_conversation && content.every((p) => p.type === "text" && !p.text.trim())) continue;
    if (role0 === "system" && content.every((p) => p.type === "text" && !p.text.trim())) continue;
    const role: OcaRole = ROLES.has(role0) ? role0 : "tool";
    const msg: OcaMessage = {
      id: String(m.id ?? nodeId),
      parent: null,
      role,
      model: typeof meta.model_slug === "string" ? meta.model_slug : null,
      created_at: iso(m.create_time),
      content,
    };
    const extra: Record<string, unknown> = {};
    if (m.author?.name) extra.author_name = m.author.name;
    if (m.recipient && m.recipient !== "all") extra.recipient = m.recipient;
    if (meta.is_visually_hidden_from_conversation) extra.hidden = true;
    if (Object.keys(extra).length) msg.meta = extra;
    keep.set(nodeId, msg);
  }

  // Parent = nearest kept ancestor (skips null / hidden nodes), cycle-safe
  const nearestKept = (start: string | null | undefined): string | null => {
    const seen = new Set<string>();
    let cur = start ?? null;
    while (cur != null && !seen.has(cur)) {
      seen.add(cur);
      const k = keep.get(cur);
      if (k) return k.id;
      cur = mapping[cur]?.parent ?? null;
    }
    return null;
  };
  for (const [nodeId, msg] of keep) {
    const p = mapping[nodeId]?.parent;
    const parent = nearestKept(p);
    msg.parent = parent === msg.id ? null : parent;
  }
  breakCycles(keep);

  const messages = orderMessages([...keep.values()]);
  let activeLeaf = nearestKept(c.current_node);
  if (c.current_node && !mapping[c.current_node]) ctx.warn(`${sourceId}: current_node not found, using the latest message`);
  if (!activeLeaf && messages.length) activeLeaf = messages[messages.length - 1].id;

  const project = c.gizmo_type === "snorlax" && c.gizmo_id ? { id: String(c.gizmo_id), name: null } : null;
  const title = typeof c.title === "string" && c.title.trim() ? c.title : fallbackTitle(messages);
  const conv: OcaConversation = {
    oca: OCA_VERSION,
    id: ocaId("chatgpt", sourceId),
    source: "chatgpt",
    source_id: sourceId,
    url: `https://chatgpt.com/c/${sourceId}`,
    title,
    created_at: iso(c.create_time),
    updated_at: iso(c.update_time) ?? iso(c.create_time),
    project,
    capture: { method: "official_export", importer: `chatgpt@${CHATGPT_IMPORTER_VERSION}`, raw_sha256: ctx.rawSha256, captured_at: ctx.capturedAt },
    active_leaf: activeLeaf,
    messages,
    attachments,
  };
  const meta: Record<string, unknown> = {};
  for (const k of ["default_model_slug", "gizmo_id", "is_archived", "is_starred", "conversation_template_id"]) if (c[k] != null) meta[k] = c[k];
  if (Object.keys(meta).length) conv.meta = meta;
  return conv;
}

function convertContent(m: Json, attachments: Record<string, OcaAttachment>, resolve: Resolver): OcaPart[] {
  const c = m.content ?? {};
  const meta = m.metadata ?? {};
  const role = m.author?.role;
  const out: OcaPart[] = [];
  const metaAtts: Json[] = Array.isArray(meta.attachments) ? meta.attachments : [];
  const usedIds = new Set<string>();
  const addFile = (fileId: string, generated: boolean, prompt?: string | null, hint: { mime?: string | null; size?: number } = {}) => {
    usedIds.add(fileId);
    const ma = metaAtts.find((a) => a?.id === fileId) ?? {};
    const r = resolve(fileId, { name: ma.name, mime: ma.mime_type ?? hint.mime ?? undefined, size: ma.size ?? hint.size });
    attachments[r.ref] = r.att;
    out.push(generated ? { type: "image_generated", ref: r.ref, prompt: prompt ?? null } : { type: "attachment", ref: r.ref, name: r.att.name ?? null, mime: r.att.mime ?? null });
  };
  const textOf = (v: unknown) => (typeof v === "string" ? v : "");
  /** An audio / video / frame pointer (object with `asset_pointer`, or the pointer string): 1 if added. */
  const addMedia = (ptr: unknown, kind: "audio" | "video" | "image"): number => {
    const obj = ptr && typeof ptr === "object" ? (ptr as Json) : null;
    const id = pointerId(obj ? obj.asset_pointer : ptr);
    if (!id) return 0;
    const fmt = typeof obj?.format === "string" ? obj.format.toLowerCase() : "";
    const mime = fmt ? mediaMime(kind, fmt) : null;
    addFile(id, false, null, { mime, size: typeof obj?.size_bytes === "number" ? obj.size_bytes : undefined });
    return 1;
  };

  switch (c.content_type) {
    case "text":
    case "multimodal_text": {
      for (const p of Array.isArray(c.parts) ? c.parts : []) {
        if (typeof p === "string") {
          if (p.length) out.push({ type: "text", text: p });
        } else if (p && typeof p === "object" && p.content_type === "audio_asset_pointer") {
          if (!addMedia(p, "audio")) out.push({ type: "audio", ref: null, transcript: "" });
        } else if (p && typeof p === "object" && p.content_type === "real_time_user_audio_video_asset_pointer") {
          // voice mode: the recorded audio, an optional video container and camera frames
          let n = addMedia(p.audio_asset_pointer, "audio") + addMedia(p.video_container_asset_pointer, "video");
          for (const f of Array.isArray(p.frames_asset_pointers) ? p.frames_asset_pointers : []) n += addMedia(f, "image");
          if (!n) out.push({ type: "audio", ref: null, transcript: "" });
        } else if (p && typeof p === "object" && (p.content_type === "image_asset_pointer" || p.asset_pointer)) {
          const id = pointerId(p.asset_pointer);
          if (id) addFile(id, Boolean(p.metadata?.dalle) || role === "tool", p.metadata?.dalle?.prompt ?? null);
        } else if (p && typeof p === "object" && p.content_type === "audio_transcription") {
          out.push({ type: "audio", ref: null, transcript: textOf(p.text) });
        } else if (p != null) {
          out.push({ type: "unknown", raw: p });
        }
      }
      break;
    }
    case "code":
      if (m.recipient && m.recipient !== "all") out.push({ type: "tool_call", name: String(m.recipient), input: textOf(c.text) });
      else out.push({ type: "code", text: textOf(c.text), language: c.language && c.language !== "unknown" ? c.language : null });
      break;
    case "execution_output":
      out.push({ type: "tool_result", name: m.author?.name ?? null, text: textOf(c.text) });
      break;
    case "thoughts":
      for (const t of Array.isArray(c.thoughts) ? c.thoughts : []) {
        const text = [t?.summary, t?.content].filter((s) => typeof s === "string" && s).join("\n");
        if (text) out.push({ type: "thinking", text });
      }
      break;
    case "reasoning_recap":
      out.push({ type: "thinking", text: textOf(c.content) });
      break;
    case "tether_browsing_display":
      out.push({ type: "tool_result", name: "browser", text: textOf(c.result) || textOf(c.summary) });
      break;
    case "tether_quote":
      out.push({ type: "citation", title: c.title ?? null, url: c.url ?? null, text: textOf(c.text) });
      break;
    case "system_error":
      out.push({ type: "tool_result", name: "error", text: textOf(c.text) || textOf(c.name) });
      break;
    case "user_editable_context":
      out.push({ type: "text", text: [textOf(c.user_profile), textOf(c.user_instructions)].filter(Boolean).join("\n") });
      break;
    default:
      out.push({ type: "unknown", raw: c });
  }
  // Non-image uploads listed only in metadata
  for (const a of metaAtts) if (a?.id && !usedIds.has(a.id)) addFile(String(a.id), false);
  return out;
}

function fallbackTitle(messages: OcaMessage[]): string {
  const first = messages.find((m) => m.role === "user" && m.content.some((p) => p.type === "text"));
  const t = first?.content.find((p) => p.type === "text") as { text: string } | undefined;
  return t ? t.text.replace(/\s+/g, " ").slice(0, 60) : "";
}


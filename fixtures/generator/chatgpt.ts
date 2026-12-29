/**
 * Renders fictional conversations as a ZIP shaped like the ChatGPT data export.
 * Structure is described from public docs/third-party descriptions; all data is invented.
 *
 * Variants:
 *  - "parts": conversations-000.json, conversations-001.json, ... (since Feb 2026)
 *  - "single": legacy conversations.json
 */
import { strToU8, zipSync, type Zippable } from "fflate";
import { ZIP_MTIME } from "./rng.ts";
import type { GenConversation, GenMessage } from "./scenario.ts";

export interface ChatGptZipOptions {
  layout: "parts" | "single";
  perPart?: number;
  /** fflate compression level; 0 = store (fast, for big fixtures). */
  level?: 0 | 1 | 6;
}

function contentFor(m: GenMessage): Record<string, unknown> {
  if (m.kind === "code") return { content_type: "code", language: m.language ?? "unknown", response_format_name: null, text: m.text };
  if (m.kind === "thinking") return { content_type: "thoughts", thoughts: [{ summary: "Reasoning", content: m.text, chunks: [], finished: true }], source_analysis_msg_id: null };
  if (m.kind === "image_gen" || m.attachments.length > 0) {
    const parts: unknown[] = m.attachments.map((a) => ({
      content_type: "image_asset_pointer",
      asset_pointer: `${a.style}://${a.fileId}`,
      size_bytes: a.bytes.length,
      width: 64,
      height: 64,
      fovea: null,
      metadata: m.kind === "image_gen" ? { dalle: { prompt: m.text, seed: 1, gen_id: null } } : null,
    }));
    if (m.kind !== "image_gen") parts.push(m.text);
    return { content_type: "multimodal_text", parts };
  }
  return { content_type: "text", parts: [m.text] };
}

export function chatGptConversationJson(c: GenConversation): Record<string, unknown> {
  const mapping: Record<string, unknown> = {};
  const rootId = "client-created-root";
  const sysId = `sys-${c.id}`;
  const children = new Map<string, string[]>();
  const addChild = (p: string, ch: string) => (children.get(p) ?? children.set(p, []).get(p)!).push(ch);
  addChild(rootId, sysId);
  for (const m of c.messages) addChild(m.parent ?? sysId, m.id);

  mapping[rootId] = { id: rootId, message: null, parent: null, children: children.get(rootId) ?? [] };
  mapping[sysId] = {
    id: sysId,
    message: {
      id: sysId, author: { role: "system", name: null, metadata: {} }, create_time: null, update_time: null,
      content: { content_type: "text", parts: [""] }, status: "finished_successfully", end_turn: true, weight: 0,
      metadata: { is_visually_hidden_from_conversation: true }, recipient: "all", channel: null,
    },
    parent: rootId,
    children: children.get(sysId) ?? [],
  };
  for (const m of c.messages) {
    const metadata: Record<string, unknown> = {};
    if (m.model) metadata.model_slug = m.model;
    if (m.role === "user" && m.attachments.length) {
      metadata.attachments = m.attachments.map((a) => ({ id: a.fileId, name: a.name, size: a.bytes.length, mime_type: a.mime, width: 64, height: 64 }));
    }
    mapping[m.id] = {
      id: m.id,
      message: {
        id: m.id,
        author: { role: m.role, name: m.toolName ?? null, metadata: {} },
        create_time: m.time + 0.123456,
        update_time: null,
        content: contentFor(m),
        status: "finished_successfully",
        end_turn: m.role === "assistant" ? true : null,
        weight: 1.0,
        metadata,
        recipient: "all",
        channel: null,
      },
      parent: m.parent ?? sysId,
      children: children.get(m.id) ?? [],
    };
  }
  return {
    title: c.title,
    create_time: c.createTime + 0.5,
    update_time: c.updateTime + 0.5,
    mapping,
    moderation_results: [],
    current_node: c.currentNode,
    plugin_ids: null,
    conversation_id: c.id,
    conversation_template_id: null,
    gizmo_id: null,
    gizmo_type: null,
    is_archived: false,
    is_starred: null,
    safe_urls: [],
    blocked_urls: [],
    default_model_slug: c.messages.find((m) => m.model)?.model ?? "auto",
    conversation_origin: null,
    voice: null,
    async_status: null,
    disabled_tool_ids: [],
    id: c.id,
  };
}

export function chatGptZip(convs: GenConversation[], opts: ChatGptZipOptions): Uint8Array {
  const level = opts.level ?? 6;
  const files: Zippable = {};
  const json = convs.map(chatGptConversationJson);
  if (opts.layout === "single") {
    files["conversations.json"] = strToU8(JSON.stringify(json));
  } else {
    const per = opts.perPart ?? 100;
    const names: string[] = [];
    for (let p = 0; p * per < json.length || p === 0; p++) {
      const name = `conversations-${String(p).padStart(3, "0")}.json`;
      names.push(name);
      files[name] = strToU8(JSON.stringify(json.slice(p * per, (p + 1) * per)));
    }
    files["export_manifest.json"] = strToU8(JSON.stringify({ generator: "pisec-fixtures (fictional)", conversation_files: names }));
  }
  files["user.json"] = strToU8(JSON.stringify({ id: "user-FAKE000000000000000000", email: "demo.user@example.com", chatgpt_plus_user: false, birth_year: null, phone_number: null }));
  files["user_settings.json"] = strToU8(JSON.stringify({ user_id: "user-FAKE000000000000000000", settings: {} }));
  files["message_feedback.json"] = strToU8("[]");
  files["chat.html"] = strToU8("<!doctype html><html><body><p>Fictional export generated for tests.</p></body></html>");
  for (const c of convs) {
    for (const m of c.messages) {
      for (const a of m.attachments) {
        if (!a.included) continue;
        const name = m.kind === "image_gen" ? `dalle-generations/${a.fileId}-${a.name}` : `${a.fileId}-${a.name}`;
        files[name] = [a.bytes, { level: 0 }];
      }
    }
  }
  return zipSync(files, { level, mtime: ZIP_MTIME });
}

// ---------------------------------------------------------------------------
// RX-7: the layout of a real ChatGPT export (structure checked on a real export, Dec 2026; every value
// here is invented): a single conversations.json, attachments as `file-<id>.dat` with the original
// names in conversation_asset_file_names.json, thoughts + reasoning_recap, voice-mode parts,
// metadata.code_blocks, and attachments the export does not contain at all.

type Node = { id: string; parent: string | null; children: string[]; message: Record<string, any> | null };

const T_VOICE = 1766400000; // 2025-12-22

/** A voice-mode conversation: real-time audio, transcriptions, an assistant audio reply. */
export function chatGptVoiceConversation(): Record<string, unknown> {
  const n = (id: string, parent: string, children: string[], role: string, content: unknown, metadata: Record<string, unknown> = {}, t = T_VOICE): Node => ({
    id, parent, children,
    message: { id, author: { role, name: null, metadata: {} }, create_time: t + 0.25, update_time: null, content, status: "finished_successfully", end_turn: role === "assistant" ? true : null, weight: 1, metadata, recipient: "all", channel: null },
  });
  const mapping: Record<string, Node> = {
    "client-created-root": { id: "client-created-root", message: null, parent: null, children: ["v-u1"] },
    "v-u1": n("v-u1", "client-created-root", ["v-a1"], "user", {
      content_type: "multimodal_text",
      parts: [
        { content_type: "real_time_user_audio_video_asset_pointer", expiry_datetime: null, frames_asset_pointers: [], video_container_asset_pointer: null,
          audio_asset_pointer: { content_type: "audio_asset_pointer", asset_pointer: "sediment://file_0000000000voice1", size_bytes: 16, format: "wav", metadata: { start_timestamp: 0, end_timestamp: 2.5, pretokenized_vq: null, interruptions: null, original_audio_source: null, transcription: null, word_transcription: null } },
          audio_start_timestamp: 0.1 },
        { content_type: "audio_transcription", text: "Сколько варить гречку на ужин?", direction: "in", decoding_id: null },
      ],
    }, { bidi_voice_mode_message: true, voice_mode_message: true }),
    "v-a1": n("v-a1", "v-u1", ["v-u2"], "assistant", {
      content_type: "multimodal_text",
      parts: [
        { content_type: "audio_transcription", text: "Гречку варите около двадцати минут под крышкой.", direction: "out", decoding_id: null },
        { content_type: "audio_asset_pointer", asset_pointer: "sediment://file_0000000000voice2", size_bytes: 16, format: "wav", metadata: { start_timestamp: 2.6, end_timestamp: 5 } },
      ],
    }, { bidi_voice_mode_message: true, bidi_voice_fem_message: true, model_slug: "gpt-4o" }, T_VOICE + 3),
    // this recording is not in the export (as with real exports): imported as "not included"
    "v-u2": n("v-u2", "v-a1", [], "user", {
      content_type: "multimodal_text",
      parts: [
        { content_type: "real_time_user_audio_video_asset_pointer", expiry_datetime: null, frames_asset_pointers: [], video_container_asset_pointer: null,
          audio_asset_pointer: { content_type: "audio_asset_pointer", asset_pointer: "sediment://file_0000000000voice3", size_bytes: 16, format: "wav", metadata: {} }, audio_start_timestamp: 5.2 },
        { content_type: "audio_transcription", text: "Спасибо!", direction: "in", decoding_id: null },
        "",
      ],
    }, { bidi_voice_mode_message: true }, T_VOICE + 6),
  };
  return {
    title: "Голосом: гречка", create_time: T_VOICE + 0.5, update_time: T_VOICE + 6.5, mapping, moderation_results: [], current_node: "v-u2",
    conversation_id: "6767a0a0-voic-4000-8000-000000000001", id: "6767a0a0-voic-4000-8000-000000000001",
    conversation_template_id: null, gizmo_id: null, gizmo_type: null, default_model_slug: "gpt-4o",
    is_archived: false, is_do_not_remember: false, is_read_only: null, is_starred: null, is_study_mode: false, voice: "juniper",
  };
}

/** Rewrites a generated conversation into the Dec 2026 shape (adds recap nodes, code blocks, attachment keys). */
function realLayoutConversation(c: GenConversation, nameless: Set<string>): Record<string, unknown> {
  const j = chatGptConversationJson(c) as Record<string, any>;
  const mapping = j.mapping as Record<string, Node>;
  let k = 0;
  for (const id of Object.keys(mapping)) {
    const node = mapping[id];
    const msg = node.message;
    if (!msg) continue;
    const meta = msg.metadata as Record<string, any>;
    if (Array.isArray(meta.attachments)) {
      meta.attachments = meta.attachments.map((a: Record<string, unknown>) => {
        const full: Record<string, unknown> = { ...a, kind: "image", source: "local", access_kind: null, library_file_id: null, file_token_size: null, is_big_paste: false };
        // the real export often has no name here: it is in conversation_asset_file_names.json
        if (nameless.has(String(a.id))) delete full.name;
        return full;
      });
    }
    if (msg.content.content_type === "thoughts") {
      msg.content.thoughts = msg.content.thoughts.map((t: Record<string, unknown>) => ({ ...t, chunks: [String(t.content).slice(0, 20)] }));
      msg.content.source_analysis_msg_id = `analysis-${id}`;
      // reasoning_recap: a separate node right after the thoughts
      const recapId = `${id}-recap`;
      mapping[recapId] = {
        id: recapId, parent: id, children: node.children,
        message: { ...msg, id: recapId, content: { content_type: "reasoning_recap", content: "Думал 3 секунды" }, metadata: { ...meta } },
      };
      for (const ch of node.children) mapping[ch].parent = recapId;
      node.children = [recapId];
      if (j.current_node === id) j.current_node = recapId;
    }
    if (msg.author.role === "assistant" && msg.content.content_type === "text" && k++ % 3 === 0) {
      meta.code_blocks = { "0": { content: "print('привет')", language: "python", id: `cb-${id}`, index: 0, edited: false, previewable: false, preview_language: null, updated_at: null } };
    }
    if (msg.content.content_type === "multimodal_text" && k % 2 === 0) msg.content.parts.push("");
  }
  Object.assign(j, { is_do_not_remember: false, is_read_only: null, is_starred: null, is_study_mode: false, conversation_template_id: null });
  return j;
}

export interface ChatGptRealLayout {
  zip: Uint8Array;
  /** Attachment file ids that are in the zip / referenced but absent. */
  included: string[];
  absent: string[];
}

export function chatGptRealLayoutZip(convs: GenConversation[]): ChatGptRealLayout {
  const included: string[] = [], absent: string[] = [];
  const names: Record<string, string> = {};
  const files: Zippable = {};
  const nameless = new Set<string>();
  let i = 0;
  for (const c of convs) for (const m of c.messages) for (const a of m.attachments) {
    if (i++ % 2 === 0) nameless.add(a.fileId);
    if (a.included) {
      included.push(a.fileId);
      names[a.fileId] = a.name;
      files[`${a.fileId}.dat`] = [a.bytes, { level: 0 }];
    } else absent.push(a.fileId);
  }
  // voice recordings: two in the zip, the third absent
  for (const id of ["file_0000000000voice1", "file_0000000000voice2"]) { files[`${id}.dat`] = [strToU8(`RIFF-fake-${id}`), { level: 0 }]; included.push(id); }
  absent.push("file_0000000000voice3");
  const list = [...convs.map((c) => realLayoutConversation(c, nameless)), chatGptVoiceConversation()];
  const json = (v: unknown) => strToU8(JSON.stringify(v));
  Object.assign(files, {
    "conversations.json": json(list),
    "conversation_asset_file_names.json": json(names),
    "conversation_summaries.json": json([]),
    "sectioned_conversations.json": json({ sections: [] }),
    "library_files.json": json([]),
    "ads.json": json({ ads: [] }),
    "index.html": strToU8("<!doctype html><html><body><p>Fictional export generated for tests.</p></body></html>"),
    "sites/export_manifest.json": json({ sites: [] }),
    "export_manifest.json": json({ generator: "pisec-fixtures (fictional)", conversation_files: ["conversations.json"] }),
    "user.json": json({ id: "user-FAKE000000000000000000", email: "demo.user@example.com", chatgpt_plus_user: false, birth_year: null, phone_number: null }),
    "user_settings.json": json({ user_id: "user-FAKE000000000000000000", settings: {} }),
    "notes.txt": strToU8("Fictional export notes."),
  });
  return { zip: zipSync(files, { level: 6, mtime: ZIP_MTIME }), included, absent };
}

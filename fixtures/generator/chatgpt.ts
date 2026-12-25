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

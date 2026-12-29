/**
 * RX-7: the synthetic ChatGPT export mirrors the layout of a real export (Dec 2026), and the importer
 * handles each of its features. All data is fictional.
 */
import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { buildFixtureSet, chatGptRealLayoutZip, generateConversations } from "../fixtures/generator/index.ts";
import { importZip } from "../packages/core/src/import.ts";
import { validateConversation, type OcaPart } from "../packages/core/src/oca.ts";
import { search } from "../packages/core/src/search.ts";
import { count, withArchive } from "./helpers.ts";

const gen = generateConversations({ seed: 42, count: 24, vendor: "chatgpt", generation: 1 });
const R = chatGptRealLayoutZip(gen);
const files = unzipSync(R.zip);
const convs = JSON.parse(strFromU8(files["conversations.json"])) as Record<string, any>[];
const allMessages = convs.flatMap((c) => Object.values(c.mapping as Record<string, any>).map((n) => n.message).filter(Boolean));

describe("RX-7: fixture mirrors the real layout", () => {
  test("top-level files, a single conversations.json, .dat attachments", () => {
    const names = Object.keys(files);
    for (const f of ["ads.json", "conversation_asset_file_names.json", "conversation_summaries.json", "conversations.json", "index.html", "library_files.json", "sectioned_conversations.json", "sites/export_manifest.json", "user.json", "user_settings.json", "export_manifest.json"]) expect(names).toContain(f);
    expect(names.filter((n) => n.endsWith(".txt")).length).toBe(1);
    expect(names.some((n) => /^conversations-\d+\.json$/.test(n))).toBe(false);
    const atts = names.filter((n) => /^file[-_]/.test(n));
    expect(atts.length).toBe(R.included.length);
    for (const n of atts) expect(n).toMatch(/^file[-_][A-Za-z0-9]+\.dat$/);
    const map = JSON.parse(strFromU8(files["conversation_asset_file_names.json"]));
    for (const id of R.absent) { expect(map[id]).toBeUndefined(); expect(names).not.toContain(`${id}.dat`); }
    expect(R.absent.length).toBeGreaterThan(0);
    expect(buildFixtureSet()["chatgpt-2026-12.zip"]).toBeDefined();
  });

  test("conversation keys, client-created-root, content types, voice parts, code_blocks", () => {
    for (const c of convs) {
      for (const k of ["conversation_id", "id", "conversation_template_id", "create_time", "current_node", "default_model_slug", "is_archived", "is_do_not_remember", "is_read_only", "is_starred", "is_study_mode", "mapping"]) expect(k in c).toBe(true);
      expect(c.mapping["client-created-root"]).toMatchObject({ message: null, parent: null });
      expect(typeof c.create_time).toBe("number");
    }
    const types = new Set(allMessages.map((m) => m.content.content_type));
    for (const t of ["text", "multimodal_text", "thoughts", "reasoning_recap"]) expect(types.has(t)).toBe(true);
    const parts = allMessages.flatMap((m) => m.content.parts ?? []);
    expect(parts).toContain("");
    const kinds = new Set(parts.filter((p: unknown) => p && typeof p === "object").map((p: any) => p.content_type));
    for (const k of ["image_asset_pointer", "audio_transcription", "audio_asset_pointer", "real_time_user_audio_video_asset_pointer"]) expect(kinds.has(k)).toBe(true);
    const thoughts = allMessages.find((m) => m.content.content_type === "thoughts");
    expect(Object.keys(thoughts.content.thoughts[0]).sort()).toEqual(["chunks", "content", "finished", "summary"]);
    expect("source_analysis_msg_id" in thoughts.content).toBe(true);
    const cb = allMessages.find((m) => m.metadata?.code_blocks)!.metadata.code_blocks["0"];
    expect(Object.keys(cb).sort()).toEqual(["content", "edited", "id", "index", "language", "preview_language", "previewable", "updated_at"]);
    const att = allMessages.flatMap((m) => m.metadata?.attachments ?? [])[0];
    for (const k of ["id", "mime_type", "size", "width", "height", "kind", "source", "access_kind", "library_file_id", "file_token_size", "is_big_paste"]) expect(k in att).toBe(true);
    expect(allMessages.some((m) => m.metadata?.bidi_voice_mode_message)).toBe(true);
    expect(allMessages.some((m) => m.metadata?.bidi_voice_fem_message)).toBe(true);
  });
});

describe("RX-7: the importer handles every feature", () => {
  test("all conversations and messages, no warnings, nothing unknown", () => {
    withArchive((a) => {
      const s = importZip(a, R.zip, { filename: "chatgpt-2026-12.zip" });
      expect(s.error).toBeUndefined();
      expect(s.warnings).toEqual([]);
      expect(s.conversations).toBe(convs.length);
      const hiddenEmpty = allMessages.filter((m) => m.metadata?.is_visually_hidden_from_conversation).length;
      expect(count(a, "messages")).toBe(allMessages.length - hiddenEmpty);
      const parts: OcaPart[] = [];
      for (const c of a.listConversations({ limit: 1000 })) {
        const conv = a.getConversation(c.id)!;
        expect(validateConversation(conv)).toEqual([]);
        parts.push(...conv.messages.flatMap((m) => m.content));
      }
      expect(parts.filter((p) => p.type === "unknown")).toEqual([]);
      const thoughtsN = allMessages.filter((m) => m.content.content_type === "thoughts").reduce((n, m) => n + m.content.thoughts.length, 0);
      const recapN = allMessages.filter((m) => m.content.content_type === "reasoning_recap").length;
      expect(parts.filter((p) => p.type === "thinking").length).toBe(thoughtsN + recapN);
      // attachments: names restored, never "dat"; absent files are "not included", voice is audio
      const atts = parts.filter((p) => p.type === "attachment") as Extract<OcaPart, { type: "attachment" }>[];
      for (const p of atts) expect(p.name).not.toBe("dat");
      const missing = atts.filter((p) => p.ref!.startsWith("missing:"));
      expect(new Set(missing.map((p) => p.ref!.slice(8)))).toEqual(new Set(R.absent));
      expect(atts.filter((p) => p.mime === "audio/wav").length).toBe(3);
      expect(atts.filter((p) => !p.ref!.startsWith("missing:")).every((p) => p.name === "фото.png" || p.name === "photo.png" || p.mime === "audio/wav")).toBe(true);
      // the export's conversation is searchable, also through voice transcripts
      expect(search(a.db, { query: "гречку" }).hits[0].title).toBe("Голосом: гречка");
      expect(importZip(a, R.zip).newMessages).toBe(0);
    });
  });
});

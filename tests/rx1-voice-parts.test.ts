/**
 * RX-1 (real ChatGPT export, Dec 2026): voice-mode parts `real_time_user_audio_video_asset_pointer`
 * became `unknown`. They are attachments (audio / video / frames), like `audio_asset_pointer`.
 * All data here is fictional.
 */
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { importZip } from "../packages/core/src/import.ts";
import type { OcaPart } from "../packages/core/src/oca.ts";
import { withArchive } from "./helpers.ts";

const T = 1767225600;

function msg(id: string, parent: string, role: string, content: unknown) {
  return { id, parent, children: [], message: { id, author: { role, name: null, metadata: {} }, create_time: T, content, metadata: {}, recipient: "all" } };
}

function voiceExport(withFiles: boolean): Uint8Array {
  const conv = {
    id: "voice-0001", conversation_id: "voice-0001", title: "Голосовой разговор", create_time: T, update_time: T, current_node: "a1",
    mapping: {
      "client-created-root": { id: "client-created-root", message: null, parent: null, children: ["u1"] },
      u1: msg("u1", "client-created-root", "user", {
        content_type: "multimodal_text",
        parts: [
          {
            content_type: "real_time_user_audio_video_asset_pointer",
            expiry_datetime: null,
            frames_asset_pointers: [],
            video_container_asset_pointer: null,
            audio_asset_pointer: { content_type: "audio_asset_pointer", asset_pointer: "sediment://file_00000000aa11", size_bytes: 12, format: "wav", metadata: { start_timestamp: 0, end_timestamp: 1 } },
            audio_start_timestamp: 0.5,
          },
          { content_type: "audio_transcription", text: "Как сварить гречку?", direction: "in", decoding_id: null },
        ],
      }),
      a1: msg("a1", "u1", "assistant", {
        content_type: "multimodal_text",
        parts: [
          { content_type: "audio_transcription", text: "Промойте крупу и варите двадцать минут.", direction: "out", decoding_id: null },
          { content_type: "audio_asset_pointer", asset_pointer: "sediment://file_00000000bb22", size_bytes: 12, format: "wav", metadata: { start_timestamp: 1, end_timestamp: 2 } },
        ],
      }),
    },
  };
  conv.mapping["client-created-root"].children = ["u1"];
  (conv.mapping.u1 as { children: string[] }).children = ["a1"];
  const files: Record<string, Uint8Array> = { "conversations.json": strToU8(JSON.stringify([conv])), "export_manifest.json": strToU8("{}") };
  if (withFiles) {
    files["file_00000000aa11.dat"] = strToU8("RIFF-fake-a");
    files["file_00000000bb22.dat"] = strToU8("RIFF-fake-b");
  }
  return zipSync(files);
}

describe("RX-1: voice parts", () => {
  for (const withFiles of [true, false]) {
    test(`real-time audio/video parts become audio attachments (files ${withFiles ? "present" : "absent"})`, () => {
      withArchive((a) => {
        const s = importZip(a, voiceExport(withFiles));
        expect(s.error).toBeUndefined();
        const c = a.getConversation("oca:chatgpt:voice-0001")!;
        const parts: OcaPart[] = c.messages.flatMap((m) => m.content);
        expect(parts.filter((p) => p.type === "unknown")).toEqual([]);
        const atts = parts.filter((p) => p.type === "attachment") as Extract<OcaPart, { type: "attachment" }>[];
        expect(atts.length).toBe(2);
        for (const p of atts) {
          expect(p.mime).toBe("audio/wav");
          expect(p.ref!.startsWith(withFiles ? "sha256:" : "missing:")).toBe(true);
          expect(c.attachments![p.ref!].available).toBe(withFiles);
          expect(c.attachments![p.ref!].mime).toBe("audio/wav");
        }
        // transcripts stay searchable
        expect(parts.some((p) => p.type === "audio" && p.transcript === "Как сварить гречку?")).toBe(true);
      });
    });
  }

  test("a voice part without any pointer is an empty audio part, not unknown", () => {
    const conv = {
      id: "voice-0002", title: "x", create_time: T, current_node: "u1",
      mapping: {
        "client-created-root": { id: "client-created-root", message: null, parent: null, children: ["u1"] },
        u1: msg("u1", "client-created-root", "user", { content_type: "multimodal_text", parts: [{ content_type: "real_time_user_audio_video_asset_pointer", frames_asset_pointers: [], audio_asset_pointer: null, video_container_asset_pointer: null }, "текст"] }),
      },
    };
    withArchive((a) => {
      importZip(a, zipSync({ "conversations.json": strToU8(JSON.stringify([conv])), "export_manifest.json": strToU8("{}") }));
      const parts = a.getConversation("oca:chatgpt:voice-0002")!.messages[0].content;
      expect(parts.map((p) => p.type)).toEqual(["audio", "text"]);
    });
  });
});

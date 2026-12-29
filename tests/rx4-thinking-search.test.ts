/**
 * RX-4: ChatGPT `thoughts` / `reasoning_recap` and Claude `thinking` are stored as `thinking` parts.
 * Decision: they stay searchable (people do look for "what did the model reason about"), but
 *  - a message whose match is only in its thinking ranks lower than a match in visible text;
 *  - the snippet comes from the visible text when it matches there, and from the thinking only when
 *    that is the only match (then the hit has `in_thinking: true`).
 * All data here is fictional.
 */
import { describe, expect, test } from "bun:test";
import { OCA_VERSION, type OcaConversation, type OcaMessage } from "../packages/core/src/oca.ts";
import { search } from "../packages/core/src/search.ts";
import { withArchive } from "./helpers.ts";

function conv(id: string, title: string, messages: OcaMessage[]): OcaConversation {
  return {
    oca: OCA_VERSION, id: `oca:chatgpt:${id}`, source: "chatgpt", source_id: id, title, created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-01T10:00:00.000Z",
    capture: { method: "official_export", importer: "test", captured_at: "2026-12-01T10:00:00.000Z" }, active_leaf: messages.at(-1)!.id, messages,
  };
}
const m = (id: string, parent: string | null, role: OcaMessage["role"], content: OcaMessage["content"]): OcaMessage => ({ id, parent, role, created_at: "2026-12-01T10:00:00.000Z", content });

describe("RX-4: thinking in search", () => {
  test("a match only in thinking ranks below a match in visible text, and is marked", () => {
    withArchive((a) => {
      a.upsertConversation(conv("think-only", "Разговор один", [
        m("u1", null, "user", [{ type: "text", text: "Расскажи про небо" }]),
        m("t1", "u1", "assistant", [{ type: "thinking", text: "Пользователь, возможно, спрашивает про квазар и далёкие галактики" }]),
        m("a1", "t1", "assistant", [{ type: "text", text: "Небо голубое из-за рассеяния света." }]),
      ]), 1);
      a.upsertConversation(conv("visible", "Разговор два", [
        m("u1", null, "user", [{ type: "text", text: "Что такое квазар?" }]),
        m("a1", "u1", "assistant", [{ type: "text", text: "Это очень яркое ядро галактики." }]),
      ]), 1);
      const r = search(a.db, { query: "квазар" });
      expect(r.hits.map((h) => h.conversation_id)).toEqual(["oca:chatgpt:visible", "oca:chatgpt:think-only"]);
      expect(r.hits[0].in_thinking).toBe(false);
      expect(r.hits[1].in_thinking).toBe(true);
      expect(r.hits[1].snippet.text).toContain("квазар");
    });
  });

  test("the snippet comes from the visible text when both match", () => {
    withArchive((a) => {
      a.upsertConversation(conv("mixed", "Смешанный", [
        m("u1", null, "user", [{ type: "text", text: "Вопрос" }]),
        m("a1", "u1", "assistant", [
          { type: "thinking", text: "Надо упомянуть пульсар в самом начале размышлений " + "и ещё много слов ".repeat(30) },
          { type: "text", text: "Ответ: пульсар — это вращающаяся нейтронная звезда." },
        ]),
      ]), 1);
      const h = search(a.db, { query: "пульсар" }).hits[0];
      expect(h.in_thinking).toBe(false);
      expect(h.snippet.text).toContain("вращающаяся нейтронная звезда");
      expect(h.snippet.text).not.toContain("Надо упомянуть");
    });
  });
});

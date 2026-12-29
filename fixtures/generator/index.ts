/**
 * Public API of the fictional fixture generator. Deterministic for a given seed.
 */
import { strToU8, zipSync } from "fflate";
import { chatGptConversationJson, chatGptRealLayoutZip, chatGptZip } from "./chatgpt.ts";
import { claudeRichConversation, claudeZip, CLAUDE_ROOT } from "./claude.ts";
import { generateConversations } from "./scenario.ts";
import { ZIP_MTIME } from "./rng.ts";

export { generateConversations, VACATION_TIME, extraCount } from "./scenario.ts";
export { chatGptZip, chatGptConversationJson, chatGptRealLayoutZip, chatGptVoiceConversation } from "./chatgpt.ts";
export { buildClaudeSplitExport } from "./claude-split.ts";
export { claudeZip } from "./claude.ts";

export const DEFAULT_SEED = 42;

export interface FixtureSet {
  [name: string]: Uint8Array;
}

/** Small fixtures used by unit tests and the demo archive. */
export function buildFixtureSet(seed = DEFAULT_SEED, count = 24): FixtureSet {
  const g1 = generateConversations({ seed, count, vendor: "chatgpt", generation: 1 });
  const g2 = generateConversations({ seed, count, vendor: "chatgpt", generation: 2 });
  const c1 = generateConversations({ seed, count: Math.ceil(count / 2), vendor: "claude", generation: 1 });
  const c2 = generateConversations({ seed, count: Math.ceil(count / 2), vendor: "claude", generation: 2 });
  return {
    "chatgpt-parts.zip": chatGptZip(g1, { layout: "parts", perPart: 10 }),
    "chatgpt-parts-newer.zip": chatGptZip(g2, { layout: "parts", perPart: 10 }),
    "chatgpt-single.zip": chatGptZip(g1, { layout: "single" }),
    // RX-7: the layout of a real export (Dec 2026)
    "chatgpt-2026-12.zip": chatGptRealLayoutZip(g1).zip,
    "claude.zip": claudeZip(c1, { extra: [claudeRichConversation()] }),
    "claude-newer.zip": claudeZip(c2, { extra: [claudeRichConversation()] }),
    ...brokenFixtures(seed),
  };
}

/** Broken and edge cases. Importers must not crash on any of them. */
export function brokenFixtures(seed = DEFAULT_SEED): FixtureSet {
  const ok = chatGptZip(generateConversations({ seed, count: 6, vendor: "chatgpt" }), { layout: "parts", perPart: 2 });
  const good = generateConversations({ seed: seed + 1, count: 4, vendor: "chatgpt" }).map(chatGptConversationJson);
  const weird: Record<string, unknown>[] = [
    // no title, current_node points nowhere, orphan node, null message in the middle, unknown content type
    {
      id: "weird-0001", conversation_id: "weird-0001", title: null, create_time: null, update_time: null, current_node: "does-not-exist",
      mapping: {
        root: { id: "root", message: null, parent: null, children: ["a"] },
        a: { id: "a", parent: "root", children: ["gap"], message: { id: "a", author: { role: "user" }, create_time: 1767225600, content: { content_type: "text", parts: ["Привет, это вопрос без заголовка", { odd: true }] }, metadata: {} } },
        gap: { id: "gap", parent: "a", children: ["b"], message: null },
        b: { id: "b", parent: "gap", children: [], message: { id: "b", author: { role: "assistant" }, create_time: 1767225660, content: { content_type: "future_holo_widget", payload: { x: 1 } }, metadata: { model_slug: "gpt-x" } } },
        orphan: { id: "orphan", parent: "lost-parent", children: [], message: { id: "orphan", author: { role: "user" }, create_time: 1767225700, content: { content_type: "text", parts: ["Сиротское сообщение"] }, metadata: {} } },
      },
    },
    // empty mapping
    { id: "weird-0002", title: "Пустой разговор", create_time: 1767225600, update_time: 1767225600, mapping: {}, current_node: null },
    // cycle in parents
    {
      id: "weird-0003", title: "Cycle", create_time: 1767225600, current_node: "x",
      mapping: {
        x: { id: "x", parent: "y", children: ["y"], message: { id: "x", author: { role: "user" }, content: { content_type: "text", parts: ["cycle x"] } } },
        y: { id: "y", parent: "x", children: ["x"], message: { id: "y", author: { role: "assistant" }, content: { content_type: "text", parts: ["cycle y"] } } },
      },
    },
    // not even an object
    "garbage-entry" as unknown as Record<string, unknown>,
    // missing id entirely
    { title: "No id at all", mapping: {} },
  ];
  const valid = zipSync({ "conversations-000.json": strToU8(JSON.stringify(good)), "conversations-001.json": strToU8("{not json"), "conversations-002.json": strToU8(JSON.stringify(weird)) }, { mtime: ZIP_MTIME });
  const claudeWeird = zipSync({
    "conversations.json": strToU8(JSON.stringify([
      { uuid: "cw-1", name: "Без сообщений", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
      { uuid: "cw-2", name: "", created_at: "bad-date", chat_messages: [{ uuid: "m1", text: "", sender: "human", parent_message_uuid: CLAUDE_ROOT }, { uuid: "m2", sender: "assistant", text: "Ответ без content", parent_message_uuid: "nope" }] },
      { name: "no uuid" },
      claudeRichConversation(),
    ])),
    "users.json": strToU8("[]"),
  }, { mtime: ZIP_MTIME });
  return {
    "broken-not-a-zip.zip": strToU8("this is not a zip file"),
    "broken-empty.zip": zipSync({}, { mtime: ZIP_MTIME }),
    "broken-unknown.zip": zipSync({ "readme.txt": strToU8("hello") }, { mtime: ZIP_MTIME }),
    "broken-truncated.zip": ok.slice(0, Math.floor(ok.length / 2)),
    "chatgpt-broken-parts.zip": valid,
    "claude-weird.zip": claudeWeird,
  };
}

export interface BigOptions {
  seed?: number;
  conversations?: number;
  messagesPerConversation?: number;
}

/** Big benchmark fixture (default 5 000 conversations x 40 = 200 000 messages). Never committed. */
export function buildBigChatGpt(opts: BigOptions = {}): { zip: Uint8Array; jsonBytes: number; messages: number } {
  const convs = generateConversations({
    seed: opts.seed ?? DEFAULT_SEED,
    count: opts.conversations ?? 5000,
    vendor: "chatgpt",
    messagesPerConversation: opts.messagesPerConversation ?? 40,
  });
  const zip = chatGptZip(convs, { layout: "parts", perPart: 500, level: 1 });
  let jsonBytes = 0;
  for (let p = 0; p * 500 < convs.length; p++) jsonBytes += Buffer.byteLength(JSON.stringify(convs.slice(p * 500, (p + 1) * 500).map(chatGptConversationJson)));
  return { zip, jsonBytes, messages: convs.reduce((n, c) => n + c.messages.length, 0) };
}

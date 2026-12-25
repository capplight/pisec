// QA-2: source / from / to filters must apply to every match path: one word or several,
// in the title, in one message, or spread over the title and several messages.
import { afterAll, describe, expect, test } from "bun:test";
import { Archive } from "../packages/core/src/archive.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { search, type SearchOptions } from "../packages/core/src/search.ts";
import { tempDir } from "./helpers.ts";

function conv(source: string, id: string, title: string, texts: string[], at: string): OcaConversation {
  return {
    oca: OCA_VERSION, id: ocaId(source, id), source, source_id: id, title, created_at: at, updated_at: at,
    capture: { method: "official_export", importer: "test@0", captured_at: at }, active_leaf: `m${texts.length - 1}`,
    messages: texts.map((t, i) => ({ id: `m${i}`, parent: i ? `m${i - 1}` : null, role: i % 2 ? "assistant" : "user", created_at: at, content: [{ type: "text", text: t }] })),
  };
}

// One ChatGPT conversation from 2024-01-01; where the query words sit depends on the case.
const a = new Archive(tempDir());
a.db.query("INSERT INTO imports (id, source) VALUES (1, 'test')").run();
const AT = "2024-01-01T10:00:00.000Z";
a.upsertConversation(conv("chatgpt", "title", "Альфа бета заголовок", ["ничего общего", "совсем другое"], AT), 1);
a.upsertConversation(conv("chatgpt", "body", "Без слов", ["гамма дельта вместе", "ответ"], AT), 1);
a.upsertConversation(conv("chatgpt", "spread", "Эпсилон в заголовке", ["тут дзета", "а тут эта"], AT), 1);
afterAll(() => a.close());

const CASES: [string, string][] = [
  ["title, 1 word", "альфа"],
  ["title, 2 words", "альфа бета"],
  ["title, 3 words", "альфа бета заголовок"],
  ["body, 1 word", "гамма"],
  ["body, 2 words in one message", "гамма дельта"],
  ["title + message", "эпсилон дзета"],
  ["title + two messages", "эпсилон дзета эта"],
  ["two messages", "дзета эта"],
];

const EXCLUDING: [string, Partial<SearchOptions>][] = [
  ["--source claude", { source: "claude" }],
  ["--from 2025-01-01", { from: "2025-01-01" }],
  ["--to 2023-01-01", { to: "2023-01-01" }],
  ["--source claude --from 2023-01-01", { source: "claude", from: "2023-01-01" }],
  ["--source chatgpt --from 2025-01-01", { source: "chatgpt", from: "2025-01-01" }],
  ["--source chatgpt --to 2023-12-31", { source: "chatgpt", to: "2023-12-31" }],
  ["--from 2024-01-02 --to 2024-12-31", { from: "2024-01-02", to: "2024-12-31" }],
];

const INCLUDING: [string, Partial<SearchOptions>][] = [
  ["no filters", {}],
  ["--source chatgpt", { source: "chatgpt" }],
  ["--from 2024-01-01", { from: "2024-01-01" }],
  ["--to 2024-01-01 (inclusive)", { to: "2024-01-01" }],
  ["--source chatgpt --from 2023-01-01 --to 2024-01-01", { source: "chatgpt", from: "2023-01-01", to: "2024-01-01" }],
];

describe("QA-2: filters apply to title and conversation-level matches", () => {
  for (const [what, query] of CASES) {
    for (const [name, f] of EXCLUDING) {
      test(`${what}: "${query}" ${name} → nothing`, () => {
        expect(search(a.db, { query, ...f }).hits).toEqual([]);
      });
    }
    for (const [name, f] of INCLUDING) {
      test(`${what}: "${query}" ${name} → found`, () => {
        const r = search(a.db, { query, ...f });
        expect(r.hits.length).toBe(1);
        expect(r.hits[0].source).toBe("chatgpt");
      });
    }
  }
});

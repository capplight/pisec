/**
 * Renders fictional conversations as a ZIP shaped like the Claude data export
 * (conversations.json, users.json, projects.json). Uploaded files are NOT included,
 * as in the real export: only their names/metadata. All data is invented.
 */
import { strToU8, zipSync } from "fflate";
import { ZIP_MTIME } from "./rng.ts";
import type { GenConversation } from "./scenario.ts";

/** Root parent used by Claude for the first message of a conversation. */
export const CLAUDE_ROOT = "00000000-0000-4000-8000-000000000000";

const iso = (t: number) => new Date(t * 1000).toISOString();

export function claudeConversationJson(c: GenConversation, accountId: string): Record<string, unknown> {
  return {
    uuid: c.id,
    name: c.title,
    summary: "",
    created_at: iso(c.createTime),
    updated_at: iso(c.updateTime),
    account: { uuid: accountId },
    chat_messages: c.messages.map((m) => {
      const content: Record<string, unknown>[] = [];
      if (m.kind === "code") {
        content.push({ type: "text", text: "```" + (m.language ?? "") + "\n" + m.text + "\n```", start_timestamp: iso(m.time), stop_timestamp: iso(m.time + 2), citations: [] });
      } else {
        content.push({ type: "text", text: m.text, start_timestamp: iso(m.time), stop_timestamp: iso(m.time + 2), citations: [] });
      }
      const text = content.map((p) => p.text).join("\n");
      return {
        uuid: m.id,
        text,
        content,
        sender: m.role === "user" ? "human" : "assistant",
        created_at: iso(m.time),
        updated_at: iso(m.time),
        attachments: m.attachments.map((a) => ({ file_name: a.name, file_size: a.bytes.length, file_type: a.mime, extracted_content: "" })),
        files: m.attachments.map((a) => ({ file_name: a.name })),
        parent_message_uuid: m.parent ?? CLAUDE_ROOT,
      };
    }),
  };
}

export interface ClaudeZipOptions {
  level?: 0 | 1 | 6;
  /** Extra hand-written conversations (thinking/tool parts, broken cases). */
  extra?: Record<string, unknown>[];
}

export function claudeZip(convs: GenConversation[], opts: ClaudeZipOptions = {}): Uint8Array {
  const account = "acc-00000000-fake-4000-8000-000000000001";
  const list = convs.map((c) => claudeConversationJson(c, account)).concat(opts.extra ?? []);
  return zipSync(
    {
      "conversations.json": strToU8(JSON.stringify(list)),
      "users.json": strToU8(JSON.stringify([{ uuid: account, full_name: "Demo User", email_address: "demo.user@example.com", verified_phone_number: null }])),
      "projects.json": strToU8(JSON.stringify([{ uuid: "proj-00000000-fake-4000-8000-000000000001", name: "Demo project", description: "Fictional", is_private: true, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", docs: [] }])),
    },
    { level: opts.level ?? 6, mtime: ZIP_MTIME },
  );
}

/** A hand-written Claude conversation with thinking, tool use and an unknown part. */
export function claudeRichConversation(): Record<string, unknown> {
  const t0 = "2026-03-10T09:00:00.000Z";
  return {
    uuid: "c1a0de00-0000-4000-8000-00000000rich",
    name: "Курс валют и инструменты",
    summary: "",
    created_at: t0,
    updated_at: "2026-03-10T09:05:00.000Z",
    account: { uuid: "acc-00000000-fake-4000-8000-000000000001" },
    chat_messages: [
      { uuid: "r-1", text: "Какой курс тенге к рублю сегодня?", content: [{ type: "text", text: "Какой курс тенге к рублю сегодня?" }], sender: "human", created_at: t0, updated_at: t0, attachments: [], files: [], parent_message_uuid: CLAUDE_ROOT },
      {
        uuid: "r-2", text: "", sender: "assistant", created_at: "2026-03-10T09:01:00.000Z", updated_at: "2026-03-10T09:01:00.000Z", attachments: [], files: [], parent_message_uuid: "r-1",
        content: [
          { type: "thinking", thinking: "Нужно поискать актуальный курс валют." },
          { type: "tool_use", name: "web_search", input: { query: "курс тенге рубль" } },
          { type: "tool_result", name: "web_search", content: [{ type: "text", text: "1 рубль = 6,1 тенге (выдуманные данные)" }] },
          { type: "text", text: "По выдуманным данным, один рубль стоит около 6 тенге." },
          { type: "future_widget", payload: { a: 1 } },
        ],
      },
    ],
  };
}

/**
 * The Claude data export as it arrives since late 2026 (structure checked on a real export, Dec 2026;
 * every value here is invented):
 *
 *   manifest-<uuid>-<n>-<uuid>-<date>.json   a small JSON (NOT a zip) listing the files to download
 *   conversations-000.zip                   conversations.json in the classic Claude format
 *   projects-000.zip                        projects/<uuid>.json
 *   memories-000.zip                        memories/<account uuid>.json
 *   frames-000.zip                          artifacts/artifacts.json
 *   reflections-000.zip                     reflections/<uuid>/time_spent.json
 *   light_metadata-000.zip                  users.json, login_history.json, billing.json, payments.json
 *
 * The download links in the manifest expire and carry tokens; the fictional ones here point nowhere.
 */
import { strToU8, zipSync } from "fflate";
import { CLAUDE_ROOT } from "./claude.ts";
import { Rng, ZIP_MTIME } from "./rng.ts";
import { generateConversations, type GenConversation } from "./scenario.ts";

const iso = (t: number) => new Date(t * 1000).toISOString();
export const SPLIT_ACCOUNT = "acc00000-fake-4000-8000-000000000042";
export const SPLIT_RICH_ID = "c1a0de00-5p11-4000-8000-0000000rich2";

/** A generated conversation in the 2026 Claude shape (files[] with file_uuid, attachments[] empty). */
function splitConversationJson(c: GenConversation, rng: Rng): Record<string, unknown> {
  return {
    uuid: c.id,
    name: c.title,
    summary: "",
    created_at: iso(c.createTime),
    updated_at: iso(c.updateTime),
    account: { uuid: SPLIT_ACCOUNT },
    chat_messages: c.messages.map((m) => {
      const t = { start_timestamp: iso(m.time), stop_timestamp: iso(m.time + 2) };
      const content: Record<string, unknown>[] = [];
      const files = m.attachments.map((a) => ({ file_uuid: rng.uuid(), file_name: a.name, file_kind: a.mime.startsWith("image/") ? "image" : "document", created_at: iso(m.time) }));
      for (const f of files) if (f.file_kind === "image") content.push({ type: "image", file_uuid: f.file_uuid, ...t });
      // in Claude the reasoning is a block inside the assistant message (the real export: 663 of them)
      if (m.role === "assistant" && m.kind !== "thinking" && rng.chance(0.6)) content.push({ type: "thinking", thinking: `Обдумываю ответ: ${m.text.slice(0, 30)}`, summaries: [{ summary: "Обдумываю ответ" }], cut_off: false, ...t });
      if (m.kind === "thinking") content.push({ type: "thinking", thinking: m.text, summaries: [{ summary: m.text.slice(0, 40) }], cut_off: false, ...t });
      else if (m.kind === "code") content.push({ type: "text", text: "```" + (m.language ?? "") + "\n" + m.text + "\n```", citations: [], ...t });
      else content.push({ type: "text", text: m.text, citations: [], ...t });
      return {
        uuid: m.id,
        text: m.kind === "thinking" ? "" : String(content.at(-1)!.text ?? ""),
        content,
        sender: m.role === "user" ? "human" : "assistant",
        created_at: iso(m.time),
        updated_at: iso(m.time),
        attachments: [],
        files,
        parent_message_uuid: m.parent ?? CLAUDE_ROOT,
      };
    }),
  };
}

/** One conversation with every content type seen in the real export. */
export function claudeSplitRichConversation(): Record<string, unknown> {
  const t0 = "2026-12-05T08:00:00.000Z";
  const t1 = "2026-12-05T08:01:00.000Z";
  const msg = (uuid: string, parent: string, sender: string, created: string, content: unknown[], files: unknown[] = [], text = "") =>
    ({ uuid, text, content, sender, created_at: created, updated_at: created, attachments: [], files, parent_message_uuid: parent });
  return {
    uuid: SPLIT_RICH_ID,
    name: "Смета ремонта кухни",
    summary: "Пользователь прислал фото кухни и договор; обсуждали смету.",
    created_at: t0,
    updated_at: t1,
    account: { uuid: SPLIT_ACCOUNT },
    chat_messages: [
      msg("s-1", CLAUDE_ROOT, "human", t0, [
        { type: "image", file_uuid: "f11e0000-0000-4000-8000-00000000img1", start_timestamp: t0, stop_timestamp: t0 },
        { type: "document", file_uuid: "f11e0000-0000-4000-8000-00000000doc1", title: "договор-подряда.pdf", start_timestamp: t0, stop_timestamp: t0 },
        { type: "text", text: "Посчитай смету по фото кухни и договору.", citations: [], start_timestamp: t0, stop_timestamp: t0 },
        { type: "injected_prompt_block", text: "Служебная вставка: стиль ответа «кратко».", hidden: true },
      ], [
        { file_uuid: "f11e0000-0000-4000-8000-00000000img1", file_name: "кухня.jpg", file_kind: "image", created_at: t0 },
        { file_uuid: "f11e0000-0000-4000-8000-00000000doc1", file_name: "договор-подряда.pdf", file_kind: "document", created_at: t0 },
      ], "Посчитай смету по фото кухни и договору."),
      msg("s-2", "s-1", "assistant", t1, [
        { type: "thinking", thinking: "Сначала оценю площадь фартука по фотографии.", summaries: [{ summary: "Оцениваю площадь" }], cut_off: false, start_timestamp: t1, stop_timestamp: t1 },
        { type: "thinking", thinking: "", summaries: [{ summary: "Сверяю цены плитки из договора" }], cut_off: false, start_timestamp: t1, stop_timestamp: t1 },
        { type: "thinking", summaries: [], cut_off: true, start_timestamp: t1, stop_timestamp: t1 },
        { type: "tool_use", name: "web_search", input: { query: "цена плитки за м2" }, display_content: { type: "text", text: "Ищу цены" }, start_timestamp: t1, stop_timestamp: t1 },
        { type: "tool_result", name: "web_search", is_error: false, content: [
          { type: "knowledge", title: "Выдуманный магазин плитки", url: "https://example.com/plitka", text: "Плитка: 2 000 ₸ за м² (выдумано)", is_missing: false },
          { type: "knowledge", title: "Пропавший источник", url: "https://example.com/gone", text: "", is_missing: true },
        ], start_timestamp: t1, stop_timestamp: t1 },
        { type: "text", text: "Смета: фартук около 3 м², плитка примерно 6 000 ₸.", citations: [{ url: "https://example.com/plitka", title: "Выдуманный магазин плитки" }], start_timestamp: t1, stop_timestamp: t1 },
      ], [], "Смета: фартук около 3 м², плитка примерно 6 000 ₸."),
    ],
  };
}

export interface ClaudeSplitOptions {
  seed?: number;
  count?: number;
  /** Number of conversations-NNN.zip parts (the real export had one). */
  conversationParts?: number;
}

export interface ClaudeSplitExport {
  manifestName: string;
  /** All files: the manifest and every zip, by file name. */
  files: Record<string, Uint8Array>;
  /** Conversations in all parts (generated + the rich one). */
  conversations: number;
}

const z = (files: Record<string, unknown>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(typeof v === "string" ? v : JSON.stringify(v))])), { mtime: ZIP_MTIME });

export function buildClaudeSplitExport(opts: ClaudeSplitOptions = {}): ClaudeSplitExport {
  const seed = opts.seed ?? 42;
  const rng = new Rng(seed + 7000);
  const gen = generateConversations({ seed: seed + 7, count: opts.count ?? 8, vendor: "claude", generation: 1 });
  const all = [...gen.map((c) => splitConversationJson(c, rng)), claudeSplitRichConversation()];
  const parts = Math.max(1, opts.conversationParts ?? 1);
  const per = Math.ceil(all.length / parts);
  const files: Record<string, Uint8Array> = {};
  const listed: { filename: string; category: string; part: number }[] = [];
  for (let p = 0; p < parts; p++) {
    const name = `conversations-${String(p).padStart(3, "0")}.zip`;
    files[name] = z({ "conversations.json": all.slice(p * per, (p + 1) * per) });
    listed.push({ filename: name, category: "conversations", part: p });
  }
  const projectId = "pr0j0000-fake-4000-8000-000000000001";
  files["projects-000.zip"] = z({
    [`projects/${projectId}.json`]: {
      uuid: projectId, name: "Ремонт кухни", description: "Выдуманный проект", prompt_template: "Отвечай кратко.", is_private: true, is_starter_project: false,
      created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z", creator: { uuid: SPLIT_ACCOUNT, full_name: "Demo User" },
      docs: [{ uuid: "d0c00000-fake-4000-8000-000000000001", filename: "размеры.md", content: "Кухня 3 × 4 м (выдумано)", created_at: "2026-11-02T00:00:00.000Z" }],
    },
  });
  files["memories-000.zip"] = z({
    [`memories/${SPLIT_ACCOUNT}.json`]: { account_uuid: SPLIT_ACCOUNT, conversations_memory: "Пользователь делает ремонт кухни (выдумано).", memory_files: [{ path: "/memories/notes.md", content: "Любит краткие ответы.", updated_at: "2026-12-01T00:00:00.000Z" }] },
  });
  files["frames-000.zip"] = z({
    "artifacts/artifacts.json": { artifacts: [{ id: "art-0001", title: "Смета", description: "Выдуманная таблица", kind: "document", type: "text/markdown", link: "https://claude.ai/fake-artifact/art-0001", visibility: "private", view_count: 0 }] },
  });
  files["reflections-000.zip"] = z({
    "reflections/aaaa0000-fake-4000-8000-000000000001/time_spent.json": { minutes: 42, days_active: 3 },
  });
  files["light_metadata-000.zip"] = z({
    "users.json": [{ uuid: SPLIT_ACCOUNT, full_name: "Demo User", email_address: "demo.user@example.com", verified_phone_number: null }],
    "login_history.json": [{ ip_address: "192.0.2.10", location: "Example City", user_agent: "FakeBrowser/1.0", created_at: "2026-12-01T00:00:00.000Z" }],
    "billing.json": { plan: "fake", currency: "XXX" },
    "payments.json": [{ amount: 0, currency: "XXX", card_last4: "0000", created_at: "2026-12-01T00:00:00.000Z" }],
  });
  for (const c of ["projects", "memories", "frames", "reflections", "light_metadata"]) listed.push({ filename: `${c}-000.zip`, category: c, part: 0 });
  const order = ["light_metadata", "projects", "memories", "reflections", "frames", "conversations"];
  listed.sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.part - b.part);
  const manifest = {
    version: "1.0",
    created_at: "2026-12-20T10:00:00.000Z",
    total_files: listed.length,
    instructions: "Download each file before the links expire. (Fictional manifest for tests.)",
    data_files: listed.map((f, i) => ({
      ...f,
      batch_index: i,
      export_url: `https://claude.ai/api/fake-export/${f.filename}?token=FAKE-TOKEN-${String(i).padStart(4, "0")}-DO-NOT-PRINT`,
    })),
  };
  const manifestName = "manifest-0f0f0f0f-fake-4000-8000-000000000001-0-1a1a1a1a-fake-4000-8000-000000000002-2026-12-20.json";
  files[manifestName] = strToU8(JSON.stringify(manifest, null, 2));
  return { manifestName, files, conversations: all.length };
}

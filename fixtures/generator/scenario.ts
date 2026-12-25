/**
 * Vendor-neutral fictional conversations. Renderers (chatgpt.ts, claude.ts)
 * turn them into zip files shaped like the vendors' official exports.
 */
import { CLAUDE_MODELS, FILLER_EN, FILLER_RU, MODELS, TOPICS, type Topic } from "./corpus.ts";
import { zlibSync } from "fflate";
import { Rng } from "./rng.ts";

export type GenKind = "text" | "code" | "thinking" | "image_gen" | "tool";

export interface GenAttachment {
  fileId: string;
  name: string;
  mime: string;
  bytes: Uint8Array;
  /** ChatGPT pointer style; ignored for Claude. */
  style: "file-service" | "sediment";
  /** false => the export "forgot" the file (zip has no entry). */
  included: boolean;
}

export interface GenMessage {
  id: string;
  parent: string | null;
  role: "user" | "assistant" | "tool";
  text: string;
  time: number; // unix seconds
  model?: string;
  kind: GenKind;
  language?: string;
  toolName?: string;
  attachments: GenAttachment[];
}

export interface GenConversation {
  index: number;
  id: string;
  title: string;
  topic: string;
  lang: "ru" | "en";
  createTime: number;
  updateTime: number;
  messages: GenMessage[];
  currentNode: string;
}

export interface GenOptions {
  seed: number;
  count: number;
  vendor: "chatgpt" | "claude";
  /** 1 = first export, 2 = later export of the same account (more messages, new chats). */
  generation?: 1 | 2;
  /** Fixed messages per conversation, linear, for benchmarks. */
  messagesPerConversation?: number;
}

/** 2025-01-01T00:00:00Z */
const BASE_TIME = 1735689600;
/** 2026-05-01T10:00:00Z — the "Kislovodsk vacation" fact used by MCP tests. */
export const VACATION_TIME = 1777629600;

export function extraCount(count: number): number {
  return Math.max(2, Math.floor(count / 10));
}

export function generateConversations(opts: GenOptions): GenConversation[] {
  const gen = opts.generation ?? 1;
  const total = gen === 2 ? opts.count + extraCount(opts.count) : opts.count;
  const out: GenConversation[] = [];
  for (let i = 0; i < total; i++) out.push(makeConversation(opts, i, gen));
  return out;
}

function pickTopic(rng: Rng, i: number): Topic {
  // the first conversations cover every topic once (vacation fact first), then random
  if (i < TOPICS.length) return TOPICS[i];
  return TOPICS[rng.int(0, TOPICS.length - 1)];
}

/** A real (decodable) small PNG: a solid square of a random colour, padded to `size` bytes with a tEXt chunk. */
function fakeImage(rng: Rng, size: number): Uint8Array {
  const w = 24, h = 24;
  const [r, g, b] = [rng.int(40, 220), rng.int(40, 220), rng.int(40, 220)];
  const raw = new Uint8Array(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    for (let x = 0; x < w; x++) raw.set([r, g, b], y * (1 + w * 3) + 1 + x * 3);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr.set([8, 2, 0, 0, 0], 8);
  const pad = Math.max(0, size - 120);
  const text = new TextEncoder().encode("Comment\0" + "fictional fixture ".repeat(Math.ceil(pad / 18)).slice(0, pad));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("tEXt", text), chunk("IDAT", zlibSync(raw)), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC_TABLE[(c ^ out[i]) & 0xff] ^ (c >>> 8);
  dv.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

function makeConversation(opts: GenOptions, i: number, gen: 1 | 2): GenConversation {
  const rng = new Rng(opts.seed).fork(i * 2 + (opts.vendor === "claude" ? 1 : 0));
  const topic = pickTopic(rng, i);
  const id = rng.uuid();
  const models = opts.vendor === "claude" ? CLAUDE_MODELS : MODELS;
  const model = rng.pick(models);
  let t = i === 0 ? VACATION_TIME : BASE_TIME + i * 3 * 3600 * 24 * (opts.messagesPerConversation ? 0.1 : 1) + rng.int(0, 80000);
  t = Math.floor(t);
  const createTime = t;
  let title = rng.pick(topic.titles);
  if (gen === 2 && i % 7 === 3) title += topic.lang === "ru" ? " (обновлено)" : " (updated)";

  const msgs: GenMessage[] = [];
  const newId = () => rng.uuid();
  const push = (m: Omit<GenMessage, "id" | "time" | "attachments"> & { attachments?: GenAttachment[] }) => {
    t += rng.int(5, 300);
    const msg: GenMessage = { id: newId(), time: t, attachments: [], ...m };
    msgs.push(msg);
    return msg;
  };

  let parent: string | null = null;
  if (opts.messagesPerConversation) {
    const filler = topic.lang === "ru" ? FILLER_RU : FILLER_EN;
    for (let k = 0; k < opts.messagesPerConversation; k++) {
      const turn = topic.turns[Math.floor(k / 2) % topic.turns.length];
      const role = k % 2 === 0 ? "user" : "assistant";
      const parts = [role === "user" ? turn[0] : turn[1]];
      const n = rng.int(1, 4);
      for (let j = 0; j < n; j++) parts.push(rng.pick(filler));
      parts.push(`#${i}-${k}`);
      const m = push({ parent, role, text: parts.join(" "), kind: "text", model: role === "assistant" ? model : undefined });
      parent = m.id;
    }
  } else {
    let lastUser: GenMessage | null = null;
    topic.turns.forEach(([u, a], k) => {
      const atts: GenAttachment[] = [];
      // conversation 1 always has a missing attachment, conversation 2 an included one
      if (k === 0 && (rng.chance(0.35) || i === 1 || i === 2)) {
        const fid = rng.hex(24);
        const style = rng.chance(0.5) ? "file-service" : "sediment";
        atts.push({
          fileId: style === "file-service" ? `file-${fid}` : `file_${fid}`,
          name: topic.lang === "ru" ? "фото.png" : "photo.png",
          mime: "image/png",
          bytes: fakeImage(rng, rng.int(64, 512)),
          style,
          included: (() => { const miss = rng.chance(0.2); return i === 1 ? false : i === 2 ? true : !miss; })(),
        });
      }
      const user = push({ parent, role: "user", text: u, kind: "text", attachments: atts });
      lastUser = user;
      if (opts.vendor === "chatgpt" && k === 0 && rng.chance(0.25)) {
        push({ parent: user.id, role: "assistant", text: topic.lang === "ru" ? "Думаю над вопросом пользователя." : "Thinking about the question.", kind: "thinking", model });
        parent = msgs[msgs.length - 1].id;
      } else parent = user.id;
      // regenerated (older) answer: a dead sibling branch
      if (k === 0 && rng.chance(0.35)) {
        push({ parent, role: "assistant", text: (topic.lang === "ru" ? "Первый вариант ответа: " : "First draft answer: ") + a, kind: "text", model });
      }
      const asst = push({ parent, role: "assistant", text: a, kind: "text", model });
      parent = asst.id;
      if (k === 0 && topic.code) {
        const c = push({ parent, role: "assistant", text: topic.code.text, kind: "code", language: topic.code.language, model });
        parent = c.id;
      }
      if (opts.vendor === "chatgpt" && k === 1 && topic.key === "repair" && rng.chance(0.5)) {
        const img = push({
          parent, role: "tool", toolName: "dalle.text2im", kind: "image_gen",
          text: "Ванная комната с серой плиткой", model,
          attachments: [{ fileId: `file-${rng.hex(24)}`, name: "generated.webp", mime: "image/webp", bytes: fakeImage(rng, 200), style: "file-service", included: true }],
        });
        parent = img.id;
      }
    });
    // edited last user message: the old version becomes a dead branch
    if (lastUser && rng.chance(0.25)) {
      const lu = lastUser as GenMessage;
      const old = push({ parent: lu.parent, role: "user", text: lu.text + (topic.lang === "ru" ? " (старая версия)" : " (old version)"), kind: "text" });
      const oldAnswer = push({ parent: old.id, role: "assistant", text: topic.lang === "ru" ? "Ответ на старую версию вопроса." : "Answer to the old version.", kind: "text", model });
      // the old version was written before the edit
      old.time = lu.time - 2;
      oldAnswer.time = lu.time - 1;
    }
  }

  // generation 1 of every 4th conversation misses its last two active messages
  if (gen === 1 && i % 4 === 0 && !opts.messagesPerConversation) {
    const tail = activePath(msgs, parent).slice(-2).map((m) => m.id);
    if (tail.length === 2 && msgs.length > 4) {
      const newLeaf = msgs.find((m) => m.id === tail[0])!.parent;
      const drop = new Set(tail);
      let changed = true;
      while (changed) {
        changed = false;
        for (const m of msgs) if (!drop.has(m.id) && m.parent && drop.has(m.parent)) { drop.add(m.id); changed = true; }
      }
      const kept = msgs.filter((m) => !drop.has(m.id));
      msgs.length = 0;
      msgs.push(...kept);
      parent = newLeaf;
    }
  }
  // renaming a chat bumps its update time at the vendor
  const updateTime = Math.max(...msgs.map((m) => m.time)) + (gen === 2 && i % 7 === 3 ? 3600 : 0);
  return { index: i, id, title, topic: topic.key, lang: topic.lang, createTime, updateTime, messages: msgs, currentNode: parent ?? msgs[msgs.length - 1].id };
}

function activePath(msgs: GenMessage[], leaf: string | null): GenMessage[] {
  const by = new Map(msgs.map((m) => [m.id, m]));
  const out: GenMessage[] = [];
  let cur = leaf ? by.get(leaf) : undefined;
  while (cur) {
    out.push(cur);
    cur = cur.parent ? by.get(cur.parent) : undefined;
  }
  return out.reverse();
}

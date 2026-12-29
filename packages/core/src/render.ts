/** Markdown rendering of conversations: export and "copy context" packs. */
import { activeBranch, type OcaConversation, type OcaMessage, type OcaPart } from "./oca.ts";
import { cutMasked, redact, type PiiKind, type PiiMode } from "./pii.ts";
import { PISEC_VERSION } from "./version.ts";

export const SOURCE_NAMES: Record<string, string> = {
  chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", grok: "Grok", perplexity: "Perplexity",
  deepseek: "DeepSeek", gigachat: "GigaChat", copilot: "Copilot", manual: "Manual",
};

export const sourceName = (s: string) => SOURCE_NAMES[s] ?? s;

export function fmtDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return "";
  return withTime ? iso.slice(0, 16).replace("T", " ") + " UTC" : iso.slice(0, 10);
}

type Lang = "en" | "ru";
const L = {
  en: { user: "User", assistant: "Assistant", system: "System", tool: "Tool", source: "Source", created: "Created", exported: "Exported with Pisec", attachment: "Attachment", notIncluded: "file not included in the export", thinking: "Thinking", thinkingEmpty: "text not included in the export", hidden: "Hidden text inserted by the app", toolCall: "Tool call", toolResult: "Tool result", generated: "Generated image", unknown: "Unsupported content", otherBranches: "Other branches", branchFrom: "Branch after message", hiddenBranches: (n: number) => `${n} alternative branch(es) not shown.`, audio: "Audio" },
  ru: { user: "Пользователь", assistant: "Ассистент", system: "Система", tool: "Инструмент", source: "Источник", created: "Создан", exported: "Выгружено из Pisec", attachment: "Вложение", notIncluded: "файл не включён в экспорт", thinking: "Размышления", thinkingEmpty: "текст не включён в экспорт", hidden: "Скрытый служебный текст приложения", toolCall: "Вызов инструмента", toolResult: "Результат инструмента", generated: "Сгенерированная картинка", unknown: "Неподдерживаемое содержимое", otherBranches: "Другие ветки", branchFrom: "Ветка после сообщения", hiddenBranches: (n: number) => `Альтернативных веток не показано: ${n}.`, audio: "Аудио" },
};

export interface RenderOptions {
  branches?: "active" | "all";
  lang?: Lang;
  /** Applied to every text fragment (e.g. the PII filter). */
  transform?: (s: string) => string;
  attachmentAvailable?: (ref: string | null) => boolean;
}

function fence(text: string, lang = ""): string {
  const ticks = text.includes("```") ? "````" : "```";
  return `${ticks}${lang}\n${text}\n${ticks}`;
}

export function renderPart(p: OcaPart, o: RenderOptions = {}): string {
  const t = L[o.lang ?? "en"];
  const x = o.transform ?? ((s: string) => s);
  switch (p.type) {
    case "text": return p.hidden ? (p.text ? `> *${t.hidden}:* ${x(p.text).replace(/\n/g, "\n> ")}` : "") : x(p.text);
    case "code": return fence(x(p.text), p.language ?? "");
    case "thinking": return p.text ? `> *${t.thinking}:* ${x(p.text).replace(/\n/g, "\n> ")}` : `> *${t.thinking}:* (${t.thinkingEmpty})`;
    case "attachment": {
      const ok = o.attachmentAvailable ? o.attachmentAvailable(p.ref) : !String(p.ref ?? "").startsWith("missing:");
      return `*[${t.attachment}: ${p.name || String(p.ref ?? "?").replace(/^missing:/, "")}${ok ? "" : ` — ${t.notIncluded}`}]*`;
    }
    case "image_generated": return `*[${t.generated}${p.prompt ? `: ${x(p.prompt)}` : ""}]*`;
    case "tool_call": return `*${t.toolCall}: \`${p.name}\`*\n` + fence(x(typeof p.input === "string" ? p.input : JSON.stringify(p.input ?? null, null, 2)), "json");
    case "tool_result": return `*${t.toolResult}${p.name ? ` (${p.name})` : ""}:*\n` + fence(x(p.text ?? JSON.stringify(p.output ?? null)));
    case "citation": return `> ${[p.title, p.url].filter(Boolean).map((s) => x(String(s))).join(" — ")}${p.text ? `\n> ${x(p.text)}` : ""}`;
    case "audio": return `*[${t.audio}]* ${x(p.transcript ?? "")}`;
    default: return `*[${t.unknown}]*`;
  }
}

function renderMessage(m: OcaMessage, o: RenderOptions): string {
  const t = L[o.lang ?? "en"];
  const who = t[m.role] ?? m.role;
  const head = [`### ${who}${m.model ? ` (${m.model})` : ""}`, fmtDate(m.created_at)].filter(Boolean).join(" · ");
  const body = m.content.map((p) => renderPart(p, o)).filter((s) => s.trim()).join("\n\n");
  return `${head}\n\n${body}`;
}

export function renderMarkdown(c: OcaConversation, o: RenderOptions = {}): string {
  const t = L[o.lang ?? "en"];
  const x = o.transform ?? ((s: string) => s);
  const active = activeBranch(c.messages, c.active_leaf);
  const onActive = new Set(active.map((m) => m.id));
  const lines: string[] = [`# ${x(c.title || "(untitled)")}`, ""];
  lines.push(`- ${t.source}: ${sourceName(c.source)}${c.url ? ` — ${c.url}` : ""}`);
  if (c.created_at) lines.push(`- ${t.created}: ${fmtDate(c.created_at)}`);
  lines.push(`- ${t.exported} ${PISEC_VERSION} (OCA id \`${c.id}\`)`, "");
  for (const m of active) lines.push(renderMessage(m, o), "");

  const children = new Map<string | null, OcaMessage[]>();
  for (const m of c.messages) (children.get(m.parent) ?? children.set(m.parent, []).get(m.parent)!).push(m);
  // Roots of side branches: messages off the active path whose parent is on it (or a root)
  const sideRoots = c.messages.filter((m) => !onActive.has(m.id) && (m.parent === null || onActive.has(m.parent)));
  if (sideRoots.length && o.branches === "all") {
    lines.push(`## ${t.otherBranches}`, "");
    const idx = new Map(active.map((m, i) => [m.id, i + 1]));
    for (const r of sideRoots) {
      lines.push(`#### ${t.branchFrom} ${r.parent ? idx.get(r.parent) : 0}`, "");
      const stack = [r];
      while (stack.length) {
        const m = stack.shift()!;
        lines.push(renderMessage(m, o), "");
        stack.unshift(...(children.get(m.id) ?? []));
      }
    }
  } else if (sideRoots.length) {
    lines.push(`*${t.hiddenBranches(sideRoots.length)}*`, "");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export interface ContextItem {
  conversation: OcaConversation;
  /** Only these message ids (plus neighbours); default: active branch. */
  messageIds?: string[];
}

/**
 * "Copy context": a compact Markdown pack to paste into any AI assistant.
 * Includes source and date for every conversation so the model can cite them.
 */
export function contextPack(items: ContextItem[], o: RenderOptions & { topic?: string; maxChars?: number } = {}): string {
  const lang = o.lang ?? "en";
  const x = o.transform ?? ((s: string) => s);
  const max = o.maxChars ?? 24000;
  const topic = o.topic ? x(o.topic) : "";
  const intro = lang === "ru"
    ? `Ниже — выдержки из моих прошлых разговоров с ИИ${topic ? ` на тему «${topic}»` : ""}. Используй их как контекст и ссылайся на источник и дату.`
    : `Below are excerpts from my past conversations with AI assistants${topic ? ` about "${topic}"` : ""}. Use them as context and cite the source and date.`;
  const out: string[] = [intro, ""];
  let size = intro.length;
  let truncated = false;
  for (const it of items) {
    const c = it.conversation;
    const branch = activeBranch(c.messages, c.active_leaf);
    let msgs = branch;
    if (it.messageIds?.length) {
      const want = new Set<number>();
      branch.forEach((m, i) => { if (it.messageIds!.includes(m.id)) for (let k = i - 1; k <= i + 1; k++) want.add(k); });
      msgs = branch.filter((_, i) => want.has(i));
      if (!msgs.length) msgs = c.messages.filter((m) => it.messageIds!.includes(m.id));
    }
    const head = `## ${x(c.title || "(untitled)")} — ${sourceName(c.source)}, ${fmtDate(c.created_at, false)}${c.url ? ` (${c.url})` : ""}`;
    const block = [head, ...msgs.map((m) => {
      const text = m.content.map((p) => renderPart(p, { ...o, lang })).filter((s) => s.trim()).join("\n");
      return `**${L[lang][m.role] ?? m.role}${m.created_at ? `, ${fmtDate(m.created_at, false)}` : ""}:** ${text}`;
    })].join("\n\n");
    if (size + block.length > max) {
      const room = max - size;
      if (room > 200) out.push(cutMasked(block, room) + "…");
      truncated = true;
      break;
    }
    out.push(block, "");
    size += block.length;
  }
  if (truncated) out.push("", lang === "ru" ? "*(обрезано по лимиту размера)*" : "*(truncated to the size limit)*");
  return out.join("\n").trimEnd() + "\n";
}

/**
 * "Copy context" with the PII filter. Every fragment is masked *before* the pack is cut to
 * the size limit, so truncation cannot leave half of a value that the filter no longer recognises.
 */
export function maskedContextPack(items: ContextItem[], o: RenderOptions & { topic?: string; maxChars?: number; pii: PiiMode }): { text: string; masked: Record<PiiKind, number> | null } {
  if (o.pii === "off") return { text: contextPack(items, o), masked: null };
  const counts: Record<PiiKind, number> = { email: 0, phone: 0, card: 0, "api-key": 0 };
  const transform = (s: string) => {
    const r = redact(s);
    for (const k of Object.keys(counts) as PiiKind[]) counts[k] += r.counts[k];
    return r.text;
  };
  // A final pass catches anything assembled from several fragments (it finds nothing new normally).
  const text = redact(contextPack(items, { ...o, transform })).text;
  return { text, masked: counts };
}

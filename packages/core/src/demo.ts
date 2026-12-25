/** Demo archive: fictional ChatGPT + Claude conversations, generated on the fly (no network, no files). */
import { chatGptZip, claudeZip, generateConversations } from "../../../fixtures/generator/index.ts";
import type { Archive } from "./archive.ts";
import { importZip, type ImportSummary } from "./import.ts";

export const DEMO_SEED = 2026;

export function importDemo(archive: Archive): ImportSummary[] {
  const g = generateConversations({ seed: DEMO_SEED, count: 36, vendor: "chatgpt", generation: 2 });
  const c = generateConversations({ seed: DEMO_SEED, count: 18, vendor: "claude", generation: 2 });
  return [
    importZip(archive, chatGptZip(g, { layout: "parts", perPart: 20 }), { filename: "demo-chatgpt.zip", demo: true }),
    importZip(archive, claudeZip(c), { filename: "demo-claude.zip", demo: true }),
  ];
}

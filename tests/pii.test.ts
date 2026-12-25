import { describe, expect, test } from "bun:test";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { luhn, redact } from "../packages/core/src/pii.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { startServer } from "../packages/web/server.ts";
import { tempDir } from "./helpers.ts";

// All values below are fictional / reserved test values.
const MASKED: [string, string][] = [
  ["пишите на ivan.petrov@example.com", "[email]"],
  ["mail: a.b+tag@sub.example.org.", "[email]"],
  ["тел. +7 701 555 01 23", "[phone]"],
  ["звоните 8 (700) 555-01-23", "[phone]"],
  ["+7(912)5550123", "[phone]"],
  ["call +44 20 7946 0958 today", "[phone]"],
  ["+1 202-555-0143", "[phone]"],
  ["карта 4111 1111 1111 1111", "[card]"],
  ["card 5555-5555-5555-4444", "[card]"],
  ["4012888888881881", "[card]"],
  ["key sk-proj-FAKEFAKEFAKEFAKEFAKEFAKE1234", "[api-key]"],
  ["sk-ant-api03-FAKEfakeFAKEfakeFAKEfake", "[api-key]"],
  ["ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake1234", "[api-key]"],
  ["AKIAABCDEFGHIJKLMNOP", "[api-key]"],
  ["AIzaSyFAKE-fake_FAKEfakeFAKEfakeFAKEfak", "[api-key]"],
  ["xoxb-1234567890-FAKEFAKEFAKE", "[api-key]"],
  ["password = hunter2hunter2", "password = [secret]"],
  ["пароль: КотБегемот2026", "пароль: [secret]"],
  ["-----BEGIN RSA PRIVATE KEY-----\nMIIEfake\n-----END RSA PRIVATE KEY-----", "[api-key]"],
];
const KEPT = [
  "Встреча 2026-05-01 в 10:00",
  "Цена от 4 000 рублей, купе — от 7 000",
  "Номер 314, 12 мая",
  "ИНН не указываем; заказ 1234567890123 отменён", // 13 digits, fails Luhn
  "F = m·a = 2 · 3 = 6 ньютонов",
  "версия 1.4.5, порт 47321",
  "0000 0000 0000 0000",
  "the token limit is 4096",
];

describe("PII filter", () => {
  for (const [input, expected] of MASKED) test(`masks: ${input.split("\n")[0]}`, () => expect(redact(input).text).toContain(expected));
  for (const input of KEPT) test(`keeps: ${input}`, () => expect(redact(input).text).toBe(input));
  test("luhn", () => {
    expect(luhn("4111111111111111")).toBe(true);
    expect(luhn("4111111111111112")).toBe(false);
  });
  test("counts", () => {
    const r = redact("a@example.com b@example.com +7 701 555 01 23");
    expect(r.counts).toEqual({ email: 2, phone: 1, card: 0, "api-key": 0 });
  });
});

describe("PII filter is applied to MCP and copy-context", () => {
  const dataDir = tempDir();
  const a = new Archive(dataDir);
  importZip(a, buildFixtureSet(42, 40)["chatgpt-parts.zip"]);
  a.close();

  test("MCP masks by default and can be switched off", () => {
    const masked = new McpServer({ dataDir });
    const q = (s: McpServer, query: string) => {
      const sr = s.callTool("search_conversations", { query });
      const id = /id: (oca:\S+)/.exec(sr)![1];
      return s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_conversation", arguments: { id } } })!.result.content[0].text as string;
    };
    try {
      const lease = q(masked, "реквизиты договор");
      expect(lease).toContain("[email]");
      expect(lease).toContain("[phone]");
      expect(lease).not.toContain("ivan.petrov@example.com");
      const tax = q(masked, "картой подтверждение");
      expect(tax).toContain("[card]");
      expect(tax).not.toContain("4111 1111 1111 1111");
    } finally { masked.close(); }
    const raw = new McpServer({ dataDir, pii: "off" });
    try { expect(q(raw, "реквизиты договор")).toContain("ivan.petrov@example.com"); } finally { raw.close(); }
  });

  test("web copy-context masks per setting", async () => {
    const srv = startServer({ dataDir });
    try {
      const h = { "X-Pisec-Token": srv.token, "content-type": "application/json" };
      const b = `http://127.0.0.1:${srv.port}`;
      const s = await (await fetch(b + "/api/search?q=" + encodeURIComponent("реквизиты договор"), { headers: h })).json();
      const id = s.hits[0].conversation_id;
      const ctx = async () => (await fetch(b + "/api/context", { method: "POST", headers: h, body: JSON.stringify({ ids: [id] }) })).json();
      const m = await ctx();
      expect(m.pii).toBe("mask");
      expect(m.text).toContain("[email]");
      expect(m.masked.email).toBeGreaterThan(0);
      await fetch(b + "/api/settings", { method: "POST", headers: h, body: JSON.stringify({ pii_context: "off" }) });
      const o = await ctx();
      expect(o.pii).toBe("off");
      expect(o.text).toContain("ivan.petrov@example.com");
    } finally { srv.stop(); }
  });
});

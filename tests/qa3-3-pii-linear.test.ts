// QA3-3: the personal-data filter must take linear time. Long runs of letters without spaces
// (text extracted from a PDF) made the e-mail pattern try the whole run from every position:
// 30 000 Cyrillic letters took 2.4 s, 100 000 took 38 s. The bounds below are generous on purpose.
import { describe, expect, test } from "bun:test";
import { redact } from "../packages/core/src/pii.ts";

function timed(s: string): { ms: number; text: string } {
  const t0 = performance.now();
  const text = redact(s).text;
  return { ms: performance.now() - t0, text };
}

const inputs = (n: number): Record<string, string> => ({
  "Cyrillic letters": "ж".repeat(n),
  "Cyrillic words without spaces": "слово".repeat(n / 5),
  "Latin letters": "a".repeat(n),
  "letters and digits": "ж1".repeat(n / 2),
  "dotted run after @": "a@" + "b.".repeat(n / 2),
  "private key headers without an end": "-----BEGIN RSA PRIVATE KEY-----\n".repeat(Math.floor(n / 32)),
});

describe("QA3-3: redact is linear on long text without spaces", () => {
  for (const [n, bound] of [[30_000, 1000], [300_000, 3000]] as const) {
    for (const [name, s] of Object.entries(inputs(n))) {
      test(`${n.toLocaleString("ru")} characters: ${name}`, () => {
        const r = timed(s);
        expect(r.ms).toBeLessThan(bound);
        expect(r.text.length).toBeGreaterThan(0);
      }, 60000);
    }
  }

  test("still masks what it masked before", () => {
    const run = "ж".repeat(50_000);
    const r = redact(`${run} ivan.petrov@example.com ${run}имя@пример.рф -----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY----- конец`);
    expect(r.counts.email).toBe(2);
    expect(r.counts["api-key"]).toBe(1);
    expect(r.text).not.toContain("ivan.petrov");
    expect(r.text).not.toContain("пример.рф");
    expect(r.text).not.toContain("AAAA");
    expect(r.text.endsWith("[api-key] конец")).toBe(true);
    expect(r.text.startsWith(run + " [email] ")).toBe(true);
  });
});

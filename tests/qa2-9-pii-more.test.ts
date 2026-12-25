// QA2-9: secrets and e-mails that the filter used to let through. All values are fictional:
// FAKE tokens and the reserved IDN test TLD ".испытание".
import { describe, expect, test } from "bun:test";
import { redact } from "../packages/core/src/pii.ts";

const CASES: [string, string, string][] = [
  ["Authorization: Bearer FAKEq8w7e6r5t4y3u2i1o0p9a8s7d6f5", "FAKEq8w7", "Authorization: Bearer [api-key]"],
  ["curl -H 'Authorization: Bearer FAKE.abc-DEF_123~ghi/JKL+456=' https://x", "FAKE.abc", "Bearer [api-key]"],
  ["aws_secret_access_key = FAKEwJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLE", "FAKEwJal", "aws_secret_access_key = [secret]"],
  ["AWS_SECRET_ACCESS_KEY=FAKEwJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLE", "FAKEwJal", "AWS_SECRET_ACCESS_KEY=[secret]"],
  ["password=FAKEp7x", "FAKEp7x", "password=[secret]"],
  ["пароль: FAKE12", "FAKE12", "пароль: [secret]"],
  ["пиши на имя@пример.испытание завтра", "имя@", "пиши на [email] завтра"],
  ["адрес иван.петров@почта.example", "иван", "адрес [email]"],
];

describe("QA2-9: more secrets and e-mails are masked", () => {
  for (const [input, secret, expected] of CASES) {
    test(input, () => {
      const out = redact(input).text;
      expect(out).not.toContain(secret);
      expect(out).toContain(expected);
    });
  }

  test("ordinary words after labels and the word Bearer alone stay", () => {
    expect(redact("the bearer of bad news").text).toBe("the bearer of bad news");
    expect(redact("Bearer token is required").text).toBe("Bearer token is required");
    expect(redact("введите пароль: да").text).toBe("введите пароль: да");
    expect(redact("я@ не почта").text).toBe("я@ не почта");
  });
});

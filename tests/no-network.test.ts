import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

describe("no outgoing network requests", () => {
  test("full flow (import, search, demo, export, MCP, CLI, web) makes no external connections", async () => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "no-network-runner.ts")], { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(p.stdout).text();
    const err = await new Response(p.stderr).text();
    await p.exited;
    expect(p.exitCode, err).toBe(0);
    const res = JSON.parse(out.trim().split("\n").at(-1)!);
    expect(res.trapWorks).toBe(true);
    expect(res.attempts).toEqual([]);
  }, 60000);

  test("source code uses no outgoing network APIs (static check)", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const f = join(d, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (/\.(ts|html)$/.test(n)) files.push(f);
      }
    };
    walk(join(root, "packages"));
    walk(join(root, "fixtures", "generator"));
    expect(files.length).toBeGreaterThan(10);
    const banned = /\b(XMLHttpRequest|WebSocket|EventSource|sendBeacon|Bun\.connect|Bun\.udpSocket|node:(net|tls|http|https|http2|dgram|dns)|from\s+["'](net|tls|http|https|dns)["'])\b/;
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(banned.test(src), f).toBe(false);
      // fetch is allowed only in the web UI, and only to our own /api on the same origin
      const fetches = [...src.matchAll(/(?<!async\s)\bfetch\(\s*([^,)]*)/g)].map((m) => m[1].trim());
      if (f.endsWith("corpus.ts")) continue; // fictional chat text (contains a code sample), not executed
      if (f.endsWith("app.html")) for (const arg of fetches) expect(arg, `${f}: fetch(${arg})`).toMatch(/^(path|["'`]\/api\/)/);
      else expect(fetches, f).toEqual([]);
    }
  });
});

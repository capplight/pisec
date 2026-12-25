// QA-4, QA-9, QA-10, QA-14: CLI arguments, friendly errors, no accidental archives.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { runCli } from "../packages/cli/main.ts";
import { tempDir } from "./helpers.ts";

const dir = tempDir();
/** PISEC_HOME for this file: must never be created by bad arguments. */
const home = join(dir, "default-home");
const data = join(dir, "data");
const zip = join(dir, "chatgpt.zip");
writeFileSync(zip, buildFixtureSet()["chatgpt-parts.zip"]);
let savedHome: string | undefined;
let savedDebug: string | undefined;
beforeAll(() => {
  savedHome = process.env.PISEC_HOME;
  savedDebug = process.env.PISEC_DEBUG;
  process.env.PISEC_HOME = home;
  delete process.env.PISEC_DEBUG;
});
afterAll(() => {
  if (savedHome === undefined) delete process.env.PISEC_HOME; else process.env.PISEC_HOME = savedHome;
  if (savedDebug === undefined) delete process.env.PISEC_DEBUG; else process.env.PISEC_DEBUG = savedDebug;
});

async function run(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** One friendly line, no stack trace and no source code. */
function friendly(err: string) {
  expect(err).toStartWith("✗ ");
  expect(err.split("\n").length).toBe(1);
  expect(err).not.toMatch(/^\s+at |\bat \S+ \(|~BUN|\.ts:\d+/m);
}

describe("QA-9: bad arguments never create or use the default archive", () => {
  test("--data without a value", async () => {
    for (const argv of [["import", zip, "--data"], ["search", "x", "--data"], ["stats", "--data", "--json"], ["mcp", "--data"], ["serve", "--data"]]) {
      const r = await run(...argv);
      expect(r.code).toBe(2);
      expect(r.err).toContain("--data");
      friendly(r.err);
    }
    expect(existsSync(home)).toBe(false);
  });

  test("reading commands do not create a missing archive", async () => {
    const missing = join(dir, "missing");
    for (const argv of [["search", "x"], ["stats"], ["list"], ["export", "abc"], ["settings"], ["settings", "pii_mcp", "off"]]) {
      const r = await run(...argv, "--data", missing);
      expect(r.code).toBe(1);
      expect(r.err).toContain("archive not found");
      friendly(r.err);
    }
    expect(existsSync(missing)).toBe(false);
    // flags after `--` are words of the query, so the default archive is meant, and it does not exist
    const r = await run("search", "--", "foo", "--data", data);
    expect(r.code).toBe(1);
    expect(r.err).toContain("archive not found");
    expect(existsSync(home)).toBe(false);
  });

  test("--help for any command does not touch the archive", async () => {
    for (const argv of [["--help"], ["-h"], ["import", "--help"], ["search", "x", "--help"], ["serve", "--help"], ["mcp", "--help"]]) {
      const r = await run(...argv);
      expect(r.code).toBe(0);
      expect(r.out).toContain("pisec import");
    }
    expect(existsSync(home)).toBe(false);
  });

  test("unknown option is an error", async () => {
    const r = await run("search", "x", "--sorce", "claude");
    expect(r.code).toBe(2);
    expect(r.err).toContain("--sorce");
    expect(existsSync(home)).toBe(false);
  });

  test("import still creates a new archive where asked", async () => {
    const r = await run("import", zip, "--data", data);
    expect(r.code).toBe(0);
    expect(existsSync(join(data, "archive.db"))).toBe(true);
  }, 30000);
});

describe("QA-10: numbers, dates and choices are validated", () => {
  const bad: string[][] = [
    ["search", "x", "--limit", "abc"],
    ["search", "x", "--limit", "0"],
    ["search", "x", "--from", "bad-date"],
    ["search", "x", "--to", "2024-13-45"],
    ["search", "x", "--role", "bot"],
    ["list", "--limit", "-5"],
    ["export", "x", "--format", "yaml"],
    ["export", "x", "--lang", "de"],
    ["export", "x", "--branches", "some"],
    ["serve", "--port", "abc"],
    ["serve", "--port", "70000"],
    ["mcp", "--pii", "maybe"],
  ];
  for (const argv of bad) {
    test(argv.join(" "), async () => {
      const r = await run(...argv, "--data", data);
      expect(r.code).toBe(2);
      friendly(r.err);
    });
  }

  test("valid values still work", async () => {
    const r = await run("search", "Кисловодск", "--limit", "1", "--from", "2020-01-01", "--to", "2030-12-31T00:00:00Z", "--role", "user", "--data", data);
    expect(r.code).toBe(0);
    expect(r.out).toContain("1 of");
  });
});

describe("QA-4: unexpected errors are one friendly line", () => {
  test("export to a folder that does not exist", async () => {
    const id = JSON.parse((await run("search", "Кисловодск", "--json", "--data", data)).out).hits[0].conversation_id;
    const r = await run("export", id, "--out", join(dir, "no", "such", "dir", "a.md"), "--data", data);
    expect(r.code).toBe(1);
    friendly(r.err);
    expect(r.err).toContain("a.md");
  });

  test("--data pointing at a file", async () => {
    const r = await run("stats", "--data", zip);
    expect(r.code).toBe(1);
    friendly(r.err);
  });

  test("serve on a busy port", async () => {
    const busy = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("x") });
    try {
      const r = await Promise.race([
        run("serve", "--port", String(busy.port), "--no-open", "--data", data),
        Bun.sleep(10000).then(() => ({ code: -1, out: "", err: "timeout: serve started on a busy port" })),
      ]);
      expect(r.code).toBe(1);
      friendly(r.err);
      expect(r.err).toContain(String(busy.port));
    } finally { busy.stop(true); }
  });

  test("the stack is printed only with PISEC_DEBUG=1 or --debug", async () => {
    const out = join(dir, "no", "such", "x.md");
    const id = JSON.parse((await run("search", "Кисловодск", "--json", "--data", data)).out).hits[0].conversation_id;
    const dbg = await run("export", id, "--out", out, "--data", data, "--debug");
    expect(dbg.code).toBe(1);
    expect(dbg.err.split("\n").length).toBeGreaterThan(1);
    process.env.PISEC_DEBUG = "1";
    try {
      const env = await run("export", id, "--out", out, "--data", data);
      expect(env.err.split("\n").length).toBeGreaterThan(1);
    } finally { delete process.env.PISEC_DEBUG; }
  });
});

describe("QA-14: --version and -v", () => {
  for (const flag of ["--version", "-v", "version"]) {
    test(flag, async () => {
      const r = await run(flag);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/^\d+\.\d+\.\d+$/);
    });
  }
  test("no archive was ever created at the default location", () => {
    mkdirSync(dir, { recursive: true });
    expect(existsSync(home)).toBe(false);
  });
});

describe("QA-9: MCP with a missing archive", () => {
  test("answers as an empty archive and creates nothing", async () => {
    const { McpServer } = await import("../packages/mcp/server.ts");
    const missing = join(dir, "mcp-missing");
    const s = new McpServer({ dataDir: missing });
    try {
      expect(s.archiveMissing).toBe(true);
      expect(s.callTool("archive_stats", {})).toContain("archive is empty");
      expect(s.callTool("search_conversations", { query: "x" })).toContain("No conversations");
    } finally { s.close(); }
    expect(existsSync(missing)).toBe(false);
  });
});

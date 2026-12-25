// QA2-8: MCP and the web API check dates against the calendar, like the CLI (2024-02-30 is an error).
import { afterAll, describe, expect, test } from "bun:test";
import { isCalendarDate } from "../packages/core/src/dates.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { startServer } from "../packages/web/server.ts";
import { tempDir } from "./helpers.ts";

const BAD = ["2024-02-30", "2023-02-29", "2024-04-31", "2024-13-01", "2024-00-10", "2024-01-32", "2024-05-31T25:00:00Z"];
const GOOD = ["2024-02-29", "2024-05-31", "2024-05-31T10:00:00Z", "2024-05-31T10:00:00.123+05:00"];

const dataDir = tempDir();
const mcp = new McpServer({ dataDir });
const srv = startServer({ dataDir, port: 0 });
afterAll(() => { mcp.close(); srv.stop(); });

describe("QA2-8: calendar dates", () => {
  test("isCalendarDate", () => {
    for (const d of BAD) expect(isCalendarDate(d)).toBe(false);
    for (const d of GOOD) expect(isCalendarDate(d)).toBe(true);
  });

  test("MCP search_conversations rejects impossible dates", () => {
    for (const d of BAD) {
      for (const k of ["from", "to"]) {
        const r = mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_conversations", arguments: { query: "x", [k]: d } } })!;
        expect(r.result.isError).toBe(true);
        expect(r.result.content[0].text).toContain(`${k} must be a date`);
      }
    }
    const ok = mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_conversations", arguments: { query: "x", from: "2024-02-29" } } })!;
    expect(ok.result.isError).toBe(false);
  });

  test("web /api/search rejects impossible dates with 400", async () => {
    for (const d of BAD) {
      const r = await fetch(`http://127.0.0.1:${srv.port}/api/search?q=x&from=${encodeURIComponent(d)}`, { headers: { "X-Pisec-Token": srv.token } });
      expect(r.status).toBe(400);
    }
    const ok = await fetch(`http://127.0.0.1:${srv.port}/api/search?q=x&from=2024-02-29`, { headers: { "X-Pisec-Token": srv.token } });
    expect(ok.status).toBe(200);
  });
});

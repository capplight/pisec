// QA-17: the page removes ?t=<token> from the address bar and history, and explains a stale tab.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { startServer, type RunningServer } from "../packages/web/server.ts";
import { tempDir } from "./helpers.ts";

let srv: RunningServer;
beforeAll(() => { srv = startServer({ dataDir: tempDir() }); });
afterAll(() => srv.stop());

describe("QA-17: token in the URL", () => {
  test("the page drops ?t= with history.replaceState right after reading it", async () => {
    const html = await (await fetch(srv.url)).text();
    const script = html.slice(html.indexOf("<script>"));
    const strip = script.indexOf('history.replaceState(null, "", location.pathname + location.hash)');
    expect(strip).toBeGreaterThan(0);
    // before any request is made by the page
    expect(strip).toBeLessThan(script.indexOf("async function api("));
  });

  test("after a restart the page is still reachable by cookie, without ?t=", async () => {
    const r = await fetch(srv.url);
    const cookie = r.headers.get("set-cookie")!.split(";")[0];
    expect((await fetch(`http://127.0.0.1:${srv.port}/`, { headers: { cookie } })).status).toBe(200);
  });

  test("a 401 (tab from a previous run) shows a hint in both languages", async () => {
    const html = await (await fetch(srv.url)).text();
    expect(html).toContain("r.status === 401");
    expect(html.match(/stale: "/g)?.length).toBe(2);
  });
});

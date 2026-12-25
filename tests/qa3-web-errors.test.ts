// QA-3 / QA-11: the web server never shows stack traces, source or paths; client errors are 4xx.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { request } from "node:http";
import { startServer, type RunningServer } from "../packages/web/server.ts";
import { tempDir } from "./helpers.ts";

let srv: RunningServer;
beforeAll(() => { srv = startServer({ dataDir: tempDir() }); });
afterAll(() => srv.stop());

/** Raw request with an arbitrary Host header (fetch normalises some of them). */
function raw(path: string, host: string, headers: Record<string, string> = {}, method = "GET", body?: string): Promise<{ status: number; body: string; type: string }> {
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port: srv.port, path, method, headers: { host, ...headers } }, (res) => {
      let b = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode!, body: b, type: String(res.headers["content-type"] ?? "") }));
    });
    r.on("error", reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

function noLeak(body: string) {
  expect(body).not.toContain(process.cwd());
  expect(body).not.toMatch(/\bat \S+ \(|node_modules|\.ts:\d+|<html|bun:/i);
  expect(body.length).toBeLessThan(500);
}

describe("QA-3: malformed Host header", () => {
  const hosts = () => [`127.0.0.1:${srv.port}.evil.com`, "127.0.0.1:99999", "127.0.0.1:abc", `127.0.0.1:${srv.port}@evil.com`, "[::1", "%zz"];
  test("is rejected with a plain 4xx, without stack, source or paths", async () => {
    for (const host of hosts()) {
      for (const path of [`/?t=${srv.token}`, "/api/stats"]) {
        const r = await raw(path, host, { "x-pisec-token": srv.token });
        expect([400, 403]).toContain(r.status);
        expect(r.type).toStartWith("text/plain");
        noLeak(r.body);
      }
    }
  });

  test("host check ignores letter case (LOCALHOST)", async () => {
    const r = await raw("/api/stats", `LOCALHOST:${srv.port}`, { "x-pisec-token": srv.token });
    expect(r.status).toBe(200);
  });
});

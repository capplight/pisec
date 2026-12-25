// QA2-2: a second `pisec serve` on a port already used by another pisec process must fail with
// "port … is already in use" instead of silently binding the same port a second time.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers.ts";

const main = join(import.meta.dir, "..", "packages", "cli", "main.ts");
const started: Bun.Subprocess[] = [];
afterAll(() => { for (const p of started) p.kill(); });

function freePort(): number {
  const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const p = s.port!;
  s.stop(true);
  return p;
}

async function readUntil(stream: ReadableStream<Uint8Array>, needle: string, ms: number): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let out = "";
  const deadline = Date.now() + ms;
  while (!out.includes(needle) && Date.now() < deadline) {
    const r = await Promise.race([reader.read(), Bun.sleep(deadline - Date.now()).then(() => ({ done: true, value: undefined }))]);
    if (r.done) break;
    out += dec.decode(r.value);
  }
  reader.releaseLock();
  return out;
}

describe("QA2-2: second pisec serve on the same port", () => {
  test("fails clearly with exit code 1", async () => {
    const port = freePort();
    const env = { ...process.env, PISEC_HOME: join(tempDir(), "home-unused") };
    const first = Bun.spawn([process.execPath, main, "serve", "--port", String(port), "--no-open", "--data", join(tempDir(), "a")], { stdout: "pipe", stderr: "pipe", env });
    started.push(first);
    expect(await readUntil(first.stdout, "Pisec is running", 15000)).toContain(`127.0.0.1:${port}`);

    const secondData = join(tempDir(), "b");
    const second = Bun.spawn([process.execPath, main, "serve", "--port", String(port), "--no-open", "--data", secondData], { stdout: "pipe", stderr: "pipe", env });
    started.push(second);
    const code = await Promise.race([second.exited, Bun.sleep(15000).then(() => "still running")]);
    if (code === "still running") second.kill();
    const out = await new Response(second.stdout).text().catch(() => "");
    const err = await new Response(second.stderr).text().catch(() => "");
    expect(out).not.toContain("Pisec is running");
    expect(code).toBe(1);
    expect(err).toContain(`port ${port} is already in use`);
    // the failed second server leaves no new empty archive behind
    expect(out).not.toContain("New archive");
    expect(existsSync(secondData)).toBe(false);
  }, 40000);
});

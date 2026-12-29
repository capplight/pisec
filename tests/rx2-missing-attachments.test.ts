/**
 * RX-2 (real ChatGPT export, Dec 2026): attachments are stored as `file-<id>.dat`, original names are
 * in conversation_asset_file_names.json, and some files are simply not in the export. A missing file
 * is not an error: everywhere it reads «файл не включён в экспорт» / "file not included in the export".
 * All data here is fictional.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import type { OcaPart } from "../packages/core/src/oca.ts";
import { renderMarkdown } from "../packages/core/src/render.ts";
import { McpServer } from "../packages/mcp/server.ts";
import { startServer, type RunningServer } from "../packages/web/server.ts";
import { runCli } from "../packages/cli/main.ts";
import { tempDir } from "./helpers.ts";

const T = 1767225600;
const CID = "assets-0001";

function exportZip(): Uint8Array {
  const node = (id: string, parent: string, children: string[], content: unknown, metadata: Record<string, unknown> = {}) =>
    ({ id, parent, children, message: { id, author: { role: "user", name: null, metadata: {} }, create_time: T, content, metadata, recipient: "all" } });
  const conv = {
    id: CID, conversation_id: CID, title: "Вложения", create_time: T, update_time: T, current_node: "u3",
    mapping: {
      "client-created-root": { id: "client-created-root", message: null, parent: null, children: ["u1"] },
      // present file, no name in metadata: the name comes from conversation_asset_file_names.json
      u1: node("u1", "client-created-root", ["u2"], { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer", asset_pointer: "file-service://file-PlanAAA111", size_bytes: 9 }, "вот план"] }),
      // present file, no name anywhere: never named "dat"
      u2: node("u2", "u1", ["u3"], { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer", asset_pointer: "file-service://file-NoName222", size_bytes: 9 }, "без имени"] }),
      // missing file, no name anywhere
      u3: node("u3", "u2", [], { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer", asset_pointer: "file-service://file-Gone333", size_bytes: 9 }, "файла нет"] },
        { attachments: [{ id: "file-Gone333", size: 9, mime_type: "image/png" }] }),
    },
  };
  return zipSync({
    "conversations.json": strToU8(JSON.stringify([conv])),
    "conversation_asset_file_names.json": strToU8(JSON.stringify({ "file-PlanAAA111": "план-квартиры.png" })),
    "export_manifest.json": strToU8("{}"),
    "file-PlanAAA111.dat": strToU8("fake-png-1"),
    "file-NoName222.dat": strToU8("fake-png-2"),
  });
}

const dataDir = tempDir();
let web: RunningServer;
beforeAll(() => {
  const a = new Archive(dataDir);
  importZip(a, exportZip(), { keepRaw: false });
  a.close();
  web = startServer({ dataDir });
});
afterAll(() => web.stop());

const atts = (a: Archive) => a.getConversation(`oca:chatgpt:${CID}`)!.messages.flatMap((m) => m.content).filter((p) => p.type === "attachment") as Extract<OcaPart, { type: "attachment" }>[];

describe("RX-2: attachment names and missing files", () => {
  test("names come from conversation_asset_file_names.json; .dat is never the name", () => {
    const a = new Archive(dataDir, { readonly: true });
    try {
      const [plan, noname, gone] = atts(a);
      expect(plan.name).toBe("план-квартиры.png");
      expect(plan.mime).toBe("image/png");
      expect(plan.ref!.startsWith("sha256:")).toBe(true);
      expect(noname.name).toBe("file-NoName222");
      expect(gone.ref).toBe("missing:file-Gone333");
      expect(gone.name).toBe("file-Gone333");
    } finally { a.close(); }
  });

  test("Markdown export says the file is not included (EN and RU)", () => {
    const a = new Archive(dataDir, { readonly: true });
    try {
      const c = a.getConversation(`oca:chatgpt:${CID}`)!;
      const avail = (r: string | null) => !!(r && a.blobPath(r));
      const en = renderMarkdown(c, { attachmentAvailable: avail });
      const ru = renderMarkdown(c, { attachmentAvailable: avail, lang: "ru" });
      expect(en).toContain("file-Gone333 — file not included in the export");
      expect(ru).toContain("file-Gone333 — файл не включён в экспорт");
      expect(ru).toContain("план-квартиры.png]");
      expect(en).not.toContain("missing:");
    } finally { a.close(); }
  });

  test("CLI export --lang ru", async () => {
    const out: string[] = [];
    const code = await runCli(["export", `oca:chatgpt:${CID}`, "--lang", "ru", "--data", dataDir], { out: (s) => out.push(s), err: (s) => out.push(s) });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("файл не включён в экспорт");
  });

  test("MCP get_conversation and get_messages say it plainly, no error", () => {
    const srv = new McpServer({ dataDir });
    try {
      for (const [name, args] of [["get_conversation", { id: `oca:chatgpt:${CID}` }], ["get_messages", { id: `oca:chatgpt:${CID}`, around_message_id: "u3" }]] as const) {
        const r = srv.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })!;
        expect(r.result.isError).toBeFalsy();
        const text = r.result.content[0].text as string;
        expect(text).toContain("file not included in the export");
        expect(text).not.toContain("missing:file");
      }
    } finally { srv.close(); }
  });

  test("web: the blob of a missing file is a clear 404, the UI text is «файл не включён в экспорт»", async () => {
    const r = await fetch(`http://127.0.0.1:${web.port}/api/blob?ref=${encodeURIComponent("missing:file-Gone333")}`, { headers: { "X-Pisec-Token": web.token } });
    expect(r.status).toBe(404);
    const body = await r.json();
    expect(body.not_included).toBe(true);
    expect(body.error).toBe("file not included in the export");
    const html = readFileSync(join(import.meta.dir, "..", "packages", "web", "ui", "app.html"), "utf8");
    expect(html).toContain("файл не включён в экспорт");
    expect(html).not.toContain("файла нет в экспорте");
  });
});

describe("RX-2: a file id used as the name is not search text", () => {
  test("snippets do not start with file-… ids", async () => {
    const { search } = await import("../packages/core/src/search.ts");
    const a = new Archive(dataDir, { readonly: true });
    try {
      const h = search(a.db, { query: "файла нет" }).hits[0];
      expect(h.snippet.text).not.toContain("file-Gone333");
      expect(search(a.db, { query: "план-квартиры" }).hits.length).toBe(1); // a real name stays searchable
    } finally { a.close(); }
  });
});

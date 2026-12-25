import { afterAll, describe, expect, test } from "bun:test";
import { buildFixtureSet } from "../fixtures/generator/index.ts";
import { Archive } from "../packages/core/src/archive.ts";
import { importZip } from "../packages/core/src/import.ts";
import { ocaId, OCA_VERSION, type OcaConversation } from "../packages/core/src/oca.ts";
import { markSnippet, parseQuery, search } from "../packages/core/src/search.ts";
import { stemEnglish, stemRussian } from "../packages/core/src/stem/index.ts";
import { tempDir, withArchive } from "./helpers.ts";

function conv(source: string, id: string, title: string, texts: string[], createdAt = "2026-01-10T10:00:00.000Z", roles?: ("user" | "assistant")[]): OcaConversation {
  return {
    oca: OCA_VERSION, id: ocaId(source, id), source, source_id: id, title, created_at: createdAt, updated_at: createdAt,
    capture: { method: "official_export", importer: "test@0", captured_at: createdAt }, active_leaf: `m${texts.length - 1}`,
    messages: texts.map((t, i) => ({ id: `m${i}`, parent: i ? `m${i - 1}` : null, role: roles?.[i] ?? (i % 2 ? "assistant" : "user"), created_at: createdAt, content: [{ type: "text", text: t }] })),
  };
}

function seed(a: Archive, convs: OcaConversation[]) {
  a.db.query("INSERT INTO imports (id, source) VALUES (1, 'test')").run();
  for (const c of convs) a.upsertConversation(c, 1);
}

describe("Snowball stemmers match reference outputs", () => {
  // From the Snowball Russian sample vocabulary
  const ru: [string, string][] = [
    ["вагон", "вагон"], ["вагона", "вагон"], ["вагоне", "вагон"], ["вагонов", "вагон"], ["вагоном", "вагон"], ["вагоны", "вагон"],
    ["важная", "важн"], ["важнее", "важн"], ["важнейшие", "важн"], ["важнейшими", "важн"], ["важничал", "важнича"], ["важно", "важн"],
    ["вазах", "ваз"], ["вазы", "ваз"], ["вакансия", "ваканс"], ["валентина", "валентин"], ["валериановых", "валерианов"], ["валерию", "валер"],
  ];
  for (const [w, s] of ru) test(`ru ${w} → ${s}`, () => expect(stemRussian(w)).toBe(s));
  const en: [string, string][] = [
    ["caresses", "caress"], ["ponies", "poni"], ["cats", "cat"], ["agreed", "agre"], ["plastered", "plaster"], ["motoring", "motor"],
    ["sing", "sing"], ["conflated", "conflat"], ["hopping", "hop"], ["filing", "file"], ["generously", "generous"], ["happiness", "happi"],
    ["consign", "consign"], ["consigned", "consign"], ["consigning", "consign"], ["consignment", "consign"], ["knightly", "knight"],
    ["running", "run"], ["connection", "connect"], ["skies", "sky"], ["dying", "die"], ["news", "news"],
  ];
  for (const [w, s] of en) test(`en ${w} → ${s}`, () => expect(stemEnglish(w)).toBe(s));
  test("ё is treated as е", () => expect(stemRussian("ёлки")).toBe(stemRussian("елки")));
});

// [query, form that appears in the text]
const RU_PAIRS: [string, string][] = [
  ["борщ", "борща"], ["борщ", "борщом"], ["борщи", "борщ"], ["договор", "договоры"], ["договор", "договором"], ["договоры", "договора"],
  ["налог", "налогами"], ["налоги", "налогов"], ["отпуск", "отпуске"], ["отпуска", "отпуск"], ["квартира", "квартиру"], ["квартиры", "квартирой"],
  ["ремонт", "ремонта"], ["ремонтом", "ремонт"], ["плитка", "плитку"], ["плитки", "плиткой"], ["экзамен", "экзамене"], ["экзаменов", "экзамен"],
  ["закон", "законы"], ["законам", "закона"], ["помидоры", "помидоров"], ["санаторий", "санатории"], ["поезд", "поездом"], ["поезда", "поезду"],
  ["горы", "горах"], ["вычет", "вычеты"], ["вычетов", "вычета"], ["красивый", "красивая"], ["красивые", "красивого"], ["скрипт", "скрипты"],
  ["говорить", "говорил"], ["машина", "машинами"], ["книга", "книгами"], ["ёлка", "елки"], ["елка", "ёлкой"], ["Москва", "москве"],
  ["программирование", "программированием"], ["бронь", "брони"], ["вагон", "вагонах"], ["зубы", "зубов"],
];
const EN_PAIRS: [string, string][] = [
  ["run", "running"], ["runs", "running"], ["connect", "connection"], ["marathons", "marathon"], ["trip", "trips"], ["training", "trained"],
  ["knee", "knees"], ["shoes", "shoe"], ["letter", "letters"], ["happy", "happiness"],
];

describe("morphology search (RU ≥ 30 pairs, EN)", () => {
  const dir = tempDir();
  const a = new Archive(dir);
  const all = [...RU_PAIRS, ...EN_PAIRS];
  seed(a, all.map(([, form], i) => conv("chatgpt", `p${i}`, `Тест ${i}`, [`Вот текст про ${form} и ещё немного слов.`, "Ок."])));
  afterAll(() => a.close());
  test("pair count", () => expect(RU_PAIRS.length).toBeGreaterThanOrEqual(30));
  all.forEach(([q, form], i) => {
    test(`${q} → ${form}`, () => {
      const r = search(a.db, { query: q });
      const hit = r.hits.find((h) => h.conversation_id === ocaId("chatgpt", `p${i}`));
      expect(hit).toBeDefined();
      expect(markSnippet(hit!.snippet, "[", "]").toLowerCase()).toContain(`[${form.toLowerCase()}]`);
    });
  });
});

describe("search behaviour", () => {
  const data = () => [
    conv("chatgpt", "a", "Рецепт борща", ["Как сварить борщ?", "Нужна свёкла и капуста."], "2026-02-01T10:00:00.000Z"),
    conv("claude", "b", "Котлеты", ["Как жарить котлеты?", "На среднем огне."], "2026-03-01T10:00:00.000Z"),
    conv("claude", "c", "Кот и кошка", ["Мой кот не ест", "Сводите кота к ветеринару."], "2026-04-01T10:00:00.000Z"),
    conv("chatgpt", "d", "Договор аренды", ["Проверь договор аренды", "В договоре нет залога."], "2026-05-01T10:00:00.000Z"),
  ];

  test("short stems are exact: кот does not find котлеты", () => withArchive((a) => {
    seed(a, data());
    const ids = search(a.db, { query: "кот" }).hits.map((h) => h.conversation_id);
    expect(ids).toEqual([ocaId("claude", "c")]);
  }));

  test("filters by source and dates", () => withArchive((a) => {
    seed(a, data());
    expect(search(a.db, { query: "как", source: "claude" }).hits.every((h) => h.source === "claude")).toBe(true);
    const dated = search(a.db, { query: "как", from: "2026-02-15", to: "2026-03-31" }).hits.map((h) => h.conversation_id);
    expect(dated).toEqual([ocaId("claude", "b")]);
    expect(search(a.db, { query: "договор", to: "2026-04-30" }).hits).toEqual([]);
  }));

  test("role filter, phrase, prefix and exclusion", () => withArchive((a) => {
    seed(a, data());
    expect(search(a.db, { query: "залога", role: "user" }).hits).toEqual([]);
    expect(search(a.db, { query: "залога", role: "assistant" }).hits.length).toBe(1);
    expect(search(a.db, { query: '"договор аренды"' }).hits.map((h) => h.conversation_id)).toEqual([ocaId("chatgpt", "d")]);
    expect(search(a.db, { query: "котл*" }).hits.map((h) => h.conversation_id)).toEqual([ocaId("claude", "b")]);
    const ex = search(a.db, { query: "как -котлеты" }).hits.map((h) => h.conversation_id);
    expect(ex).toContain(ocaId("chatgpt", "a"));
    expect(ex).not.toContain(ocaId("claude", "b"));
  }));

  test("title-only matches are found; garbage queries do not throw", () => withArchive((a) => {
    seed(a, data());
    expect(search(a.db, { query: "рецепт" }).hits[0].conversation_id).toBe(ocaId("chatgpt", "a"));
    for (const q of ['"', "AND OR NOT", "*", "(((", "-", "NEAR(", "😀"]) expect(() => search(a.db, { query: q })).not.toThrow();
    expect(parseQuery("   ").fts).toBeNull();
  }));

  test("works on the imported fixtures in RU and EN", () => withArchive((a) => {
    const F = buildFixtureSet();
    importZip(a, F["chatgpt-parts.zip"]);
    importZip(a, F["claude.zip"]);
    const r = search(a.db, { query: "Кисловодске" });
    expect(r.hits.some((h) => h.source === "chatgpt" && h.title.includes("Кисловодск"))).toBe(true);
    expect(search(a.db, { query: "санатории номер" }).hits.length).toBeGreaterThan(0);
    expect(search(a.db, { query: "abort controller" }).hits.length + search(a.db, { query: "AbortController" }).hits.length).toBeGreaterThan(0);
    const both = new Set(search(a.db, { query: "борщ", limit: 50 }).hits.map((h) => h.source));
    expect(both.size).toBeGreaterThanOrEqual(1);
  }));
});

describe("conversation-level AND", () => {
  test("words in different messages (and the title) still find the conversation", () => withArchive((a) => {
    seed(a, [
      conv("chatgpt", "x", "Поездка на юг", ["Хочу в Кисловодск", "Есть санаторий у парка"]),
      conv("chatgpt", "y", "Другое", ["Только Кисловодск тут"]),
    ]);
    const ids = search(a.db, { query: "Кисловодск санаторий" }).hits.map((h) => h.conversation_id);
    expect(ids).toEqual([ocaId("chatgpt", "x")]);
    expect(search(a.db, { query: "поездка санаторий" }).hits.map((h) => h.conversation_id)).toEqual([ocaId("chatgpt", "x")]);
    expect(search(a.db, { query: "Кисловодск санаторий", source: "claude" }).hits).toEqual([]);
  }));
});

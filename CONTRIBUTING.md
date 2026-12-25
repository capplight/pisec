# Contributing to Pisec

Русская версия ниже.

## Golden rule: never real chats
Do not attach your own export, screenshots of real chats, or any personal data to issues,
pull requests, tests or fixtures. All test data comes from `fixtures/generator` (fictional,
deterministic, CC0). Use `example.com` addresses and well-known test card numbers only.
CI runs `scripts/guard-real-data.ts`, which fails on real-looking e-mails, card numbers,
committed zip/sqlite files and absolute paths with a user name.

If an export does not import, describe its **structure** (file names, JSON keys) in the
issue, never its content.

## Setup
1. Install [Bun](https://bun.sh) 1.4+.
2. `bun install`
3. `bun test` — all tests must pass; `bun run typecheck` must be clean.
4. `bun packages/cli/main.ts serve` runs from source; `bun run build` makes the single binary.

### Windows trap: non-ASCII path to bun.exe
`bun build --compile` fails with
`failed to copy bun executable into temporary file: ENOENT`
when the path to `bun.exe` itself contains non-ASCII characters — for example a Cyrillic
user name (`C:\Users\<Cyrillic name>\.bun\bin\bun.exe`). Workaround: put Bun in an ASCII-only folder
(e.g. `D:\tools\bun\bun.exe`) and also point `TMP`/`TEMP` to an ASCII-only folder:
```
set TMP=D:\tmp
set TEMP=D:\tmp
D:\tools\bun\bun.exe run build
```
Tests and `bun run` work from any path; only `--compile` is affected.
`bun run build` (`scripts/build.ts`) compiles with the same bun that you started it with, even if
another `bun` comes first on `PATH`, uses absolute paths (folders with spaces are fine) and stops with
this advice if that bun's path is not ASCII-only.

## Adding an importer
1. Create `packages/importers/<vendor>/index.ts` implementing `Importer` from
   `packages/core/src/importer.ts`: `detect(zip)` and a generator `parse(zip, ctx)` that
   yields OCA conversations and never throws on a bad item (call `ctx.warn` and skip).
2. Write `packages/importers/<vendor>/README.md` with the export structure.
3. Add a fictional renderer to `fixtures/generator` and tests (normal, re-import, broken cases).
4. Register it in `IMPORTERS` in `packages/core/src/import.ts`.

## Style
TypeScript, no new runtime dependencies without a reason (the binary must stay
self-contained and make no network requests — there is a test for that). Code and
comments in English; user documentation in English and Russian.

---

# Как помочь проекту

**Главное правило: никаких реальных чатов.** Не прикладывайте свой экспорт, скриншоты
настоящих переписок и личные данные к issue, PR, тестам и фикстурам. Тестовые данные —
только из `fixtures/generator` (выдуманные, детерминированные). Если экспорт не
импортируется, опишите **структуру** (имена файлов, ключи JSON), а не содержимое.

**Ловушка Windows:** `bun build --compile` падает с `failed to copy bun executable into
temporary file: ENOENT`, если в пути к самому `bun.exe` есть не-ASCII символы (например,
кириллица в имени пользователя). Положите Bun в папку с латинским путём (`D:\tools\bun\bun.exe`)
и задайте `TMP`/`TEMP` тоже с латинским путём. Тесты и `bun run` работают из любого пути.

Новый импортёр: модуль в `packages/importers/<вендор>/` с `detect` и `parse`, README с
описанием формата, выдуманные фикстуры и тесты, регистрация в `IMPORTERS`.

# Pisec

**Your AI chats belong to you.** Pisec is an open, free, local archive of your conversations
with ChatGPT and Claude (more vendors later): import the official data exports, search them
with real Russian and English morphology, and hand the right piece back to any AI — through
MCP (Claude Desktop, Claude Code) or a "copy context" button.

Русская версия: [README.ru.md](README.ru.md)

[![ci](https://github.com/capplight/pisec/actions/workflows/ci.yml/badge.svg)](https://github.com/capplight/pisec/actions/workflows/ci.yml)

**Status: v0.1.0, stage 1 MVP.** Import (ChatGPT, Claude), search, web UI, MCP,
PII filter and CLI work end to end and are covered by 435 tests on Windows, macOS and Linux.
It has passed 3 rounds of independent QA ([docs/QA-1.md](docs/QA-1.md), [QA-2](docs/QA-2.md), [QA-3](docs/QA-3.md)).
**Not yet tested on real vendor exports** — formats follow public descriptions. See
[docs/ЧТО-НЕ-ГОТОВО.md](docs/ЧТО-НЕ-ГОТОВО.md) for what is missing and
[docs/БЕНЧМАРК.md](docs/БЕНЧМАРК.md) for measured numbers.

- **Nothing leaves your computer.** No network requests, no telemetry, no account (checked by a test).
- **No session tokens.** Pisec never touches your ChatGPT/Claude account: it reads the zip that the vendor emails you.
- **One file.** A single executable with the web interface built in. No Docker, Python or keys.
- **Branches kept.** Edits and regenerations are stored and can be switched in the viewer.
- **Open format.** Conversations are stored as [OCA 1.0](spec/SPEC.md) (CC0), so other tools can use them.

## Quick start

1. Download `pisec` for your OS from Releases (or build it, see below).
2. Run it:
   ```
   pisec serve
   ```
   A browser tab opens at `http://127.0.0.1:<port>`. Press **Try the demo archive** to see
   it work on fictional chats in seconds, or drop your export zip into the window.
3. Get your exports:
   - **ChatGPT:** Settings → Data controls → Export data. The email link lives 24 hours.
   - **Claude:** Settings → Privacy → Export data (web or desktop app). Uploaded files are not included by Claude.
     Since late 2026 Claude sends a small `manifest-….json` that only *lists* the files: download the
     zips it lists (`conversations-000.zip`, `projects-000.zip`, …) from the export e-mail or page, put
     them in one folder with the manifest and run `pisec import <folder>`. Pisec never opens the links
     itself. Account data (`light_metadata-*.zip`: logins, payments) is never imported or stored;
     projects, memory, artifacts and usage statistics are skipped for now.

Unsigned binaries: Windows SmartScreen may warn ("More info → Run anyway"); on macOS use
right-click → Open. Code signing is planned.

## Command line

```
pisec import chatgpt-export.zip claude-export.zip   # import (re-import adds only what is new)
pisec import ~/Downloads/claude-export/              # a folder: every zip in it (and a Claude manifest)
pisec search "отпуск в мае" --source chatgpt --from 2026-01-01
pisec export <id> --format md --branches all --out chat.md
pisec stats | pisec list | pisec demo [--remove]
pisec serve [--port N] [--no-open]
pisec mcp                                            # MCP server over stdio
pisec connect claude-desktop | claude-code           # register the MCP server
pisec settings pii_mcp mask|off                      # personal-data filter
pisec settings keep_raw on|off                     # keep copies of imported zips in raw/
```
Search syntax: words are ANDed (inside one conversation), `"exact phrase"`, `-exclude`, `prefix*`.
"борщ" finds "борща" and "борщом", "running" finds "runs".
The model's reasoning (ChatGPT `thoughts` / `reasoning_recap`, Claude `thinking`) is searchable too, but a
match only in the reasoning ranks lower than a match in the visible text, and is labelled "(in thinking)";
the snippet is taken from the visible text whenever the words are there.

The archive lives in `%LOCALAPPDATA%\Pisec` (Windows), `~/Library/Application Support/Pisec`
(macOS) or `$XDG_DATA_HOME/pisec` (Linux). Override with `--data <dir>` or `PISEC_HOME`.
Original zips are kept in `raw/` so they can be re-parsed later by a better importer. This roughly
doubles the disk space: on a real 133 MB ChatGPT export (Dec 2026) the archive took raw/ 128 MB,
attachments (`blobs/`) 87 MB and the database 9 MB. `pisec stats` shows these sizes. To skip the copy,
use `pisec import --no-raw <zip>` once, or `pisec settings keep_raw off` for all imports (default: on).
Pisec never deletes existing copies by itself; you may delete the `raw/` folder by hand.

## Use it from Claude (MCP)

```
pisec connect claude-desktop     # edits claude_desktop_config.json, makes a backup
pisec connect claude-code        # prints: claude mcp add pisec --scope user -- <path> mcp
```
Then ask Claude: *"What did I discuss with ChatGPT about my vacation? Cite the dates."*
Tools: `search_conversations`, `get_conversation`, `get_messages`, `archive_stats`.
E-mails, phone numbers, card numbers and API keys are masked by default. Details: [docs/MCP.md](docs/MCP.md).

## Privacy and security

- The web server listens on `127.0.0.1` only, with a random secret token, a `Host` check
  (DNS rebinding) and no CORS. See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md).
- The archive is not encrypted yet: protect your disk with BitLocker / FileVault / LUKS.

## Build from source

Requires [Bun](https://bun.sh) 1.4+.
```
bun install
bun test
bun run build          # -> dist/pisec(.exe), a single file
bun run bench          # big benchmark: 5 000 conversations / 200 000 messages
```
Windows: the path to `bun.exe` must be ASCII-only for `bun build --compile` — see [CONTRIBUTING.md](CONTRIBUTING.md).

## Project layout

```
spec/                  OCA 1.0 format: SPEC (EN/RU), JSON Schema, CC0 license
packages/core/         archive (SQLite + FTS5), Snowball stemmers, search, PII filter, rendering
packages/importers/    chatgpt/, claude/ — each with a README describing the export format
packages/cli/          pisec command
packages/web/          local web UI (single embedded HTML page)
packages/mcp/          MCP server and client connection helpers
fixtures/generator/    deterministic fictional exports (no real data, ever)
tests/                 bun test suites
```

## License

Code: [MIT](LICENSE). OCA specification and generated fixtures: [CC0](spec/LICENSE).

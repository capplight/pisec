# Using Pisec from Claude (MCP)

Russian: [MCP.ru.md](MCP.ru.md)

`pisec mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server over stdio.
It only **reads** your local archive. Personal data in its answers (emails, phone numbers,
card numbers, API keys) is masked by default.

## Tools
| Tool | What it does |
|---|---|
| `search_conversations(query, source?, from?, to?, limit?)` | Matches with source, date, snippet, conversation id and message id |
| `get_conversation(id, branch="active", max_tokens=4000)` | The conversation as Markdown, trimmed to the budget |
| `get_messages(id, around_message_id, window=3)` | Messages around one message (e.g. a search hit) |
| `archive_stats()` | Sources, counts, freshness ("last export imported 12 days ago") |

## Claude Desktop
One command (writes a backup of your config first):
```
pisec connect claude-desktop
```
Or by hand: `pisec connect claude-desktop --print` shows the JSON to add to
`claude_desktop_config.json`:

* Windows: `%APPDATA%\Claude\claude_desktop_config.json`
  (Microsoft Store install: `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json`, pass it with `--config <file>`)
* macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
* Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{ "mcpServers": { "pisec": { "command": "C:\\Tools\\pisec.exe", "args": ["mcp"] } } }
```
Restart Claude Desktop and ask: *"What did I discuss with ChatGPT about my vacation? Cite the dates."*

The web interface has the same button ("Connect to Claude Desktop").

The MCP server does not create an archive. If you connect Claude before the first import, it answers "the archive is empty"; after you import (CLI or web interface) the running server picks the archive up on the next call, no restart needed. A change of the `pii_mcp` setting also applies from the next call. The server opens the archive read-only: it never writes, never upgrades the schema and takes no write locks, so it cannot get in the way of an import running at the same time. If `archive.db` is damaged, every tool answers with an error that names the file, and the file is not kept open, so it can be moved or deleted.

## Claude Code
```
pisec connect claude-code
```
prints the command to run, for example:
```
claude mcp add pisec --scope user -- C:\Tools\pisec.exe mcp
```

## Options
* `--data <dir>` — another archive folder (added to the config automatically).
* `--pii off` — do not mask personal data (or set the archive setting `pii_mcp` to `off`).

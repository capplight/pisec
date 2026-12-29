# Claude importer

Input: the official Claude data export (Settings → Privacy → Export data, web or desktop).
Fixtures in `fixtures/generator/claude.ts` are invented.

## Files in the zip
| File | Used | Notes |
|---|---|---|
| `conversations.json` | yes | Array of conversations |
| `projects.json` | yes | Project names (`uuid`, `name`) |
| `users.json` | detection only | |

### The split export (since late 2026, checked on a real export, Dec 2026)
Claude now e-mails a link to a small `manifest-<uuid>-<n>-<uuid>-<date>.json` (not a zip) that lists
the files to download (`data_files[]`: `filename`, `category`, `part`, `batch_index`, `export_url`).
The links expire and carry tokens: Pisec never prints or opens them. Put the downloaded zips next to
the manifest and run `pisec import <folder>`.

| Zip | Inside | Pisec |
|---|---|---|
| `conversations-NNN.zip` | `conversations.json`, classic format | imported (any `*.json` array with `uuid` + `chat_messages` is found, whatever its name) |
| `projects-NNN.zip` | `projects/<uuid>.json` (name, prompt, docs) | skipped: not supported yet |
| `memories-NNN.zip` | `memories/<account>.json` | skipped: not supported yet |
| `frames-NNN.zip` | `artifacts/artifacts.json` | skipped: not supported yet |
| `reflections-NNN.zip` | `reflections/<uuid>/time_spent.json` | skipped: not supported yet |
| `light_metadata-NNN.zip` | `users.json`, `login_history.json` (IP addresses), `billing.json`, `payments.json` | **never imported, never copied to `raw/`** |

Any zip containing `login_history.json`, `billing.json` or `payments.json` is never copied to `raw/`.

Uploaded files are **not** included in the Claude export: attachments are stored
as `missing:<file_uuid>` (or `missing:<file_name>` in older exports) with `available: false`, shown as
"file not included in the export". Non-empty `extracted_content`
of text attachments is kept as an extra text part.

## Conversation
`{ uuid, name, summary, created_at, updated_at, account, chat_messages[] }`

## Message
`{ uuid, text, content[], sender: "human" | "assistant", created_at, attachments[], files[], parent_message_uuid }`

* `parent_message_uuid = 00000000-0000-4000-8000-000000000000` marks the first message.
* Without `parent_message_uuid` (older exports) messages are treated as a linear chain.
* Unknown parent → attached to the previous message (with a warning).
* The selected branch is not exported: the newest message becomes the active leaf.

| `content[].type` | OCA part |
|---|---|
| `text` (+ `citations`) | `text` (+ `citation`) |
| `thinking` | `thinking` (`thinking`, else `summaries[].summary`; an empty part when neither has text) |
| `image`, `document` | `attachment` (`file_uuid`, name from `files[]`), not included in the export |
| `injected_prompt_block` | `text` with `hidden: true`: shown, never searched |
| `tool_use` | `tool_call` |
| `tool_result` | `tool_result` (texts of `content[]`) |
| anything else | `unknown` |

# Claude importer

Input: the official Claude data export (Settings → Privacy → Export data, web or desktop).
Fixtures in `fixtures/generator/claude.ts` are invented.

## Files in the zip
| File | Used | Notes |
|---|---|---|
| `conversations.json` | yes | Array of conversations |
| `projects.json` | yes | Project names (`uuid`, `name`) |
| `users.json` | detection only | |

Uploaded files are **not** included in the Claude export: attachments are stored
as `missing:<file_name>` with `available: false`. Non-empty `extracted_content`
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
| `thinking` | `thinking` |
| `tool_use` | `tool_call` |
| `tool_result` | `tool_result` |
| anything else | `unknown` |

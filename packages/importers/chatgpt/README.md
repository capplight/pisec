# ChatGPT importer

Input: the official ChatGPT data export (Settings → Data controls → Export data).
Format notes come from public documentation and third-party descriptions; the
fixtures in `fixtures/generator/chatgpt.ts` are invented.

## Files in the zip
| File | Used | Notes |
|---|---|---|
| `conversations-000.json`, `conversations-001.json`, … | yes | Since Feb 2026, conversations are split into parts. Matched by mask `conversations(-N)?.json` in any folder, sorted numerically |
| `conversations.json` | yes | Legacy single-file layout |
| `file-<ID>-<name>`, `file_<hex>-<name>`, `dalle-generations/…` | yes | Attachments, matched by the id in `asset_pointer` (`file-service://file-<ID>`, `sediment://file_<hex>`) |
| `file-<ID>.dat` | yes | Attachments in 2026 exports (checked on a real export, Dec 2026): the extension is always `.dat`, the name is not in the file name |
| `conversation_asset_file_names.json` | yes | `{ "file-<ID>": "original name" }`: restores the original name when `metadata.attachments[].name` is absent |
| `export_manifest.json`, `user.json`, `user_settings.json`, `message_feedback.json`, `chat.html`, `index.html`, `ads.json`, `conversation_summaries.json`, `library_files.json`, `sectioned_conversations.json`, `sites/…` | no | Kept in the raw copy only |

Some attachments referenced by messages are not in the export at all (on a real export: 41 of 350,
absent from the zip and from the name map). They are imported as `missing:<file id>` with
`available: false`; every view says "file not included in the export" («файл не включён в экспорт»),
not an error.

## Conversation
`{ id | conversation_id, title, create_time, update_time (unix seconds, float), mapping, current_node, gizmo_id, gizmo_type, default_model_slug, … }`

`mapping` is a tree: `node = { id, parent, children[], message | null }`.
`current_node` is the leaf of the selected branch. Edits and regenerations are siblings.

## Message
`{ id, author: { role, name }, create_time, content: { content_type, … }, metadata: { model_slug, attachments[], is_visually_hidden_from_conversation }, recipient }`

| `content_type` | OCA part |
|---|---|
| `text` | `text` |
| `multimodal_text` | `text` + `attachment` / `image_generated` (`image_asset_pointer`), `audio` (`audio_transcription`), `attachment` with `audio/*` mime (`audio_asset_pointer`), voice mode `real_time_user_audio_video_asset_pointer` → `attachment` for its audio, video container and frames (an empty `audio` part when it has no pointer) |
| `code` | `code`, or `tool_call` when `recipient` is not `all` |
| `execution_output` | `tool_result` |
| `thoughts`, `reasoning_recap` | `thinking` |
| `tether_browsing_display` | `tool_result` |
| `tether_quote` | `citation` |
| `system_error` | `tool_result` (`name: "error"`) |
| `user_editable_context` | `text` |
| anything else | `unknown` (raw content kept) |

Skipped: nodes with `message: null` (the root) and hidden empty system messages.
Their children are re-attached to the nearest kept ancestor. Cycles are broken.
If `current_node` is missing, the newest message becomes the active leaf.

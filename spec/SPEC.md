# OCA 1.0 — Open Conversation Archive (draft)

Status: **draft**, 2026-12-25. License: CC0 1.0 (see [LICENSE](LICENSE)). Russian: [SPEC.ru.md](SPEC.ru.md).
Machine-readable schema: [oca-1.0.schema.json](oca-1.0.schema.json). Example: [examples/example.jsonl](examples/example.jsonl).

OCA is a vendor-neutral format for conversations with AI assistants. It keeps
branches (edits and regenerations), attachments and provenance, so an archive
can be re-imported, merged and moved between tools without loss.

## 1. Container

* Exchange format is **JSONL**, UTF-8, one conversation per line.
* Suggested file extension: `.oca.jsonl`.
* Readers MUST ignore unknown fields. Writers SHOULD put vendor-specific data
  into `meta` instead of inventing top-level fields.

## 2. Conversation

| Field | Type | Required | Meaning |
|---|---|---|---|
| `oca` | `"1.0"` | yes | Format version |
| `id` | string | yes | Stable id `oca:<source>:<source_id>` |
| `source` | string | yes | `chatgpt`, `claude`, `gemini`, `grok`, `perplexity`, `deepseek`, `gigachat`, `copilot`, `manual`, … (lowercase) |
| `source_id` | string | yes | Conversation id at the vendor |
| `url` | string/null | no | Link to the conversation at the vendor, if known |
| `title` | string | yes | Title (may be empty) |
| `created_at`, `updated_at` | RFC 3339 / null | no | UTC timestamps |
| `project` | object/null | no | Vendor project or folder: `{id, name}` |
| `capture` | object | yes | Provenance: `method` (`official_export`, `dom`, `manual`), `importer` (`name@version`), `raw_sha256` of the original file, `captured_at` |
| `active_leaf` | string/null | yes | Id of the last message of the active branch |
| `messages` | array | yes | All messages of all branches |
| `attachments` | object | no | Map `ref → {size, mime, name, available}` |
| `meta` | object | no | Raw vendor fields worth keeping |

## 3. Messages and branches

Messages form a **tree** through `parent`. The active branch is the path from
the root to `active_leaf`. Edits and regenerations are siblings (same
`parent`). Readers that do not understand branches SHOULD show the active
branch only.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Unique inside the conversation (vendor id when available) |
| `parent` | string/null | yes | Parent message id, `null` for roots |
| `role` | `user` / `assistant` / `system` / `tool` | yes | Author |
| `model` | string/null | no | Model slug as reported by the vendor |
| `created_at` | RFC 3339 / null | no | |
| `content` | array of parts | yes | See §4 |
| `meta` | object | no | Vendor fields |

## 4. Parts

| `type` | Fields | Notes |
|---|---|---|
| `text` | `text`, optional `hidden` | Markdown allowed. `hidden: true`: text the app inserted (e.g. Claude `injected_prompt_block`); readers SHOULD show it as such and SHOULD NOT search it |
| `code` | `text`, `language` | |
| `attachment` | `ref`, `name`, `mime` | File uploaded by the user |
| `image_generated` | `ref`, `prompt` | Image produced by the model |
| `tool_call` | `name`, `input` | |
| `tool_result` | `name`, `text`, `output` | |
| `thinking` | `text` | Visible reasoning / thoughts |
| `citation` | `title`, `url`, `text` | |
| `audio` | `ref`, `transcript` | |
| `unknown` | `raw` | Anything a reader does not understand. **Never drop data** |

## 5. Attachments

`ref` is content-addressed: `sha256:<64 hex>` of the file bytes. Identical files
are stored once. When the vendor did not include the file (for example Claude
exports), `ref` is `missing:<vendor file id or name>` and the attachment entry
has `available: false`.

## 6. Merging (re-import)

The key of a conversation is `(source, source_id)`; the key of a message is its
`id` within the conversation. A newer export of the same conversation adds new
messages and updates `title`, `updated_at`, `active_leaf`. Messages that
disappeared at the vendor are **kept**.

## 7. Versioning

Minor versions (1.x) only add optional fields and part types. Readers of 1.0
MUST accept 1.x files and treat unknown part types as `unknown`.

# Архив Pisec в Claude (MCP)

English: [MCP.md](MCP.md)

`pisec mcp` — сервер [Model Context Protocol](https://modelcontextprotocol.io) через stdio.
Он только **читает** локальный архив. Личные данные в ответах (почта, телефоны, номера карт,
ключи API) по умолчанию скрываются.

## Инструменты
| Инструмент | Что делает |
|---|---|
| `search_conversations(query, source?, from?, to?, limit?)` | Совпадения: источник, дата, фрагмент, id разговора и сообщения |
| `get_conversation(id, branch="active", max_tokens=4000)` | Разговор в Markdown, обрезанный по бюджету |
| `get_messages(id, around_message_id, window=3)` | Сообщения вокруг одного (например, найденного) |
| `archive_stats()` | Источники, количество, свежесть («последний экспорт 12 дней назад») |

## Claude Desktop
Одна команда (сначала делает резервную копию конфига):
```
pisec connect claude-desktop
```
Вручную: `pisec connect claude-desktop --print` покажет JSON для `claude_desktop_config.json`:

* Windows: `%APPDATA%\Claude\claude_desktop_config.json`
  (версия из Microsoft Store: `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json`, укажите через `--config <файл>`)
* macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
* Linux: `~/.config/Claude/claude_desktop_config.json`

Перезапустите Claude Desktop и спросите: *«Что я обсуждал с ChatGPT про отпуск? Укажи даты.»*

В веб-интерфейсе есть такая же кнопка «Подключить к Claude Desktop».

## Claude Code
```
pisec connect claude-code
```
напечатает команду, например:
```
claude mcp add pisec --scope user -- C:\Tools\pisec.exe mcp
```

## Настройки
* `--data <папка>` — другой архив (попадёт в конфиг автоматически).
* `--pii off` — не скрывать личные данные (или настройка архива `pii_mcp` = `off`).

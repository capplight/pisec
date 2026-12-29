# Pisec

**Ваши чаты с ИИ принадлежат вам.** Pisec — открытый бесплатный локальный архив ваших
разговоров с ChatGPT и Claude (другие вендоры позже): импортирует официальные экспорты,
ищет по ним с настоящей русской и английской морфологией и отдаёт нужный кусок обратно
в любой ИИ — через MCP (Claude Desktop, Claude Code) или кнопкой «Скопировать контекст».

English: [README.md](README.md)

[![ci](https://github.com/capplight/pisec/actions/workflows/ci.yml/badge.svg)](https://github.com/capplight/pisec/actions/workflows/ci.yml)

**Статус: v0.1.0, MVP этапа 1.** Импорт (ChatGPT, Claude), поиск, веб-интерфейс, MCP,
фильтр личных данных и CLI работают целиком и покрыты 435 тестами на Windows, macOS и Linux.
Прошёл 3 раунда независимой проверки ([docs/QA-1.md](docs/QA-1.md), [QA-2](docs/QA-2.md), [QA-3](docs/QA-3.md)).
**На настоящих экспортах вендоров ещё не проверялось** — форматы сделаны по публичным описаниям. Что не готово —
[docs/ЧТО-НЕ-ГОТОВО.md](docs/ЧТО-НЕ-ГОТОВО.md), замеры — [docs/БЕНЧМАРК.md](docs/БЕНЧМАРК.md).

- **Ничего не уходит с компьютера.** Ни сетевых запросов, ни телеметрии, ни аккаунта (проверяется тестом).
- **Без токенов сессии.** Pisec не трогает ваш аккаунт ChatGPT/Claude: он читает zip, который вендор присылает на почту.
- **Один файл.** Одна программа со встроенным веб-интерфейсом. Без Docker, Python и ключей.
- **Ветки сохраняются.** Правки и перегенерации хранятся, их можно переключать при просмотре.
- **Открытый формат.** Разговоры хранятся в формате [OCA 1.0](spec/SPEC.ru.md) (CC0), им могут пользоваться другие программы.

## Быстрый старт

1. Скачайте `pisec` для своей системы в Releases (или соберите, см. ниже).
2. Запустите:
   ```
   pisec serve
   ```
   Откроется вкладка браузера `http://127.0.0.1:<порт>`. Нажмите **«Попробовать на демо-архиве»**,
   чтобы за секунды увидеть работу на выдуманных чатах, или перетащите в окно zip своего экспорта.
3. Как выгрузить свои чаты:
   - **ChatGPT:** Настройки → Data controls → Export data. Ссылка в письме живёт 24 часа.
   - **Claude:** Настройки → Privacy → Export data (сайт или приложение для компьютера). Загруженные файлы Claude не отдаёт.
     С конца 2026 года Claude присылает маленький `manifest-….json`, в котором только *список* файлов:
     скачайте перечисленные zip (`conversations-000.zip`, `projects-000.zip`, …) из письма или со
     страницы экспорта, положите в одну папку с манифестом и выполните `pisec import <папка>`. Сам Pisec
     по ссылкам не ходит. Служебные данные аккаунта (`light_metadata-*.zip`: входы, платежи) никогда не
     импортируются и не сохраняются; проекты, память, артефакты и статистика пока пропускаются.

Программа пока без цифровой подписи: Windows SmartScreen может предупредить
(«Подробнее → Выполнить в любом случае»), на macOS — правый клик → «Открыть». Подпись запланирована.

## Командная строка

```
pisec import chatgpt-export.zip claude-export.zip   # импорт (повторный добавляет только новое)
pisec import ~/Downloads/claude-export/              # папка: все zip в ней (и манифест Claude)
pisec search "отпуск в мае" --source chatgpt --from 2026-01-01
pisec export <id> --format md --branches all --lang ru --out chat.md
pisec stats | pisec list | pisec demo [--remove]
pisec serve [--port N] [--no-open]
pisec mcp                                            # MCP-сервер через stdio
pisec connect claude-desktop | claude-code           # подключить MCP к клиенту
pisec settings pii_mcp mask|off                      # фильтр личных данных
pisec settings keep_raw on|off                     # хранить копии zip в raw/
```
Синтаксис поиска: слова через пробел ищутся вместе (в одном разговоре), `"точная фраза"`,
`-исключить`, `начало*`. «борщ» находит «борща» и «борщом».
Размышления модели (ChatGPT `thoughts` / `reasoning_recap`, Claude `thinking`) тоже ищутся, но совпадение
только в размышлениях стоит ниже совпадения в видимом тексте и помечается «(in thinking)»; фрагмент
берётся из видимого текста, если слова есть там.

Архив лежит в `%LOCALAPPDATA%\Pisec` (Windows), `~/Library/Application Support/Pisec` (macOS)
или `$XDG_DATA_HOME/pisec` (Linux). Другая папка — `--data <папка>` или `PISEC_HOME`.
Оригиналы zip сохраняются в `raw/`, чтобы потом разобрать их заново улучшенным парсером. Это примерно
удваивает место на диске: на реальном экспорте ChatGPT в 133 МБ (декабрь 2026) архив занял raw/ 128 МБ,
вложения (`blobs/`) 87 МБ и база 9 МБ. Размеры показывает `pisec stats`. Чтобы не хранить копию,
используйте `pisec import --no-raw <zip>` разово или `pisec settings keep_raw off` для всех импортов
(по умолчанию — включено). Уже сохранённые копии Pisec сам никогда не удаляет; папку `raw/` можно удалить вручную.

## Архив в Claude (MCP)

```
pisec connect claude-desktop     # дописывает claude_desktop_config.json, делает резервную копию
pisec connect claude-code        # печатает: claude mcp add pisec --scope user -- <путь> mcp
```
Потом спросите Claude: *«Что я обсуждал с ChatGPT про отпуск? Укажи даты.»*
Инструменты: `search_conversations`, `get_conversation`, `get_messages`, `archive_stats`.
Почта, телефоны, номера карт и ключи API по умолчанию скрываются. Подробно: [docs/MCP.ru.md](docs/MCP.ru.md).

## Приватность и безопасность

- Веб-сервер слушает только `127.0.0.1`, со случайным секретным токеном, проверкой `Host`
  (защита от DNS rebinding) и без CORS. См. [SECURITY.md](SECURITY.md) и [PRIVACY.md](PRIVACY.md).
- Архив пока не шифруется: защитите диск BitLocker / FileVault / LUKS.

## Сборка из исходников

Нужен [Bun](https://bun.sh) 1.4+.
```
bun install
bun test
bun run build          # -> dist/pisec(.exe), один файл
bun run bench          # большой замер: 5 000 разговоров / 200 000 сообщений
```
Windows: путь к `bun.exe` должен быть только из латиницы, иначе `bun build --compile` падает — см. [CONTRIBUTING.md](CONTRIBUTING.md).

## Лицензия

Код: [MIT](LICENSE). Спецификация OCA и генерируемые фикстуры: [CC0](spec/LICENSE).

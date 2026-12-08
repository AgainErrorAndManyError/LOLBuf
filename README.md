# LolBuff

Персональное Windows-приложение статистики League of Legends (сервер EUW) — профиль, история матчей и текущая игра для нескольких своих аккаунтов. Идея — как op.gg / porofessor / mobalytics, но локально, быстро и без лишнего.

Проект некоммерческий и предназначен для личного использования.

## Возможности

- **Мультиаккаунт** — свои аккаунты в левой панели, выбранный запоминается; поиск и просмотр чужих профилей по Riot ID.
- **Профиль** — ранг Соло/Дуо и Флекс, LP, победы/поражения, винрейт, пиковый ранг сезона и график LP (по собственным снимкам).
- **История матчей** — Ранкед Соло/Дуо, Флекс и обычные очереди; KDA, CS, предметы, спеллы, руны, пики, ±LP; раскрытая карточка с таблицей обеих команд.
- **Статистика сезона** — чемпионы, роли и классы считаются локально по всей истории сезона, которая докачивается в фоне.
- **Текущая игра** — пики, баны, руны, ранги и последние 10 игр каждого игрока.
- **Клиент LoL** — автоопределение аккаунта и конца игры, автоопределение начала сезона.
- **Бережно к лимитам API** — всё кэшируется в SQLite, матч никогда не скачивается дважды, обновление после игры / по кнопке / по устареванию данных, приоритетная очередь запросов с учётом `Retry-After`.

## Стек

| Часть | Технологии |
|---|---|
| Оболочка | [Tauri 2](https://tauri.app) |
| Бэкенд | Rust, reqwest, tokio, rusqlite (SQLite, WAL) |
| Интерфейс | React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query/Virtual, zustand |
| Данные | Riot API (ACCOUNT-V1, SUMMONER-V4, LEAGUE-V4, MATCH-V5, SPECTATOR-V5), Data Dragon |

## Требования

- Windows 10/11 с WebView2
- [Node.js](https://nodejs.org) 22+ и npm
- [Rust](https://rustup.rs) (stable, `x86_64-pc-windows-msvc`) и Visual Studio Build Tools с компонентом C++
- Ключ Riot API: <https://developer.riotgames.com>

## Настройка

```powershell
git clone https://github.com/AgainErrorAndManyError/LOLBuf.git
cd LOLBuf
npm install
```

Ключ Riot API и лимиты задаются в приложении: **Настройки → Riot API**. Новый ключ проверяется одним запросом к Riot и хранится в Диспетчере учётных данных Windows (запись `LolBuff:riot-api-key`, у dev-сборки — `LolBuff-dev:riot-api-key`), а не в файле. Если ключ истёк, баннер ведёт прямо в этот раздел.

Запасной вариант для разработки — `.env` (из него берётся то, чего нет в настройках):

```powershell
Copy-Item .env.example .env
```

```ini
RIOT_API_KEY=RGAPI-...
RATE_LIMIT_PER_SECOND=20
RATE_LIMIT_PER_2MIN=100
```

`.env` в git не попадает. В dev-сборке он читается из корня проекта, в релизной — рядом с `LolBuff.exe`.

## Запуск

| Команда | Что делает |
|---|---|
| `npm run dev` | Только интерфейс в браузере на `http://localhost:1420`, на тестовых данных (моки) |
| `npx tauri dev` | Приложение целиком: окно Tauri + бэкенд с реальными данными |
| `npx tauri build` | Сборка установщика / exe |
| `npm run build` | Проверка типов и сборка фронтенда |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Тесты бэкенда (лимитер, база, синхронизация) |
| `cargo run --manifest-path src-tauri/Cargo.toml --example smoke -- status` | Smoke-тест бэкенда без окна (см. `src-tauri/examples/smoke.rs`) |

Локальная база и кэш иконок: `%APPDATA%\LolBuff\`.

## Структура

```
src/                     React-интерфейс
  app/                   корень, стор (zustand), запросы
  components/            общие компоненты (иконки, ранги, роли)
  features/              accounts · profile · matches · live · settings (настройки на весь экран) · status
  lib/api.ts             invoke() в Tauri, моки в обычном браузере
  lib/types.ts           DTO — контракт между UI и бэкендом
  mocks/                 тестовые данные для макета
src-tauri/src/
  config.rs              ключ и лимиты: настройки приложения, запасной путь — .env
  secret.rs              ключ Riot API в Диспетчере учётных данных Windows
  shell.rs               трей, крестик «закрыть / в трей», автозапуск с Windows
  riot/                  клиент Riot API, лимитер, приоритетный планировщик
  db/                    схема SQLite и репозиторий
  sync/                  профиль, докачка сезона, снимки LP, события игры
  ddragon.rs             статические данные и иконки Data Dragon
  commands.rs            команды Tauri для интерфейса
docs/PLAN.md             утверждённый план и принятые решения
```

## Статус

- [x] Этап 1 — макет интерфейса на тестовых данных
- [x] Этап 2 — бэкенд на Riot API: лимитер, SQLite, синхронизация профиля и сезона, ±LP по снимкам
- [x] Этап 3 — текущая игра (последние 10 игр, эвристика ролей), сборка exe
- [x] Этап 4 — интеграция с клиентом LoL (LCU): автоопределение аккаунта, события начала/конца игры

Полный список возможностей — в [docs/FEATURES.md](docs/FEATURES.md), план — в [docs/PLAN.md](docs/PLAN.md).

Готовый установщик — на странице [Releases](https://github.com/AgainErrorAndManyError/LOLBuf/releases).

## Лицензия

[MIT](LICENSE).

---

LolBuff isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

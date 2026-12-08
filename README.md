<p align="center">
  <img src="src-tauri/icons/128x128.png" width="96" alt="LolBuff">
</p>

<h1 align="center">LolBuff</h1>

<p align="center">
  Статистика League of Legends (сервер EUW) для Windows: профиль, история матчей и текущая игра для всех своих аккаунтов.<br>
  Как op.gg и porofessor, но локально, быстро и в одном окне.
</p>

<p align="center">
  <a href="https://github.com/AgainErrorAndManyError/LOLBuf/releases/latest"><b>Скачать последнюю версию</b></a>
  ·
  <a href="docs/FEATURES.md">Возможности</a>
  ·
  <a href="#ключ-riot-api">Ключ Riot API</a>
</p>

## Для чего

Чтобы посмотреть свой ранг, историю игр или соперников в загрузке, обычно открывают несколько сайтов и вбивают ник
на каждом. LolBuff держит всё в одном окне: свои аккаунты слева, данные копятся в локальной базе, а когда начинается
игра — приложение само показывает, с кем вы играете.

- **Несколько своих аккаунтов** в левой панели, плюс поиск любого игрока EUW по Riot ID.
- **Профиль:** ранг Соло/Дуо и Флекс, LP, винрейт, пиковый ранг сезона, график LP, мастерство чемпионов.
- **История матчей:** KDA, CS, предметы, руны, ±LP; раскрытая карточка с таблицей обеих команд.
- **Статистика сезона:** чемпионы, роли и стиль игры по всей истории сезона, которая докачивается в фоне.
- **Текущая игра:** пики, баны, руны, ранги и последние 10 игр каждого игрока, роли определяются автоматически.
- **Клиент LoL:** если он запущен, LolBuff сам узнаёт аккаунт, начало и конец игры и начало нового сезона.
- **Бережно к лимитам Riot:** всё кэшируется, матч никогда не скачивается дважды, запросы идут по приоритетам.
- **Трей и автозапуск** вместе с Windows, тёмная тема и свой цвет акцента.

Подробнее о каждом разделе: **[docs/FEATURES.md](docs/FEATURES.md)**.

## Установка

Скачайте со страницы [Releases](https://github.com/AgainErrorAndManyError/LOLBuf/releases/latest) файл
`LolBuff_<версия>_x64-setup.exe` и запустите. Будет ярлык в «Пуске», удаление — через «Параметры → Приложения».

- Нужна Windows 10 или 11 и WebView2. В Windows 11 и обновлённой Windows 10 он уже есть. Если окно не открывается,
  выполните `winget install Microsoft.EdgeWebView2Runtime`.
- Программа не подписана сертификатом, поэтому Windows SmartScreen может показать «Система Windows защитила ваш
  компьютер». Нажмите **Подробнее → Выполнить в любом случае**.

## Ключ Riot API

Данные LolBuff берёт из официального Riot API, для этого нужен свой ключ.

1. Войдите на [developer.riotgames.com](https://developer.riotgames.com) аккаунтом Riot.
2. Скопируйте Development API Key (живёт сутки) или оформите Personal API Key (бессрочный).
3. В LolBuff откройте **Настройки → Riot API** и вставьте ключ. Он проверяется одним запросом и хранится в
   Диспетчере учётных данных Windows, а не в файле.

Если ключ истёк, сверху появится баннер со ссылкой прямо в этот раздел. Лимиты по умолчанию — 20 запросов в секунду
и 100 за 2 минуты; их можно поменять там же.

## Где лежат данные

| Что | Где |
|---|---|
| База матчей, профилей и снимков LP | `%APPDATA%\LolBuff\` (SQLite) |
| Иконки чемпионов и предметов | `%APPDATA%\LolBuff\` (кэш Data Dragon) |
| Ключ Riot API | Диспетчер учётных данных Windows, запись `LolBuff:riot-api-key` |

Клиент LoL используется только на чтение: LolBuff ничего не меняет в игре и не отправляет данные никуда, кроме Riot API.

## Разработка

### Что нужно

| Компонент | Зачем |
|---|---|
| [Node.js](https://nodejs.org/) 22 LTS | сборка интерфейса (React + Vite) |
| [Rust](https://rustup.rs/) stable | оболочка и бэкенд на Tauri |
| Microsoft C++ Build Tools | компилятор и Windows SDK для Rust |

```powershell
winget install --id OpenJS.NodeJS.LTS -e
```

```powershell
winget install --id Rustlang.Rustup -e
```

```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

### Запуск

```powershell
git clone https://github.com/AgainErrorAndManyError/LOLBuf.git
cd LOLBuf
npm install
npx tauri dev
```

- `npm run dev` — только интерфейс в браузере на `http://localhost:1420`, на тестовых данных.
- `npm test` и `cargo test --manifest-path src-tauri/Cargo.toml` — тесты интерфейса и бэкенда.
- Для разработки ключ можно положить в `.env` (шаблон — `.env.example`); в git он не попадает.

### Сборка exe

```powershell
npx tauri build
```

Установщик появится в `src-tauri\target\release\bundle\nsis\`. Для релиза поднимите `version` в
`src-tauri/tauri.conf.json` и `package.json`, поставьте тег `vX.Y.Z` и приложите установщик к релизу на GitHub.

### Устройство проекта

```
src/
  app/                 корень, стор, запросы
  components/          общие компоненты: иконки, ранги, роли
  features/            accounts · profile · matches · live · settings · status
  lib/                 связь с бэкендом, типы
  mocks/               тестовые данные для режима в браузере
src-tauri/src/
  riot/                клиент Riot API, лимитер, приоритетный планировщик
  lcu/                 подключение к клиенту LoL
  db/                  схема SQLite и запросы
  sync/                профиль, докачка сезона, снимки LP, текущая игра
  season_detect.rs     автоопределение начала сезона
  shell.rs             трей, автозапуск, одна копия приложения
  ddragon.rs           статические данные и иконки
docs/FEATURES.md       описание возможностей
```

Стек: Tauri 2, Rust, SQLite, React 19, TypeScript, Vite, Tailwind CSS. Лицензия — [MIT](LICENSE).

---

LolBuff isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially
involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or
registered trademarks of Riot Games, Inc.

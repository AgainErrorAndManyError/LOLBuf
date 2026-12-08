// Собирает design/icons/preview.html: каждый вариант иконки в размерах 16–256 на тёмной и светлой панели задач,
// в трее и в заголовке окна. Мелкие размеры растрирует сам `tauri icon` (resvg) — это те же пиксели, что попадут в icon.ico.
// Запуск из корня проекта: node design/icons/build-preview.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const tauri = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');

const VARIANTS = [
  {
    id: '01-ascent',
    name: 'Подъём',
    idea: 'Два шеврона вверх: рост ранга и «бафф». Самый простой силуэт из шести.',
  },
  {
    id: '02-form',
    name: 'Форма',
    idea: 'Линия формы игрока с текущей точкой, как маленький график в профиле. Прямо говорит «статистика».',
  },
  {
    id: '03-buff',
    name: 'Бафф',
    idea: 'Буква b, у которой вместо стойки стрелка вверх: LolBuff — это бафф. Своя форма, не похожая на типовые значки графиков.',
  },
  {
    id: '04-winrate',
    name: 'Винрейт',
    idea: 'Кольцо побед и поражений в цветах приложения и латунный шеврон в центре.',
  },
  {
    id: '05-crystal',
    name: 'Кристалл',
    idea: 'Наклонённый гранёный кристалл без плитки: у значка собственный силуэт на панели задач.',
  },
  {
    id: '06-monogram',
    name: 'Монограмма',
    idea: 'Нынешний значок LB (латунная L и светлая B на общей нижней черте), выровненный по пиксельной сетке.',
  },
];

const SMALL = [16, 20, 24, 32]; // упрощённая версия: панель задач 16/24, трей 16–32
const MAIN = [32, 48];

const tmp = mkdtempSync(join(tmpdir(), 'lolbuff-icons-'));
function raster(svg, sizes, out) {
  execFileSync(process.execPath, [tauri, 'icon', svg, '-o', out, ...sizes.flatMap((s) => ['-p', String(s)])], { stdio: 'ignore' });
  return Object.fromEntries(
    sizes.map((s) => [s, 'data:image/png;base64,' + readFileSync(join(out, `${s}x${s}.png`)).toString('base64')]),
  );
}

let uid = 0;
/** Встроить SVG в страницу: у каждой копии свои id градиентов, иначе копии ссылаются на чужие. */
function inline(file, cls = '') {
  const p = `i${uid++}-`;
  const svg = readFileSync(join(here, file), 'utf8')
    .replace(/id="([\w-]+)"/g, `id="${p}$1"`)
    .replace(/url\(#([\w-]+)\)/g, `url(#${p}$1)`)
    .replace('<svg ', `<svg class="${cls}" aria-hidden="true" `);
  return svg;
}

const data = VARIANTS.map((v, i) => {
  const small = raster(join(here, `${v.id}-small.svg`), SMALL, join(tmp, `${v.id}-s`));
  const main = raster(join(here, `${v.id}.svg`), MAIN, join(tmp, `${v.id}-m`));
  return { ...v, n: i + 1, small, main };
});
rmSync(tmp, { recursive: true, force: true });

const img = (src, size, cls = '') => `<img class="${cls}" src="${src}" width="${size}" height="${size}" alt="">`;

const glyphs = {
  wifi: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1.5 6.2a9.5 9.5 0 0 1 13 0M3.8 8.6a6.2 6.2 0 0 1 8.4 0M6 11a3 3 0 0 1 4 0" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="13.2" r="1" fill="currentColor"/></svg>',
  volume:
    '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M2 6h2.5L8 3v10L4.5 10H2Z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.4 3.8a6 6 0 0 1 0 8.4" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>',
  up: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M4.5 9.5 8 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const tray = (v, theme) => `
  <div class="bar ${theme} tray">
    <span class="tglyph">${glyphs.up}</span>
    ${img(v.small[16], 16, 'tray-icon')}
    <span class="tglyph">${glyphs.wifi}</span>
    <span class="tglyph">${glyphs.volume}</span>
    <span class="clock"><span>21:47</span><span>08.12.2026</span></span>
  </div>`;

const sizes = (v, theme) => `
  <div class="sizes ${theme}">
    <figure>${img(v.small[16], 16)}<figcaption>16</figcaption></figure>
    <figure>${img(v.small[24], 24)}<figcaption>24</figcaption></figure>
    <figure>${img(v.main[32], 32)}<figcaption>32</figcaption></figure>
    <figure>${img(v.main[48], 48)}<figcaption>48</figcaption></figure>
  </div>`;

const card = (v) => `
<section class="card" id="v${v.n}">
  <div class="hero">${inline(`${v.id}.svg`, 'big')}</div>
  <div class="body">
    <h2><span class="num">${v.n}</span>${v.name}</h2>
    <p class="idea">${v.idea}</p>
    <div class="grid">
      <div class="cell">
        <h3>Тёмная панель задач</h3>
        ${sizes(v, 'dark')}
      </div>
      <div class="cell">
        <h3>Светлая панель задач</h3>
        ${sizes(v, 'light')}
      </div>
      <div class="cell">
        <h3>Пиксели: 16 ×6 и 32 ×3</h3>
        <div class="zoom">
          <span class="zbox dark">${img(v.small[16], 96, 'px')}</span>
          <span class="zbox light">${img(v.small[16], 96, 'px')}</span>
          <span class="zbox dark">${img(v.main[32], 96, 'px')}</span>
        </div>
      </div>
      <div class="cell">
        <h3>Трей</h3>
        ${tray(v, 'dark')}
        ${tray(v, 'light')}
      </div>
      <div class="cell">
        <h3>Заголовок окна LolBuff</h3>
        <div class="titlebar">${inline(`${v.id}-small.svg`, 'mono')}<span>LolBuff</span></div>
        <div class="titlebar brass">${inline(`${v.id}-small.svg`, 'mono')}<span>LolBuff</span></div>
      </div>
    </div>
  </div>
</section>`;

const strip = (theme) => `
  <div class="bar ${theme} taskbar">
    <span class="start"></span>
    ${data.map((v) => `<span class="app${v.n === 1 ? ' active' : ''}">${img(v.small[24], 24)}<i>${v.n}</i></span>`).join('')}
  </div>`;

const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Иконка LolBuff</title>
<style>
@font-face { font-family: 'Golos Text Variable'; font-weight: 400 900; font-display: swap;
  src: url('../../node_modules/@fontsource-variable/golos-text/files/golos-text-cyrillic-wght-normal.woff2') format('woff2');
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116; }
@font-face { font-family: 'Golos Text Variable'; font-weight: 400 900; font-display: swap;
  src: url('../../node_modules/@fontsource-variable/golos-text/files/golos-text-latin-wght-normal.woff2') format('woff2'); }
:root {
  --abyss: #0c121b; --ground: #141b25; --panel: #1a232f; --raised: #232e3b; --line: #2c3847; --line-soft: #222c38;
  --ink: #e4e8ee; --ink-2: #a8b2c0; --ink-3: #8491a1; --brass: #d6aa52;
  --tb-dark: #1c1c1c; --tb-light: #e8e8e8;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--ground); color: var(--ink);
  font: 14px/1.45 'Golos Text Variable', 'Segoe UI', system-ui, sans-serif; }
main { max-width: 1120px; margin: 0 auto; padding: 28px 20px 48px; }
header h1 { font-size: 23px; line-height: 1.2; margin: 0 0 6px; font-weight: 650; }
header p { margin: 0 0 18px; color: var(--ink-2); max-width: 70ch; }
.overview { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 28px; }

.bar { display: flex; align-items: center; height: 40px; border-radius: 6px; padding: 0 8px; }
.bar.dark { background: var(--tb-dark); color: #fff; }
.bar.light { background: var(--tb-light); color: #111; }
.taskbar { gap: 2px; }
.taskbar .start { width: 16px; height: 16px; margin: 0 14px 0 6px; border-radius: 2px;
  background: linear-gradient(currentColor 0 0) 0 0/7px 7px no-repeat, linear-gradient(currentColor 0 0) 9px 0/7px 7px no-repeat,
              linear-gradient(currentColor 0 0) 0 9px/7px 7px no-repeat, linear-gradient(currentColor 0 0) 9px 9px/7px 7px no-repeat; opacity: .85; }
.taskbar .app { position: relative; display: grid; place-items: center; width: 48px; height: 40px; }
.taskbar .app i { position: absolute; bottom: -18px; font-style: normal; font-size: 11px; color: var(--ink-3); }
.taskbar .app.active::after { content: ''; position: absolute; left: 6px; right: 6px; bottom: 0; height: 2px; background: #76b9ed; }
.bar.light .app.active::after { background: #0067c0; }

.card { display: grid; grid-template-columns: 220px 1fr; gap: 24px; padding: 20px; margin-bottom: 16px;
  background: var(--panel); border: 1px solid var(--line-soft); border-radius: 10px; }
.hero { display: grid; place-items: center; align-self: start; aspect-ratio: 1; border-radius: 8px; background: var(--abyss); padding: 18px; }
.hero .big { width: 100%; height: auto; display: block; }
h2 { display: flex; align-items: baseline; gap: 10px; margin: 2px 0 4px; font-size: 19px; font-weight: 650; }
h2 .num { color: var(--brass); font-variant-numeric: tabular-nums; }
.idea { margin: 0 0 14px; color: var(--ink-2); max-width: 72ch; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; }
h3 { margin: 0 0 6px; font-size: 12px; font-weight: 500; color: var(--ink-3); }

.sizes { display: flex; align-items: flex-end; gap: 18px; padding: 12px 14px 8px; border-radius: 6px; min-height: 88px; }
.sizes.dark { background: var(--tb-dark); color: #9a9a9a; }
.sizes.light { background: var(--tb-light); color: #666; }
.sizes figure { margin: 0; display: grid; justify-items: center; gap: 6px; }
.sizes figcaption { font-size: 11px; }

.zoom { display: flex; gap: 8px; }
.zbox { display: grid; place-items: center; width: 104px; height: 104px; border-radius: 6px; }
.zbox.dark { background: var(--tb-dark); }
.zbox.light { background: var(--tb-light); }
img.px { image-rendering: pixelated; }

.tray { justify-content: flex-end; gap: 0; margin-bottom: 6px; padding-right: 10px; }
.tray > * { display: grid; place-items: center; width: 28px; height: 40px; }
.tray .tray-icon { width: 16px; height: 16px; margin: 0 6px; }
.tray .clock { width: auto; margin-left: 8px; font: 11px/1.25 'Segoe UI', system-ui, sans-serif; text-align: center; }

.titlebar { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; margin-bottom: 6px; border-radius: 6px;
  background: var(--abyss); color: var(--ink); font-size: 12px; font-weight: 500; }
.titlebar.brass { background: var(--brass); color: #18120a; }
.titlebar .mono { width: 16px; height: 16px; flex: none; }

/* Силуэт для заголовка окна: значок цветом текста панели, как сейчас в Titlebar.tsx */
.mono .tile, .mono .hide-mono { display: none; }
.mono [fill]:not([fill="none"]) { fill: currentColor; }
.mono [stroke]:not([stroke="none"]) { stroke: currentColor; }
.mono .t2 { opacity: .75; } .mono .t3 { opacity: .55; } .mono .t4 { opacity: .4; }

@media (max-width: 760px) {
  .overview { grid-template-columns: 1fr; }
  .card, .grid { grid-template-columns: 1fr; }
  .hero { max-width: 220px; }
}
</style>
</head>
<body>
<main>
  <header>
    <h1>Иконка LolBuff: шесть вариантов</h1>
    <p>Мелкие размеры здесь — те же пиксели, что попадут в icon.ico. Для 16, 24 и трея взята упрощённая версия каждого значка: без внутренней рамки и мелких деталей. Ответьте номером варианта или напишите, что доработать.</p>
  </header>
  <div class="overview">${strip('dark')}${strip('light')}</div>
  ${data.map(card).join('\n')}
</main>
</body>
</html>
`;

writeFileSync(join(here, 'preview.html'), html);
console.log('preview.html: ' + data.length + ' вариантов');

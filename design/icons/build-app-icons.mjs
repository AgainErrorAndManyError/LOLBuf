// Ставит выбранный вариант иконки в приложение. Запуск из корня проекта: node design/icons/build-app-icons.mjs
//   1. design/icons/app-icon.png — PNG 1024×1024 из основной версии;
//   2. `tauri icon app-icon.png` → src-tauri/icons (папки android и ios удаляются: приложение только под Windows);
//   3. icon.ico пересобирается: кадры 16 и 24 — из упрощённой версии, 32–256 — из основной, каждый отрисован из SVG в своём размере;
//   4. src-tauri/icons/tray.png — значок для трея (32×32, упрощённая версия);
//   5. public/favicon.svg — упрощённая версия.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHOSEN = '06-monogram';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const icons = join(root, 'src-tauri', 'icons');
const tauri = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const main = join(here, `${CHOSEN}.svg`);
const small = join(here, `${CHOSEN}-small.svg`);

const tmp = mkdtempSync(join(tmpdir(), 'lolbuff-icon-'));
const run = (...args) => execFileSync(process.execPath, [tauri, 'icon', ...args], { cwd: root, stdio: 'inherit' });

/** PNG-кадры из SVG: sizes → { size: Buffer }. */
function render(svg, sizes, name) {
  const out = join(tmp, name);
  run(svg, '-o', out, ...sizes.flatMap((s) => ['-p', String(s)]));
  return Object.fromEntries(sizes.map((s) => [s, readFileSync(join(out, `${s}x${s}.png`))]));
}

/** ICO с PNG-кадрами (Windows Vista и новее читает PNG в любом размере). */
function ico(frames) {
  const sizes = Object.keys(frames).map(Number).sort((a, b) => a - b);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(s >= 256 ? 0 : s, e);
    head.writeUInt8(s >= 256 ? 0 : s, e + 1);
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bpp
    head.writeUInt32LE(frames[s].length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += frames[s].length;
  });
  return Buffer.concat([head, ...sizes.map((s) => frames[s])]);
}

try {
  const big = render(main, [1024], 'app');
  writeFileSync(join(here, 'app-icon.png'), big[1024]);

  run(join(here, 'app-icon.png'), '-o', icons);
  rmSync(join(icons, 'android'), { recursive: true, force: true });
  rmSync(join(icons, 'ios'), { recursive: true, force: true });

  const s = render(small, [16, 24, 32], 'small');
  const m = render(main, [32, 48, 64, 256], 'main');
  writeFileSync(join(icons, 'icon.ico'), ico({ 16: s[16], 24: s[24], 32: m[32], 48: m[48], 64: m[64], 256: m[256] }));
  writeFileSync(join(icons, 'tray.png'), s[32]);

  copyFileSync(small, join(root, 'public', 'favicon.svg'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

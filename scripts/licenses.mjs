// Список сторонних библиотек и их лицензий для «Настройки → О программе».
// Запуск: `npm run licenses` (нужен cargo в PATH). Пишет src/features/settings/third-party-licenses.json.
//
// - npm: только то, что попадает в сборку интерфейса (dependencies и их зависимости из package-lock), без devDependencies;
// - Rust: граф `cargo metadata` для Windows от пакета lolbuff, только обычные зависимости (без dev- и build-).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src', 'features', 'settings', 'third-party-licenses.json');

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const list = [];
  for (const [path, p] of Object.entries(lock.packages ?? {})) {
    if (!path || p.dev || p.devOptional || p.link) continue;
    const name = p.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    list.push({ name, version: p.version ?? '', license: normalize(p.license) });
  }
  return dedupe(list);
}

function cargoPackages() {
  const json = execFileSync(
    'cargo',
    ['metadata', '--format-version', '1', '--manifest-path', join(root, 'src-tauri', 'Cargo.toml'), '--filter-platform', 'x86_64-pc-windows-msvc', '--locked'],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  const meta = JSON.parse(json);
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const rootId = meta.resolve.root;
  const seen = new Set();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of nodes.get(id)?.deps ?? []) {
      if (d.dep_kinds.some((k) => k.kind === null)) stack.push(d.pkg);
    }
  }
  seen.delete(rootId);
  return dedupe([...seen].map((id) => byId.get(id)).map((p) => ({ name: p.name, version: p.version, license: normalize(p.license) })));
}

/**
 * `MIT/Apache-2.0` (старая запись) → `Apache-2.0 OR MIT`: варианты «или» по алфавиту, чтобы одинаковые лицензии
 * собрались в одну группу. Пусто → «не указана».
 */
function normalize(license) {
  if (!license) return 'не указана';
  const l = license.replaceAll('/', ' OR ').replace(/\s+/g, ' ').trim();
  if (/[()]| AND /.test(l)) return l;
  return [...new Set(l.split(' OR '))].sort((a, b) => a.localeCompare(b)).join(' OR ');
}

function dedupe(list) {
  const map = new Map(list.map((p) => [`${p.name}@${p.version}`, p]));
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const data = { npm: npmPackages(), cargo: cargoPackages() };
writeFileSync(out, JSON.stringify(data) + '\n');
console.log(`npm: ${data.npm.length}, Rust: ${data.cargo.length} → ${out}`);

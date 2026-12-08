import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import licenseText from '../../../LICENSE?raw';
import { CopyButton } from '../../components/misc';
import { getAppInfo } from '../../lib/api';
import { plural } from '../../lib/format';
import { SettingsGroup } from './ui';

interface Pkg {
  name: string;
  version: string;
  license: string;
}

/** Текст из README: Riot требует показывать его в приложениях на своём API дословно, по-английски. */
const RIOT_NOTICE =
  "LolBuff isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";

/** Значок LolBuff — тот же силуэт, что в рамке окна. */
function Mark() {
  return (
    <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-raised text-brass ring-1 ring-line ring-inset">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <path d="M9 7v18h9" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        <path
          d="M17 7h3.5a4 4 0 0 1 0 8H17m0 0h4.5a5 5 0 0 1 0 10H17"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity=".75"
        />
      </svg>
    </span>
  );
}

export function AboutSettings() {
  const { data: info } = useQuery({ queryKey: ['app-info'], queryFn: getAppInfo, staleTime: Infinity });
  // Список библиотек (~300 строк) грузится отдельным файлом, только когда открыт этот раздел.
  const { data: libs } = useQuery({
    queryKey: ['third-party-licenses'],
    queryFn: async () => (await import('./third-party-licenses.json')).default as { npm: Pkg[]; cargo: Pkg[] },
    staleTime: Infinity,
  });
  const copyright = licenseText.split('\n').find((l) => l.startsWith('Copyright'))?.trim();

  return (
    <>
      <div className="flex items-center gap-4">
        <Mark />
        <div className="min-w-0">
          <p className="text-lg font-semibold">LolBuff</p>
          <p className="text-sm text-ink-3">
            Версия <span className="text-ink-2 tabular-nums">{info?.version ?? '…'}</span>
            {info && <> · Tauri {info.tauriVersion}</>} · статистика League of Legends для EUW
          </p>
        </div>
      </div>
      {info && (
        <div className="-mt-3 flex items-center gap-1 text-xs text-ink-3">
          <span className="shrink-0">Папка данных:</span>
          <span className="min-w-0 truncate font-mono text-ink-2" title={info.dataDir}>
            {info.dataDir}
          </span>
          <CopyButton text={info.dataDir} label="Скопировать путь к папке данных" />
        </div>
      )}

      <SettingsGroup title="Лицензия" hint={`LolBuff распространяется по лицензии MIT${copyright ? ` — ${copyright}` : ''}.`}>
        <Disclosure summary="Текст лицензии MIT">
          <pre className="mt-2 max-h-72 overflow-auto rounded-[8px] border border-line-soft bg-abyss p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
            {licenseText.trim()}
          </pre>
        </Disclosure>
      </SettingsGroup>

      <SettingsGroup title="Riot Games">
        <p lang="en" className="max-w-[68ch] text-sm text-ink-2">
          {RIOT_NOTICE}
        </p>
        <p className="mt-2 max-w-[68ch] text-xs text-ink-3">
          LolBuff не одобрен Riot Games и не выражает взглядов Riot Games или тех, кто официально создаёт и ведёт их игры. Riot Games и все связанные с
          ней названия — товарные знаки Riot Games, Inc.
        </p>
      </SettingsGroup>

      <SettingsGroup
        title="Данные и иконки"
        hint="Статистика — из Riot Games API. Названия, иконки и описания чемпионов, предметов, рун и заклинаний — из Data Dragon (Riot Games), эмблемы рангов и часть иконок — из CommunityDragon. LolBuff хранит их копию в папке данных и не изменяет."
      />

      <SettingsGroup
        title="Сторонние библиотеки"
        hint={
          libs
            ? `LolBuff собран из ${libs.npm.length + libs.cargo.length} открытых библиотек: ${libs.npm.length} в интерфейсе и ${libs.cargo.length} в бэкенде на Rust. Список собирает npm run licenses.`
            : 'Загружаем список…'
        }
      >
        {libs && <LicenseGroups libs={[...libs.npm, ...libs.cargo]} />}
      </SettingsGroup>
    </>
  );
}

function LicenseGroups({ libs }: { libs: Pkg[] }) {
  const groups = new Map<string, Pkg[]>();
  for (const p of libs) groups.set(p.license, [...(groups.get(p.license) ?? []), p]);
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  return (
    <ul className="divide-y divide-line-soft border-y border-line-soft">
      {sorted.map(([license, pkgs]) => (
        <li key={license}>
          <Disclosure
            summary={
              <>
                <span className="min-w-0 flex-1 truncate">{license}</span>
                <span className="shrink-0 text-xs text-ink-3 tabular-nums">
                  {pkgs.length} {plural(pkgs.length, ['библиотека', 'библиотеки', 'библиотек'])}
                </span>
              </>
            }
            row
          >
            <ul className="columns-2 gap-6 pb-3 pl-6 text-xs md:columns-3">
              {pkgs
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((p) => (
                  <li key={`${p.name}@${p.version}`} className="truncate py-0.5 text-ink-2" title={`${p.name} ${p.version}`}>
                    {p.name} <span className="text-ink-4 tabular-nums">{p.version}</span>
                  </li>
                ))}
            </ul>
          </Disclosure>
        </li>
      ))}
    </ul>
  );
}

/** Раскрывающийся блок на <details>: клавиатура и состояние — от браузера. */
function Disclosure({ summary, children, row = false }: { summary: ReactNode; children: ReactNode; row?: boolean }) {
  return (
    <details className="group">
      <summary
        className={
          row
            ? 'flex h-9 cursor-pointer list-none items-center gap-2 text-sm text-ink hover:text-ink [&::-webkit-details-marker]:hidden'
            : 'inline-flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden'
        }
      >
        <ChevronRight size={15} className="shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-90" aria-hidden />
        {summary}
      </summary>
      {children}
    </details>
  );
}

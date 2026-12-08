import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ExternalLink, FolderOpen, GitBranch } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import licenseText from '../../../LICENSE?raw';
import { Collapse, CopyButton } from '../../components/misc';
import { getAppInfo, openDataDir } from '../../lib/api';
import { openExternal } from '../../lib/openExternal';
import { cx } from '../../lib/cx';
import { plural } from '../../lib/format';

interface Pkg {
  name: string;
  version: string;
  license: string;
}

/** Автор — из строки Copyright в LICENSE. */
const AUTHOR = licenseText.match(/Copyright \(c\) \d{4} (.+)/)?.[1]?.trim() ?? '—';
const REPO_URL = 'https://github.com/AgainErrorAndManyError/LOLBuf';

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
  const libCount = libs ? libs.npm.length + libs.cargo.length : null;

  return (
    <>
      <div>
        <div className="flex items-center gap-4">
          <Mark />
          <div className="min-w-0">
            <p className="text-lg font-semibold">LolBuff</p>
            <p className="text-base text-ink-3">
              Версия <span className="text-ink-2 tabular-nums">{info?.version ?? '…'}</span> · статистика League of Legends для EUW
            </p>
          </div>
        </div>
        <dl className="mt-5 grid max-w-[720px] grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2.5 text-sm">
          <dt className="text-ink-3">Автор</dt>
          <dd className="text-ink-2">{AUTHOR}</dd>
          <dt className="text-ink-3">Исходный код</dt>
          <dd>
            <button type="button" className="inline-flex items-center gap-1.5 font-medium text-brass hover:underline" onClick={() => openExternal(REPO_URL).catch(() => {})}>
              <GitBranch size={14} aria-hidden />
              {REPO_URL.replace('https://', '')}
              <ExternalLink size={12} aria-hidden />
            </button>
          </dd>
          {info && (
            <>
              <dt className="text-ink-3">Папка данных</dt>
              <dd className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => openDataDir().catch(() => {})}
                  className="group flex min-w-0 items-center gap-2 rounded-[6px] py-0.5 pr-1.5 text-left hover:bg-raised"
                  title="Открыть папку в Проводнике"
                >
                  <FolderOpen size={15} className="shrink-0 text-brass" aria-hidden />
                  <span className="min-w-0 truncate font-mono text-ink-2 group-hover:text-ink">{info.dataDir}</span>
                </button>
                <CopyButton text={info.dataDir} label="Скопировать путь к папке данных" />
              </dd>
            </>
          )}
        </dl>
        <p className="mt-4 max-w-[72ch] text-sm text-ink-3">Написано с помощью ИИ-ассистента Claude (Anthropic): код, тексты и интерфейс — по замыслу и под проверкой автора.</p>
      </div>

      <div className="flex flex-col gap-2">
        <Accordion title="Лицензия" meta="MIT">
          <p className="text-base text-ink-3">LolBuff распространяется по лицензии MIT{copyright ? ` — ${copyright}` : ''}.</p>
          <pre className="mt-3 max-h-72 overflow-auto rounded-[8px] border border-line-soft bg-abyss p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
            {licenseText.trim()}
          </pre>
        </Accordion>

        <Accordion title="Уведомление Riot Games">
          <p lang="en" className="max-w-[72ch] text-base text-ink-2">
            {RIOT_NOTICE}
          </p>
          <p className="mt-2 max-w-[72ch] text-sm text-ink-3">
            LolBuff не одобрен Riot Games и не выражает взглядов Riot Games или тех, кто официально создаёт и ведёт их игры. Riot Games и все
            связанные с ней названия — товарные знаки Riot Games, Inc.
          </p>
        </Accordion>

        <Accordion title="Данные и иконки" meta="Riot API · Data Dragon">
          <p className="max-w-[72ch] text-base text-ink-3">
            Статистика — из Riot Games API. Названия, иконки и описания чемпионов, предметов, рун и заклинаний — из Data Dragon (Riot Games),
            эмблемы рангов и часть иконок — из CommunityDragon. LolBuff хранит их копию в папке данных и не изменяет.
          </p>
        </Accordion>

        <Accordion title="Сторонние библиотеки" meta={libCount != null ? `${libCount} ${plural(libCount, ['библиотека', 'библиотеки', 'библиотек'])}` : undefined}>
          {libs ? (
            <>
              <p className="mb-2 text-base text-ink-3">
                {libs.npm.length} в интерфейсе и {libs.cargo.length} в бэкенде на Rust. Список собирает npm run licenses.
              </p>
              <LicenseGroups libs={[...libs.npm, ...libs.cargo]} />
            </>
          ) : (
            <p className="text-base text-ink-3">Загружаем список…</p>
          )}
        </Accordion>
      </div>
    </>
  );
}

/** Подблок «О программе»: карточка-заголовок, по щелчку плавно раскрывается. */
function Accordion({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className={cx('rounded-[10px] border transition-colors duration-200', open ? 'border-line bg-panel' : 'border-line-soft hover:border-line')}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          className="flex h-13 w-full items-center gap-3 px-4 text-left"
        >
          <ChevronRight size={17} className={cx('shrink-0 text-ink-3 transition-transform duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]', open && 'rotate-90')} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-md font-semibold">{title}</span>
          {meta && <span className="shrink-0 text-sm text-ink-3">{meta}</span>}
        </button>
      </h3>
      <div id={id}>
        <Collapse open={open}>
          <div className="px-4 pt-0.5 pb-4 pl-11">{children}</div>
        </Collapse>
      </div>
    </section>
  );
}

function LicenseGroups({ libs }: { libs: Pkg[] }) {
  const groups = new Map<string, Pkg[]>();
  for (const p of libs) groups.set(p.license, [...(groups.get(p.license) ?? []), p]);
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  return (
    <ul className="divide-y divide-line-soft border-y border-line-soft">
      {sorted.map(([license, pkgs]) => (
        <LicenseGroup key={license} license={license} pkgs={pkgs} />
      ))}
    </ul>
  );
}

function LicenseGroup({ license, pkgs }: { license: string; pkgs: Pkg[] }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex h-9 w-full items-center gap-2 text-left text-sm text-ink">
        <ChevronRight size={15} className={cx('shrink-0 text-ink-3 transition-transform duration-300', open && 'rotate-90')} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{license}</span>
        <span className="shrink-0 text-xs text-ink-3 tabular-nums">
          {pkgs.length} {plural(pkgs.length, ['библиотека', 'библиотеки', 'библиотек'])}
        </span>
      </button>
      <Collapse open={open}>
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
      </Collapse>
    </li>
  );
}

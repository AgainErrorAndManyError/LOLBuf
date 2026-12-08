import { ChevronDown } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useUi } from '../../app/store';
import { ChampIcon, Inventory, Loadout } from '../../components/GameImg';
import { TimeAgo } from '../../components/misc';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { duration, QUEUE_RU } from '../../lib/format';
import type { MatchSummaryDto } from '../../lib/types';
import { MatchDetailsSkeleton } from './MatchDetailsSkeleton';
import { usePostGame } from '../live/liveState';

// Детали матча — отдельный чанк: рендерятся и грузятся только при раскрытии.
const MatchDetails = lazy(() => import('./MatchDetails'));

/**
 * Колонки ленты, как таблица истории в клиенте Dota: чемпион, ±LP, KDA, длительность, предметы, составы, режим.
 * Ширины фиксированные (иначе строка заголовков не совпадёт с карточками), а свободное место делится
 * поровну между всеми колонками (justify-between) — без одной большой дыры перед режимом.
 * Числовые колонки и составы выровнены по центру, режим — по правому краю.
 * Узко (< 760 px): длительность под KDA, режим под LP, предметы сеткой 4 × 2, заголовков нет.
 */
const COLS =
  'grid-cols-[104px_88px_minmax(0,1fr)_97px] @min-[760px]:grid-cols-[104px_68px_96px_64px_208px_108px] @min-[760px]:justify-between @min-[900px]:grid-cols-[104px_68px_96px_64px_208px_116px_108px]';
const GRID = cx('grid items-center gap-x-3 px-3', COLS);

export function MatchCard({ m }: { m: MatchSummaryDto }) {
  const open = useUi((s) => !!s.expanded[m.matchId]);
  const toggle = useUi((s) => s.toggleExpanded);
  const me = m.me;
  const win = me.win;
  const detailsId = `details-${m.matchId}`;
  // Только что закончившаяся игра (после перехода с «Текущей игры»): рамка на 12 с.
  const fresh = usePostGame((s) => s.highlight === m.matchId);
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => usePostGame.setState({ highlight: null }), 12_000);
    return () => clearTimeout(t);
  }, [fresh]);

  return (
    <article
      aria-label={`${fresh ? 'Только что: ' : ''}${win ? 'Победа' : 'Поражение'}, ${QUEUE_RU[m.queueId]}`}
      className={cx(
        '@container overflow-hidden rounded-[10px] border transition-shadow duration-500',
        win ? 'border-win-line bg-win-tint' : 'border-loss-line bg-loss-tint',
        fresh && 'ring-2 ring-brass ring-offset-2 ring-offset-abyss',
      )}
    >
      <div className="flex cursor-pointer items-stretch" onClick={() => toggle(m.matchId)}>
        <div className={cx(GRID, 'min-w-0 flex-1 py-2')}>
          {/* Чемпион, спеллы, руны, роль */}
          <div className="flex items-center gap-1.5">
            <span className="relative">
              <ChampIcon id={me.championId} size={48} level={me.champLevel} />
              <span className="absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full border border-line bg-abyss text-ink-2">
                <RoleIcon position={me.position} size={12} />
              </span>
            </span>
            <Loadout spells={me.spells} runes={me.runes} size={22} />
          </div>

          {/* Результат: ±LP в рамке. Победа или поражение — цветом карточки. */}
          <div className="@min-[760px]:text-center">
            <span className="sr-only">{win ? 'Победа' : 'Поражение'}</span>
            {m.lpDelta != null ? (
              <span
                className={cx(
                  'inline-flex h-8 min-w-14 items-center justify-center rounded-[8px] border-[3px] px-2.5 text-md font-bold whitespace-nowrap',
                  m.lpDelta >= 0 ? 'border-win/65 text-win' : 'border-loss/65 text-loss',
                )}
                title="Изменение LP за игру"
              >
                {`${m.lpDelta >= 0 ? '+' : '−'}${Math.abs(m.lpDelta)}`}
                <span className="ml-0.5 text-xs font-semibold @min-[760px]:hidden">LP</span>
              </span>
            ) : (
              <span className="inline-flex h-8 items-center text-ink-4" title="Игра без LP">
                —
              </span>
            )}
            {/* Узко: режим под LP */}
            <div className="mt-0.5 text-xs leading-[16px] whitespace-nowrap text-ink-3 @min-[760px]:hidden">
              <div className="text-ink-2">{QUEUE_RU[m.queueId]}</div>
              <TimeAgo ts={m.startTs + m.durationSec * 1000} />
            </div>
          </div>

          {/* KDA; узко — под ним CS и золото */}
          <div className="@min-[760px]:text-center">
            <div className="text-md font-semibold whitespace-nowrap" title="Убийства / смерти / помощь">
              {me.kills} <span className="text-ink-4">/</span> <span className={me.deaths ? 'text-loss' : undefined}>{me.deaths}</span> <span className="text-ink-4">/</span>{' '}
              {me.assists}
            </div>
            <div className="mt-0.5 text-xs text-ink-3 @min-[760px]:hidden">{duration(m.durationSec)}</div>
          </div>

          {/* Длительность матча */}
          <div className="hidden text-center text-sm @min-[760px]:block" title="Длительность матча">
            {duration(m.durationSec)}
          </div>

          {/* Предметы, тринкет и слот задания роли */}
          <Inventory items={me.items} trinket={me.trinket} roleBound={me.position === 'BOTTOM' ? me.roleBoundItem : 0} narrowSize={22} />

          {/* 10 пиков */}
          <div className="hidden justify-center @min-[900px]:flex">
            <div className="grid grid-cols-5 gap-1">
              {m.picks.map((p) => (
                <ChampIcon key={p.puuid} id={p.championId} size={20} self={p.puuid === me.puuid} />
              ))}
            </div>
          </div>

          {/* Режим, когда, сколько длилась — прижаты к правому краю */}
          <div className="hidden min-w-0 text-right text-xs leading-[17px] @min-[760px]:block">
            <div className="truncate text-sm text-ink-2">{QUEUE_RU[m.queueId]}</div>
            <div className="text-ink-3">
              <TimeAgo ts={m.startTs + m.durationSec * 1000} />
            </div>
          </div>
        </div>

        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={open ? 'Свернуть матч' : 'Подробнее о матче'}
          onClick={(e) => {
            e.stopPropagation();
            toggle(m.matchId);
          }}
          className={cx('flex w-9 shrink-0 items-center justify-center transition-colors', win ? 'bg-win-line/50 hover:bg-win-line' : 'bg-loss-line/50 hover:bg-loss-line')}
        >
          <ChevronDown size={18} className={cx('text-ink-2 transition-transform duration-200', open && 'rotate-180')} />
        </button>
      </div>

      <Expand open={open} id={detailsId}>
        <Suspense fallback={<MatchDetailsSkeleton />}>
          <MatchDetails matchId={m.matchId} subjectPuuid={me.puuid} />
        </Suspense>
      </Expand>
    </article>
  );
}

const EXPAND_MS = 320;

/**
 * Подробности раскрываются по высоте (grid-template-rows 0fr → 1fr), а не появляются рывком.
 * При сворачивании содержимое живёт, пока не доиграет анимация. Если строка ленты пересоздаётся
 * уже раскрытой (виртуальный список), анимации нет.
 */
function Expand({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      let inner = 0;
      // Два кадра: сначала браузер рисует закрытое состояние, потом запускаем переход.
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), EXPAND_MS);
    return () => clearTimeout(t);
  }, [open]);
  if (!mounted) return null;
  return (
    <div
      id={id}
      className="grid transition-[grid-template-rows] ease-[cubic-bezier(0.25,1,0.5,1)] motion-reduce:transition-none"
      style={{ gridTemplateRows: shown ? '1fr' : '0fr', transitionDuration: `${EXPAND_MS}ms` }}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="border-t border-black/20 bg-panel">{children}</div>
      </div>
    </div>
  );
}

/** Строка заголовков над лентой — те же колонки, что у карточек. Видна, когда колонки разведены (≥ 760 px). */
export function MatchListHeader() {
  return (
    <div className="@container" aria-hidden>
      <div className="hidden px-px @min-[760px]:flex">
        <div className={cx(GRID, 'h-7 flex-1 text-xs text-ink-3')}>
          <span>Чемпион</span>
          <span className="text-center">LP</span>
          <span className="text-center">KDA</span>
          <span className="text-center">Время</span>
          {/* По центру над шестью предметами: слева слот задания роли (22 + 3 + 4 px), справа тринкет (3 + 4 + 22 px) и остаток колонки 3 px */}
          <span className="pr-[32px] pl-[29px] text-center">Предметы</span>
          <span className="hidden text-center @min-[900px]:block">Составы</span>
          <span className="text-right">Режим</span>
        </div>
        <span className="w-9 shrink-0" />
      </div>
    </div>
  );
}

export function MatchCardSkeleton() {
  return <div className="h-[72px] rounded-[10px] border border-line-soft bg-panel" aria-hidden />;
}

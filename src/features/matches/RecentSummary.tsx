import { useRecentSummary } from '../../app/queries';
import { useUi } from '../../app/store';
import { ChampIcon } from '../../components/GameImg';
import { Skeleton } from '../../components/misc';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { dec1, pct, plural } from '../../lib/format';
import { championName, POSITION_RU } from '../../lib/staticData';
import type { Position, RecentSummaryDto } from '../../lib/types';

const ORDER: Position[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export function RecentSummary({ puuid }: { puuid: string }) {
  const filter = useUi((s) => s.queueFilter);
  const { data, isPlaceholderData } = useRecentSummary(puuid, filter);
  if (!data) return <Skeleton className="h-[138px] rounded-[10px]" />;
  if (data.games === 0) return null;
  return (
    <section
      aria-label={`Сводка за ${data.games} игр`}
      // Порядок: сводка → чемпионы → итог LP → роли. Колонка LP только когда итог известен (без прочерка);
      // без неё роли остаются у правого края, сужается лишь колонка чемпионов.
      className={cx(
        'panel grid items-center',
        data.lpNet != null ? 'grid-cols-[264px_minmax(0,1fr)_148px_auto]' : 'grid-cols-[264px_minmax(0,1fr)_auto]',
        'gap-x-6 px-5 py-4 transition-opacity',
        isPlaceholderData && 'opacity-60',
      )}
    >
      <Overview s={data} />
      <TopChampions s={data} />
      {data.lpNet != null && <LpNet s={data} net={data.lpNet} />}
      <Roles s={data} />
    </section>
  );
}

function Overview({ s }: { s: RecentSummaryDto }) {
  const wr = s.wins / s.games;
  return (
    <div className="flex items-center gap-5">
      <Donut wins={s.wins} losses={s.losses} />
      <div>
        <div className="text-xs text-ink-3" title={`${s.wins} ${plural(s.wins, ['победа', 'победы', 'побед'])}, ${s.losses} ${plural(s.losses, ['поражение', 'поражения', 'поражений'])}`}>
          {s.games} {plural(s.games, ['игра', 'игры', 'игр'])}: <span className="font-semibold text-win">{s.wins}</span>
          <span className="text-ink-4">–</span>
          <span className="font-semibold text-loss">{s.losses}</span>
        </div>
        <div className="mt-1 text-xl font-semibold whitespace-nowrap" title="Среднее за игру: убийства / смерти / помощь">
          {dec1(s.avgKills)} <span className="text-ink-4">/</span> <span className="text-loss">{dec1(s.avgDeaths)}</span> <span className="text-ink-4">/</span> {dec1(s.avgAssists)}
        </div>
        <div className="text-xs text-ink-3">в среднем за игру</div>
      </div>
      <span className="sr-only">Винрейт {pct(wr)}</span>
    </div>
  );
}

/**
 * Итог LP между чемпионами и ролями. Riot не отдаёт LP за игру — приложение считает его по рангу до и после каждой игры,
 * поэтому он известен только для игр после добавления аккаунта: «за последние 9 игр», а не за все 20.
 * Показывается только когда итог есть.
 */
function LpNet({ s, net }: { s: RecentSummaryDto; net: number }) {
  const games = (n: number) => `${n} ${plural(n, ['игру', 'игры', 'игр'])}`;
  const caption = s.lpGames === s.games ? `за ${games(s.games)}` : s.lpGames === 1 ? 'за последнюю игру' : `за последние ${games(s.lpGames)}`;
  const hint =
    s.lpGames === s.games
      ? 'Сумма изменений LP за эти игры.'
      : `Сумма изменений LP за последние ${games(s.lpGames)}. Для более старых LP неизвестен: Riot не отдаёт LP за игру, приложение считает его по рангу до и после игры с момента добавления аккаунта.`;
  return (
    <div className="self-stretch border-x border-line-soft px-6 text-center" title={hint}>
      <div className="flex h-full flex-col items-center justify-center">
        <div className="text-2xl font-bold whitespace-nowrap">
          <span className={net > 0 ? 'text-win' : net < 0 ? 'text-loss' : 'text-ink-2'}>
            {net > 0 ? '+' : net < 0 ? '−' : ''}
            {Math.abs(net)} <span className="text-base font-semibold">LP</span>
          </span>
        </div>
        <div className="text-xs text-ink-3">{caption}</div>
      </div>
    </div>
  );
}

function Donut({ wins, losses }: { wins: number; losses: number }) {
  const size = 84;
  const r = 35;
  const c = 2 * Math.PI * r;
  const total = wins + losses;
  const gap = total && wins && losses ? 3 : 0;
  const winLen = (wins / total) * c;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-loss)" strokeWidth={9} strokeDasharray={`${c - winLen - gap} ${c}`} strokeDashoffset={-(winLen + gap / 2)} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-win)" strokeWidth={9} strokeDasharray={`${Math.max(0, winLen - gap)} ${c}`} strokeDashoffset={-gap / 2} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg font-semibold">{pct(wins / total)}</span>
        <span className="-mt-0.5 text-2xs text-ink-3">побед</span>
      </div>
    </div>
  );
}

function TopChampions({ s }: { s: RecentSummaryDto }) {
  return (
    // По центру своей колонки, а не впритык к сводке слева.
    <div className="min-w-0 justify-self-center">
      <h3 className="mb-2 text-xs text-ink-3">Чемпионы в этих играх</h3>
      {/* Имя — до 112 px, винрейт и счёт сразу за ним, а не у правого края колонки. Три строки всегда: высота не меняется. */}
      <ul className="grid min-h-[88px] grid-cols-[24px_minmax(0,112px)_44px_auto] content-start items-center justify-start gap-x-3 gap-y-2">
        {s.topChampions.map((c) => {
          const wr = c.wins / c.games;
          return (
            <li key={c.championId} className="contents text-sm">
              <ChampIcon id={c.championId} size={24} rounded="full" />
              <span className="truncate text-sm text-ink-2" title={championName(c.championId)}>
                {championName(c.championId)}
              </span>
              <span className={cx('text-right text-sm font-semibold', wr >= 0.6 ? 'text-brass' : 'text-ink')}>{Math.round(wr * 100)}%</span>
              <span className="text-sm whitespace-nowrap" title={`${c.wins} ${plural(c.wins, ['победа', 'победы', 'побед'])}, ${c.games - c.wins} ${plural(c.games - c.wins, ['поражение', 'поражения', 'поражений'])}`}>
                <span className="text-win">{c.wins}</span>
                <span className="text-ink-4">–</span>
                <span className="text-loss">{c.games - c.wins}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Roles({ s }: { s: RecentSummaryDto }) {
  const max = Math.max(1, ...ORDER.map((p) => s.roles[p]));
  return (
    <div>
      <h3 className="mb-2 text-xs text-ink-3">Роли</h3>
      <ul className="flex items-end gap-2.5">
        {ORDER.map((p) => {
          const n = s.roles[p];
          return (
            <li key={p} className="flex flex-col items-center gap-1.5" title={`${POSITION_RU[p]}: ${n} ${plural(n, ['игра', 'игры', 'игр'])}`}>
              <span className="relative flex h-14 w-2.5 items-end overflow-hidden rounded-full bg-ground">
                <span className={cx('block w-full rounded-full transition-[height] duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]', n === max ? 'bg-ink' : 'bg-ink-3')} style={{ height: `${(n / s.games) * 100}%` }} />
              </span>
              <RoleIcon position={p} size={16} className={n ? 'text-ink-2' : 'text-ink-4'} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

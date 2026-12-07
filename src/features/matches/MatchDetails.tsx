import { useMatchDetails, useRanks } from '../../app/queries';
import { ChampIcon, Inventory, Loadout } from '../../components/GameImg';
import { Skeleton } from '../../components/misc';
import { ObjectiveIcon, OBJECTIVE_RU, type ObjectiveKind } from '../../components/Objective';
import { RankInline } from '../../components/Rank';
import { cx } from '../../lib/cx';
import { num } from '../../lib/format';
import type { MatchDetailsDto, ParticipantStatsDto, RankDto, TeamSummaryDto } from '../../lib/types';
import { MatchDetailsSkeleton } from './MatchDetailsSkeleton';
import { useOpenProfile } from './useOpenProfile';

// Заголовок и каждая строка — отдельные сетки, поэтому все колонки, кроме первой, фиксированной ширины:
// с `auto` колонка предметов в заголовке узкая, а в строках широкая — и заголовки съезжают.
// Узкая карточка: CS и золото уходят под KDA, предметы — в два ряда (4 × 20 px + зазоры = 89 px).
// Широкая: слот ботинок + 6 предметов + тринкет по 22 px, зазоры 3 px и два по 7 px = 205 px.
const COLS =
  'grid grid-cols-[minmax(0,1fr)_88px_120px_92px] items-center gap-x-4 @min-[760px]:grid-cols-[minmax(0,1fr)_84px_150px_72px_208px]';

export default function MatchDetails({ matchId, subjectPuuid }: { matchId: string; subjectPuuid: string }) {
  const { data: m } = useMatchDetails(matchId);
  const { data: ranks } = useRanks(matchId, m?.participants.map((p) => p.puuid));
  if (!m) return <MatchDetailsSkeleton />;

  const me = m.participants.find((p) => p.puuid === subjectPuuid)!;
  const myTeam = m.teams.find((t) => t.teamId === me.teamId)!;
  const enemy = m.teams.find((t) => t.teamId !== me.teamId)!;
  const maxDmg = Math.max(...m.participants.flatMap((p) => [p.damageDealt, p.damageTaken]));

  return (
    <div className="py-1">
      <TeamTable m={m} team={myTeam} subjectPuuid={subjectPuuid} ranks={ranks} maxDmg={maxDmg} />
      <TeamsCompare a={myTeam} b={enemy} />
      <TeamTable m={m} team={enemy} subjectPuuid={subjectPuuid} ranks={ranks} maxDmg={maxDmg} />
    </div>
  );
}

function TeamTable({
  m,
  team,
  subjectPuuid,
  ranks,
  maxDmg,
}: {
  m: MatchDetailsDto;
  team: TeamSummaryDto;
  subjectPuuid: string;
  ranks: Record<string, RankDto | null> | undefined;
  maxDmg: number;
}) {
  const players = m.participants.filter((p) => p.teamId === team.teamId);
  const side = team.teamId === 100 ? 'синяя сторона' : 'красная сторона';
  const mine = players.some((p) => p.puuid === subjectPuuid);
  const who = mine ? 'Союзники' : 'Соперники';
  return (
    <table className="w-full text-sm" aria-label={`${who}, ${side}, ${team.win ? 'победа' : 'поражение'}`}>
      <thead>
        <tr className={cx(COLS, 'h-8 px-4 text-xs text-ink-3')}>
          {/* Те же метки, что в блоке итогов: латунь — союзники, серый — соперники. Не синий/красный: их путали со сторонами карты. */}
          <th scope="col" className="flex items-center gap-1.5 text-left font-normal">
            <span className={cx('size-2 shrink-0 rounded-[2px]', mine ? 'bg-brass' : 'bg-ink-4')} aria-hidden />
            <span className="font-semibold text-ink-2">{who}</span> {side}
            <span className="sr-only">, {team.win ? 'победа' : 'поражение'}</span>
          </th>
          <th scope="col" className="text-center font-normal">
            KDA
          </th>
          <th scope="col" className="text-center font-normal" title="Верхняя полоса — урон по чемпионам, нижняя — полученный урон">
            Урон
          </th>
          <th scope="col" className="hidden text-center font-normal @min-[760px]:block" title="Добито миньонов и монстров; заработано золота">
            CS, золото
          </th>
          <th scope="col" className="text-center font-normal">
            Предметы
          </th>
        </tr>
      </thead>
      <tbody>
        {players.map((p) => (
          <PlayerRow key={p.puuid} p={p} self={p.puuid === subjectPuuid} rank={ranks ? (ranks[p.puuid] ?? null) : undefined} maxDmg={maxDmg} />
        ))}
      </tbody>
    </table>
  );
}

function PlayerRow({ p, self, rank, maxDmg }: { p: ParticipantStatsDto; self: boolean; rank: RankDto | null | undefined; maxDmg: number }) {
  const openProfile = useOpenProfile();
  return (
    <tr className={cx(COLS, 'h-12 px-4', self ? 'bg-brass/[0.07]' : 'hover:bg-raised/40')}>
      <td className="flex min-w-0 items-center gap-2">
        <ChampIcon id={p.championId} size={34} level={p.champLevel} self={self} />
        <Loadout spells={p.spells} runes={p.runes} size={16} />
        <div className="ml-1 min-w-0">
          <button
            type="button"
            onClick={() => openProfile(p)}
            disabled={self}
            className={cx('block max-w-full truncate text-left text-sm font-medium', self ? 'cursor-default text-brass' : 'text-ink hover:underline hover:underline-offset-2')}
            title={self ? undefined : `Открыть профиль ${p.riotIdGameName}#${p.riotIdTagline}`}
          >
            {p.riotIdGameName}
            <span className="font-normal text-ink-3">#{p.riotIdTagline}</span>
          </button>
          <div className="text-xs text-ink-2">{rank === undefined ? <Skeleton className="mt-1 h-3 w-20" /> : <RankInline rank={rank} />}</div>
        </div>
      </td>
      <td className="text-center">
        <div className="text-sm font-medium whitespace-nowrap">
          {p.kills} <span className="text-ink-4">/</span> <span className="text-loss">{p.deaths}</span> <span className="text-ink-4">/</span> {p.assists}
        </div>
        <div className="text-2xs whitespace-nowrap text-ink-3 @min-[760px]:hidden">
          {p.cs} CS, {num(p.gold)}
        </div>
      </td>
      <td>
        <DmgBar value={p.damageDealt} max={maxDmg} tone="dealt" />
        <DmgBar value={p.damageTaken} max={maxDmg} tone="taken" />
      </td>
      <td className="hidden text-center @min-[760px]:block">
        <div className="text-sm">{p.cs}</div>
        <div className="text-xs whitespace-nowrap text-ink-3" title="Заработано золота">
          {num(p.gold)}
        </div>
      </td>
      <td>
        <Inventory items={p.items} trinket={p.trinket} roleBound={p.position === 'BOTTOM' ? p.roleBoundItem : 0} narrowSize={20} />
      </td>
    </tr>
  );
}

function DmgBar({ value, max, tone }: { value: number; max: number; tone: 'dealt' | 'taken' }) {
  return (
    <div className="flex items-center gap-2" title={`${tone === 'dealt' ? 'Нанесено чемпионам' : 'Получено'}: ${num(value)}`}>
      <span className={cx('w-12 text-right text-xs', tone === 'dealt' ? 'text-ink' : 'text-ink-3')}>{num(value)}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ground">
        <span className={cx('block h-full rounded-full', tone === 'dealt' ? 'bg-ink-2' : 'bg-ink-4')} style={{ width: `${(value / max) * 100}%` }} />
      </span>
    </div>
  );
}

// От края блока к центру, тремя группами: барон, герольд, воидгрубы | драконы | башни, ингибиторы.
// Справа тот же порядок зеркально.
const OBJ_GROUPS: { kind: ObjectiveKind; key: keyof TeamSummaryDto }[][] = [
  [
    { kind: 'baron', key: 'barons' },
    { kind: 'herald', key: 'heralds' },
    { kind: 'grub', key: 'grubs' },
  ],
  [{ kind: 'dragon', key: 'dragons' }],
  [
    { kind: 'tower', key: 'towers' },
    { kind: 'inhibitor', key: 'inhibitors' },
  ],
];

function Objectives({ t, mirror }: { t: TeamSummaryDto; mirror?: boolean }) {
  return (
    <ul className={cx('flex flex-wrap gap-x-4 gap-y-1.5 @min-[1000px]:gap-x-6', mirror && 'flex-row-reverse')} aria-label={t.teamId === 100 ? 'Объекты синей стороны' : 'Объекты красной стороны'}>
      {OBJ_GROUPS.map((group, gi) => (
        <li key={gi}>
          <ul className={cx('flex gap-2', mirror && 'flex-row-reverse')}>
            {group.map(({ kind, key }) => (
              <li key={kind} className={cx('flex items-center gap-1 text-sm text-ink-2', mirror && 'flex-row-reverse')} title={OBJECTIVE_RU[kind]}>
                <ObjectiveIcon kind={kind} size={18} />
                <span className="sr-only">{OBJECTIVE_RU[kind]}:</span>
                {t[key] as number}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/**
 * Итог убийств и золота: слева — команда владельца профиля.
 * Цвета не победа/поражение и не стороны карты: союзники — латунь («мои»), соперники — серый.
 * Иначе синие цифры у игрока красной стороны читались как «синяя сторона».
 */
function TeamsCompare({ a, b }: { a: TeamSummaryDto; b: TeamSummaryDto }) {
  const row = (label: string, x: number, y: number) => {
    const share = x + y ? x / (x + y) : 0.5;
    return (
      <div>
        <span className="sr-only">
          {label}: союзники {num(x)}, соперники {num(y)}
        </span>
        <div className="grid grid-cols-[1fr_auto_1fr] items-baseline gap-3" aria-hidden>
          <span className="text-md font-semibold whitespace-nowrap text-ink">{num(x)}</span>
          <span className="text-xs text-ink-3">{label}</span>
          <span className="text-right text-md font-semibold whitespace-nowrap text-ink-2">{num(y)}</span>
        </div>
        <div className="mt-1 flex h-1.5 gap-0.5" aria-hidden>
          <span className="rounded-l-full bg-brass" style={{ width: `${share * 100}%` }} />
          <span className="flex-1 rounded-r-full bg-ink-4" />
        </div>
      </div>
    );
  };
  return (
    <div className="my-2 grid grid-cols-2 items-center gap-x-6 gap-y-3 border-y border-line-soft bg-ground px-4 py-3 @min-[760px]:grid-cols-[1fr_minmax(220px,280px)_1fr] @min-[1000px]:grid-cols-[1fr_minmax(240px,380px)_1fr]">
      <div className="space-y-2">
        <TeamLegend label="Союзники" swatch="bg-brass" />
        <Objectives t={a} />
      </div>
      <div className="order-last col-span-2 space-y-2.5 @min-[760px]:order-none @min-[760px]:col-span-1">
        {row('Убийства', a.kills, b.kills)}
        {row('Золото', a.gold, b.gold)}
      </div>
      <div className="space-y-2">
        <TeamLegend label="Соперники" swatch="bg-ink-4" end />
        <Objectives t={b} mirror />
      </div>
    </div>
  );
}

function TeamLegend({ label, swatch, end }: { label: string; swatch: string; end?: boolean }) {
  return (
    <div className={cx('flex items-center gap-1.5 text-xs font-medium text-ink-2', end && 'flex-row-reverse')}>
      <span className={cx('size-2 rounded-[2px]', swatch)} aria-hidden />
      {label}
    </div>
  );
}

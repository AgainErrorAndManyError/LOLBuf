import { LoaderCircle, Swords } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import { useLiveForms, useLiveGame, useProfile } from '../../app/queries';
import { useUi } from '../../app/store';
import { ChampIcon, Loadout } from '../../components/GameImg';
import { Skeleton } from '../../components/misc';
import { RankEmblem } from '../../components/Rank';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { pct, plural } from '../../lib/format';
import { rankLabel } from '../../lib/rank';
import { championIcon, championName } from '../../lib/staticData';
import type { LiveFormsStateDto, LiveGameDto, LiveParticipantDto, Position, RecentGameDto } from '../../lib/types';
import { useScrollElement } from '../../app/scroll';
import { useOpenProfile } from '../matches/useOpenProfile';

const ORDER: Position[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export function LiveView({ puuid }: { puuid: string }) {
  const { data: game, isPending, refetch, isFetching } = useLiveGame(puuid);
  const { data: profile } = useProfile(puuid);
  const epoch = useUi((s) => s.liveEpoch);
  const forms = useLiveForms(game, epoch);

  if (isPending) return <Skeleton className="mt-5 h-[480px] rounded-[10px]" />;
  if (!game) {
    const own = profile?.account.isOwn ?? true;
    return (
      <div className="panel mt-5 flex flex-col items-center px-6 py-14 text-center">
        <Swords size={28} className="text-ink-3" />
        <p className="mt-3 text-md font-semibold">{own ? 'Сейчас вы не в игре' : `${profile?.account.gameName ?? 'Игрок'} сейчас не в игре`}</p>
        <p className="mt-1 max-w-[46ch] text-sm text-ink-3">
          {own
            ? 'Пока открыт LolBuff, он раз в 2 минуты проверяет, не началась ли игра, и сам откроет эту вкладку: составы, руны и баны.'
            : 'Проверяем через Spectator API. Если игра только началась, повторите через минуту.'}
        </p>
        <button type="button" className="btn btn-secondary mt-5" onClick={() => refetch()} disabled={isFetching}>
          {isFetching && <LoaderCircle size={14} className="animate-spin-slow" />}
          Проверить сейчас
        </button>
      </div>
    );
  }

  const me = game.participants.find((p) => p.puuid === game.subjectPuuid)!;
  const mine = game.participants.filter((p) => p.teamId === me.teamId);
  const theirs = game.participants.filter((p) => p.teamId !== me.teamId);
  const own = profile?.account.isOwn ?? true;

  return <LiveTeams game={game} me={me} mine={mine} theirs={theirs} own={own} forms={forms} />;
}

/**
 * Обе команды занимают ровно высоту окна: строки растягиваются под свободное место, а вместе с ними
 * растут иконки и шрифт (три ступени). В низком окне строки не меньше 50 px — тогда страница прокручивается.
 */
function LiveTeams({ game, me, mine, theirs, own, forms }: { game: LiveGameDto; me: LiveParticipantDto; mine: LiveParticipantDto[]; theirs: LiveParticipantDto[]; own: boolean; forms: LiveFormsStateDto | null }) {
  const [setEl, box] = useLiveBox();
  // Отступ сверху 16 + две панели (шапка 44, рамки 2, пять строк; граница строки входит в её высоту) + зазор 10.
  const rowH = Math.max(50, Math.min(76, Math.floor((box.h - 118) / 10)));
  const size = sizeFor(rowH);
  const layout = formLayout(box.w, size);
  return (
    <div ref={setEl} className="space-y-2.5 pt-4">
      <TeamPanel title={own ? 'Ваша команда' : `Команда ${me.riotIdGameName}`} game={game} players={mine} forms={forms} layout={layout} size={size} rowH={rowH} />
      <TeamPanel title="Соперники" game={game} players={theirs} forms={forms} layout={layout} size={size} rowH={rowH} />
    </div>
  );
}

/** Ширина блока и высота, что осталась до низа окна (минус нижний отступ страницы 32 px). */
function useLiveBox(): [(el: HTMLDivElement | null) => void, { w: number; h: number }] {
  const scrollEl = useScrollElement();
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!el || !scrollEl) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const top = r.top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
      const next = { w: r.width, h: scrollEl.clientHeight - top - 32 };
      setBox((b) => (Math.abs(b.w - next.w) > 0.5 || Math.abs(b.h - next.h) > 0.5 ? next : b));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    if (scrollEl.firstElementChild) ro.observe(scrollEl.firstElementChild);
    return () => ro.disconnect();
  }, [el, scrollEl]);
  return [setEl, box];
}

interface RowSize {
  role: number;
  champ: number;
  loadout: number;
  emblem: number;
  tile: number;
  name: string;
  rank: string;
  wr: string;
}

const SIZES: Record<'s' | 'm' | 'l', RowSize> = {
  s: { role: 16, champ: 36, loadout: 17, emblem: 18, tile: 22, name: 'text-sm', rank: 'text-xs', wr: 'text-sm' },
  m: { role: 18, champ: 44, loadout: 21, emblem: 22, tile: 26, name: 'text-base', rank: 'text-sm', wr: 'text-base' },
  l: { role: 20, champ: 50, loadout: 24, emblem: 24, tile: 30, name: 'text-md', rank: 'text-sm', wr: 'text-md' },
};

const sizeFor = (rowH: number) => (rowH >= 68 ? SIZES.l : rowH >= 58 ? SIZES.m : SIZES.s);

const TILE_GAP = 3;
const SUMMARY_W = 92;
const WR_W = 60;
const stripWidth = (n: number, tile: number) => n * tile + (n - 1) * TILE_GAP;

interface FormLayout {
  /** Сколько последних игр показать иконками: 15, если влезают в строку, иначе 10. Винрейт — всегда за все 20. */
  n: number;
  /** Не влезают даже 10 — форма уходит второй строкой под ник. */
  wrap: boolean;
}

function formLayout(w: number, z: RowSize): FormLayout {
  // Отступы 32 + роль + чемпион и руны + ник от 180 + винрейт + 4 зазора по 14 + сводка справа.
  const champW = z.champ + 6 + z.loadout * 2 + 2;
  const inline = w - (32 + z.role + champW + 180 + WR_W + 4 * 14 + 10 + SUMMARY_W);
  for (const n of [15, 10]) if (inline >= stripWidth(n, z.tile)) return { n, wrap: false };
  const below = w - (32 + z.role + 14 + 10 + SUMMARY_W);
  return { n: below >= stripWidth(15, z.tile) ? 15 : 10, wrap: true };
}

function TeamPanel({
  title,
  game,
  players,
  forms,
  layout,
  size,
  rowH,
}: {
  title: string;
  game: LiveGameDto;
  players: LiveParticipantDto[];
  forms: LiveFormsStateDto | null;
  layout: FormLayout;
  size: RowSize;
  rowH: number;
}) {
  const teamId = players[0]?.teamId;
  const sorted = [...players].sort((a, b) => ORDER.indexOf(a.position ?? 'MIDDLE') - ORDER.indexOf(b.position ?? 'MIDDLE'));
  const bans = game.bans.filter((b) => b.teamId === teamId);
  return (
    <section className="panel overflow-hidden" aria-label={title}>
      <div className="flex h-11 items-center justify-between gap-x-6 px-4">
        <h2 className="text-base font-semibold">
          {title} <span className="text-sm font-normal text-ink-3">({teamId === 100 ? 'синяя сторона' : 'красная сторона'})</span>
        </h2>
        <div className="flex items-center gap-1.5">
          <span className="mr-0.5 text-xs text-ink-3">Баны</span>
          {bans.map((b) => (
            <span key={b.championId} className="relative" title={`Бан: ${championName(b.championId)}`}>
              <ChampIcon id={b.championId} size={24} className="opacity-60 grayscale" />
              <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[5px]" aria-hidden>
                <span className="absolute top-1/2 left-1/2 h-[1.5px] w-[140%] -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-loss/80" />
              </span>
            </span>
          ))}
        </div>
      </div>
      <ul>
        {sorted.map((p) => (
          <PlayerRow key={p.puuid} p={p} self={p.puuid === game.subjectPuuid} forms={forms} layout={layout} size={size} rowH={rowH} />
        ))}
      </ul>
    </section>
  );
}

function PlayerRow({ p, self, forms, layout, size: z, rowH }: { p: LiveParticipantDto; self: boolean; forms: LiveFormsStateDto | null; layout: FormLayout; size: RowSize; rowH: number }) {
  const openProfile = useOpenProfile();
  const games = forms?.loaded[p.puuid];
  const pending = forms ? forms.order.filter((x) => !forms.loaded[x]) : [];
  const queuePos = pending.indexOf(p.puuid);
  const rank = p.rank;
  return (
    <li
      className={cx('grid items-center gap-x-3.5 gap-y-1.5 border-t border-line-soft px-4', layout.wrap && 'py-2', self && 'bg-brass/[0.07]')}
      style={{
        gridTemplateColumns: layout.wrap ? `${z.role}px auto minmax(0,1fr) ${WR_W}px` : `${z.role}px auto minmax(180px,1fr) ${WR_W}px auto`,
        height: layout.wrap ? undefined : rowH,
      }}
    >
      {p.position ? <RoleIcon position={p.position} size={z.role} className="text-ink-3" /> : <span />}
      <div className="flex items-center gap-1.5">
        <ChampIcon id={p.championId} size={z.champ} self={self} />
        <Loadout spells={p.spells} runes={p.runes} size={z.loadout} />
      </div>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => openProfile(p.puuid)}
            disabled={self}
            className={cx('min-w-0 truncate text-left font-medium', z.name, self ? 'cursor-default text-brass' : 'hover:underline hover:underline-offset-2')}
            title={self ? undefined : `Открыть профиль ${p.riotIdGameName}#${p.riotIdTagline}`}
          >
            {p.riotIdGameName}
            <span className="font-normal text-ink-3">#{p.riotIdTagline}</span>
          </button>
          {p.summonerLevel != null && <LevelBadge level={p.summonerLevel} />}
        </div>
        <div className={cx('mt-0.5 flex items-center gap-1.5 text-ink-2', z.rank)}>
          {rank ? (
            <>
              <RankEmblem tier={rank.tier} size={z.emblem} />
              {rankLabel(rank)}
            </>
          ) : (
            <span className="text-ink-3">Без ранга</span>
          )}
        </div>
      </div>
      <SeasonRecord rank={rank} size={z} />
      {/* Форма — своей колонкой справа; если не влезают даже 10 игр, второй строкой под ником */}
      <div className={layout.wrap ? 'col-span-3 col-start-2' : undefined}>
        <FormStrip games={games} n={layout.n} tile={z.tile} queuePos={queuePos} fromCache={self} />
      </div>
    </li>
  );
}

/** Уровень аккаунта. До 60 — латунью: скорее всего, новый аккаунт или смурф. */
function LevelBadge({ level }: { level: number }) {
  const fresh = level < 60;
  return (
    <span
      className={cx('shrink-0 rounded-[5px] border px-1.5 text-2xs leading-[18px] font-semibold tabular-nums', fresh ? 'border-brass/50 text-brass' : 'border-line text-ink-3')}
      title={fresh ? `Уровень аккаунта ${level}: похоже на новый аккаунт` : `Уровень аккаунта ${level}`}
    >
      {level} ур
    </span>
  );
}

/** Винрейт и число игр в ранговой очереди за сезон — отдельной колонкой, чтобы сравнивать игроков взглядом сверху вниз. */
function SeasonRecord({ rank, size }: { rank: LiveParticipantDto['rank']; size: RowSize }) {
  if (!rank) return <span className="text-right text-sm text-ink-4">—</span>;
  const games = rank.wins + rank.losses;
  return (
    <div className="text-right" title={`Ранговые за сезон: ${rank.wins} побед, ${rank.losses} поражений`}>
      <div className={cx('font-semibold', size.wr)}>{pct(rank.wins / games)}</div>
      <div className="text-xs whitespace-nowrap text-ink-3">
        {games} {plural(games, ['игра', 'игры', 'игр'])}
      </div>
    </div>
  );
}

/** Последние игры одной строкой (иконка чемпиона в рамке цвета результата, свежие слева) и винрейт за 20. */
function FormStrip({ games, n, tile, queuePos, fromCache }: { games: RecentGameDto[] | undefined; n: number; tile: number; queuePos: number; fromCache: boolean }) {
  if (!games) {
    return (
      <div className="flex items-center gap-2.5">
        <div className="flex gap-[3px]" aria-hidden>
          {Array.from({ length: n }, (_, i) => (
            <span key={i} className="rounded-[5px] bg-ground" style={{ width: tile, height: tile }} />
          ))}
        </div>
        <span className="flex items-center gap-1.5 text-xs whitespace-nowrap text-ink-3" style={{ width: SUMMARY_W }}>
          {queuePos === 0 ? (
            <>
              <LoaderCircle size={13} className="animate-spin-slow" />
              загружаем
            </>
          ) : queuePos > 0 ? (
            `в очереди: ${queuePos + 1}-й`
          ) : (
            'ожидание'
          )}
        </span>
      </div>
    );
  }
  // Иконками — последние n (15 или 10), а винрейт и счёт — за все загруженные 20 игр.
  const shown = games.slice(0, n);
  const total = games.length;
  const wins = games.filter((g) => g.win).length;
  return (
    <div className="flex animate-fade items-center gap-2.5">
      <ol className="flex gap-[3px]" aria-label={`Последние ${shown.length} игр иконками`}>
        {shown.map((g) => (
          // Рамка — фон с внутренним отступом 2 px, внутренний радиус = внешний − 2: толщина одинакова со всех сторон.
          // flex убирает строчный зазор под картинкой, из-за которого снизу рамка была толще.
          <li
            key={g.matchId}
            className={cx('flex rounded-[5px] p-[2px]', g.win ? 'bg-win' : 'bg-loss')}
            style={{ width: tile, height: tile }}
            title={`${championName(g.championId)}: ${g.win ? 'победа' : 'поражение'}`}
          >
            <span className="block size-full overflow-hidden rounded-[3px] bg-raised">
              <img src={championIcon(g.championId)} alt={championName(g.championId)} loading="lazy" decoding="async" draggable={false} className="block size-full scale-[1.12] object-cover" />
            </span>
          </li>
        ))}
      </ol>
      <span
        className="leading-4"
        style={{ width: SUMMARY_W }}
        title={`${wins} ${plural(wins, ['победа', 'победы', 'побед'])}, ${total - wins} ${plural(total - wins, ['поражение', 'поражения', 'поражений'])}${fromCache ? '. Своя история — из локальной базы' : ''}`}
      >
        <span className="block text-sm font-semibold whitespace-nowrap">
          {pct(wins / total)}{' '}
          <span className="text-xs">
            <span className="text-win">{wins}</span>
            <span className="text-ink-4">–</span>
            <span className="text-loss">{total - wins}</span>
          </span>
        </span>
        <span className="block text-xs text-ink-3">
          за {total} {plural(total, ['игру', 'игры', 'игр'])}
        </span>
      </span>
    </div>
  );
}

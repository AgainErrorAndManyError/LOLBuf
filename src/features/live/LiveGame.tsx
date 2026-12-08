import { CircleAlert, LoaderCircle, Swords } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import { useLiveForms, useLiveGame, useProfile } from '../../app/queries';
import { lcuTracks, useUi } from '../../app/store';
import { ChampIcon, Loadout } from '../../components/GameImg';
import { Skeleton } from '../../components/misc';
import { RankEmblem } from '../../components/Rank';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { duration, pct, plural, QUEUE_RU } from '../../lib/format';
import { rankLabel } from '../../lib/rank';
import { championIcon, championName } from '../../lib/staticData';
import type { LiveFormsStateDto, LiveGameDto, LiveParticipantDto, Position, QueueId, RecentGameDto } from '../../lib/types';
import { useScrollElement } from '../../app/scroll';
import { useOpenProfile } from '../matches/useOpenProfile';
import { useClock } from './useClock';

/** Сверху вниз; игроки без определённой роли — в конце, в порядке spectator. */
const ORDER: (Position | null)[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', null];
/** Сколько последних игр в полоске (FORM_GAMES в src-tauri/src/sync/live.rs). */
const FORM_GAMES = 10;

export function LiveView({ puuid }: { puuid: string }) {
  const { data: game, isPending } = useLiveGame(puuid);
  const { data: profile } = useProfile(puuid);
  const epoch = useUi((s) => s.liveEpoch);
  const forms = useLiveForms(game, epoch);

  const lcu = useUi((s) => s.lcu);
  const inClient = lcuTracks(lcu, puuid);

  if (isPending) return <Skeleton className="mt-5 h-[480px] rounded-[10px]" />;
  if (!game) {
    const own = profile?.account.isOwn ?? true;
    // Клиент LoL уже в игре, а Spectator API её ещё не отдал (обычно — до конца загрузки).
    if (inClient && lcu?.gameId) {
      return (
        <div className="panel mt-5 flex flex-col items-center px-6 py-14 text-center" aria-live="polite">
          <LoaderCircle size={28} className="animate-spin-slow text-brass" />
          <p className="mt-3 text-md font-semibold">Игра началась — загружаем составы</p>
          <p className="mt-1 max-w-[46ch] text-sm text-ink-3">
            Клиент LoL сообщил о начале игры. Составы, руны и баны появятся, как только их отдаст Spectator API — обычно через несколько секунд.
          </p>
        </div>
      );
    }
    let text: string;
    if (!own) text = 'Проверяем через Spectator API. Если игра только началась, нажмите «Обновить» выше.';
    else if (inClient && lcu?.phase === 'ChampSelect')
      text = 'Идёт выбор чемпионов. Вкладка откроется сама, как только начнётся игра, а роли союзников возьмём из выбора чемпионов.';
    else if (inClient) text = 'Клиент LoL подключён: вкладка откроется сама, как только начнётся игра — составы, руны и баны.';
    else
      text =
        'Пока открыт LolBuff, он раз в 2 минуты проверяет, не началась ли игра, и сам откроет эту вкладку: составы, руны и баны. С запущенным клиентом LoL — сразу. Проверить сейчас — кнопка «Обновить» выше.';
    return (
      <div className="panel mt-5 flex flex-col items-center px-6 py-14 text-center">
        <Swords size={28} className="text-ink-3" />
        <p className="mt-3 text-md font-semibold">
          {!own ? `${profile?.account.gameName ?? 'Игрок'} сейчас не в игре` : inClient && lcu?.phase === 'ChampSelect' ? 'Выбор чемпионов' : 'Сейчас вы не в игре'}
        </p>
        <p className="mt-1 max-w-[46ch] text-sm text-ink-3">{text}</p>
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
  // Отступ сверху 12 + строка состояния 24 + две панели (шапка 44, рамки 2, пять строк; граница строки входит
  // в её высоту) + два зазора по 10.
  const rowH = Math.max(50, Math.min(76, Math.floor((box.h - 148) / 10)));
  const size = sizeFor(rowH);
  const layout = formLayout(box.w, size);
  return (
    <div ref={setEl} className="space-y-2.5 pt-3">
      <LiveStatusLine game={game} forms={forms} />
      <TeamPanel title={own ? 'Ваша команда' : `Команда ${me.riotIdGameName}`} teamId={me.teamId} game={game} players={mine} forms={forms} layout={layout} size={size} rowH={rowH} />
      <TeamPanel title="Соперники" teamId={me.teamId === 100 ? 200 : 100} game={game} players={theirs} forms={forms} layout={layout} size={size} rowH={rowH} />
    </div>
  );
}

/** Очередь, время игры и ход загрузки: ранги игроков и полоски «последние 10 игр». */
function LiveStatusLine({ game, forms }: { game: LiveGameDto; forms: LiveFormsStateDto | null }) {
  const now = useClock();
  const ranksPending = game.participants.filter((p) => p.rankStatus === 'loading').length;
  const total = forms?.order.length ?? 0;
  const done = forms ? forms.order.filter((p) => forms.loaded[p] || forms.failed?.includes(p)).length : 0;
  const status = forms?.status ?? (forms && done === total ? 'done' : 'running');
  const queue = QUEUE_RU[game.queueId as QueueId] ?? 'Игра';

  let progress: React.ReactNode;
  if (!forms) progress = <Busy>Готовим загрузку истории игроков…</Busy>;
  else if (status === 'cancelled') progress = 'Игра закончилась — загрузка истории остановлена';
  else if (status === 'paused') progress = `История игроков: ${done} из ${total}, пауза — ждём ключ Riot API`;
  else if (status === 'done' || done === total) progress = `История игроков загружена: последние ${FORM_GAMES} игр`;
  else
    progress = (
      <Busy>
        История игроков: {done} из {total}
        {ranksPending > 0 && `, ранги: осталось ${ranksPending}`}
      </Busy>
    );

  return (
    <div className="flex h-6 items-center justify-between gap-4 px-1 text-sm text-ink-3" aria-live="polite">
      <span className="flex min-w-0 items-center gap-1.5 truncate">{progress}</span>
      <span className="shrink-0 tabular-nums">
        <span className="text-ink-2">{queue}</span> · {duration(Math.max(0, Math.floor((now - game.startTs) / 1000)))}
      </span>
    </div>
  );
}

function Busy({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LoaderCircle size={13} className="shrink-0 animate-spin-slow" aria-hidden />
      <span className="truncate">{children}</span>
    </>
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
  /** Сколько игр показать иконками — все загруженные (последние 10). */
  n: number;
  /** Не влезают в строку — форма уходит второй строкой под ник. */
  wrap: boolean;
}

function formLayout(w: number, z: RowSize): FormLayout {
  // Отступы 32 + роль + чемпион и руны + ник от 180 + винрейт + 4 зазора по 14 + сводка справа.
  const champW = z.champ + 6 + z.loadout * 2 + 2;
  const inline = w - (32 + z.role + champW + 180 + WR_W + 4 * 14 + 10 + SUMMARY_W);
  return { n: FORM_GAMES, wrap: inline < stripWidth(FORM_GAMES, z.tile) };
}

function TeamPanel({
  title,
  teamId,
  game,
  players,
  forms,
  layout,
  size,
  rowH,
}: {
  title: string;
  teamId: number;
  game: LiveGameDto;
  players: LiveParticipantDto[];
  forms: LiveFormsStateDto | null;
  layout: FormLayout;
  size: RowSize;
  rowH: number;
}) {
  const sorted = [...players].sort((a, b) => ORDER.indexOf(a.position) - ORDER.indexOf(b.position));
  const bans = game.bans.filter((b) => b.teamId === teamId);
  return (
    <section className="panel overflow-hidden" aria-label={title}>
      <div className="flex h-11 items-center justify-between gap-x-6 px-4">
        <h2 className="text-base font-semibold">
          {title} <span className="text-sm font-normal text-ink-3">({teamId === 100 ? 'синяя сторона' : 'красная сторона'})</span>
        </h2>
        <div className="flex items-center gap-1.5">
          <span className="mr-0.5 text-xs text-ink-3">Баны</span>
          {bans.length === 0 && <span className="text-xs text-ink-4">нет</span>}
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
      {/* Боты быстрой игры новых аккаунтов в spectator не приходят вовсе: команда может оказаться пустой. */}
      {sorted.length === 0 && <p className="border-t border-line-soft px-4 py-3 text-sm text-ink-3">Riot не передал состав этой команды — так бывает в играх с ботами.</p>}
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
  const failed = forms?.failed?.includes(p.puuid) ?? false;
  const pending = forms ? forms.order.filter((x) => !forms.loaded[x] && !forms.failed?.includes(x)) : [];
  const queuePos = pending.indexOf(p.puuid);
  const rank = p.rank;
  const bot = p.puuid.startsWith('bot-');
  // Игрок скрыл себя в спектаторе: Riot отдаёт вместо ника имя чемпиона и не даёт PUUID — ни профиля, ни истории.
  const hidden = p.puuid.startsWith('hidden-');
  const stripState: StripState = failed
    ? 'failed'
    : !forms || !forms.order.includes(p.puuid)
      ? 'none'
      : forms.status === 'cancelled'
        ? 'cancelled'
        : forms.status === 'paused'
          ? 'paused'
          : 'queued';
  return (
    <li
      className={cx('grid items-center gap-x-3.5 gap-y-1.5 border-t border-line-soft px-4', layout.wrap && 'py-2', self && 'bg-brass/[0.07]')}
      style={{
        gridTemplateColumns: layout.wrap ? `${z.role}px auto minmax(0,1fr) ${WR_W}px` : `${z.role}px auto minmax(180px,1fr) ${WR_W}px auto`,
        height: layout.wrap ? undefined : rowH,
      }}
    >
      {p.position ? (
        <RoleIcon position={p.position} size={z.role} className="text-ink-3" />
      ) : (
        <span
          className="flex items-center justify-center rounded-full border border-dashed border-ink-4 text-2xs leading-none text-ink-4"
          style={{ width: z.role, height: z.role }}
          title="Роль не определилась: ни таблица чемпионов, ни спеллы не подсказали"
          aria-label="Роль неизвестна"
        >
          ?
        </span>
      )}
      <div className="flex items-center gap-1.5">
        <ChampIcon id={p.championId} size={z.champ} self={self} />
        <Loadout spells={p.spells} runes={p.runes} size={z.loadout} />
      </div>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          {hidden ? (
            <span className={cx('min-w-0 truncate font-medium text-ink-3 italic', z.name)} title="Игрок скрыл себя в спектаторе: Riot не отдаёт ни ник, ни профиль">
              Скрытый игрок
            </span>
          ) : (
            <button
              type="button"
              onClick={() => openProfile(p)}
              disabled={self || bot}
              className={cx('min-w-0 truncate text-left font-medium', z.name, self ? 'cursor-default text-brass' : bot ? 'cursor-default' : 'hover:underline hover:underline-offset-2')}
              title={self || bot ? undefined : `Открыть профиль ${p.riotIdGameName}#${p.riotIdTagline}`}
            >
              {p.riotIdGameName}
              {p.riotIdTagline && <span className="font-normal text-ink-3">#{p.riotIdTagline}</span>}
            </button>
          )}
          {p.summonerLevel != null && <LevelBadge level={p.summonerLevel} />}
        </div>
        <div className={cx('mt-0.5 flex items-center gap-1.5 text-ink-2', z.rank)}>
          {rank ? (
            <>
              <RankEmblem tier={rank.tier} size={z.emblem} />
              {rankLabel(rank)}
            </>
          ) : p.rankStatus === 'loading' ? (
            <>
              <Skeleton className="rounded-full" style={{ width: z.emblem, height: z.emblem }} />
              <Skeleton className="h-3 w-24" />
              <span className="sr-only">Ранг загружается</span>
            </>
          ) : p.rankStatus === 'failed' ? (
            <span className="flex items-center gap-1 text-ink-3" title="league-v4 не ответил. Попробуем снова при следующем обновлении вкладки">
              <CircleAlert size={13} aria-hidden />
              Ранг не загрузился
            </span>
          ) : (
            <span className="text-ink-3">{hidden ? 'Ранг скрыт' : bot ? 'Бот' : 'Без ранга'}</span>
          )}
        </div>
      </div>
      <SeasonRecord rank={rank} loading={p.rankStatus === 'loading'} size={z} />
      {/* Форма — своей колонкой справа; если 10 игр не влезают, второй строкой под ником */}
      <div className={layout.wrap ? 'col-span-3 col-start-2' : undefined}>
        <FormStrip games={games} n={layout.n} tile={z.tile} queuePos={queuePos} state={stripState} fromCache={self} />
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
function SeasonRecord({ rank, loading, size }: { rank: LiveParticipantDto['rank']; loading: boolean; size: RowSize }) {
  if (!rank && loading) return <Skeleton className="ml-auto h-4 w-10" />;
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

/** Что с полоской игрока, пока игр нет: ждёт очереди, пауза, игра закончилась, не загрузилась, не грузится (бот). */
type StripState = 'queued' | 'paused' | 'cancelled' | 'failed' | 'none';

/** Последние игры одной строкой (иконка чемпиона в рамке цвета результата, свежие слева) и винрейт за них. */
function FormStrip({
  games,
  n,
  tile,
  queuePos,
  state,
  fromCache,
}: {
  games: RecentGameDto[] | undefined;
  n: number;
  tile: number;
  queuePos: number;
  state: StripState;
  fromCache: boolean;
}) {
  if (games && games.length === 0) {
    return (
      <div className="flex items-center gap-2.5">
        <span className="text-xs text-ink-3" style={{ width: stripWidth(n, tile) }}>
          Игр {fromCache ? 'в базе' : 'в этой очереди'} пока нет
        </span>
        <span style={{ width: SUMMARY_W }} />
      </div>
    );
  }
  if (!games) {
    return (
      <div className="flex items-center gap-2.5">
        <div className="flex gap-[3px]" aria-hidden>
          {Array.from({ length: n }, (_, i) => (
            <span key={i} className="rounded-[5px] bg-ground" style={{ width: tile, height: tile }} />
          ))}
        </div>
        <span className="flex items-center gap-1.5 text-xs whitespace-nowrap text-ink-3" style={{ width: SUMMARY_W }}>
          {state === 'failed' ? (
            <span title="Match-V5 не ответил. Попробуем снова, когда вкладку откроют заново">не загрузилось</span>
          ) : state === 'cancelled' ? (
            'игра закончилась'
          ) : state === 'paused' ? (
            'пауза'
          ) : state === 'none' ? (
            '—'
          ) : queuePos === 0 ? (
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
  // Иконками — последние n, винрейт и счёт — за все загруженные игры.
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

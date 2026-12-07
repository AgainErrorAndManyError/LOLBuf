import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import { useSeasonChampions } from '../../app/queries';
import { ChampIcon } from '../../components/GameImg';
import { Collapse, PanelTitle, Skeleton } from '../../components/misc';
import { Select } from '../../components/Select';
import { cx } from '../../lib/cx';
import { dec1, kdaRatio, kdaTone, num, plural } from '../../lib/format';
import { championName } from '../../lib/staticData';
import type { ChampionQueueGroup, ChampionSeasonStatDto } from '../../lib/types';

const GROUPS: { value: ChampionQueueGroup; label: string }[] = [
  { value: 'ranked', label: 'Ранговые' },
  { value: 'solo', label: 'Соло/Дуо' },
  { value: 'flex', label: 'Флекс' },
  { value: 'normal', label: 'Обычные' },
];

const SHOWN = 7;

export function SeasonChampions({ puuid }: { puuid: string }) {
  const [group, setGroup] = useState<ChampionQueueGroup>('ranked');
  const [all, setAll] = useState(false);
  const { data, isPlaceholderData } = useSeasonChampions(puuid, group);
  // Очередь, чей список на экране: когда придут данные новой очереди, список появится заново с анимацией.
  const shownGroup = useRef(group);
  if (!isPlaceholderData) shownGroup.current = group;
  const list = data ?? [];

  const renderRow = (c: ChampionSeasonStatDto) => {
    const ratio = kdaRatio(c.avgKills, c.avgDeaths, c.avgAssists);
    const tone = kdaTone(ratio);
    const wr = c.wins / c.games;
    return (
      <li key={c.championId} className="grid grid-cols-[32px_minmax(0,1fr)_auto_54px] items-center gap-3 px-4 py-2 hover:bg-raised/50">
        <ChampIcon id={c.championId} size={32} />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold" title={championName(c.championId)}>
            {championName(c.championId)}
          </div>
          <div className="text-xs text-ink-3" title="Среднее число добитых миньонов и монстров за игру">
            {num(c.avgCs)} CS
          </div>
        </div>
        <div className="text-center">
          <div className={cx('text-sm font-semibold', tone === 'great' ? 'text-brass' : tone === 'good' ? 'text-win' : 'text-ink-2')}>
            {ratio.toFixed(2).replace('.', ',')}:1
          </div>
          <div className="text-xs text-ink-3">
            {dec1(c.avgKills)} / {dec1(c.avgDeaths)} / {dec1(c.avgAssists)}
          </div>
        </div>
        <div className="text-right">
          <div className={cx('text-sm font-semibold', wr >= 0.6 && c.games >= 10 ? 'text-brass' : 'text-ink')}>{Math.round(wr * 100)}%</div>
          <div className="text-xs text-ink-3">
            {c.games} {plural(c.games, ['игра', 'игры', 'игр'])}
          </div>
        </div>
      </li>
    );
  };

  return (
    <section className="panel" aria-label="Чемпионы сезона">
      <PanelTitle
        right={
          <Select
            label="Очередь"
            value={group}
            options={GROUPS}
            onChange={(g) => {
              setGroup(g);
              setAll(false);
            }}
          />
        }
      >
        Чемпионы сезона
      </PanelTitle>

      {!data ? (
        <div className="space-y-2 px-4 pb-4">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-ink-3">В этой очереди за сезон игр нет. Выберите другую очередь в списке.</p>
      ) : (
        <>
          <div key={shownGroup.current} className="animate-rise pb-1">
            <ul>{list.slice(0, SHOWN).map(renderRow)}</ul>
            {/* остальные строки раскрываются плавно */}
            <Collapse open={all}>
              <ul>{list.slice(SHOWN).map(renderRow)}</ul>
            </Collapse>
          </div>
          {list.length > SHOWN && (
            <button type="button" onClick={() => setAll((v) => !v)} className="flex h-10 w-full items-center justify-center gap-1.5 border-t border-line-soft text-sm text-ink-2 hover:bg-raised/50 hover:text-ink">
              {all ? 'Свернуть' : `Показать все (${list.length})`}
              <ChevronDown size={15} className={cx('transition-transform', all && 'rotate-180')} />
            </button>
          )}
        </>
      )}
    </section>
  );
}

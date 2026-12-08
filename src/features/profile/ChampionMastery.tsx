import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { useChampionMastery } from '../../app/queries';
import { ChampIcon } from '../../components/GameImg';
import { Collapse, PanelTitle, Skeleton, TimeAgo } from '../../components/misc';
import { cx } from '../../lib/cx';
import { championName } from '../../lib/staticData';
import type { ChampionMasteryDto } from '../../lib/types';

const SHOWN = 7;

/**
 * Мастерство чемпионов — для чужих профилей вместо чемпионов сезона и стиля игры.
 * Один запрос к Riot (Champion-Mastery-V4), без скачивания матчей. Порядок — по очкам (как отдаёт Riot),
 * но на экране только чемпион, когда на нём играли последний раз и уровень мастерства.
 */
export function ChampionMastery({ puuid }: { puuid: string }) {
  const [all, setAll] = useState(false);
  const { data, isError } = useChampionMastery(puuid);
  const list = data ?? [];

  const renderRow = (m: ChampionMasteryDto) => (
    <li key={m.championId} className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 hover:bg-raised/50">
      <ChampIcon id={m.championId} size={32} />
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold" title={championName(m.championId)}>
          {championName(m.championId)}
        </div>
        <div className="text-xs text-ink-3" title="Последняя игра на чемпионе">
          {m.lastPlayTime > 0 ? <TimeAgo ts={m.lastPlayTime} /> : '—'}
        </div>
      </div>
      <div className="min-w-12 text-right" title="Уровень мастерства">
        <div className="text-md leading-5 font-bold tabular-nums">{m.level}</div>
        <div className="text-2xs text-ink-3">уровень</div>
      </div>
    </li>
  );

  return (
    <section className="panel" aria-labelledby="mastery-title">
      <PanelTitle id="mastery-title" right={<span className="text-xs text-ink-3">за всё время</span>}>
        Мастерство чемпионов
      </PanelTitle>

      {isError ? (
        <p className="px-4 pb-4 text-sm text-ink-3">Не удалось получить мастерство от Riot API.</p>
      ) : !data ? (
        <div className="space-y-2 px-4 pb-4">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-ink-3">Игрок ещё не набрал очков мастерства.</p>
      ) : (
        <>
          <div className="animate-rise pb-1">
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

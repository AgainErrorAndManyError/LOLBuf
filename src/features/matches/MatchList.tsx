import { useVirtualizer } from '@tanstack/react-virtual';
import { useLayoutEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { MATCH_PAGE, useMatches } from '../../app/queries';
import { useScrollElement } from '../../app/scroll';
import { useUi } from '../../app/store';
import { FILTER_RU, plural } from '../../lib/format';
import { MatchCard, MatchCardSkeleton, MatchListHeader } from './MatchCard';

/** Лента матчей: виртуальная, прокручивается вместе со всей страницей. */
export function MatchList({ puuid }: { puuid: string }) {
  const filter = useUi((s) => s.queueFilter);
  const setFilter = useUi((s) => s.setQueueFilter);
  const expanded = useUi((s) => s.expanded);
  const { data, isPlaceholderData, hasNextPage, fetchNextPage, isFetchingNextPage } = useMatches(puuid, filter);
  const scrollEl = useScrollElement();
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const [margin, setMargin] = useState(0);
  // Очередь, чьи матчи сейчас на экране. Пока новые грузятся, видна прежняя лента (полупрозрачной);
  // когда пришли — лента появляется заново с анимацией (ключ ниже).
  const shownFilter = useRef(filter);
  if (!isPlaceholderData) shownFilter.current = filter;

  // Смещение ленты внутри прокручиваемой области: меняется, когда догружается сводка сверху.
  useLayoutEffect(() => {
    const el = listEl;
    if (!el || !scrollEl) return;
    const measure = () => {
      const m = el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
      setMargin((prev) => (Math.abs(prev - m) > 0.5 ? m : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (scrollEl.firstElementChild) ro.observe(scrollEl.firstElementChild);
    return () => ro.disconnect();
  }, [scrollEl, listEl]);

  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const total = data?.pages.at(-1)?.total ?? 0;
  // Пока сезон докачивается, сколько игр всего — неизвестно: пишем «Показано N» без «из».
  const totalKnown = data?.pages.at(-1)?.totalKnown ?? true;
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollEl,
    estimateSize: (i) => (expanded[items[i]?.matchId] ? 640 : 70),
    getItemKey: (i) => items[i].matchId,
    overscan: 4,
    gap: 8,
    scrollMargin: margin,
  });

  if (!data) {
    return (
      <div className="space-y-2" aria-busy>
        {Array.from({ length: 5 }, (_, i) => (
          <MatchCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="panel px-6 py-10 text-center">
        <p className="text-base font-medium">Игр в очереди «{FILTER_RU[filter]}» пока нет</p>
        <p className="mt-1 text-sm text-ink-3">Здесь появятся матчи после первой игры в этом режиме.</p>
        <button type="button" className="btn btn-secondary mt-4" onClick={() => setFilter('all')}>
          Показать все очереди
        </button>
      </div>
    );
  }

  return (
    <div className={isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
      <MatchListHeader />
      {/* scrollMargin меряется от этого блока, поэтому заголовки колонок — снаружи него */}
      <div ref={setListEl}>
      <h2 className="sr-only">История матчей</h2>
      <div key={shownFilter.current} className="animate-rise" style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((row) => (
          <div
            key={row.key}
            data-index={row.index}
            ref={v.measureElement}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${row.start - v.options.scrollMargin}px)` }}
          >
            <MatchCard m={items[row.index]} />
          </div>
        ))}
      </div>
      </div>
      <div className="mt-4 flex flex-col items-center gap-2">
        {hasNextPage && (
          <button type="button" className="btn btn-secondary min-w-48" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
            {isFetchingNextPage && <LoaderCircle size={14} className="animate-spin-slow" />}
            {isFetchingNextPage ? 'Загружаем…' : totalKnown ? `Загрузить ещё ${Math.min(MATCH_PAGE, total - items.length)}` : 'Загрузить ещё'}
          </button>
        )}
        <p className="text-xs text-ink-3">
          {hasNextPage
            ? totalKnown
              ? `Показано ${items.length} из ${total}`
              : `Показано ${items.length}`
            : `Все ${items.length} ${plural(items.length, ['игра', 'игры', 'игр'])} сезона в этой очереди`}
        </p>
      </div>
    </div>
  );
}

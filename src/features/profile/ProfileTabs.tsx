import { useLiveGame } from '../../app/queries';
import { useUi, type Tab } from '../../app/store';
import { useClock } from '../live/useClock';
import { cx } from '../../lib/cx';
import { duration } from '../../lib/format';

export function ProfileTabs({ puuid }: { puuid: string }) {
  const tab = useUi((s) => s.tab);
  const setTab = useUi((s) => s.setTab);
  const { data: live } = useLiveGame(puuid);

  const item = (id: Tab, label: string, extra?: React.ReactNode) => (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={tab === id}
      aria-controls="tabpanel"
      onClick={() => setTab(id)}
      className={cx(
        'relative -mb-px flex h-11 items-center gap-2 border-b-2 px-1 text-base font-medium transition-colors',
        tab === id ? 'border-brass text-ink' : 'border-transparent text-ink-3 hover:text-ink',
      )}
    >
      {label}
      {extra}
    </button>
  );

  return (
    <div role="tablist" aria-label="Разделы профиля" className="flex gap-7 border-b border-line">
      {item('stats', 'Статистика')}
      {item('live', 'Текущая игра', live ? <LiveBadge startTs={live.startTs} /> : null)}
    </div>
  );
}

function LiveBadge({ startTs }: { startTs: number }) {
  const now = useClock();
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-brass/12 px-2 text-xs leading-5 font-semibold text-brass ring-1 ring-brass/35">
      <span className="size-1.5 rounded-full bg-brass" aria-hidden />в игре
      <span className="font-medium text-brass/80">{duration(Math.max(0, Math.floor((now - startTs) / 1000)))}</span>
    </span>
  );
}

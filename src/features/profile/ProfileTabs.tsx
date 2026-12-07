import { useLiveGame, useProfile } from '../../app/queries';
import { useUi, type Tab } from '../../app/store';
import { useIndicator } from '../../components/misc';
import { useClock } from '../live/useClock';
import { cx } from '../../lib/cx';
import { duration } from '../../lib/format';

export function ProfileTabs({ puuid }: { puuid: string }) {
  const tab = useUi((s) => s.tab);
  const setTab = useUi((s) => s.setTab);
  const { data: profile } = useProfile(puuid);
  // Чужой профиль проверяем на игру по кнопке — вкладкой «Текущая игра», а не при каждом открытии профиля.
  const { data: live } = useLiveGame(puuid, profile?.account.isOwn === true || tab === 'live');
  // Полоска под активной вкладкой переезжает плавно, а не перескакивает.
  const [ref, box] = useIndicator<HTMLDivElement>(tab);

  const item = (id: Tab, label: string, extra?: React.ReactNode) => (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={tab === id}
      data-active={tab === id}
      aria-controls="tabpanel"
      onClick={() => setTab(id)}
      className={cx(
        'relative -mb-px flex h-11 items-center gap-2 border-b-2 border-transparent px-1 text-base font-medium transition-colors duration-200',
        tab === id ? 'text-ink' : 'text-ink-3 hover:text-ink',
      )}
    >
      {label}
      {extra}
    </button>
  );

  return (
    <div ref={ref} role="tablist" aria-label="Разделы профиля" className="relative flex gap-7 border-b border-line">
      {item('stats', 'Статистика')}
      {item('live', 'Текущая игра', live ? <LiveBadge startTs={live.startTs} /> : null)}
      {box && (
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-px h-0.5 bg-brass transition-[left,width] duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]"
          style={{ left: box.left, width: box.width }}
        />
      )}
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

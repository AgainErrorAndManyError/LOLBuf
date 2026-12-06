import { usePlayStyle } from '../../app/queries';
import { PanelTitle, Skeleton } from '../../components/misc';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { pct } from '../../lib/format';
import { CLASS_RU, POSITION_RU } from '../../lib/staticData';
import type { Position } from '../../lib/types';

const ORDER: Position[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const CLASS_ICON = (tag: string) =>
  `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-match-history/global/default/roleicon-${tag.toLowerCase()}.png`;

export function PlayStyle({ puuid }: { puuid: string }) {
  const { data } = usePlayStyle(puuid);
  const total = data ? ORDER.reduce((s, p) => s + data.roles[p], 0) : 0;
  const top = data ? ORDER.reduce((a, b) => (data.roles[b] > data.roles[a] ? b : a)) : null;
  const classTotal = data?.classes.reduce((s, c) => s + c.games, 0) ?? 0;

  return (
    <section className="panel" aria-label="Стиль игры">
      <PanelTitle right={<span className="text-xs text-ink-3">ранговые за сезон</span>}>Стиль игры</PanelTitle>
      <div className="px-4 pb-4">
        <h3 className="mb-2 text-sm text-ink-2">Доли ролей</h3>
        {!data ? (
          <Skeleton className="h-[62px]" />
        ) : total === 0 ? (
          <p className="text-sm text-ink-3">Ранговых игр в этом сезоне пока нет.</p>
        ) : (
          <ul className="grid grid-cols-5 gap-1.5">
            {ORDER.map((p) => {
              const share = data.roles[p] / total;
              const lead = p === top;
              return (
                <li
                  key={p}
                  title={`${POSITION_RU[p]}: ${data.roles[p]} игр`}
                  className={cx('flex flex-col items-center gap-1 rounded-[8px] py-2', lead ? 'bg-raised text-ink ring-1 ring-line' : 'bg-ground text-ink-3')}
                >
                  <RoleIcon position={p} size={20} />
                  <span className={cx('text-sm font-semibold', lead ? 'text-ink' : share > 0 ? 'text-ink-2' : 'text-ink-4')}>{pct(share)}</span>
                </li>
              );
            })}
          </ul>
        )}

        <h3 className="mt-4 mb-2 text-sm text-ink-2">Классы чемпионов</h3>
        {!data ? (
          <Skeleton className="h-16" />
        ) : (
          <ul className="space-y-2">
            {data.classes.slice(0, 3).map((c) => {
              const share = classTotal ? c.games / classTotal : 0;
              return (
                <li key={c.tag} className="grid grid-cols-[18px_88px_1fr_36px] items-center gap-2 text-sm">
                  <img src={CLASS_ICON(c.tag)} alt="" className="size-[18px] brightness-[1.6] grayscale" loading="lazy" />
                  <span className="truncate">{CLASS_RU[c.tag]}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-ground">
                    <span className="block h-full rounded-full bg-ink-2" style={{ width: `${share * 100}%` }} />
                  </span>
                  <span className="text-right text-ink-2">{pct(share)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

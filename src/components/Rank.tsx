import { rankLabel } from '../lib/rank';
import { rankEmblem } from '../lib/staticData';
import type { RankDto, Tier } from '../lib/types';
import { cx } from '../lib/cx';

/**
 * Эмблема ранга, одна и та же картинка на любом размере.
 * В квадрате 500×500 эмблема занимает почти всю ширину (у Претендента — с 2 по 499 px),
 * а по высоте — примерно с 50 по 450 px. Поэтому ширину не трогаем, срезаем только
 * пустые поля сверху и снизу: окно 5:4. Масштабировать сильнее нельзя — обрежутся крылья.
 */
export function RankEmblem({ tier, size, className }: { tier: Tier; size: number; className?: string }) {
  const h = Math.round(size * 0.8);
  return (
    <span className={cx('relative inline-block shrink-0 overflow-hidden', className)} style={{ width: size, height: h }} aria-hidden>
      <img
        src={rankEmblem(tier)}
        alt=""
        decoding="async"
        draggable={false}
        className="absolute left-0 block max-w-none"
        style={{ width: size, height: size, top: -(size - h) / 2 }}
      />
    </span>
  );
}

/** Строка «эмблема + Изумруд 4», для таблиц. */
export function RankInline({ rank, lp, className }: { rank: RankDto | null; lp?: boolean; className?: string }) {
  if (!rank) return <span className={cx('text-ink-3', className)}>Без ранга</span>;
  return (
    <span className={cx('inline-flex items-center gap-1.5', className)}>
      <RankEmblem tier={rank.tier} size={20} />
      <span>{rankLabel(rank)}</span>
      {lp && <span className="text-ink-3">{rank.lp} LP</span>}
    </span>
  );
}

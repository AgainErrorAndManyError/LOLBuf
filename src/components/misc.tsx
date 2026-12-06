import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cx } from '../lib/cx';
import { timeAgo } from '../lib/format';

/** Общий «тик» для относительного времени: одна подписка на всё приложение. */
const subs = new Set<() => void>();
setInterval(() => subs.forEach((f) => f()), 30_000);

export function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const f = () => setNow(Date.now());
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  return now;
}

export function TimeAgo({ ts, className }: { ts: number; className?: string }) {
  const now = useNow();
  const date = new Date(ts);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString('ru-RU')} className={className}>
      {timeAgo(ts, now)}
    </time>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => setDone(true),
          () => setDone(false),
        );
      }}
      // Квадратная: подпись «Скопировано» всплывает рядом и не раздувает кнопку пустым местом справа.
      className={cx('relative inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] transition-colors', done ? 'text-brass' : 'text-ink-3 hover:bg-raised hover:text-ink')}
      aria-label={label}
      title={label}
    >
      {done ? <Check size={14} strokeWidth={2.25} /> : <Copy size={14} strokeWidth={2} />}
      <span aria-live="polite" className={done ? 'pointer-events-none absolute left-full ml-1 animate-fade text-xs font-medium whitespace-nowrap' : 'sr-only'}>
        {done ? 'Скопировано' : ''}
      </span>
    </button>
  );
}

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <span className={cx('block rounded-[6px] bg-raised/70', className)} style={style} aria-hidden />;
}

export function PanelTitle({ children, right, id }: { children: React.ReactNode; right?: React.ReactNode; id?: string }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 px-4 pt-3 pb-2">
      <h2 id={id} className="text-base font-semibold text-ink">
        {children}
      </h2>
      {right}
    </div>
  );
}

/** Сегментированный переключатель — для фильтров и мини-выбора очереди. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = 'md',
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-[8px] bg-ground p-0.5 ring-1 ring-line-soft">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'rounded-[6px] font-medium transition-colors',
              size === 'sm' ? 'h-6 px-2 text-xs' : 'h-8 px-3.5 text-sm',
              active ? 'bg-raised text-ink ring-1 ring-brass/60 ring-inset' : 'text-ink-3 hover:text-ink',
              o.disabled && 'opacity-40 hover:text-ink-3',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

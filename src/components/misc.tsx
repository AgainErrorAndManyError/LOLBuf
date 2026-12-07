import { Check, Copy } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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

/**
 * Положение активного элемента внутри контейнера — для «ползунка», который плавно переезжает между пунктами.
 * Активный элемент помечается data-active="true". Пересчитывается при смене пункта и при изменении размеров.
 */
export function useIndicator<T extends HTMLElement>(active: string) {
  const ref = useRef<T>(null);
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const a = el.querySelector<HTMLElement>('[data-active="true"]');
      setBox((prev) => {
        if (!a) return null;
        const next = { left: a.offsetLeft, width: a.offsetWidth };
        return prev && prev.left === next.left && prev.width === next.width ? prev : next;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    // Шрифт Golos догружается после первого замера и меняет ширину пунктов.
    document.fonts.addEventListener('loadingdone', measure);
    document.fonts.ready.then(measure);
    return () => {
      ro.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [active]);
  return [ref, box] as const;
}

/**
 * Плавное закрытие: после open=false элемент ещё ms миллисекунд остаётся в DOM с closing=true,
 * чтобы успела проиграться анимация исчезновения.
 */
export function usePresence(open: boolean, ms: number) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, ms]);
  return { mounted: open || mounted, closing: !open && mounted };
}

const COLLAPSE_MS = 320;

/** Плавно раскрываемый блок (высота через grid-template-rows 0fr → 1fr). Свёрнутое содержимое не в DOM. */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), COLLAPSE_MS);
    return () => clearTimeout(t);
  }, [open]);
  // Только что смонтирован с 0fr: зафиксировать это значение (пересчёт стилей), затем 1fr — иначе не из чего анимировать.
  useLayoutEffect(() => {
    if (open && mounted && !shown && ref.current) {
      ref.current.getBoundingClientRect();
      setShown(true);
    }
  }, [open, mounted, shown]);
  if (!mounted) return null;
  return (
    <div
      ref={ref}
      className="grid transition-[grid-template-rows] ease-[cubic-bezier(0.25,1,0.5,1)] motion-reduce:transition-none"
      style={{ gridTemplateRows: shown ? '1fr' : '0fr', transitionDuration: `${COLLAPSE_MS}ms` }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** Сегментированный переключатель — для фильтров и мини-выбора очереди. Подложка активного пункта переезжает плавно. */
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
  const [ref, box] = useIndicator<HTMLDivElement>(value);
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className="relative inline-flex rounded-[8px] bg-ground p-0.5 ring-1 ring-line-soft">
      {box && (
        <span
          aria-hidden
          className="absolute top-0.5 bottom-0.5 rounded-[6px] bg-raised ring-1 ring-brass/60 ring-inset transition-[left,width] duration-250 ease-[cubic-bezier(0.25,1,0.5,1)]"
          style={{ left: box.left, width: box.width }}
        />
      )}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-active={active}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'relative rounded-[6px] font-medium transition-colors duration-200',
              size === 'sm' ? 'h-6 px-2 text-xs' : 'h-8 px-3.5 text-sm',
              active ? 'text-ink' : 'text-ink-3 hover:text-ink',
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

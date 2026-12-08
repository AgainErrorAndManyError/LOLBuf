import { LoaderCircle } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cx } from '../../lib/cx';

/**
 * Группа настроек: заголовок, пояснение и элементы управления. Внешних отступов нет —
 * интервалы между группами и разделители между секциями ставит экран настроек.
 */
export function SettingsGroup({ title, hint, aside, children }: { title: string; hint?: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id={id} className="text-md font-semibold text-ink">
            {title}
          </h3>
          {hint && <div className="mt-1.5 max-w-[72ch] text-base text-pretty text-ink-3">{hint}</div>}
        </div>
        {aside}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

/** Строка состояния: точка, главное и подробности. Используется в «Ключ Riot API» и панели «Состояние». */
export function StateDot({ tone }: { tone: 'ok' | 'bad' | 'wait' | 'off' }) {
  return (
    <span
      aria-hidden
      className={cx(
        'size-2 shrink-0 rounded-full',
        tone === 'ok' && 'bg-win shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-win)_22%,transparent)]',
        tone === 'bad' && 'bg-loss shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-loss)_22%,transparent)]',
        tone === 'wait' && 'bg-brass shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-brass)_24%,transparent)]',
        tone === 'off' && 'ring-[1.5px] ring-ink-4 ring-inset',
      )}
    />
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <LoaderCircle size={size} className="animate-spin-slow" aria-hidden />;
}

/** Числовое поле с подписью сверху и единицей справа. */
export function NumberField({
  label,
  unit,
  value,
  onChange,
  min,
  max,
  invalid,
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (v: string) => void;
  min: number;
  max: number;
  invalid?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-ink-2">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value)}
          className="field w-36 pr-16 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-ink-3">{unit}</span>
      </div>
    </div>
  );
}

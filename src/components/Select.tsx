import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '../lib/cx';
import { usePresence } from './misc';

const CLOSE_MS = 120;

/**
 * Выпадающий список вместо системного <select>: кнопка с шевроном и меню, которое плавно появляется и исчезает.
 * Клавиатура как у списка: стрелки, Home/End, Enter/пробел — выбрать, Esc — закрыть.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { mounted, closing } = usePresence(open, CLOSE_MS);
  const current = options.find((o) => o.value === value) ?? options[0];

  const show = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };
  const pick = (v: T) => {
    onChange(v);
    close();
  };

  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      show();
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const moves: Record<string, number> = { ArrowDown: Math.min(last, active + 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last };
    if (e.key in moves) {
      e.preventDefault();
      setActive(moves[e.key]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(options[active].value);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close();
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-label={`${label}: ${current.label}`}
        onClick={() => (open ? close() : show())}
        onKeyDown={onButtonKey}
        className={cx(
          'flex h-8 items-center gap-1.5 rounded-[6px] border bg-ground pr-2 pl-3 text-sm text-ink transition-colors duration-150',
          open ? 'border-brass/60' : 'border-line hover:border-ink-4',
        )}
      >
        {/* Ключ по значению: при смене подпись плавно появляется заново */}
        <span key={current.value} className="animate-fade">
          {current.label}
        </span>
        <ChevronDown size={15} className={cx('text-ink-3 transition-transform duration-200', open && 'rotate-180')} />
      </button>

      {mounted && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          aria-activedescendant={`${id}-${active}`}
          tabIndex={-1}
          onKeyDown={onListKey}
          className={cx(
            'absolute top-full right-0 z-30 mt-1.5 min-w-full origin-top-right rounded-[8px] border border-line bg-panel p-1 shadow-[0_10px_28px_rgb(0_0_0/0.45)] outline-none',
            closing ? 'pointer-events-none animate-pop-out' : 'animate-pop-in',
          )}
        >
          {options.map((o, i) => {
            const selected = o.value === value;
            return (
              <li
                key={o.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o.value)}
                className={cx(
                  'flex h-8 cursor-pointer items-center gap-2 rounded-[6px] pr-3 pl-2 text-sm whitespace-nowrap transition-colors duration-100',
                  i === active ? 'bg-raised text-ink' : 'text-ink-2',
                )}
              >
                <Check size={14} strokeWidth={2.5} className={cx('shrink-0 text-brass transition-opacity', selected ? 'opacity-100' : 'opacity-0')} />
                {o.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

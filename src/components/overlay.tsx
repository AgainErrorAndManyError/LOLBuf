import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/cx';
import { usePresence } from './misc';

/** Короткая подсказка к кнопке. position: fixed — не обрезается прокруткой. */
/** off — не показывать подсказку (например, пока открыта панель этой кнопки: иначе подсказка ляжет поверх неё). */
export function Tip({
  label,
  children,
  side = 'right',
  off = false,
}: {
  label: ReactNode;
  children: ReactElement;
  side?: 'right' | 'bottom';
  off?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const show = () => ref.current && setRect(ref.current.getBoundingClientRect());
  const hide = () => setRect(null);
  // У правого края окна подсказка под кнопкой выравнивается по её правому краю, чтобы не уйти за окно.
  const nearRight = !!rect && window.innerWidth - (rect.left + rect.width / 2) < 160;
  return (
    <span ref={ref} onMouseEnter={show} onMouseLeave={hide} onFocusCapture={show} onBlurCapture={hide} className="relative inline-flex">
      {children}
      {rect &&
        !off &&
        createPortal(
          <span
            role="tooltip"
            className={cx(
              'pointer-events-none fixed z-50 animate-fade rounded-[6px] border border-line bg-abyss px-2.5 py-1.5 text-sm font-medium whitespace-nowrap text-ink shadow-[0_6px_18px_rgb(0_0_0/0.45)]',
              side === 'right' ? '-translate-y-1/2' : nearRight ? '' : '-translate-x-1/2',
            )}
            style={
              side === 'right'
                ? { left: rect.right + 12, top: rect.top + rect.height / 2 }
                : nearRight
                  ? { right: window.innerWidth - rect.right, top: rect.bottom + 8 }
                  : { left: rect.left + rect.width / 2, top: rect.bottom + 8 }
            }
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}

/**
 * Панель под кнопкой: по левому краю кнопки (start) или по правому (end). Закрывается по Esc и клику мимо.
 * stretch — панель-шторка: тянется до самого низа окна и выезжает справа, а не по высоте содержимого.
 * Открывается и закрывается плавно: при закрытии панель ещё немного в DOM, пока играет анимация.
 */
export function Popover({
  anchor,
  open,
  onClose,
  label,
  align = 'start',
  children,
  className,
  stretch = false,
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  label: string;
  align?: 'start' | 'end';
  children: ReactNode;
  className?: string;
  stretch?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open, stretch ? 180 : 140);
  const [pos, setPos] = useState<{ left?: number; right?: number; top: number; bottom?: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const top = r.bottom + 8;
    const side = align === 'start' ? Math.max(8, r.left) : Math.max(8, window.innerWidth - r.right);
    const bottom = stretch ? 0 : undefined;
    setPos(align === 'start' ? { left: side, top, bottom } : { right: side, top, bottom });
  }, [open, anchor, align, stretch]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        anchor?.focus();
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, onClose, anchor]);

  if (!mounted || !pos) return null;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      className={cx(
        'fixed z-40 overflow-y-auto border border-line bg-panel shadow-[0_14px_40px_rgb(0_0_0/0.5)]',
        stretch
          ? cx('rounded-t-[10px] border-b-0', closing ? 'animate-drawer-out' : 'animate-drawer-in')
          : cx('max-h-[calc(100vh-72px-var(--titlebar-h))] rounded-[10px]', closing ? 'animate-reveal-out' : 'animate-reveal'),
        closing && 'pointer-events-none',
        className,
      )}
      style={pos}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * Модальный диалог на нативном <dialog>: фокус и ловушка фокуса — от браузера. Сверху заголовок и крестик.
 * Открывается и закрывается плавно: на Esc и клик по фону сначала играет анимация, потом диалог закрывается.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  width = 400,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { mounted, closing } = usePresence(open, 170);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (mounted && !closing && !d.open) {
      d.showModal();
      // showModal ставит фокус на первый элемент — крестик. Полю ввода он нужнее: Enter не должен закрывать окно.
      d.querySelector<HTMLElement>('input, textarea, select')?.focus();
    }
    if (!mounted && d.open) d.close();
  }, [mounted, closing]);
  return (
    <dialog
      ref={ref}
      // Esc: не даём браузеру закрыть сразу — закроем после анимации.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-label={title}
      data-closing={closing || undefined}
      style={{ '--modal-w': `${width}px` } as CSSProperties}
      className={cx(
        'm-auto w-[min(var(--modal-w),calc(100vw-32px))] rounded-[12px] border border-line bg-panel p-0 text-ink shadow-[0_24px_64px_rgb(0_0_0/0.55)]',
        closing ? 'pointer-events-none animate-modal-out' : 'animate-modal-in',
      )}
    >
      {mounted && (
        <div className="p-5">
          <header className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть"
              className="-mr-1.5 flex size-8 items-center justify-center rounded-[8px] text-ink-3 transition-colors hover:bg-raised hover:text-ink"
            >
              <X size={17} strokeWidth={2.25} />
            </button>
          </header>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label className={cx('flex items-start justify-between gap-4 py-2', disabled ? 'cursor-default opacity-50' : 'cursor-pointer')}>
      <span>
        <span id={`${id}-l`} className="block text-sm text-ink">
          {label}
        </span>
        {hint && (
          <span id={`${id}-h`} className="mt-0.5 block text-xs text-ink-3">
            {hint}
          </span>
        )}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={hint ? `${id}-h` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors duration-200', checked ? 'bg-brass' : 'bg-line')}
      >
        {/* Включён — тёмный кружок на акценте: у чёрной темы акцент почти белый, светлый кружок на нём не виден. */}
        <span
          className={cx(
            'absolute top-0.5 left-0.5 size-4 rounded-full transition-[translate,background-color] duration-200 ease-[cubic-bezier(0.25,1,0.5,1)]',
            checked ? 'translate-x-4 bg-abyss' : 'bg-ink',
          )}
        />
      </button>
    </label>
  );
}

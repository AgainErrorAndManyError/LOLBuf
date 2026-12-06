import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { keystoneName, runeIcon, runeName, runeStyleIcon, runeStyleName, shardIcon, shardName } from '../lib/staticData';
import type { RunePageDto } from '../lib/types';

/**
 * Обёртка над иконками рун: при наведении или фокусе показывает всю страницу —
 * 4 руны основной ветки, 2 дополнительной и 3 осколка. Клик не раскрывает карточку матча.
 */
export function RunesHover({ runes, children }: { runes: RunePageDto; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const tipId = useId();

  // Небольшая задержка: проводя мышью по ленте, не мигаем подсказками.
  const show = (delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => ref.current && setRect(ref.current.getBoundingClientRect()), delay);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setRect(null);
  };

  return (
    <>
      <button
        ref={ref}
        type="button"
        onMouseEnter={() => show(120)}
        onMouseLeave={hide}
        onFocus={() => show(0)}
        onBlur={hide}
        onClick={(e) => e.stopPropagation()}
        aria-label={`Руны: ${keystoneName(runes.primary[0])}, ${runeStyleName(runes.primaryStyle)} и ${runeStyleName(runes.subStyle)}`}
        aria-describedby={rect ? tipId : undefined}
        className="block cursor-help rounded-[4px]"
      >
        {children}
      </button>
      {rect && createPortal(<RunePagePanel id={tipId} runes={runes} anchor={rect} />, document.body)}
    </>
  );
}

function RunePagePanel({ id, runes, anchor }: { id: string; runes: RunePageDto; anchor: DOMRect }) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 8, ready: false });

  // Под иконками; если снизу не помещается — над ними. По горизонтали не вылезаем за окно.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const below = anchor.bottom + 8;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, anchor.top - 8 - height) : below;
    const left = Math.min(Math.max(8, anchor.left - 12), window.innerWidth - width - 8);
    setPos({ left, top, ready: true });
  }, [anchor]);

  return (
    <div
      ref={panel}
      id={id}
      role="tooltip"
      className="pointer-events-none fixed z-50 w-[400px] rounded-[10px] border border-line bg-abyss p-3.5 text-sm shadow-[0_14px_40px_rgb(0_0_0/0.55)]"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
    >
      <div className="grid grid-cols-2 gap-x-5">
        <section>
          <TreeTitle style={runes.primaryStyle} />
          <ul className="space-y-1.5">
            <RuneRow id={runes.primary[0]} size={30} strong />
            {runes.primary.slice(1).map((r) => (
              <RuneRow key={r} id={r} size={22} />
            ))}
          </ul>
        </section>
        <div>
          <section>
            <TreeTitle style={runes.subStyle} />
            <ul className="space-y-1.5">
              {runes.secondary.map((r) => (
                <RuneRow key={r} id={r} size={22} />
              ))}
            </ul>
          </section>
          <section className="mt-3">
            <h3 className="mb-1.5 text-xs text-ink-3">Осколки</h3>
            <ul className="space-y-1">
              {runes.shards.map((s, i) => (
                <li key={i} className="flex items-center gap-2 text-xs text-ink-2">
                  <img src={shardIcon(s)} alt="" width={18} height={18} className="size-[18px] shrink-0 rounded-full bg-ground" />
                  {shardName(s)}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function TreeTitle({ style }: { style: number }) {
  return (
    <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-2">
      <img src={runeStyleIcon(style)} alt="" width={16} height={16} className="size-4" />
      {runeStyleName(style)}
    </h3>
  );
}

function RuneRow({ id, size, strong }: { id: number; size: number; strong?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <img src={runeIcon(id)} alt="" width={size} height={size} className="shrink-0 rounded-full bg-ground" style={{ width: size, height: size }} />
      <span className={strong ? 'font-semibold text-ink' : 'text-ink-2'}>{runeName(id)}</span>
    </li>
  );
}

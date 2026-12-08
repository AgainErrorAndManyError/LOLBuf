import { ArrowDown, ArrowUp, GripVertical, RotateCcw } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useIndicator } from '../../components/misc';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { POSITION_RU } from '../../lib/staticData';
import type { Position } from '../../lib/types';
import { SettingsGroup } from '../settings/ui';
import { DEFAULT_ORDERS, orderFor, POSITIONS, useLiveSettings, type Side, type Slot } from './liveState';

const SIDE_RU: Record<Side, string> = { ally: 'Союзник', enemy: 'Соперник' };
const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)';

/**
 * Настройка «Порядок загрузки истории игроков»: для каждой своей роли — в каком порядке грузить «последние 10 игр»
 * остальных девяти игроков. Применяется к следующей открытой игре (порядок открытой не меняется).
 * Строку можно перетащить мышью, сдвинуть стрелками справа или клавишами ↑ ↓ на ручке.
 */
export function LoadOrderSettings() {
  const [role, setRole] = useState<Position>('BOTTOM');
  const custom = useLiveSettings((s) => s.loadOrders);
  const setOrder = useLiveSettings((s) => s.setOrder);
  const resetOrder = useLiveSettings((s) => s.resetOrder);
  const order = orderFor(role, custom);
  const changed = order !== DEFAULT_ORDERS[role];

  const moveTo = (slot: Slot, to: number) => {
    const from = order.indexOf(slot);
    if (to < 0 || to >= order.length || to === from) return;
    const next = order.filter((s) => s !== slot);
    next.splice(to, 0, slot);
    // Совпало с порядком по умолчанию — храним как «по умолчанию»: обновится вместе с ним.
    if (next.every((s, k) => s === DEFAULT_ORDERS[role][k])) resetOrder(role);
    else setOrder(role, next);
  };

  return (
    <SettingsGroup
      title="Порядок загрузки истории игроков"
      hint="Историю последних игр LolBuff загружает не всем девяти игрокам сразу, а по очереди — так запросы укладываются в лимиты Riot API. Выберите, чья история появится первой, отдельно для каждой вашей роли."
    >
      <RolePicker role={role} custom={custom} onChange={setRole} />

      <ResetOrder key={role} shown={changed} role={POSITION_RU[role].toLowerCase()} onReset={() => resetOrder(role)} />

      <OrderList order={order} onMove={moveTo} />
      <p className="mt-2.5 text-sm text-ink-3">Перетащите строку мышью или двигайте стрелками. Роль не определилась — сначала союзники, потом соперники.</p>
    </SettingsGroup>
  );
}

/** «По умолчанию» для своего порядка — с подтверждением в той же строке. */
function ResetOrder({ shown, role, onReset }: { shown: boolean; role: string; onReset: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!shown) return <div className="h-4" />;
  return (
    <div className="mt-3 mb-1 flex min-h-8 max-w-[640px] animate-fade items-center justify-end gap-2">
      {confirming ? (
        <>
          <span className="mr-auto text-sm text-ink-2">Вернуть порядок по умолчанию для роли «{role}»?</span>
          <button
            type="button"
            className="btn h-8 bg-loss px-3 text-white hover:bg-loss/85"
            autoFocus
            onClick={() => {
              setConfirming(false);
              onReset();
            }}
          >
            Сбросить
          </button>
          <button type="button" className="btn btn-ghost h-8 px-3" onClick={() => setConfirming(false)}>
            Отмена
          </button>
        </>
      ) : (
        <button type="button" className="btn btn-ghost h-8 gap-1.5 px-2.5 text-sm" onClick={() => setConfirming(true)}>
          <RotateCcw size={14} />
          Сбросить на порядок по умолчанию
        </button>
      )}
    </div>
  );
}

/** Ваша роль: пять кнопок с иконкой и подписью, подложка переезжает между ними. */
function RolePicker({ role, custom, onChange }: { role: Position; custom: Partial<Record<Position, Slot[]>>; onChange: (p: Position) => void }) {
  const [ref, box] = useIndicator<HTMLDivElement>(role);
  return (
    <div ref={ref} role="tablist" aria-label="Ваша роль" className="relative grid max-w-[640px] grid-cols-5 rounded-[10px] bg-ground p-1 ring-1 ring-line-soft">
      {box && (
        <span
          aria-hidden
          className="absolute top-1 bottom-1 rounded-[8px] bg-raised ring-1 ring-brass/60 ring-inset transition-[left,width] duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]"
          style={{ left: box.left, width: box.width }}
        />
      )}
      {POSITIONS.map((p) => {
        const on = p === role;
        return (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={on}
            data-active={on}
            onClick={() => onChange(p)}
            className={cx(
              'relative flex h-10 items-center justify-center gap-2 rounded-[8px] text-sm font-medium transition-colors duration-200',
              on ? 'text-ink' : 'text-ink-3 hover:text-ink',
            )}
          >
            <RoleIcon position={p} size={17} className={cx('transition-colors duration-200', on && 'text-brass')} />
            {POSITION_RU[p]}
            {custom[p] && <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-brass" title="Свой порядок" />}
          </button>
        );
      })}
    </div>
  );
}

interface Drag {
  slot: Slot;
  startY: number;
  startIndex: number;
  pitch: number;
  dy: number;
}

/**
 * Список с перестановкой. Перемещение строк анимируется (FLIP): после перестановки каждая строка стартует со старого
 * места и плавно доезжает до нового. Перетаскиваемая строка идёт за курсором, соседи расступаются.
 */
function OrderList({ order, onMove }: { order: Slot[]; onMove: (slot: Slot, to: number) => void }) {
  const listRef = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = drag?.slot;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const prev = tops.current;
    const next = new Map<string, number>();
    for (const el of list.querySelectorAll<HTMLElement>('[data-slot]')) {
      const slot = el.dataset.slot!;
      // offsetTop не учитывает transform — это место строки в списке, а не на экране.
      const top = el.offsetTop;
      next.set(slot, top);
      const was = prev.get(slot);
      if (slot === dragging || was === undefined || was === top) continue;
      el.style.transition = 'none';
      el.style.transform = `translateY(${was - top}px)`;
      void el.offsetHeight;
      el.style.transition = `transform 260ms ${EASE}`;
      el.style.transform = '';
    }
    tops.current = next;
  }, [order, dragging]);

  const onPointerDown = (e: PointerEvent<HTMLLIElement>, slot: Slot) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-nodrag]')) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-slot]');
    if (!rows || rows.length < 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ slot, startY: e.clientY, startIndex: order.indexOf(slot), pitch: rows[1].offsetTop - rows[0].offsetTop, dy: 0 });
  };
  const onPointerMove = (e: PointerEvent<HTMLLIElement>) => {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    const to = Math.max(0, Math.min(order.length - 1, drag.startIndex + Math.round(dy / drag.pitch)));
    if (to !== order.indexOf(drag.slot)) onMove(drag.slot, to);
    setDrag({ ...drag, dy });
  };
  const endDrag = () => setDrag(null);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, slot: Slot, i: number) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    onMove(slot, i + (e.key === 'ArrowUp' ? -1 : 1));
  };

  return (
    <ol ref={listRef} className="relative mt-2 flex max-w-[640px] flex-col gap-1.5" aria-label="Порядок загрузки">
      {order.map((slot, i) => {
        const [side, pos] = slot.split(':') as [Side, Position];
        const label = `${SIDE_RU[side]}: ${POSITION_RU[pos].toLowerCase()}`;
        const isDragged = slot === dragging;
        // Строка под курсором: сдвиг от её нынешнего места в списке.
        const offset = drag && isDragged ? drag.dy - (i - drag.startIndex) * drag.pitch : 0;
        return (
          <li
            key={slot}
            data-slot={slot}
            onPointerDown={(e) => onPointerDown(e, slot)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            style={isDragged ? { transform: `translateY(${offset}px)`, transition: 'none' } : undefined}
            className={cx(
              'relative flex h-12 touch-none items-center gap-3 rounded-[8px] border bg-panel pr-1.5 pl-1 text-base select-none',
              isDragged
                ? 'z-10 cursor-grabbing border-brass/60 shadow-[0_10px_28px_rgb(0_0_0/0.45)]'
                : 'cursor-grab border-line-soft transition-[border-color,box-shadow] duration-200 hover:border-line',
            )}
          >
            <button
              type="button"
              className="flex h-9 w-6 shrink-0 cursor-grab items-center justify-center rounded-[6px] text-ink-4 hover:text-ink-2 focus-visible:text-ink"
              aria-label={`${label}, место ${i + 1}. Стрелки вверх и вниз — переставить`}
              onKeyDown={(e) => onKey(e, slot, i)}
            >
              <GripVertical size={16} aria-hidden />
            </button>
            <span className="w-5 text-right text-sm text-ink-3 tabular-nums">{i + 1}</span>
            <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-[8px]', side === 'ally' ? 'bg-win-tint text-win' : 'bg-loss-tint text-loss')}>
              <RoleIcon position={pos} size={17} />
            </span>
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-ink">{POSITION_RU[pos]}</span>
              <span className="text-ink-3"> · {side === 'ally' ? 'союзник' : 'соперник'}</span>
            </span>
            <span data-nodrag className="flex shrink-0 gap-0.5">
              <button type="button" className="btn btn-ghost size-8 p-0" disabled={i === 0} onClick={() => onMove(slot, i - 1)} aria-label={`${label}: выше`}>
                <ArrowUp size={15} />
              </button>
              <button
                type="button"
                className="btn btn-ghost size-8 p-0"
                disabled={i === order.length - 1}
                onClick={() => onMove(slot, i + 1)}
                aria-label={`${label}: ниже`}
              >
                <ArrowDown size={15} />
              </button>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { RoleIcon } from '../../components/RoleIcon';
import { cx } from '../../lib/cx';
import { POSITION_RU } from '../../lib/staticData';
import type { Position } from '../../lib/types';
import { DEFAULT_ORDERS, orderFor, POSITIONS, useLiveSettings, type Side, type Slot } from './liveState';

const SIDE_RU: Record<Side, string> = { ally: 'Союзник', enemy: 'Враг' };

/**
 * Настройка «Порядок загрузки истории игроков»: для каждой своей роли — в каком порядке грузить «последние 10 игр»
 * остальных девяти игроков. Применяется к следующей открытой игре (порядок открытой не меняется).
 */
export function LoadOrderSettings() {
  const [role, setRole] = useState<Position>('BOTTOM');
  const custom = useLiveSettings((s) => s.loadOrders);
  const setOrder = useLiveSettings((s) => s.setOrder);
  const resetOrder = useLiveSettings((s) => s.resetOrder);
  const order = orderFor(role, custom);
  const changed = order !== DEFAULT_ORDERS[role];

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    // Совпало с порядком по умолчанию — храним как «по умолчанию»: обновится вместе с ним.
    if (next.every((s, k) => s === DEFAULT_ORDERS[role][k])) resetOrder(role);
    else setOrder(role, next);
  };

  return (
    <section className="mt-4">
      <h3 className="text-sm font-medium text-ink-2">Порядок загрузки истории игроков</h3>
      <p className="mt-0.5 text-xs text-ink-3">Чью историю «Текущая игра» грузит первой — в зависимости от вашей роли.</p>

      <div role="tablist" aria-label="Ваша роль" className="mt-2 grid grid-cols-5 gap-1 rounded-[8px] bg-ground p-1">
        {POSITIONS.map((p) => {
          const on = p === role;
          return (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={on}
              title={POSITION_RU[p] + (custom[p] ? ' · свой порядок' : '')}
              onClick={() => setRole(p)}
              className={cx('relative flex h-8 items-center justify-center rounded-[6px] transition-colors', on ? 'bg-raised text-ink shadow-sm' : 'text-ink-3 hover:text-ink-2')}
            >
              <RoleIcon position={p} size={16} />
              {custom[p] && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-brass" aria-hidden />}
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex h-6 items-center justify-between">
        <span className="text-xs text-ink-2">
          Вы — <span className="font-medium">{POSITION_RU[role].toLowerCase()}</span>
          {changed && <span className="text-ink-3"> · свой порядок</span>}
        </span>
        {changed && (
          <button type="button" className="btn btn-ghost h-6 gap-1 px-1.5 text-xs" onClick={() => resetOrder(role)}>
            <RotateCcw size={12} />
            По умолчанию
          </button>
        )}
      </div>

      <ol className="mt-1 divide-y divide-line-soft rounded-[8px] border border-line-soft">
        {order.map((slot, i) => (
          <SlotRow key={slot} slot={slot} n={i + 1} first={i === 0} last={i === order.length - 1} onUp={() => move(i, -1)} onDown={() => move(i, 1)} />
        ))}
      </ol>
      <p className="mt-1.5 text-xs text-ink-3">Роль не определилась — сначала союзники, потом соперники.</p>
    </section>
  );
}

function SlotRow({ slot, n, first, last, onUp, onDown }: { slot: Slot; n: number; first: boolean; last: boolean; onUp: () => void; onDown: () => void }) {
  const [side, pos] = slot.split(':') as [Side, Position];
  const label = `${SIDE_RU[side]}: ${POSITION_RU[pos].toLowerCase()}`;
  return (
    <li className="flex h-8 items-center gap-2 pr-1 pl-2 text-sm">
      <span className="w-4 text-right text-xs text-ink-4 tabular-nums">{n}</span>
      <RoleIcon position={pos} size={14} className={side === 'ally' ? 'text-win' : 'text-loss'} />
      <span className="min-w-0 flex-1 truncate">
        <span className={side === 'ally' ? 'text-ink' : 'text-ink-2'}>{SIDE_RU[side]}</span>
        <span className="text-ink-3"> · {POSITION_RU[pos].toLowerCase()}</span>
      </span>
      <button type="button" className="btn btn-ghost size-6 p-0" disabled={first} onClick={onUp} aria-label={`${label}: выше`}>
        <ArrowUp size={13} />
      </button>
      <button type="button" className="btn btn-ghost size-6 p-0" disabled={last} onClick={onDown} aria-label={`${label}: ниже`}>
        <ArrowDown size={13} />
      </button>
    </li>
  );
}

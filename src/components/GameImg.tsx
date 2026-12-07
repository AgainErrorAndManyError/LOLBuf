import { useState } from 'react';
import { cx } from '../lib/cx';
import type { RunePageDto } from '../lib/types';
import { RunesHover } from './RunePage';
import {
  championIcon,
  championName,
  itemIcon,
  itemName,
  keystoneIcon,
  keystoneName,
  runeStyleIcon,
  runeStyleName,
  spellIcon,
  spellName,
} from '../lib/staticData';

interface ImgProps {
  src: string;
  alt: string;
  size: number;
  className?: string;
  title?: string;
}

/** Картинка из Data Dragon: фиксированный размер, ленивая загрузка, без «битой» иконки при ошибке. */
export function GameImg({ src, alt, size, className, title }: ImgProps) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cx('relative inline-block shrink-0 overflow-hidden bg-raised', className)} style={{ width: size, height: size }} title={title ?? alt}>
      {!failed && (
        <img
          src={src}
          alt={alt}
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="block h-full w-full object-cover"
        />
      )}
    </span>
  );
}

interface ChampProps {
  id: number;
  size: number;
  level?: number;
  /** Латунное кольцо — «это я». */
  self?: boolean;
  rounded?: 'md' | 'full';
  className?: string;
}

export function ChampIcon({ id, size, level, self, rounded = 'md', className }: ChampProps) {
  const name = championName(id);
  return (
    <span className={cx('relative inline-block shrink-0', className)} style={{ width: size, height: size }}>
      <span
        className={cx(
          'block h-full w-full overflow-hidden bg-raised',
          rounded === 'full' ? 'rounded-full' : size >= 32 ? 'rounded-[8px]' : 'rounded-[5px]',
          self && 'ring-2 ring-brass ring-offset-1 ring-offset-panel',
        )}
        title={name}
      >
        {/* Квадраты Data Dragon с тонкой рамкой: чуть увеличиваем, чтобы её спрятать. */}
        <img src={championIcon(id)} alt={name} loading="lazy" decoding="async" draggable={false} className="block h-full w-full scale-[1.12] object-cover" />
      </span>
      {level != null && (
        <span className="absolute -right-1 -bottom-1 min-w-[18px] rounded-[5px] border border-panel bg-abyss px-1 text-center text-2xs leading-4 font-semibold text-ink-2">
          {level}
        </span>
      )}
    </span>
  );
}

export function ItemIcon({ id, size }: { id: number; size: number }) {
  if (!id) return <span className="inline-block shrink-0 rounded-[4px] bg-abyss/60" style={{ width: size, height: size }} aria-hidden />;
  return <GameImg src={itemIcon(id)} alt={itemName(id)} size={size} className="rounded-[4px]" />;
}

/**
 * Инвентарь: слот задания роли (у стрелка там ботинки), 6 слотов и тринкет.
 * Широко — одной строкой: ботинки, зазор, предметы, зазор, тринкет. Место под ботинки есть в каждой строке,
 * чтобы предметы стояли ровной колонкой и у тех, у кого слота нет.
 * Узко (< 760 px контейнера) — сеткой 4 × 2, как в клиенте. Возвращает две ячейки сетки, одна из которых скрыта.
 */
export function Inventory({ items, trinket, roleBound, narrowSize }: { items: number[]; trinket: number; roleBound: number; narrowSize: number }) {
  return (
    <>
      <div className="grid w-max grid-cols-4 gap-[3px] @min-[760px]:hidden">
        {[items[0], items[1], items[2], trinket, items[3], items[4], items[5]].map((id, i) => (
          <ItemIcon key={i} id={id} size={narrowSize} />
        ))}
        {roleBound ? <RoleSlotIcon id={roleBound} size={narrowSize} /> : null}
      </div>
      <div className="hidden items-center gap-[3px] @min-[760px]:flex">
        <span className="mr-1 flex">{roleBound ? <RoleSlotIcon id={roleBound} size={22} /> : <span className="size-[22px]" aria-hidden />}</span>
        {items.map((id, i) => (
          <ItemIcon key={i} id={id} size={22} />
        ))}
        <span className="ml-1 flex">
          <ItemIcon id={trinket} size={22} />
        </span>
      </div>
    </>
  );
}

function RoleSlotIcon({ id, size }: { id: number; size: number }) {
  return <GameImg src={itemIcon(id)} alt={itemName(id)} title={`${itemName(id)} — слот задания роли`} size={size} className="rounded-[4px]" />;
}

export function SpellIcon({ id, size }: { id: number; size: number }) {
  return <GameImg src={spellIcon(id)} alt={spellName(id)} size={size} className="rounded-[4px]" />;
}

export function KeystoneIcon({ id, size }: { id: number; size: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-abyss" style={{ width: size, height: size }} title={keystoneName(id)}>
      <img src={keystoneIcon(id)} alt={keystoneName(id)} width={size} height={size} loading="lazy" draggable={false} className="block h-full w-full" />
    </span>
  );
}

export function RuneStyleIcon({ id, size }: { id: number; size: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} title={runeStyleName(id)}>
      <img src={runeStyleIcon(id)} alt={runeStyleName(id)} width={size * 0.78} height={size * 0.78} loading="lazy" draggable={false} className="block" />
    </span>
  );
}

/** Два спелла и руны в сетке 2×2, как в клиенте. Наведение на руны — вся страница рун. */
export function Loadout({ spells, runes, size }: { spells: [number, number]; runes: RunePageDto; size: number }) {
  return (
    <span className="flex shrink-0 gap-0.5">
      <span className="grid gap-0.5">
        <SpellIcon id={spells[0]} size={size} />
        <SpellIcon id={spells[1]} size={size} />
      </span>
      <RunesHover runes={runes}>
        <span className="grid gap-0.5">
          <KeystoneIcon id={runes.primary[0]} size={size} />
          <RuneStyleIcon id={runes.subStyle} size={size} />
        </span>
      </RunesHover>
    </span>
  );
}

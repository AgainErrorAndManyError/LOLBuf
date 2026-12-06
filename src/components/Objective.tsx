// Иконки объектов из спрайта клиента (CommunityDragon): нейтральные, без цвета стороны.
const SPRITE = 'https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-match-history/global/default/right_icons_grub.png';

export type ObjectiveKind = 'tower' | 'inhibitor' | 'baron' | 'dragon' | 'herald' | 'grub';
const INDEX: Record<ObjectiveKind, number> = { tower: 0, inhibitor: 1, baron: 2, dragon: 3, herald: 4, grub: 5 };
export const OBJECTIVE_RU: Record<ObjectiveKind, string> = {
  tower: 'Башни',
  inhibitor: 'Ингибиторы',
  dragon: 'Драконы',
  baron: 'Бароны',
  herald: 'Герольд',
  grub: 'Личинки Бездны',
};

export function ObjectiveIcon({ kind, size = 16 }: { kind: ObjectiveKind; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${SPRITE})`,
        backgroundSize: `${size}px ${size * 7}px`,
        backgroundPosition: `0 -${INDEX[kind] * size}px`,
      }}
    />
  );
}

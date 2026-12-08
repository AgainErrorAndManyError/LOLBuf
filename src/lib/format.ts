import type { QueueFilter, QueueId } from './types';

/** Русское склонение: plural(5, ['игра', 'игры', 'игр']). */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

/** «3 мин назад», «5 часов назад», «2 дня назад», «только что». */
export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'только что';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} мин назад`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ${plural(h, ['час', 'часа', 'часов'])} назад`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} ${plural(d, ['день', 'дня', 'дней'])} назад`;
  const mo = Math.floor(d / 30);
  return `${mo} ${plural(mo, ['месяц', 'месяца', 'месяцев'])} назад`;
}

/** 31:07 */
export function duration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const nf = new Intl.NumberFormat('ru-RU');
/** 49 810 (неразрывный пробел между разрядами) */
export const num = (n: number) => nf.format(Math.round(n));

/** 4,5 */
export const dec1 = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const dec2 = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 13,4к — для золота. */
export const kilo = (n: number) => `${dec1(n / 1000)}к`;

export const pct = (x: number) => `${Math.round(x * 100)}%`;

export function kdaRatio(k: number, d: number, a: number): number {
  return d === 0 ? k + a : (k + a) / d;
}

/** «3,50:1», «Идеально» при нуле смертей. */
export function kdaLabel(k: number, d: number, a: number): string {
  if (d === 0 && k + a > 0) return 'Без смертей';
  return `${dec2(kdaRatio(k, d, a))}:1`;
}

/** Цветовая ступень KDA: латунь — отлично, синий — хорошо. */
export function kdaTone(ratio: number): 'great' | 'good' | 'plain' {
  if (ratio >= 5) return 'great';
  if (ratio >= 3) return 'good';
  return 'plain';
}

/** Ступень KDA, как на op.gg: 0 — до 3, 1 — от 3, 2 — от 4, 3 — от 5 (и игры без смертей). */
export function kdaTier(ratio: number): 0 | 1 | 2 | 3 {
  if (ratio >= 5) return 3;
  if (ratio >= 4) return 2;
  if (ratio >= 3) return 1;
  return 0;
}

export const QUEUE_RU: Record<QueueId, string> = {
  420: 'Соло/Дуо',
  440: 'Флекс',
  400: 'Обычная',
  490: 'Быстрая игра',
  480: 'Быстрая игра',
};

export const FILTER_RU: Record<QueueFilter, string> = {
  all: 'Все',
  solo: 'Соло/Дуо',
  flex: 'Флекс',
  normal: 'Обычные',
};

import type { Division, RankDto, Tier } from './types';

export const TIERS: Tier[] = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];

export const TIER_RU: Record<Tier, string> = {
  IRON: 'Железо',
  BRONZE: 'Бронза',
  SILVER: 'Серебро',
  GOLD: 'Золото',
  PLATINUM: 'Платина',
  EMERALD: 'Изумруд',
  DIAMOND: 'Алмаз',
  MASTER: 'Мастер',
  GRANDMASTER: 'Грандмастер',
  CHALLENGER: 'Претендент',
};

const DIVISIONS: Division[] = ['IV', 'III', 'II', 'I'];
const DIV_NUM: Record<Division, number> = { I: 1, II: 2, III: 3, IV: 4 };

/** «Изумруд 4», «Мастер». */
export function rankLabel(r: Pick<RankDto, 'tier' | 'division'>): string {
  return r.division ? `${TIER_RU[r.tier]} ${DIV_NUM[r.division]}` : TIER_RU[r.tier];
}

/** Короткая подпись для плотных таблиц: «E4», «M». */
export function rankShort(r: Pick<RankDto, 'tier' | 'division'>): string {
  const letter = r.tier === 'GRANDMASTER' ? 'GM' : r.tier[0];
  return r.division ? `${letter}${DIV_NUM[r.division]}` : letter;
}

/** Ранг → сквозная шкала LP: удобно для графика и сравнения. Мастер и выше — одна лестница. */
export function toAbsLp(r: RankDto): number {
  const t = TIERS.indexOf(r.tier);
  if (t >= 7) return 2800 + r.lp;
  return t * 400 + (4 - DIV_NUM[r.division ?? 'IV']) * 100 + r.lp;
}

export function fromAbsLp(abs: number): RankDto {
  const v = Math.max(0, Math.round(abs));
  if (v >= 2800) return { tier: 'MASTER', division: null, lp: v - 2800 };
  const t = Math.floor(v / 400);
  const within = v - t * 400;
  const d = Math.min(3, Math.floor(within / 100));
  return { tier: TIERS[t], division: DIVISIONS[d], lp: within - d * 100 };
}

export function tierIndex(tier: Tier): number {
  return TIERS.indexOf(tier);
}

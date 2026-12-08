// Riot ID «Имя#тег». Правила Riot (support.riotgames.com, Riot ID FAQ): имя — 3–16 символов, тег — 3–5 букв или цифр.
// Riot пишет про имя «alphanumeric», но у живых игроков в имени бывают пробелы, «-», «.», буквы любых алфавитов,
// поэтому имя проверяем только по длине и запрещаем «#» — это разделитель, в имени его быть не может.
// Модуль без зависимостей: тесты гоняются прямо в Node (`npm test`).

export const GAME_NAME_MIN = 3;
export const GAME_NAME_MAX = 16;
export const TAG_MIN = 3;
export const TAG_MAX = 5;

export interface RiotId {
  gameName: string;
  tagLine: string;
}

/** Длина в символах, а не в UTF-16: «ÆØÅ» и иероглифы считаются по одному. */
const len = (s: string) => [...s].length;

export function isValidTag(tag: string): boolean {
  return new RegExp(`^[\\p{L}\\p{N}]{${TAG_MIN},${TAG_MAX}}$`, 'u').test(tag);
}

export function isValidGameName(name: string): boolean {
  const n = len(name);
  return n >= GAME_NAME_MIN && n <= GAME_NAME_MAX && !name.includes('#') && !/\p{Cc}/u.test(name);
}

/**
 * Разложить вставленный текст «Aluna#11111» или «Aluna-11111» на имя и тег.
 * - «#» в имени не бывает, поэтому делим по последнему «#» всегда (неверные части покажет проверка полей).
 * - «-» в имени бывает, поэтому по последнему «-» делим, только если после него допустимый тег, а до него —
 *   допустимое имя: «Foo-Bar-EUW» → «Foo-Bar» + «EUW», «Mr-X» остаётся именем.
 * null — в тексте нет ни Riot ID, ни разделителя: это просто имя (или его кусок).
 */
export function splitRiotId(raw: string): RiotId | null {
  const s = raw.trim();
  const hash = s.lastIndexOf('#');
  if (hash >= 0) return { gameName: s.slice(0, hash).trim(), tagLine: s.slice(hash + 1).trim() };
  const dash = s.lastIndexOf('-');
  if (dash < 0) return null;
  const gameName = s.slice(0, dash).trim();
  const tagLine = s.slice(dash + 1).trim();
  return isValidTag(tagLine) && isValidGameName(gameName) ? { gameName, tagLine } : null;
}

export type RiotIdProblem = { field: 'gameName' | 'tagLine'; message: string };

/** Проверка двух полей перед поиском. null — всё в порядке. */
export function validateRiotId(gameName: string, tagLine: string): RiotIdProblem | null {
  const name = gameName.trim();
  const tag = tagLine.trim();
  if (!name) return { field: 'gameName', message: 'Введите имя игрока, например Aluna' };
  if (name.includes('#')) return { field: 'gameName', message: 'В имени не бывает «#» — тег пишется во втором поле' };
  if (len(name) < GAME_NAME_MIN || len(name) > GAME_NAME_MAX)
    return { field: 'gameName', message: `Имя — от ${GAME_NAME_MIN} до ${GAME_NAME_MAX} символов` };
  if (!isValidGameName(name)) return { field: 'gameName', message: 'В имени есть недопустимые символы' };
  if (!tag) return { field: 'tagLine', message: 'Введите тег — он после «#», например 11111' };
  if (!isValidTag(tag)) return { field: 'tagLine', message: `Тег — от ${TAG_MIN} до ${TAG_MAX} букв или цифр, без пробелов` };
  return null;
}

/** Тег при вводе: «#» и пробелы в нём не нужны (часто вставляют «#11111»). */
export function cleanTagInput(s: string): string {
  return s.replace(/[#\s]/g, '');
}

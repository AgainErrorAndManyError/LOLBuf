/** Разбор Riot ID «Имя#тег» с понятными ошибками. */
export function parseRiotId(raw: string): { gameName: string; tagLine: string } | { error: string } {
  const s = raw.trim();
  if (!s) return { error: 'Введите Riot ID, например Aluna#11111' };
  const i = s.lastIndexOf('#');
  if (i < 0) return { error: 'Добавьте тег после #, например Aluna#11111' };
  const gameName = s.slice(0, i).trim();
  const tagLine = s.slice(i + 1).trim();
  if (gameName.length < 3 || gameName.length > 16) return { error: 'Имя — от 3 до 16 символов' };
  if (!/^[\p{L}\p{N}]{3,5}$/u.test(tagLine)) return { error: 'Тег — от 3 до 5 букв или цифр' };
  return { gameName, tagLine };
}

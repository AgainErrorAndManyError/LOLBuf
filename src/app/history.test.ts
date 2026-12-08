import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canGo,
  currentEntry,
  EMPTY_NAV,
  NAV_LIMIT,
  navCloseForeign,
  navGo,
  navOpenForeign,
  navRebind,
  navSelectOwn,
  navSetTab,
  record,
  type NavState,
} from './history.ts';

const ref = (puuid: string) => ({ puuid, gameName: puuid.toUpperCase(), tagLine: 'EUW', profileIconId: 1 });
const B = ref('b');
const C = ref('c');

/** Свой аккаунт A открыт после запуска (из localStorage), истории ещё нет. */
const start = (): NavState => ({ selectedPuuid: 'a', foreign: null, viewingForeign: false, tab: 'stats', tabByPuuid: {}, nav: EMPTY_NAV });

/** Кто на экране: «a:live», «b*:stats» (звёздочка — чужой). */
const where = (s: NavState) => {
  const e = currentEntry(s);
  return e ? `${e.puuid}${e.ref ? '*' : ''}:${e.tab}` : null;
};
const back = (s: NavState) => navGo(s, -1);
const fwd = (s: NavState) => navGo(s, 1);

describe('память вкладки у профиля', () => {
  it('свой на «Текущей игре» → чужой → свой: снова «Текущая игра»', () => {
    let s = navSetTab(start(), 'live');
    s = navOpenForeign(s, B);
    assert.equal(where(s), 'b*:stats');
    s = navSelectOwn(s, 'a');
    assert.equal(where(s), 'a:live');
  });

  it('свой на «Статистике» → чужой → свой: «Статистика»', () => {
    let s = navOpenForeign(start(), B);
    s = navSetTab(s, 'live'); // у чужого своя вкладка
    s = navSelectOwn(s, 'a');
    assert.equal(where(s), 'a:stats');
    s = navOpenForeign(s, B); // вкладка чужого в полосе
    assert.equal(where(s), 'b*:live');
  });

  it('у каждого своего аккаунта своя вкладка', () => {
    let s = navSetTab(start(), 'live');
    s = navSelectOwn(s, 'x');
    assert.equal(where(s), 'x:stats');
    s = navSelectOwn(s, 'a');
    assert.equal(where(s), 'a:live');
  });

  it('закрыли открытый чужой профиль — свой на его вкладке', () => {
    let s = navSetTab(start(), 'live');
    s = navOpenForeign(s, B);
    s = navCloseForeign(s);
    assert.equal(where(s), 'a:live');
    assert.equal(s.foreign, null);
  });

  it('закрыли вкладку чужого, пока открыт свой — ничего не меняется', () => {
    let s = navOpenForeign(start(), B);
    s = navSelectOwn(s, 'a');
    const before = s.nav;
    s = navCloseForeign(s);
    assert.equal(where(s), 'a:stats');
    assert.equal(s.nav, before);
  });
});

describe('назад / вперёд', () => {
  it('ходит по профилям и вкладкам', () => {
    let s = navSetTab(start(), 'live'); // a:stats → a:live
    s = navOpenForeign(s, B); // → b*:stats
    s = navSetTab(s, 'live'); // → b*:live
    s = navSelectOwn(s, 'a'); // → a:live
    const seen = [where(s)];
    while (canGo(s.nav, -1)) {
      s = back(s);
      seen.push(where(s));
    }
    assert.deepEqual(seen, ['a:live', 'b*:live', 'b*:stats', 'a:live', 'a:stats']);
    assert.equal(back(s), s); // дальше назад некуда
    s = fwd(fwd(s));
    assert.equal(where(s), 'b*:stats');
  });

  it('первый переход запоминает стартовый профиль', () => {
    let s = navOpenForeign(start(), B);
    assert.equal(s.nav.entries.length, 2);
    s = back(s);
    assert.equal(where(s), 'a:stats');
  });

  it('новый переход после «назад» отрезает «вперёд»', () => {
    let s = navOpenForeign(start(), B);
    s = navOpenForeign(s, C);
    s = back(s); // b
    s = navSetTab(s, 'live');
    assert.equal(canGo(s.nav, 1), false);
    assert.deepEqual(
      s.nav.entries.map((e) => `${e.puuid}:${e.tab}`),
      ['a:stats', 'b:stats', 'b:live'],
    );
  });

  it('переход туда же не дублируется', () => {
    let s = navSelectOwn(start(), 'a');
    s = navSetTab(s, 'stats');
    s = navSelectOwn(s, 'a');
    assert.equal(s.nav.entries.length, 1);
    assert.equal(canGo(s.nav, -1), false);
  });

  it('«назад» открывает чужой профиль заново, даже если его вкладку закрыли', () => {
    let s = navOpenForeign(start(), B);
    s = navCloseForeign(s);
    assert.equal(s.foreign, null);
    s = back(s);
    assert.equal(where(s), 'b*:stats');
    assert.deepEqual(s.foreign, B);
  });

  it('«назад» к другому чужому заменяет вкладку чужого профиля', () => {
    let s = navOpenForeign(start(), B);
    s = navOpenForeign(s, C);
    s = back(s);
    assert.deepEqual(s.foreign, B);
    s = fwd(s);
    assert.deepEqual(s.foreign, C);
  });

  it('«назад» к своему не трогает вкладку чужого', () => {
    let s = navOpenForeign(start(), B);
    s = back(s);
    assert.equal(where(s), 'a:stats');
    assert.deepEqual(s.foreign, B);
  });

  it('шаг по истории обновляет память вкладки', () => {
    let s = navSetTab(start(), 'live');
    s = back(s); // a:stats
    s = navOpenForeign(s, B);
    s = navSelectOwn(s, 'a');
    assert.equal(where(s), 'a:stats');
  });

  it('игрока добавили в мои — история открывает его как своего', () => {
    let s = navOpenForeign(start(), B);
    s = navSelectOwn(s, 'b'); // «Добавить в мои»
    s = navSelectOwn(s, 'a');
    s = back(s);
    assert.equal(where(s), 'b:stats');
    s = back(s);
    assert.equal(where(s), 'b:stats');
    assert.equal(s.viewingForeign, false);
  });

  it(`история не длиннее ${NAV_LIMIT} шагов`, () => {
    let s = start();
    for (let i = 0; i < NAV_LIMIT + 20; i++) s = navOpenForeign(s, ref(`p${i}`));
    assert.equal(s.nav.entries.length, NAV_LIMIT);
    assert.equal(s.nav.index, NAV_LIMIT - 1);
    assert.equal(where(s), `p${NAV_LIMIT + 19}*:stats`);
  });

  it('без профиля на экране «назад» некуда', () => {
    const s: NavState = { ...start(), selectedPuuid: null };
    assert.equal(navGo(s, -1), s);
    assert.equal(navSetTab(s, 'live').nav, EMPTY_NAV);
  });
});

describe('record', () => {
  it('освежает данные чужого профиля при повторе того же шага', () => {
    const h = record(EMPTY_NAV, null, { puuid: 'b', tab: 'stats', ref: B });
    const fresh = { ...B, profileIconId: 99 };
    const h2 = record(h, null, { puuid: 'b', tab: 'stats', ref: fresh });
    assert.equal(h2.entries.length, 1);
    assert.equal(h2.entries[0].ref?.profileIconId, 99);
  });
});

describe('navRebind', () => {
  it('меняет PUUID в истории и в памяти вкладок', () => {
    let s = navSetTab(start(), 'live');
    s = navOpenForeign(s, B);
    s = navRebind(s, 'a', 'a2');
    s = navRebind(s, 'b', 'b2');
    assert.equal(s.tabByPuuid.a2, 'live');
    assert.equal('a' in s.tabByPuuid, false);
    assert.deepEqual(
      s.nav.entries.map((e) => [e.puuid, e.ref?.puuid ?? null]),
      [
        ['a2', null],
        ['a2', null],
        ['b2', 'b2'],
      ],
    );
  });
});

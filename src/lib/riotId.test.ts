import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanTagInput, isValidGameName, isValidTag, splitRiotId, validateRiotId } from './riotId.ts';

describe('splitRiotId', () => {
  it('делит по «#»', () => {
    assert.deepEqual(splitRiotId('Aluna#11111'), { gameName: 'Aluna', tagLine: '11111' });
    assert.deepEqual(splitRiotId('Aluna#light'), { gameName: 'Aluna', tagLine: 'light' });
  });

  it('обрезает пробелы вокруг частей', () => {
    assert.deepEqual(splitRiotId('  Aluna # 11111 \n'), { gameName: 'Aluna', tagLine: '11111' });
  });

  it('берёт последний «#»', () => {
    assert.deepEqual(splitRiotId('Al#una#EUW'), { gameName: 'Al#una', tagLine: 'EUW' });
  });

  it('делит по «#» даже с неверными частями — их покажет проверка', () => {
    assert.deepEqual(splitRiotId('Al#toolongtag'), { gameName: 'Al', tagLine: 'toolongtag' });
    assert.deepEqual(splitRiotId('#11111'), { gameName: '', tagLine: '11111' });
  });

  it('делит по «-», если после него допустимый тег', () => {
    assert.deepEqual(splitRiotId('Aluna-11111'), { gameName: 'Aluna', tagLine: '11111' });
    assert.deepEqual(splitRiotId('SoftGrass-EUW'), { gameName: 'SoftGrass', tagLine: 'EUW' });
  });

  it('«-» внутри имени остаётся: делим по последнему', () => {
    assert.deepEqual(splitRiotId('Foo-Bar-EUW'), { gameName: 'Foo-Bar', tagLine: 'EUW' });
    assert.deepEqual(splitRiotId('Foo-Bar#EUW'), { gameName: 'Foo-Bar', tagLine: 'EUW' });
  });

  it('не делит по «-», если после него не тег', () => {
    assert.equal(splitRiotId('Mr-X'), null); // «X» — короче 3
    assert.equal(splitRiotId('Name-toolong'), null); // 7 символов
    assert.equal(splitRiotId('Name-12 3'), null); // пробел в теге
    assert.equal(splitRiotId('Name-'), null);
  });

  it('не делит по «-», если до него не имя', () => {
    assert.equal(splitRiotId('ab-EUW'), null); // имя короче 3
    assert.equal(splitRiotId('-EUW'), null);
  });

  it('без разделителей — не Riot ID', () => {
    assert.equal(splitRiotId('Aluna'), null);
    assert.equal(splitRiotId(''), null);
  });

  it('буквы других алфавитов', () => {
    assert.deepEqual(splitRiotId('Ëðën-ÉUW'), { gameName: 'Ëðën', tagLine: 'ÉUW' });
    assert.deepEqual(splitRiotId('Хорошо#RU1'), { gameName: 'Хорошо', tagLine: 'RU1' });
  });
});

describe('isValidTag', () => {
  it('3–5 букв или цифр', () => {
    for (const t of ['EUW', '11111', 'light', 'ab1', 'ÆØÅ']) assert.ok(isValidTag(t), t);
    for (const t of ['', 'EU', '123456', 'a b', 'a-b', 'ab#c', 'ab_c']) assert.ok(!isValidTag(t), t);
  });
});

describe('isValidGameName', () => {
  it('3–16 символов без «#»', () => {
    for (const n of ['Abc', 'Hide on bush', 'Foo-Bar', 'Mr.X_', 'Ëðën', 'abcdefghijklmnop']) assert.ok(isValidGameName(n), n);
    for (const n of ['', 'ab', 'abcdefghijklmnopq', 'Al#una', 'a\tb']) assert.ok(!isValidGameName(n), n);
  });

  it('длина — в символах, а не в UTF-16', () => {
    assert.ok(isValidGameName('😀'.repeat(9))); // 9 символов, но 18 единиц UTF-16
    assert.ok(!isValidGameName('😀'.repeat(17)));
  });
});

describe('validateRiotId', () => {
  it('всё верно', () => {
    assert.equal(validateRiotId('Aluna', '11111'), null);
    assert.equal(validateRiotId(' Aluna ', ' light '), null);
  });

  it('ошибка в имени', () => {
    assert.equal(validateRiotId('', '11111')?.field, 'gameName');
    assert.equal(validateRiotId('Al', '11111')?.field, 'gameName');
    assert.equal(validateRiotId('abcdefghijklmnopq', '11111')?.field, 'gameName');
    assert.match(validateRiotId('Al#una', 'EUW')?.message ?? '', /#/);
  });

  it('ошибка в теге', () => {
    assert.equal(validateRiotId('Aluna', '')?.field, 'tagLine');
    assert.equal(validateRiotId('Aluna', 'EU')?.field, 'tagLine');
    assert.equal(validateRiotId('Aluna', '123456')?.field, 'tagLine');
    assert.equal(validateRiotId('Aluna', 'a-b')?.field, 'tagLine');
  });
});

describe('cleanTagInput', () => {
  it('убирает «#» и пробелы', () => {
    assert.equal(cleanTagInput('#11111'), '11111');
    assert.equal(cleanTagInput(' EU W '), 'EUW');
  });
});

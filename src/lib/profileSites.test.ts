import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { profileUrl } from './profileSites.ts';

describe('profileUrl', () => {
  it('EUW: Имя-Тег', () => {
    assert.equal(profileUrl('opgg', 'Aluna', '11111'), 'https://op.gg/lol/summoners/euw/Aluna-11111');
    assert.equal(profileUrl('leagueofgraphs', 'Aluna', 'light'), 'https://www.leagueofgraphs.com/summoner/euw/Aluna-light');
    assert.equal(profileUrl('mobalytics', 'SoftGrass', '11111'), 'https://mobalytics.gg/lol/profile/euw/SoftGrass-11111/overview');
  });

  it('кодирует пробелы и не-ASCII буквы', () => {
    assert.equal(profileUrl('opgg', 'My LoL Account', 'EUW'), 'https://op.gg/lol/summoners/euw/My%20LoL%20Account-EUW');
    assert.equal(profileUrl('leagueofgraphs', 'Ł354', 'EUW'), 'https://www.leagueofgraphs.com/summoner/euw/%C5%81354-EUW');
  });

  it('«-» в имени остаётся как есть', () => {
    assert.equal(profileUrl('opgg', 'Foo-Bar', 'EUW'), 'https://op.gg/lol/summoners/euw/Foo-Bar-EUW');
  });

  it('символы, ломающие адрес, кодируются', () => {
    assert.equal(profileUrl('opgg', 'a/b?c', 'EUW'), 'https://op.gg/lol/summoners/euw/a%2Fb%3Fc-EUW');
  });
});

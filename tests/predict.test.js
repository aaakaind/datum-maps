// Type-ahead tests: run with `npm test`.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const P = require('../js/predict.js');
const lex = (...texts) => P.Lexicon.from(texts.map((t, i) => [t, 30 - i * 3]));

test('finishes the word being typed from the suggestions on screen', () => {
  const r = P.complete('123 ban', [lex('123 Bank Street, Ottawa', 'Bankfield Road, Manotick')]);
  assert.strictEqual(r.word, 'Bank'); assert.strictEqual(r.rest, 'k');
  assert.deepStrictEqual(r.alts.map(a => a.phrase), ['Bank Street', 'Bankfield Road']);
  assert.strictEqual(P.accept('123 ban', r.word), '123 Bank ');
});

test('the words already typed pick the right next word', () => {
  const src = [lex('Stittsville', 'Stonebridge', 'Stanley Park', '123 Bank Street, Ottawa')];
  assert.strictEqual(P.complete('bank st', src).word, 'Street', 'follows "Bank", not the higher-ranked Stittsville');
  assert.strictEqual(P.complete('st', src).word, 'Stittsville', 'with nothing before it, rank decides');
  assert.strictEqual(P.complete('123 bank ', src).rest, 'Street', 'after a space, the next word');
  assert.strictEqual(P.complete('123 bank street ', src).rest, 'Ottawa');
  assert.strictEqual(P.complete('bank st ', src).rest, 'Ottawa', '"st" is read as "street"');
});

test('after an address, the top result\'s city comes next, not the most common word', () => {
  const src = [P.Lexicon.from([['123 Bank Street, Ottawa, Ontario, Canada', 44], ['123 Bank Street, Batavia, New York, United States', 38],
    ['Standard Bank Arena, Johannesburg', 32], ['123 Bank Street, New London, Connecticut, United States', 26], ['123 Bank Street, New Haven, Connecticut', 20]])];
  const r = P.complete('123 bank street ', src);
  assert.strictEqual(r.rest, 'Ottawa');
  assert.deepStrictEqual(r.alts.map(a => a.word), ['Ottawa', 'Batavia', 'New']);
  assert.deepStrictEqual(P.complete('123 bank st', src).alts.map(a => a.word), ['Street'], 'only words that follow "bank" once one does');
  assert.ok(P.complete('123 sta', src).alts.some(a => a.word === 'Standard'), 'a house number is not a reason to narrow the picks');
});

test('street words finish a street name with no other source', () => {
  assert.strictEqual(P.complete('Elgin Stre', []).rest, 'et');
  assert.strictEqual(P.complete('Rideau Bou', []).word, 'Boulevard');
  assert.strictEqual(P.complete('stre', []), null, 'not on their own');
});

test('accents: typed plain letters finish an accented word', () => {
  const src = [lex('Montréal, Québec', 'École Secondaire De La Salle')];
  assert.strictEqual(P.complete('mont', src).rest, 'réal');
  assert.strictEqual(P.complete('eco', src).rest, 'le');
  assert.strictEqual(P.accept('eco', P.complete('eco', src).word), 'École ');
});

test('house numbers and one stray letter are left alone', () => {
  const src = [lex('1234 Bank Street', 'Bayview Station', '12th Avenue')];
  assert.strictEqual(P.complete('12', src), null, 'not "1234", not "12th"');
  assert.strictEqual(P.complete('1', src), null);
  assert.strictEqual(P.complete('b', src), null, 'one letter with nothing before it');
  assert.strictEqual(P.complete('', src), null);
});

test('a whole word stays as typed unless a longer one is clearly likelier', () => {
  const r = P.complete('bank', [lex('Bank Street', 'Bankfield Road')]);
  assert.strictEqual(r.rest, '', 'no grey text after "bank"');
  assert.deepStrictEqual(r.alts.map(a => a.word), ['Bankfield'], 'the longer word is still offered');
});

test('heavier sources and repeated words rank first', () => {
  const uni = new P.Lexicon().add('Carleton University', 12), L = new P.Lexicon().add('Carling Avenue', 10);
  assert.strictEqual(P.complete('carl', [uni, L]).word, 'Carleton', 'one heavier source beats one lighter');
  L.add('Carling Station', 10).add('Carling Avenue West', 10).add('Carlingwood Mall', 10);
  assert.strictEqual(P.complete('carl', [uni, L]).word, 'Carling', 'a word seen three times overtakes it');
});

test('a capped lexicon forgets the oldest text first', () => {
  const L = new P.Lexicon(2).add('Alpha Road', 10).add('Bravo Road', 10).add('Charlie Road', 10);
  assert.strictEqual(P.complete('alp', [L]), null);
  assert.strictEqual(P.complete('cha', [L]).word, 'Charlie');
});

test('matches(): every typed word starts a word of the place', () => {
  assert.ok(P.matches('123 Bank Street · Ottawa', 'bank st'));
  assert.ok(P.matches('Saint-Laurent Boulevard', 'laur'));
  assert.ok(P.matches('Montréal', 'montr'));
  assert.ok(!P.matches('Eiffel Tower · Paris', 'louvre museum'), 'a recent place that does not fit the typed text');
  assert.ok(P.matches('anything', ''));
});

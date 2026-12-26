// Opening hours tests: run with `npm test`.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const H = require('../js/hours.js');

// Local times in the week of Monday 2026-12-07 (Mo 7 … Su 13, Mo 14).
const at = (day, hh, mm = 0) => new Date(2026, 11, 7 + day, hh, mm);
const MO = 0, TU = 1, WE = 2, TH = 3, FR = 4, SA = 5, SU = 6;
const st = (v, d) => H.status(H.parse(v), d);
const hhmm = (d) => d && `${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

test('24/7 is always open', () => {
  const s = st('24/7', at(WE, 3));
  assert.strictEqual(s.state, 'open'); assert.strictEqual(s.always, true);
  assert.strictEqual(H.label(s, at(WE, 3)), 'Open 24 hours');
  assert.strictEqual(st('Mo-Su 00:00-24:00', at(SU, 23, 59)).always, true, 'every day all day reads as 24/7');
});

test('weekdays and Saturday, Sunday off', () => {
  const v = 'Mo-Fr 09:00-17:00; Sa 10:00-14:00; Su off';
  let s = st(v, at(TU, 10));
  assert.strictEqual(s.state, 'open'); assert.strictEqual(hhmm(s.closes), '8 17:00');
  assert.strictEqual(H.label(s, at(TU, 10)), 'Open now · Closes 17:00');
  s = st(v, at(TU, 8, 59)); assert.strictEqual(s.state, 'closed'); assert.strictEqual(hhmm(s.opens), '8 09:00');
  assert.strictEqual(H.label(s, at(TU, 8, 59)), 'Closed · Opens 09:00');
  s = st(v, at(TU, 17)); assert.strictEqual(s.state, 'closed', 'the end minute is closed'); assert.strictEqual(hhmm(s.opens), '9 09:00');
  assert.strictEqual(H.label(s, at(TU, 17)), 'Closed · Opens tomorrow 09:00');
  s = st(v, at(SA, 13, 30)); assert.strictEqual(s.state, 'open'); assert.match(H.label(s, at(SA, 13, 30)), /Closes 14:00 \(soon\)/);
  s = st(v, at(SA, 15)); assert.strictEqual(s.state, 'closed'); assert.strictEqual(hhmm(s.opens), '14 09:00', 'Sunday off: next is Monday');
  assert.strictEqual(H.label(s, at(SA, 15)), 'Closed · Opens Monday 09:00');
  assert.deepStrictEqual(H.week(H.parse(v)), [['Mo', '09:00–17:00'], ['Tu', '09:00–17:00'], ['We', '09:00–17:00'], ['Th', '09:00–17:00'], ['Fr', '09:00–17:00'], ['Sa', '10:00–14:00'], ['Su', 'Closed']]);
});

test('overnight ranges run into the next day', () => {
  const v = 'Mo-Sa 22:00-02:00';
  let s = st(v, at(TU, 1)); assert.strictEqual(s.state, 'open', 'Monday night, 1 a.m. Tuesday'); assert.strictEqual(hhmm(s.closes), '8 02:00');
  s = st(v, at(TU, 23)); assert.strictEqual(s.state, 'open'); assert.strictEqual(hhmm(s.closes), '9 02:00');
  assert.strictEqual(H.label(s, at(TU, 23)), 'Open now · Closes 02:00 tomorrow');
  s = st(v, at(MO, 1)); assert.strictEqual(s.state, 'closed', 'Sunday has no rule, so Monday 1 a.m. is closed');
  s = st(v, at(SU, 1)); assert.strictEqual(s.state, 'open', 'Saturday night spills into Sunday');
  s = st(v, at(SU, 3)); assert.strictEqual(hhmm(s.opens), '14 22:00');
  assert.strictEqual(st('Fr 18:00-26:00', at(SA, 1, 30)).state, 'open', 'times past 24:00');
});

test('the week wraps from Sunday to Monday', () => {
  const s = st('Su 20:00-03:00', at(MO, 2));
  assert.strictEqual(s.state, 'open'); assert.strictEqual(hhmm(s.closes), '7 03:00');
  const t = st('Su 20:00-03:00', at(MO, 4));
  assert.strictEqual(t.state, 'closed'); assert.strictEqual(hhmm(t.opens), '13 20:00');
  assert.strictEqual(st('Fr-Mo 10:00-16:00', at(SU, 12)).state, 'open', 'a day range that wraps');
  assert.strictEqual(st('Fr-Mo 10:00-16:00', at(TU, 12)).state, 'closed');
});

test('several ranges in a day, and lists of days', () => {
  const v = 'Mo,We,Fr 08:00-12:00,13:00-17:30';
  let s = st(v, at(WE, 12, 30)); assert.strictEqual(s.state, 'closed'); assert.strictEqual(hhmm(s.opens), '9 13:00');
  s = st(v, at(WE, 11)); assert.strictEqual(hhmm(s.closes), '9 12:00');
  assert.strictEqual(st(v, at(TU, 11)).state, 'closed');
  assert.deepStrictEqual(H.week(H.parse(v))[0], ['Mo', '08:00–12:00, 13:00–17:30']);
  assert.strictEqual(st('Mo-Fr 08:00-12:00, 13:00-17:00', at(MO, 14)).state, 'open', 'a space after the comma');
  assert.strictEqual(st('mo-fr 9:00 - 17:00', at(MO, 10)).state, 'open', 'lower case days and loose spacing');
});

test('a later rule replaces earlier ones for its days', () => {
  const v = 'Mo-Su 08:00-20:00; Su off; We 12:00-14:00';
  assert.strictEqual(st(v, at(SU, 10)).state, 'closed');
  assert.strictEqual(st(v, at(WE, 10)).state, 'closed');
  assert.strictEqual(st(v, at(WE, 13)).state, 'open');
  assert.strictEqual(st(v, at(TH, 19)).state, 'open');
  assert.strictEqual(st('Mo-Fr', at(TH, 3)).state, 'open', 'days without times mean all day');
  assert.strictEqual(st('10:00-18:00', at(SA, 11)).state, 'open', 'times without days mean every day');
});

test('ranges touching at midnight merge', () => {
  const s = st('Mo 18:00-24:00; Tu 00:00-04:00', at(MO, 23));
  assert.strictEqual(hhmm(s.closes), '8 04:00');
});

test('public holidays are left out and noted', () => {
  const p = H.parse('Mo-Fr 09:00-17:00; PH off');
  assert.strictEqual(p.holidays, true);
  assert.strictEqual(H.status(p, at(MO, 10)).state, 'open');
  assert.strictEqual(H.parse('Mo-Fr,PH 10:00-16:00').holidays, true);
  assert.strictEqual(st('Mo-Fr,PH 10:00-16:00', at(FR, 11)).state, 'open');
  assert.strictEqual(H.parse('Mo-Fr 09:00-17:00').holidays, false);
});

test('what it cannot read is unsure, not guessed', () => {
  for (const v of ['Jan-Mar Mo-Fr 09:00-17:00', 'Mo-Fr sunrise-sunset', 'Mo-Fr 09:00+', '"by appointment"', 'Mo-Fr 09:00-17:00 || "on call"', 'week 1-26 Mo 10:00-12:00', 'Monday 9-5', 'Mo-Fr 25:00-26:00']) {
    const s = st(v, at(MO, 10));
    assert.strictEqual(s.state, 'unknown', v); assert.strictEqual(H.label(s, at(MO, 10)), '');
    assert.deepStrictEqual(H.week(H.parse(v)), []);
  }
  assert.strictEqual(H.parse(''), null); assert.strictEqual(H.parse(null), null);
  assert.strictEqual(H.status(null).state, 'unknown');
});

test('off on its own is always closed', () => {
  const s = st('off', at(MO, 10));
  assert.strictEqual(s.state, 'closed'); assert.strictEqual(s.opens, null); assert.strictEqual(H.label(s, at(MO, 10)), 'Closed');
});

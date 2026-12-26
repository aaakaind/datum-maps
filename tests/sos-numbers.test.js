// The emergency-number table: shape, sources, and the cases where 112 is not "all emergencies".
'use strict';
const test = require('node:test'), assert = require('node:assert');
const SOS = require('../js/sos-numbers.js');

test('every entry has numbers, labels and an https source', () => {
  const rows = Object.entries(SOS.table);
  assert.ok(rows.length >= 69, 'countries: ' + rows.length);
  for (const [a3, e] of rows) {
    assert.match(a3, /^[A-Z]{3}$/);
    assert.ok(e.n.length >= 1, a3);
    for (const [num, label] of e.n) { assert.match(num, /^\d{2,5}$/, a3 + ' ' + num); assert.ok(label.length > 2, a3); }
    assert.match(e.src, /^https?:\/\//, a3);
  }
});
test('countries where 112 is the police or not in service say so', () => {
  for (const a3 of ['KOR', 'NOR', 'TZA']) assert.match(SOS.lookup(a3).note, /police/, a3);
  assert.match(SOS.lookup('MMR').note, /112 does not work/);
  assert.ok(!SOS.lookup('MMR').n.some(([n]) => n === '112'));
  assert.deepStrictEqual(SOS.lookup('CHE').n.find(([n]) => n === '112'), ['112', 'Reaches the police']);
});
test('known numbers', () => {
  assert.strictEqual(SOS.lookup('CAN').n[0][0], '911');
  assert.strictEqual(SOS.lookup('GBR').n[0][0], '999');
  assert.strictEqual(SOS.lookup('AUS').n[0][0], '000');
  assert.strictEqual(SOS.lookup('DEU').n[0][0], '112');
  assert.strictEqual(SOS.lookup('SGP').n[0][0], '995');
  assert.strictEqual(SOS.lookup('XXX'), null);
});

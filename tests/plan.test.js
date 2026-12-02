// Traffic model, route mixes and stop-order tests: run with `npm test`.
'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const TR = require('../js/traffic.js'), OPT = require('../js/optimize.js'), GR = require('../js/graph.js'), RT = require('../js/router.js');

// Tuesday 2026-12-01, given as local solar time at longitude 0
const at = (h, m = 0) => Date.UTC(2026, 11, 1, h, m);

test('typical traffic: rush hour is slower than night, cities more than the country', () => {
  assert.ok(TR.typicalFactor(2, true, at(8)) > 1.4);
  assert.strictEqual(+TR.typicalFactor(2, true, at(3)).toFixed(3), 1);
  assert.ok(TR.typicalFactor(2, true, at(17, 15)) > TR.typicalFactor(2, false, at(17, 15)));
  assert.strictEqual(TR.typicalFactor(9, true, at(8)), 1, 'footways have no rush hour');
  // the router uses the same model
  assert.strictEqual(RT.typicalFactor, TR.typicalFactor);
});

test('a mix predicts free flow at night and longer at rush hour', () => {
  const m = new TR.Mixer(0); m.add(2, 1, 600); m.add(2, 1, 300); m.add(0, 0, 900);
  const mix = m.done(1900);
  assert.deepStrictEqual(mix.segs, [5, 900, 0, 900], 'consecutive buckets merge');
  assert.strictEqual(mix.fixed, 100);
  assert.strictEqual(TR.freeSeconds(mix), 1900);
  assert.ok(Math.abs(TR.predict(mix, at(3)) - 1900) < 1);
  assert.ok(TR.predict(mix, at(8)) > 2200);
});

test('Valhalla manoeuvres become a mix by speed; ferries are not scaled', () => {
  const mix = TR.mixFromManeuvers([
    { type: 1, length: 0.5, time: 60 },      // 30 km/h: minor, urban
    { type: 9, length: 20, time: 720 },      // 100 km/h: motorway, rural
    { type: 28, length: 3, time: 900 },      // ferry
    { type: 4, length: 0, time: 0 },         // arrive
  ], 10);
  assert.deepStrictEqual(mix.segs, [11, 60, 0, 720]);
  assert.strictEqual(mix.fixed, 900);
  assert.strictEqual(TR.classFromKmh(60), 2);
});

test('departure sweep starts no earlier than now, agrees with the route and finds the quickest slot', () => {
  const m = new TR.Mixer(0); m.add(2, 1, 1800); const mix = m.done();
  const now = at(7, 5), d = TR.departures(mix, now, now, { calib: 2500 });
  assert.strictEqual(d.slots.length, 13);
  assert.strictEqual(d.slots[0].t, now);
  assert.strictEqual(d.at, 0);
  assert.ok(Math.abs(d.slots[0].sec - 2500) < 1e-6, 'slot holding the departure equals the headline time');
  for (let i = 1; i < d.slots.length; i++) assert.strictEqual(d.slots[i].t - d.slots[i - 1].t >= 0, true);
  const fastest = Math.min(...d.slots.map(s => s.sec));
  assert.ok(d.slots[d.best].sec - fastest <= 30);
  // a later departure looks back up to 6 slots
  const later = TR.departures(mix, at(12), now);
  assert.strictEqual(later.slots[0].t, at(10, 30)); assert.strictEqual(later.at, 6);
});

test('joinMixes concatenates legs and refuses a leg without one', () => {
  const a = TR.mixFromManeuvers([{ type: 1, length: 1, time: 120 }], 0), b = TR.mixFromManeuvers([{ type: 1, length: 1, time: 120 }], 0);
  assert.deepStrictEqual(TR.joinMixes([a, b]).segs, [11, 240]);
  assert.strictEqual(TR.joinMixes([a, null]), null);
});

test('on-device driving routes carry a mix that reproduces their traffic time', () => {
  const tile = (x, y) => new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', `14-${x}-${y}.pbf.gz`))));
  const b = new GR.GraphBuilder({ z: 14 }); for (const [x, y] of [[4747, 5864], [4748, 5864]]) b.addTile(x, y, tile(x, y));
  const g = b.finish().graph, R = new RT.Router(g), main = R.main.car, ids = [];
  for (let i = 0; i < g.nN; i++) if (main[i]) ids.push(i);
  ids.sort((p, q) => g.nx[p] - g.nx[q]);
  const pt = (i) => ({ lon: GR.wx2lon(g.nx[i]), lat: GR.wy2lat(g.ny[i]) });
  const from = pt(ids[Math.floor(ids.length * 0.1)]), to = pt(ids[Math.floor(ids.length * 0.9)]);
  // 08:00 local solar time at the area
  const depart = Date.UTC(2026, 11, 1, 8) - (R.lon0 / 15) * 3600000;
  const r = R.route(from, to, { mode: 'car', depart, traffic: 'typical' });
  assert.ok(r.mix && r.mix.segs.length >= 2);
  assert.ok(Math.abs(TR.freeSeconds(r.mix) - r.free) < 2, 'mix adds up to the free-flow time');
  const p = TR.predict(r.mix, depart);
  assert.ok(Math.abs(p - r.seconds) / r.seconds < 0.03, `predicted ${p.toFixed(0)} s vs routed ${r.seconds.toFixed(0)} s`);
  assert.ok(r.seconds > r.free, 'rush hour is slower');
  const walk = R.route(from, to, { mode: 'walk' });
  assert.strictEqual(walk.mix, null);
});

test('stop order: exact search finds the quickest order and never does worse than given', () => {
  // start 0, stops 1..3, end 4 on a line: 0 — 2 — 3 — 1 — 4
  const x = [0, 30, 10, 20, 40], cost = x.map(a => x.map(b => Math.abs(a - b)));
  const r = OPT.bestOrder(cost);
  assert.deepStrictEqual(r.order, [2, 3, 1]); assert.strictEqual(r.cost, 40); assert.strictEqual(r.given, 80); assert.ok(r.exact);
  // already best stays as is
  const y = [0, 10, 20, 30, 40], c2 = y.map(a => y.map(b => Math.abs(a - b)));
  assert.deepStrictEqual(OPT.bestOrder(c2).order, [1, 2, 3]);
  // one stop: nothing to choose
  assert.deepStrictEqual(OPT.bestOrder([[0, 5, 9], [5, 0, 4], [9, 4, 0]]).order, [1]);
  // an unreachable pair is avoided
  const c3 = cost.map(r => r.slice()); c3[2][3] = Infinity;
  assert.ok(Number.isFinite(OPT.bestOrder(c3).cost));
});

test('stop order: heuristic for many stops beats the entered order', () => {
  const pts = []; for (let i = 0; i < 12; i++) pts.push({ lon: (i * 7919 % 12) * 0.01, lat: (i * 104729 % 12) * 0.01 });
  const cost = OPT.straightMatrix(pts, 40), r = OPT.bestOrder(cost);
  assert.strictEqual(r.exact, false); assert.strictEqual(r.order.length, 10);
  assert.deepStrictEqual(r.order.slice().sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(r.cost <= r.given);
});

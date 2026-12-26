// Transit, driving extras and place details tests: run with `npm test`.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const T = require('../js/transit.js'), D = require('../js/drive.js'), P = require('../js/details.js');

const enc = (coords, prec = 6) => { // Google polyline at a precision
  const f = Math.pow(10, prec); let out = '', pl = 0, pn = 0;
  const e = (v) => { v = v < 0 ? ~(v * 2) : v * 2; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v = Math.floor(v / 32); } return s + String.fromCharCode(v + 63); };
  for (const [lon, lat] of coords) { const a = Math.round(lat * f), b = Math.round(lon * f); out += e(a - pl) + e(b - pn); pl = a; pn = b; }
  return out;
};

// A MOTIS /api/v5/plan answer in the shape of the OpenAPI schema: walk, bus, walk.
const PLAN = {
  from: { name: 'START', lat: 45.4215, lon: -75.6972 }, to: { name: 'END', lat: 45.4011, lon: -75.6649 },
  direct: [{ duration: 2400, startTime: '2026-12-07T15:00:00Z', endTime: '2026-12-07T15:40:00Z', transfers: 0, legs: [{ mode: 'WALK', duration: 2400, startTime: '2026-12-07T15:00:00Z', endTime: '2026-12-07T15:40:00Z', distance: 3100, from: { name: 'START', lat: 45.4215, lon: -75.6972 }, to: { name: 'END', lat: 45.4011, lon: -75.6649 }, legGeometry: { points: enc([[-75.6972, 45.4215], [-75.6649, 45.4011]]), precision: 6, length: 2 } }] }],
  itineraries: [
    { duration: 1260, startTime: '2026-12-07T15:10:00Z', endTime: '2026-12-07T15:31:00Z', transfers: 0, legs: [
      { mode: 'WALK', duration: 240, startTime: '2026-12-07T15:10:00Z', endTime: '2026-12-07T15:14:00Z', distance: 280, from: { name: 'START', lat: 45.4215, lon: -75.6972 }, to: { name: 'Rideau A', stopId: 's1', lat: 45.4230, lon: -75.6930 }, legGeometry: { points: enc([[-75.6972, 45.4215], [-75.6930, 45.4230]]), precision: 6, length: 2 } },
      { mode: 'BUS', duration: 900, startTime: '2026-12-07T15:16:00Z', endTime: '2026-12-07T15:31:00Z', scheduledStartTime: '2026-12-07T15:14:00Z', scheduledEndTime: '2026-12-07T15:29:00Z', realTime: true,
        routeShortName: '7', displayName: '7', routeColor: 'B7312C', routeTextColor: 'FFFFFF', headsign: 'Carleton', agencyName: 'OC Transpo',
        from: { name: 'Rideau A', stopId: 's1', lat: 45.4230, lon: -75.6930, track: 'A' }, to: { name: 'Bank / Sunnyside', stopId: 's9', lat: 45.4011, lon: -75.6649 },
        intermediateStops: [{ name: 'a' }, { name: 'b' }, { name: 'c' }], legGeometry: { points: enc([[-75.6930, 45.4230], [-75.68, 45.41], [-75.6649, 45.4011]], 7), precision: 7, length: 3 } },
    ] },
    { duration: 1500, startTime: '2026-12-07T15:05:00Z', endTime: '2026-12-07T15:30:00Z', transfers: 1, legs: [
      { mode: 'SUBWAY', duration: 600, startTime: '2026-12-07T15:05:00Z', endTime: '2026-12-07T15:15:00Z', routeShortName: '1', routeColor: 'zz', from: { name: 'Rideau', lat: 45.4230, lon: -75.6930 }, to: { name: 'Hurdman', lat: 45.41, lon: -75.66 }, legGeometry: { points: '', precision: 6, length: 0 } },
      { mode: 'WALK', duration: 10, startTime: '2026-12-07T15:15:00Z', endTime: '2026-12-07T15:15:10Z', distance: 5, from: { name: 'Hurdman', lat: 45.41, lon: -75.66 }, to: { name: 'Hurdman', lat: 45.41, lon: -75.66 }, legGeometry: { points: '', precision: 6, length: 0 } },
      { mode: 'BUS', duration: 840, startTime: '2026-12-07T15:16:00Z', endTime: '2026-12-07T15:30:00Z', routeShortName: '10', from: { name: 'Hurdman', lat: 45.41, lon: -75.66 }, to: { name: 'END', lat: 45.4011, lon: -75.6649 }, legGeometry: { points: enc([[-75.66, 45.41], [-75.6649, 45.4011]]), precision: 6, length: 2 } },
    ] },
  ],
};

test('builds the plan request for MOTIS', () => {
  const u = new URL(T.planURL({ base: 'https://api.transitous.org', plan: '/api/v5/plan' }, { lat: 45.4215, lon: -75.6972 }, { lat: 45.4011, lon: -75.6649 }, { time: Date.UTC(2026, 11, 7, 15) }));
  assert.strictEqual(u.origin + u.pathname, 'https://api.transitous.org/api/v5/plan');
  assert.strictEqual(u.searchParams.get('fromPlace'), '45.421500,-75.697200');
  assert.strictEqual(u.searchParams.get('toPlace'), '45.401100,-75.664900');
  assert.strictEqual(u.searchParams.get('time'), '2026-12-07T15:00:00.000Z');
  assert.strictEqual(u.searchParams.get('arriveBy'), null);
  const v = new URL(T.planURL({ base: 'http://motis.local:8080' }, { lat: 1, lon: 2 }, { lat: 3, lon: 4 }, { arriveBy: true }));
  assert.strictEqual(v.pathname, '/api/v5/plan', 'a self-hosted base with the default path'); assert.strictEqual(v.searchParams.get('arriveBy'), 'true');
});

test('decodes polylines at precision 6 and 7 (7 is only defined up to |lon| 107, as MOTIS documents)', () => {
  const pts = [[-75.6930, 45.4230], [-75.68, 45.41], [151.2093, -33.8688]];
  for (const p of [6, 7]) T.decode(enc(p === 7 ? pts.slice(0, 2) : pts, p), p).forEach((c, i) => { assert.ok(Math.abs(c[0] - pts[i][0]) < 1e-6 && Math.abs(c[1] - pts[i][1]) < 1e-6, `precision ${p}`); });
});

test('reads itineraries: legs, lines, colours, times, transfers', () => {
  const { itineraries: its, direct } = T.parsePlan(PLAN);
  assert.strictEqual(its.length, 2); assert.strictEqual(direct.length, 1);
  assert.strictEqual(its[0].seconds, 1500, 'sorted by arrival: the subway trip arrives first');
  const bus = its[1];
  assert.strictEqual(bus.transfers, 0); assert.strictEqual(bus.legs.length, 2); assert.strictEqual(bus.rides, 1);
  const [walk, ride] = bus.legs;
  assert.deepStrictEqual([walk.ride, walk.kind, walk.dist], [false, 'Walk', 280]);
  assert.deepStrictEqual([ride.kind, ride.name, ride.color, ride.text, ride.headsign, ride.stops, ride.late, ride.from.track], ['Bus', '7', '#b7312c', '#ffffff', 'Carleton', 3, 2, 'A']);
  assert.strictEqual(ride.coords.length, 3, 'precision 7 decoded'); assert.ok(Math.abs(ride.coords[1][0] + 75.68) < 1e-6);
  assert.ok(bus.walkM === 280);
  const sub = its[0];
  assert.strictEqual(sub.legs.length, 2, 'a 5 m transfer walk is dropped');
  assert.deepStrictEqual([sub.legs[0].kind, sub.legs[0].color], ['Metro', null], 'a bad colour is ignored');
  assert.strictEqual(sub.legs[0].coords.length, 2, 'no geometry: a straight line between stops');
  assert.strictEqual(sub.transfers, 1);
});

test('an itinerary becomes a route the page can draw and list', () => {
  const r = T.toRoute(T.parsePlan(PLAN).itineraries[1], 'Home');
  assert.strictEqual(r.engine, 'transit'); assert.strictEqual(r.seconds, 1260);
  assert.strictEqual(r.coords.length, 4, 'legs joined at shared points');
  assert.deepStrictEqual(r.steps.map(s => s.turn), ['Walk', 'Bus 7', 'Arrive']);
  assert.match(r.steps[1].text, /from Rideau A \(platform A\) toward Carleton · 4 stops to Bank \/ Sunnyside/);
  assert.strictEqual(r.steps[1].ci, 1); assert.strictEqual(r.via, '7');
  assert.deepStrictEqual(T.parsePlan({}), { itineraries: [], direct: [] });
});

// trace_attributes answer in the documented shape: edges with speed_limit and shape indices, and the matched shape.
test('speed limits along a Valhalla route', () => {
  const shape = [[-75.70, 45.42], [-75.69, 45.42], [-75.68, 45.42], [-75.67, 45.42]];
  const body = D.traceBody(shape);
  assert.strictEqual(body.shape_match, 'edge_walk'); assert.ok(body.filters.attributes.includes('edge.speed_limit'));
  assert.deepStrictEqual(D.decode6(body.encoded_polyline).map(c => c.map(x => +x.toFixed(5))), shape);
  const ans = { units: 'kilometers', shape: D.encode6(shape), edges: [
    { speed_limit: 50, begin_shape_index: 0, end_shape_index: 1 }, { speed_limit: 50, begin_shape_index: 1, end_shape_index: 2 },
    { speed_limit: 0, begin_shape_index: 2, end_shape_index: 3 } ] };
  const L = D.limitsFrom(ans);
  assert.strictEqual(L.length, 2, 'equal limits merge'); assert.ok(Math.abs(L[0].to - 1563) < 5, `${L[0].to}`);
  assert.strictEqual(D.limitAt(L, 100), 50); assert.strictEqual(D.limitAt(L, 1500), 50); assert.strictEqual(D.limitAt(L, 2000), null, 'unknown limit');
  assert.strictEqual(D.limitAt(L, 99999), null); assert.strictEqual(D.limitAt([], 10), null);
  assert.strictEqual(D.limitsFrom({ edges: [{ speed_limit: 'unlimited', begin_shape_index: 0, end_shape_index: 3 }], shape: D.encode6(shape) })[0].kph, 'none');
  assert.deepStrictEqual(D.limitsFrom({ error: 'x' }), []);
});

test('the sign and the warning respect units', () => {
  assert.strictEqual(D.signValue(50, false), 50); assert.strictEqual(D.signValue(48.28, true), 30, '30 mph stored as km/h');
  assert.strictEqual(D.signValue(104.6, true), 65); assert.strictEqual(D.signValue('none', false), null);
  assert.strictEqual(D.over(50 / 3.6, 50, false), false); assert.strictEqual(D.over(55 / 3.6, 50, false), false, 'within the margin');
  assert.strictEqual(D.over(56 / 3.6, 50, false), true);
  assert.strictEqual(D.over(33 / 2.23694, 48.28, true), false); assert.strictEqual(D.over(34 / 2.23694, 48.28, true), true);
  assert.strictEqual(D.over(30, null, false), false);
});

test('reads turn lanes', () => {
  const l = D.lanes([{ directions: 8, active: 8 }, { directions: 10, valid: 8 }, { directions: 2 }, { directions: 66 }]);
  assert.deepStrictEqual(l.map(x => [x.dirs.join('+'), x.use, x.show]), [['left', 'active', 'left'], ['through+left', 'valid', 'left'], ['through', '', 'through'], ['through+right', '', 'through']]);
  assert.deepStrictEqual(D.lanes([{ directions: 2 }, { directions: 64 }]), [], 'no lane marked for the route: nothing to show');
  assert.deepStrictEqual(D.lanes(undefined), []);
});

test('place details from OpenStreetMap tags', () => {
  assert.deepStrictEqual(P.ref({ osm_type: 'N', osm_id: 2958171717 }), { type: 'node', id: '2958171717' });
  assert.deepStrictEqual(P.ref('https://www.openstreetmap.org/way/123'), { type: 'way', id: '123' });
  assert.strictEqual(P.ref({ osm_type: 'X', osm_id: 1 }), null); assert.strictEqual(P.ref(null), null);
  const r = { type: 'node', id: '42' };
  assert.strictEqual(P.query(r), '[out:json][timeout:10];node(42);out tags;');
  const d = P.fromOverpass({ elements: [{ type: 'node', id: 42, tags: { name: 'Café', opening_hours: 'Mo-Fr 08:00-18:00', 'contact:phone': '+1 613 555 0100;+1 613 555 0101', website: 'example.com/cafe', wheelchair: 'limited', cuisine: 'coffee_shop;italian' } }] }, r);
  assert.deepStrictEqual(d, { hours: 'Mo-Fr 08:00-18:00', phone: '+1 613 555 0100', web: 'https://example.com/cafe', wheelchair: 'Partly accessible', cuisine: 'Coffee, Italian',
    view: 'https://www.openstreetmap.org/node/42', edit: 'https://www.openstreetmap.org/edit?node=42' });
  assert.strictEqual(P.fromOverpass({ elements: [] }, r), null);
  assert.ok(/^https:\/\//.test(P.fromTags({ website: 'javascript:alert(1)' }).web) || P.fromTags({ website: 'javascript:alert(1)' }).web === '', 'only http(s) links');
});

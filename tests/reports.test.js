// Road-report server tests: create, list by tile, expiry, votes, rate limits, validation, clean-up.
// Run with `npm test`.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const server = import('../lib/reports-server.mjs');
const MIN = 60e3, H = 60 * MIN, D = 24 * H;
const T0 = Date.UTC(2026, 11, 26, 9, 0, 0);
const INST = (n) => n.toString(16).padStart(32, '0');
const OTTAWA = [-75.6972, 45.4215];

function client(st, salt = 'test-salt') {
  let now = T0;
  return {
    get now() { return now; }, tick(ms) { now += ms; },
    async call(method, path, body, install = INST(1), headers = {}) {
      const { handle } = await server;
      const r = await handle(new Request('https://datum.test' + path, { method, headers: { 'content-type': 'application/json', ...(install ? { 'x-datum-install': install } : {}), ...headers }, body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), st, { now, salt });
      return { status: r.status, body: r.status === 204 ? null : await r.json(), headers: r.headers };
    },
  };
}
const tileKey = async (lon, lat) => { const { tileOf } = await server, t = tileOf(lon, lat); return `10/${t.x}/${t.y}`; };
const near = (ll, dx, dy = 0) => [ll[0] + dx, ll[1] + dy];

test('create a report, list it by tile, not from another tile', async () => {
  const { memoryStore, tileOf } = await server, st = memoryStore(), c = client(st);
  const t = tileOf(...OTTAWA); assert.deepStrictEqual(t, { x: 296, y: 366 });
  let r = await c.call('POST', '/api/reports', { type: 'police', lon: OTTAWA[0], lat: OTTAWA[1], heading: 92.4 });
  assert.strictEqual(r.status, 201);
  const rep = r.body.report;
  assert.match(rep.id, /^296-366-[0-9a-z]{10}$/);
  assert.deepStrictEqual({ ...rep, id: 0 }, { id: 0, type: 'police', lon: -75.6972, lat: 45.4215, heading: 92, at: T0, exp: T0 + H, up: 0, gone: 0 });
  r = await c.call('GET', '/api/reports?tiles=' + await tileKey(...OTTAWA), null, null);
  assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body.reports, [rep]);
  assert.match(r.headers.get('cache-control'), /s-maxage=15/);
  assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
  r = await c.call('GET', '/api/reports?tiles=10/300/366,10/1/1', null, null);
  assert.deepStrictEqual(r.body.reports, []);
  // what is stored: no install id, no IP, no free text; hashes only
  const doc = JSON.parse(st.m.get('reports/t/296/366.json').text);
  const s = JSON.stringify([...st.m]);
  assert.ok(!s.includes(INST(1)), 'the install id is never stored');
  assert.deepStrictEqual(Object.keys(doc.reports[0]).sort(), ['at', 'by', 'exp', 'gone', 'heading', 'id', 'lat', 'lon', 'type', 'up', 'vh']);
  assert.match(doc.reports[0].by, /^[0-9a-f]{24}$/);
  // a note is not kept: there is no free text
  r = await c.call('POST', '/api/reports', { type: 'hazard', lon: -75.65, lat: 45.40, note: 'call 555-1234' });
  assert.strictEqual(r.status, 201); assert.ok(!JSON.stringify([...st.m]).includes('555'));
});

test('each type has a lifetime; expired reports are dropped on read and on write', async () => {
  const { memoryStore, TYPES } = await server, st = memoryStore(), c = client(st);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.life / MIN])), { police: 60, jam: 45, hazard: 120, crash: 180, construction: 4320, closure: 4320 });
  const types = Object.keys(TYPES);
  for (const [i, type] of types.entries()) assert.strictEqual((await c.call('POST', '/api/reports', { type, lon: OTTAWA[0] + i * 0.004, lat: OTTAWA[1] })).status, 201);
  const key = await tileKey(...OTTAWA), list = async () => (await c.call('GET', '/api/reports?tiles=' + key)).body.reports.map(r => r.type).sort();
  assert.deepStrictEqual(await list(), [...types].sort());
  c.tick(50 * MIN); assert.deepStrictEqual(await list(), ['closure', 'construction', 'crash', 'hazard', 'police']);
  c.tick(15 * MIN); assert.deepStrictEqual(await list(), ['closure', 'construction', 'crash', 'hazard']);
  c.tick(2 * H); assert.deepStrictEqual(await list(), ['closure', 'construction']);
  // a write to the tile removes expired ones from storage
  await c.call('POST', '/api/reports', { type: 'jam', lon: OTTAWA[0] + 0.03, lat: OTTAWA[1] });
  const stored = JSON.parse(st.m.get('reports/t/296/366.json').text).reports.map(r => r.type).sort();
  assert.deepStrictEqual(stored, ['closure', 'construction', 'jam']);
  c.tick(3 * D); assert.deepStrictEqual(await list(), []);
});

test('"still there" extends a report up to a cap; enough "not there" removes it; one vote per install', async () => {
  const { memoryStore } = await server, st = memoryStore(), c = client(st);
  const id = (await c.call('POST', '/api/reports', { type: 'police', lon: OTTAWA[0], lat: OTTAWA[1] }, INST(1))).body.report.id;
  c.tick(50 * MIN);
  let r = await c.call('POST', `/api/reports/${id}/vote`, { vote: 'up' }, INST(2));
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.report.up, 1); assert.strictEqual(r.body.report.exp, c.now + H, 'extended by a full lifetime from now');
  r = await c.call('POST', `/api/reports/${id}/vote`, { vote: 'up' }, INST(2));
  assert.strictEqual(r.body.counted, false); assert.strictEqual(r.body.report.up, 1, 'the same install counts once');
  r = await c.call('POST', `/api/reports/${id}/vote`, { vote: 'up' }, INST(1));
  assert.strictEqual(r.body.counted, false, 'the reporter cannot confirm their own report');
  // the query form (what vercel.json rewrites the path to) works the same
  for (const n of [3, 10, 11]) { c.tick(50 * MIN); r = await c.call('POST', `/api/reports?id=${id}&action=vote`, { vote: 'up' }, INST(n)); }
  assert.strictEqual(r.body.report.up, 4);
  assert.strictEqual(r.body.report.exp, T0 + 4 * H, 'never past the cap for police (4 h after it was reported)');
  // not there: one is not enough while it is confirmed; it goes once "not there" outnumbers "still there"
  for (const n of [4, 5, 6, 12]) { r = await c.call('POST', `/api/reports/${id}/vote`, { vote: 'gone' }, INST(n)); assert.ok(r.body.report, 'still there'); }
  r = await c.call('POST', `/api/reports/${id}/vote`, { vote: 'gone' }, INST(13));
  assert.deepStrictEqual(r.body, { removed: true });
  r = await c.call('POST', `/api/reports/${id}/vote`, { vote: 'up' }, INST(7));
  assert.strictEqual(r.status, 404);
  // two "not there" remove an unconfirmed one; the reporter can take theirs back at once
  const id2 = (await c.call('POST', '/api/reports', { type: 'hazard', lon: OTTAWA[0], lat: OTTAWA[1] }, INST(1))).body.report.id;
  assert.ok((await c.call('POST', `/api/reports/${id2}/vote`, { vote: 'gone' }, INST(8))).body.report);
  assert.deepStrictEqual((await c.call('POST', `/api/reports/${id2}/vote`, { vote: 'gone' }, INST(9))).body, { removed: true });
  const id3 = (await c.call('POST', '/api/reports', { type: 'crash', lon: OTTAWA[0], lat: OTTAWA[1] }, INST(1))).body.report.id;
  assert.deepStrictEqual((await c.call('POST', `/api/reports/${id3}/vote`, { vote: 'gone' }, INST(1))).body, { removed: true });
});

test('the same thing reported twice nearby is one report, confirmed', async () => {
  const { memoryStore } = await server, st = memoryStore(), c = client(st);
  const a = (await c.call('POST', '/api/reports', { type: 'crash', lon: OTTAWA[0], lat: OTTAWA[1], heading: 90 }, INST(1))).body.report;
  let r = await c.call('POST', '/api/reports', { type: 'crash', ...{ lon: near(OTTAWA, 0.0008)[0], lat: OTTAWA[1] }, heading: 100 }, INST(2));
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.merged, true); assert.strictEqual(r.body.report.id, a.id); assert.strictEqual(r.body.report.up, 1);
  r = await c.call('POST', '/api/reports', { type: 'crash', lon: OTTAWA[0], lat: OTTAWA[1], heading: 270 }, INST(3));
  assert.strictEqual(r.status, 201, 'the other direction of the road is another report');
  r = await c.call('POST', '/api/reports', { type: 'police', lon: OTTAWA[0], lat: OTTAWA[1] }, INST(3));
  assert.strictEqual(r.status, 201, 'another type is another report');
});

test('rate limits: per install (rotating daily hash) and per tile', async () => {
  const { memoryStore, LIMITS } = await server, st = memoryStore(), c = client(st);
  const at = (i) => ({ lon: OTTAWA[0] + (i % 20) * 0.003, lat: OTTAWA[1] + Math.floor(i / 20) * 0.003 });
  for (let i = 0; i < LIMITS.installReportsPerHour; i++) assert.strictEqual((await c.call('POST', '/api/reports', { type: 'hazard', ...at(i) })).status, 201, 'report ' + i);
  let r = await c.call('POST', '/api/reports', { type: 'hazard', ...at(30) });
  assert.strictEqual(r.status, 429); assert.match(r.body.error, /this device/);
  c.tick(H + 1); assert.strictEqual((await c.call('POST', '/api/reports', { type: 'hazard', ...at(31) })).status, 201, 'the hourly limit lifts');
  // the stored rate record is keyed by a hash of (day, install id) only
  const rates = [...st.m.keys()].filter(k => k.startsWith('reports/r/'));
  assert.strictEqual(rates.length, 1); assert.match(rates[0], /^reports\/r\/[0-9a-f]{24}\.json$/);
  c.tick(D); await c.call('POST', '/api/reports', { type: 'hazard', ...at(32) });
  assert.strictEqual([...st.m.keys()].filter(k => k.startsWith('reports/r/')).length, 2, 'a new day is a new, unlinkable record');
  // per tile: many installs together cannot flood one area
  const st2 = memoryStore(), c2 = client(st2);
  let ok = 0, last;
  for (let i = 0; i < LIMITS.tileReportsPerHour + 5; i++) { last = await c2.call('POST', '/api/reports', { type: 'hazard', ...at(i) }, INST(100 + i)); if (last.status === 201) ok++; }
  assert.strictEqual(ok, LIMITS.tileReportsPerHour); assert.strictEqual(last.status, 429); assert.match(last.body.error, /this area/);
  // votes per install per hour
  const st3 = memoryStore(), c3 = client(st3), ids = [];
  for (let i = 0; i < 8; i++) { c3.tick(H + 1); ids.push((await c3.call('POST', '/api/reports', { type: 'construction', ...at(i) }, INST(1))).body.report.id); }
  let votes = 0;
  for (let i = 0; i < LIMITS.installVotesPerHour + 3; i++) { r = await c3.call('POST', `/api/reports/${ids[i % 8]}/vote`, { vote: 'up' }, INST(2)); if (r.status === 429) break; votes++; }
  assert.strictEqual(votes, LIMITS.installVotesPerHour);
});

test('validation: types, positions, heading, tiles, ids, install id, size; 503 without storage', async () => {
  const { memoryStore } = await server, st = memoryStore(), c = client(st);
  const bad = [
    { type: 'speedtrap', lon: 0, lat: 0 }, { type: 'toString', lon: 0, lat: 0 }, { type: 'police', lon: 181, lat: 0 }, { type: 'police', lon: 0, lat: -86 },
    { type: 'police', lon: '1', lat: 2 }, { type: 'police', lat: 2 }, { type: 'police', lon: 1, lat: 2, heading: 360 }, { type: 'police', lon: 1, lat: 2, heading: 'N' },
  ];
  for (const b of bad) assert.strictEqual((await c.call('POST', '/api/reports', b)).status, 400, JSON.stringify(b));
  assert.strictEqual((await c.call('POST', '/api/reports', '{nope')).status, 400);
  assert.strictEqual((await c.call('POST', '/api/reports', { type: 'police', lon: 1, lat: 2 }, null)).status, 400, 'install id needed');
  assert.strictEqual((await c.call('POST', '/api/reports', { type: 'police', lon: 1, lat: 2 }, 'not-hex')).status, 400);
  assert.strictEqual((await c.call('POST', '/api/reports', { type: 'police', lon: 1, lat: 2, pad: 'x'.repeat(600) })).status, 413);
  for (const t of ['', '9/1/1', '10/1024/1', '10/-1/1', '10/a/b', Array.from({ length: 41 }, (_, i) => `10/${i}/1`).join(',')])
    assert.strictEqual((await c.call('GET', '/api/reports?tiles=' + t, null, null)).status, 400, t.slice(0, 30));
  for (const id of ['x', '1-2-abc', '2000-1-0123456789', '../t/1/1']) assert.strictEqual((await c.call('POST', `/api/reports?id=${encodeURIComponent(id)}&action=vote`, { vote: 'up' })).status, 400, id);
  assert.strictEqual((await c.call('POST', '/api/reports?id=1-2-0123456789&action=vote', { vote: 'maybe' })).status, 400);
  assert.strictEqual((await c.call('PUT', '/api/reports', {})).status, 405);
  assert.strictEqual((await c.call('GET', '/api/reports?tiles=10/1/1', null, null)).status, 200);
  assert.strictEqual(st.m.size, 0, 'nothing was written by any rejected request');
  const { handle } = await server;
  const r = await handle(new Request('https://datum.test/api/reports?tiles=10/1/1'), null);
  assert.strictEqual(r.status, 503); assert.match((await r.json()).error, /not set up/);
  assert.strictEqual((await handle(new Request('https://datum.test/api/reports', { method: 'OPTIONS' }), null)).headers.get('access-control-allow-headers'), 'content-type, x-datum-install');
});

test('concurrent writes to one tile: etags keep both, a lost race retries', async () => {
  const { memoryStore, handle } = await server, st = memoryStore();
  // a store that lets two writers read the same version before either writes
  let gate = null; const real = st.get;
  st.get = async (p) => { const v = await real(p); if (gate) await gate; return v; };
  let open; gate = new Promise(r => { open = r; });
  const post = (i) => handle(new Request('https://datum.test/api/reports', { method: 'POST', headers: { 'x-datum-install': INST(i) }, body: JSON.stringify({ type: 'jam', lon: OTTAWA[0] + i * 0.01, lat: OTTAWA[1] }) }), st, { now: T0, salt: 's' });
  const both = Promise.all([post(1), post(2)]); setTimeout(() => { gate = null; open(); }, 20);
  const rs = await both;
  assert.deepStrictEqual(rs.map(r => r.status), [201, 201]);
  assert.strictEqual(JSON.parse(st.m.get('reports/t/296/366.json').text).reports.length, 2, 'neither report was lost');
});

test('sweep deletes ended reports, empty tiles and old rate records; cron secret is checked', async () => {
  const { memoryStore, handle, sweep } = await server;
  let clock = T0; const st = memoryStore(() => clock), c = client(st);
  await c.call('POST', '/api/reports', { type: 'police', lon: OTTAWA[0], lat: OTTAWA[1] });
  await c.call('POST', '/api/reports', { type: 'closure', lon: 2.35, lat: 48.85 });
  clock = T0 + 3 * H;
  let out = await sweep(st, T0 + 3 * H);
  assert.deepStrictEqual(out, { tiles: 2, removedReports: 1, deletedTiles: 1, deletedRates: 0 });
  assert.deepStrictEqual([...st.m.keys()].filter(k => k.startsWith('reports/t/')), ['reports/t/518/352.json']);
  out = await sweep(st, T0 + 4 * D);
  assert.deepStrictEqual(out, { tiles: 1, removedReports: 1, deletedTiles: 1, deletedRates: 1 });
  assert.strictEqual(st.m.size, 0, 'nothing left after every report ended');
  const sw = (auth) => handle(new Request('https://datum.test/api/reports?sweep=1', { headers: auth ? { authorization: auth } : {} }), st, { cronSecret: 'cs' });
  assert.strictEqual((await sw()).status, 401); assert.strictEqual((await sw('Bearer nope')).status, 401); assert.strictEqual((await sw('Bearer cs')).status, 200);
});

test('the Vercel function uses the fetch-handler shape and answers 503 with no storage', async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN; delete process.env.BLOB_STORE_ID;
  const mod = (await import('../api/reports.mjs')).default;
  assert.strictEqual(typeof mod.fetch, 'function');
  const r = await mod.fetch(new Request('https://datum.test/api/reports?tiles=10/296/366'));
  assert.strictEqual(r.status, 503);
});

// Sync tests: the key, the encryption, merging two devices' copies, and the server's rules.
// Run with `npm test`.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const Y = require('../js/sync.js');
const server = import('../lib/sync-server.mjs');
const tripKey = (t) => [t.mode, t.from.ll.join(), t.to.ll.join()].join('|');
const P = (name, lon, lat, at) => ({ name, ll: [lon, lat], at });

test('a sync key reads back, forgives typing, and nothing else passes', () => {
  const k = Y.newKey();
  assert.match(k, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.deepStrictEqual([...Y.parseKey(k)], [...Y.parseKey(Y.groupKey(k).toLowerCase())]);
  assert.strictEqual(Y.encodeKey(Y.parseKey(k)), k);
  assert.strictEqual(Y.parseKey(k.replace(/0/g, 'O').replace(/1/g, 'l')) + '', Y.parseKey(k) + '');
  assert.strictEqual(Y.parseKey(k.slice(1)), null);
  assert.strictEqual(Y.parseKey('U'.repeat(26)), null);
  assert.notStrictEqual(Y.newKey(), Y.newKey());
});

test('the same key gives the same id on every device; the data only opens with that key', async () => {
  const key = Y.newKey(), a = await Y.derive(key), b = await Y.derive(Y.groupKey(key));
  assert.strictEqual(a.id, b.id); assert.strictEqual(a.write, b.write);
  assert.match(a.id, /^[0-9a-f]{64}$/); assert.notStrictEqual(a.id, a.write);
  const doc = { saved: [P('Grandma’s house', -75.7, 45.4, 1)] };
  const sealed = await Y.seal(a, doc);
  assert.ok(!sealed.includes('Grandma') && !Buffer.from(sealed, 'base64').toString('latin1').includes('Grandma'), 'nothing readable');
  assert.deepStrictEqual(await Y.open(b, sealed), doc);
  await assert.rejects(Y.open(await Y.derive(Y.newKey()), sealed), 'another key cannot open it');
  const other = { ...a, id: 'f'.repeat(64) };
  await assert.rejects(Y.open(other, sealed), 'bound to its id');
});

test('merging keeps both devices’ places, respects removals, and lets a later save win', () => {
  const now = 10_000_000;
  const a = { saved: [P('Café', -75.70, 45.42, 100), P('Gym', -75.71, 45.43, 200)], tomb: {} };
  const b = { saved: [P('Café', -75.70, 45.42, 100), P('Park', -75.72, 45.44, 300)], tomb: { [Y.placeKey(P('', -75.71, 45.43))]: 250 } };
  let m = Y.merge(a, b, tripKey, now);
  assert.deepStrictEqual(m.saved.map(x => x.name), ['Park', 'Café'], 'Gym was removed on b after it was saved');
  // saved again on a after the removal: it comes back
  m = Y.merge({ saved: [P('Gym', -75.71, 45.43, 400)] }, m, tripKey, now);
  assert.deepStrictEqual(m.saved.map(x => x.name), ['Gym', 'Park', 'Café']);
  // old tombstones are dropped after 120 days
  assert.deepStrictEqual(Object.keys(Y.merge({ tomb: { a: 1 } }, {}, tripKey, 200 * 864e5).tomb), []);
});

test('Home and Work go to whichever device changed them last, including a removal', () => {
  const home1 = P('Old flat', 1, 1), home2 = P('New house', 2, 2);
  let m = Y.merge({ home: home1, stamp: { home: 100 } }, { home: home2, stamp: { home: 200 } }, tripKey);
  assert.strictEqual(m.home.name, 'New house'); assert.strictEqual(m.stamp.home, 200);
  m = Y.merge({ home: null, stamp: { home: 300 } }, m, tripKey);
  assert.strictEqual(m.home, null, 'removed later wins');
  m = Y.merge({ work: P('Studio', 3, 3), stamp: { work: 50 } }, {}, tripKey);
  assert.strictEqual(m.work.name, 'Studio');
});

test('trips: the union, newest first, keeping a finished mark', () => {
  const t = (at, x, done) => ({ at, mode: 'car', from: { ll: [0, 0] }, to: { ll: [x, 0] }, ...(done ? { done } : {}) });
  const m = Y.merge({ trips: [t(5, 1, 99), t(3, 2)] }, { trips: [t(9, 1), t(1, 3)] }, tripKey);
  assert.deepStrictEqual(m.trips.map(x => [x.at, x.to.ll[0], x.done || 0]), [[9, 1, 99], [3, 2, 0], [1, 3, 0]]);
  assert.ok(Y.merge({ trips: Array.from({ length: 40 }, (_, i) => t(i, i)) }, {}, tripKey).trips.length === 30);
});

// ---- the server
const req = (method, id, o = {}) => new Request(`https://datum.test/api/sync?id=${id}`, { method, headers: { ...(o.write ? { authorization: `Bearer ${o.write}` } : {}), 'content-type': 'application/json' }, body: o.body });
const body = (data, rev) => JSON.stringify({ data, rev });

test('server: create, read, update in order, refuse a stale write and a stranger', async () => {
  const { handle, memoryStore } = await server, st = memoryStore();
  const id = 'a'.repeat(64), w = 'b'.repeat(64), w2 = 'c'.repeat(64);
  assert.strictEqual((await handle(req('GET', id), st)).status, 404);
  let r = await handle(req('PUT', id, { write: w, body: body('QUJD', 0) }), st);
  assert.strictEqual(r.status, 200); assert.deepStrictEqual(await r.json(), { rev: 1 });
  r = await handle(req('GET', id), st); assert.deepStrictEqual(await r.json(), { data: 'QUJD', rev: 1 });
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
  r = await handle(req('PUT', id, { write: w, body: body('REVG', 0) }), st);
  assert.strictEqual(r.status, 409); assert.strictEqual((await r.json()).rev, 1, 'a device that missed an update must merge first');
  assert.strictEqual((await handle(req('PUT', id, { write: w2, body: body('WFla', 1) }), st)).status, 403, 'someone who only knows the id cannot overwrite');
  assert.strictEqual((await handle(req('DELETE', id, { write: w2 }), st)).status, 403, '… or delete');
  assert.strictEqual((await handle(req('PUT', id, { body: body('WFla', 1) }), st)).status, 401);
  r = await handle(req('PUT', id, { write: w, body: body('REVG', 1) }), st); assert.deepStrictEqual(await r.json(), { rev: 2 });
  const stored = JSON.parse([...st.m.values()][0].text);
  assert.deepStrictEqual(Object.keys(stored).sort(), ['at', 'data', 'rev', 'v', 'w']);
  assert.notStrictEqual(stored.w, w, 'only a hash of the write secret is kept');
  assert.strictEqual((await handle(req('DELETE', id, { write: w }), st)).status, 200);
  assert.strictEqual((await handle(req('GET', id), st)).status, 404);
});

test('server: rejects bad ids, junk and oversized uploads; says so when storage is missing', async () => {
  const { handle, memoryStore, MAX_BYTES } = await server, st = memoryStore(), w = 'b'.repeat(64);
  for (const id of ['', 'xyz', 'A'.repeat(64), 'a'.repeat(63), '../' + 'a'.repeat(61)]) assert.strictEqual((await handle(req('GET', encodeURIComponent(id)), st)).status, 400, id);
  const id = 'd'.repeat(64);
  assert.strictEqual((await handle(req('PUT', id, { write: w, body: 'nope' }), st)).status, 400);
  assert.strictEqual((await handle(req('PUT', id, { write: w, body: body('<script>', 0) }), st)).status, 400);
  assert.strictEqual((await handle(req('PUT', id, { write: w, body: JSON.stringify({ data: 'QQ==', rev: -1 }) }), st)).status, 400);
  assert.strictEqual((await handle(req('PUT', id, { write: w, body: body('Q'.repeat(MAX_BYTES), 0) }), st)).status, 413);
  assert.strictEqual((await handle(req('GET', id), null)).status, 503);
  assert.strictEqual((await handle(new Request('https://datum.test/api/sync', { method: 'OPTIONS' }), null)).status, 204);
});

test('two devices through the server end up with the same places', async () => {
  const { handle, memoryStore } = await server, st = memoryStore();
  const f = async (url, init = {}) => handle(new Request(url, init), st);
  const key = Y.newKey(), k = await Y.derive(key), c = Y.client('https://datum.test/api/sync', f);
  let a = { saved: [P('Café', 1, 1, 10)], home: P('Home A', 5, 5), stamp: { home: 10 } };
  let b = { saved: [P('Park', 2, 2, 20)], tomb: {} };
  const ra = await Y.syncOnce(c, k, a, tripKey); assert.ok(ra.uploaded); a = ra.doc;
  const rb = await Y.syncOnce(c, k, b, tripKey); b = rb.doc;
  assert.deepStrictEqual(b.saved.map(x => x.name), ['Park', 'Café']); assert.strictEqual(b.home.name, 'Home A');
  const again = await Y.syncOnce(c, k, a, tripKey); a = again.doc;
  assert.deepStrictEqual(a.saved.map(x => x.name), ['Park', 'Café']);
  assert.strictEqual((await Y.syncOnce(c, k, a, tripKey)).uploaded, false, 'nothing new: nothing sent');
  // a conflicting write in between is merged, not lost
  const stale = await c.get(k);
  await c.put(k, Y.merge(stale.doc, { saved: [P('Library', 3, 3, 30)] }, tripKey), stale.rev);
  const r = await Y.syncOnce(c, k, { ...a, saved: [...a.saved, P('Bakery', 4, 4, 40)] }, tripKey);
  assert.deepStrictEqual(r.doc.saved.map(x => x.name).sort(), ['Bakery', 'Café', 'Library', 'Park']);
  assert.ok(![...st.m.values()][0].text.includes('Café'), 'the server only holds ciphertext');
});

test('the Vercel function uses the fetch-handler shape and answers 503 with no storage', async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN; delete process.env.BLOB_STORE_ID;
  const mod = (await import('../api/sync.mjs')).default;
  assert.strictEqual(typeof mod.fetch, 'function', 'export default { fetch }');
  const r = await mod.fetch(new Request('https://datum.test/api/sync?id=' + 'a'.repeat(64)));
  assert.strictEqual(r.status, 503);
  assert.match((await r.json()).error, /not set up/);
});

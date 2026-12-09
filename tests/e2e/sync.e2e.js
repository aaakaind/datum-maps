// Browser test: end-to-end encrypted sync between two devices (two separate browser profiles),
// through the real server code (lib/sync-server.mjs) with an in-memory store.
//   node tests/e2e/sync.e2e.js   (needs Playwright with Chromium)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

(async () => {
  const { handle, memoryStore } = await import('../../lib/sync-server.mjs');
  const store = memoryStore(), calls = [];
  const browser = await chromium.launch();
  const device = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
    await ctx.route('**/*', async (rt) => { const r = rt.request(), u = new URL(r.url());
      if (u.origin === ORIGIN && u.pathname === '/api/sync') {
        calls.push(`${name} ${r.method()}`);
        const res = await handle(new Request(u, { method: r.method(), headers: r.headers(), body: r.postData() || undefined }), store);
        return rt.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
      }
      if (u.origin !== ORIGIN) return rt.abort();
      const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
    const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(ORIGIN + '/'); await page.waitForFunction(() => window.__datum && __datum.S);
    return page;
  };
  const S = (p, f, a) => p.evaluate(f, a);
  const place = (name, lon, lat) => ({ kind: 'place', name, ll: [lon, lat], cat: 'Café', g: 'food', addr: 'Bank Street' });
  const settle = (p) => p.waitForFunction(() => !__datum.SYNC.key || (__datum.SYNC.last && !document.querySelector('#settings:not([hidden]) .busy')));

  // ---- device A: has places, turns sync on
  const A = await device('A');
  assert.match(await S(A, () => { __datum.openSettings(); return document.getElementById('set-sync').textContent; }), /server cannot read them/);
  await A.evaluate(([a, b]) => {
    localStorage.setItem('datum.saved', JSON.stringify([{ ...a, at: 1000 }]));
    localStorage.setItem('datum.home', JSON.stringify(b)); localStorage.setItem('datum.labelAt', JSON.stringify({ home: 1000, work: 0 }));
  }, [place('Morning Café', -75.69, 45.42), place('12 Maple Lane', -75.70, 45.41)]);
  await A.reload(); await A.waitForFunction(() => window.__datum && __datum.S);
  await S(A, () => __datum.openSettings());
  await A.click('[data-sync="on"]');
  await A.waitForFunction(() => __datum.SYNC.key && __datum.SYNC.last);
  assert.strictEqual(await S(A, () => __datum.SYNC.err), '');
  const key = await S(A, () => __datum.SYNC.key);
  assert.match(key, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.match(await A.textContent('#sync-shown'), /^[0-9A-Z]{5}-•/, 'key hidden until asked');
  await A.click('[data-sync="show"]');
  assert.strictEqual((await A.textContent('#sync-shown')).replace(/-/g, ''), key);

  // the server holds one record, and nothing readable in it
  assert.strictEqual(store.m.size, 1);
  const rec = [...store.m.values()][0].text;
  for (const s of ['Morning', 'Maple', '-75.69', '45.42', key]) assert.ok(!rec.includes(s), 'server does not see ' + s);

  // ---- device B: links with the key typed by hand (lower case, spaces)
  const B = await device('B');
  await S(B, () => { localStorage.setItem('datum.saved', JSON.stringify([{ name: 'Park', ll: [-75.71, 45.43], at: 2000, kind: 'place' }])); });
  await B.reload(); await B.waitForFunction(() => window.__datum && __datum.S);
  await S(B, () => __datum.openSettings());
  await B.click('[data-sync="enter"]');
  await B.fill('#sync-key', 'not a key'); await B.click('[data-sync="link"]');
  assert.match(await B.textContent('#set-sync'), /not a sync key/);
  await B.fill('#sync-key', key.toLowerCase().replace(/(.{5})/g, '$1 '));
  await B.click('[data-sync="link"]');
  await B.waitForFunction(() => __datum.SYNC.last);
  assert.deepStrictEqual(await S(B, () => __datum.S.saved.map(x => x.name)), ['Park', 'Morning Café'], 'B gets A’s place and keeps its own');
  assert.strictEqual(await S(B, () => __datum.S.home && __datum.S.home.name), '12 Maple Lane', 'Home came across');
  assert.deepStrictEqual(JSON.parse(await S(B, () => localStorage.getItem('datum.saved'))).map(x => x.name), ['Park', 'Morning Café'], 'kept on B');

  // ---- A syncs again: gets B's place
  await S(A, () => __datum.syncNow());
  assert.deepStrictEqual(await S(A, () => __datum.S.saved.map(x => x.name)), ['Park', 'Morning Café']);

  // ---- B unsaves the café from its place card; A loses it too
  await S(B, () => { const c = __datum.S.saved.find(x => x.name === 'Morning Café'); __datum.S.card = { ...c, kind: 'place' }; __datum.render(); });
  await B.keyboard.press('Escape');
  const rev = await S(B, () => __datum.SYNC.rev);
  await B.click('#save');
  await B.waitForFunction(() => !__datum.S.saved.some(x => x.name === 'Morning Café'));
  await B.waitForFunction((r) => __datum.SYNC.rev > r && !__datum.SYNC.err, rev, { timeout: 10000 }); // uploaded by itself, shortly after
  await S(A, () => __datum.syncNow());
  assert.deepStrictEqual(await S(A, () => __datum.S.saved.map(x => x.name)), ['Park'], 'a removal on one device reaches the other');

  // ---- a link opened on a third device offers to connect, and the key leaves the address at once
  const C = await device('C');
  await C.goto(ORIGIN + '/?x#sync=' + key); await C.waitForFunction(() => window.__datum && __datum.S);
  assert.ok(!(await C.evaluate(() => location.href)).includes(key), 'key not left in the address bar');
  await C.waitForSelector('#settings:not([hidden]) [data-sync="link"]');
  await C.click('[data-sync="link"]');
  await C.waitForFunction(() => __datum.SYNC.last);
  assert.deepStrictEqual(await S(C, () => __datum.S.saved.map(x => x.name)), ['Park']);

  // ---- delete from the server (two taps); devices keep their copies
  await A.click('[data-sync="delete"]'); assert.match(await A.textContent('#set-sync'), /Tap again to delete/);
  await A.click('[data-sync="delete"]');
  await A.waitForFunction(() => !__datum.SYNC.key);
  assert.strictEqual(store.m.size, 0, 'gone from the server');
  assert.deepStrictEqual(await S(A, () => __datum.S.saved.map(x => x.name)), ['Park']);

  // ---- no storage on the server: a clear message, nothing lost
  const D = await device('D');
  await D.route('**/api/sync*', rt => rt.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Sync is not set up on this server yet' }) }));
  await S(D, () => __datum.openSettings()); await D.click('[data-sync="on"]');
  await D.waitForFunction(() => __datum.SYNC.err);
  assert.match(await D.textContent('#set-sync'), /not set up on this server yet/);

  for (const p of [A, B, C, D]) assert.deepStrictEqual(p.errors, [], 'no page errors');
  await browser.close();
  console.log(`ok · sync: turn on, key hidden/shown, ciphertext only on the server, link by key and by link, merge both ways, removal, delete, no server · ${calls.length} requests`);
})().catch((e) => { console.error(e); process.exit(1); });

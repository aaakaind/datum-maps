// Browser test: several region packs on one device — the Offline list, downloading two cities,
// on-device routing in each, opening a pack place, removing one, and reloading.
//   node tests/e2e/regions.e2e.js   (needs Playwright with Chromium; packs are read from packs/)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const fetched = [];
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.origin !== ORIGIN) return rt.abort();
    if (u.pathname.startsWith('/packs/')) fetched.push(u.pathname);
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = (f, a) => page.evaluate(f, a);
  const boot = () => page.waitForFunction(() => window.__datum && __datum.S);
  const status = (id) => S((i) => (__datum.S.packs[i] || {}).status || 'none', id);
  const route = (a, b) => S(([a, b]) => __datum.OFF.engine('route', { from: { lon: a[0], lat: a[1] }, to: { lon: b[0], lat: b[1] }, opts: { mode: 'car' } }), [a, b]);
  const TOR = [[-79.3871, 43.6426], [-79.3806, 43.6544]], MTL = [[-73.5673, 45.5017], [-73.5540, 45.5088]];

  await page.goto(ORIGIN + '/'); await boot();
  const packs = await S(() => __datum.CONFIG.packs.map(p => p.id));
  assert.ok(packs.length >= 4 && packs[0] === 'ottawa-gatineau', 'several packs listed: ' + packs.join(', '));
  for (const id of packs) assert.ok(fs.existsSync(path.join(ROOT, 'packs', id, 'manifest.json')), id + ' is built');

  // the Offline tab lists every pack with its size and a Download button
  await page.click('#tab-off');
  const rows = await S(() => [...document.querySelectorAll('.arow[data-pack]')].map(r => r.dataset.pack));
  assert.deepStrictEqual(rows.slice().sort(), packs.slice().sort());
  assert.ok(await page.$('.arow[data-pack="toronto"] [data-packget="toronto"]'));

  // download Toronto and Montréal
  await page.click('[data-packget="toronto"]');
  await page.waitForFunction(() => (__datum.S.packs.toronto || {}).status === 'ready', null, { timeout: 60000 });
  await page.click('[data-packget="montreal"]');
  await page.waitForFunction(() => (__datum.S.packs.montreal || {}).status === 'ready', null, { timeout: 60000 });
  assert.strictEqual(await status('ottawa-gatineau'), 'none', 'only what was asked for');
  assert.ok(fetched.every(p => /^\/packs\/(toronto|montreal)\//.test(p)), 'fetched: ' + [...new Set(fetched)].join(', '));
  const pids = await S(() => [...new Set(__datum.LOCAL.map(it => it.pid))].sort());
  assert.deepStrictEqual(pids, ['montreal', 'toronto']);
  assert.ok(!(await S(() => document.getElementById('att-pack').hidden)), 'Overture credited');

  // routing on the device in each city
  let r = await route(...TOR); assert.strictEqual(r.area, 'toronto', JSON.stringify(r).slice(0, 200)); assert.ok(r.dist > 500, "a real route: " + r.dist);
  r = await route(...MTL); assert.strictEqual(r.area, 'montreal');

  // a Toronto place opens with Toronto coordinates (each pack decodes with its own origin)
  const card = await S(() => { const it = __datum.LOCAL.find(x => x.pid === 'toronto' && x.kind === 'place' && x.name); __datum.chooseHit(it); return [it.name, __datum.S.card.name, __datum.S.card.ll]; });
  assert.strictEqual(card[1], card[0]);
  assert.ok(card[2][0] > -79.43 && card[2][0] < -79.34 && card[2][1] > 43.63 && card[2][1] < 43.69, 'Toronto coordinates: ' + card[2]);
  const mtl = await S(() => { const it = __datum.LOCAL.find(x => x.pid === 'montreal' && x.kind === 'street'); return it.ll; });
  assert.ok(mtl[0] > -73.63 && mtl[0] < -73.54 && mtl[1] > 45.48 && mtl[1] < 45.54, 'Montréal street coordinates: ' + mtl);

  // remove Toronto: Montréal stays
  await S(() => __datum.removePack('toronto'));
  assert.strictEqual(await status('toronto'), 'none'); assert.strictEqual(await status('montreal'), 'ready');
  assert.deepStrictEqual(await S(() => [...new Set(__datum.LOCAL.map(it => it.pid))]), ['montreal']);
  r = await route(...TOR); assert.ok(r.none, 'no Toronto routing once removed');
  assert.strictEqual(await S(async () => { const c = await caches.open('datum-packs-v1'); return (await c.keys()).filter(k => k.url.includes('/toronto/')).length; }), 0, 'Toronto files deleted');

  // reload: Montréal comes back from the cache without asking
  fetched.length = 0;
  await page.reload(); await boot();
  await page.waitForFunction(() => (__datum.S.packs.montreal || {}).status === 'ready', null, { timeout: 60000 });
  assert.strictEqual(await status('toronto'), 'none');
  r = await route(...MTL); assert.strictEqual(r.area, 'montreal');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log(`ok · region packs: ${packs.length} listed, two downloaded, routing in each, place card, remove one, reload`);
})().catch((e) => { console.error(e); process.exit(1); });

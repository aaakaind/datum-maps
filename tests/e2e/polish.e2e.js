// Browser test of how DATUM behaves when things go wrong, and of its finish:
//   - the map library does not download: a clear card with Try again and Hide, and offline storage still starts
//   - the search service hangs: placeholder rows, then a time-out message with Try again that works
//   - the routing service cannot be reached: a message with Try again that works
//   - Settings › Your data › Diagnostics counts the problems and copies a report
//   - tabs ease in, and stop moving when the device asks for reduced motion
//   - no serious or critical accessibility problems (axe-core) on any tab, light and dark
//   node tests/e2e/polish.e2e.js            (needs Playwright with Chromium, and `npm ci` for axe-core)
//   SHOTS=dir node tests/e2e/polish.e2e.js  (also saves screenshots)
// The page is served from a fake origin, the services are mocked and the map library is blocked,
// so the test needs no network.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test', SHOTS = process.env.SHOTS;
const AXE = require.resolve('axe-core/axe.min.js');

const enc = (coords) => { // polyline6
  let out = '', pl = 0, pn = 0;
  const e = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lon, lat] of coords) { const a = Math.round(lat * 1e6), b = Math.round(lon * 1e6); out += e(a - pl) + e(b - pn); pl = a; pn = b; }
  return out;
};

async function serve(ctx, mock) {
  await ctx.route('**/*', async (rt) => {
    const u = new URL(rt.request().url());
    if (u.origin === ORIGIN) {
      const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' });
    }
    if (u.hostname === 'photon.komoot.io') {
      mock.photon++;
      if (mock.photonMode === 'hang') return; // never answers
      const features = [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-75.70, 45.42] }, properties: { name: 'Lighthouse Café', osm_key: 'amenity', osm_value: 'cafe', city: 'Ottawa', country: 'Canada' } }];
      return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ features }) });
    }
    if (u.hostname === 'valhalla1.openstreetmap.de' && u.pathname.endsWith('/route')) {
      mock.route++;
      if (mock.routeMode === 'fail') return rt.abort('connectionrefused');
      const q = JSON.parse(u.searchParams.get('json')), [a, z] = q.locations;
      const maneuvers = [{ type: 1, instruction: 'Head north.', street_names: ['Main Street'], length: 2, time: 180, begin_shape_index: 0 }, { type: 4, instruction: 'You have arrived.', length: 0, time: 0, begin_shape_index: 1 }];
      return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ trip: { summary: { length: 2, time: 180 }, legs: [{ shape: enc([[a.lon, a.lat], [z.lon, z.lat]]), maneuvers }] } }) });
    }
    return rt.abort(); // map library, tiles, fonts: no network
  });
}

async function axeScan(page, label) {
  await page.addScriptTag({ path: AXE });
  const bad = [];
  for (const v of ['search', 'dirs', 'off', 'sos', 'settings']) {
    await page.evaluate((v) => { const d = window.__datum; if (v === 'settings') d.openSettings(); else { document.querySelector('#settings').hidden = true; d.S.tab = v; d.render(); } }, v);
    const r = await page.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations
      .filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => `${x.id} (${x.nodes.length}): ${x.help}`));
    for (const x of r) bad.push(`${label} ${v}: ${x}`);
  }
  await page.evaluate(() => { document.querySelector('#settings').hidden = true; });
  return bad;
}

(async () => {
  const browser = await chromium.launch(), mock = { photon: 0, route: 0, photonMode: 'ok', routeMode: 'ok' };
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', timezoneId: 'America/Toronto' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await serve(ctx, mock);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-12-15T12:00:00-05:00') });
  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__datum && window.__datum.S);
  const shot = (name) => SHOTS ? page.screenshot({ path: path.join(SHOTS, name) }) : null;

  // 1. the map library did not download
  const card = await page.evaluate(() => ({ shown: !document.querySelector('#map-err').hidden, why: document.querySelector('#map-err-why').textContent,
    retry: !!document.querySelector('#map-retry'), offErr: window.__datum.S.off.err, offInit: !!window.__datum.OFF.O }));
  assert.ok(card.shown, 'the map card shows');
  assert.match(card.why, /map library did not download/);
  assert.ok(card.retry, 'with Try again');
  assert.strictEqual(card.offErr, null, 'offline storage is not blamed for the missing map library');
  await shot('map-card.png');
  await page.click('#map-err-hide');
  assert.ok(await page.evaluate(() => document.querySelector('#map-err').hidden), 'Hide puts it away');

  // 2. the search service hangs: placeholder rows, then a time-out with Try again
  mock.photonMode = 'hang';
  await page.evaluate(() => { const d = window.__datum; d.S.tab = 'search'; d.S.q = 'Lighthouse'; d.render(); d.doSearch('Lighthouse', 'q'); });
  await page.waitForSelector('.skel');
  await shot('searching.png');
  await page.clock.runFor(12500);
  await page.waitForFunction(() => window.__datum.S.searchErr);
  const s1 = await page.evaluate(() => ({ err: window.__datum.S.searchErr, retry: !!document.querySelector('#search-retry'), skel: !!document.querySelector('.skel') }));
  assert.match(s1.err, /did not answer within 12 s/);
  assert.ok(s1.retry && !s1.skel);
  await shot('search-timeout.png');
  mock.photonMode = 'ok';
  await page.click('#search-retry');
  await page.waitForFunction(() => window.__datum.S.hits.length > 0 && !window.__datum.S.searchErr);

  // 3. the routing service cannot be reached: Try again plans the trip once it answers
  mock.routeMode = 'fail';
  await page.evaluate(() => { const d = window.__datum, S = d.S; S.mode = 'car'; S.from = { lon: -75.70, lat: 45.42, label: 'Home' }; S.to = { lon: -75.68, lat: 45.43, label: 'Work' }; S.tab = 'dirs'; d.render(); d.planRoute(); });
  await page.waitForFunction(() => window.__datum.S.route && window.__datum.S.route.error);
  assert.match(await page.evaluate(() => window.__datum.S.route.error), /routing service could not be reached/);
  await shot('route-error.png');
  mock.routeMode = 'ok';
  await page.click('#route-retry');
  await page.waitForFunction(() => window.__datum.S.route && window.__datum.S.route.coords);

  // 4. diagnostics: counted in Settings, copied as a report
  await page.evaluate(() => window.__datum.openSettings());
  const row = await page.evaluate(() => [...document.querySelectorAll('#set-body .set-row')].find(r => /Diagnostics/.test(r.textContent)).textContent);
  assert.match(row, /[1-9]\d* problems? noted/, row);
  await page.click('#set-diag');
  await page.waitForFunction(() => /Diagnostics copied/.test(document.querySelector('#toast').textContent));
  const report = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(report, /^DATUM Maps/); assert.match(report, /Problems noted: [1-9]/); assert.match(report, /did not answer within 12 s/); assert.match(report, /maplibre-gl/);
  await page.evaluate(() => { document.querySelector('#settings').hidden = true; });

  // 5. motion: a new tab eases in; reduced motion stops it
  await page.click('#tab-search');
  assert.ok(await page.evaluate(() => document.querySelector('#body').classList.contains('enter')), 'the panel eases in on a tab change');
  const anim = () => page.evaluate(() => { const el = document.querySelector('#body > *'); return parseFloat(getComputedStyle(el).animationDuration); });
  assert.ok(await anim() > 0.1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('#tab-dirs');
  assert.ok(await anim() < 0.01, 'no movement with reduced motion');

  // 6. accessibility, light and dark
  const bad = await axeScan(page, 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  bad.push(...await axeScan(page, 'dark'));
  assert.deepStrictEqual(bad, [], 'no serious or critical accessibility problems');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log(`ok · map card, search time-out and retry, route retry, diagnostics, motion, accessibility · ${mock.photon} search and ${mock.route} route requests (mocked)`);
})().catch(e => { console.error(e); process.exit(1); });

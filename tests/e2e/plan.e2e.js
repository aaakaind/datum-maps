// Browser test: typical traffic on Valhalla routes, the best-time-to-leave chart,
// best stop order and trip history, on a phone-sized page.
//   node tests/e2e/plan.e2e.js            (needs Playwright with Chromium)
//   SHOTS=dir node tests/e2e/plan.e2e.js  (also saves screenshots)
// The page is served from a fake origin; Valhalla is mocked, and the map library is
// blocked so the test needs no network (the app keeps working without the map).
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test', SHOTS = process.env.SHOTS;

const enc = (coords) => { // polyline6
  let out = '', pl = 0, pn = 0;
  const e = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lon, lat] of coords) { const a = Math.round(lat * 1e6), b = Math.round(lon * 1e6); out += e(a - pl) + e(b - pn); pl = a; pn = b; }
  return out;
};
const km = (a, b) => { const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(h)); };

(async () => {
  const browser = await chromium.launch(), calls = { matrix: 0, route: 0 };
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', timezoneId: 'America/Toronto' });
  await ctx.route('**/*', async (rt) => {
    const u = new URL(rt.request().url());
    if (u.origin === ORIGIN) { const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); }
    if (u.hostname === 'valhalla1.openstreetmap.de') {
      const q = JSON.parse(u.searchParams.get('json'));
      if (u.pathname.endsWith('/sources_to_targets')) {
        calls.matrix++;
        const rows = q.sources.map((s, i) => q.targets.map((t, j) => ({ from_index: i, to_index: j, time: Math.round(km(s, t) * 60), distance: km(s, t) })));
        return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ sources_to_targets: rows }) });
      }
      if (u.pathname.endsWith('/route')) {
        calls.route++;
        const [a, z] = q.locations, d = km(a, z), mid = [(a.lon + z.lon) / 2, (a.lat + z.lat) / 2];
        const maneuvers = [
          { type: 1, instruction: 'Head north on Main Street.', street_names: ['Main Street'], length: d * 0.3, time: d * 0.3 * 90, begin_shape_index: 0 }, // 40 km/h
          { type: 9, instruction: 'Bear right onto Highway 5.', street_names: ['Highway 5'], length: d * 0.7, time: d * 0.7 * 40, begin_shape_index: 1 },   // 90 km/h
          { type: 4, instruction: 'You have arrived.', length: 0, time: 0, begin_shape_index: 2 }];
        const trip = { summary: { length: d, time: d * 60 }, legs: [{ shape: enc([[a.lon, a.lat], mid, [z.lon, z.lat]]), maneuvers }] };
        return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ trip }) });
      }
    }
    return rt.abort();
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-12-01T07:40:00-05:00') }); // Tuesday morning peak
  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__datum && window.__datum.S);
  await page.evaluate(() => { const d = window.__datum; window.S = d.S; window.render = d.render; window.planRoute = d.planRoute; });
  const shot = (name, loc) => SHOTS ? (loc ? page.locator(loc).screenshot({ path: path.join(SHOTS, name) }) : page.screenshot({ path: path.join(SHOTS, name) })) : null;

  // 1. Valhalla driving route gets typical traffic and a departure chart
  await page.evaluate(() => { S.mode = 'car'; S.from = { lon: -75.70, lat: 45.42, label: 'Home' }; S.to = { lon: -75.60, lat: 45.48, label: 'Work' }; S.tab = 'dirs'; render(); planRoute(); });
  await page.waitForFunction(() => S.route && S.route.coords);
  const r1 = await page.evaluate(() => ({ est: S.route.est, sec: S.route.seconds, free: S.route.free, bars: document.querySelectorAll('.depchart .bar').length,
    pressed: document.querySelectorAll('.depchart .bar[aria-pressed="true"]').length, best: !!document.querySelector('.depchart .bar.best'), text: document.querySelector('.traf').textContent }));
  assert.strictEqual(r1.est, true, 'Valhalla route is marked as estimated');
  assert.ok(r1.sec > r1.free, 'rush hour adds time');
  assert.strictEqual(r1.bars, 13); assert.strictEqual(r1.pressed, 1); assert.ok(r1.best);
  assert.match(r1.text, /Typical traffic/); assert.match(r1.text, /guessed from its speeds/);
  await page.locator('.traf').scrollIntoViewIfNeeded(); await shot('chart.png', '.traf');

  // 2. tapping the quickest bar plans for that time
  await page.click('.depchart .bar.best');
  await page.waitForFunction(() => S.opts.depart != null && S.route && S.route.coords);
  const r2 = await page.evaluate(() => ({ sec: S.route.seconds, onBest: document.querySelector('.depchart .bar[aria-pressed="true"]').classList.contains('best') }));
  assert.ok(r2.sec < r1.sec, 'the quickest departure is quicker'); assert.ok(r2.onBest);
  await page.evaluate(() => { S.opts.depart = null; });

  // 3. best stop order
  await page.evaluate(() => { S.stops = [{ lon: -75.61, lat: 45.47, label: 'Stop East' }, { lon: -75.69, lat: 45.425, label: 'Stop West' }, { lon: -75.65, lat: 45.45, label: 'Stop Mid' }]; render(); planRoute(); });
  await page.waitForFunction(() => S.route && S.route.coords && S.route.legs === 4);
  const before = await page.evaluate(() => S.route.seconds);
  await page.click('#stop-order');
  await page.waitForFunction(() => !S.ordering && S.stops[0].label === 'Stop West' && S.route && S.route.coords);
  const r3 = await page.evaluate(() => ({ order: S.stops.map(s => s.label), sec: S.route.seconds, toast: document.querySelector('#toast').textContent }));
  assert.deepStrictEqual(r3.order, ['Stop West', 'Stop Mid', 'Stop East']);
  assert.ok(r3.sec < before / 2, `reordered ${Math.round(r3.sec)} s vs ${Math.round(before)} s`);
  assert.match(r3.toast, /quicker \(compared by Valhalla\)/); assert.strictEqual(calls.matrix, 1);
  await shot('order.png');
  await page.click('#stop-order'); await page.waitForFunction(() => /already in the quickest order/.test(document.querySelector('#toast').textContent));

  // 4. trip history: listed on the empty Directions tab, reopens, survives a reload
  await page.evaluate(() => { S.from = null; S.to = null; S.stops = []; S.route = null; render(); });
  const h = await page.evaluate(() => ({ rows: [...document.querySelectorAll('[data-trip]')].map(x => x.textContent), stored: JSON.parse(localStorage.getItem('datum.trips')) }));
  assert.strictEqual(h.rows.length, 2, 'one direct trip, one with stops (the reordered trip replaced the slower order)');
  assert.match(h.rows[0], /Home → Work/); assert.match(h.rows[0], /3 stops/);
  assert.deepStrictEqual(h.stored[0].stops.map(s => s.label), ['Stop West', 'Stop Mid', 'Stop East']);
  await shot('history.png');
  await page.click('[data-trip="0"]');
  await page.waitForFunction(() => S.route && S.route.coords && S.route.legs === 4);
  await page.reload(); await page.waitForFunction(() => window.__datum && window.__datum.S);
  assert.strictEqual(await page.evaluate(() => window.__datum.S.trips.length), 2);
  page.once('dialog', d => d.accept());
  await page.evaluate(() => { const S = window.__datum.S; S.tab = 'dirs'; window.__datum.render(); });
  await page.click('#trips-clear');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('datum.trips')).length), 0);

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log(`ok · traffic, best time to leave, stop order, history · ${calls.route} route and ${calls.matrix} matrix requests (mocked)`);
})().catch(e => { console.error(e); process.exit(1); });

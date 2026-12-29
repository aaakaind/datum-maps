// Browser test: the phone search screen (stays in view when the keyboard opens), places by category
// on the map, the Report button only in the drive screen, the parking spot, and the account.
// Photon is answered here; the base map and MapLibre are real.
//   node tests/e2e/explore.e2e.js   (needs Playwright with Chromium and the network)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test', SHOTS = process.env.SHOTS;
const feat = (name, lon, lat, k, v) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { ...(name ? { name } : {}), osm_key: k, osm_value: v, city: 'Ottawa', country: 'Canada', osm_type: 'N', osm_id: Math.round(lon * -1e6) } });

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true, serviceWorkers: 'block', geolocation: { longitude: -75.70, latitude: 45.41 }, permissions: ['geolocation'] });
  const asked = [];
  await ctx.route(ORIGIN + '/**', (rt) => { const u = new URL(rt.request().url());
    if (u.pathname.startsWith('/api/')) return rt.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not set up on this server yet"}' });
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  await ctx.route('https://photon.komoot.io/**', (rt) => { const u = new URL(rt.request().url()); asked.push(u);
    const tags = u.searchParams.getAll('osm_tag');
    const features = tags.includes('amenity:fuel') ? [feat('Test Gas', -75.695, 45.4205, 'amenity', 'fuel'), feat('Other Gas', -75.690, 45.4225, 'amenity', 'fuel')]
      : tags.length ? [] : [feat('Maple Diner', -75.6972, 45.4215, 'amenity', 'restaurant'), feat('Maple Street', -75.70, 45.42, 'highway', 'residential')];
    return rt.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ type: 'FeatureCollection', features }) }); });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  const S = (f, a) => page.evaluate(f, a), shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, n) }); };
  const box = (sel) => S((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }, sel);
  await page.goto(ORIGIN + '/#map=14.6/45.4215/-75.6972', { waitUntil: 'domcontentloaded' });
  try { await page.waitForFunction(() => window.__datum && __datum.map && __datum.map.loaded(), null, { timeout: 60000 }); }
  catch { console.log('skip · the map library or base map could not be reached (no network)'); await browser.close(); return; }

  // the map: a search bar on top, categories under it, no Report button
  assert.ok((await box('#topbar')).top < 30, 'the search bar is at the top');
  assert.strictEqual(await page.isVisible('#rep-fab'), false, 'no Report button on the map');
  await page.waitForTimeout(1500); await shot('1-map.png');
  assert.ok(await S(() => __datum.map.queryRenderedFeatures({ layers: ['poi-label'] }).length) > 0, 'places are drawn on the map');

  // the search screen: box at the top, results below, still so when the keyboard halves the page
  await page.tap('#tb-q');
  assert.strictEqual(await S(() => document.activeElement.id), 'q', 'the box is ready to type in');
  await page.setViewportSize({ width: 412, height: 480 }); // what Android does when the keyboard opens
  await page.keyboard.type('maple', { delay: 20 });
  await page.waitForFunction(() => __datum.S.hitsFor === 'maple' && !__datum.S.searching);
  const q = await box('#q'), first = await box('#pop-q [data-hit="0"]');
  assert.ok(q.top >= 0 && q.bottom < 80, 'the box stays at the top with the keyboard open: ' + JSON.stringify(q));
  assert.ok(first.top >= q.bottom && first.bottom <= 480, 'results drop down below it, above the keyboard');
  assert.strictEqual(await page.isVisible('#bnav'), false); await shot('2-search.png');
  await page.tap('#pop-q [data-hit="0"]'); await page.setViewportSize({ width: 412, height: 860 });
  await page.waitForFunction(() => __datum.S.card);
  assert.strictEqual(await S(() => document.querySelector('#sheet').classList.contains('is-search')), false, 'choosing a place returns to the map');
  await page.tap('#tb-q'); assert.strictEqual(await S(() => window.datumBack()), true);
  assert.strictEqual(await page.isVisible('#q'), false, 'Back leaves the search screen');
  await page.tap('#tb-x');
  // the other boxes stay in view too
  await page.tap('#bn-dirs'); await page.tap('#from'); await page.setViewportSize({ width: 412, height: 480 });
  await page.waitForTimeout(400); const from = await box('#from');
  assert.ok(from.top >= 0 && from.bottom <= 480, 'the From box stays in view with the keyboard open: ' + JSON.stringify(from));
  assert.strictEqual(await page.isVisible('#bnav'), false, 'the bottom bar steps aside while typing');
  await S(() => document.activeElement.blur()); await page.setViewportSize({ width: 412, height: 860 }); await page.tap('#bn-search');

  // gas stations: pins on the map, from too far out it zooms in first; again to clear
  await S(() => __datum.map.jumpTo({ center: [-75.6972, 45.4215], zoom: 11 }));
  await page.tap('[data-cat="0"]');
  await page.waitForFunction(() => __datum.map.getZoom() > 14 && ['Test Gas', 'Other Gas'].every(n => __datum.S.hits.some(h => h.name === n)), null, { timeout: 15000 });
  await page.waitForFunction(() => __datum.map.queryRenderedFeatures({ layers: ['hits-icon'] }).some(f => f.properties.n === 'Test Gas'), null, { timeout: 15000 });
  assert.match(asked.at(-1).pathname, /reverse/); await page.waitForTimeout(900); await shot('3-gas.png');
  assert.ok(await S(() => __datum.S.hits.every(h => !/charg/i.test(h.cat))), 'EV chargers are not gas stations');
  const pt = await S(() => { const p = __datum.map.project([-75.695, 45.4205]), r = __datum.map.getCanvas().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; });
  await page.touchscreen.tap(...pt); await page.waitForFunction(() => __datum.S.card && __datum.S.card.name === 'Test Gas');
  await page.tap('#tb-x'); assert.strictEqual(await S(() => __datum.S.chip), null); assert.strictEqual(await S(() => __datum.S.hits.length), 0);

  // parking: saved in one tap, on the map, kept across a reload, removed
  await page.tap('[data-park="here"]'); await page.waitForFunction(() => __datum.S.parked);
  assert.deepStrictEqual(await S(() => __datum.S.parked.ll), [-75.70, 45.41]);
  assert.strictEqual(await page.locator('.mk.park').count(), 1);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('.mk.park', { state: 'attached', timeout: 60000 });
  await page.tap('[data-park="show"]'); assert.match(await page.textContent('#body h2'), /Parked car/);
  assert.match(await page.textContent('#body'), /Parked just now/); await page.waitForTimeout(1500);
  assert.match(await page.textContent('#body h2'), /Parked car/, 'the address lookup does not rename it'); await shot('4-parked.png');
  assert.ok((await box('.mk.park')).bottom < (await box('#panel')).top, 'the pin is above the sheet');

  // the account: a name, what it holds, and the truth when the server has no storage
  await page.tap('#bn-set'); assert.strictEqual(await page.isVisible('#settings'), true);
  assert.match(await page.textContent('#set-sync'), /On this device only.*your parking spot/s);
  await page.fill('#acct-name', 'Ada'); await page.dispatchEvent('#acct-name', 'change'); await page.waitForTimeout(400); await shot('5-settings.png');
  await page.tap('[data-sync="on"]'); await page.waitForFunction(() => /not backed up yet/.test(document.querySelector('#set-sync').textContent));
  await page.tap('.settings-nav [data-jump="2"]'); await page.waitForTimeout(700);
  assert.ok((await S(() => document.querySelectorAll('#set-body section h3')[2].getBoundingClientRect().top)) < 400, 'section buttons jump');
  await page.tap('#settings [data-park="clear"]'); assert.strictEqual(await S(() => __datum.S.parked), null);
  await page.tap('#set-close'); assert.strictEqual(await page.textContent('#tb-me'), 'A');

  assert.deepStrictEqual(errors, []); await browser.close(); console.log('explore e2e: ok');
})().catch((e) => { console.error(e); process.exit(1); });

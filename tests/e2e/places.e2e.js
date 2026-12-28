// Browser test: Home and Work — set from a place card, one-tap directions, suggestions,
// Settings, kept across reloads, and the copy sent to the Android app for Android Auto.
//   node tests/e2e/places.e2e.js   (needs Playwright with Chromium)
// Served from a fake origin; Photon is mocked; routing and the map library are blocked.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';
const PLACE = (name, lon, lat) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { name, street: 'Bank Street', city: 'Ottawa', country: 'Canada', osm_key: 'building', osm_value: 'house', type: 'house' } });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
    permissions: ['geolocation'], geolocation: { latitude: 45.40, longitude: -75.70 } });
  await ctx.addInitScript(() => { window.sent = []; window.DatumApp = { postMessage: (m) => window.sent.push(JSON.parse(m)) }; });
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.hostname === 'photon.komoot.io') return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [PLACE('12 Maple Lane', -75.69, 45.42), PLACE('AKA IND Studio', -75.70, 45.41)] }) });
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const boot = () => page.waitForFunction(() => window.__datum && window.__datum.S);
  const S = (f, a) => page.evaluate(f, a);
  const lastPlaces = () => S(() => [...window.sent].reverse().find(m => m.places));
  const search = async (text) => { if (!await page.isVisible('#q')) await page.tap('#tb-q'); await page.fill('#q', ''); await page.tap('#q'); await page.keyboard.type(text, { delay: 20 });
    await page.waitForFunction((t) => __datum.S.hitsFor === t && !__datum.S.searching, text); await page.evaluate(() => document.activeElement.blur()); };
  // results are sorted nearest first, so pick by name
  const openHit = async (name) => { const k = await S((n) => __datum.S.hits.findIndex(h => h.name === n), name); assert.ok(k >= 0, name + ' in the results');
    await page.tap(`[data-hit="${k}"]`); await page.waitForFunction((n) => __datum.S.card && __datum.S.card.name === n, name); };

  await page.goto(ORIGIN + '/'); await boot();
  assert.strictEqual(await lastPlaces(), undefined, 'nothing sent while nothing is set');

  // nothing set yet: the chips ask you to set them
  assert.deepStrictEqual(await S(() => [...document.querySelectorAll('[data-golabel]')].map(b => b.textContent.trim())), ['⌂ Set Home', '▣ Set Work']);
  await page.tap('[data-golabel="home"]');
  assert.strictEqual(await S(() => __datum.S.labelFor), 'home');
  assert.match(await page.textContent('#qbelow'), /Search for your home address/);

  // search, open the place, Set as Home (highlighted because we came from the Home chip)
  await search('maple');
  await openHit('12 Maple Lane');
  assert.ok(await S(() => document.querySelector('[data-setlabel="home"]').classList.contains('primary')), 'Set as Home stands out');
  await page.tap('[data-setlabel="home"]');
  assert.strictEqual(await S(() => __datum.S.home.name), '12 Maple Lane');
  assert.strictEqual(await S(() => __datum.S.labelFor), null);
  assert.match(await page.textContent('[data-setlabel="home"]'), /✓ Home/);
  let sent = await lastPlaces();
  assert.strictEqual(sent.places.home.name, '12 Maple Lane'); assert.deepStrictEqual(sent.places.home.ll, [-75.69, 45.42]); assert.strictEqual(sent.places.work, null);

  // another place as Work, and saved
  await page.tap('#back'); await search('aka');
  await openHit('AKA IND Studio');
  await page.tap('[data-setlabel="work"]'); await page.tap('#save');
  sent = await lastPlaces();
  assert.strictEqual(sent.places.work.name, 'AKA IND Studio'); assert.strictEqual(sent.places.saved[0].name, 'AKA IND Studio'); assert.strictEqual(sent.places.home.name, '12 Maple Lane');

  // kept after a reload, and sent to the app at start
  await page.reload(); await boot();
  assert.deepStrictEqual(await S(() => [__datum.S.home.name, __datum.S.work.name]), ['12 Maple Lane', 'AKA IND Studio']);
  sent = await lastPlaces();
  assert.ok(sent && sent.places.home && sent.places.work && sent.places.saved.length === 1, 'the app gets Home, Work and saved places at start');
  assert.deepStrictEqual(await S(() => [...document.querySelectorAll('[data-golabel]')].map(b => b.textContent.trim())), ['⌂ Home', '▣ Work']);

  // one tap: directions home from my location
  await page.tap('[data-golabel="home"]');
  await page.waitForFunction(() => __datum.S.from && __datum.S.from.label === 'My location');
  assert.deepStrictEqual(await S(() => [__datum.S.tab, __datum.S.to.label, __datum.S.to.lon, __datum.S.to.lat]), ['dirs', 'Home', -75.69, 45.42]);

  // Home and Work come first in the destination suggestions
  await page.tap('[data-clear="to"]');
  const sug = await S(() => __datum.S.suggest.map(x => x.name));
  assert.deepStrictEqual(sug.slice(0, 2), ['Home', 'Work'], 'Home and Work first: ' + sug.join(', '));
  await page.tap('[data-sug="1"]');
  assert.strictEqual(await S(() => __datum.S.to.label), 'Work');

  // Settings: names shown; Remove clears Home and tells the app
  await S(() => __datum.openSettings());
  assert.match(await page.textContent('#settings'), /Home 12 Maple Lane/); assert.match(await page.textContent('#settings'), /Work AKA IND Studio/);
  await page.tap('#settings [data-unlabel="home"]');
  assert.strictEqual(await S(() => __datum.S.home), null);
  assert.strictEqual(await S(() => localStorage.getItem('datum.home')), 'null');
  assert.strictEqual((await lastPlaces()).places.home, null);
  assert.ok(await page.$('#settings [data-golabel="home"]'), 'Set button once removed');

  // tapping ✓ Work on its card turns it off again
  await page.keyboard.press('Escape');
  await S(() => { __datum.S.tab = 'search'; __datum.render(); });
  await search('aka'); await openHit('AKA IND Studio');
  assert.match(await page.textContent('[data-setlabel="work"]'), /✓ Work/);
  await page.tap('[data-setlabel="work"]');
  assert.strictEqual(await S(() => __datum.S.work), null);

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('ok · Home and Work: set from a card, one-tap directions, suggestions, settings, reload, sent to the Android app');
})().catch((e) => { console.error(e); process.exit(1); });

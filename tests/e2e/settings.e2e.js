// Browser test: the Settings screen — theme, units, search switches, defaults, data, app bridge.
//   node tests/e2e/settings.e2e.js   (needs Playwright with Chromium)
// Served from a fake origin; Photon is mocked; the map library is blocked. A fake DatumApp
// object stands in for the Android app so its messages can be checked.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';
const PLACE = (name, lon, lat) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { name, city: 'Ottawa', country: 'Canada', osm_key: 'amenity', osm_value: 'cafe', type: 'house' } });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', colorScheme: 'light' });
  await ctx.addInitScript(() => { window.sent = []; window.DatumApp = { postMessage: (m) => window.sent.push(JSON.parse(m)) }; });
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.hostname === 'photon.komoot.io') return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [PLACE('Bridgehead Coffee', -75.69, 45.42), PLACE('Bridge Street Bakery', -75.70, 45.41)] }) });
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const boot = async () => { await page.waitForFunction(() => window.__datum && window.__datum.S); };
  await page.goto(ORIGIN + '/'); await boot();
  const theme = () => page.evaluate(() => ({ t: document.documentElement.dataset.theme || '', meta: document.querySelector('meta[name="theme-color"]').content }));
  const pick = (key, val) => page.tap(`#settings [data-set="${key}"][data-val="${val}"]`);
  const tog = (key) => page.tap(`#settings [data-tog="${key}"]`);

  // open from the gear
  await page.tap('#tlayers'); await page.tap('#tset'); assert.ok(await page.isVisible('#settings'));
  for (const h of ['Appearance', 'Map', 'Search', 'Directions and navigation', 'Android Auto', 'Your data']) assert.match(await page.textContent('#settings'), new RegExp(h));

  // theme: Dark, Light, then Device follows the phone (the app reports it)
  await pick('theme', 'dark'); assert.deepStrictEqual(await theme(), { t: 'dark', meta: '#15130F' });
  await pick('theme', 'light'); assert.deepStrictEqual(await theme(), { t: 'light', meta: '#F3EEE4' });
  await pick('theme', 'auto'); assert.strictEqual((await theme()).t, '', 'Device: the browser decides');
  await page.evaluate(() => datumSystemDark(true)); assert.strictEqual((await theme()).t, 'dark', 'Device: the phone is in dark mode');
  await page.evaluate(() => datumSystemDark(false)); assert.strictEqual((await theme()).t, 'light');

  // defaults that stick: travel mode, avoid, units, voice
  await pick('mode', 'car'); await page.tap('#settings [data-savoid="tolls"]'); await pick('units', 'imperial'); await tog('voice');
  await page.reload(); await boot();
  assert.deepStrictEqual(await page.evaluate(() => [__datum.S.mode, __datum.S.opts.avoid.tolls, __datum.SET.units, __datum.NAV.mute]), ['car', true, 'imperial', true]);

  // miles in the results; word finish and pop-up switches
  await page.tap('#tb-q'); await page.keyboard.type('bridg', { delay: 30 });
  await page.waitForFunction(() => __datum.S.hitsFor === 'bridg' && !__datum.S.searching);
  assert.match(await page.textContent('#pop-q'), /\d mi/, 'distances in miles');
  assert.match(await page.evaluate(() => document.querySelector('#q').closest('.ta').querySelector('.gw').textContent), /^e/, 'grey word on by default');
  await page.evaluate(() => { document.activeElement.blur(); __datum.openSettings(); });
  await tog('wordFinish'); await tog('popup'); await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#settings'), 'Escape closes settings');
  await page.fill('#q', ''); await page.tap('#q'); await page.keyboard.type('bridg', { delay: 30 });
  await page.waitForFunction(() => __datum.S.hitsFor === 'bridg' && !__datum.S.searching);
  assert.strictEqual(await page.evaluate(() => document.querySelector('#q').closest('.ta').querySelector('.gw').textContent), '', 'no grey word when off');
  assert.ok(!(await page.$('#pop-q')) && await page.isVisible('#qbelow .results'), 'no pop-up when off: the full list instead');

  // data: recent searches only kept when allowed; clearing takes two taps
  await page.tap('[data-hit="0"]'); await page.waitForFunction(() => __datum.S.card);
  assert.strictEqual(await page.evaluate(() => __datum.S.recent.length), 1);
  await page.evaluate(() => __datum.openSettings());
  await page.tap('#settings [data-clr="recent"]');
  assert.match(await page.textContent('#settings [data-clr="recent"]'), /Tap again to clear 1/);
  assert.strictEqual(await page.evaluate(() => __datum.S.recent.length), 1, 'first tap only arms it');
  await page.tap('#settings [data-clr="recent"]');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('datum.recent')).length), 0);
  await tog('keepRecent'); await page.keyboard.press('Escape');
  await page.evaluate(() => { __datum.S.card = null; __datum.render(); });
  await page.tap('[data-hit="1"]'); await page.waitForFunction(() => __datum.S.card);
  assert.strictEqual(await page.evaluate(() => __datum.S.recent.length), 0, 'not remembered when off');

  // the Android app: Open Android Auto, pop-out window
  await page.evaluate(() => __datum.openSettings());
  await page.tap('#set-auto');
  assert.deepStrictEqual(await page.evaluate(() => window.sent.pop()), { openAuto: true });
  await page.keyboard.press('Escape');
  await page.evaluate(() => datumPip(true));
  assert.ok(await page.isHidden('#panel') && await page.isHidden('.tools'), 'pop-out window shows only the map and next turn');
  await page.evaluate(() => datumPip(false));
  assert.ok(await page.isVisible('#panel'));

  // reset
  await page.evaluate(() => __datum.openSettings()); await page.tap('#set-reset');
  assert.deepStrictEqual(await page.evaluate(() => [__datum.SET.units, __datum.SET.wordFinish, __datum.SET.mode, __datum.SET.keepRecent]), ['metric', true, 'walk', false], 'reset keeps the data choices');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('ok · settings: theme, units, defaults, search switches, data, Android app bridge, reset');
})().catch(e => { console.error(e); process.exit(1); });

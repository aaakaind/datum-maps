// Browser test: "Phones near me" on the SOS tab — what the page asks the Android app to broadcast,
// and how it shows the phones the app hears. The app is faked through window.DatumApp.
//   node tests/e2e/nearby.e2e.js   (needs Playwright with Chromium)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

(async () => {
  const browser = await chromium.launch();
  const open = async (app) => {
    const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
      permissions: ['geolocation'], geolocation: { latitude: 45.4215, longitude: -75.6972, accuracy: 12 } });
    if (app) await ctx.addInitScript(() => { window.sent = []; window.DatumApp = { postMessage: (m) => window.sent.push(JSON.parse(m)) }; });
    await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
      if (u.origin !== ORIGIN) return rt.abort();
      const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
    const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(ORIGIN + '/'); await page.waitForFunction(() => window.__datum && __datum.S);
    await page.evaluate(() => __datum.openSettings()); await page.tap('#set-sos'); await page.waitForSelector('.near');
    return page;
  };
  const near = (p) => p.evaluate(() => window.sent.filter(m => m.nearby).map(m => m.nearby));

  // ---- on the web: explains it needs the app, and offers no switch
  const web = await open(false);
  assert.match(await web.textContent('.near'), /Android app/);
  assert.strictEqual(await web.$('#near-tog'), null);

  // ---- in the app
  const p = await open(true);
  assert.match(await p.textContent('.near'), /turns itself off after an hour/);
  assert.deepStrictEqual(await near(p), [], 'nothing broadcast until asked');
  await p.tap('#near-tog');
  await p.waitForFunction(() => window.sent.some(m => m.nearby && m.nearby.on && m.nearby.lat));
  let last = (await near(p)).pop();
  assert.deepStrictEqual([last.on, last.lat, last.lon, last.acc, last.status], [true, 45.4215, -75.6972, 12, 'ok']);

  // name and status go out at once
  await p.fill('#near-name', 'Ajani'); await p.press('#near-name', 'Tab');
  assert.strictEqual((await near(p)).pop().name, 'Ajani');
  assert.strictEqual(await p.evaluate(() => localStorage.getItem('datum.nearName')), '"Ajani"', 'name remembered');
  await p.tap('[data-nearst="sos"]');
  assert.strictEqual((await near(p)).pop().status, 'sos');

  // the app reports what it hears
  await p.evaluate(() => datumNearby({ on: true, peers: [
    { id: '2a', name: 'Sam', lat: 45.4220, lon: -75.6972, acc: 10, status: 'sos', ago: 3, rssi: -60 },
    { id: '2b', name: '', lat: 45.4215, lon: -75.6960, acc: 20, status: 'ok', ago: 40, rssi: -80 },
    { id: 'bad', name: 'x', lat: 'NaN', lon: null, status: 'ok' }] }));
  const rows = await p.$$eval('[data-nearpeer]', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.strictEqual(rows.length, 2, 'junk ignored');
  assert.match(rows[0], /Sam.*SOS.*just now.*±10 m.*60 m/);
  assert.match(rows[1], /A Hachure phone.*OK.*40 s ago.*90 m/);
  assert.match(await p.textContent('.near'), /Broadcasting over Bluetooth/);

  // tap a phone: directions to it
  await p.tap('[data-nearpeer="2a"]');
  assert.deepStrictEqual(await p.evaluate(() => [__datum.S.tab, __datum.S.to.label, __datum.S.to.lat]), ['dirs', 'Sam', 45.4220]);

  // the app's errors are shown; "after an hour" switches it off on the page too
  await p.evaluate(() => __datum.openSettings()); await p.tap('#set-sos');
  await p.evaluate(() => datumNearby({ on: false, error: 'Turn on Bluetooth first', peers: [] }));
  assert.match(await p.textContent('.near'), /Turn on Bluetooth first/);
  assert.strictEqual(await p.evaluate(() => __datum.S.near.want), true, 'still wanted: turning Bluetooth on and trying again works');
  await p.evaluate(() => datumNearby({ on: false, error: 'Turned off after an hour', peers: [] }));
  assert.strictEqual(await p.evaluate(() => __datum.S.near.want), false);
  assert.ok(await p.$('#near-tog:not(.primary)'));

  // turning it off tells the app
  await p.tap('#near-tog'); await p.tap('#near-tog');
  assert.deepStrictEqual((await near(p)).pop(), { on: false });

  for (const x of [web, p]) assert.deepStrictEqual(x.errors, [], 'no page errors');
  await browser.close();
  console.log('ok · phones near me: web note, broadcast on/off, name, status, peers list, directions, app errors, hour limit');
})().catch((e) => { console.error(e); process.exit(1); });

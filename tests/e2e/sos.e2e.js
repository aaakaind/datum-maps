// Browser test: the SOS call button is locked until the phone is shaken or the button is held.
//   node tests/e2e/sos.e2e.js   (needs Playwright with Chromium)
// The page is served from a fake origin with every outside request blocked; shakes are
// synthetic devicemotion events.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__datum && window.__datum.S);
  const tel = () => page.$('#sos-tel');
  // jolts: [m/s², ms to wait after]
  const shake = (jolts) => page.evaluate(async (jolts) => {
    for (const [g, wait] of jolts) { dispatchEvent(new DeviceMotionEvent('devicemotion', { acceleration: { x: g, y: 0, z: 0 }, accelerationIncludingGravity: { x: g, y: 9.81, z: 0 }, interval: 16 })); await new Promise(r => setTimeout(r, wait)); }
  }, jolts);
  // Opening SOS starts a nearby search that redraws the panel when it lands; wait for it, so a
  // press is not measured on a button that is about to be replaced.
  const toSOS = async () => { await page.evaluate(() => __datum.openSettings()); await page.tap('#set-sos'); await page.waitForSelector('#sos-hold');
    await page.waitForFunction(() => !__datum.S.sos.loading); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); };

  await toSOS();
  assert.strictEqual(await tel(), null, 'no call link until unlocked');
  assert.match(await page.textContent('#sos-hold'), /Shake to unlock/);

  await shake([[6, 150], [7, 150], [5, 150], [8, 150], [6, 150]]);
  assert.strictEqual(await tel(), null, 'walking-sized movement does not unlock');
  await shake([[25, 400], [25, 1700], [25, 150]]);
  assert.strictEqual(await tel(), null, 'jolts spread over more than 1.5 s do not unlock');
  await shake([[22, 200], [26, 200], [24, 50]]);
  await page.waitForSelector('#sos-tel');
  assert.match(await page.getAttribute('#sos-tel', 'href'), /^tel:\d+$/);
  assert.match(await page.textContent('#body'), /Call button unlocked \(shaken\)/);

  await page.tap('#bn-search'); await toSOS();
  assert.strictEqual(await tel(), null, 'leaving SOS locks it again');

  const box = await page.locator('#sos-hold').boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(500); await page.mouse.up();
  await page.waitForTimeout(1300);
  assert.strictEqual(await tel(), null, 'a short press does not unlock');
  await page.mouse.down(); await page.waitForTimeout(1700); await page.mouse.up();
  await page.waitForSelector('#sos-tel');
  assert.match(await page.textContent('#body'), /\(held\)/);

  await page.tap('#bn-search'); await toSOS();
  await page.focus('#sos-hold'); await page.keyboard.down('Space'); await page.waitForTimeout(1700); await page.keyboard.up('Space');
  await page.waitForSelector('#sos-tel');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('ok · SOS call lock: shake, hold, key hold, relock, no false unlocks');
})().catch(e => { console.error(e); process.exit(1); });

// Browser test: satellite photos — the map button, the Settings switch, layer order (under roads and
// names), credits, the link and a reload. Needs the real map library, so it loads MapLibre from cdnjs
// and the base map from OpenFreeMap; satellite tiles are answered locally with one small JPEG.
//   node tests/e2e/satellite.e2e.js   (needs Playwright with Chromium and the network)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';
// 1×1 grey JPEG
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const tiles = [];
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.hostname === 'tiles.maps.eox.at') { tiles.push(u.pathname); return rt.fulfill({ contentType: 'image/jpeg', body: JPG }); }
    if (u.hostname === 'cdnjs.cloudflare.com' || u.hostname === 'tiles.openfreemap.org') return rt.continue();
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = (f) => page.evaluate(f);
  const ready = () => page.waitForFunction(() => window.__datum && __datum.map && __datum.map.loaded(), null, { timeout: 60000 });
  const layerOrder = () => S(() => { const L = __datum.map.getStyle().layers; const i = L.findIndex(l => l.id === 'satellite');
    return i < 0 ? null : { below: L.slice(0, i).map(l => l.type), above: L.slice(i + 1).map(l => l.type) }; });

  await page.goto(ORIGIN + '/#map=13/45.42/-75.70', { waitUntil: 'domcontentloaded' });
  try { await ready(); } catch { console.log('skip · the map library or base map could not be reached (no network)'); await browser.close(); return; }
  assert.strictEqual(await layerOrder(), null, 'off by default');
  assert.ok(await S(() => document.getElementById('att-sat').hidden), 'no imagery credit while off');

  // the map button
  await page.click('#tsat');
  await page.waitForFunction(() => __datum.map.getLayer('satellite'));
  assert.strictEqual(await page.getAttribute('#tsat', 'aria-pressed'), 'true');
  const o = await layerOrder();
  assert.ok(o.below.every(t => t === 'background' || t === 'fill'), 'only land and water under the photos: ' + o.below.join(','));
  assert.ok(o.above.includes('line') && o.above.includes('symbol'), 'roads and names stay on top');
  assert.match(await page.textContent('#att-sat'), /Sentinel-2 cloudless.*EOX IT Services GmbH.*Copernicus Sentinel data 2016/);
  assert.ok(!(await S(() => document.getElementById('att-sat').hidden)));
  assert.ok(!(await S(() => document.getElementById('att-sat-m').hidden)), 'credited on phones too');
  await page.waitForFunction(() => location.hash.includes('layers=satellite'));
  await page.waitForTimeout(1500);
  assert.ok(tiles.length > 0, 'satellite tiles requested');
  assert.ok(tiles.every(t => t.startsWith('/wmts/1.0.0/s2cloudless_3857/default/g/')), 'the 2016 CC BY layer: ' + tiles[0]);

  // kept after a reload, from the setting
  await page.goto(ORIGIN + '/?again#map=13/45.42/-75.70', { waitUntil: 'domcontentloaded' }); await ready();
  await page.waitForFunction(() => __datum.map.getLayer('satellite'));
  assert.strictEqual(await S(() => __datum.SET.sat), true);

  // a shared link turns it on for someone who never did
  await S(() => localStorage.clear());
  await page.goto(ORIGIN + '/?x#map=12/45.42/-75.70&layers=satellite', { waitUntil: 'domcontentloaded' }); await ready();
  await page.waitForFunction(() => __datum.map.getLayer('satellite'));

  // the Settings switch turns it off; terrain and satellite share the link
  await S(() => __datum.openSettings());
  await page.click('#settings [data-tog="sat"]');
  assert.strictEqual(await layerOrder(), null);
  assert.strictEqual(await page.getAttribute('#tsat', 'aria-pressed'), 'false');
  assert.ok(await S(() => document.getElementById('att-sat').hidden));
  await page.click('#settings [data-tog="sat"]'); await page.click('#settings [data-tog="terrain"]');
  await page.waitForFunction(() => /layers=terrain,satellite/.test(location.hash));

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('ok · satellite photos: button, setting, under roads and names, credit, link, reload');
})().catch((e) => { console.error(e); process.exit(1); });

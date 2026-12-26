// Browser test: the page as the iPhone app (ios/) runs it. A fake WKWebView bridge stands in for
// webkit.messageHandlers.DatumApp and .DatumGeo, and the geolocation script the app injects is
// taken straight from ios/DATUM/GeoBridge.swift, so this checks the real script against the page:
// the page finds the iPhone bridge, sends {places} as a JSON string, answers datumBack()
// and datumSystemDark(), and its own location code (the My location button) works
// over the native geolocation replacement, including denied and timed-out requests.
//   node tests/e2e/ios.e2e.js   (needs Playwright with Chromium)
// Served from a fake origin; every other host is blocked, so it runs offline.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

const swift = fs.readFileSync(path.join(ROOT, 'ios', 'DATUM', 'GeoBridge.swift'), 'utf8');
const m = swift.match(/static let pageScript = """\n([\s\S]*?)\n\s*"""/);
assert(m, 'GeoBridge.swift holds the injected geolocation script');
// Swift strips the closing delimiter's indentation from every line; JavaScript does not care.
const GEO_SCRIPT = m[1];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  // The fake native side: records DatumApp messages; answers DatumGeo like GeoBridge does.
  await ctx.addInitScript(() => {
    window.appSent = []; window.geoSent = [];
    window.geoMode = 'ok'; // 'ok' | 'denied' | 'silent'
    const fix = { lat: 45.4215, lon: -75.6972, acc: 8, alt: null, altAcc: null, heading: null, speed: 1.2, t: Date.now() };
    window.webkit = { messageHandlers: {
      DatumApp: { postMessage: (s) => { if (typeof s !== 'string') throw new Error('DatumApp takes JSON strings'); window.appSent.push(JSON.parse(s)); } },
      DatumGeo: { postMessage: (o) => {
        window.geoSent.push(o);
        if (o.op === 'clear' || window.geoMode === 'silent') return;
        setTimeout(() => window.geoMode === 'denied'
          ? window.__datumGeo(o.id, false, { code: 1, message: 'Location is off for DATUM.' })
          : window.__datumGeo(o.id, true, fix), 20);
      } },
    } };
  });
  await ctx.addInitScript({ content: GEO_SCRIPT });
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = (f, a) => page.evaluate(f, a);
  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__datum && window.__datum.S);

  // the geolocation replacement behaves like the standard API
  const one = await S(() => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, speed: p.coords.speed, heading: p.coords.heading, t: typeof p.timestamp }), e => no(e), { enableHighAccuracy: true, maximumAge: 5000 })));
  assert.deepStrictEqual(one, { lat: 45.4215, lon: -75.6972, acc: 8, speed: 1.2, heading: null, t: 'number' });
  const asked = await S(() => window.geoSent.find(o => o.op === 'get'));
  assert.strictEqual(asked.high, true); assert.strictEqual(asked.maxAge, 5000);
  const watch = await S(() => new Promise(ok => { let n = 0; const id = navigator.geolocation.watchPosition(() => { if (++n === 1) { navigator.geolocation.clearWatch(id); ok(id); } }); }));
  assert.ok(await S((id) => window.geoSent.some(o => o.op === 'clear' && o.id === id), watch), 'clearWatch tells the app to stop');
  await S(() => { window.geoMode = 'denied'; });
  const denied = await S(() => new Promise(ok => navigator.geolocation.getCurrentPosition(() => ok(null), e => ok([e.code, e.PERMISSION_DENIED]))));
  assert.deepStrictEqual(denied, [1, 1], 'a refusal arrives as PERMISSION_DENIED');
  await S(() => { window.geoMode = 'silent'; });
  const late = await S(() => new Promise(ok => navigator.geolocation.getCurrentPosition(() => ok(null), e => ok(e.code), { timeout: 50 })));
  assert.strictEqual(late, 3, 'no fix within the timeout arrives as TIMEOUT');

  // the page's own location code runs over it: "my location" button follows the fix
  await S(() => { window.geoMode = 'ok'; });
  await S(() => document.getElementById('tloc').click());
  await page.waitForFunction(() => window.__datum.S.me && Math.abs(window.__datum.S.me.lat - 45.4215) < 1e-6);
  await S(() => document.getElementById('tloc').click()); // off again

  // the page found the iPhone bridge: saving a place sends {places} as a JSON string
  await S(() => __datum.chooseHit({ src: 'tiles', kind: 'place', g: 'civic', name: 'Rideau Centre', ll: [-75.6918, 45.4256], cat: 'Mall' }));
  await page.tap('#save');
  const places = await S(() => window.appSent.filter(x => x.places).pop());
  assert.ok(places, 'saved places reach the app');
  assert.deepStrictEqual(places.places.saved.map(x => x.name), ['Rideau Centre']);
  assert.deepStrictEqual(places.places.saved[0].ll, [-75.6918, 45.4256]);

  // app -> page: dark mode and the edge-swipe Back
  await S(() => window.datumSystemDark(true));
  assert.strictEqual(await S(() => document.documentElement.dataset.theme), 'dark');
  await S(() => window.datumSystemDark(false));
  assert.strictEqual(await S(() => document.documentElement.dataset.theme), 'light');
  assert.strictEqual(await S(() => window.datumBack()), true, 'Back first closes the open place card');
  let guard = 0; while (await S(() => window.datumBack()) === true && ++guard < 10) {}
  assert.strictEqual(await S(() => window.datumBack()), false, 'with nothing open, Back answers false (the app then does nothing)');

  // Phones near me: the app's "not on iPhone yet" answer shows in the page
  await S(() => window.datumNearby({ on: false, error: 'Phones near me is not on iPhone yet. It works between Android phones today.', peers: [] }));
  assert.strictEqual(await S(() => __datum.S.near.error), 'Phones near me is not on iPhone yet. It works between Android phones today.');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('ios: ok');
})().catch((e) => { console.error(e); process.exit(1); });

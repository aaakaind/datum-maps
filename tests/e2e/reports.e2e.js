// Browser test: road reports — the Report button and quick picker, symbols on the map, Still there /
// Not there, the spoken "reported ahead" during navigation (once, only on the route and in the
// direction of travel), the setting, offline, and a server without storage (503).
// /api/reports is answered by the real server code (lib/reports-server.mjs) with an in-memory store;
// Valhalla is mocked. Needs the real map library: MapLibre from cdnjs and the base map from OpenFreeMap.
//   node tests/e2e/reports.e2e.js   (needs Playwright with Chromium and the network)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test', SHOTS = process.env.SHOTS; // SHOTS=dir also saves screenshots
const enc = (coords) => { // polyline6
  let out = '', pl = 0, pn = 0;
  const e = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lon, lat] of coords) { const a = Math.round(lat * 1e6), b = Math.round(lon * 1e6); out += e(a - pl) + e(b - pn); pl = a; pn = b; }
  return out;
};

(async () => {
  const { handle, memoryStore } = await import('../../lib/reports-server.mjs');
  const store = memoryStore(), calls = [];
  let down = false; // answer 503, as a deployment without a Blob store does
  const api = async (method, p, body, install) => handle(new Request(ORIGIN + p, { method, headers: { 'content-type': 'application/json', ...(install ? { 'x-datum-install': install } : {}) }, body: body && JSON.stringify(body) }), store, { salt: 'e2e' });
  const seed = async (type, lon, lat, heading) => (await (await api('POST', '/api/reports', { type, lon, lat, heading }, 'f'.repeat(31) + Math.floor(Math.random() * 16).toString(16))).json()).report;

  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = async (o = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', ...o });
    await ctx.addInitScript(() => {
      window.spoken = [];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speaking: false, speak(u) { window.spoken.push(u.text); }, cancel() {} } });
      window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    });
    await ctx.route('**/*', async (rt) => { const r = rt.request(), u = new URL(r.url());
      if (u.origin === ORIGIN && u.pathname.startsWith('/api/reports')) {
        calls.push({ method: r.method(), url: u.pathname + u.search, install: r.headers()['x-datum-install'] || null, body: r.postData() });
        if (down) return rt.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Road reports are not set up on this server yet"}' });
        const res = await handle(new Request(u, { method: r.method(), headers: r.headers(), body: r.postData() || undefined }), store, { salt: 'e2e' });
        return rt.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
      }
      if (u.hostname === 'valhalla1.openstreetmap.de' && u.pathname.endsWith('/route')) {
        const q = JSON.parse(u.searchParams.get('json')), [a, z] = q.locations, d = 7.8;
        const maneuvers = [{ type: 1, instruction: 'Head east on Long Road.', street_names: ['Long Road'], length: d, time: d * 60, begin_shape_index: 0 }, { type: 4, instruction: 'You have arrived.', length: 0, time: 0, begin_shape_index: 2 }];
        return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ trip: { summary: { length: d, time: d * 60 }, legs: [{ shape: enc([[a.lon, a.lat], [(a.lon + z.lon) / 2, a.lat], [z.lon, z.lat]]), maneuvers }] } }) });
      }
      if (u.hostname === 'cdnjs.cloudflare.com' || u.hostname === 'tiles.openfreemap.org') return rt.continue();
      if (u.origin !== ORIGIN) return rt.abort();
      const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
    const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    return { ctx, page };
  };
  const S = (p, f, a) => p.evaluate(f, a);
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(SHOTS, name) }); } };
  const gets = () => calls.filter(c => c.method === 'GET');

  // reports other drivers made: one by the map centre, three along/near tomorrow's drive
  const police0 = await seed('police', -75.6972, 45.4245);
  const onRoute = await seed('police', -75.73, 45.42, 90);        // on the route, same direction
  const otherSide = await seed('crash', -75.72, 45.42, 270);      // on the route, other direction
  const offRoute = await seed('jam', -75.725, 45.423);            // 330 m off the route

  const { ctx, page } = await context();
  await page.goto(ORIGIN + '/#map=14/45.4215/-75.6972', { waitUntil: 'domcontentloaded' });
  try { await page.waitForFunction(() => window.__datum && __datum.map && __datum.map.loaded(), null, { timeout: 60000 }); }
  catch { console.log('skip · the map library or base map could not be reached (no network)'); await browser.close(); return; }

  // 1. reports in view are fetched (tiles only, no id) and drawn
  await page.waitForSelector(`.rep-mk[data-id="${police0.id}"]`, { timeout: 10000 });
  const g = gets()[0], tiles = new URL(ORIGIN + g.url).searchParams.get('tiles').split(',');
  assert.ok(tiles.includes('10/296/366') && tiles.length <= 16, 'only the zoom-10 tiles in view: ' + tiles);
  assert.strictEqual(g.install, null, 'reading sends no id');
  assert.strictEqual(await page.isVisible('#rep-fab'), true, 'the Report button floats above the sheet on a phone');
  assert.strictEqual(await page.isVisible('#trep'), false, 'the desktop tool button is not used on a phone');

  // 2. report a hazard from the quick picker (location off: at the map centre)
  await page.tap('#rep-fab');
  assert.strictEqual(await page.locator('#rep-sheet .rep-big').count(), 6, 'six large choices');
  assert.match(await page.textContent('#rep-sheet'), /At the centre of the map/);
  await shot(page, 'reports-picker.png');
  await page.tap('#rep-sheet [data-rep-new="hazard"]');
  await page.waitForFunction(() => document.querySelector('.rep-mk[data-type="hazard"]'));
  assert.strictEqual(await page.isHidden('#rep-sheet'), true);
  assert.match(await page.textContent('#toast'), /Hazard reported/);
  const post = calls.find(c => c.method === 'POST');
  const install = await S(page, () => JSON.parse(localStorage.getItem('datum.install')));
  assert.match(install, /^[0-9a-f]{32}$/); assert.strictEqual(post.install, install, 'the per-install random id goes with writes');
  const sent = JSON.parse(post.body);
  assert.deepStrictEqual(Object.keys(sent).sort(), ['lat', 'lon', 'type']);
  assert.ok(Math.abs(sent.lon + 75.6972) < 1e-4 && Math.abs(sent.lat - 45.4215) < 1e-4, 'the map centre: ' + post.body);
  assert.ok(!JSON.stringify([...store.m]).includes(install), 'the server does not keep the id');

  // 3. tap a report: type, age, distance; "Still there" counts once; the tap drops no pin
  await page.tap(`.rep-mk[data-id="${police0.id}"]`);
  await page.waitForSelector('#rep-sheet:not([hidden])');
  const card = await page.textContent('#rep-sheet');
  await shot(page, 'reports-card.png');
  assert.match(card, /Police/); assert.match(card, /Reported (just now|1 min ago) · \d+ m from the map centre/);
  assert.strictEqual(await S(page, () => __datum.S.card && __datum.S.card.kind), null, 'tapping a report is not a tap on the map');
  await page.tap('#rep-sheet [data-rep-vote="up"]');
  await page.waitForFunction(() => /Thanks for confirming/.test(document.querySelector('#toast').textContent));
  const stored = () => JSON.parse(store.m.get('reports/t/296/366.json').text).reports;
  assert.strictEqual(stored().find(r => r.id === police0.id).up, 1);
  await page.tap(`.rep-mk[data-id="${police0.id}"]`);
  await page.waitForSelector('#rep-sheet:not([hidden])', { timeout: 3000 });
  assert.match(await page.textContent('#rep-sheet'), /confirmed by 1.*Thanks, your answer is in/s);
  await page.keyboard.press('Escape'); assert.strictEqual(await page.isHidden('#rep-sheet'), true);
  // "Not there" from two others removes the hazard; it goes from the map at the next refresh
  const hz = stored().find(r => r.type === 'hazard');
  for (const n of ['1', '2']) await api('POST', `/api/reports/${hz.id}/vote`, { vote: 'gone' }, n.repeat(32));
  await S(page, () => { __datum.REP.tiles.clear(); return __datum.repFetch(); });
  assert.strictEqual(await page.locator(`.rep-mk[data-id="${hz.id}"]`).count(), 0, 'removed by votes');

  // 4. navigation: the report on the route ahead is spoken once; the other side and off-route ones are not
  await S(page, () => { const S = __datum.S; S.mode = 'car'; S.from = { lon: -75.75, lat: 45.42, label: 'West' }; S.to = { lon: -75.65, lat: 45.42, label: 'East' }; S.tab = 'dirs'; __datum.render(); return __datum.planRoute(); });
  await page.waitForFunction(() => __datum.S.route && __datum.S.route.coords);
  await S(page, () => __datum.startNav(true));
  assert.strictEqual(await page.isVisible('#rep-fab'), true, 'the Report button stays during navigation');
  await page.waitForFunction(() => window.spoken.some(t => /reported ahead/.test(t)), null, { timeout: 30000 });
  await shot(page, 'reports-nav.png');
  const say = await S(page, () => window.spoken.filter(t => /reported ahead/.test(t)));
  assert.strictEqual(say.length, 1); assert.match(say[0], /^Police reported ahead in (\d+ metres|1 kilometre)$/);
  const m = +say[0].match(/(\d+) metres/)?.[1]; assert.ok(!m || (m >= 500 && m <= 1000), say[0]);
  await S(page, () => { __datum.NAV.simRate = 20; });
  await page.waitForFunction(() => __datum.NAV.tr && __datum.NAV.simM > 3200, null, { timeout: 60000 }); // well past all three
  const all = await S(page, () => window.spoken.filter(t => /reported/.test(t)));
  assert.deepStrictEqual(all, [say[0]], 'once per report; not the other direction, not off the route: ' + all.join(' | '));
  assert.ok(await S(page, (ids) => ids.every(id => __datum.REP.list.has(id)), [onRoute.id, otherSide.id, offRoute.id]), 'all three were fetched along the route');
  await S(page, () => __datum.endNav());

  // 5. the switch: off removes every symbol and stops all report requests
  await S(page, () => __datum.openSettings());
  assert.match(await page.textContent('#set-body'), /Road reports.*police, crash, hazard/s);
  await page.tap('[data-tog="reports"]');
  assert.strictEqual(await page.locator('.rep-mk').count(), 0);
  assert.strictEqual(await page.isVisible('#rep-fab'), false);
  await page.tap('#set-close');
  const n0 = calls.length;
  await S(page, () => { __datum.REP.tiles.clear(); __datum.map.jumpTo({ center: [-75.6, 45.45], zoom: 13 }); });
  await page.waitForTimeout(1200);
  assert.strictEqual(calls.length, n0, 'nothing is requested while off');
  assert.strictEqual(await S(page, () => JSON.parse(localStorage.getItem('datum.settings')).reports), false, 'kept');
  await S(page, () => __datum.openSettings()); await page.tap('[data-tog="reports"]'); await page.tap('#set-close');
  await page.waitForSelector('.rep-mk');

  // 6. offline: the button goes; nothing fails
  await ctx.setOffline(true);
  await page.waitForFunction(() => !document.querySelector('#rep-fab').checkVisibility());
  await ctx.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#rep-fab').checkVisibility());
  assert.deepStrictEqual(page.errors, []);

  // 7. a server without storage: no button, Settings says so, no errors
  down = true;
  const b = await context({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  await b.page.goto(ORIGIN + '/#map=14/45.4215/-75.6972', { waitUntil: 'domcontentloaded' });
  await b.page.waitForFunction(() => window.__datum && __datum.map && __datum.REP.unavail, null, { timeout: 60000 });
  assert.strictEqual(await b.page.isVisible('#trep'), false, 'desktop tool button hidden');
  assert.strictEqual(await b.page.locator('.rep-mk').count(), 0);
  await S(b.page, () => __datum.openSettings());
  assert.match(await b.page.textContent('#set-body'), /Road reports\s*Not available on this server yet/);
  assert.deepStrictEqual(b.page.errors, []);
  // and the desktop tool button with a working server
  down = false;
  await S(b.page, () => { __datum.REP.unavail = false; __datum.REP.tiles.clear(); return __datum.repFetch(); });
  assert.strictEqual(await b.page.isVisible('#trep'), true, 'desktop: a tool button');
  assert.strictEqual(await b.page.isVisible('#rep-fab'), false, 'desktop: no floating button outside navigation');

  await browser.close();
  console.log('reports e2e: ok');
})().catch((e) => { console.error(e); process.exit(1); });

// Browser test of public transit directions and of driving extras:
//   - Transit mode: the MOTIS /plan request, the itinerary list (times, line badges in the line's
//     colour, transfers, walking), choosing another trip, the per-leg steps, a later departure,
//     the service failing (Try again), stops refused, and the mode in the shared link
//   - on the map: each leg drawn on its own, rides in the line colour (needs the map library)
//   - driving navigation on a Valhalla route: turn_lanes asked for, the speed limit sign from
//     trace_attributes, red when too fast, miles per hour, and lane arrows before the turn
//   node tests/e2e/transit.e2e.js   (needs Playwright with Chromium)
// Served from a fake origin; api.transitous.org and Valhalla are mocked with response shapes from
// their documentation (MOTIS openapi.yaml; Valhalla route and map-matching API). The map library is
// loaded from cdnjs for the map and navigation part, which is skipped with no network.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

const enc = (coords, prec = 6) => {
  const f = Math.pow(10, prec); let out = '', pl = 0, pn = 0;
  const e = (v) => { v = v < 0 ? ~(v * 2) : v * 2; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v = Math.floor(v / 32); } return s + String.fromCharCode(v + 63); };
  for (const [lon, lat] of coords) { const a = Math.round(lat * f), b = Math.round(lon * f); out += e(a - pl) + e(b - pn); pl = a; pn = b; }
  return out;
};
const iso = (h, m) => new Date(Date.UTC(2026, 11, 7, h, m)).toISOString();
const geom = (pts) => ({ points: enc(pts), precision: 6, length: pts.length });
const A = { lat: 45.4215, lon: -75.6972 }, Z = { lat: 45.4011, lon: -75.6649 }, MID = { lat: 45.4230, lon: -75.6930 }, HUB = { lat: 45.4120, lon: -75.6640 };
// MOTIS /api/v5/plan answer: walk + bus 7, and metro 1 + bus 10 with one transfer
function plan(q) {
  const walk = (s, e, from, to, d) => ({ mode: 'WALK', duration: (e[1] - s[1]) * 60 + (e[0] - s[0]) * 3600, startTime: iso(...s), endTime: iso(...e), scheduledStartTime: iso(...s), scheduledEndTime: iso(...e), realTime: false, scheduled: true, distance: d, from, to, legGeometry: geom([[from.lon, from.lat], [to.lon, to.lat]]) });
  const ride = (mode, name, color, s, e, from, to, extra) => Object.assign({ mode, duration: (e[1] - s[1]) * 60 + (e[0] - s[0]) * 3600, startTime: iso(...s), endTime: iso(...e), scheduledStartTime: iso(...s), scheduledEndTime: iso(...e), realTime: false, scheduled: true,
    routeShortName: name, displayName: name, routeColor: color, routeTextColor: 'FFFFFF', agencyName: 'OC Transpo', from: { ...from, stopId: 'x' }, to: { ...to, stopId: 'y' }, intermediateStops: [{ name: 'a' }, { name: 'b' }], legGeometry: geom([[from.lon, from.lat], [(from.lon + to.lon) / 2, (from.lat + to.lat) / 2 - 0.004], [to.lon, to.lat]]) }, extra || {});
  const from = { name: 'START', lat: +q.get('fromPlace').split(',')[0], lon: +q.get('fromPlace').split(',')[1] }, to = { name: 'END', lat: +q.get('toPlace').split(',')[0], lon: +q.get('toPlace').split(',')[1] };
  return { requestParameters: {}, debugOutput: {}, from, to, direct: [], previousPageCursor: '', nextPageCursor: '', itineraries: [
    { duration: 1560, startTime: iso(15, 10), endTime: iso(15, 36), transfers: 0, legs: [
      walk([15, 10], [15, 14], from, { name: 'Rideau A', ...MID }, 320),
      ride('BUS', '7', 'B7312C', [15, 16], [15, 33], { name: 'Rideau A', ...MID, track: 'A' }, { name: 'Bank / Sunnyside', ...Z }, { headsign: 'Carleton', realTime: true, scheduledStartTime: iso(15, 14) }),
      walk([15, 33], [15, 36], { name: 'Bank / Sunnyside', ...Z }, to, 150)] },
    { duration: 1800, startTime: iso(15, 2), endTime: iso(15, 32), transfers: 1, legs: [
      walk([15, 2], [15, 6], from, { name: 'Rideau', ...MID }, 300),
      ride('SUBWAY', '1', '0073CF', [15, 7], [15, 15], { name: 'Rideau', ...MID }, { name: 'Hurdman', ...HUB }, { headsign: 'Blair' }),
      ride('BUS', '10', '', [15, 18], [15, 30], { name: 'Hurdman', ...HUB }, { name: 'Sunnyside', ...Z }, { headsign: 'Lyon' }),
      walk([15, 30], [15, 32], { name: 'Sunnyside', ...Z }, to, 120)] },
  ] };
}
// Valhalla: a drive east along one street, then a left turn with mapped lanes
const ROUTE = [[-75.70, 45.42], [-75.69, 45.42], [-75.68, 45.42], [-75.68, 45.43]];
function valhallaRoute() {
  const maneuvers = [
    { type: 1, instruction: 'Drive east on Wellington Street.', street_names: ['Wellington Street'], length: 1.56, time: 110, begin_shape_index: 0, end_shape_index: 2, travel_mode: 'drive' },
    { type: 15, instruction: 'Turn left onto Bank Street.', street_names: ['Bank Street'], length: 1.11, time: 80, begin_shape_index: 2, end_shape_index: 3, travel_mode: 'drive',
      lanes: [{ directions: 8, active: 8 }, { directions: 10, valid: 8 }, { directions: 2 }] },
    { type: 4, instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 3, end_shape_index: 3, travel_mode: 'drive' }];
  return { trip: { locations: [], summary: { length: 2.67, time: 190 }, units: 'kilometers', status: 0, legs: [{ summary: { length: 2.67, time: 190 }, shape: enc(ROUTE), maneuvers }] } };
}
function trace(body) { // trace_attributes: edges with speed limits (km/h) and shape indices, plus the matched shape
  return { units: 'kilometers', shape: body.encoded_polyline, admins: [], edges: [
    { speed_limit: 50, begin_shape_index: 0, end_shape_index: 1 }, { speed_limit: 80, begin_shape_index: 1, end_shape_index: 2 }, { speed_limit: 0, begin_shape_index: 2, end_shape_index: 3 }] };
}

async function serve(ctx, mock, withMap) {
  await ctx.route('**/*', async (rt) => {
    const req = rt.request(), u = new URL(req.url());
    if (u.origin === ORIGIN) { const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) && fs.statSync(f).isFile() ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); }
    if (u.hostname === 'api.transitous.org') {
      mock.plans.push(u);
      if (mock.transit === 'fail') return rt.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' });
      if (u.pathname !== '/api/v5/plan') return rt.fulfill({ status: 404, body: '' });
      return rt.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(plan(u.searchParams)) });
    }
    if (u.hostname === 'valhalla1.openstreetmap.de' && u.pathname === '/route') { mock.routes.push(JSON.parse(u.searchParams.get('json'))); return rt.fulfill({ contentType: 'application/json', body: JSON.stringify(valhallaRoute()) }); }
    if (u.hostname === 'valhalla1.openstreetmap.de' && u.pathname === '/trace_attributes') { const b = JSON.parse(req.postData()); mock.traces.push([req.method(), b]); return rt.fulfill({ contentType: 'application/json', body: JSON.stringify(trace(b)) }); }
    if (withMap && u.hostname === 'cdnjs.cloudflare.com') return rt.continue();
    return rt.abort();
  });
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];

  // ---------------------------------------------------------------- transit (no map library)
  {
    const mock = { plans: [], routes: [], traces: [], transit: 'ok' };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', timezoneId: 'America/Toronto' });
    await serve(ctx, mock, false);
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    const S = (f, a) => page.evaluate(f, a);
    await page.goto(ORIGIN + '/'); await page.waitForFunction(() => window.__datum && __datum.S);
    await S(([a, z]) => { const d = __datum; d.S.tab = 'dirs'; d.S.from = { ...a, label: 'Parliament' }; d.S.to = { ...z, label: 'Lansdowne' }; d.S.mode = 'walk'; d.render(); }, [A, Z]);
    assert.strictEqual(await page.isVisible('button[data-mode="transit"]'), true, 'a Transit mode next to Walk, Bike and Drive');
    assert.deepStrictEqual(await page.$$eval('.dirs .modes button', b => b.map(x => x.textContent)), ['Walk', 'Bike', 'Drive', 'Transit']);
    await page.click('button[data-mode="transit"]');
    await page.waitForSelector('.itin');
    const q = mock.plans[0].searchParams;
    assert.strictEqual(mock.plans[0].pathname, '/api/v5/plan');
    assert.strictEqual(q.get('fromPlace'), '45.421500,-75.697200'); assert.strictEqual(q.get('toPlace'), '45.401100,-75.664900');
    assert.ok(Math.abs(Date.parse(q.get('time')) - Date.now()) < 60000, 'leaves now');
    assert.strictEqual(mock.routes.length, 0, 'nothing sent to Valhalla for transit');

    // the list: earliest arrival first, times in the device's time zone (Toronto, UTC-5)
    const rows = await page.$$eval('.itin', b => b.map(x => [x.querySelector('.tt b').textContent, x.querySelector('.tm').textContent]));
    assert.deepStrictEqual(rows.map(r => r[0]), ['10:02–10:32', '10:10–10:36']);
    assert.match(rows[0][1], /^1 transfer · 4\d0 m walking/); assert.match(rows[1][1], /No transfers · 470 m walking · 2 min late/);
    const badges = await page.$$eval('.itin:first-child .tline', b => b.map(x => [x.textContent, getComputedStyle(x).backgroundColor]));
    assert.deepStrictEqual(badges, [['1', 'rgb(0, 115, 207)'], ['10', badges[1][1]]], 'line badges in the line colour');
    assert.notStrictEqual(badges[1][1], 'rgb(0, 115, 207)', 'a line with no colour gets the ink colour');
    assert.match(await page.textContent('.summary'), /Leave 10:02 · transit[\s\S]*30 min[\s\S]*Arrive 10:32[\s\S]*1 transfer/);
    let steps = await page.$$eval('.tsteps li', l => l.map(x => x.innerText.replace(/\s+/g, ' ').trim()));
    assert.strictEqual(steps.length, 5, 'walk, metro, bus, walk, arrive');
    assert.match(steps[1], /^10:07 1 Metro toward Blair From Rideau 3 stops · get off at Hurdman, 10:15 OC Transpo 8 min$/);
    assert.match(steps[4], /^10:32 Arrive Lansdowne/i);
    assert.ok(await page.isHidden('#nav-go'), 'no turn-by-turn Start for transit');
    assert.match(await page.textContent('#dout .note:last-child'), /Timetables from Transitous/);

  { // no serious or critical accessibility problems (transit directions)
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const bad = await page.evaluate(async () => (await axe.run(document.querySelector('#panel'), { resultTypes: ['violations'] })).violations.filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => `${x.id}: ${x.help}`));
    assert.deepStrictEqual(bad, [], 'accessibility');
  }
    // choose the other trip
    await page.click('.itin[data-alt="1"]');
    assert.strictEqual(await page.getAttribute('.itin[data-alt="1"]', 'aria-pressed'), 'true');
    steps = await page.$$eval('.tsteps li', l => l.map(x => x.innerText.replace(/\s+/g, ' ').trim()));
    assert.match(steps[1], /Bus toward Carleton From Rideau A · platform A .*\+2 min/);
    assert.strictEqual(await S(() => __datum.activeRoute().it.legs.length), 3);

    // the mode is in the shared link (a link is opened in the map part below)
    await page.waitForFunction(() => location.hash.includes('mode=transit'));

    // a later departure is sent as the time
    const n0 = mock.plans.length;
    await page.fill('#depart', '2026-12-07T17:45'); await page.dispatchEvent('#depart', 'change');
    for (let i = 0; i < 200 && mock.plans.length === n0; i++) await page.waitForTimeout(25);
    await page.waitForSelector('.itin');
    assert.strictEqual(new Date(mock.plans[mock.plans.length - 1].searchParams.get('time')).toISOString(), '2026-12-07T22:45:00.000Z');

    // the service fails: a message and Try again
    mock.transit = 'fail';
    await S(() => __datum.planRoute());
    await page.waitForSelector('#route-retry');
    assert.match(await page.textContent('#dout .err'), /transit service returned 503: busy/);
    mock.transit = 'ok';
    await page.click('#route-retry'); await page.waitForSelector('.itin');

    // stops are not offered by transit
    await S(() => { __datum.S.stops = [{ lat: 45.41, lon: -75.68, label: 'Stop' }]; return __datum.planRoute(); });
    await page.waitForSelector('#dout .err');
    assert.match(await page.textContent('#dout .err'), /Remove the stops to plan by transit/);
    await ctx.close();
  }

  // ---------------------------------------------------------------- map drawing and driving navigation (map library from cdnjs)
  {
    const mock = { plans: [], routes: [], traces: [], transit: 'ok' };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => {
      window.__geo = { cb: null };
      const g = navigator.geolocation;
      Object.defineProperty(g, 'watchPosition', { value: (ok) => { window.__geo.cb = ok; return 7; } });
      Object.defineProperty(g, 'clearWatch', { value: () => {} });
      Object.defineProperty(g, 'getCurrentPosition', { value: (ok) => ok({ coords: { longitude: -75.70, latitude: 45.42, accuracy: 5, speed: 0, heading: null } }) });
      speechSynthesis.speak = () => {};
    });
    await serve(ctx, mock, true);
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    const S = (f, a) => page.evaluate(f, a);
    await page.goto(ORIGIN + '/#r=45.421500,-75.697200,Parliament;45.401100,-75.664900,Lansdowne&mode=transit', { waitUntil: 'domcontentloaded' });
    try { await page.waitForFunction(() => window.__datum && __datum.map && __datum.map.getSource('route'), null, { timeout: 60000 }); }
    catch { console.log('skip · map and navigation part: the map library could not be reached (no network)'); await browser.close(); if (errors.length) throw new Error(errors.join('\n')); return; }

    // a shared transit link opens the trip; its legs are on the map, each on its own, rides in the line colour
    await page.waitForSelector('.itin');
    assert.deepStrictEqual(await S(() => [__datum.S.mode, __datum.S.from.label, __datum.S.to.label]), ['transit', 'Parliament', 'Lansdowne']);
    const feats = await S(async () => (await __datum.map.getSource('transit').getData()).features.map(f => [f.properties.ride, f.properties.color, f.geometry.coordinates.length]));
    assert.strictEqual(feats.length, 4); assert.deepStrictEqual(feats.map(f => f[0]), [false, true, true, false]);
    assert.strictEqual(feats[1][1], '#0073cf'); assert.ok(feats[2][1], 'a line with no colour still gets one');
    assert.ok(await S(() => ['transit-walk', 'transit-case', 'transit-ride'].every(id => __datum.map.getLayer(id))));
    assert.strictEqual(await S(async () => (await __datum.map.getSource('route').getData()).features ? (await __datum.map.getSource('route').getData()).features.length : 0), 0, 'the single route line is not drawn over the legs');

    // drive: Valhalla is asked for lanes, and the note explains speed limits
    await S(() => { __datum.S.mode = 'car'; __datum.S.from = { lon: -75.70, lat: 45.42, label: 'Start' }; __datum.S.to = { lon: -75.68, lat: 45.43, label: 'Bank' }; __datum.render(); return __datum.planRoute(); });
    await page.waitForSelector('#nav-go');
    assert.strictEqual(mock.routes[mock.routes.length - 1].turn_lanes, true, 'turn lanes asked for');
    assert.strictEqual(await S(async () => (await __datum.map.getSource('transit').getData()).features.length), 0, 'transit legs cleared');
    assert.match(await page.textContent('#dout'), /speed limit of the road you are on/);

    await page.click('#nav-go');
    await page.waitForFunction(() => window.__geo.cb);
    assert.strictEqual(mock.traces.length, 1); const [method, body] = mock.traces[0];
    assert.strictEqual(method, 'POST'); assert.strictEqual(body.shape_match, 'edge_walk'); assert.deepStrictEqual(body.filters.attributes.slice(0, 1), ['edge.speed_limit']);
    const fix = (lon, speed) => S(([lon, speed]) => window.__geo.cb({ coords: { longitude: lon, latitude: 45.42, accuracy: 5, speed, heading: 90 } }), [lon, speed]);
    await fix(-75.695, 15);
    await page.waitForFunction(() => !document.querySelector('#nav-limit').hidden);
    let sign = await S(() => { const e = document.querySelector('#nav-limit'); return [e.textContent, e.classList.contains('over'), e.getAttribute('aria-label'), document.querySelector('#nav-speed').textContent]; });
    assert.deepStrictEqual(sign, ['50KM/H', false, 'Speed limit 50 kilometres per hour', '54KM/H']);
    await fix(-75.694, 16.5);
    sign = await S(() => [document.querySelector('#nav-limit').classList.contains('over'), getComputedStyle(document.querySelector('#nav-limit')).backgroundColor]);
    assert.deepStrictEqual(sign, [true, 'rgb(200, 67, 43)'], 'red when more than 5 km/h over');
    assert.strictEqual(await page.isHidden('#nav-lanes'), false, 'lane arrows before the left turn');
    const lanes = await page.$$eval('#nav-lanes .lane', l => l.map(x => x.className));
    assert.deepStrictEqual(lanes, ['lane active', 'lane valid', 'lane no']);
    assert.match(await page.getAttribute('#nav-lanes', 'aria-label'), /use the 1 from the left/);

    // miles per hour on the next road (80 km/h is posted as 50 mph)
    await S(() => { __datum.SET.units = 'imperial'; });
    await fix(-75.685, 20);
    sign = await S(() => [document.querySelector('#nav-limit').textContent, document.querySelector('#nav-limit').classList.contains('over')]);
    assert.deepStrictEqual(sign, ['50MPH', false]);
    await fix(-75.6845, 24);
    assert.strictEqual(await S(() => document.querySelector('#nav-limit').classList.contains('over')), true, '54 mph in a 50');
    // where the limit is unknown, no sign
    await S(() => { __datum.SET.units = 'metric'; });
    await fix(-75.6805, 10);
    await S(() => window.__geo.cb({ coords: { longitude: -75.68, latitude: 45.425, accuracy: 5, speed: 10, heading: 0 } }));
    assert.strictEqual(await page.isHidden('#nav-limit'), true, 'no sign where OpenStreetMap has no limit');
    await page.click('#nav-end');
    assert.strictEqual(await page.isHidden('#nav-limit'), true); assert.strictEqual(await page.isHidden('#nav-lanes'), true);
    await ctx.close();
  }
  await browser.close();
  if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
  console.log('ok · transit itineraries, list, steps, link, departure time, failure and stops · transit legs on the map · lanes and speed limits in navigation (mocked)');
})().catch(e => { console.error(e); process.exit(1); });

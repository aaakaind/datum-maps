// Browser test: config.js moves the app onto other servers without touching index.html.
//   node tests/e2e/servers.e2e.js   (needs Playwright with Chromium)
// 1. The shipped config.js changes nothing: the public servers in CONFIG stay.
// 2. A config.js naming self-hosted servers is honoured for tiles (TileJSON), search, routing,
//    isochrones and the matrix; bad values (not https) are ignored; About names the operator.
//    No request goes to the public servers it replaces.
// Served from a fake origin; the self-hosted servers are mocked and every other host is blocked
// (the map library too, so the test needs no network).
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test', API = 'https://api.mine.test';
const PUBLIC = ['tiles.openfreemap.org', 'photon.komoot.io', 'valhalla1.openstreetmap.de'];

const CUSTOM = `window.DATUM_CONFIG = {
  tiles:     '${API}/tiles/planet.json',
  glyphs:    '${API}/fonts/{fontstack}/{range}.pbf',
  search:    '${API}/search/',
  route:     '${API}/valhalla/route',
  isochrone: '${API}/valhalla/isochrone',
  matrix:    '${API}/valhalla/sources_to_targets',
  terrain:   'ftp://bad.example/{z}/{x}/{y}.png',
  satellite: 'http://not-https.example/{z}/{y}/{x}.jpg',
  operator:  'AK Industries',
  site:      'https://not-a-server-field.example/',
};`;

async function open(browser, configJs) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const seen = [];
  await ctx.route('**/*', (rt) => {
    const u = new URL(rt.request().url());
    if (u.origin === ORIGIN) {
      if (u.pathname === '/config.js' && configJs) return rt.fulfill({ contentType: 'text/javascript', body: configJs });
      const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
      return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' });
    }
    seen.push(u.href);
    if (u.origin === API) {
      if (u.pathname === '/tiles/planet.json') return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ tilejson: '3.0.0', tiles: [`${API}/tiles/planet/{z}/{x}/{y}.mvt`], minzoom: 0, maxzoom: 14 }) });
      if (u.pathname === '/search/api/' || u.pathname === '/search/api') return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [-75.70, 45.42] }, properties: { name: 'Self-hosted Café', osm_key: 'amenity', osm_value: 'cafe', city: 'Ottawa', country: 'Canada' } }] }) });
      if (u.pathname === '/valhalla/route') return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ trip: { summary: { length: 1.2, time: 300 }, legs: [{ shape: '_p~iF~ps|U_ulLnnqC', maneuvers: [{ type: 1, instruction: 'Head north.', length: 1.2, time: 300, begin_shape_index: 0 }, { type: 4, instruction: 'You have arrived.', length: 0, time: 0, begin_shape_index: 1 }] }] } }) });
      return rt.fulfill({ status: 404, body: '' });
    }
    return rt.abort();
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__datum && window.__datum.S);
  return { ctx, page, seen, errors };
}

(async () => {
  const browser = await chromium.launch();

  // 1. the shipped config.js: nothing changes
  {
    const { ctx, page, errors } = await open(browser, null);
    const c = await page.evaluate(() => { const C = window.__datum.CONFIG; return { tiles: C.tiles, search: C.search, route: C.route, overrides: C.overrides, cfg: window.DATUM_CONFIG, note: !!document.querySelector('#servers-note') }; });
    assert.deepStrictEqual(c.cfg, {}, 'the shipped config.js sets nothing');
    assert.deepStrictEqual(c.overrides, []);
    assert.strictEqual(c.tiles, 'https://tiles.openfreemap.org/planet');
    assert.strictEqual(c.search, 'https://photon.komoot.io');
    assert.strictEqual(c.route, 'https://valhalla1.openstreetmap.de/route');
    assert.strictEqual(c.note, false, 'About is unchanged');
    assert.deepStrictEqual(errors, []);
    await ctx.close();
  }

  // 2. a config.js naming self-hosted servers
  {
    const { ctx, page, seen, errors } = await open(browser, CUSTOM);
    const c = await page.evaluate(() => { const C = window.__datum.CONFIG; return { ...C, packs: undefined, traffic: undefined }; });
    assert.deepStrictEqual(c.overrides, ['tiles', 'glyphs', 'search', 'route', 'isochrone', 'matrix']);
    assert.strictEqual(c.tiles, `${API}/tiles/planet.json`);
    assert.strictEqual(c.glyphs, `${API}/fonts/{fontstack}/{range}.pbf`);
    assert.strictEqual(c.search, `${API}/search`, 'a trailing slash on search is dropped');
    assert.strictEqual(c.route, `${API}/valhalla/route`);
    assert.strictEqual(c.isochrone, `${API}/valhalla/isochrone`);
    assert.strictEqual(c.matrix, `${API}/valhalla/sources_to_targets`);
    assert.match(c.terrain, /^https:\/\/s3\.amazonaws\.com\//, 'a non-https terrain value is ignored');
    assert.match(c.satellite, /^https:\/\/tiles\.maps\.eox\.at\//, 'an http satellite value is ignored');
    assert.strictEqual(c.site, 'https://datum-maps.vercel.app/', 'fields that are not servers are not read');
    assert.strictEqual(c.operator, 'AK Industries');

    // the tile template comes from the self-hosted TileJSON
    await page.waitForFunction(() => window.__datum.OFF.O.template);
    assert.strictEqual(await page.evaluate(() => window.__datum.OFF.O.template), `${API}/tiles/planet/{z}/{x}/{y}.mvt`);
    assert.deepStrictEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('datum-tile-template'))), { src: `${API}/tiles/planet.json`, tpl: `${API}/tiles/planet/{z}/{x}/{y}.mvt` });

    // search goes to the self-hosted Photon
    await page.evaluate(() => { const d = window.__datum; d.S.tab = 'search'; d.S.q = 'Cafe'; d.render(); d.doSearch('Cafe', 'q'); });
    await page.waitForFunction(() => window.__datum.S.hits.some(h => h.name === 'Self-hosted Café'));
    assert.ok(seen.some(u => u.startsWith(`${API}/search/api/?q=Cafe`)), 'Photon request went to the configured server');

    // directions go to the self-hosted Valhalla
    await page.evaluate(() => { const d = window.__datum; d.S.mode = 'car'; d.S.from = { lon: -75.70, lat: 45.42, label: 'A' }; d.S.to = { lon: -75.69, lat: 45.43, label: 'B' }; d.S.tab = 'dirs'; d.render(); d.planRoute(); });
    await page.waitForFunction(() => window.__datum.S.route && window.__datum.S.route.coords);
    assert.ok(seen.some(u => u.startsWith(`${API}/valhalla/route?json=`)), 'Valhalla request went to the configured server');

    // About says whose servers these are
    const note = await page.evaluate(() => document.querySelector('#servers-note').textContent);
    assert.match(note, /run by AK Industries/);
    assert.match(note, /search \(api\.mine\.test\)/);

    const leaked = seen.filter(u => PUBLIC.includes(new URL(u).hostname));
    assert.deepStrictEqual(leaked, [], 'nothing goes to the public servers that config.js replaces');
    assert.deepStrictEqual(errors, []);

    await ctx.close();
  }

  await browser.close();
  console.log('ok · config.js: defaults kept when empty; tiles, search, routing, isochrone and matrix servers overridden; bad values ignored; About names the operator');
})().catch((e) => { console.error(e); process.exit(1); });

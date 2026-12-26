// Browser test: map styles — the chooser behind the layers button and in Settings, each of the five
// game-genre looks (tokens and paint change, routes stay clear against the land, extra paint and
// layout such as glow and square line ends), the choice kept after a reload, Back and Escape, and
// Classic putting everything back. Needs the real map library, so it loads MapLibre from cdnjs and
// the base map from OpenFreeMap; satellite tiles are answered locally.
//   node tests/e2e/mapstyle.e2e.js   (needs Playwright with Chromium and the network)
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');
const STYLES = ['open-world', 'night-run', '8-bit', 'atlas-quest', 'tactical-hud'];

// WCAG contrast ratio between two #rrggbb colours
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0); };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', colorScheme: 'light' });
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.hostname === 'tiles.maps.eox.at') return rt.fulfill({ contentType: 'image/jpeg', body: JPG });
    if (u.hostname === 'cdnjs.cloudflare.com' || u.hostname === 'tiles.openfreemap.org') return rt.continue();
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = (f, a) => page.evaluate(f, a);
  const ready = () => page.waitForFunction(() => window.__datum && __datum.map && __datum.map.loaded(), null, { timeout: 60000 });
  const look = () => S(() => { const m = __datum.map;
    return { ms: document.documentElement.dataset.mapstyle || '', bg: m.getPaintProperty('bg', 'background-color'), route: m.getPaintProperty('route', 'line-color'),
      roadCap: m.getLayoutProperty('roads', 'line-cap'), caseBlur: m.getPaintProperty('roads-case', 'line-blur'), caseOp: m.getPaintProperty('roads-case', 'line-opacity'),
      cityCase: m.getLayoutProperty('place-city', 'text-transform') || '', aa: m.getPaintProperty('water', 'fill-antialias'),
      token: getComputedStyle(document.documentElement).getPropertyValue('--m-land').trim() }; });

  await page.goto(ORIGIN + '/#map=15/45.4215/-75.6972', { waitUntil: 'domcontentloaded' });
  try { await ready(); } catch { console.log('skip · the map library or base map could not be reached (no network)'); await browser.close(); return; }
  // a route on the map, so its colour is in use
  await S(() => __datum.map.getSource('route').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-75.703, 45.419], [-75.697, 45.4215], [-75.69, 45.424]] } }] }));
  const classic = await look();
  assert.deepStrictEqual([classic.ms, classic.bg, classic.roadCap], ['', '#F3EEE4', 'round'], 'Classic by default');
  assert.strictEqual(await S(() => __datum.SET.mapStyle), 'classic');

  // phones: the layers button opens the tools, one of them the chooser
  assert.ok(await page.isHidden('#tstyle'), 'folded behind the layers button');
  await page.tap('#tlayers'); await page.tap('#tstyle');
  assert.ok(await page.isVisible('#mstyle'));
  const names = await page.$$eval('#ms-grid .ms-opt', bs => bs.map(b => [b.dataset.mstyle, b.firstChild.nextSibling.textContent, b.getAttribute('aria-pressed')]));
  assert.deepStrictEqual(names.map(n => n[0]), ['classic', ...STYLES]);
  assert.deepStrictEqual(names.map(n => n[1]), ['Classic', 'Open World', 'Night Run', '8-Bit', 'Atlas Quest', 'Tactical HUD']);
  assert.deepStrictEqual(names.map(n => n[2]), ['true', 'false', 'false', 'false', 'false', 'false']);

  const seen = new Set([classic.bg]);
  for (const id of STYLES) {
    await page.tap(`#ms-grid [data-mstyle="${id}"]`);
    await page.waitForFunction((id) => document.documentElement.dataset.mapstyle === id, id);
    await page.waitForTimeout(150);
    const L = await look();
    assert.strictEqual(L.bg, L.token, `${id}: the map land is the style's token`);
    assert.ok(!seen.has(L.bg), `${id}: its own land colour (${L.bg})`); seen.add(L.bg);
    assert.notStrictEqual(L.route, classic.route, `${id}: its own route colour`);
    const cr = contrast(L.route, L.bg);
    assert.ok(cr >= 3, `${id}: route ${L.route} on land ${L.bg} has contrast ${cr.toFixed(2)}, needs 3`);
    assert.strictEqual(await page.getAttribute(`#ms-grid [data-mstyle="${id}"]`, 'aria-pressed'), 'true');
    assert.strictEqual(await S(() => JSON.parse(localStorage.getItem('datum.settings')).mapStyle), id, `${id}: saved`);
    if (id === 'night-run') assert.ok(L.caseBlur != null, 'night run: roads glow');
    if (id === '8-bit') assert.deepStrictEqual([L.roadCap, L.caseOp, L.aa], ['square', 0, false], '8-bit: square ends, no casings, hard edges');
    if (id === 'atlas-quest') assert.deepStrictEqual([L.cityCase, await S(() => __datum.map.getLayoutProperty('place-city', 'text-font'))], ['uppercase', ['Noto Sans Italic']]);
    if (id === 'tactical-hud') assert.deepStrictEqual([L.cityCase, L.caseOp, L.roadCap], ['uppercase', 0, 'round'], 'HUD: upper case, thin lines, the 8-bit caps undone');
    if (id !== 'night-run') assert.strictEqual(L.caseBlur, undefined, `${id}: no glow left from another style`);
  }
  // the app itself keeps its theme: only the map tokens change
  assert.strictEqual(await S(() => getComputedStyle(document.documentElement).getPropertyValue('--card').trim()), '#FBF8F2');

  // Back (Android) and Escape close the chooser
  assert.strictEqual(await S(() => window.datumBack()), true);
  assert.ok(await page.isHidden('#mstyle'));
  await S(() => document.getElementById('tstyle').click()); await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#mstyle'));

  // satellite and the world view still work under a style
  await S(() => document.getElementById('tsat').click());
  await page.waitForFunction(() => __datum.map.getLayer('satellite'));
  await S(() => document.getElementById('tsat').click());
  await S(() => __datum.showWorld()); await page.waitForTimeout(300); await S(() => __datum.hideWorld());

  // kept after a reload, painted from the start
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  const after = await look();
  assert.strictEqual(after.ms, 'tactical-hud');
  assert.strictEqual(after.bg, after.token);
  assert.strictEqual(after.cityCase, 'uppercase', 'layout from the first frame');
  assert.strictEqual(after.caseOp, 0);

  // Settings (desktop's way in) shows the same choices; Classic puts everything back
  await S(() => __datum.openSettings());
  assert.strictEqual(await page.$$eval('#settings .ms-opt', bs => bs.length), 6);
  assert.strictEqual(await page.getAttribute('#settings [data-mstyle="tactical-hud"]', 'aria-pressed'), 'true');
  await page.tap('#settings [data-mstyle="8-bit"]');
  await page.waitForFunction(() => document.documentElement.dataset.mapstyle === '8-bit');
  assert.strictEqual(await page.getAttribute('#settings [data-mstyle="8-bit"]', 'aria-pressed'), 'true', 'Settings redrawn');
  await page.tap('#settings [data-mstyle="classic"]');
  await page.waitForFunction(() => !document.documentElement.dataset.mapstyle);
  await page.waitForTimeout(150);
  const back = await look();
  assert.deepStrictEqual([back.bg, back.route, back.roadCap, back.cityCase, back.caseBlur, back.aa, back.caseOp], [classic.bg, classic.route, 'round', '', undefined, undefined, classic.caseOp], 'Classic restored');
  assert.strictEqual(await S(() => __datum.map.getLayoutProperty('place-city', 'text-font')[0]), 'case', 'original fonts back');
  // Classic still follows dark mode
  await page.tap('#settings [data-set="theme"][data-val="dark"]');
  await page.waitForTimeout(150);
  assert.strictEqual((await look()).bg, '#1A1813', 'dark map with Classic');
  // and a style ignores it
  await page.tap('#settings [data-mstyle="atlas-quest"]'); await page.waitForTimeout(150);
  assert.strictEqual((await look()).bg, '#E9D6A6', 'a style keeps its colours in dark mode');
  // reset all settings goes back to Classic
  await page.tap('#set-reset');
  await page.waitForFunction(() => !document.documentElement.dataset.mapstyle);
  assert.strictEqual(await S(() => __datum.SET.mapStyle), 'classic');

  assert.deepStrictEqual(errors, []);
  console.log('ok · map styles: chooser, five looks with clear routes, kept after reload, Settings, Classic, dark mode, reset');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

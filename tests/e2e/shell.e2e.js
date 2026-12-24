// Browser test: the phone shell — bottom navigation, the draggable bottom sheet, the Saved tab
// with lists and notes (kept across reloads and sent to the Android app), ideas and problems,
// the layers button, and the Back button chain the Android app relies on.
//   node tests/e2e/shell.e2e.js   (needs Playwright with Chromium)
// Served from a fake origin; every other host is blocked, so it runs offline.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { window.sent = []; window.opened = []; window.DatumApp = { postMessage: (m) => window.sent.push(JSON.parse(m)) }; window.open = (u) => { window.opened.push(u); return null; }; });
  await ctx.route('**/*', (rt) => { const u = new URL(rt.request().url());
    if (u.origin !== ORIGIN) return rt.abort();
    const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = (f, a) => page.evaluate(f, a);
  const boot = () => page.waitForFunction(() => window.__datum && window.__datum.S);
  await page.goto(ORIGIN + '/'); await boot();
  const snap = () => S(() => document.querySelector('#panel').dataset.snap);

  // bottom navigation replaces the in-panel tabs on a phone
  assert.strictEqual(await page.isVisible('#bnav'), true, 'bottom navigation shows on a phone');
  assert.strictEqual(await page.isVisible('#tab-search'), false, 'the panel tabs are hidden on a phone');
  await page.tap('#bn-saved'); assert.strictEqual(await S(() => __datum.S.tab), 'saved');
  assert.strictEqual(await snap(), 'half', 'opening a tab raises the sheet to half');
  await page.tap('#bn-saved'); assert.strictEqual(await snap(), 'full', 'tapping the open tab again raises it fully');

  // save two places, move one to another list with a note
  for (const [n, ll] of [['Rideau Centre', [-75.6918, 45.4256]], ['Parliament Hill', [-75.7009, 45.4236]]]) {
    await S(([n, ll]) => __datum.chooseHit({ src: 'tiles', kind: 'place', g: 'civic', name: n, ll, cat: 'Landmark' }), [n, ll]);
    await page.tap('#save');
  }
  assert.strictEqual(await page.isVisible('#save-list'), true, 'a saved place offers a list and a note');
  await page.selectOption('#save-list', 'Want to go');
  await page.fill('#save-note', 'Tours every hour'); await page.dispatchEvent('#save-note', 'change');
  const saved = await S(() => __datum.S.saved.map(x => [x.name, x.list, x.note || '']));
  assert.deepStrictEqual(saved, [['Parliament Hill', 'Want to go', 'Tours every hour'], ['Rideau Centre', 'Favourites', '']]);
  const toApp = await S(() => [...window.sent].reverse().find(m => m.places).places.saved.map(x => x.list));
  assert.deepStrictEqual(toApp, ['Want to go', 'Favourites'], 'the Android app gets the lists');

  // Saved tab: filter by list and by text
  await page.tap('#bn-saved');
  assert.strictEqual(await page.locator('.svitem').count(), 2);
  await page.tap('button[data-svl="Want to go"]'); assert.strictEqual(await page.locator('.svitem').count(), 1);
  await page.tap('button[data-svl="all"]'); await page.fill('#svq', 'tours');
  assert.strictEqual(await page.locator('.svitem').count(), 1, 'search finds the note');
  await page.fill('#svq', '');

  // kept across a reload
  await page.reload(); await boot();
  assert.deepStrictEqual(await S(() => [__datum.S.saved[0].list, __datum.S.saved[0].note, __datum.S.lists]), ['Want to go', 'Tours every hour', ['Favourites', 'Want to go']]);

  // ideas and problems: a prefilled GitHub issue, and a copy kept on this device
  await page.tap('#bn-saved'); await page.tap('button[data-fb="feature"]');
  assert.strictEqual(await page.isVisible('#fb'), true);
  await page.fill('#fb-title', 'Speed camera alerts'); await page.fill('#fb-body', 'Warn me before fixed cameras.');
  await page.tap('#fb-send');
  const url = new URL(await S(() => window.opened[0]));
  assert.strictEqual(url.origin + url.pathname, 'https://github.com/aaakaind/datum-maps/issues/new');
  assert.strictEqual(url.searchParams.get('title'), '[Feature request] Speed camera alerts');
  assert.ok(url.searchParams.get('body').startsWith('Warn me before fixed cameras.'));
  assert.ok(!/45\.4|75\.6|75\.7/.test(url.searchParams.get('body')), 'no location goes into the report');
  assert.strictEqual(await S(() => JSON.parse(localStorage.getItem('datum.feedback')).length), 1);

  // Back: dialog, then tab, then sheet, then nothing left (the app may leave)
  const back = () => S(() => window.datumBack());
  assert.strictEqual(await back(), true); assert.strictEqual(await page.isVisible('#fb'), false, 'Back closes the dialog');
  assert.strictEqual(await back(), true); assert.strictEqual(await S(() => __datum.S.tab), 'search', 'Back returns to Explore');
  assert.strictEqual(await snap(), 'peek');
  assert.strictEqual(await back(), false, 'with nothing open, Back is left to the app');
  await S(() => __datum.chooseHit({ src: 'tiles', kind: 'place', g: 'civic', name: 'Rideau Centre', ll: [-75.6918, 45.4256], cat: 'Landmark' }));
  assert.strictEqual(await back(), true); assert.strictEqual(await S(() => __datum.S.card), null, 'Back closes a place card');

  // layers: the extra map tools fold away behind one button
  assert.strictEqual(await page.isVisible('#t3d'), false);
  await page.tap('#tlayers'); assert.strictEqual(await page.isVisible('#t3d'), true);
  assert.strictEqual(await back(), true); assert.strictEqual(await page.isVisible('#t3d'), false, 'Back folds the tools away');

  // dragging the sheet's head up opens it fully, down closes it
  const h = await page.locator('#panel .panel-head').boundingBox(), x = h.x + h.width / 2;
  await page.mouse.move(x, h.y + 10); await page.mouse.down(); await page.mouse.move(x, h.y - 400, { steps: 8 }); await page.mouse.up();
  assert.strictEqual(await snap(), 'full', 'drag up');
  await page.waitForTimeout(400); // let the sheet finish moving
  const h2 = await page.locator('#panel .panel-head').boundingBox();
  await page.mouse.move(x, h2.y + 10); await page.mouse.down(); await page.mouse.move(x, h2.y + 700, { steps: 8 }); await page.mouse.up();
  assert.strictEqual(await snap(), 'peek', 'drag down');

  // the desktop layout keeps its tabs and has no bottom bar
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.strictEqual(await page.isVisible('#bnav'), false); assert.strictEqual(await page.isVisible('#tab-saved'), true);

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('shell.e2e: ok');
})().catch((e) => { console.error(e); process.exit(1); });

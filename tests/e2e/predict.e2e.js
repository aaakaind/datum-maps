// Browser test: type-ahead in the Find and directions fields, on a phone-sized page.
//   node tests/e2e/predict.e2e.js            (needs Playwright with Chromium)
//   SHOTS=dir node tests/e2e/predict.e2e.js  (also saves screenshots)
// The page is served from a fake origin; Photon search is mocked with a small gazetteer
// and a delay, and the map library is blocked so the test needs no network.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test', SHOTS = process.env.SHOTS;
const DELAY = 450; // ms per mocked search, so Enter can be pressed before results arrive

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PLACES = [ // [name, street, housenumber, city, lon, lat, type, osm_value]
  ['Bank Street', 'Bank Street', '', 'Ottawa', -75.6905, 45.4000, 'street', 'secondary'],
  ['123 Bank Street', 'Bank Street', '123', 'Ottawa', -75.6950, 45.4140, 'house', 'house'],
  ['Bankfield Road', 'Bankfield Road', '', 'Manotick', -75.7400, 45.2300, 'street', 'secondary'],
  ['Banff Avenue', 'Banff Avenue', '', 'Ottawa', -75.6640, 45.3930, 'street', 'residential'],
  ['Bank of Canada Museum', 'Wellington Street', '30', 'Ottawa', -75.7040, 45.4210, 'house', 'museum'],
  ['Elgin Street', 'Elgin Street', '', 'Ottawa', -75.6900, 45.4170, 'street', 'secondary'],
  ['Louvre Museum', 'Rue de Rivoli', '', 'Paris', 2.3376, 48.8606, 'house', 'museum'],
  ['Eiffel Tower', 'Avenue Gustave Eiffel', '5', 'Paris', 2.2945, 48.8584, 'house', 'attraction'],
];
function photon(q, limit) {
  const qs = norm(q).split(/[\s,]+/).filter(Boolean);
  const features = PLACES.filter(p => { const ws = norm([p[0], p[1], p[3]].join(' ')).split(/[\s,]+/); return qs.every(t => ws.some(w => w.startsWith(t))); })
    .slice(0, limit).map(([name, street, housenumber, city, lon, lat, type, osm_value]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { name: type === 'house' && !/\D/.test(name.split(' ')[0]) ? undefined : name, street, housenumber: housenumber || undefined, city, country: city === 'Paris' ? 'France' : 'Canada', type, osm_value, osm_key: 'place' } }));
  return { type: 'FeatureCollection', features };
}

(async () => {
  const browser = await chromium.launch(), calls = [];
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.route('**/*', async (rt) => {
    const u = new URL(rt.request().url());
    if (u.origin === ORIGIN) { const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); }
    if (u.hostname === 'photon.komoot.io' && u.pathname === '/api/') {
      calls.push(u.searchParams.get('q')); await new Promise(r => setTimeout(r, DELAY));
      return rt.fulfill({ contentType: 'application/json', body: JSON.stringify(photon(u.searchParams.get('q'), +u.searchParams.get('limit'))) });
    }
    return rt.abort();
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__datum && window.__datum.S);
  await page.evaluate(() => { window.S = window.__datum.S; window.render = window.__datum.render; });
  const shot = (name) => SHOTS ? page.screenshot({ path: path.join(SHOTS, name) }) : null;
  const ghost = (id) => page.evaluate((id) => { const b = document.getElementById(id).closest('.ta'); return b.querySelector('.gw').textContent; }, id);
  // results are in for exactly what the field holds now
  const settled = () => page.waitForFunction(() => !S.searching && (S.tab === 'search' ? S.hitsFor === S.q : S.suggestFor === S.draft));

  // 1. Find: a few suggestions pop up while typing, and the word is finished in grey
  await page.tap('#tb-q'); await page.evaluate(() => { window.qEl = document.getElementById('q'); });
  await page.keyboard.type('ban', { delay: 40 });
  assert.ok(await page.isVisible('#pop-q'), 'pop-up opens as soon as there is text');
  await settled();
  const r1 = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#pop-q [role=option] .nm')].map(x => x.textContent),
    words: [...document.querySelectorAll('#pop-q .word')].map(x => x.textContent), bold: document.querySelector('#pop-q [role=option] .nm b').textContent,
    full: !!document.querySelector('#qbelow .results'), same: document.getElementById('q') === window.qEl, expanded: window.qEl.getAttribute('aria-expanded') }));
  assert.ok(r1.rows.length >= 3 && r1.rows.length <= 5, `${r1.rows.length} rows pop up`);
  assert.strictEqual(r1.bold, 'Ban', 'the typed part is bold');
  assert.strictEqual(await ghost('q'), 'k', 'ban… finishes as Bank');
  assert.ok(r1.words.includes('Bank Street'), `word picks: ${r1.words}`);
  assert.strictEqual(r1.full, false, 'the long list waits until the pop-up closes');
  assert.strictEqual(r1.same, true, 'the input was not redrawn while typing');
  assert.strictEqual(r1.expanded, 'true');
  await shot('find-popup.png');

  // 2. Tab takes the word; after the space the next word is offered; → takes that too
  await page.keyboard.press('Tab');
  assert.strictEqual(await page.inputValue('#q'), 'Bank ');
  await settled();
  assert.strictEqual(await ghost('q'), 'Street', 'next word after "Bank "');
  await page.keyboard.press('ArrowRight');
  assert.strictEqual(await page.inputValue('#q'), 'Bank Street ');
  assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'q', 'focus stays in the field');

  // 3. the grey word only shows with the caret at the end
  await page.fill('#q', ''); await page.keyboard.type('elg', { delay: 30 }); await settled();
  assert.strictEqual(await ghost('q'), 'in');
  await page.keyboard.press('ArrowLeft');
  assert.strictEqual(await ghost('q'), '', 'hidden once the caret moves back');
  await page.keyboard.press('End'); await page.keyboard.press('Escape');
  assert.strictEqual(await ghost('q'), '', 'Escape hides the grey word');
  await page.keyboard.press('Escape');
  assert.ok(!(await page.isVisible('#pop-q')) && await page.isVisible('#qbelow .results'), 'second Escape closes the pop-up and shows the full list');

  // 4. arrow keys choose a row; Enter opens it
  await page.fill('#q', ''); await page.keyboard.type('bank', { delay: 30 }); await settled();
  const second = await page.evaluate(() => S.hits[1].name);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  assert.strictEqual(await page.evaluate(() => document.getElementById('q').getAttribute('aria-activedescendant')), 'pop-q-1');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => S.card);
  assert.strictEqual(await page.evaluate(() => S.card.name), second, 'the highlighted row opens');

  // 5. on a phone: tapping the grey word or a word pick takes it, and the field keeps focus
  await page.evaluate(() => { S.card = null; S.q = ''; S.tab = 'dirs'; S.from = null; S.to = null; render(); });
  await page.tap('#to'); await page.keyboard.type('elg', { delay: 30 }); await settled();
  assert.strictEqual(await ghost('to'), 'in');
  await page.evaluate(() => { window.blurs = 0; document.getElementById('to').addEventListener('blur', () => window.blurs++); });
  await page.tap('#to + .ghost .gw');
  assert.strictEqual(await page.inputValue('#to'), 'Elgin ');
  assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'to');
  assert.strictEqual(await page.evaluate(() => window.blurs), 0, 'the field never lost focus, so the phone keyboard stays up');
  await page.fill('#to', ''); await page.keyboard.type('banf', { delay: 30 }); await settled();
  await shot('dirs-popup.png');
  await page.tap('#pop-to .word');
  assert.strictEqual(await page.inputValue('#to'), 'Banff Avenue ');
  await settled();
  await page.tap('#pop-to [data-sug="0"]');
  await page.waitForFunction(() => S.to && S.to.label === 'Banff Avenue');

  // 6. Enter pressed before the results arrive takes what was typed, not a recent place
  await page.evaluate(() => { document.activeElement.blur(); S.activeField = null; S.to = { lon: 2.2945, lat: 48.8584, label: 'Eiffel Tower' }; S.recent.unshift({ name: 'Eiffel Tower', cat: 'Attraction', addr: 'Paris, France', ll: [2.2945, 48.8584], kind: 'place', g: 'rec' }); render(); });
  await page.tap('#from');
  assert.match(await page.textContent('#pop-from'), /Eiffel Tower/, 'recent places pop up in an empty field');
  await page.keyboard.type('louvre museum', { delay: 15 });
  assert.doesNotMatch(await page.textContent('#pop-from'), /Eiffel Tower/, 'a recent place that does not fit is dropped at once');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => S.from, null, { timeout: 5000 });
  assert.strictEqual(await page.evaluate(() => S.from.label), 'Louvre Museum');

  // 6b. even if a slow search left suggestions for older text in the list, Enter does not take them
  await page.evaluate(() => { S.from = null; S.activeField = 'from'; S.draft = 'louvre museum'; render(); const el = document.getElementById('from'); el.focus();
    S.suggest = [{ name: 'Eiffel Tower', sub: 'Attraction · Paris', ll: [2.2945, 48.8584], src: 'recent', g: 'rec', kind: 'place' }]; S.suggestFor = 'eiffel'; });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => S.from, null, { timeout: 5000 });
  assert.strictEqual(await page.evaluate(() => S.from.label), 'Louvre Museum', 'searched for the typed text instead');

  // 7. the pop-up shows in the collapsed phone sheet
  await page.evaluate(() => { S.tab = 'search'; S.q = ''; render(); document.getElementById('panel').classList.add('collapsed'); });
  await page.evaluate(() => document.getElementById('sheet').classList.remove('is-search')); await page.tap('#tb-q'); await page.keyboard.type('bank', { delay: 20 }); await settled();
  assert.ok(await page.isVisible('#pop-q [role=option]'), 'suggestions visible with the sheet collapsed');
  await shot('find-collapsed.png');

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  console.log(`ok · type-ahead: grey word, word picks, pop-up, arrows, early Enter · ${calls.length} searches (mocked)`);
})().catch(e => { console.error(e); process.exit(1); });

// Browser test of place details on the place card, for OpenStreetMap places found by search:
//   - one Overpass request for that object's tags, kept for the session
//   - "Open now · Closes 18:00" in the device's time, this week's hours, the public holiday note
//   - phone, website, wheelchair access, cuisine and an Edit on OpenStreetMap link
//   - the service busy (Try again), a place with no details, hours DATUM cannot read, and no request
//     for places that are not OpenStreetMap objects
//   - the About dialog lists the new services
//   node tests/e2e/details.e2e.js   (needs Playwright with Chromium)
// Served from a fake origin; Photon and Overpass are mocked (Overpass JSON as overpass-api.de returns
// it for `out tags`), the map library is blocked and the clock is fixed, so it runs offline.
'use strict';
const { chromium } = require('playwright');
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), ORIGIN = 'https://datum.test';

const PLACES = {
  lighthouse: { name: 'Lighthouse Café', osm_type: 'N', osm_id: 123, osm_key: 'amenity', osm_value: 'cafe', ll: [-75.70, 45.42],
    tags: { amenity: 'cafe', name: 'Lighthouse Café', opening_hours: 'Mo-Fr 08:00-18:00; Sa 09:00-14:00; Su off; PH off', phone: '+1 613 555 0100', website: 'https://lighthouse.example/menu', wheelchair: 'yes', cuisine: 'coffee_shop;breakfast' } },
  library: { name: 'Main Library', osm_type: 'W', osm_id: 456, osm_key: 'amenity', osm_value: 'library', ll: [-75.69, 45.41], tags: { amenity: 'library', name: 'Main Library' } },
  market: { name: 'Night Market', osm_type: 'R', osm_id: 789, osm_key: 'amenity', osm_value: 'marketplace', ll: [-75.68, 45.43], tags: { name: 'Night Market', opening_hours: 'Mo-Fr sunrise-sunset' } },
};
const TYPE = { N: 'node', W: 'way', R: 'relation' };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', timezoneId: 'America/Toronto' });
  const mock = { overpass: [], busy: 0 };
  await ctx.route('**/*', async (rt) => {
    const u = new URL(rt.request().url());
    if (u.origin === ORIGIN) { const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) && fs.statSync(f).isFile() ? rt.fulfill({ path: f }) : rt.fulfill({ status: 404, body: '' }); }
    if (u.hostname === 'photon.komoot.io') {
      const q = (u.searchParams.get('q') || '').toLowerCase(), p = Object.values(PLACES).find(x => x.name.toLowerCase().startsWith(q.split(' ')[0]));
      const features = p ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: p.ll }, properties: { name: p.name, osm_type: p.osm_type, osm_id: p.osm_id, osm_key: p.osm_key, osm_value: p.osm_value, city: 'Ottawa', country: 'Canada', type: 'house' } }] : [];
      return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features }) });
    }
    if (u.hostname === 'overpass-api.de' && u.pathname === '/api/interpreter') {
      const data = u.searchParams.get('data'); mock.overpass.push(data);
      if (mock.busy > 0) { mock.busy--; return rt.fulfill({ status: 429, contentType: 'text/plain', body: 'rate limited' }); }
      const m = /(node|way|relation)\((\d+)\)/.exec(data), p = Object.values(PLACES).find(x => TYPE[x.osm_type] === m[1] && String(x.osm_id) === m[2]);
      const elements = p ? [{ type: m[1], id: +m[2], tags: p.tags }] : [];
      return rt.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 0.6, generator: 'Overpass API 0.7.62', osm3s: { timestamp_osm_base: '2026-12-08T14:59:00Z', copyright: 'The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.' }, elements }) });
    }
    return rt.abort();
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-08T15:00:00Z')); // Tuesday 10:00 in Toronto
  const S = (f, a) => page.evaluate(f, a);
  await page.goto(ORIGIN + '/'); await page.waitForFunction(() => window.__datum && __datum.S);
  const open = async (q) => { await S(() => { __datum.S.card = null; __datum.S.tab = 'search'; __datum.render(); }); await page.fill('#q', q); await page.press('#q', 'Enter'); await page.waitForSelector('.card h2'); };
  const kv = () => page.$$eval('.card .kv dt', d => d.map(x => [x.textContent, x.nextElementSibling.innerText.replace(/\s+/g, ' ').trim()]));

  // an OpenStreetMap café: hours, contact and access
  await open('Lighthouse');
  assert.strictEqual(await page.textContent('.card h2'), 'Lighthouse Café');
  await page.waitForSelector('.hrs');
  assert.deepStrictEqual(mock.overpass, ['[out:json][timeout:10];node(123);out tags;'], 'one Overpass read for that node');
  const rows = Object.fromEntries(await kv());
  assert.match(rows.Hours, /^Open now · Closes 18:00 This week Public holidays may differ$/);
  assert.strictEqual(await page.getAttribute('.hrs', 'class'), 'hrs open');
  assert.match(rows.Phone, /^\+1 613 555 0100 ?Copy$/i); assert.strictEqual(await page.getAttribute('.kv a[href^="tel:"]', 'href'), 'tel:+16135550100');
  assert.strictEqual(rows.Web, 'lighthouse.example'); assert.strictEqual(rows.Cuisine, 'Coffee, Breakfast'); assert.strictEqual(rows.Access, 'Wheelchair: Accessible');
  assert.strictEqual(await page.getAttribute('.kv a:text("Edit on OpenStreetMap")', 'href'), 'https://www.openstreetmap.org/edit?node=123');
  await page.click('details.week summary');
  const week = await page.$$eval('details.week tr', r => r.map(x => [x.className, x.innerText.replace(/\s+/g, ' ')]));
  assert.deepStrictEqual(week[1], ['today', 'Tu 08:00–18:00']); assert.deepStrictEqual(week[6], ['', 'Su Closed']); assert.deepStrictEqual(week[5], ['', 'Sa 09:00–14:00']);

  { // no serious or critical accessibility problems (place card with details)
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const bad = await page.evaluate(async () => (await axe.run(document.querySelector('#panel'), { resultTypes: ['violations'] })).violations.filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => `${x.id}: ${x.help}`));
    assert.deepStrictEqual(bad, [], 'accessibility');
  }
  // later the same day it says when it opens again; Saturday afternoon, Monday
  await page.clock.setFixedTime(new Date('2026-12-08T23:30:00Z')); await S(() => __datum.render());
  assert.strictEqual(await page.textContent('.hrs'), 'Closed · Opens tomorrow 08:00');
  await page.clock.setFixedTime(new Date('2026-12-12T18:45:00Z')); await S(() => __datum.render());
  assert.strictEqual(await page.textContent('.hrs'), 'Open now · Closes 14:00 (soon)');
  await page.clock.setFixedTime(new Date('2026-12-12T20:00:00Z')); await S(() => __datum.render());
  assert.strictEqual(await page.textContent('.hrs'), 'Closed · Opens Monday 08:00');
  assert.strictEqual(await page.getAttribute('.hrs', 'class'), 'hrs closed');
  await page.clock.setFixedTime(new Date('2026-12-08T15:00:00Z'));

  // opened again: kept for the session, no new request
  await open('Lighthouse'); await page.waitForSelector('.hrs');
  assert.strictEqual(mock.overpass.length, 1, 'cached in memory');

  // the service is busy, then Try again; a place with no details offers to add them
  mock.busy = 1;
  await open('Main Library');
  await page.waitForSelector('button[data-detretry]');
  assert.match(await page.textContent('.card .kv'), /The place details service is busy\. Try again in a minute\./);
  await page.click('button[data-detretry]');
  await page.waitForSelector('.kv a:text("Add hours and details on OpenStreetMap")');
  assert.strictEqual(await page.getAttribute('.kv a:text("Add hours and details on OpenStreetMap")', 'href'), 'https://www.openstreetmap.org/edit?way=456');
  assert.deepStrictEqual(mock.overpass.slice(1), ['[out:json][timeout:10];way(456);out tags;', '[out:json][timeout:10];way(456);out tags;']);
  assert.strictEqual(await page.$('.hrs'), null);

  // hours DATUM cannot read are shown as written, not guessed
  await open('Night Market');
  await page.waitForSelector('.kv .mono:text("Mo-Fr sunrise-sunset")');
  assert.match(await page.textContent('.card .kv'), /as written in OpenStreetMap/);
  assert.strictEqual(await page.$('.hrs'), null);

  // a place that is not an OpenStreetMap object (from the map): no request
  const n = mock.overpass.length;
  await S(() => __datum.chooseHit({ src: 'tiles', kind: 'place', g: 'food', name: 'Corner Shop', ll: [-75.7, 45.4], cat: 'Shop' }));
  await page.waitForSelector('.card h2:text("Corner Shop")');
  assert.strictEqual(mock.overpass.length, n); assert.strictEqual(await page.$('.kv dt:text("Hours")'), null);

  // the About dialog says where these requests go
  const about = await S(() => document.body.innerHTML);
  assert.match(about, /Overpass API \(overpass-api\.de\)/); assert.match(about, /Transitous \(api\.transitous\.org\)/); assert.match(about, /trace_attributes/);

  await browser.close();
  if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
  console.log(`ok · place details: hours and status, week, contact, access, edit link, cache, busy service, no details, unreadable hours · ${mock.overpass.length} Overpass requests (mocked)`);
})().catch(e => { console.error(e); process.exit(1); });

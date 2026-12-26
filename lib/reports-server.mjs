// The DATUM road-reports server: drivers report police, crashes, hazards, jams, construction and
// closures; everyone nearby sees them. No accounts and no free text. See README › Road reports.
//
//   GET  /api/reports?tiles=10/x/y,10/x/y            -> {reports: [...]}       (active ones only)
//   POST /api/reports              {type, lon, lat, heading?}   -> {report}  (or {report, merged} if the
//                                                                  same thing was already reported here)
//   POST /api/reports/<id>/vote    {vote: 'up'|'gone'}         -> {report} | {removed: true}
//        (also /api/reports?id=<id>&action=vote, which is what vercel.json rewrites the path form to)
//   GET  /api/reports?sweep=1      daily clean-up (Vercel Cron), deletes expired data
//
// Writes need an `x-datum-install` header: a random id each install makes for itself (32 hex).
// It is never stored. The server keeps only HMAC(salt, utc-day + id), to count writes per install
// per day, and HMAC(salt, report id + id) on each report, so one install votes once per report.
// No IP address is read or stored.
//
// Storage is sharded by zoom-10 map tile (about 40 km across at the equator, less towards the
// poles), one JSON document per tile: `reports/t/<x>/<y>.json` = {v, reports: [...], hits: [...]}.
// Rate records: `reports/r/<hash>.json` = {c: [times], v: [times]}.
// `store` is {get(path) -> {text, etag} | null, put(path, text, {etag|create}), del(path),
// list(prefix) -> [{path, at}]}; put throws Conflict when the etag no longer matches.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const MIN = 60e3, H = 60 * MIN, D = 24 * H;
export const Z = 10;
// life: how long a fresh report (or a "still there") keeps it on the map; max: never longer than
// this after it was first reported.
export const TYPES = {
  police:       { life: 60 * MIN, max: 4 * H },
  jam:          { life: 45 * MIN, max: 3 * H },
  hazard:       { life: 2 * H,    max: 8 * H },
  crash:        { life: 3 * H,    max: 8 * H },
  construction: { life: 3 * D,    max: 14 * D },
  closure:      { life: 3 * D,    max: 14 * D },
};
export const LIMITS = {
  installReportsPerDay: 30, installReportsPerHour: 10, installVotesPerHour: 60,
  tileReportsPerHour: 40, tileVotesPerHour: 240, tileActive: 150,
  tilesPerGet: 40, bodyBytes: 512,
  mergeMetres: 150,           // the same type this close is the same report: counts as "still there"
  goneToRemove: 2,            // removed once at least this many say "not there" and they outnumber "still there"
  sweepRateAfter: 2 * D,      // rate records older than this are deleted
};
export class Conflict extends Error {}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-datum-install', 'access-control-max-age': '86400' };
const json = (status, body, cache = 'no-store') => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache, 'x-content-type-options': 'nosniff', ...CORS } });
const INSTALL = /^[0-9a-f]{32}$/, ID = /^(\d{1,4})-(\d{1,4})-([0-9a-z]{10})$/, TILE = /^10\/(\d{1,4})\/(\d{1,4})$/;
const N = 1 << Z, MAXLAT = 85.0511;

export function tileOf(lon, lat) {
  const x = Math.floor((lon + 180) / 360 * N), s = Math.sin(lat * Math.PI / 180);
  const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N);
  return { x: Math.min(N - 1, Math.max(0, x)), y: Math.min(N - 1, Math.max(0, y)) };
}
const tilePath = (x, y) => `reports/t/${x}/${y}.json`;
function metres(a, b) {
  const r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}
const recent = (list, now, span) => (list || []).filter(t => now - t < span);
// What clients see: never the hashes.
const pub = (r) => ({ id: r.id, type: r.type, lon: r.lon, lat: r.lat, heading: r.heading, at: r.at, exp: r.exp, up: r.up, gone: r.gone });
const alive = (now) => (r) => r.exp > now && TYPES[r.type];

async function readJSON(store, path) {
  const cur = await store.get(path);
  if (!cur) return { doc: null, etag: null };
  try { return { doc: JSON.parse(cur.text), etag: cur.etag }; } catch { return { doc: null, etag: cur.etag }; }
}
// Read, change, write with the etag; on a conflict read again and redo the change (3 tries).
// change(doc) returns {doc, out} or {out} with no doc to write nothing; doc === null deletes.
async function update(store, path, change) {
  for (let i = 0; ; i++) {
    const { doc, etag } = await readJSON(store, path);
    const res = await change(doc);
    if (!('doc' in res)) return res.out;
    try {
      if (res.doc === null) { if (etag) await store.del(path); }
      else await store.put(path, JSON.stringify(res.doc), etag ? { etag } : { create: true });
      return res.out;
    } catch (e) { if (!(e instanceof Conflict) || i >= 2) throw e; }
  }
}
const busy = () => json(503, { error: 'Reports are busy here right now, try again shortly' });

export async function handle(request, store, opts = {}) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!store) return json(503, { error: 'Road reports are not set up on this server yet' });
  const now = opts.now || Date.now(), salt = String(opts.salt || '');
  const url = new URL(request.url), q = url.searchParams;
  const hash = (s) => createHmac('sha256', salt).update(s).digest('hex').slice(0, 24);

  if (request.method === 'GET') {
    if (q.has('sweep')) {
      if (opts.cronSecret) { const a = Buffer.from(request.headers.get('authorization') || ''), b = Buffer.from(`Bearer ${opts.cronSecret}`); if (a.length !== b.length || !timingSafeEqual(a, b)) return json(401, { error: 'Not allowed' }); }
      return json(200, await sweep(store, now));
    }
    const keys = [...new Set((q.get('tiles') || '').split(',').filter(Boolean))];
    if (!keys.length || keys.length > LIMITS.tilesPerGet) return json(400, { error: `Ask for 1 to ${LIMITS.tilesPerGet} tiles as 10/x/y` });
    const tiles = [];
    for (const k of keys) { const m = TILE.exec(k); if (!m || +m[1] >= N || +m[2] >= N) return json(400, { error: 'Bad tile ' + k.slice(0, 20) }); tiles.push([+m[1], +m[2]]); }
    const docs = await Promise.all(tiles.map(([x, y]) => readJSON(store, tilePath(x, y))));
    const reports = docs.flatMap(d => (d.doc && d.doc.reports || []).filter(alive(now)).map(pub));
    // a short shared cache: many phones in one area ask for the same tiles
    return json(200, { reports, at: now }, 'public, max-age=0, s-maxage=15, stale-while-revalidate=30');
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' });

  const install = (request.headers.get('x-datum-install') || '').toLowerCase();
  if (!INSTALL.test(install)) return json(400, { error: 'Missing install id' });
  if (+(request.headers.get('content-length') || 0) > LIMITS.bodyBytes) return json(413, { error: 'Too much data' });
  const text = await request.text();
  if (text.length > LIMITS.bodyBytes) return json(413, { error: 'Too much data' });
  let body; try { body = JSON.parse(text); } catch { return json(400, { error: 'Not JSON' }); }
  if (!body || typeof body !== 'object') return json(400, { error: 'Not JSON' });

  // which action: /api/reports/<id>/vote, or ?id=<id>&action=vote
  const pm = /\/api\/reports\/([^/]+)\/vote\/?$/.exec(url.pathname);
  const voteId = pm ? decodeURIComponent(pm[1]) : q.get('action') === 'vote' ? q.get('id') || '' : null;
  const day = Math.floor(now / D), who = hash(`${day}:${install}`), ratePath = `reports/r/${who}.json`;

  // per-install limits (charged before the write, so retries count too)
  const charge = (kind) => update(store, ratePath, (doc) => {
    const r = { c: recent(doc && doc.c, now, D), v: recent(doc && doc.v, now, H) };
    if (kind === 'c' && (r.c.length >= LIMITS.installReportsPerDay || recent(r.c, now, H).length >= LIMITS.installReportsPerHour)) return { out: false };
    if (kind === 'v' && r.v.length >= LIMITS.installVotesPerHour) return { out: false };
    r[kind].push(now); return { doc: r, out: true };
  });

  if (voteId !== null) {
    const m = ID.exec(voteId); if (!m || +m[1] >= N || +m[2] >= N) return json(400, { error: 'Bad report id' });
    if (body.vote !== 'up' && body.vote !== 'gone') return json(400, { error: 'Expected {vote: "up" | "gone"}' });
    if (!(await charge('v'))) return json(429, { error: 'Too many votes from this device, try again later' });
    const mine = hash(`${voteId}:${install}`);
    try {
      const out = await update(store, tilePath(+m[1], +m[2]), (doc) => {
        const reports = (doc && doc.reports || []).filter(alive(now)), hits = doc ? recent(doc.hits, now, H) : [], vhits = doc ? recent(doc.vhits, now, H) : [];
        const r = reports.find(x => x.id === voteId);
        if (!r) return { out: json(404, { error: 'This report has ended' }) };
        if (vhits.length >= LIMITS.tileVotesPerHour) return { out: json(429, { error: 'Too many votes in this area, try again later' }) };
        if (r.by === mine && body.vote === 'gone') { // the reporter takes it back
          return { doc: { v: 1, reports: reports.filter(x => x !== r), hits, vhits }, out: json(200, { removed: true }) };
        }
        if (r.by === mine || (r.vh || []).includes(mine)) return { out: json(200, { report: pub(r), counted: false }) };
        r.vh = [...(r.vh || []), mine].slice(-200);
        vhits.push(now);
        if (body.vote === 'up') { r.up++; r.exp = Math.min(r.at + TYPES[r.type].max, Math.max(r.exp, now + TYPES[r.type].life)); }
        else r.gone++;
        const removed = body.vote === 'gone' && r.gone >= LIMITS.goneToRemove && r.gone > r.up;
        const next = removed ? reports.filter(x => x !== r) : reports;
        return { doc: { v: 1, reports: next, hits, vhits }, out: json(200, removed ? { removed: true } : { report: pub(r), counted: true }) };
      });
      return out;
    } catch (e) { if (e instanceof Conflict) return busy(); throw e; }
  }

  // a new report
  const { type } = body, lon = body.lon, lat = body.lat;
  if (!Object.prototype.hasOwnProperty.call(TYPES, type)) return json(400, { error: 'Unknown report type' });
  if (typeof lon !== 'number' || typeof lat !== 'number' || !isFinite(lon) || !isFinite(lat) || lon < -180 || lon > 180 || lat < -MAXLAT || lat > MAXLAT) return json(400, { error: 'Bad position' });
  let heading = null;
  if (body.heading != null) { if (typeof body.heading !== 'number' || !isFinite(body.heading) || body.heading < 0 || body.heading >= 360) return json(400, { error: 'Bad heading' }); heading = Math.round(body.heading) % 360; }
  if (!(await charge('c'))) return json(429, { error: 'Too many reports from this device, try again later' });
  const ll = [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5], { x, y } = tileOf(ll[0], ll[1]);
  try {
    return await update(store, tilePath(x, y), (doc) => {
      const reports = (doc && doc.reports || []).filter(alive(now)), hits = doc ? recent(doc.hits, now, H) : [], vhits = doc ? recent(doc.vhits, now, H) : [];
      const mine = (id) => hash(`${id}:${install}`);
      // already reported here (same type, close by, same direction): count it as "still there"
      const same = reports.find(r => r.type === type && metres([r.lon, r.lat], ll) < LIMITS.mergeMetres && (r.heading == null || heading == null || Math.abs(((r.heading - heading + 540) % 360) - 180) < 60));
      if (same) {
        const me = mine(same.id);
        if (same.by !== me && !(same.vh || []).includes(me)) {
          if (vhits.length >= LIMITS.tileVotesPerHour) return { out: json(429, { error: 'Too many reports in this area, try again later' }) };
          same.vh = [...(same.vh || []), me].slice(-200); same.up++; vhits.push(now);
          same.exp = Math.min(same.at + TYPES[type].max, Math.max(same.exp, now + TYPES[type].life));
        }
        return { doc: { v: 1, reports, hits, vhits }, out: json(200, { report: pub(same), merged: true }) };
      }
      if (hits.length >= LIMITS.tileReportsPerHour || reports.length >= LIMITS.tileActive) return { out: json(429, { error: 'Too many reports in this area, try again later' }) };
      const id = `${x}-${y}-${BigInt('0x' + randomBytes(7).toString('hex')).toString(36).padStart(10, '0').slice(-10)}`;
      const r = { id, type, lon: ll[0], lat: ll[1], heading, at: now, exp: now + TYPES[type].life, up: 0, gone: 0, by: mine(id), vh: [] };
      hits.push(now);
      return { doc: { v: 1, reports: [...reports, r], hits, vhits }, out: json(201, { report: pub(r) }) };
    });
  } catch (e) { if (e instanceof Conflict) return busy(); throw e; }
}

// Deletes what has ended: expired reports from tile documents (a document with none left goes),
// and rate records from before yesterday. Run daily by Vercel Cron (vercel.json), and from tests.
export async function sweep(store, now = Date.now()) {
  const out = { tiles: 0, removedReports: 0, deletedTiles: 0, deletedRates: 0 };
  if (!store.list) return out;
  for (const b of await store.list('reports/r/')) if (now - b.at > LIMITS.sweepRateAfter) { await store.del(b.path); out.deletedRates++; }
  for (const b of await store.list('reports/t/')) {
    out.tiles++;
    try {
      await update(store, b.path, (doc) => {
        const all = doc && doc.reports || [], keep = all.filter(alive(now));
        if (keep.length === all.length && doc) return { out: 0 };
        out.removedReports += all.length - keep.length;
        if (!keep.length) { out.deletedTiles++; return { doc: null, out: 0 }; }
        return { doc: { ...doc, reports: keep, hits: recent(doc.hits, now, H), vhits: recent(doc.vhits, now, H) }, out: 0 };
      });
    } catch (e) { if (!(e instanceof Conflict)) throw e; } // written meanwhile: that write pruned it
  }
  return out;
}

// An in-memory store with the same rules as the real one (tests and local runs).
export function memoryStore(clock = Date.now) {
  const m = new Map(); let n = 0;
  return {
    m,
    async get(p) { const v = m.get(p); return v ? { text: v.text, etag: v.etag } : null; },
    async put(p, text, o) { const cur = m.get(p); if (o.create ? cur : (!cur || cur.etag !== o.etag)) throw new Conflict(); m.set(p, { text, etag: 'e' + (++n), at: clock() }); },
    async del(p) { m.delete(p); },
    async list(prefix) { return [...m].filter(([p]) => p.startsWith(prefix)).map(([path, v]) => ({ path, at: v.at })); },
  };
}

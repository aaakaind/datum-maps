// DATUM · speed limits and lane hints for driving navigation on Valhalla routes.
// traceBody(coords) is the Valhalla trace_attributes request for a route's own shape (edge_walk,
// only the speed limit and where each edge starts and ends); limitsFrom(answer) turns the answer
// into stretches along the route ({ from, to } metres, kph); limitAt(stretches, metres) gives the
// posted limit there. lanes(maneuver.lanes) reads Valhalla's turn-lane bitmasks.
// Docs: https://valhalla.github.io/valhalla/api/map-matching/ (trace_attributes, edge.speed_limit)
// and the route API's "Turn Lanes" section (turn_lanes, directions/valid/active).
// Pure logic, no network. On-device routes carry no limits: the tiles have none.
(function (root) {
'use strict';
const RAD = Math.PI / 180, R = 6371008.8, KPH_PER_MPH = 1.609344;
function dist(a, b) { const t1 = a[1] * RAD, t2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD, h = Math.sin((t2 - t1) / 2) ** 2 + Math.cos(t1) * Math.cos(t2) * Math.sin(dl / 2) ** 2; return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))); }
function encode6(coords) {
  let out = '', pl = 0, pn = 0;
  const e = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lon, lat] of coords) { const a = Math.round(lat * 1e6), b = Math.round(lon * 1e6); out += e(a - pl) + e(b - pn); pl = a; pn = b; }
  return out;
}
function decode6(str) {
  const out = []; let i = 0, lat = 0, lon = 0; str = str || '';
  while (i < str.length) {
    for (const k of [0, 1]) { let b, s = 0, r = 0; do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20 && i <= str.length); const d = r & 1 ? ~(r >> 1) : r >> 1; if (k === 0) lat += d; else lon += d; }
    out.push([lon / 1e6, lat / 1e6]);
  }
  return out;
}
const MAX_POINTS = 12000;
/** Request body for POST {valhalla}/trace_attributes. The route's own shape, walked edge by edge. */
function traceBody(coords, costing) {
  const c = coords.length > MAX_POINTS ? coords.slice(0, MAX_POINTS) : coords;
  return { encoded_polyline: encode6(c), shape_match: 'edge_walk', costing: costing || 'auto', units: 'kilometers',
    filters: { attributes: ['edge.speed_limit', 'edge.begin_shape_index', 'edge.end_shape_index', 'shape'], action: 'include' } };
}
const limitOf = (v) => v === 'unlimited' || v === 255 ? 'none' : typeof v === 'number' && v > 0 && v < 250 ? v : null;
/** trace_attributes answer → [{ from, to, kph }] in metres along its shape (kph null where unknown, 'none' where unlimited). */
function limitsFrom(j, fallbackCoords) {
  if (!j || !Array.isArray(j.edges)) return [];
  const shape = j.shape ? decode6(j.shape) : (fallbackCoords || []);
  if (shape.length < 2) return [];
  const cum = [0]; for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + dist(shape[i - 1], shape[i]));
  const at = (i) => cum[Math.max(0, Math.min(cum.length - 1, i | 0))];
  const out = [];
  for (const e of j.edges) {
    if (e.begin_shape_index == null || e.end_shape_index == null) continue;
    const s = { from: at(e.begin_shape_index), to: at(e.end_shape_index), kph: limitOf(e.speed_limit) };
    const last = out[out.length - 1];
    if (last && last.kph === s.kph && Math.abs(last.to - s.from) < 1) last.to = s.to; else out.push(s);
  }
  return out;
}
/** Posted limit at a distance along the route: kph, 'none' (no limit), or null (not known). */
function limitAt(stretches, m) {
  if (!stretches || !stretches.length || !(m >= 0)) return null;
  let lo = 0, hi = stretches.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (stretches[mid].from <= m) lo = mid; else hi = mid - 1; }
  const s = stretches[lo]; return s.from <= m && m <= s.to + 5 ? s.kph : null;
}
/** The number on the sign: km/h, or mph rounded to the 5 mph steps signs use (OSM stores "30 mph", Valhalla gives it in km/h). */
function signValue(kph, imperial) {
  if (typeof kph !== 'number') return null;
  return imperial ? Math.round(kph / KPH_PER_MPH / 5) * 5 : Math.round(kph);
}
/** Too fast? Speed in m/s against the posted limit, with a margin of 5 km/h or 3 mph. */
function over(speedMs, kph, imperial) {
  if (typeof kph !== 'number' || !(speedMs > 0)) return false;
  const shown = imperial ? speedMs * 2.23694 : speedMs * 3.6, lim = signValue(kph, imperial);
  return shown > lim + (imperial ? 3 : 5);
}
// Valhalla lane bitmasks (route API, Turn Lanes)
const BITS = [[2, 'through'], [4, 'sharp left'], [8, 'left'], [16, 'slight left'], [32, 'slight right'], [64, 'right'], [128, 'sharp right'], [256, 'u-turn'], [512, 'merge left'], [1024, 'merge right']];
const ANGLE = { through: 0, 'sharp left': -135, left: -90, 'slight left': -45, 'slight right': 45, right: 90, 'sharp right': 135, 'u-turn': 180, 'merge left': -30, 'merge right': 30 };
const dirs = (mask) => BITS.filter(([b]) => mask & b).map(([, n]) => n);
/** maneuver.lanes → [{ dirs: ['left', 'through'], use: 'active'|'valid'|'', show: 'left' }] left to right; [] when none. */
function lanes(list) {
  if (!Array.isArray(list) || !list.length) return [];
  const out = list.map(l => {
    const ds = dirs(l.directions || 0), use = l.active ? 'active' : l.valid ? 'valid' : '';
    const pick = dirs(l.active || l.valid || 0)[0] || ds[0] || 'through';
    return { dirs: ds.length ? ds : ['through'], use, show: pick };
  });
  return out.some(l => l.use) ? out : [];
}

const api = { traceBody, limitsFrom, limitAt, signValue, over, lanes, ANGLE, encode6, decode6 };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).drive = api;
})(typeof self !== 'undefined' ? self : globalThis);

// DATUM · typical traffic: a time-of-week model, not a feed.
// Shared by the on-device router (in the worker) and the page. A route carries a
// "mix": its free-flow seconds split by road class and urban/rural, in driving
// order. From the mix the page can predict the trip at any departure time
// without routing again, which drives the "best time to leave" chart, and can
// put typical traffic on routes from Valhalla, which carry none.
(function (root) {
'use strict';

// Share of the worst-hour slowdown by time of week, in 15-minute bins.
const PROFILE = (() => {
  const p = new Float32Array(7 * 96), bump = (h, c, s) => Math.exp(-0.5 * ((h - c) / s) ** 2);
  for (let d = 0; d < 7; d++) for (let q = 0; q < 96; q++) {
    const h = q / 4; let v;
    if (d >= 1 && d <= 5) v = Math.max(bump(h, 8, 0.9), (d === 5 ? 1.05 : 1) * bump(h, 17.2, 1.25), (h > 9.5 && h < 15.5) ? 0.34 : 0, 0.3 * bump(h, 12.5, 2.5));
    else v = (d === 6 ? 0.42 : 0.3) * bump(h, 14, 3);
    p[d * 96 + q] = Math.min(1, v);
  }
  return p;
})();
// Worst-hour extra travel time by road class (graph.js CLS order), urban and rural.
const PEAK_URBAN = [0.6, 0.55, 0.5, 0.42, 0.3, 0.12, 0.05, 0, 0, 0, 0, 0, 0, 0, 0.08];
const PEAK_RURAL = [0.1, 0.08, 0.06, 0.04, 0.02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const BIN_MS = 900000;

const binOf = (localMs) => { const d = new Date(localMs); return d.getUTCDay() * 96 + d.getUTCHours() * 4 + (d.getUTCMinutes() / 15 | 0); };
/** Typical traffic factor (≥1) for a class at a local time. `localMs` = ms since epoch shifted to local solar time. */
function typicalFactor(cls, urban, localMs) { return 1 + (urban ? PEAK_URBAN[cls] : PEAK_RURAL[cls]) * PROFILE[binOf(localMs)]; }
function congestionLevel(localMs) { return PROFILE[binOf(localMs)]; }
/** Local solar time for a departure at a longitude: keeps the model honest far from the device's time zone. */
const localBase = (departMs, lon) => departMs + (lon / 15) * 3600000;

// ------------------------------------------------------------------ mixes
// mix = { segs: [bucket, freeSec, bucket, freeSec, …], fixed: sec, lon }
// bucket = class * 2 + (urban ? 1 : 0). `fixed` is time the model does not scale
// (turns, junctions, walking to the road, ferries).
function Mixer(lon) { this.segs = []; this.fixed = 0; this.lon = lon; }
Mixer.prototype.add = function (cls, urban, sec) {
  if (!(sec > 0)) return;
  const b = cls * 2 + (urban ? 1 : 0), s = this.segs, n = s.length;
  if (n && s[n - 2] === b) s[n - 1] += sec; else s.push(b, sec);
};
Mixer.prototype.done = function (totalFree) {
  let sum = 0; for (let i = 1; i < this.segs.length; i += 2) { this.segs[i] = Math.round(this.segs[i] * 10) / 10; sum += this.segs[i]; }
  if (totalFree != null) this.fixed = Math.max(0, totalFree - sum);
  return { segs: this.segs, fixed: Math.round(this.fixed * 10) / 10, lon: this.lon };
};

// Valhalla's public server returns no road classes, only each manoeuvre's length
// and time. Its free-flow speed is a fair proxy: guess the class from it.
function classFromKmh(kmh) { return kmh >= 95 ? 0 : kmh >= 75 ? 1 : kmh >= 55 ? 2 : kmh >= 42 ? 3 : kmh >= 32 ? 4 : 5; }
/** Mix from Valhalla manoeuvres: [{ length (km), time (s), type }] */
function mixFromManeuvers(maneuvers, lon) {
  const m = new Mixer(lon);
  for (const x of maneuvers) {
    const sec = x.time || 0, km = x.length || 0;
    if (x.type === 28 || x.type === 29 || x.travel_mode === 'ferry' || !km || !sec) { m.fixed += sec; continue; } // ferries and stops do not get rush hours
    const kmh = km / (sec / 3600);
    m.add(classFromKmh(kmh), kmh < 80, sec);
  }
  return m.done();
}
/** Join the mixes of consecutive legs; null if any leg has none. */
function joinMixes(list) {
  if (!list.length || list.some(x => !x)) return null;
  const out = new Mixer(list[0].lon);
  for (const x of list) { for (let i = 0; i < x.segs.length; i += 2) { const b = x.segs[i]; out.add(b >> 1, b & 1, x.segs[i + 1]); } out.fixed += x.fixed; }
  return out.done();
}

/** Predicted seconds for a mix leaving at `departMs` (epoch ms). Time advances along the route, as in the router. */
function predict(mix, departMs) {
  const base = localBase(departMs, mix.lon || 0), s = mix.segs;
  let el = 0;
  for (let i = 0; i < s.length; i += 2) {
    const b = s[i], f = typicalFactor(b >> 1, b & 1, base + el * 1000);
    el += s[i + 1] * f;
  }
  return el + mix.fixed;
}
function freeSeconds(mix) { let t = mix.fixed; for (let i = 1; i < mix.segs.length; i += 2) t += mix.segs[i]; return t; }

/**
 * Predicted trip time for departures around `atMs`, every `stepMin` minutes,
 * never before `nowMs`. Scaled so the slot holding `atMs` equals `calib` seconds
 * when given (the route's own figure), so the chart and the headline agree.
 * Returns { slots: [{ t, sec }], at: index of the slot holding atMs, best: index }.
 */
function departures(mix, atMs, nowMs, opts) {
  const o = opts || {}, step = (o.stepMin || 15) * 60000, count = o.count || 13, before = o.before != null ? o.before : 6;
  const floor = (t) => Math.floor(t / step) * step, first = Math.max(floor(nowMs), floor(atMs) - before * step);
  const k = o.calib ? o.calib / predict(mix, atMs) : 1;
  const slots = [];
  for (let i = 0; i < count; i++) { const t = Math.max(nowMs, first + i * step); slots.push({ t, sec: predict(mix, t) * k }); }
  let at = 0; for (let i = 0; i < slots.length; i++) if (slots[i].t <= atMs + 1000) at = i;
  let best = 0; for (let i = 1; i < slots.length; i++) if (slots[i].sec < slots[best].sec - 30) best = i;
  return { slots, at, best };
}

const api = { PROFILE, PEAK_URBAN, PEAK_RURAL, BIN_MS, typicalFactor, congestionLevel, localBase, Mixer, classFromKmh, mixFromManeuvers, joinMixes, predict, freeSeconds, departures };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).traffic = api;
})(typeof self !== 'undefined' ? self : globalThis);

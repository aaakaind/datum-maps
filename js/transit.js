// DATUM · public transit itineraries from a MOTIS 2 server (Transitous, or a self-hosted MOTIS).
// planURL(cfg, from, to, opts) builds the /plan request; parsePlan(json) turns the answer into
// itineraries with their legs (walks, rides with line names and colours, times, transfers) and the
// shape of each leg; toRoute(it) gives the route shape the page draws and lists.
// Pure logic: the page does the request. API: https://github.com/motis-project/motis (openapi.yaml).
(function (root) {
'use strict';
const RIDE_NAME = { BUS: 'Bus', COACH: 'Coach', TRAM: 'Tram', SUBWAY: 'Metro', METRO: 'Metro', SUBURBAN: 'Suburban rail', RAIL: 'Train', HIGHSPEED_RAIL: 'High-speed train',
  LONG_DISTANCE: 'Long-distance train', NIGHT_RAIL: 'Night train', REGIONAL_FAST_RAIL: 'Regional express', REGIONAL_RAIL: 'Regional train', FERRY: 'Ferry', AIRPLANE: 'Flight',
  FUNICULAR: 'Funicular', AERIAL_LIFT: 'Cable car', AREAL_LIFT: 'Cable car', CABLE_CAR: 'Cable car', ODM: 'On-demand', FLEX: 'On-demand', TRANSIT: 'Transit', OTHER: 'Transit' };
const STREET = new Set(['WALK', 'BIKE', 'RENTAL', 'CAR', 'CAR_PARKING', 'CAR_DROPOFF', 'HGV', 'RIDE_SHARING']);

/** Google encoded polyline at any precision (MOTIS gives it per leg: 6 for /api/v2+, 7 for /api/v1). → [[lon, lat]…] */
function decode(str, precision) {
  const f = Math.pow(10, precision || 6), out = []; let i = 0, lat = 0, lon = 0;
  str = str || '';
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, s = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20 && i <= str.length);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) lat += d; else lon += d;
    }
    out.push([lon / f, lat / f]);
  }
  return out;
}
/** The /plan request. cfg: { base, plan } from CONFIG.transit; opts: { time (ms), arriveBy, n }. */
function planURL(cfg, from, to, opts = {}) {
  const u = new URL(cfg.plan || '/api/v5/plan', cfg.base), q = u.searchParams;
  q.set('fromPlace', `${from.lat.toFixed(6)},${from.lon.toFixed(6)}`);
  q.set('toPlace', `${to.lat.toFixed(6)},${to.lon.toFixed(6)}`);
  if (opts.time) q.set('time', new Date(opts.time).toISOString());
  if (opts.arriveBy) q.set('arriveBy', 'true');
  q.set('numItineraries', String(opts.n || 5));
  q.set('detailedTransfers', 'true');
  return u.toString();
}
const hex = (c, dflt) => /^[0-9a-f]{6}$/i.test(c || '') ? '#' + c.toLowerCase() : dflt;
const ms = (t) => t ? Date.parse(t) : NaN;
const place = (p) => ({ name: p && p.name || '', lat: p && p.lat, lon: p && p.lon, track: p && (p.track || p.scheduledTrack) || '', stop: !!(p && p.stopId) });

function parseLeg(l) {
  const ride = !STREET.has(l.mode);
  const g = l.legGeometry || {}, coords = decode(g.points, g.precision);
  const from = place(l.from), to = place(l.to);
  if (!coords.length && from.lat != null) coords.push([from.lon, from.lat], [to.lon, to.lat]);
  const start = ms(l.startTime), end = ms(l.endTime), sStart = ms(l.scheduledStartTime);
  return {
    mode: l.mode, ride,
    kind: ride ? (RIDE_NAME[l.mode] || 'Transit') : l.mode === 'BIKE' ? 'Cycle' : l.mode === 'CAR' ? 'Drive' : 'Walk',
    name: ride ? (l.displayName || l.routeShortName || l.tripShortName || l.routeLongName || '') : '',
    long: ride ? (l.routeLongName || '') : '',
    color: ride ? hex(l.routeColor, null) : null, text: ride ? hex(l.routeTextColor, null) : null,
    headsign: l.headsign || (l.tripTo && l.tripTo.name) || '', agency: l.agencyName || '',
    from, to, start, end, seconds: l.duration != null ? l.duration : Math.round((end - start) / 1000),
    late: ride && l.realTime && Number.isFinite(sStart) ? Math.round((start - sStart) / 60000) : 0, live: !!l.realTime, cancelled: !!l.cancelled,
    dist: l.distance != null ? l.distance : lengthOf(coords), stops: ride && l.intermediateStops ? l.intermediateStops.length : 0, coords,
  };
}
const RAD = Math.PI / 180;
function lengthOf(c) { let m = 0; for (let i = 1; i < c.length; i++) { const a = c[i - 1], b = c[i], x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * RAD), y = b[1] - a[1]; m += Math.hypot(x, y) * 111320; } return m; }

function parseItinerary(it) {
  const legs = (it.legs || []).map(parseLeg).filter(l => !(l.ride === false && l.seconds < 20 && l.dist < 15 && it.legs.length > 1));
  const rides = legs.filter(l => l.ride);
  return {
    start: ms(it.startTime), end: ms(it.endTime), seconds: it.duration, transfers: it.transfers != null ? it.transfers : Math.max(0, rides.length - 1),
    walkM: legs.filter(l => !l.ride).reduce((a, l) => a + l.dist, 0), legs, rides: rides.length,
  };
}
/** MOTIS /plan answer → { itineraries: [...], direct: [...] } sorted by arrival; walk-only trips stay in `direct`. */
function parsePlan(j) {
  if (!j || !Array.isArray(j.itineraries)) return { itineraries: [], direct: [] };
  const its = j.itineraries.map(parseItinerary).filter(x => x.legs.length && Number.isFinite(x.start)).sort((a, b) => a.end - b.end || a.start - b.start);
  const direct = (j.direct || []).map(parseItinerary).filter(x => x.legs.length);
  return { itineraries: its, direct };
}
const fmtClock = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** One itinerary → the page's route shape: coords, steps (one per leg, then Arrive), distance, time. */
function toRoute(it, toLabel) {
  const coords = [], steps = [];
  for (const l of it.legs) {
    const base = coords.length ? coords.length - 1 : 0;
    coords.push(...(coords.length ? l.coords.slice(1) : l.coords));
    const at = l.coords[0];
    if (l.ride) steps.push({ turn: `${l.kind}${l.name ? ' ' + l.name : ''}`, text: `${fmtClock(l.start)} from ${l.from.name}${l.from.track ? ` (platform ${l.from.track})` : ''}${l.headsign ? ` toward ${l.headsign}` : ''} · ${l.stops + 1} stop${l.stops ? 's' : ''} to ${l.to.name}, arrive ${fmtClock(l.end)}`,
      name: l.name, len: l.dist, sec: l.seconds, at, ci: base, type: 'turn', mod: '', leg: l });
    else steps.push({ turn: l.kind, text: `to ${l.to.name || toLabel || 'your destination'}`, name: '', len: l.dist, sec: l.seconds, at, ci: base, type: 'depart', mod: '', leg: l });
  }
  const last = coords[coords.length - 1];
  steps.push({ turn: 'Arrive', text: `${toLabel || ''} at ${fmtClock(it.end)}`.trim(), name: '', len: 0, sec: 0, at: last, ci: Math.max(0, coords.length - 1), type: 'arrive', mod: '' });
  const dist = it.legs.reduce((a, l) => a + l.dist, 0);
  return { engine: 'transit', coords, steps, dist, seconds: it.seconds, via: it.legs.filter(l => l.ride).map(l => l.name || l.kind).join(' › '), it };
}

const api = { decode, planURL, parsePlan, parseItinerary, toRoute, RIDE_NAME };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).transit = api;
})(typeof self !== 'undefined' ? self : globalThis);

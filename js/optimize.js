// DATUM · stop order. Given travel times between every pair of points, find the
// quickest order to visit the stops between a fixed start and a fixed end.
// Up to 8 stops it tries every order (8! = 40,320), so the answer is exact;
// past that it uses nearest-neighbour then 2-opt, which is close but not proven.
(function (root) {
'use strict';

/**
 * cost: square matrix, cost[i][j] = seconds from point i to point j. Point 0 is
 * the start, point n-1 the end, the rest are stops. Missing pairs are Infinity.
 * Returns { order: stop indices (1..n-2) in visiting order, cost, given } where
 * `given` is the cost of the order as entered.
 */
function bestOrder(cost) {
  const n = cost.length, stops = []; for (let i = 1; i < n - 1; i++) stops.push(i);
  const total = (ord) => { let t = 0, prev = 0; for (const s of ord) { t += cost[prev][s]; prev = s; } return t + cost[prev][n - 1]; };
  const given = total(stops);
  if (stops.length < 2) return { order: stops, cost: given, given, exact: true };
  if (stops.length <= 8) {
    // depth-first over permutations with pruning on the partial cost
    let best = stops.slice(), bestCost = given;
    const used = new Uint8Array(n), path = [];
    const go = (prev, acc) => {
      if (acc >= bestCost) return;
      if (path.length === stops.length) { const t = acc + cost[prev][n - 1]; if (t < bestCost) { bestCost = t; best = path.slice(); } return; }
      for (const s of stops) if (!used[s]) { used[s] = 1; path.push(s); go(s, acc + cost[prev][s]); path.pop(); used[s] = 0; }
    };
    go(0, 0);
    return { order: best, cost: bestCost, given, exact: true };
  }
  // nearest neighbour from the start
  const left = new Set(stops), ord = []; let prev = 0;
  while (left.size) { let nx = -1, c = Infinity; for (const s of left) if (cost[prev][s] < c) { c = cost[prev][s]; nx = s; } if (nx < 0) nx = left.values().next().value; ord.push(nx); left.delete(nx); prev = nx; }
  // 2-opt: reverse a stretch while it helps (costs may be asymmetric, so compare whole tours)
  let cur = total(ord), improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < ord.length - 1; i++) for (let j = i + 1; j < ord.length; j++) {
      const cand = ord.slice(0, i).concat(ord.slice(i, j + 1).reverse(), ord.slice(j + 1)), t = total(cand);
      if (t < cur - 1e-6) { ord.splice(0, ord.length, ...cand); cur = t; improved = true; }
    }
  }
  return cur < given ? { order: ord, cost: cur, given, exact: false } : { order: stops, cost: given, given, exact: false };
}

/** Straight-line fallback: great-circle metres × detour / speed. points: [{lon, lat}] */
function straightMatrix(points, kmh, detour) {
  const R = 6371008.8, rad = Math.PI / 180, ms = (kmh || 40) / 3.6, k = detour || 1.3;
  return points.map(a => points.map(b => {
    const t1 = a.lat * rad, t2 = b.lat * rad, h = Math.sin((t2 - t1) / 2) ** 2 + Math.cos(t1) * Math.cos(t2) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * k / ms;
  }));
}

const api = { bestOrder, straightMatrix };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).optimize = api;
})(typeof self !== 'undefined' ? self : globalThis);

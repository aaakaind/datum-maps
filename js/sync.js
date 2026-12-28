// DATUM sync: Home, Work, saved places and trip history across your devices, end-to-end encrypted.
//
// A "sync key" (128 random bits, shown as 26 letters and digits) is the account: there is no
// email or password. From it each device derives, with HKDF-SHA-256:
//   id     where the data lives on the server (it cannot be turned back into the key)
//   write  proof that may replace that data (the server keeps only its SHA-256)
//   enc    the AES-256-GCM key the data is locked with before it leaves the device
// The server stores {data: base64(iv | ciphertext), rev}. It never sees the key, the place
// names or the coordinates. Lose every device and the key, and the data cannot be recovered.
(function (root) {
'use strict';
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O, U
const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => (root.crypto || globalThis.crypto).subtle;

// ---- the key
function newKey() { const b = new Uint8Array(16); (root.crypto || globalThis.crypto).getRandomValues(b); return encodeKey(b); }
function encodeKey(bytes) {
  let bits = 0, val = 0, out = '';
  for (const x of bytes) { val = (val << 8) | x; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
// Accepts what a person might type: lower case, spaces, dashes, O for 0, I or L for 1.
function parseKey(text) {
  const s = String(text || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 26 || [...s].some(c => !B32.includes(c))) return null;
  let bits = 0, val = 0; const out = [];
  for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return out.length === 16 && (val & ((1 << bits) - 1)) === 0 ? new Uint8Array(out) : null;
}
const groupKey = (k) => k.replace(/(.{5})(?=.)/g, '$1-'); // ABCDE-FGHIJ-…

const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function derive(key) {
  const raw = typeof key === 'string' ? parseKey(key) : key;
  if (!raw) throw new Error('Not a sync key');
  const base = await subtle().importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const p = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('datum-sync-v1'), info: te.encode(info) });
  const [id, write] = await Promise.all([subtle().deriveBits(p('id'), base, 256), subtle().deriveBits(p('write'), base, 256)]);
  const enc = await subtle().deriveKey(p('enc'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { id: hex(id), write: hex(write), enc };
}
async function seal(k, obj) {
  const iv = new Uint8Array(12); (root.crypto || globalThis.crypto).getRandomValues(iv);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(k.id) }, k.enc, te.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return b64(out);
}
async function open(k, data) {
  const u = unb64(data);
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(k.id) }, k.enc, u.subarray(12));
  return JSON.parse(td.decode(pt));
}

// ---- merging two copies
// Saved places carry `at` (when saved). Removing one leaves a tombstone {key: time} so another
// device does not bring it back; a place saved again after that time wins. Home and Work go by
// the time each was last set or removed. Trips: the union, newest first.
const placeKey = (c) => `${(+c.ll[0]).toFixed(5)},${(+c.ll[1]).toFixed(5)}`;
const TOMB_DAYS = 120, MAX_SAVED = 200, MAX_TRIPS = 30;
function empty() { return { v: 1, saved: [], home: null, work: null, parked: null, profile: null, stamp: { home: 0, work: 0, parked: 0, profile: 0 }, tomb: {}, trips: [] }; }
function merge(a, b, tripKey, now = Date.now()) {
  a = Object.assign(empty(), a); b = Object.assign(empty(), b);
  const out = empty();
  const cut = now - TOMB_DAYS * 864e5;
  for (const t of [a.tomb, b.tomb]) for (const [k, v] of Object.entries(t || {})) if (v > cut && v > (out.tomb[k] || 0)) out.tomb[k] = v;
  const byKey = new Map();
  for (const x of [...(a.saved || []), ...(b.saved || [])]) {
    if (!x || !Array.isArray(x.ll)) continue;
    const k = placeKey(x), cur = byKey.get(k);
    const t = (o) => Math.max(o.at || 0, o.ed || 0); // ed: when its list or note last changed
    if (!cur || t(x) > t(cur)) byKey.set(k, x);
  }
  out.saved = [...byKey.values()].filter(x => (x.at || 0) > (out.tomb[placeKey(x)] || 0))
    .sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, MAX_SAVED);
  for (const w of ['home', 'work', 'parked', 'profile']) {
    const sa = (a.stamp || {})[w] || 0, sb = (b.stamp || {})[w] || 0;
    const win = sb > sa ? b : a; out[w] = win[w] || null; out.stamp[w] = Math.max(sa, sb);
  }
  const trips = new Map();
  for (const t of [...(a.trips || []), ...(b.trips || [])]) {
    if (!t || !t.from || !t.to) continue;
    const k = tripKey(t), cur = trips.get(k);
    if (!cur || (t.at || 0) > (cur.at || 0)) trips.set(k, cur && cur.done && !t.done ? { ...t, done: cur.done } : t);
  }
  out.trips = [...trips.values()].sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, MAX_TRIPS);
  return out;
}
// Same content, ignoring order of keys: decides whether an upload is needed.
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
function canon(v) { return Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => (o[k] = canon(v[k]), o), {}) : v; }

// ---- talking to the server
// get(): the merged copy on the server (or null) and its revision. put(): upload over `rev`;
// a 409 means another device got there first, and the caller merges again.
function client(endpoint, fetchFn) {
  const f = fetchFn || ((...a) => (root.fetch || globalThis.fetch)(...a));
  const url = (k) => `${endpoint}?id=${k.id}`;
  const fail = async (res) => { let m = ''; try { m = (await res.json()).error || ''; } catch {} const e = new Error(m || `Sync server returned ${res.status}`); e.status = res.status; return e; };
  return {
    async get(k) {
      const res = await f(url(k), { cache: 'no-store' });
      if (res.status === 404) return { doc: null, rev: 0 };
      if (!res.ok) throw await fail(res);
      const j = await res.json(); return { doc: await open(k, j.data), rev: j.rev };
    },
    async put(k, doc, rev) {
      const res = await f(url(k), { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${k.write}` }, body: JSON.stringify({ data: await seal(k, doc), rev }) });
      if (!res.ok) throw await fail(res);
      return (await res.json()).rev;
    },
    async remove(k) {
      const res = await f(url(k), { method: 'DELETE', headers: { authorization: `Bearer ${k.write}` } });
      if (!res.ok && res.status !== 404) throw await fail(res);
    },
  };
}
// One round: fetch, merge with what this device has, upload if anything is new. Retries once on a conflict.
async function syncOnce(c, k, local, tripKey) {
  for (let i = 0; i < 3; i++) {
    const { doc, rev } = await c.get(k);
    const merged = merge(local, doc || empty(), tripKey);
    if (doc && same(merged, merge(doc, empty(), tripKey))) return { doc: merged, rev, uploaded: false };
    try { return { doc: merged, rev: await c.put(k, merged, rev), uploaded: true }; }
    catch (e) { if (e.status !== 409) throw e; }
  }
  throw new Error('Another device kept changing the data; try again');
}

const api = { newKey, parseKey, encodeKey, groupKey, derive, seal, open, merge, empty, same, placeKey, client, syncOnce };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).sync = api;
})(typeof self !== 'undefined' ? self : globalThis);

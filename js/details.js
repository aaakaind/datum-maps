// DATUM · place details from OpenStreetMap tags: opening hours, phone, website, wheelchair
// access, cuisine, and links to view and edit the object on openstreetmap.org.
// ref(osmURL or Photon properties) names the object; query(ref) is the Overpass QL that reads
// its tags; fromOverpass(answer, ref) picks them out. Pure logic: the page does the request.
(function (root) {
'use strict';
const TYPES = { N: 'node', W: 'way', R: 'relation', node: 'node', way: 'way', relation: 'relation' };
/** { type: 'node'|'way'|'relation', id } from Photon's osm_type/osm_id or an openstreetmap.org link; null if neither. */
function ref(x) {
  if (!x) return null;
  if (typeof x === 'string') { const m = /openstreetmap\.org\/(node|way|relation)\/(\d+)/.exec(x); return m ? { type: m[1], id: m[2] } : null; }
  const t = TYPES[x.osm_type], id = String(x.osm_id || '');
  return t && /^\d+$/.test(id) ? { type: t, id } : null;
}
const key = (r) => `${r.type}/${r.id}`;
/** Overpass QL for one object's tags. */
const query = (r) => `[out:json][timeout:10];${r.type}(${r.id});out tags;`;
const CUISINE = { coffee_shop: 'Coffee', ice_cream: 'Ice cream', fish_and_chips: 'Fish and chips', bubble_tea: 'Bubble tea' };
const pretty = (s) => CUISINE[s] || s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const web = (u) => { u = String(u || '').trim(); if (!u) return ''; if (!/^https?:\/\//i.test(u)) u = 'https://' + u.replace(/^\/+/, ''); try { return new URL(u).href; } catch { return ''; } };
/** Tags → the fields a place card shows. */
function fromTags(t, r) {
  t = t || {};
  const phone = (t.phone || t['contact:phone'] || t['contact:mobile'] || '').split(';')[0].trim();
  const wc = t.wheelchair, cuisine = (t.cuisine || '').split(/[;,]/).map(s => s.trim()).filter(Boolean).map(pretty);
  return {
    hours: (t.opening_hours || '').trim(),
    phone, web: web((t.website || t['contact:website'] || t.url || '').split(';')[0]),
    wheelchair: wc === 'yes' ? 'Accessible' : wc === 'limited' ? 'Partly accessible' : wc === 'no' ? 'Not accessible' : wc === 'designated' ? 'Accessible (designated)' : '',
    cuisine: cuisine.join(', '),
    view: r ? `https://www.openstreetmap.org/${r.type}/${r.id}` : '', edit: r ? `https://www.openstreetmap.org/edit?${r.type}=${r.id}` : '',
  };
}
/** Overpass answer → fields, or null when the object is not in the answer. */
function fromOverpass(j, r) {
  const el = j && Array.isArray(j.elements) ? j.elements.find(e => e.type === r.type && String(e.id) === String(r.id)) : null;
  return el ? fromTags(el.tags, r) : null;
}
const api = { ref, key, query, fromTags, fromOverpass };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).details = api;
})(typeof self !== 'undefined' ? self : globalThis);

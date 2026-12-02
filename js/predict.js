// DATUM · type-ahead for address and place fields.
// complete(typed, sources) finishes the word being typed (the page shows the rest of the
// word greyed inside the field) and offers up to three whole words or street names to tap.
// After a space it can offer the next word, so "123 Bank " suggests "Street".
// Words come only from what the page passes in: the suggestions on screen, saved and
// recent places, places and streets on this device, places seen earlier in the session
// and a short list of street words. Nothing here touches the network.
(function (root) {
'use strict';
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`]/g, "'");
const SPLIT = /[\s,;]+/;
const TRIM = /^[("'«]+|[)"'».:!?]+$/g;
// Street types and compass words, English and French: these finish the word after a street name.
const STREET_WORDS = ['Street', 'Avenue', 'Road', 'Drive', 'Boulevard', 'Crescent', 'Court', 'Lane', 'Place', 'Parkway', 'Highway',
  'Terrace', 'Square', 'Circle', 'Trail', 'Way', 'Gate', 'Grove', 'Heights', 'Private', 'Row', 'Rue', 'Chemin', 'Route', 'Montée',
  'Promenade', 'Allée', 'North', 'South', 'East', 'West', 'Nord', 'Sud', 'Est', 'Ouest'];
const TYPE = new Set(STREET_WORDS.map(norm));
const ABBR = { st: 'street', ave: 'avenue', av: 'avenue', rd: 'road', dr: 'drive', blvd: 'boulevard', boul: 'boulevard', cres: 'crescent', pl: 'place',
  ln: 'lane', pkwy: 'parkway', ct: 'court', crt: 'court', terr: 'terrace', hwy: 'highway', sq: 'square', ch: 'chemin', n: 'north', s: 'south', e: 'east', w: 'west' };
const NUM = /^\d+[a-z]?$/i; // house and unit numbers are never predicted
const full = (n) => ABBR[n] || n;

function tokens(text) {
  const out = [];
  for (let raw of String(text || '').normalize('NFC').split(SPLIT)) {
    raw = raw.replace(TRIM, ''); if (raw) out.push({ raw, n: norm(raw) });
  }
  return out;
}

/** Texts to predict from, each with a weight. With a limit, the oldest text goes first. */
function Lexicon(limit) { this.entries = []; this.limit = limit || 0; this.byText = new Map(); }
Lexicon.prototype.add = function (text, w) {
  const k = String(text || '').trim(); if (!k) return this;
  const had = this.byText.get(k);
  if (had) { had.w = Math.max(had.w, w); return this; }
  const e = { k, t: tokens(k), w }; this.byText.set(k, e); this.entries.push(e);
  if (this.limit && this.entries.length > this.limit) this.byText.delete(this.entries.shift().k);
  return this;
};
Lexicon.from = (list) => { const L = new Lexicon(); for (const [text, w] of list) L.add(text, w); return L; };
const STREET = Lexicon.from(STREET_WORDS.map(w => [w, 4]));

/** Split typed text into what stays (prefix) and the word being typed (partial). */
function split(typed) {
  const s = String(typed || ''), partial = s.match(/[^\s,;]*$/)[0];
  return { prefix: s.slice(0, s.length - partial.length), partial };
}

/**
 * Best way to finish the word being typed.
 * Returns null, or { prefix, partial, word, rest, alts: [{ word, phrase }] }:
 * rest is the greyed text to show after the caret ('' when the typed word is already
 * a whole word); alts are up to `max` picks, a word with its street type when it has one.
 */
function complete(typed, sources, max = 3) {
  const { prefix, partial } = split(typed), pn = norm(partial);
  if (NUM.test(partial)) return null;
  // the words before it, without house numbers (any street can follow a number)
  const before = tokens(prefix).filter(t => !NUM.test(t.raw)).map(t => full(t.n)), p1 = before[before.length - 1], p2 = before[before.length - 2];
  if (!pn && !p1) return null;
  const found = new Map(); let exact = -Infinity;
  for (const src of [...sources, STREET]) for (const e of src.entries) {
    const t = e.t;
    for (let j = 0; j < t.length; j++) {
      const tok = t[j];
      if (!tok.n.startsWith(pn) || NUM.test(tok.raw)) continue;
      let ctx = 0;
      if (p1 && j > 0 && full(t[j - 1].n) === p1) { ctx = 1; if (p2 && j > 1 && full(t[j - 2].n) === p2) ctx = 2; }
      if (!ctx && (pn.length < 2 || TYPE.has(tok.n) && e.w <= 4 && !p1)) continue; // street words only finish a street name
      const sc = e.w + ctx * 20 + (j === 0 ? 3 : 0);
      if (tok.n === pn) { exact = Math.max(exact, sc); continue; }
      // the typed letters must line up with the word's own letters to show the rest of it
      if (norm(tok.raw.slice(0, partial.length)) !== pn) continue;
      const nx = t[j + 1], phrase = nx && TYPE.has(nx.n) && !TYPE.has(tok.n) ? tok.raw + ' ' + nx.raw : tok.raw;
      const cur = found.get(tok.n);
      if (!cur) found.set(tok.n, { word: tok.raw, phrase, sc, n: 1, ctx });
      else { cur.n++; cur.ctx = Math.max(cur.ctx, ctx); if (sc > cur.sc) Object.assign(cur, { word: tok.raw, phrase, sc }); }
    }
  }
  if (!found.size) return null;
  let list = [...found.values()].map(x => ({ ...x, sc: x.sc + Math.min(6, (x.n - 1) * 1.5) }))
    .sort((a, b) => b.sc - a.sc || a.word.length - b.word.length);
  // When some words follow on from the words already typed, offer only those.
  if (list.some(x => x.ctx)) list = list.filter(x => x.ctx);
  const top = list[0];
  // A whole word that was typed stays as typed unless a longer word is clearly more likely.
  const rest = pn && exact > top.sc - 4 ? '' : top.word.slice(partial.length);
  return { prefix, partial, word: top.word, rest, alts: list.slice(0, max).map(x => ({ word: x.word, phrase: x.phrase })) };
}

/** The field's new text once a word or phrase is taken: the typed word is replaced, then a space. */
const accept = (typed, word) => split(typed).prefix + word + ' ';

/** Does every typed word start a word of `text`? Used to drop suggestions that no longer fit. */
const WORDS = /[\s,;\-/.()]+/;
function matches(text, typed) {
  const qs = norm(typed).split(WORDS).filter(Boolean); if (!qs.length) return true;
  const ws = norm(text).split(WORDS).filter(Boolean);
  return qs.every(q => ws.some(w => w.startsWith(q) || (ABBR[q] && w.startsWith(ABBR[q]))));
}

const api = { Lexicon, complete, accept, matches, split, norm, STREET_WORDS };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).predict = api;
})(typeof self !== 'undefined' ? self : globalThis);

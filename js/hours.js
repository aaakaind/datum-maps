// DATUM · OpenStreetMap opening_hours, the common part of the syntax.
// parse('Mo-Fr 09:00-17:00; Sa 10:00-14:00; Su off') reads the value once; status(parsed, date)
// says whether the place is open at that local time, when it closes or opens next.
// Supported: "24/7"; rules separated by ";"; weekdays (Mo..Su), ranges ("Mo-Fr", wrapping
// "Fr-Mo") and lists ("Mo,We,Fr"); one or more time ranges ("09:00-12:00,13:00-17:00");
// overnight ranges ("22:00-02:00", "18:00-26:00") that run into the next day (and from
// Sunday into Monday); "off" / "closed"; a rule with days and no times means all day; a later
// rule replaces earlier ones for its days, as in OSM.
// Public and school holidays ("PH", "SH") are left out: the result says so (holidays: true),
// and the page shows a note. Anything else (months, dates, weeks, sunrise, comments, "+",
// fallback rules) makes the value "unsure": the page then shows the raw text, not a guess.
// Pure logic, no network.
(function (root) {
'use strict';
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const DAY = 1440, WEEK = 7 * DAY;
const TIME = /^(\d{1,2}):(\d{2})$/;

function parseTime(s) {
  const m = TIME.exec(s); if (!m) return null;
  const h = +m[1], mi = +m[2]; if (mi > 59 || h > 48) return null;
  return h * 60 + mi;
}
// "Mo-Fr,Su" → [0,1,2,3,4,6]; null if any part is not a weekday (PH and SH are dropped, noted).
function parseDays(s, note) {
  const out = new Set();
  for (const part of s.split(',')) {
    if (part === 'PH' || part === 'SH') { note.holidays = true; continue; }
    const m = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/.exec(part); if (!m) return null;
    const a = DAYS.indexOf(m[1]), b = m[2] ? DAYS.indexOf(m[2]) : a;
    for (let d = a; ; d = (d + 1) % 7) { out.add(d); if (d === b) break; }
  }
  return [...out];
}
// "09:00-12:00,13:00-17:00" → [[540,720],[780,1020]]; an end before the start runs past midnight.
function parseTimes(s) {
  const out = [];
  for (const part of s.split(',')) {
    const m = /^([^-]+)-([^-]+)$/.exec(part); if (!m) return null;
    const a = parseTime(m[1]); let b = parseTime(m[2]);
    if (a == null || b == null || a >= DAY) return null;
    if (b <= a) b += DAY;
    if (b - a > DAY) return null;
    out.push([a, b]);
  }
  return out;
}
const titleDay = (t) => t.replace(/\b(mo|tu|we|th|fr|sa|su|ph|sh)\b/gi, (x) => /^(ph|sh)$/i.test(x) ? x.toUpperCase() : x[0].toUpperCase() + x[1].toLowerCase());

/** Read an opening_hours value. Returns { days: [[ [start,end] ... ] x7], always, holidays, unsure, raw } or null. */
function parse(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  const res = { raw: text, days: DAYS.map(() => []), always: false, holidays: false, unsure: false };
  if (/^24\/7$/.test(text)) { res.days = DAYS.map(() => [[0, DAY]]); res.always = true; return res; }
  if (/"|\|\||\+|sunrise|sunset|dawn|dusk|week|\d{4}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|easter|\[/i.test(text)) { res.unsure = true; return res; }
  const rules = text.split(';').map(r => r.trim()).filter(Boolean);
  if (!rules.length) return null;
  for (const rule0 of rules) {
    // tidy spacing: "Mo - Fr 9:00 - 17:00" and "Mo-Fr 09:00-12:00, 13:00-17:00"
    const rule = titleDay(rule0).replace(/\s*-\s*/g, '-').replace(/\s*,\s*/g, ',');
    let m = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?)+)?\s*(.*)$/.exec(rule);
    const dayPart = m[1] ? m[1].replace(/,$/, '') : '', rest = m[2].trim();
    if (!dayPart && !rest) { res.unsure = true; return res; }
    const note = {}, days = dayPart ? parseDays(dayPart, note) : [0, 1, 2, 3, 4, 5, 6];
    if (note.holidays) res.holidays = true;
    if (!days) { res.unsure = true; return res; }
    if (dayPart && !days.length) continue; // a holiday-only rule ("PH off"): left out
    let times;
    if (!rest) times = [[0, DAY]];
    else if (/^(off|closed)$/i.test(rest)) times = [];
    else if (rest === '24/7' || rest === '00:00-24:00') times = [[0, DAY]];
    else { times = parseTimes(rest.replace(/\s+/g, '')); if (!times) { res.unsure = true; return res; } }
    for (const d of days) res.days[d] = times.map(t => t.slice());
  }
  res.always = isAlways(res);
  return res;
}
// Every open interval of the week as minutes from Monday 00:00, merged; may end after WEEK.
function weekIntervals(p) {
  const iv = [];
  p.days.forEach((list, d) => { for (const [a, b] of list) iv.push([d * DAY + a, d * DAY + b]); });
  // whatever runs past Sunday midnight continues on Monday
  const all = [];
  for (const [a, b] of iv) { all.push([a, b]); if (b > WEEK) all.push([a - WEEK, b - WEEK]); }
  all.sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const x of all) { const last = out[out.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else out.push(x.slice()); }
  return out;
}
function isAlways(p) {
  const w = weekIntervals(p);
  return w.some(([a, b]) => a <= 0 && b >= WEEK);
}
const minuteOfWeek = (date) => ((date.getDay() + 6) % 7) * DAY + date.getHours() * 60 + date.getMinutes();

/**
 * Open or closed at a local time.
 * { state: 'open'|'closed'|'unknown', always, closes: Date|null, opens: Date|null, holidays }
 */
function status(p, date) {
  date = date || new Date();
  if (!p) return { state: 'unknown' };
  if (p.unsure) return { state: 'unknown', holidays: p.holidays };
  if (p.always) return { state: 'open', always: true, closes: null, opens: null, holidays: p.holidays };
  const now = minuteOfWeek(date), iv = weekIntervals(p);
  const at = (mins) => new Date(date.getTime() + (mins - now) * 60000 - date.getSeconds() * 1000 - date.getMilliseconds());
  // look at this week and the next, so a range that wraps round the week is found either way
  const span = [];
  for (const [a, b] of iv) span.push([a, b], [a + WEEK, b + WEEK], [a - WEEK, b - WEEK]);
  span.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const x of span) { const last = merged[merged.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else merged.push(x.slice()); }
  const cur = merged.find(([a, b]) => a <= now && now < b);
  if (cur) return { state: 'open', always: false, closes: at(cur[1]), opens: null, holidays: p.holidays };
  const nxt = merged.find(([a]) => a > now);
  return { state: 'closed', always: false, closes: null, opens: nxt ? at(nxt[0]) : null, holidays: p.holidays };
}
const hm = (mins) => { mins = ((mins % DAY) + DAY) % DAY; return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`; };
const hmEnd = (mins) => mins === DAY ? '24:00' : hm(mins);
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** A short line for the place card: "Open now · Closes 18:00", "Closed · Opens tomorrow 09:00". */
function label(st, date) {
  date = date || new Date();
  if (!st || st.state === 'unknown') return '';
  if (st.always) return 'Open 24 hours';
  if (st.state === 'open') {
    const mins = (st.closes - date) / 60000;
    return `Open now · Closes ${clock(st.closes)}${mins <= 60 ? ' (soon)' : ''}${st.closes.toDateString() !== date.toDateString() && mins > 60 ? ' ' + whenDay(st.closes, date) : ''}`;
  }
  if (!st.opens) return 'Closed';
  return `Closed · Opens ${whenDay(st.opens, date)}${whenDay(st.opens, date) ? ' ' : ''}${clock(st.opens)}`;
}
function whenDay(d, now) {
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate()), b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const n = Math.round((b - a) / 86400000);
  return n === 0 ? '' : n === 1 ? 'tomorrow' : DAY_NAME[d.getDay()];
}
/** The week as rows for a table: [['Mo', '09:00–17:00'], ['Su', 'Closed'], …]. */
function week(p) {
  if (!p || p.unsure) return [];
  return DAYS.map((d, i) => [d, p.days[i].length ? p.days[i].map(([a, b]) => a === 0 && b === DAY ? '24 hours' : `${hm(a)}–${hmEnd(b)}`).join(', ') : 'Closed']);
}

const api = { parse, status, label, week, DAYS };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).hours = api;
})(typeof self !== 'undefined' ? self : globalThis);

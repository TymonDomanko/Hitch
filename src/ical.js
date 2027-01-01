// Reads someone else's calendar (an iCal / .ics file) into plain events for Hitch's calendar.
// Works in day numbers and minutes of the day, in the event's own time zone, then converts to the group's.
// Only the title, times and place are kept: descriptions and guest lists can hold private details.
const DAY = 86400000, WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const dayNo = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / DAY);
const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
const ymd = n => { const d = new Date(n * DAY); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; };
const wday = n => (((n + 4) % 7) + 7) % 7; // day 0 was a Thursday
const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

// Outlook uses Windows names for time zones
const WIN = { 'AUS Eastern Standard Time': 'Australia/Sydney', 'E. Australia Standard Time': 'Australia/Brisbane', 'Tasmania Standard Time': 'Australia/Hobart', 'Cen. Australia Standard Time': 'Australia/Adelaide', 'AUS Central Standard Time': 'Australia/Darwin',
  'W. Australia Standard Time': 'Australia/Perth', 'New Zealand Standard Time': 'Pacific/Auckland', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles', 'Singapore Standard Time': 'Asia/Singapore', 'India Standard Time': 'Asia/Kolkata', 'UTC': 'UTC' };
const fmts = new Map(); // making a formatter is slow, so each zone's is kept (null = not a zone we know)
function fmt(tz) {
  if (!fmts.has(tz)) { let f = null; try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }); } catch (e) { /* unknown zone */ } fmts.set(tz, f); }
  return fmts.get(tz);
}
function zone(id, home) {
  if (!id) return home;
  const s = id.replace(/^"|"$/g, ''), z = WIN[s] || s;
  if (fmt(z)) return z;
  const tail = /([A-Za-z_]+\/[A-Za-z_]+)$/.exec(s); // e.g. /freeassociation.sourceforge.net/Australia/Sydney
  return tail && fmt(tail[1]) ? tail[1] : home;
}
const inZone = (ms, tz) => { const p = {}; for (const x of fmt(tz).formatToParts(ms)) p[x.type] = +x.value; return { n: dayNo(p.year, p.month, p.day), min: p.hour * 60 + p.minute }; };
function toMs(w, tz) { // wall clock in tz -> real time (twice, so it is right next to a daylight saving change)
  const wall = w.n * DAY + w.min * 60000; let ms = wall;
  for (let i = 0; i < 2; i++) { const g = inZone(ms, tz); ms += wall - (g.n * DAY + g.min * 60000); }
  return ms;
}
const convert = (w, from, to) => from === to ? w : inZone(toMs(w, from), to);

const unescape = s => s.replace(/\\([nN,;\\])/g, (m, c) => c === 'n' || c === 'N' ? ' ' : c).replace(/\s+/g, ' ').trim();
// one line -> { name, params, value } (a quoted parameter may contain : and ;)
function prop(line) {
  const m = /^([A-Za-z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:"]*)(?:,(?:"[^"]*"|[^;:",]*))*)*):(.*)$/.exec(line); if (!m) return null;
  const params = {}; for (const x of m[2].matchAll(/;([^=;:]+)=("[^"]*"|[^;:]*)/g)) params[x[1].toUpperCase()] = x[2];
  return { name: m[1].toUpperCase(), params, value: m[3] };
}
// a DTSTART-like value -> { n, min, allDay, tz }
function when(value, params, home) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value.trim()); if (!m) return null;
  const n = dayNo(+m[1], +m[2], +m[3]);
  return m[4] === undefined ? { n, min: 0, allDay: true, tz: home } : { n, min: +m[4] * 60 + +m[5], allDay: false, tz: m[7] ? 'UTC' : zone(params.TZID, home) };
}
function duration(v) { const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(v.trim()); return m && m[1] !== '-' ? ((+m[2] || 0) * 7 + (+m[3] || 0)) * 1440 + (+m[4] || 0) * 60 + (+m[5] || 0) : 0; }

// Days on which a repeating event starts, between lo and hi. s = its first day.
function repeats(rule, s, until, lo, hi) {
  const r = {}; for (const kv of rule.toUpperCase().split(';')) { const i = kv.indexOf('='); if (i > 0) r[kv.slice(0, i)] = kv.slice(i + 1); }
  const every = Math.max(1, parseInt(r.INTERVAL, 10) || 1), count = parseInt(r.COUNT, 10) || 0, list = k => r[k] ? r[k].split(',').map(Number) : null;
  const by = r.BYDAY ? r.BYDAY.split(',').map(x => { const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x); return m && { k: +m[1] || 0, d: WD[m[2]] }; }).filter(Boolean) : null;
  const months = list('BYMONTH'), mdays = list('BYMONTHDAY'), pos = list('BYSETPOS'), [sy, sm, sd] = ymd(s), out = [];
  const end = until === null ? hi : Math.min(hi, until);
  const inMonth = (y, m) => { // the matching days of one month
    const a = dayNo(y, m, 1), len = dayNo(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - a; let days = [];
    for (let i = 0; i < len; i++) {
      const n = a + i;
      if (mdays && !mdays.some(d => d > 0 ? d === i + 1 : len + d === i)) continue;
      if (by && !by.some(b => b.d === wday(n) && (!b.k || (b.k > 0 ? Math.floor(i / 7) + 1 === b.k : Math.floor((len - 1 - i) / 7) + 1 === -b.k)))) continue;
      if (!mdays && !by && i + 1 !== sd) continue;
      days.push(n);
    }
    return pos ? days.filter((n, i) => pos.includes(i + 1) || pos.includes(i - days.length)) : days;
  };
  const wkst = WD[r.WKST] === undefined ? 1 : WD[r.WKST], week0 = s - ((wday(s) - wkst + 7) % 7);
  const period = { // the days of the k-th day, week, month or year, and the first day that period can reach
    DAILY: k => { const n = s + k * every; return [n, (!by || by.some(b => b.d === wday(n))) && (!months || months.includes(ymd(n)[1])) && (!mdays || mdays.includes(ymd(n)[2])) ? [n] : []]; },
    WEEKLY: k => { const a = week0 + k * every * 7, ds = (by ? by.map(b => b.d) : [wday(s)]).map(d => a + (d - wkst + 7) % 7).sort((x, y) => x - y); return [a, months ? ds.filter(n => months.includes(ymd(n)[1])) : ds]; },
    MONTHLY: k => { const i = sm - 1 + k * every, y = sy + Math.floor(i / 12), m = i % 12 + 1; return [dayNo(y, m, 1), !months || months.includes(m) ? inMonth(y, m) : []]; },
    YEARLY: k => { const y = sy + k * every; return [dayNo(y, 1, 1), (months || [sm]).slice().sort((a, b) => a - b).flatMap(m => inMonth(y, m))]; },
  }[r.FREQ];
  if (!period) return [s];
  // with no COUNT there is no need to walk through the years before the part we want
  const len = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[r.FREQ] * every;
  let seen = 0; for (let k = count ? 0 : Math.max(0, Math.floor((lo - s) / len) - 1), i = 0; i < 20000; k++, i++) {
    const [a, days] = period(k); if (a > end) break;
    for (const n of days) { if (n < s) continue; if (n > end || (count && ++seen > count)) return out; if (n >= lo) out.push(n); }
  }
  return out;
}

// text -> { ok, events: [{ t: title, s: first day, e: last day, h: start time, he: end time, l: place }], more }
function read(text, { home, from, to, max = 1000 }) {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) return { ok: false };
  home = fmt(home) ? home : 'UTC';
  const lo = dayNo(...from.split('-').map(Number)), hi = dayNo(...to.split('-').map(Number)), out = [], masters = [], moved = new Map();
  for (const part of text.replace(/\r\n?/g, '\n').split(/^BEGIN:VEVENT$/mi).slice(1)) {
    const end = part.search(/^END:VEVENT$/mi); if (end < 0) continue;
    const raw = part.slice(0, end), q = /^DTSTART[^\n]*:(\d{4})(\d\d)(\d\d)/mi.exec(raw); if (!q) continue;
    // quick skip: most of an old calendar is single events from years ago
    const qd = dayNo(+q[1], +q[2], +q[3]), rep = /^(RRULE|RDATE)/mi.test(raw), isMoved = /^RECURRENCE-ID/mi.test(raw); if (!isMoved && (qd > hi + 1 || (!rep && qd < lo - 60))) continue;
    const ev = { ex: [], rd: [], dur: null, title: '', loc: '' }; let depth = 0;
    for (const line of raw.replace(/\n[ \t]/g, '').split('\n')) {
      if (/^BEGIN:/i.test(line)) depth++; else if (/^END:/i.test(line)) depth--; if (depth) continue; // reminders inside the event
      const p = /^(DTSTART|DTEND|DURATION|SUMMARY|LOCATION|RRULE|RDATE|EXDATE|RECURRENCE-ID|UID|STATUS|CLASS)[;:]/i.test(line) && prop(line); if (!p) continue;
      const dates = () => p.value.split(',').map(v => when(v.split('/')[0], p.params, home)).filter(Boolean);
      switch (p.name) {
        case 'DTSTART': ev.start = when(p.value, p.params, home); break;
        case 'DTEND': ev.end = when(p.value, p.params, home); break;
        case 'DURATION': ev.dur = duration(p.value); break;
        case 'SUMMARY': ev.title = unescape(p.value).slice(0, 120); break;
        case 'LOCATION': ev.loc = unescape(p.value).slice(0, 120); break;
        case 'RRULE': ev.rule = p.value.trim(); break;
        case 'RDATE': ev.rd.push(...dates()); break;
        case 'EXDATE': ev.ex.push(...dates()); break;
        case 'RECURRENCE-ID': ev.rid = when(p.value, p.params, home); break;
        case 'UID': ev.uid = p.value.trim(); break;
        case 'STATUS': ev.off = /CANCELLED/i.test(p.value); break;
        case 'CLASS': ev.hide = /PRIVATE|CONFIDENTIAL/i.test(p.value); break;
      }
    }
    if (!ev.start) continue;
    if (ev.hide) { ev.title = 'Private event'; ev.loc = ''; }
    const st = ev.start;
    ev.len = ev.end ? (ev.end.allDay || st.allDay ? (ev.end.n - st.n) * 1440 : Math.round((toMs(ev.end, ev.end.tz) - toMs(st, st.tz)) / 60000)) : ev.dur !== null ? ev.dur : st.allDay ? 1440 : 0;
    ev.len = Math.max(st.allDay ? 1440 : 0, ev.len);
    if (ev.rid) { if (ev.uid) moved.set(ev.uid, (moved.get(ev.uid) || []).concat(ev.rid)); masters.push(Object.assign(ev, { rule: '' })); } else masters.push(ev);
  }
  const add = (ev, n) => {
    const st = ev.start, a = st.allDay ? { n, min: 0 } : convert({ n, min: st.min }, st.tz, home);
    let last = a.n, he = '';
    if (st.allDay) last = a.n + Math.ceil(ev.len / 1440) - 1;
    else { const b = a.n * 1440 + a.min + ev.len; last = Math.floor((ev.len ? b - 1 : b) / 1440); he = ev.len ? hm(b % 1440) : ''; } // finishing at midnight belongs to the day before
    if (last < lo || a.n > hi) return;
    out.push({ t: ev.title || 'Busy', s: iso(a.n), e: iso(last), h: st.allDay ? '' : hm(a.min), he, l: ev.loc });
  };
  for (const ev of masters) {
    if (ev.off) continue;
    const st = ev.start, span = Math.ceil(ev.len / 1440) + 1;
    if (ev.rid || (!ev.rule && !ev.rd.length)) { add(ev, st.n); continue; }
    // dates left out, and dates that were moved (those come as events of their own)
    const at = w => w.allDay ? w.n + '' : (x => x.n + ':' + x.min)(convert(w, w.tz, st.tz)), skip = new Set(ev.ex.concat(moved.get(ev.uid) || []).map(at));
    let until = null; const u = /UNTIL=([0-9TZ]+)/i.exec(ev.rule || ''); if (u) { const w = when(u[1], {}, st.tz); if (w) { const x = w.allDay || st.allDay ? w : convert(w, w.tz, st.tz); until = w.allDay || st.allDay || x.min >= st.min ? x.n : x.n - 1; } }
    const days = new Set(ev.rule ? repeats(ev.rule, st.n, until, lo - span, hi + 1) : [st.n]);
    for (const d of ev.rd) days.add(convert(d, d.tz, st.tz).n);
    for (const n of days) if (!skip.has(n + '') && !skip.has(n + ':' + st.min)) add(ev, n);
  }
  out.sort((a, b) => a.s.localeCompare(b.s) || a.h.localeCompare(b.h) || a.t.localeCompare(b.t));
  return { ok: true, events: out.slice(0, max), more: out.length > max };
}
module.exports = { read };

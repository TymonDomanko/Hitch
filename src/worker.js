// Hitch – API. Static files are served by the Workers assets binding.
// All inventory changes go through the same logic.js the browser uses, run here under a lock-free
// version check, so two leaders can't double-book or overwrite each other.
import L from '../public/logic.js';
import ICAL from './ical.js';

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hashPw(pw, salt) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations: 100000 }, k, 256));
}
function same(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

const RANK = { viewer: 0, leader: 1, admin: 2 };
// operation -> minimum role
// (Some ops are stricter than this inside logic.js: leaders only change items they added, and maintenance needs a maintenance team.)
const OPS = {
  importItems: 'admin', renewRegos: 'admin', saveItem: 'leader', createBooking: 'leader', createBookings: 'leader', checkOutMany: 'leader', returnMany: 'leader', cancelBooking: 'leader', cancelSeries: 'leader', setRepairCost: 'leader', editBooking: 'leader', setResponsible: 'leader', saveUnit: 'leader', checkOut: 'leader', returnBooking: 'leader',
  setPhoto: 'leader', setPhotos: 'admin', mergeCategories: 'admin', reportIssue: 'leader', reportUnitIssue: 'leader', setLevels: 'leader', moveState: 'leader', scanCheckOut: 'leader', resolveIssue: 'leader', setIssueFunctional: 'leader', addTask: 'leader', deleteTask: 'leader', completeTask: 'leader',
  saveKit: 'leader', deleteKit: 'admin', savePatrol: 'leader', deletePatrol: 'leader', saveEvent: 'leader', deleteEvent: 'leader', saveEventPatrol: 'leader', moveEventReturn: 'leader', deleteEventPatrol: 'leader',
  deleteItem: 'admin', setReadyWarn: 'admin', setCameraScan: 'admin', setExpiryWarn: 'admin', saveTeam: 'admin', deleteTeam: 'admin', restoreItem: 'admin', undoCancel: 'leader', replaceState: 'admin', saveStocktake: 'admin', deleteStocktake: 'admin', finishStocktake: 'admin', countStock: 'admin',
};
const MAX_JSON = 1800000; // D1 rows are limited to 2 MB
const DEMO_MAX_JSON = 400000; // the public demo is kept small
const isDemo = env => env.DEMO === '1';
const DEMO_USERS = { admin: 'Demo Admin', leader: 'Demo Leader', viewer: 'Demo Viewer' };
const DEMO_BLOCKED = 'Not available in the demo.';
// Put the demo back to the sample data (dates are relative to today) and sign everyone out.
async function seedDemo(env) {
  const today = L.toISO(new Date()), st = L.demoState(today), out = JSON.stringify(st);
  await env.DB.prepare('UPDATE state SET json=?, version=version+1 WHERE id=1').bind(out).run();
  // the Archive tab: a few old bookings and activity entries from before the 2-year cut-off
  const pick = n => (st.items.find(i => i.name === n) || {}).id, old = d => L.addDays(today, -d);
  const arc = [['Patrol tent', 5, 1020, 'Scouts', 'Group camp'], ['Gazebo', 1, 990, 'Beavers', 'Fete stall'], ['Rucksack 60L', 6, 905, 'Explorers', 'Duke of Edinburgh qualifier'], ['Trangia stove', 4, 850, 'Cubs', 'Cooking badge'], ['Patrol tent', 4, 780, 'Venturers', 'Winter camp']];
  await env.DB.prepare("DELETE FROM archive").run();
  await env.DB.batch(arc.map(([n, qty, ago, who, why], k) => env.DB.prepare('INSERT INTO archive (kind,ref,day,data) VALUES (?,?,?,?)').bind('booking', 'demo' + k, old(ago - 2), JSON.stringify({ id: 'demo' + k, itemId: pick(n), qty, start: old(ago), end: old(ago - 2), borrower: who, purpose: why, status: k === 3 ? 'cancelled' : 'returned' })))
    .concat(['Added Patrol tent (×8)', 'Added Trangia stove (×10)', 'Scouts took 5× Patrol tent', 'Scouts returned 5× Patrol tent'].map((msg, k) => env.DB.prepare('INSERT INTO archive (kind,ref,day,data) VALUES (?,?,?,?)').bind('log', null, old(1100 - k), JSON.stringify({ t: old(1100 - k), msg, who: 'Demo Admin' })))));
  await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('demo_seeded',?)").bind(today).run();
  await env.DB.prepare('DELETE FROM sessions').run();
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const fail = (error, status = 400) => json({ ok: false, error }, status);

function cookieHeader(token, url, maxAge) {
  return `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}` + (url.protocol === 'https:' ? '; Secure' : '');
}
async function newSession(env, userId, url) {
  const token = rand(32), exp = Math.floor(Date.now() / 1000) + 30 * 86400;
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires) VALUES (?,?,?)').bind(await sha(token), userId, exp).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(Math.floor(Date.now() / 1000)).run();
  return cookieHeader(token, url, 30 * 86400);
}
async function currentUser(env, req) {
  const m = /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.get('cookie') || '');
  if (!m) return null;
  return await env.DB.prepare('SELECT u.id,u.name,u.role,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?')
    .bind(await sha(m[1]), Math.floor(Date.now() / 1000)).first();
}
const group = async env => ((await env.DB.prepare("SELECT value FROM meta WHERE key='group'").first()) || {}).value || '';
const userCount = async env => (await env.DB.prepare('SELECT COUNT(*) c FROM users').first()).c;

const cleanName = n => String(n || '').trim().replace(/\s+/g, ' ');
const cleanEmail = e => String(e || '').trim().toLowerCase();
const emailErr = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 120 ? '' : 'Enter a valid email address.';
function checkCreds(name, pw) {
  if (!/^[\p{L}\p{N} ._'-]{2,40}$/u.test(name)) return 'Name must be 2–40 letters, numbers or spaces.';
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters.';
  if (pw.length > 200) return 'Password is too long.';
  return '';
}
// first-run setup: the INSERT only happens while there are no users at all, so two people setting up at once can't both become admin
async function createFirstAdmin(env, name, pw, email) {
  const salt = rand(16);
  try {
    const r = await env.DB.prepare('INSERT INTO users (name,salt,pw_hash,role,created,email) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users)')
      .bind(name, salt, await hashPw(pw, salt), 'admin', Math.floor(Date.now() / 1000), email || '').run();
    return r.meta.changes === 1 ? r.meta.last_row_id : null;
  } catch (e) { return null; }
}
async function createUser(env, name, pw, role, email) {
  const salt = rand(16);
  try {
    const r = await env.DB.prepare('INSERT INTO users (name,salt,pw_hash,role,created,email) VALUES (?,?,?,?,?,?)')
      .bind(name, salt, await hashPw(pw, salt), role, Math.floor(Date.now() / 1000), email || '').run();
    return r.meta.last_row_id;
  } catch (e) { return null; }
}

async function login(env, req, url, body) {
  const name = cleanName(body.name).toLowerCase().slice(0, 60), now = Math.floor(Date.now() / 1000);
  // Count this attempt before checking the password (one atomic step), so a burst of parallel guesses can't all slip past the limit.
  // Eight guesses are checked; after that the name is locked for 15 minutes.
  const att = await env.DB.prepare(`INSERT INTO attempts (name,fails,locked_until) VALUES (?,1,0)
    ON CONFLICT(name) DO UPDATE SET
      fails = CASE WHEN locked_until>0 AND locked_until<=? THEN 1 ELSE fails+1 END,
      locked_until = CASE WHEN locked_until>? THEN locked_until WHEN locked_until>0 THEN 0 WHEN fails+1>=8 THEN ?+900 ELSE 0 END
    RETURNING fails, locked_until`).bind(name, now, now, now).first();
  if (att.fails > 8 && att.locked_until > now) return fail('Too many attempts. Try again in a few minutes.', 429);
  const u = await env.DB.prepare('SELECT * FROM users WHERE name=?').bind(name).first();
  const dummy = '00'.repeat(16);
  const h = await hashPw(String(body.password || ''), u ? u.salt : dummy);
  if (!u || !same(h, u.pw_hash)) return fail('Wrong name or password.', 401);
  await env.DB.prepare('DELETE FROM attempts WHERE name=?').bind(name).run();
  return json({ ok: true }, 200, { 'set-cookie': await newSession(env, u.id, url) });
}

async function applyOp(env, user, op, args, today, saved) { // saved: run once the change is stored, with its result
  if (!(op in OPS)) return fail('Unknown action.');
  if (isDemo(env) && op === 'replaceState') return fail(DEMO_BLOCKED + ' Use Reset demo in Settings.', 403);
  if (RANK[user.role] < RANK[OPS[op]]) return fail('Your role does not allow that.', 403);
  if (!Array.isArray(args) || args.length > 6) return fail('Bad request.');
  if (op !== 'replaceState' && JSON.stringify(args).length > 100000) return fail('That is too much data for one change.');
  if (op === 'setResponsible') { // only a real leader or admin can be made responsible; use the name as stored
    const u = await env.DB.prepare('SELECT name,role FROM users WHERE lower(name)=lower(?)').bind(String(args[1] || '').trim()).first();
    if (!u || u.role === 'viewer') return fail('Choose a leader or admin.');
    args = [args[0], u.name];
  }
  if (!/^\d{4}-\d\d-\d\d$/.test(today) || Math.abs(L.diffDays(L.toISO(new Date()), today)) > 2) return fail('Your device clock looks wrong.');
  for (let attempt = 0; attempt < 10; attempt++) {
    if (attempt) await new Promise(res => setTimeout(res, Math.random() * 30 * attempt)); // a short random pause so people saving at the same moment don't keep colliding
    const row = await env.DB.prepare('SELECT json,version FROM state WHERE id=1').first();
    const state = JSON.parse(row.json);
    L.migrateBundles(state);
    let res;
    if (op === 'replaceState') {
      const n = args[0];
      if (!n || !Array.isArray(n.items) || !Array.isArray(n.bookings) || ![...n.items, ...n.bookings].every(x => x && typeof x === 'object' && !Array.isArray(x))) return fail('That is not a valid backup.');
      state.items = n.items; state.bookings = n.bookings;
      state.patrols = Array.isArray(n.patrols) ? n.patrols : []; state.events = Array.isArray(n.events) ? n.events : []; state.log = Array.isArray(n.log) ? n.log.slice(0, 500) : []; state.trimmed = Array.isArray(n.log) ? n.log.slice(500).filter(e => e && typeof e === 'object') : [];
      state.stocktakes = Array.isArray(n.stocktakes) ? n.stocktakes : []; state.kits = Array.isArray(n.kits) ? n.kits : []; // kits point at items, so they go with them
      if (Array.isArray(n.teams)) state.teams = n.teams;
      if (n.settings && typeof n.settings === 'object' && !Array.isArray(n.settings)) state.settings = n.settings;
      state.actor = user.name; res = { ok: true };
      state.log.unshift({ t: today, msg: 'Data replaced (import/reset)', who: user.name });
    } else {
      state.actor = user.name; state.actorRole = user.role;
      res = L[op](state, ...args, today);
    }
    if (!res || !res.ok) return json(Object.assign({ ok: false }, res || {}), 200);
    delete state.actor; delete state.actorRole;
    // keep the document small: move returned/cancelled bookings older than two years (and log entries past 500) into the archive table
    const cutoff = L.addDays(today, -730), isOld = b => (b.status === 'returned' || b.status === 'cancelled') && b.end < cutoff;
    const toArchive = state.bookings.filter(isOld).map(b => ['booking', String(b.id), b.end, b]).concat((state.trimmed || []).map(e => ['log', null, String(e.t || today), e]));
    state.bookings = state.bookings.filter(b => !isOld(b)); delete state.trimmed;
    const out = JSON.stringify(state);
    if (out.length > (isDemo(env) ? DEMO_MAX_JSON : MAX_JSON)) return fail(isDemo(env) ? 'The demo is full. Use Reset demo in Settings.' : 'The inventory data is too large. Remove old items or history.');
    // copy to the archive first: if that fails nothing has been removed from the live data yet (a retry just ignores rows already there)
    if (toArchive.length) { try { await env.DB.batch(toArchive.map(([k, ref, day, d]) => env.DB.prepare('INSERT OR IGNORE INTO archive (kind,ref,day,data) VALUES (?,?,?,?)').bind(k, ref, day, JSON.stringify(d)))); } catch (e) { console.error('archive', e); return fail('Could not save that just now. Please try again.', 503); } }
    const r = await env.DB.prepare('UPDATE state SET json=?, version=version+1 WHERE id=1 AND version=?').bind(out, row.version).run();
    if (r.meta.changes === 1) {
      if (saved) await saved(res);
      return json(Object.assign({}, res, { ok: true, version: row.version + 1, state }));
    }
  }
  return fail('Busy – please try again.', 409);
}


/* ---------- automatic backups ---------- */
async function gz(text) { return b64(new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())); }
async function gunzip(data) { const u = Uint8Array.from(atob(data), c => c.charCodeAt(0)); return await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text(); }
const KEEP = { auto: 30, manual: 10, restore: 5, monthly: 12 }; // monthly: the first nightly copy of each month, kept for a year
async function takeBackup(env, kind, today) {
  const row = await env.DB.prepare('SELECT json FROM state WHERE id=1').first();
  const data = await gz(row.json);
  await env.DB.prepare('INSERT INTO backups (taken,kind,bytes,data) VALUES (?,?,?,?)').bind(today, kind, row.json.length, data).run();
  await env.DB.prepare('DELETE FROM backups WHERE kind=? AND id NOT IN (SELECT id FROM backups WHERE kind=? ORDER BY id DESC LIMIT ?)').bind(kind, kind, KEEP[kind]).run();
}
async function runBackup(env) {
  const cfg = await getDigest(env), today = localToday(cfg.tz);
  if (!(await env.DB.prepare("SELECT 1 FROM backups WHERE kind='auto' AND taken=?").bind(today).first())) await takeBackup(env, 'auto', today);
  // one copy a month is kept for a year, so there is always something to go back to beyond the last 30 nights
  if (!(await env.DB.prepare("SELECT 1 FROM backups WHERE kind='monthly' AND taken LIKE ?").bind(today.slice(0, 7) + '-%').first())) await takeBackup(env, 'monthly', today);
}

/* ---------- email digest (daily cron; sent through Resend) ---------- */
const DIGEST_DEFAULT = { enabled: false, to: [], freq: 'daily', soon: 7, tz: 'Australia/Sydney', lastSent: '', overdue: true, every: 2, start: true, startDays: 1, expiry: true };
const getDigest = async env => {
  const r = await env.DB.prepare("SELECT value FROM meta WHERE key='digest'").first();
  return Object.assign({}, DIGEST_DEFAULT, r ? JSON.parse(r.value) : {});
};
const putDigest = (env, cfg) => env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('digest',?)").bind(JSON.stringify(cfg)).run();
const validTz = tz => { try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch (e) { return false; } };
const localToday = tz => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const localDow = tz => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(new Date());
// Which service sends the mail: Google (Gmail API) if its three secrets are set, otherwise Resend, otherwise none.
const gmailReady = env => !!(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN);
const emailProvider = env => gmailReady(env) ? 'gmail' : env.RESEND_API_KEY ? 'resend' : '';
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64utf8 = str => b64(new TextEncoder().encode(str));
const wrap76 = s => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const headerSafe = s => String(s).replace(/[\r\n]+/g, ' ').trim();
// A plain multipart/alternative message (text + html), UTF-8, ready to hand to Gmail as base64url.
function buildMime({ from, to, subject, text, html }) {
  const bd = 'si_' + rand(12), h = [];
  if (from) h.push('From: ' + headerSafe(from));
  h.push('To: ' + to.map(headerSafe).join(', '), 'Subject: =?UTF-8?B?' + b64utf8(headerSafe(subject)) + '?=', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="' + bd + '"');
  const part = (type, body) => `--${bd}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64utf8(body))}\r\n`;
  return h.join('\r\n') + '\r\n\r\n' + part('text/plain', text) + part('text/html', html) + `--${bd}--\r\n`;
}
let gToken = { value: '', exp: 0 }; // a Google access token lasts about an hour; reuse it within this worker instance
async function googleToken(env) {
  if (gToken.value && gToken.exp > Date.now() + 60000) return { ok: true, token: gToken.value };
  let r; try {
    r = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.GMAIL_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET, refresh_token: env.GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
  } catch (e) { return { ok: false, error: 'Could not reach Google.' }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) return { ok: false, error: 'Google refused the sign-in (' + (j.error_description || j.error || r.status) + '). The refresh token may have been revoked or expired – create a new one and update the GMAIL_REFRESH_TOKEN secret.' };
  gToken = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return { ok: true, token: j.access_token };
}
async function sendGmail(env, to, subject, text, html) {
  const t = await googleToken(env); if (!t.ok) return t;
  const raw = b64(new TextEncoder().encode(buildMime({ from: env.DIGEST_FROM || '', to, subject, text, html }))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let r; try { r = await fetch(env.GMAIL_SEND_URL || 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: { authorization: 'Bearer ' + t.token, 'content-type': 'application/json' }, body: JSON.stringify({ raw }) }); }
  catch (e) { return { ok: false, error: 'Could not reach Google.' }; }
  if (r.ok) return { ok: true };
  if (r.status === 401) gToken = { value: '', exp: 0 };
  const j = await r.json().catch(() => ({}));
  return { ok: false, error: 'Google refused the email: ' + ((j.error && (j.error.message || j.error.status)) || r.status) };
}
async function sendEmail(env, to, subject, text, html) {
  if (isDemo(env)) return { ok: false, error: 'Email is switched off in the demo.' };
  const p = emailProvider(env);
  if (p === 'gmail') return sendGmail(env, to, subject, text, html);
  if (!env.RESEND_API_KEY) return { ok: false, error: 'Email sending is not set up yet (no Google or Resend secrets).' };
  const from = env.DIGEST_FROM || 'Hitch <onboarding@resend.dev>';
  let r; try { r = await fetch(env.RESEND_URL || 'https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from, to, subject, text, html }) }); }
  catch (e) { return { ok: false, error: 'Could not reach the email service.' }; }
  if (r.ok) return { ok: true };
  const j = await r.json().catch(() => ({}));
  return { ok: false, error: 'The email service refused it: ' + (j.message || j.error || r.status) };
}
// force = "send now" test: ignores the schedule and the enabled switch, and says so even if nothing is due.
async function runDigest(env, force) {
  const cfg = await getDigest(env);
  if (!force && !cfg.enabled) return { ok: true, skipped: 'off' };
  if (!cfg.to.length) return { ok: false, error: 'Add at least one email address first.' };
  const today = localToday(cfg.tz), dow = localDow(cfg.tz);
  if (!force) {
    if (cfg.lastSent === today) return { ok: true, skipped: 'already sent today' };
    if (cfg.freq === 'weekly' && dow !== 'Mon') return { ok: true, skipped: 'not Monday' };
    if (cfg.freq === 'weekdays' && (dow === 'Sat' || dow === 'Sun')) return { ok: true, skipped: 'weekend' };
  }
  const state = JSON.parse((await env.DB.prepare('SELECT json FROM state WHERE id=1').first()).json);
  L.migrateBundles(state);
  const d = L.digest(state, today, cfg.soon, await group(env));
  if (!force && !d.count) return { ok: true, skipped: 'nothing to report' };
  const r = await sendEmail(env, cfg.to, (force ? '[Test] ' : '') + d.subject, d.text, d.html);
  if (r.ok && !force) await env.DB.prepare("UPDATE meta SET value=json_set(value,'$.lastSent',?) WHERE key='digest'").bind(today).run(); // only this field, so settings saved meanwhile aren't overwritten
  return Object.assign(r, { count: d.count });
}

// Overdue return reminders: runs on the daily cron, separate from the summary, and repeats every `every` days per booking.
async function runOverdue(env) {
  const cfg = await getDigest(env);
  if (!cfg.enabled || !cfg.overdue) return { ok: true, skipped: 'off' };
  const today = localToday(cfg.tz);
  const state = JSON.parse((await env.DB.prepare('SELECT json FROM state WHERE id=1').first()).json);
  L.migrateBundles(state);
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key='reminded'").first(), reminded = row ? JSON.parse(row.value) : {};
  const gname = await group(env), m = L.overdueReminder(state, today, reminded, cfg.every, gname);
  if (!m) return { ok: true, skipped: 'nothing overdue' };
  let sent = 0, last = { ok: true };
  if (cfg.to.length) { last = await sendEmail(env, cfg.to, m.subject, m.text, m.html); if (last.ok) sent++; }
  // the person who made each booking gets their own list too (unless they're already on the summary list)
  const by = {}; for (const r of m.rows) if (r.by) (by[r.by.toLowerCase()] = by[r.by.toLowerCase()] || []).push(r);
  for (const [who, rows] of Object.entries(by)) {
    const u = await env.DB.prepare('SELECT email FROM users WHERE lower(name)=?').bind(who).first();
    if (!u || !u.email || cfg.to.includes(u.email.toLowerCase())) continue;
    const pm = m.mail(rows, 'These items you booked have not come back yet:');
    const r = await sendEmail(env, [u.email], pm.subject, pm.text, pm.html); last = r; if (r.ok) sent++;
  }
  if (sent) {
    const live = {}; for (const b of state.bookings) if (b.status === 'out' && reminded[b.id]) live[b.id] = reminded[b.id]; // forget returned ones
    for (const id of m.ids) live[id] = today;
    await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('reminded',?)").bind(JSON.stringify(live)).run();
  }
  return Object.assign(last, { count: m.count, sent });
}

// Packing-list reminder to whoever made a booking, shortly before it starts (falls back to the summary addresses if they have no email).
async function runStart(env) {
  const cfg = await getDigest(env);
  if (!cfg.enabled || !cfg.start) return { ok: true, skipped: 'off' };
  const today = localToday(cfg.tz), state = JSON.parse((await env.DB.prepare('SELECT json FROM state WHERE id=1').first()).json);
  L.migrateBundles(state);
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key='startSent'").first(), sent = row ? JSON.parse(row.value) : {};
  const ms = L.startReminders(state, today, sent, cfg.startDays, await group(env)); let n = 0;
  for (const m of ms) {
    const u = m.by ? await env.DB.prepare('SELECT email FROM users WHERE lower(name)=?').bind(m.by.toLowerCase()).first() : null;
    const to = u && u.email ? [u.email] : cfg.to; if (!to.length) continue;
    const r = await sendEmail(env, to, m.subject, m.text, m.html); if (r.ok) { n++; m.ids.forEach(id => { sent[id] = today; }); }
  }
  if (n) { const live = {}; for (const b of state.bookings) if (b.status === 'booked' && sent[b.id]) live[b.id] = sent[b.id];
    await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('startSent',?)").bind(JSON.stringify(live)).run(); }
  return { ok: true, sent: n };
}

// Weekly (Mondays) email to the summary addresses about rego / insurance dates that are close or past.
async function runExpiry(env) {
  const cfg = await getDigest(env);
  if (!cfg.enabled || !cfg.expiry || !cfg.to.length) return { ok: true, skipped: 'off' };
  const today = localToday(cfg.tz); if (localDow(cfg.tz) !== 'Mon') return { ok: true, skipped: 'not Monday' };
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key='expirySent'").first(); if (row && row.value === today) return { ok: true, skipped: 'already sent' };
  const state = JSON.parse((await env.DB.prepare('SELECT json FROM state WHERE id=1').first()).json), m = L.expiryEmail(state, today, await group(env));
  if (!m) return { ok: true, skipped: 'nothing expiring' };
  const r = await sendEmail(env, cfg.to, m.subject, m.text, m.html);
  if (r.ok) await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('expirySent',?)").bind(today).run();
  return r;
}

// Asks GitHub for the released version number (nothing about the group is sent) and notes whether this copy is behind it.
const RELEASED = 'https://raw.githubusercontent.com/TymonDomanko/Hitch/main/public/sw.js';
const swVersion = s => parseInt((/VERSION = 'v(\d+)'/.exec(s) || [])[1], 10) || 0;
const utcDay = t => new Date(t).toISOString().slice(0, 10);
async function getUpdate(env) { const r = await env.DB.prepare("SELECT value FROM meta WHERE key='update'").first(); return r ? JSON.parse(r.value) : null; }
async function runUpdateCheck(env, now) {
  const r = await fetch(env.UPDATE_URL || RELEASED, { signal: AbortSignal.timeout(10000) }).catch(() => null), latest = r && r.ok ? swVersion(await r.text()) : 0;
  const u = L.trackUpdate(await getUpdate(env), L.VERSION, latest, utcDay(now));
  if (u) await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('update',?)").bind(JSON.stringify(u)).run();
}

async function admin(env, user, body) {
  if (user.role !== 'admin') return fail('Admins only.', 403);
  if (isDemo(env) && !['list', 'digestGet'].includes(body.action)) return fail(DEMO_BLOCKED, 403);
  const id = parseInt(body.id, 10);
  switch (body.action) {
    case 'list': {
      const users = (await env.DB.prepare('SELECT id,name,role,email FROM users ORDER BY name').all()).results;
      const invites = (await env.DB.prepare('SELECT id,role,expires,created_by,multi,max_uses,uses FROM invites WHERE expires>? ORDER BY id').bind(Math.floor(Date.now() / 1000)).all()).results;
      // the stored result can be older than the running code, so compare with the version that is live now
      const u = isDemo(env) ? null : await getUpdate(env);
      const calendars = []; for (const c of isDemo(env) ? [] : await getCals(env)) { const k = await calCache(env, c.id); calendars.push({ id: c.id, name: c.name, color: c.color, vis: c.vis, site: new URL(c.url).hostname, count: k.events.length, more: !!k.more, error: k.error || '' }); }
      return json({ ok: true, users, invites, calendars, update: L.updateDue(u, utcDay(Date.now())) && L.VERSION < u.latest ? { latest: u.latest } : null });
    }
    case 'calSave': return saveCal(env, body);
    case 'calDelete': {
      await putCals(env, (await getCals(env)).filter(c => c.id !== body.id)); await env.DB.prepare('DELETE FROM meta WHERE key=?').bind('calendar:' + String(body.id)).run();
      return json({ ok: true });
    }
    case 'backupList': return json({ ok: true, backups: (await env.DB.prepare('SELECT id,taken,kind,bytes,length(data) size FROM backups ORDER BY id DESC').all()).results });
    case 'backupNow': await takeBackup(env, 'manual', localToday((await getDigest(env)).tz)); return json({ ok: true });
    case 'backupGet': {
      const b = await env.DB.prepare('SELECT taken,data FROM backups WHERE id=?').bind(id).first();
      if (!b) return fail('No such backup.');
      return json({ ok: true, taken: b.taken, state: JSON.parse(await gunzip(b.data)) });
    }
    case 'backupRestore': {
      const b = await env.DB.prepare('SELECT data FROM backups WHERE id=?').bind(id).first();
      if (!b) return fail('No such backup.');
      const text = await gunzip(b.data), st = JSON.parse(text);
      if (!st || !Array.isArray(st.items) || !Array.isArray(st.bookings)) return fail('That backup is damaged.');
      const base = (await env.DB.prepare('SELECT version FROM state WHERE id=1').first()).version;
      await takeBackup(env, 'restore', localToday((await getDigest(env)).tz));
      st.log = Array.isArray(st.log) ? st.log : []; st.log.unshift({ t: localToday((await getDigest(env)).tz), msg: 'Restored from a backup', who: user.name });
      const rr = await env.DB.prepare('UPDATE state SET json=?, version=version+1 WHERE id=1 AND version=?').bind(JSON.stringify(st), base).run();
      if (rr.meta.changes !== 1) return fail('Someone changed the inventory while this was restoring, so nothing was restored. Try again.', 409);
      return json({ ok: true });
    }
    case 'invite': {
      if (!(body.role in RANK)) return fail('Bad role.');
      const multi = body.multi === true, days = Math.min(30, Math.max(1, parseInt(body.days, 10) || 7)), max = multi ? Math.min(200, Math.max(2, parseInt(body.max, 10) || 25)) : 1;
      if (multi && body.role === 'admin') return fail('Shared links can only be for leaders or viewers.');
      const code = rand(10);
      await env.DB.prepare('INSERT INTO invites (code_hash,role,expires,created_by,multi,max_uses) VALUES (?,?,?,?,?,?)')
        .bind(await sha(code), body.role, Math.floor(Date.now() / 1000) + (multi ? days : 7) * 86400, user.name, multi ? 1 : 0, max).run();
      return json({ ok: true, code });
    }
    case 'setEmail': {
      const email = cleanEmail(body.email), err = emailErr(email); if (err) return fail(err);
      if (await env.DB.prepare('SELECT 1 FROM users WHERE lower(email)=? AND id<>?').bind(email, id).first()) return fail('That email address already has an account.');
      await env.DB.prepare('UPDATE users SET email=? WHERE id=?').bind(email, id).run(); return json({ ok: true });
    }
    case 'revokeInvite': await env.DB.prepare('DELETE FROM invites WHERE id=?').bind(id).run(); return json({ ok: true });
    case 'setRole': case 'remove': {
      const t = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
      if (!t) return fail('No such user.');
      const admins = (await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").first()).c;
      if (t.role === 'admin' && admins <= 1 && (body.action === 'remove' || body.role !== 'admin')) return fail('There must be at least one admin.');
      if (body.action === 'remove') {
        await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
        await env.DB.prepare('DELETE FROM feeds WHERE user_id=?').bind(id).run();
        await env.DB.prepare('DELETE FROM users WHERE id=?').bind(id).run();
      } else {
        if (!(body.role in RANK)) return fail('Bad role.');
        await env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(body.role, id).run();
      }
      return json({ ok: true });
    }
    case 'setGroup': {
      const gname = cleanName(body.group).slice(0, 60);
      if (!gname) return fail('Enter a group name.');
      await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('group',?)").bind(gname).run();
      return json({ ok: true, group: gname });
    }
    case 'digestGet': return json({ ok: true, cfg: await getDigest(env), emailReady: !!emailProvider(env), provider: emailProvider(env), from: env.DIGEST_FROM || '' });
    case 'digestSave': {
      const to = [...new Set((Array.isArray(body.to) ? body.to : String(body.to || '').split(/[\s,;]+/)).map(x => String(x).trim().toLowerCase()).filter(Boolean))];
      if (to.length > 10) return fail('At most 10 email addresses.');
      if (to.some(x => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x) || x.length > 120)) return fail('One of those email addresses doesn\'t look right.');
      if (!['daily', 'weekdays', 'weekly'].includes(body.freq)) return fail('Choose how often.');
      const soon = Math.min(60, Math.max(1, parseInt(body.soon, 10) || 7)), tz = String(body.tz || 'Australia/Sydney');
      if (!validTz(tz)) return fail('Unknown time zone.');
      const old = await getDigest(env);
      await putDigest(env, { enabled: !!body.enabled, to, freq: body.freq, soon, tz, lastSent: old.lastSent, overdue: body.overdue !== false, every: Math.min(14, Math.max(1, parseInt(body.every, 10) || 2)), start: body.start !== false, startDays: Math.min(3, Math.max(0, isNaN(parseInt(body.startDays, 10)) ? 1 : parseInt(body.startDays, 10))), expiry: body.expiry !== false });
      return json({ ok: true });
    }
    case 'digestTest': { const r = await runDigest(env, true); return json(r.ok ? r : { ok: false, error: r.error }); }
    case 'resetPassword': {
      const pw = String(body.password || '');
      if (pw.length < 8 || pw.length > 200) return fail('Password must be at least 8 characters.');
      const salt = rand(16);
      const r = await env.DB.prepare('UPDATE users SET salt=?, pw_hash=? WHERE id=?').bind(salt, await hashPw(pw, salt), id).run();
      if (!r.meta.changes) return fail('No such user.');
      await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
      return json({ ok: true });
    }
  }
  return fail('Unknown action.');
}

/* ---------- calendar (iCal) feeds: a secret link per feed, read-only, optionally limited to some categories ---------- */
async function icalResponse(env, token) {
  const f = await env.DB.prepare('SELECT f.*, u.id uid FROM feeds f JOIN users u ON u.id=f.user_id WHERE f.token=?').bind(token).first();
  if (!f) return new Response('Not found', { status: 404 });
  const state = JSON.parse((await env.DB.prepare('SELECT json FROM state WHERE id=1').first()).json); L.migrateBundles(state);
  const cfg = await getDigest(env), cats = JSON.parse(f.cats || '[]');
  const body = L.icalFeed(state, { cats, today: localToday(cfg.tz), groupName: await group(env), label: f.label, stamp: new Date().toISOString().replace(/[-:]|\.\d+/g, '') });
  return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'content-disposition': 'inline; filename="hitch.ics"' } });
}
/* ---------- photos (shrunk to a small JPEG on the phone before they are sent) ---------- */
const MAX_PHOTOS = 1500, PHOTO_MAX = 600000, THUMB_MAX = 40000, JPEG = /^\/9j\/[A-Za-z0-9+/]+={0,2}$/;
async function getPhoto(env, id, small) {
  const r = await env.DB.prepare(`SELECT ${small ? 'thumb' : 'data'} d FROM photos WHERE id=?`).bind(id).first();
  if (!r) return fail('No such photo.', 404);
  const s = atob(r.d), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  // a changed photo gets a new id, so a copy can be kept by the browser
  return new Response(b, { headers: { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'", 'cache-control': 'private, max-age=2592000, immutable' } });
}
const photoFor = b => { b = b || {}; const t = { itemId: String(b.itemId || ''), unit: parseInt(b.unit, 10) || 0, issueId: String(b.issueId || '') }; return [t, [t.itemId, t.unit, t.issueId].join('/').slice(0, 200)]; };
async function savePhoto(env, user, body) {
  if (isDemo(env)) return fail('Photos can\'t be added in the demo.', 403);
  if (RANK[user.role] < RANK.leader) return fail('Your role does not allow that.', 403);
  const [t, ref] = photoFor(body), at = Date.now();
  // Loading a ZIP: each picture is stored first ("hold"), then they are put on their items together ("attach"), as one change.
  if ((body.hold || body.attach) && user.role !== 'admin') return fail('Your role does not allow that.', 403);
  if (body.attach) {
    if (!Array.isArray(body.attach) || !body.attach.length || body.attach.length > 50) return fail('Bad request.');
    const want = body.attach.map(x => [...photoFor(x), String((x || {}).id || '')]), have = new Map((await env.DB.prepare(`SELECT id,ref FROM photos WHERE id IN (${want.map(() => '?').join()})`).bind(...want.map(x => x[2])).all()).results.map(r => [r.id, r.ref]));
    if (want.some(x => have.get(x[2]) !== x[1])) return fail('Those photos are no longer here. Load the file again.');
    return applyOp(env, user, 'setPhotos', [want.map(x => [x[0], x[2]])], body.today, () => env.DB.batch(want.map(x => env.DB.prepare('DELETE FROM photos WHERE ref=? AND id<>? AND at<=?').bind(x[1], x[2], at))));
  }
  if (body.remove === true) return applyOp(env, user, 'setPhoto', [t, ''], body.today, () => env.DB.prepare('DELETE FROM photos WHERE ref=? AND at<=?').bind(ref, at).run());
  const { data, thumb } = body;
  if (typeof data !== 'string' || typeof thumb !== 'string' || data.length > PHOTO_MAX || thumb.length > THUMB_MAX || !JPEG.test(data) || !JPEG.test(thumb)) return fail('That photo could not be used. Try another one.');
  if ((await env.DB.prepare('SELECT count(*) n FROM photos').first()).n >= MAX_PHOTOS) return fail('There is no room for more photos. Remove some old ones first.');
  const id = rand(12); let ok = false;
  await env.DB.prepare('INSERT INTO photos (id,ref,at,thumb,data) VALUES (?,?,?,?,?)').bind(id, ref, at, thumb, data).run();
  if (body.hold) return json({ ok: true, id }); // never attached? the nightly tidy clears it
  try { return await applyOp(env, user, 'setPhoto', [t, id], body.today, async () => { ok = true; await env.DB.prepare('DELETE FROM photos WHERE ref=? AND id<>? AND at<=?').bind(ref, id, at).run(); }); }
  finally { if (!ok) await env.DB.prepare('DELETE FROM photos WHERE id=?').bind(id).run(); }
}
// Every night: photos of deleted items are kept for 30 days, so undoing a delete or restoring a backup brings them back.
async function tidyPhotos(env) {
  const used = new Set((await env.DB.prepare('SELECT json FROM state WHERE id=1').first()).json.match(/(?<="photo":")[0-9a-f]{24}(?=")/g) || []), today = L.toISO(new Date()), todo = [];
  for (const p of (await env.DB.prepare('SELECT id,lost FROM photos').all()).results) {
    if (used.has(p.id)) { if (p.lost) todo.push(env.DB.prepare('UPDATE photos SET lost=NULL WHERE id=?').bind(p.id)); }
    else if (!p.lost) todo.push(env.DB.prepare('UPDATE photos SET lost=? WHERE id=?').bind(today, p.id));
    else if (p.lost < L.addDays(today, -30)) todo.push(env.DB.prepare('DELETE FROM photos WHERE id=?').bind(p.id));
  }
  if (todo.length) await env.DB.batch(todo);
}

/* ---------- other calendars: an admin adds a calendar's iCal link and its events show in Hitch (read-only) ---------- */
// The links can be secret (Google's "secret address"), so they stay on the server: even admins only see which site they point to.
const MAX_CALS = 8, CAL_COLORS = 6, CAL_FRESH = 15 * 60000, MAX_ICS = 3000000;
// (ALLOW_HTTP is only for the tests, which serve a calendar from this computer.)
const getCals = async env => { const r = await env.DB.prepare("SELECT value FROM meta WHERE key='calendars'").first(); return r ? JSON.parse(r.value) : []; };
const putCals = (env, list) => env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('calendars',?)").bind(JSON.stringify(list)).run();
const calSeen = (c, user) => c.vis === 'all' || user.role !== 'viewer';
function calUrl(v, env) {
  let u; try { u = new URL(String(v || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch (e) { return { error: 'Paste the calendar\'s iCal link. It starts with https:// or webcal://' }; }
  if ((u.protocol !== 'https:' && env.ALLOW_HTTP !== '1') || u.username || u.password || u.href.length > 1500) return { error: 'The link must start with https:// or webcal://' };
  if (/^calendar\.google\.com$/i.test(u.hostname) && !/\/ical\//.test(u.pathname)) return { error: 'That link opens the calendar\'s web page. In Google Calendar go to the calendar\'s Settings → Integrate calendar, and copy the address ending in .ics' };
  return { url: u.href };
}
async function readCal(env, url) {
  const bad = error => ({ ok: false, error });
  let r, text = ''; try {
    r = await fetch(url, { headers: { accept: 'text/calendar, */*;q=0.5', 'user-agent': 'Hitch calendar reader' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return bad(r.status === 404 || r.status === 401 || r.status === 403 || r.status === 410 ? 'The calendar refused the link (' + r.status + '). It may be private, or the link may have been replaced.' : 'The calendar\'s site answered with an error (' + r.status + ').');
    const dec = new TextDecoder(); let size = 0;
    for await (const chunk of r.body) { size += chunk.byteLength; if (size > MAX_ICS) return bad('That calendar is too big to show (over 3 MB).'); text += dec.decode(chunk, { stream: true }); }
  } catch (e) { return bad('Could not reach the calendar\'s site.'); }
  const tz = (await getDigest(env)).tz, today = localToday(tz);
  const c = ICAL.read(text, { home: tz, from: L.addDays(today, -92), to: L.addDays(today, 400) });
  return c.ok ? { ok: true, events: c.events, more: c.more } : bad('That link isn\'t an iCal calendar. Look for an address ending in .ics');
}
const keepCal = (env, id, v) => env.DB.prepare('INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)').bind('calendar:' + id, JSON.stringify(v)).run();
async function calCache(env, id) { const r = await env.DB.prepare('SELECT value FROM meta WHERE key=?').bind('calendar:' + id).first(); return r ? JSON.parse(r.value) : { at: 0, events: [] }; }
// GET /api/calendars lists them; ?id= gives one calendar's events, fetched again when the copy is over 15 minutes old.
// (One calendar per request, so each has its own share of the free plan's processing time.)
async function calendars(env, user, id) {
  if (isDemo(env)) { const d = L.demoCalendar(L.toISO(new Date())); return json(id ? { ok: true, events: d.events } : { ok: true, calendars: [d.calendar] }); }
  const list = (await getCals(env)).filter(c => calSeen(c, user));
  if (!id) return json({ ok: true, calendars: list.map(({ id, name, color }) => ({ id, name, color })) });
  const c = list.find(x => x.id === id); if (!c) return fail('No such calendar.', 404);
  let k = await calCache(env, id);
  if (Date.now() - k.at > CAL_FRESH) {
    const r = await readCal(env, c.url);
    k = r.ok ? { at: Date.now(), good: Date.now(), events: r.events, more: r.more } : Object.assign(k, { at: Date.now(), error: r.error }); // on a failure the last good copy stays
    const now = (await getCals(env)).find(x => x.id === id); if (now && now.url === c.url) await keepCal(env, id, k); // not if it was changed or removed meanwhile
  }
  return json({ ok: true, events: k.events, more: !!k.more, error: k.error ? 'Could not update this calendar' + (k.good ? ', so this may be out of date.' : '.') : '' });
}
async function saveCal(env, body) {
  const list = await getCals(env), old = body.id ? list.find(c => c.id === body.id) : null;
  if (body.id && !old) return fail('No such calendar.');
  if (!old && list.length >= MAX_CALS) return fail('You can add up to ' + MAX_CALS + ' calendars.');
  const name = String(body.name || '').trim().slice(0, 40); if (!name) return fail('Give the calendar a name.');
  if (list.some(c => c !== old && c.name.toLowerCase() === name.toLowerCase())) return fail('There is already a calendar called ' + name + '.');
  const c = { id: old ? old.id : rand(6), name, color: Math.min(CAL_COLORS - 1, Math.max(0, parseInt(body.color, 10) || 0)), vis: body.vis === 'all' ? 'all' : 'leaders', url: old ? old.url : '' };
  let count;
  if (!old || String(body.url || '').trim()) { // a new link is read straight away, so a wrong one is refused here
    const u = calUrl(body.url, env); if (u.error) return fail(u.error);
    const r = await readCal(env, u.url); if (!r.ok) return fail(r.error);
    c.url = u.url; count = r.events.length; await keepCal(env, c.id, { at: Date.now(), good: Date.now(), events: r.events, more: r.more });
  }
  await putCals(env, old ? list.map(x => x === old ? c : x) : list.concat(c));
  return json({ ok: true, count });
}

async function feeds(env, user, body) {
  if (body.action === 'list') return json({ ok: true, feeds: (await env.DB.prepare('SELECT token,label,cats,created FROM feeds WHERE user_id=? ORDER BY created DESC').bind(user.id).all()).results.map(f => ({ token: f.token, label: f.label, cats: JSON.parse(f.cats || '[]'), created: f.created })) });
  if (body.action === 'create') {
    if (isDemo(env)) return fail(DEMO_BLOCKED, 403);
    const n = (await env.DB.prepare('SELECT COUNT(*) c FROM feeds WHERE user_id=?').bind(user.id).first()).c; if (n >= 10) return fail('You can have up to 10 calendar links. Delete one you no longer use.');
    const cats = Array.isArray(body.cats) ? [...new Set(body.cats.map(c => String(c).trim().slice(0, 40)).filter(Boolean))].slice(0, 30) : [];
    const label = String(body.label || '').trim().slice(0, 40), token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare('INSERT INTO feeds (token,user_id,label,cats,created) VALUES (?,?,?,?,?)').bind(token, user.id, label, JSON.stringify(cats), new Date().toISOString().slice(0, 10)).run();
    return json({ ok: true, token });
  }
  if (body.action === 'delete') { await env.DB.prepare('DELETE FROM feeds WHERE token=? AND user_id=?').bind(String(body.token || ''), user.id).run(); return json({ ok: true }); }
  return fail('Unknown action.');
}

async function handle(req, env) {
  const url = new URL(req.url), path = url.pathname;
  if (!env.DB) return json({ ok: false, code: 'nodb', error: 'The database is not connected. In wrangler.toml the D1 binding must be named exactly DB.' }, 503);
  if (req.method !== 'GET' && req.headers.get('x-requested-with') !== 'scout') return fail('Bad request.', 403); // CSRF guard
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

  if (path === '/api/me' && req.method === 'GET') {
    const user = await currentUser(env, req);
    return json({ ok: true, demo: isDemo(env), needsSetup: !isDemo(env) && (await userCount(env)) === 0, group: await group(env), user: user && { name: user.name, role: user.role, email: user.email || '' } });
  }
  if (path === '/api/demo' && req.method === 'POST') { // demo only: sign in as a sample user of the chosen role
    if (!isDemo(env)) return fail('Not found.', 404);
    const role = String(body.role || ''), name = DEMO_USERS[role];
    if (!name) return fail('Choose admin, leader or viewer.');
    if (!(await env.DB.prepare("SELECT 1 FROM meta WHERE key='demo_seeded'").first())) {
      await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('group','Demo Scout Group')").run();
      await seedDemo(env);
    }
    if ((await env.DB.prepare('SELECT COUNT(*) c FROM sessions').first()).c > 3000) return fail('The demo is very busy. Please try again later.', 503);
    let u = await env.DB.prepare('SELECT id FROM users WHERE name=?').bind(name).first();
    const uid = u ? u.id : await createUser(env, name, rand(24), role, `demo-${role}@example.invalid`); // nobody knows this password
    if (!uid) return fail('Could not start the demo.', 500);
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, uid, url) });
  }
  if (path === '/api/demo/reset' && req.method === 'POST') {
    if (!isDemo(env)) return fail('Not found.', 404);
    const user = await currentUser(env, req);
    if (!user || user.role !== 'admin') return fail('Only the demo admin can reset it.', 403);
    await env.DB.prepare('UPDATE state SET json=?, version=version+1 WHERE id=1').bind(JSON.stringify(L.demoState(L.toISO(new Date())))).run();
    return json({ ok: true });
  }
  if (path === '/api/setup' && req.method === 'POST') {
    if (isDemo(env)) return fail(DEMO_BLOCKED, 403);
    if ((await userCount(env)) > 0) return fail('Already set up.', 403);
    const name = cleanName(body.name), email = cleanEmail(body.email), err = checkCreds(name, body.password) || emailErr(email);
    if (err) return fail(err);
    const gname = cleanName(body.group).slice(0, 60) || 'Scout Group';
    const uid = await createFirstAdmin(env, name, body.password, email);
    if (!uid) return fail((await userCount(env)) > 0 ? 'Already set up.' : 'Could not create the account.', (await userCount(env)) > 0 ? 403 : 400);
    await env.DB.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('group',?)").bind(gname).run();
    if (body.tz && validTz(String(body.tz))) await putDigest(env, Object.assign(await getDigest(env), { tz: String(body.tz) }));
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, uid, url) });
  }
  if (path === '/api/login' && req.method === 'POST') return login(env, req, url, body);
  if (path === '/api/join' && req.method === 'POST') {
    if (isDemo(env)) return fail(DEMO_BLOCKED, 403);
    const name = cleanName(body.name), email = cleanEmail(body.email), err = checkCreds(name, body.password) || emailErr(email);
    if (err) return fail(err);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE lower(email)=?').bind(email).first()) return fail('That email address already has an account.');
    const h = await sha(String(body.code || '').trim().toLowerCase());
    const inv = await env.DB.prepare('SELECT * FROM invites WHERE code_hash=? AND expires>?').bind(h, Math.floor(Date.now() / 1000)).first();
    if (!inv) return fail('This invite link is invalid or has expired. Ask an admin for a new one.');
    if (inv.multi && inv.role === 'admin') return fail('This invite link is invalid or has expired. Ask an admin for a new one.');
    // take a place on the invite first (one atomic step), so two people can't both use a single-use link or squeeze past a shared link's cap
    const t = await env.DB.prepare('UPDATE invites SET uses=uses+1 WHERE id=? AND uses<MAX(max_uses,1)').bind(inv.id).run();
    if (!t.meta.changes) return fail(inv.multi ? 'This shared link has been used by as many people as it allows. Ask an admin for a new one.' : 'This invite link is invalid or has expired. Ask an admin for a new one.');
    const uid = await createUser(env, name, body.password, inv.role, email);
    if (!uid) { await env.DB.prepare('UPDATE invites SET uses=uses-1 WHERE id=?').bind(inv.id).run(); return fail('That name is already taken.'); }
    if (!inv.multi) await env.DB.prepare('DELETE FROM invites WHERE id=?').bind(inv.id).run();
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, uid, url) });
  }

  const user = await currentUser(env, req);
  if (!user) return fail('Please sign in.', 401);

  if (path === '/api/logout' && req.method === 'POST') {
    const m = /sid=([0-9a-f]{64})/.exec(req.headers.get('cookie') || '');
    if (m) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(m[1])).run();
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', url, 0) });
  }
  if (path === '/api/state' && req.method === 'GET') {
    const since = parseInt(url.searchParams.get('since'), 10);
    const row = await env.DB.prepare('SELECT json,version FROM state WHERE id=1').first();
    if (since === row.version) return json({ ok: true, unchanged: true, version: row.version });
    const st = JSON.parse(row.json); return json({ ok: true, version: row.version, state: user.role === 'viewer' ? L.forViewer(st) : st });
  }
  const pic = /^\/api\/photos\/([0-9a-f]{24})(\/small)?$/.exec(path);
  if (pic && req.method === 'GET') return getPhoto(env, pic[1], !!pic[2]);
  if (path === '/api/photos' && req.method === 'POST') return savePhoto(env, user, body);
  if (path === '/api/calendars' && req.method === 'GET') return calendars(env, user, url.searchParams.get('id'));
  if (path === '/api/feeds' && req.method === 'POST') return feeds(env, user, body);
  if (path === '/api/people' && req.method === 'POST') { // names only, for choosing who is responsible
    const us = (await env.DB.prepare("SELECT name,role FROM users WHERE role<>'viewer' ORDER BY name").all()).results;
    return json({ ok: true, people: us.map(u => u.name) });
  }
  if (path === '/api/email' && req.method === 'POST') {
    if (isDemo(env)) return fail(DEMO_BLOCKED, 403);
    const email = cleanEmail(body.email), err = emailErr(email); if (err) return fail(err);
    const other = await env.DB.prepare('SELECT id FROM users WHERE lower(email)=? AND id<>?').bind(email, user.id).first();
    if (other) return fail('That email address already has an account.');
    await env.DB.prepare('UPDATE users SET email=? WHERE id=?').bind(email, user.id).run();
    return json({ ok: true, email });
  }
  if (path === '/api/op' && req.method === 'POST' && !user.email) return fail('Add your email address first (you will be asked when the page reloads).', 403);
  if (path === '/api/op' && req.method === 'POST') {
    if (body.op === 'setPhoto' || body.op === 'setPhotos') return fail('Unknown action.'); // only through /api/photos, which stores the picture too
    // calendar links limited to a category that was merged follow it, or they would quietly go empty
    const follow = async ({ gone, to }) => { const todo = []; for (const f of (await env.DB.prepare('SELECT token,cats FROM feeds').all()).results) { const c = JSON.parse(f.cats || '[]'); if (c.some(x => gone.includes(x))) todo.push(env.DB.prepare('UPDATE feeds SET cats=? WHERE token=?').bind(JSON.stringify([...new Set(c.map(x => gone.includes(x) ? to : x))]), f.token)); } if (todo.length) await env.DB.batch(todo); };
    return applyOp(env, user, body.op, body.args, body.today, body.op === 'mergeCategories' ? follow : null);
  }
  if (path === '/api/archive' && req.method === 'POST') {
    if (user.role === 'viewer') return fail('Your role does not allow that.', 403);
    const kind = body.kind === 'log' ? 'log' : 'booking', q = String(body.q || '').trim().toLowerCase().slice(0, 60);
    const rows = (await env.DB.prepare('SELECT id,day,data FROM archive WHERE kind=? AND lower(data) LIKE ? ORDER BY day DESC, id DESC LIMIT 200').bind(kind, '%' + q.replace(/[%_\\]/g, '') + '%').all()).results;
    return json({ ok: true, kind, rows: rows.map(r => ({ id: r.id, day: r.day, data: JSON.parse(r.data) })) });
  }
  if (path === '/api/password' && req.method === 'POST') {
    if (isDemo(env)) return fail(DEMO_BLOCKED, 403);
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(user.id).first();
    if (!same(await hashPw(String(body.old || ''), u.salt), u.pw_hash)) return fail('Current password is wrong.', 403);
    if (typeof body.new !== 'string' || body.new.length < 8 || body.new.length > 200) return fail('New password must be at least 8 characters.');
    const salt = rand(16);
    await env.DB.prepare('UPDATE users SET salt=?, pw_hash=? WHERE id=?').bind(salt, await hashPw(body.new, salt), user.id).run();
    const cur = /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.get('cookie') || ''); // sign out every other device, in case someone else knew the old password
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').bind(user.id, cur ? await sha(cur[1]) : '').run();
    return json({ ok: true });
  }
  if (path === '/api/admin' && req.method === 'POST') return admin(env, user, body);
  return fail('Not found.', 404);
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    const cal = /^\/cal\/([0-9a-f]{64})\.ics$/.exec(path);
    if (cal && req.method === 'GET') { try { return await icalResponse(env, cal[1]); } catch (e) { console.error(e); return new Response('Server error', { status: 500 }); } }
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await handle(req, env); } catch (e) {
      console.error(e);
      if (/no such table/i.test(String(e && e.message || e))) return json({ ok: false, code: 'nomigrate', error: 'The database exists but has no tables yet. Run the migrations with: npm run deploy' }, 503);
      return fail('Server error.', 500);
    }
  },
  async scheduled(event, env, ctx) {
    if (isDemo(env)) { ctx.waitUntil(seedDemo(env).catch(e => console.error('demo reset', e))); return; } // the demo never sends mail
    ctx.waitUntil(runUpdateCheck(env, event.scheduledTime || Date.now()).catch(e => console.error('update check', e)));
    ctx.waitUntil(tidyPhotos(env).catch(e => console.error('photos', e)));
    ctx.waitUntil(runBackup(env).catch(e => console.error('backup', e)).then(() => runDigest(env, false)).catch(e => console.error('digest', e)).then(() => runOverdue(env)).catch(e => console.error('overdue', e)).then(() => runStart(env)).catch(e => console.error('start', e)).then(() => runExpiry(env)).catch(e => console.error('expiry', e))); },
};

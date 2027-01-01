(function () {
  'use strict';
  const L = window.ScoutLogic;
  const PREFS = 'scoutInv.prefs';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayStr = () => L.toISO(new Date());
  const fd = s => s ? L.parse(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '';

  let S = null, version = 0, me = null, groupName = '', needsSetup = false, demoMode = false, tour = null, authMode = '', admData = null, digData = null, busy = false, bootError = null;
  const prefs = Object.assign({ soonDays: 7, notify: false }, JSON.parse(localStorage.getItem(PREFS) || '{}'));
  const savePrefs = () => localStorage.setItem(PREFS, JSON.stringify(prefs));
  const can = () => me && me.role !== 'viewer';
  const isAdmin = () => me && me.role === 'admin';
  const canMaint = () => isAdmin() || (can() && myAccess().maintenance); // repairs and regular tasks
  const canEditItem = it => !!me && can() && L.mayEditItem(S, it, me.name, me.role); // admins, or the leader who added it
  const canScan = () => L.cameraScan(S) === 'all' || (L.cameraScan(S) === 'admin' && isAdmin()); // admins choose this in Settings
  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'scout' }, body: JSON.stringify(body) };
    if (body === undefined) opt.headers = { 'x-requested-with': 'scout' };
    let r;
    try { r = await fetch(path, opt); } catch (e) { return { ok: false, offline: true, error: 'No connection to the server – check your internet and try again.' }; }
    const j = await r.json().catch(() => ({ ok: false, offline: true, error: 'Unexpected server response.' }));
    if (r.status === 401 && me && path !== '/api/login') { me = null; S = null; render(); }
    return j;
  }
  // Run an inventory change on the server (same logic.js as here) and adopt the resulting shared state.
  async function call(op, ...args) {
    const r = await api('/api/op', { op, args, today: todayStr() });
    if (r.state) { S = r.state; version = r.version; render(); }
    return r;
  }
  /* ---------- photos ---------- */
  const photoUrl = (id, small) => /^demo-[a-z]+$/.test(id) ? id + '.svg' : /^[0-9a-f]{24}$/.test(id) ? 'api/photos/' + id + (small ? '/small' : '') : '';
  const thumb = (id, label) => id ? `<img class="thumb" src="${photoUrl(id, true)}" alt="Photo of ${esc(label)}" loading="lazy">` : '';
  // The photo with its buttons. t says what it is of: { itemId, unit, issueId }; back is the window to go back to afterwards.
  function photoBox(t, back, label) {
    const p = L.photoOf(S, t); if (!p) return ''; const id = p.on.photo, may = L.mayPhoto(S, t, me.name, me.role), at = `data-item="${esc(t.itemId)}" data-unit="${t.unit || ''}" data-issue="${t.issueId || ''}" data-back="${back || ''}"`;
    if (!id) return may ? `<button class="sm" data-act="photoadd" ${at}>📷 Add photo</button>` : '';
    return `<div class="photo${t.issueId ? ' sml' : ''}"><img src="${photoUrl(id, !!t.issueId)}" alt="Photo of ${esc(label)}" data-act="photoview" data-id="${esc(id)}" title="Tap to enlarge">${may ? `<div class="row"><button class="sm" data-act="photoadd" ${at}>Change photo</button><button class="sm" data-act="photodel" ${at}>Remove</button></div>` : ''}</div>`;
  }
  // Shrinks a picture in the browser. Drawing it again also leaves out anything hidden in the file, such as where it was taken.
  async function shrink(file) {
    let pic; try { pic = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { return { error: 'This device can\'t read that picture. Try a JPEG or PNG, or take a new photo.' }; }
    const draw = (max, q) => { const k = Math.min(1, max / Math.max(pic.width, pic.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(pic.width * k)); c.height = Math.max(1, Math.round(pic.height * k));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(pic, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q).split(',')[1]; };
    let data = draw(1100, .72); for (const [m, q] of [[1000, .6], [800, .5]]) if (data.length > 260000) data = draw(m, q);
    const small = draw(160, .7); pic.close(); return { data, thumb: small };
  }
  function pickPhoto() { // opens the phone's "take a photo or choose one"; gives null if nothing was picked
    return new Promise(res => {
      if (demoMode) { toast('Photos can\'t be added in the demo.'); return res(null); }
      const old = $('#photopick'); if (old) old.remove();
      const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.id = 'photopick'; f.hidden = true; document.body.appendChild(f);
      f.onchange = async () => { const x = f.files[0]; f.remove(); if (!x) return res(null); const r = await shrink(x); if (r.error) { toast(r.error); return res(null); } res(r); };
      f.oncancel = () => { f.remove(); res(null); }; f.click();
    });
  }
  async function sendPhoto(t, p) { const r = await api('/api/photos', Object.assign({ today: todayStr() }, t, p)); if (r.state) { S = r.state; version = r.version; render(); } return r; }
  // "Add a photo" inside a form: it is sent once the form itself has been saved
  const pickRow = '<div class="row" id="pickrow" style="margin:.6rem 0"><button type="button" class="sm" id="pick">📷 Add a photo (optional)</button><img id="pickimg" class="thumb" alt="Chosen photo" hidden></div>';
  function wirePick() {
    const got = { p: null }; $('#pick').onclick = async () => { const p = await pickPhoto(), im = $('#pickimg'); if (!p || !im) return; got.p = p; im.src = 'data:image/jpeg;base64,' + p.thumb; im.hidden = false; $('#pick').textContent = '📷 Choose another'; };
    return async t => { if (!got.p) return ''; const r = await sendPhoto(t, got.p); return r.ok ? '' : 'Saved, but not the photo: ' + r.error; };
  }
  document.addEventListener('error', e => { const i = e.target; if (i.matches && i.matches('img.thumb,.photo>img')) { const b = i.closest('.photo'); i.style.visibility = 'hidden'; if (b) { i.style.height = '0'; b.classList.add('gone'); } } }, true); // e.g. offline, or a backup from another Hitch
  // Everything that has a photo, with a file name for the download
  function allPhotos() {
    const out = [], add = (id, name, of) => { if (/^[0-9a-f]{24}$/.test(id || '')) out.push({ id, name, of }); };
    for (const i of S.items) { const of = { itemId: i.id, item: i.name }; add(i.photo, i.name, of); Object.entries(i.units || {}).forEach(([n, u]) => add(u.photo, `${i.name} #${n}${u.reg ? ' ' + u.reg : ''}`, { ...of, unit: +n })); (i.issues || []).forEach(x => add(x.photo, `${i.name}${x.unit ? ' #' + x.unit : ''} problem ${x.date}`, { ...of, issueId: x.id })); }
    const seen = {}; return out.map(x => { const b = x.name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').slice(0, 90).trim(), k = b.toLowerCase(); seen[k] = (seen[k] || 0) + 1; return { id: x.id, of: x.of, name: b + (seen[k] > 1 ? ` (${seen[k]})` : '') + '.jpg' }; });
  }
  const b64 = async bytes => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1]); r.onerror = rej; r.readAsDataURL(new Blob([bytes])); });
  // Puts the photos in a downloaded ZIP back. Anything that still has its photo is left alone, so it is safe to do twice.
  async function loadPhotos(file) {
    const files = await L.unzip(new Uint8Array(await file.arrayBuffer())).catch(() => null); if (!files) return { error: 'That isn\'t a ZIP file.' };
    const base = n => n.split('/').pop().normalize('NFC'), ix = files.find(f => base(f.name) === 'hitch-photos.json'); let map;
    try { map = JSON.parse(new TextDecoder().decode(ix.bytes)).photos; } catch (e) { } if (!Array.isArray(map)) return { error: 'That ZIP didn\'t come from Hitch\'s "All photos" button, or its hitch-photos.json file is missing.' };
    const n = { done: 0, had: 0, lost: 0, bad: 0 }, used = new Set(); let held = [];
    const flush = async () => { if (!held.length) return ''; const r = await api('/api/photos', { attach: held, today: todayStr() }); held = []; if (!r.ok) return r.error; n.done += r.done; S = r.state; version = r.version; render(); return ''; };
    for (let k = 0; k < map.length; k++) {
      if (k % 5 === 0) toast(`Loading photos… ${k} of ${map.length}`);
      const x = map[k] || {}, t = L.photoTarget(S, x), f = files.find(y => base(y.name) === base(String(x.file || ''))), key = t && [t.itemId, t.unit, t.issueId].join('/');
      if (!t) { n.lost++; continue; } if (!f) { n.bad++; continue; }
      const now = L.photoOf(S, t).on.photo; if (used.has(key)) { n.had++; continue; }
      if (now) { const r = await fetch(photoUrl(now, true), { cache: 'no-store' }).catch(() => null); if (!r || (!r.ok && r.status !== 404)) return { ...n, error: 'The connection dropped. Load the file again to carry on.' }; if (r.ok) { n.had++; continue; } } // a restored backup can name a photo that isn't here
      const p = await shrink(new Blob([f.bytes])); if (p.error) { n.bad++; continue; }
      if (f.bytes[0] === 0xff && f.bytes[1] === 0xd8 && f.bytes.length < 440000 && !/Exif/.test(new TextDecoder('latin1').decode(f.bytes.subarray(0, 65536)))) p.data = await b64(f.bytes); // as Hitch made it: keep it exactly, rather than squeezing it again
      const r = await api('/api/photos', { ...t, ...p, hold: true, today: todayStr() }); if (!r.ok) { const e = await flush(); return { ...n, error: e || r.error }; }
      used.add(key); held.push({ ...t, id: r.id }); if (held.length === 25) { const e = await flush(); if (e) return { ...n, error: e }; }
    }
    const e = await flush(); return e ? { ...n, error: e } : n;
  }
  async function refresh() {
    if (!me || busy) return;
    const r = await api('/api/state?since=' + version);
    if (r.ok && r.state) { S = r.state; version = r.version; render(); }
  }
  async function boot() {
    const r = await api('/api/me');
    bootError = r.ok ? null : { code: r.code, error: r.error || 'The server did not answer properly.' };
    if (r.ok) { demoMode = !!r.demo; needsSetup = r.needsSetup; groupName = r.group; me = r.user; }
    if (me) { const st = await api('/api/state'); if (st.ok) { S = st.state; version = st.version; } }
    if (!me && /^#join=/.test(location.hash)) authMode = 'join';
    render(); notifyUrgent(); openFromHash();
  }
  const now = new Date();
  let arcT = 0, feedData = null, arc = null, arcKind = 'booking', bkData = null, repDays = 90, unitFilter = '', bq = '', menuOpen = false, view = 'dashboard', cal = { y: now.getFullYear(), m: now.getMonth(), item: '', cat: '' }, bkTab = 'active', q = '', catf = '', isort = 'name', iper = false;

  const rehomeToast = () => { const t = $('#toast'); if (t.parentNode !== document.body) document.body.appendChild(t); };
  document.addEventListener('close', e => { if (e.target.tagName === 'DIALOG') rehomeToast(); }, true); // a toast raised as a dialog closes carries on showing
  function toast(m, undo) {
    const t = $('#toast'), host = [$('#cdlg'), $('#dlg')].find(x => x && x.open) || document.body; // an open dialog sits above the page, so the toast has to live inside it
    if (t.parentNode !== host) host.appendChild(t);
    t.textContent = m; t.classList.toggle('act', !!undo);
    if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.className = 'sm'; b.style.marginLeft = '.8rem'; b.onclick = async () => { t.classList.remove('show'); const r = await undo(); if (r && r.ok === false) toast(r.error); else toast('Undone'); }; t.appendChild(b); }
    t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), undo ? 9000 : 3200);
  }
  // In-app confirmation (replaces the browser's plain OK/Cancel popup). Resolves true/false.
  function ask(msg, ok) {
    return new Promise(res => {
      rehomeToast(); const c = $('#cdlg'), danger = /delete|erase|remove|cancel|replace|discard/i.test(msg);
      c.innerHTML = `<p style="margin:.2rem 0 1rem;font-size:1.05rem">${esc(msg)}</p><div class="row"><span class="sp"></span><button type="button" id="c-no">Keep it</button><button type="button" id="c-yes" class="pri ${danger ? 'dng2' : ''}">${esc(ok || (danger ? 'Yes, do it' : 'OK'))}</button></div>`;
      const done = v => { c.onclose = null; if (c.open) c.close(); res(v); };
      $('#c-no').onclick = () => done(false); $('#c-yes').onclick = () => done(true); c.onclose = () => res(false);
      c.showModal(); $('#c-no').focus();
    });
  }
  const item = id => S.items.find(i => i.id === id);
  const reopen = d => d.back === 'item' ? itemDetail(d.item) : d.back ? unitDialog(d.item, +d.back) : 0; // show the window again with its new photo
  const borrowers = () => [...new Set(S.bookings.map(b => b.borrower))].sort();

  /* ---------- dialog helper ---------- */
  // Close dates can't be before their start date: the end picker is blocked out before the start and opens on it.
  const DATE_PAIRS = { start: 'end', ne_start: 'ne_end' };
  function linkDates(root, changed) {
    (changed ? [changed] : root.querySelectorAll('input[type=date]')).forEach(st => {
      const endName = DATE_PAIRS[st.name], f = st.closest('form'), en = endName && f && f.querySelector(`[name="${endName}"]`);
      if (!en) return;
      en.min = st.value || '';
      if (st.value && en.value && en.value < st.value) en.value = st.value;
    });
  }
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches('input[type=date]')) linkDates(document, e.target); });
  document.addEventListener('change', e => { if (e.target.matches && e.target.matches('input[type=date]')) linkDates(document, e.target); });
  function dialog(html, onSubmit) {
    const d = $('#dlg'); rehomeToast(); const opener = document.activeElement;
    d.innerHTML = html;
    const h = d.querySelector('h2'); if (h) { h.id = 'dlgtitle'; d.setAttribute('aria-labelledby', 'dlgtitle'); } d.setAttribute('role', 'dialog');
    d.addEventListener('close', () => { if (opener && document.contains(opener) && opener.focus) opener.focus(); }, { once: true });
    linkDates(d);
    let dirty = false;
    const tryClose = async () => { if (dirty && !await ask('Discard what you typed?', 'Discard')) return; d.close(); };
    d.querySelectorAll('[data-close]').forEach(b => b.onclick = e => { e.preventDefault(); tryClose(); });
    d.oncancel = e => { if (dirty) { e.preventDefault(); tryClose(); } };
    d.onclick = e => { if (e.target === d) tryClose(); }; // tap the dark area outside to close
    const f = d.querySelector('form');
    if (f) f.addEventListener('input', () => { dirty = true; });
    if (f && onSubmit) f.onsubmit = async e => {
      e.preventDefault();
      const btn = f.querySelector('button.pri'), label = btn && btn.textContent; if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      const r = await onSubmit(Object.fromEntries(new FormData(f)), f);
      if (r && r.error) { const er = d.querySelector('.err'); er.textContent = r.error; er.scrollIntoView({ block: 'center', behavior: 'smooth' }); if (btn) { btn.disabled = false; btn.textContent = label; } return; }
      dirty = false; d.close(); render();
    };
    if (!d.open) d.showModal();
    const first = d.querySelector('form input:not([type=hidden]):not([type=checkbox]):not([disabled]), form select, form textarea'); if (first && !matchMedia('(pointer:coarse)').matches) first.focus();
  }
  const closeDlg = () => { const d = $('#dlg'); if (d.open) d.close(); };

  /* ---------- views ---------- */
  function alertsNow() { return S ? L.alerts(S, todayStr(), prefs.soonDays) : []; }

  function errorView() {
    const hint = { nodb: 'Fix: open <code>wrangler.toml</code> and make sure the D1 section says <code>binding = "DB"</code>, then deploy again.',
      nomigrate: 'Fix: run <b>npm run deploy</b> (or the "Test &amp; deploy" workflow on GitHub), which creates the tables. Or paste <code>migrations/0001_init.sql</code> into the database\'s Console tab in Cloudflare.' }[bootError.code] || 'If this keeps happening, check the deployment logs in Cloudflare (Workers → your worker → Logs).';
    return `<div class="card auth"><img src="logo-white.png" alt="Scouts Australia" class="auth-logo"><h2>Can't start the inventory</h2><p>${esc(bootError.error)}</p><p class="small muted">${hint}</p><button class="pri" data-act="retry">Try again</button></div>`;
  }
  const TZS = ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Perth', 'Australia/Hobart', 'Australia/Darwin', 'Pacific/Auckland', 'Europe/London', 'America/New_York', 'America/Los_Angeles'];
  const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Australia/Sydney'; } catch (e) { return 'Australia/Sydney'; } };
  function authView() {
    if (bootError) return errorView();
    const join = authMode === 'join', code = join ? decodeURIComponent(location.hash.slice(6)) : '';
    if (demoMode) return `<div class="card auth"><img src="logo-white.png" alt="Scouts Australia" class="auth-logo"><h2>Try the demo</h2><p class="muted">A pretend scout group with example gear, bookings and a trailer. Pick a role and have a play: nothing here is real, and it resets every night.</p>
      <button class="pri" data-act="demologin" data-role="admin" style="width:100%;margin:.2rem 0">Sign in as Admin <span class="small">(sees and changes everything)</span></button>
      <button data-act="demologin" data-role="leader" style="width:100%;margin:.2rem 0">Sign in as Leader <span class="small">(bookings, items, maintenance)</span></button>
      <button data-act="demologin" data-role="viewer" style="width:100%;margin:.2rem 0">Sign in as Viewer <span class="small">(look only)</span></button>
      <div class="small muted" style="margin-top:.5rem">Email, passwords and team changes are switched off in the demo.</div></div>`;
    if (needsSetup) return `<div class="card auth"><img src="logo-white.png" alt="Scouts Australia" class="auth-logo"><h2>Set up your group</h2><p class="muted">You're the first person here, so you'll be the admin. You can invite the other leaders afterwards.</p>
      <form data-form="setup"><label>Group name</label><input name="group" placeholder="e.g. 1st Anytown Scouts" required>
      <label>Time zone</label><input name="tz" value="${esc(browserTz())}" list="tzs" required><datalist id="tzs">${TZS.map(z => `<option value="${z}">`).join('')}</datalist><div class="small muted">Decides when the daily email summary is sent (around 6–7am).</div>
      <label>Your name</label><input name="name" autocomplete="username" required><label>Your email address</label><input type="email" name="email" autocomplete="email" placeholder="you@example.com" required><div class="small muted">Used for overdue-return reminders and nothing else.</div><label>Password (8+ characters)</label><input type="password" name="password" autocomplete="new-password" minlength="8" required>
      <div class="err"></div><button class="pri">Create group</button></form></div>`;
    if (join) return `<div class="card auth"><img src="logo-white.png" alt="Scouts Australia" class="auth-logo"><h2>Join ${esc(groupName)}</h2><form data-form="join"><input type="hidden" name="code" value="${esc(code)}">
      <label>Your name</label><input name="name" autocomplete="username" required><label>Your email address</label><input type="email" name="email" autocomplete="email" placeholder="you@example.com" required><div class="small muted">Used for overdue-return reminders and nothing else.</div><label>Choose a password (8+ characters)</label><input type="password" name="password" autocomplete="new-password" minlength="8" required>
      <div class="err"></div><button class="pri">Join</button> <a href="#" data-act="authmode" data-v="">I already have an account</a></form></div>`;
    return `<div class="card auth"><img src="logo-white.png" alt="Scouts Australia" class="auth-logo"><h2>${esc(groupName || 'Hitch')}</h2><form data-form="login"><label>Name</label><input name="name" autocomplete="username" required>
      <label>Password</label><input type="password" name="password" autocomplete="current-password" required><div class="err"></div><button class="pri">Sign in</button></form>
      <p class="small muted">New leader? Ask an admin for an invite link.</p></div>`;
  }
  // Everyone needs an email on their account. Older accounts are asked here, and the box can't be dismissed.
  function needEmail() {
    const d = $('#dlg'); if (d.open && d.dataset.need) return; if (d.open) return;
    dialog(`<h2>Add your email address</h2><p class="small muted" style="margin-top:0">Every account needs one now. It's used to remind you about overdue returns of things you booked, and nothing else.</p><form><label>Email address</label><input type="email" name="email" autocomplete="email" placeholder="you@example.com" required><div class="err"></div><div class="row"><span class="sp"></span><button class="pri">Save</button></div></form>`,
      async d2 => { const r = await api('/api/email', { email: d2.email }); if (r.ok) { me.email = r.email; toast('Saved'); render(); } return r; });
    d.dataset.need = '1'; d.oncancel = e => e.preventDefault();
    d.addEventListener('close', () => { delete d.dataset.need; d.oncancel = null; if (me && !me.email) setTimeout(needEmail, 0); }, { once: true });
  }
  function render() {
    if (S) L.migrateBundles(S);
    document.body.classList.toggle('viewer', !!me && me.role === 'viewer');
    $('#who').innerHTML = me ? `<span class="av" aria-hidden="true">${esc((me.name || '?').trim().charAt(0).toUpperCase())}</span><span class="wt"><b>${esc(me.name)}</b><span>${esc(groupName)} · ${me.role}</span></span><button class="signout" data-act="logout" aria-label="Sign out">Sign out</button>` : '';
    if (!me) { $('#quickadd').style.display = 'none'; menuOpen = false; $('#nav').classList.remove('open'); $('#menubtn').style.visibility = 'hidden'; $('#nav').innerHTML = ''; $('#view').innerHTML = authView(); return; }
    if (!S) { $('#nav').innerHTML = ''; $('#view').innerHTML = '<p class="muted">Loading…</p>'; return; }
    const al = alertsNow();
    if (!me.email) setTimeout(needEmail, 0);
    const urgent = me.role === 'admin' ? al.filter(a => a.level !== 'info').length : al.filter(a => a.bookingId && a.level !== 'info' && (S.bookings.find(b => b.id === a.bookingId) || {}).createdBy === me.name).length;
    const tabs = [['dashboard', me.role === 'admin' ? 'Dashboard' : 'Home'], ['calendar', 'Calendar'], ['bookings', me.role === 'admin' ? 'Bookings' : 'All bookings'], ['items', 'Items'], ['teams', 'Patrols & Events'], ['maint', 'Maintenance'], ['reports', 'Reports'], ['settings', 'Settings']].filter(([k]) => me.role === 'admin' || !(k === 'reports' || (k === 'maint' && !(me.role === 'leader' && myAccess().maintenance)) || (k === 'teams' && me.role === 'viewer')));
    if (view === 'import' && !isAdmin()) view = 'settings'; if (view === 'stocktake' && !isAdmin()) view = 'items';
    if (!tabs.some(([k]) => k === view) && view !== 'import' && view !== 'stocktake') view = 'dashboard';
    const tab = { import: 'settings', stocktake: 'items' }[view] || view;
    $('#nav').classList.toggle('open', menuOpen); $('#menubtn').style.visibility = ''; $('#quickadd').style.display = can() && S ? '' : 'none';
    $('#menulabel').textContent = (tabs.find(([k]) => k === tab) || ['', 'Menu'])[1].replace(/\d+$/, '');
    $('#nav').innerHTML = tabs.map(([k, n]) => `<button data-act="nav" data-v="${k}" ${tab === k ? 'aria-current="page"' : ''} class="${tab === k ? 'on' : ''}">${n}${k === 'dashboard' && urgent ? `<span class="badge">${urgent}</span>` : ''}</button>`).join('') + '<button class="navout" data-act="logout">Sign out</button>';
    const typing = view === 'stocktake' && document.activeElement && document.activeElement.dataset.stkqty ? { id: document.activeElement.dataset.stkqty, v: document.activeElement.value } : null; // don't lose a half-typed count when someone else's count arrives
    $('#view').innerHTML = (demoMode ? `<div class="card" style="background:#eef6ff;border-color:#9cc3ee"><div class="row"><span class="sp small">🧪 <b>Demo</b>: example data that resets every night. Email, passwords and team changes are switched off.</span><button class="sm" data-act="tour">Take the tour</button></div></div>` : '') + ({ dashboard, calendar, bookings, items, teams, maint, settings, reports, import: importView, stocktake }[view])(al);
    if (view === 'settings') foldSections();
    if (typing) { const x = $(`[data-stkqty="${typing.id}"]`); if (x) { x.focus(); x.value = typing.v; } }
    tourHl();
    if (!tour && S && !localStorage.getItem('tour-done') && (demoMode || (isAdmin() && !S.items.length) || (!isAdmin() && S.items.length))) setTimeout(startTour, 400);
  }

  /* ---------- guided tour ---------- */
  const TOUR = [
    ['dashboard', 'Dashboard', 'Start here. It shows what needs attention: returns that are late, bookings waiting to be collected, low stock, repairs, and registrations or insurance about to expire.'],
    ['items', 'Items', 'Everything you own. Press <b>+ Add item</b> and fill in a name and how many. The optional extras are for special gear: number each one individually (tents, trailers, boats), return checklists, states like Full/Empty for gas bottles, and items that come along with others.'],
    ['bookings', 'Bookings', 'Press <b>+ New booking</b> to book one item, or <b>+ Mass booking</b> for a whole camp. It shows how many are free on your dates and won\'t let you over-book. Only the person who booked (or an admin) can change or cancel it.'],
    ['bookings', 'Check out and return', 'When a patrol collects gear, press <b>Check out</b> (or <b>Mass check-out</b> for everything at once). When it comes back, press <b>Return</b>: say how many came back, mark anything damaged, and tick the checklist. Damaged items go on the maintenance list.'],
    ['calendar', 'Calendar', 'See bookings and maintenance by month. Filter by category or item; click a day to see what is booked.'],
    ['teams', 'Patrols & Events', 'Set up your patrols and events once, then pick them when booking. An event shows everything booked for it, with a printable packing list.'],
    ['maint', 'Maintenance', 'Repairs from returns and regular jobs (like checking pegs every 90 days) are listed here, with due dates.'],
    ['settings', 'Settings', 'Team and invite links, the email summary, warnings, and backups. You can retake this tour any time from here.'],
  ];
  function startTour() { tour = { i: 0 }; tourShow(); }
  // The tour only covers what this person's role can use
  function steps() {
    const role = me ? me.role : 'admin', t = TOUR.slice();
    if (role === 'admin') return t.concat([['reports', 'Reports', 'See which items are used most, which sit idle, and how often things come back late. Download it as a spreadsheet.']]);
    const home = role === 'leader' ? 'Your Home page. It shows only your bookings and anything about them that needs doing, plus your team\'s bookings if an admin put you in one.' : 'Your Home page. It lists what is booked over the next two weeks.';
    const keep = role === 'leader' ? ['Items', 'Bookings', 'Check out and return', 'Calendar', 'Patrols & Events', 'Settings'] : ['Items', 'Calendar', 'Settings'];
    const out = t.filter(x => keep.includes(x[1])).map(x => x[1] === 'Settings' ? ['settings', 'Settings', 'Change your email or password, and retake this tour any time from here.'] : x);
    return [['dashboard', role === 'leader' ? 'Home' : 'Home', home]].concat(out);
  }
  function tourShow() {
    let el = $('#tour'); if (!el) { el = document.createElement('div'); el.id = 'tour'; document.body.appendChild(el); }
    if (!tour) { el.remove(); tourHl(); return; }
    const [v, title, text] = steps()[tour.i];
    if (view !== v) { view = v; render(); }
    el.innerHTML = `<div class="small muted">Step ${tour.i + 1} of ${steps().length}</div><h3 style="margin:.1rem 0">${title}</h3><div class="small">${text}</div>
      <div class="row" style="margin-top:.5rem"><button data-act="tourend">Skip</button><span class="sp"></span>${tour.i ? '<button data-act="tourback">Back</button>' : ''}<button class="pri" data-act="tournext">${tour.i === TOUR.length - 1 ? 'Done' : 'Next'}</button></div>`;
    tourHl();
  }
  function tourHl() {
    document.querySelectorAll('.tour-hl').forEach(x => x.classList.remove('tour-hl'));
    if (!tour) return;
    const b = document.querySelector('#nav [data-v="' + steps()[tour.i][0] + '"]'); if (b) b.classList.add('tour-hl');
  }

  function alertHtml(a) {
    const b = a.bookingId && S.bookings.find(x => x.id === a.bookingId);
    let btn = '';
    if (b && a.type === 'bookedSoon' && b.status === 'booked') btn = `<button class="sm pri" data-act="checkout" data-id="${b.id}">Check out</button>${canEdit(b)?`<button class="sm" data-act="cancel" data-id="${b.id}">Cancel</button>`:''}`;
    else if (b && (a.type === 'overdue' || a.type === 'returnSoon')) btn = `<button class="sm pri" data-act="return" data-id="${b.id}">Return</button>`;
    else if (b && a.type === 'missed') btn = `<button class="sm" data-act="checkout" data-id="${b.id}">Check out</button>${canEdit(b)?`<button class="sm" data-act="cancel" data-id="${b.id}">Cancel</button>`:''}`;
    else if (a.type === 'shortfall' && b) btn = `${canEdit(b)?`<button class="sm" data-act="cancel" data-id="${b.id}">Cancel booking</button>`:''}`;
    else if (a.type === 'expiry' && isAdmin() && (item(a.itemId) || {}).kind) btn = `<button class="sm pri" data-act="regos">Update rego</button>`;
    else if (a.itemId && canMaint() && (a.type === 'issue' || a.type === 'taskOverdue' || a.type === 'taskDue')) btn = `<button class="sm" data-act="nav" data-v="maint">Maintenance</button>`;
    else if (a.type === 'stocktake' && isAdmin()) btn = `<button class="sm" data-act="nav" data-v="stocktake">Stocktake</button>`;
    else if (a.itemId) btn = `<button class="sm" data-act="item" data-id="${a.itemId}">View</button>`;
    return `<div class="alert ${a.level}"><div class="sp"><div class="t">${esc(a.title)}</div><div class="d">${esc(a.detail)}</div></div>${btn}</div>`;
  }

  // Tells admins their copy has missed a release (the nightly job checks). Hiding it lasts until the next release.
  const askAdmin = () => { if (!askAdmin.asked) { askAdmin.asked = true; loadAdmin(); } };
  function updateNotice() {
    if (!admData) { askAdmin(); return ''; }
    const u = admData.update; if (!u || localStorage.getItem('upd-hide') === String(u.latest)) return '';
    return `<div class="card" id="updnote" style="background:#fff7e6;border-color:#f0c36d"><div class="row"><b class="sp">A newer version of Hitch is available</b><button class="sm" data-act="updhide">Hide</button></div>
      <div class="small" style="margin-top:.35rem">This copy hasn't updated itself. Your data is safe, but you're missing fixes and new features. Whoever set Hitch up can sort it out in a few minutes: <a href="https://github.com/TymonDomanko/Hitch/wiki/Updates" target="_blank" rel="noopener">how to update</a>.</div></div>`;
  }
  // Admin checklist for a new group. Ticks itself off and hides once everything is done or it's dismissed.
  function gettingStarted() {
    if (!isAdmin() || localStorage.getItem('gs-hide')) return '';
    if (!admData || !digData) { askAdmin(); return ''; }
    const steps = [
      [true, 'Create your group', ''],
      [S.items.length > 0, 'Add your gear', '<a href="#" data-act="nav" data-v="items">Items → + Add item</a> (or load example data in Settings to try it out)'],
      [admData.users.length > 1 || admData.invites.length > 0, 'Invite your leaders', '<a href="#" data-act="nav" data-v="settings">Settings → Team</a>: one link per person, or a shared link for everyone'],
      [!!digData.emailReady && digData.cfg.enabled, 'Turn on the email summary (optional)', '<a href="#" data-act="nav" data-v="settings">Settings → Email summary</a>; sending needs Google or Resend set up first (see the Email setup page in the wiki)'],
    ];
    if (steps.every(s => s[0])) return '';
    return `<div class="card"><div class="row"><b class="sp">Getting started</b><button data-act="tour">Take the tour</button><button data-act="gshide">Hide</button></div>${steps.map(([ok, t, h]) => `<div style="margin-top:.35rem">${ok ? '✅' : '⬜'} <b>${t}</b>${ok || !h ? '' : `<div class="small muted" style="margin-left:1.5rem">${h}</div>`}</div>`).join('')}</div>`;
  }
  // Dashboard: shows each role only what is theirs to act on. Admins get the whole group; leaders get their own bookings
  // and anything wrong with them; viewers get a calm read-only summary.
  const myAccess = () => L.teamAccess(S, me.name);
  function teamsCard() {
    const ts = S.teams || [];
    return `<h3>Teams</h3><div class="card"><div class="small muted" style="margin-bottom:.4rem">Put leaders in a team so they can see each other's bookings on their Home page. A team can also be given the Maintenance view.</div>
      ${ts.map(t => `<div class="row" style="padding:.3rem 0;border-top:1px solid var(--bd)"><div class="sp"><b>${esc(t.name)}</b>${t.maintenance ? ' <span class="tag blu">Maintenance</span>' : ''}<div class="small muted">${t.members.length ? esc(t.members.join(', ')) : 'No members yet'}</div></div><button class="sm" data-act="editteam" data-id="${t.id}">Edit</button></div>`).join('') || '<div class="small muted">No teams yet.</div>'}
      <div class="row" style="margin-top:.5rem"><button class="sm pri" data-act="editteam">+ New team</button></div></div>`;
  }
  function teamForm(id) {
    const t = id ? (S.teams || []).find(x => x.id === id) : { name: '', members: [], maintenance: false };
    const users = (admData && admData.users || []).filter(u => u.role !== 'viewer');
    const names = [...new Set([...users.map(u => u.name), ...t.members])];
    dialog(`<h2>${id ? 'Edit team' : 'New team'}</h2><form><label>Team name</label><input name="name" value="${esc(t.name)}" maxlength="40" placeholder="e.g. Cubs leaders, Maintenance" required>
      <label>Members</label><div style="max-height:34vh;overflow:auto">${names.map(n => `<label style="display:flex;gap:.5rem;align-items:center;color:inherit;font-size:.95rem;margin:.2rem 0"><input type="checkbox" class="tm" value="${esc(n)}" ${t.members.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('') || '<div class="small muted">No leaders yet.</div>'}</div>
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit;font-size:.95rem;margin-top:.7rem"><input type="checkbox" name="maintenance" ${t.maintenance ? 'checked' : ''}> <b>Can see Maintenance</b> <span class="muted small">(the tab and its alerts)</span></label>
      <div class="err"></div><div class="row">${id ? '<button type="button" class="dng" id="delteam">Delete</button>' : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async (d, f) => call('saveTeam', { id, name: d.name, maintenance: !!d.maintenance, members: [...f.querySelectorAll('.tm:checked')].map(x => x.value) }));
    const del = $('#delteam'); if (del) del.onclick = async () => { if (!await ask('Delete this team? Its members keep their accounts.')) return; const r = await call('deleteTeam', id); if (r.ok) closeDlg(); };
  }
  const mineB = b => !!me && b.createdBy === me.name;
  const showMore = {};
  function alertGroups(als, cap) {
    const groups = [['danger', 'Needs action now'], ['warn', 'Attention'], ['info', 'Coming up']];
    return groups.map(([lv, name]) => { const xs = als.filter(a => a.level === lv); if (!xs.length) return '';
      const open = showMore[lv], shown = open ? xs : xs.slice(0, cap);
      return `<h3>${name} <span class="muted small">(${xs.length})</span></h3>${shown.map(alertHtml).join('')}${xs.length > cap ? `<button class="sm" data-act="more" data-lv="${lv}">${open ? 'Show less' : 'Show all ' + xs.length}</button>` : ''}`; }).join('');
  }
  function dashboard(al) {
    const t = todayStr(), role = me.role;
    const head = `<div class="row"><h2 class="sp">${fd(t)}</h2>${can() ? '<button class="pri" data-act="newbooking">+ New booking</button>' : ''}</div>`;
    if (role === 'admin') {
      const out = S.bookings.filter(b => b.status === 'out').reduce((a, b) => a + b.qty - b.returned, 0);
      const units = S.items.reduce((a, i) => a + i.total, 0);
      return `${head}<div class="small muted" style="margin:.2rem 0 .6rem">${S.items.length} item types · ${units} units · ${out} out right now</div>
      ${updateNotice()}${gettingStarted()}
      ${S.items.length ? '' : `<div class="card">Welcome! Add your first item on the <a href="#" data-act="nav" data-v="items">Items</a> tab, or load example data in <a href="#" data-act="nav" data-v="settings">Settings</a>.</div>`}
      ${alertGroups(al, 5)}
      ${S.items.length && !al.length ? '<div class="card">✅ All clear – nothing overdue, nothing needing repair, nothing booked in the next ' + prefs.soonDays + ' days.</div>' : ''}
      <details style="margin-top:1rem"><summary class="muted small" style="cursor:pointer">Recent activity</summary><div class="card small">${S.log.slice(0, 8).map(l => `<div><span class="muted">${fd(l.t)}</span> ${esc(l.msg)}${l.who ? ` <span class="muted">– ${esc(l.who)}</span>` : ''}</div>`).join('') || '<span class="muted">Nothing yet.</span>'}</div></details>`;
    }
    if (role === 'leader') {
      const acc = myAccess(), live = b => b.status === 'booked' || b.status === 'out';
      const mine = S.bookings.filter(b => mineB(b) && live(b)).sort((a, b) => a.start.localeCompare(b.start));
      const mates = S.bookings.filter(b => !mineB(b) && b.createdBy && acc.mates.has(b.createdBy) && live(b)).sort((a, b) => a.start.localeCompare(b.start)), fold = foldSeries([...mine, ...mates]);
      const ids = new Set([...mine, ...mates].map(b => b.id));
      const mineAl = al.filter(a => (a.bookingId && ids.has(a.bookingId) && a.level !== 'info') || (acc.maintenance && ['issue', 'taskOverdue'].includes(a.type)));
      const todo = mine.filter(b => (b.status === 'out' && b.end <= L.addDays(t, 2)) || (b.status === 'booked' && b.start <= L.addDays(t, 2)));
      return `${head}
      ${mineAl.length ? `<h3>Needs your attention</h3>${mineAl.map(alertHtml).join('')}` : ''}
      ${todo.length ? `<h3>Happening soon</h3>${todo.map(bookingCard).join('')}` : ''}
      <h3>My bookings <span class="muted small">(${mine.length})</span></h3>
      ${mine.length ? mine.filter(b => !todo.includes(b) && fold.includes(b)).map(bookingCard).join('') || '<p class="muted small">Everything of yours is listed above.</p>' : '<div class="card muted">You have nothing booked. Tap <b>+ New booking</b> to reserve gear, or see the <a href="#" data-act="nav" data-v="calendar">Calendar</a>.</div>'}
      ${mates.length ? `<h3>${esc(acc.teams.map(t => t.name).join(', '))} <span class="muted small">(${mates.length})</span></h3>${mates.filter(b => fold.includes(b)).map(bookingCard).join('')}` : ''}`;
    }
    const soon = S.bookings.filter(b => b.status !== 'cancelled' && b.status !== 'returned' && b.end >= t && b.start <= L.addDays(t, 14)).sort((a, b) => a.start.localeCompare(b.start));
    return `${head}<h3>Coming up in the next 2 weeks</h3>${soon.map(bookingCard).join('') || '<div class="card muted">Nothing booked.</div>'}`;
  }

  /* calendar */
  // Calendar filters: one item, and/or one category ('__none__' = items without a category)
  const inCat = (i, c) => !c || L.inCats(i, [c]);
  const calShows = itemId => (!cal.item || itemId === cal.item) && inCat(item(itemId), cal.cat);
  // Calendars from elsewhere (e.g. hall hire) that an admin has added. Loaded when the calendar is opened, and again after ten minutes.
  let ext = null; const calHide = new Set(JSON.parse(localStorage.getItem('cal-hide') || '[]'));
  async function loadExt() {
    if (ext && Date.now() - ext.at < 600000) return;
    const mine = ext = { at: Date.now(), cals: ext ? ext.cals : [] }, show = () => { if (ext === mine && view === 'calendar') render(); };
    const r = await api('/api/calendars'); if (!r.ok) { mine.at = Date.now() - 540000; return; } // try again in a minute
    mine.cals = r.calendars.map(c => Object.assign({ events: [] }, mine.cals.find(x => x.id === c.id), c)); show();
    await Promise.all(mine.cals.map(async c => { const x = await api('/api/calendars?id=' + encodeURIComponent(c.id)); if (x.ok) c.events = x.events; c.error = x.ok ? x.error : 'Could not load this calendar.'; show(); }));
  }
  const extEvents = (from, to) => (ext ? ext.cals : []).filter(c => !calHide.has(c.id)).flatMap(c => c.events.filter(x => x.s <= to && x.e >= from).map(x => ({ c, x })));
  const extTime = x => !x.h ? 'All day' : x.h + (x.he ? '–' + x.he : '');
  function calendar() {
    loadExt();
    const t = todayStr(), first = new Date(cal.y, cal.m, 1);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(cal.y, cal.m, 1 - offset);
    const maint = L.maintenanceList(S.items, t, 9999).filter(m => m.kind === 'task');
    const evs = L.bookingEvents(S, (b, it) => calShows(it.id));
    // Month as week rows. Each booking is one bar that runs across all its days (and wraps onto the next week), like a normal calendar.
    let weeks = '';
    for (let w = 0; w < 6; w++) {
      const ws = L.toISO(new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7)), we = L.addDays(ws, 6);
      { const wsd = L.parse(ws); if (w >= 4 && wsd.getFullYear() * 12 + wsd.getMonth() > cal.y * 12 + cal.m) break; }
      const items = evs.filter(g => g.start <= we && g.end >= ws).map(g => ({ g, s: g.start > ws ? g.start : ws, e: g.end < we ? g.end : we }))
        .concat(maint.filter(m => m.due >= ws && m.due <= we && calShows(m.item.id)).map(m => ({ m, s: m.due, e: m.due })))
        .concat((S.stocktakes || []).filter(k => !k.done && k.start <= we && k.end >= ws).map(k => ({ k, s: k.start > ws ? k.start : ws, e: k.end < we ? k.end : we })))
        .concat(extEvents(ws, we).map(({ c, x }) => ({ c, x, s: x.s > ws ? x.s : ws, e: x.e < we ? x.e : we })))
        .sort((x, y) => !x.k - !y.k || !!x.c - !!y.c || x.s.localeCompare(y.s) || (y.e > x.e ? 1 : y.e < x.e ? -1 : 0));
      const lanes = []; // lane -> the columns used, as bits
      for (const it of items) { it.c0 = L.diffDays(ws, it.s); it.c1 = L.diffDays(ws, it.e); const bits = (2 << it.c1) - (1 << it.c0); let l = lanes.findIndex(used => !(used & bits)); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] |= bits; it.lane = l; }
      const rows = Math.max(3, lanes.length);
      let h = '';
      for (let c = 0; c < 7; c++) { const d = L.parse(L.addDays(ws, c)), ds = L.toISO(d);
        h += `<div class="bg ${d.getMonth() !== cal.m ? 'o' : ''} ${ds === t ? 't' : ''}" data-act="day" data-d="${ds}" style="grid-column:${c + 1};grid-row:1/-1"></div><div class="n ${d.getMonth() !== cal.m ? 'o' : ''}" style="grid-column:${c + 1};grid-row:1">${d.getDate()}</div>`; }
      for (const it of items) {
        const row = 2 + it.lane, col = `grid-column:${it.c0 + 1}/${it.c1 + 2};grid-row:${row}`;
        if (it.m) { h += `<span class="ev maint" data-act="day" data-d="${it.s}" style="${col}">🔧 ${esc(it.m.item.name)}</span>`; continue; }
        if (it.k) { h += `<span class="ev stk" ${isAdmin() ? 'data-act="nav" data-v="stocktake"' : ''} style="${col}">📋 Stocktake – no bookings</span>`; continue; }
        if (it.c) { h += `<span class="ev ext x${it.c.color} ${it.x.s < ws ? 'cl' : ''} ${it.x.e > we ? 'cr' : ''}" data-act="day" data-d="${it.s}" title="${esc(`${it.c.name}: ${it.x.t}, ${extTime(it.x)}${it.x.l ? ', ' + it.x.l : ''}`)}" style="${col}">${it.x.h ? it.x.h + ' ' : ''}${esc(it.x.t)}</span>`; continue; }
        const g = it.g, cls = g.status === 'returned' ? 'returned' : g.status === 'out' ? (g.end < t ? 'overdue' : 'out') : 'booked';
        h += `<span class="ev ${cls} ${g.start < ws ? 'cl' : ''} ${g.end > we ? 'cr' : ''}" data-act="event" data-k="${esc(g.key)}" title="${esc(g.title + ': ' + g.rows.map(r => r.b.qty + '× ' + r.it.name).join(', '))}" style="${col}">${esc(g.title)}</span>`;
      }
      weeks += `<div class="wk" style="--rows:${rows};grid-template-rows:1.5rem repeat(${rows},1.45rem) .3rem">${h}</div>`;
    }
    return `<div class="row"><button data-act="calprev">‹</button><h2 class="sp" style="text-align:center">${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2><button data-act="calnext">›</button><button data-act="caltoday">Today</button></div>
    <div class="row" style="margin:.4rem 0">${categories().length ? `<select id="calcat" style="max-width:170px"><option value="">All categories</option>${categories().map(c => `<option ${cal.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="__none__" ${cal.cat === '__none__' ? 'selected' : ''}>(none)</option></select>` : ''}<select id="calitem" style="max-width:260px"><option value="">All items</option>${S.items.filter(i => inCat(i, cal.cat)).map(i => `<option value="${i.id}" ${cal.item === i.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>
    <span class="chip booked">Booked</span><span class="chip out">Checked out</span><span class="chip overdue">overdue</span><span class="chip returned">Returned</span><span class="chip maint">🔧 maintenance due</span><span class="sp"></span><button data-act="feeddlg" title="Show these bookings in Google, Apple or Outlook calendar">📅 Add to my calendar</button><button class="pri" data-act="newbooking">+ New booking</button></div>
    ${ext && ext.cals.length ? `<div class="row small" id="extcals" style="margin:.2rem 0 .5rem"><span class="muted">Other calendars:</span>${ext.cals.map(c => `<button class="sm calt" data-act="exttoggle" data-id="${esc(c.id)}" aria-pressed="${!calHide.has(c.id)}" title="Show or hide"><i class="dot x${c.color}"></i>${esc(c.name)}</button>${c.error ? `<span class="muted">⚠ ${esc(c.error)}</span>` : ''}`).join('')}</div>` : ''}
    <div class="cal"><div class="calh">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="h">${d}</div>`).join('')}</div>${weeks}</div>`;
  }
  function eventDialog(key) {
    const g = L.bookingEvents(S).find(x => x.key === key); if (!g) return toast('That booking has changed.');
    dialog(`<h2>${esc(g.title)}</h2><div class="small muted" style="margin-bottom:.4rem">${fd(g.start)} → ${fd(g.end)}</div>${g.rows.map(r => bookingCard(r.b)).join('')}<div class="row"><button class="pri" data-act="newbooking" data-d="${g.start}">+ Book something</button><span class="sp"></span><button data-close>Close</button></div>`);
  }
  function dayDialog(ds) {
    const t = todayStr();
    const gs = L.bookingEvents(S, (b, it) => calShows(it.id)).filter(g => g.start <= ds && g.end >= ds);
    const ms = L.maintenanceList(S.items, t, 9999).filter(m => m.kind === 'task' && m.due === ds && calShows(m.item.id));
    dialog(`<h2>${fd(ds)}</h2>${(S.stocktakes || []).filter(k => !k.done && k.start <= ds && k.end >= ds).map(k => `<div class="alert warn"><div class="sp"><div class="t">📋 Stocktake</div><div class="d">No new bookings on this date.${k.note ? ' ' + esc(k.note) : ''}</div></div></div>`).join('')}${gs.map(g => `<div style="margin:.6rem 0"><div class="row"><b class="sp">${esc(g.title)}</b><span class="small muted">${fd(g.start)} → ${fd(g.end)}</span></div>${g.rows.map(r => bookingCard(r.b)).join('')}</div>`).join('') || '<p class="muted">No bookings.</p>'}
      ${ms.map(m => `<div class="card">🔧 ${esc(m.item.name)}: ${esc(m.task.name)} due</div>`).join('')}
      ${extEvents(ds, ds).map(({ c, x }) => `<div class="card extday"><div class="row"><i class="dot x${c.color}"></i><b class="sp">${esc(x.t)}</b><span class="small muted">${esc(x.s === x.e ? extTime(x) : `${fd(x.s)} ${x.h} → ${fd(x.e)} ${x.he}`)}</span></div><div class="small muted">${esc(c.name)}${x.l ? ' · ' + esc(x.l) : ''}</div></div>`).join('')}
      <div class="row"><button class="pri" data-act="newbooking" data-d="${ds}">+ Book something</button><span class="sp"></span><button data-close>Close</button></div>`);
  }

  /* bookings */
  function bookingStatus(b) {
    const t = todayStr();
    if (b.status === 'out') return b.end < t ? '<span class="tag red">OVERDUE</span>' : '<span class="tag grn">out</span>';
    if (b.status === 'booked') return b.end < t ? '<span class="tag amb">not collected</span>' : '<span class="tag blu">booked</span>';
    return `<span class="tag">${b.status}</span>`;
  }
  function members(b) {
    const m = L.membersFor(S, b.assign);
    return m.length ? `<div class="small muted">👥 ${esc(m.join(', '))}</div>` : '';
  }
  function checkSummary(b) {
    const c = (b.checkLog || [])[b.checkLog ? b.checkLog.length - 1 : 0]; if (!c) return '';
    const f = c.results.filter(x => x.result === 'fail'), p = c.results.filter(x => x.result === 'pass').length;
    return `<div class="small ${f.length ? '' : 'muted'}">☑ Return check: ${p} pass${f.length ? `, <span class="tag red">${f.length} fail</span> ${esc(f.map(x => x.line).join(', '))}` : ''}</div>`;
  }
  function stateSummary(b) {
    const log = b.stateLog || [], fmt = o => Object.entries(o).map(([k, v]) => `${v} ${esc(k)}`).join(', ');
    const tot = {}; log.forEach(l => Object.entries(l.states).forEach(([k, v]) => { tot[k] = (tot[k] || 0) + v; }));
    return (b.pickup ? `<div class="small muted">↗ Took: ${fmt(b.pickup)}</div>` : '') + (log.length ? `<div class="small muted">↩ Came back: ${fmt(tot)}</div>` : '');
  }
  function partners(b) {
    if (!b.bundleGroup) return '';
    const o = S.bookings.filter(x => x.bundleGroup === b.bundleGroup && x.id !== b.id && x.status !== 'cancelled').map(x => (item(x.itemId) || {}).name);
    return o.length ? `<div class="small muted">🔗 booked together with ${esc(o.join(', '))}</div>` : '';
  }
  // "🔗 +Gas bottle ×2" – what booking this item also books
  const alsoTag = i => { const n = L.needsOf(S, i); return n.length ? ` <span class="tag blu" title="Booking ${esc(i.name)} automatically books these too">🔗 + ${n.map(x => (x.per > 1 ? x.per + '× ' : '') + esc(x.item.name)).join(', ')}</span>` : ''; };
  async function loadArchive() { const r = await api('/api/archive', { kind: arcKind, q: bq }); arc = r.ok ? r : { rows: [], error: r.error }; if (view === 'bookings' && bkTab === 'archive') { const p = $('#arcbox'); if (p) p.innerHTML = archiveRows(); } }
  function archiveRows() {
    if (!arc) return '<div class="card muted">Loading…</div>';
    if (!arc.rows.length) return `<div class="card muted">${arc.error ? esc(arc.error) : bq ? 'Nothing in the archive matches that.' : 'The archive is empty. Bookings and activity older than 2 years move here automatically.'}</div>`;
    return arc.rows.map(r => arcKind === 'log' ? `<div class="card small"><b>${esc(r.day)}</b> · ${esc(r.data.msg || '')} <span class="muted">${esc(r.data.who || '')}</span></div>`
      : `<div class="card small"><b>${esc((item(r.data.itemId) || {}).name || 'Removed item')}</b> ×${r.data.qty || 1} · ${esc(r.data.borrower || '')}${r.data.purpose ? ' · ' + esc(r.data.purpose) : ''}<div class="muted">${esc(r.data.start || '')} → ${esc(r.data.end || '')} · ${esc(r.data.status || '')}</div></div>`).join('') + (arc.rows.length >= 200 ? '<div class="small muted">Showing the newest 200. Search to narrow it down.</div>' : '');
  }
  function archiveView() {
    if (!arc || arc.kind !== arcKind) { arc = null; loadArchive(); }
    return `<div class="tabs" style="margin-top:.4rem">${[['booking', 'Old bookings'], ['log', 'Old activity']].map(([k, n]) => `<button data-act="arckind" data-v="${k}" class="${arcKind === k ? 'on' : ''}">${n}</button>`).join('')}</div><div id="arcbox">${archiveRows()}</div>`;
  }
  function bookingCard(b) {
    const it = item(b.itemId) || { name: '(deleted)' };
    const left = b.qty - (b.returned || 0);
    const btns = b.status === 'booked' ? `<button class="sm pri" data-act="checkout" data-id="${b.id}">Check out</button>${canEdit(b)?`<button class="sm" data-act="cancel" data-id="${b.id}">Cancel</button>`:''}`
      : b.status === 'out' ? `<button class="sm pri" data-act="return" data-id="${b.id}">Return</button>` : '';
    const edt = canEdit(b) ? `<button class="sm" data-act="editbooking" data-id="${b.id}">✎ Edit</button>` : '';
    return `<div class="card row tap" data-act="item" data-id="${b.itemId}"><div class="sp"><b>${b.qty}× ${esc(it.name)}</b> ${bookingStatus(b)}${b.status === 'out' && b.returned ? ` <span class="tag amb">${left} still out</span>` : ''}
      <div class="small muted">${esc(b.borrower)}${b.purpose ? ' · ' + esc(b.purpose) : ''} · ${fd(b.start)} → ${fd(b.end)}</div>
      ${b.driver ? `<div class="small muted">🚗 ${esc(L.DRIVER)}: ${esc(b.driver)}</div>` : ''}${b.createdBy ? `<div class="small muted">👤 Responsible: ${esc(b.createdBy)}${canEdit(b) ? ` · <a href="#" data-act="handover" data-id="${b.id}">hand over</a>` : ''}</div>` : ''}${members(b)}${partners(b)}${seriesTag(b)}${checkSummary(b)}${stateSummary(b)}</div>${edt}${btns}</div>`;
  }
  function bookings() {
    const t = todayStr();
    const f = { active: b => b.status === 'out' || (b.status === 'booked' && b.end >= t),
      overdue: b => (b.status === 'out' && b.end < t) || (b.status === 'booked' && b.end < t),
      past: b => b.status === 'returned' || b.status === 'cancelled', archive: () => false }[bkTab];
    const qq = bq.toLowerCase(), hit = b => !qq || [b.borrower, b.purpose, b.driver, b.createdBy, (item(b.itemId) || {}).name].join(' ').toLowerCase().includes(qq);
    const xs = S.bookings.filter(f).filter(hit).sort((a, b) => bkTab === 'past' ? b.end.localeCompare(a.end) : a.start.localeCompare(b.start));
    const shown = bkTab === 'active' ? foldSeries(xs) : (foldSeries.more = {}, xs);
    return `<div class="row"><h2 class="sp">Bookings</h2>${can() ? `${canScan() ? '<button data-act="scan" data-m="out">📷 Scan</button>' : ''}<details class="bulk"><summary class="btn">Bulk ▾</summary><div class="menu"><button data-act="massbook">+ Mass booking</button><button data-act="masscheckout">✔ Mass check-out</button><button data-act="massreturn">↩ Mass return</button></div></details><button data-act="newbooking" class="pri">+ New booking</button>` : ''}</div>
    <input id="bq" type="search" placeholder="Search by person, item, patrol or purpose…" value="${esc(bq)}" style="margin-bottom:.5rem">
    <div class="tabs">${[['active', 'Out & upcoming'], ['overdue', 'Overdue'], ['past', 'History']].concat(can() ? [['archive', 'Archive']] : []).map(([k, n]) => `<button data-act="bktab" data-v="${k}" class="${bkTab === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${bkTab === 'archive' ? archiveView() : shown.map(bookingCard).join('') || `<div class="card muted">${bq ? 'No bookings match that search.' : bkTab === 'overdue' ? '🎉 Nothing is overdue.' : bkTab === 'past' ? 'No history yet.' : 'No bookings yet. Tap <b>+ New booking</b> to reserve some gear.'}</div>`}`;
  }
  /* who is the booking for: patrol / event / event patrol / someone else */
  let as = {};
  const opt = (v, label, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
  function membersField(prefix, label) {
    return `<label>${label}</label><textarea name="${prefix}_members" rows="3" placeholder="One name per line">${esc(as[prefix + '_members'])}</textarea>
      <div class="small muted">You're only asked this once – next time just pick the patrol. Edit members any time under Patrols &amp; Events.</div>`;
  }
  function assignHtml() {
    const t = as.type || 'patrol', ps = S.patrols || [], evs = S.events || [];
    let h = `<label>Who is it for?</label><select name="atype" data-as>${[['patrol', 'A patrol'], ['event', 'An event'], ['eventPatrol', 'A patrol at an event'], ['other', 'Someone else']].map(([v, n]) => opt(v, n, t === v)).join('')}</select>`;
    const evSel = () => `<label>Event</label><select name="eventId" data-as>${opt('', 'Choose…', !as.eventId)}${evs.map(e => opt(e.id, e.name + (e.start ? ' (' + fd(e.start) + ')' : ''), as.eventId === e.id)).join('')}${opt('__new', '➕ New event…', as.eventId === '__new')}</select>
      ${(() => { const ev = evs.find(e => e.id === as.eventId); return ev && ev.start ? `<div class="small muted" style="margin-top:.3rem">📅 ${esc(ev.name)} runs ${fd(ev.start)}${ev.end && ev.end !== ev.start ? ' → ' + fd(ev.end) : ''}. The dates above were filled in from it – <b>you can change the return date</b> if this comes back earlier or later than the event ends. It won't change the event. <a href="#" data-act="useevent">Use event dates</a></div>` : ''; })()}
      ${as.eventId === '__new' ? `<div class="two"><div><label>Event name</label><input name="ne_name" value="${esc(as.ne_name)}" placeholder="e.g. Summer Camp"></div><div></div></div>
      <div class="two"><div><label>Starts</label><input type="date" name="ne_start" value="${esc(as.ne_start || (document.querySelector('#bk-start') || {}).value || '')}"></div><div><label>Ends</label><input type="date" name="ne_end" value="${esc(as.ne_end || '')}"></div></div>` : ''}`;
    if (t === 'patrol') {
      h += `<label>Patrol</label><select name="patrolId" data-as>${opt('', 'Choose…', !as.patrolId)}${ps.map(p => opt(p.id, p.name, as.patrolId === p.id)).join('')}${opt('__new', '➕ New patrol…', as.patrolId === '__new')}</select>`;
      if (as.patrolId === '__new') h += `<label>Patrol name</label><input name="np_name" value="${esc(as.np_name)}" placeholder="e.g. Eagles">` + membersField('np', 'Members (optional)');
    } else if (t === 'event') h += evSel();
    else if (t === 'eventPatrol') {
      h += evSel();
      const ev = evs.find(e => e.id === as.eventId);
      if (as.eventId === '__new' || ev) {
        h += `<label>Patrol at this event</label><select name="epId" data-as>${opt('', 'Choose…', !as.epId)}${ev ? (ev.patrols || []).map(p => opt(p.id, p.name, as.epId === p.id)).join('') : ''}${opt('__new', '➕ New patrol for this event…', as.epId === '__new')}</select>`;
        if (as.epId === '__new') h += `<label>Patrol name</label><input name="nep_name" value="${esc(as.nep_name)}" placeholder="e.g. Owls">` + membersField('nep', 'Who is in this patrol?');
      }
    } else h += `<label>Name</label><input name="borrower" value="${esc(as.borrower)}" list="borrowers" placeholder="e.g. a leader or parent"><datalist id="borrowers">${borrowers().map(b => `<option value="${esc(b)}">`).join('')}</datalist>`;
    return h;
  }
  // Create anything new that was typed in (patrol / event / event patrol), then return the assignment.
  async function resolveAssign(d) {
    const t = d.atype;
    if (t === 'other') return { ok: true, assign: null };
    let eventId = d.eventId, patrolId = d.patrolId, epId = d.epId;
    if (t === 'patrol') {
      if (!patrolId) return { ok: false, error: 'Choose a patrol.' };
      if (patrolId === '__new') { const r = await call('savePatrol', { name: d.np_name, members: d.np_members }); if (!r.ok) return r; patrolId = r.id; }
      return { ok: true, assign: { type: 'patrol', patrolId } };
    }
    if (!eventId) return { ok: false, error: 'Choose an event.' };
    if (eventId === '__new') { const r = await call('saveEvent', { name: d.ne_name, start: d.ne_start, end: d.ne_end }); if (!r.ok) return r; eventId = r.id; }
    if (t === 'event') return { ok: true, assign: { type: 'event', eventId } };
    if (!epId) return { ok: false, error: 'Choose a patrol.' };
    if (epId === '__new') { const r = await call('saveEventPatrol', { eventId, name: d.nep_name, members: d.nep_members }); if (!r.ok) return r; epId = r.id; }
    return { ok: true, assign: { type: 'eventPatrol', eventId, epId } };
  }
  function bindAssign() {
  $('#dlg').onchange = e => {
    if (!e.target.hasAttribute('data-as')) return;
    as = Object.assign(as, Object.fromEntries(new FormData($('#dlg form'))));
    as.type = as.atype || as.type;
    if (e.target.name === 'atype') { as.eventId = as.epId = as.patrolId = ''; }
    if (e.target.name === 'eventId') as.epId = '';
    $('#as-box').innerHTML = assignHtml(); linkDates($('#as-box'));
    const ev = (S.events || []).find(x => x.id === as.eventId);
    const co = $('#dlg [name=co]');
      if (e.target.name === 'eventId' && ev && ev.start) {
        if (co && co.checked) { const t = todayStr(), en = ev.end || ev.start; $('#bk-end').value = en < t ? t : en; }
        else { $('#bk-start').value = ev.start; $('#bk-end').value = ev.end || ev.start; }
        $('#bk-start').dispatchEvent(new Event('change'));
      }
  };
  }
  // "Check out now" means they're taking it today: lock the start date to today.
  function bindCheckoutNow() {
    const co = $('#dlg [name=co]'), st = $('#bk-start'), en = $('#bk-end'); if (!co) return;
    co.addEventListener('change', () => {
      const t = todayStr();
      if (co.checked) { st.value = t; st.readOnly = true; st.tabIndex = -1; st.style.pointerEvents = 'none'; st.style.background = '#eef1ef'; st.title = 'Locked to today because it is being checked out now'; en.min = t; if (en.value < t) en.value = t; }
      else { st.readOnly = false; st.tabIndex = 0; st.style.pointerEvents = ''; st.style.background = ''; st.title = ''; en.min = st.value || ''; }
      st.dispatchEvent(new Event('input', { bubbles: true })); st.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  // Admins can edit any booking; everyone else only the ones they made.
  const canEdit = b => (b.status === 'booked' || b.status === 'out') && me && (me.role === 'admin' || (me.role === 'leader' && !!b.createdBy && b.createdBy === me.name));
  // Driver / skipper: asked for (and required) only when a booked item, or one it brings along, needs one.
  const drivers = () => [...new Set(S.bookings.map(b => b.driver).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const driverBox = v => `<div id="drv-box" hidden><label>${esc(L.DRIVER)} <span class="muted small" id="drv-for"></span></label><input name="driver" id="drv-in" list="drvlist" value="${esc(v || '')}" maxlength="60" placeholder="Who is driving or skippering?" autocomplete="off"><datalist id="drvlist">${drivers().map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>`;
  function showDriver(items) {
    const box = $('#drv-box'); if (!box) return; const need = items.filter(i => i.needsDriver);
    box.hidden = !need.length; $('#drv-in').required = need.length > 0; $('#drv-for').textContent = need.length ? '(required for ' + need.map(i => i.name).join(', ') + ')' : '';
  }
  // "Repeat" on a new booking: every 1, 2 or 4 weeks until a date
  const repeatBox = () => `<label>Repeat</label><select name="rp" id="rp-every"><option value="">Doesn't repeat</option><option value="7">Every week</option><option value="14">Every 2 weeks</option><option value="28">Every 4 weeks</option></select>
      <div id="rp-more" hidden><label>Last one starts on or before</label><input type="date" name="rpuntil" id="rp-until">
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit;font-size:.95rem;margin-top:.5rem"><input type="checkbox" name="rpskip"> Skip dates that aren't free</label><div id="rp-sum" class="small muted" style="margin-top:.3rem"></div></div>`;
  const readRepeat = d => d.rp ? { every: +d.rp, until: d.rpuntil, skip: d.rpskip === 'on' } : undefined;
  const repeatToast = r => `Booked ${r.dates} dates${r.skipped.length ? ` – skipped ${r.skipped.map(fd).join(', ')}` : ''}`;
  function bindRepeat() {
    const ev = $('#rp-every'), un = $('#rp-until'), st = $('#bk-start'), en = $('#bk-end'); if (!ev) return;
    const upd = () => {
      $('#rp-more').hidden = !ev.value; un.required = !!ev.value; un.min = st.value || ''; if (st.value) un.max = L.addDays(st.value, 366);
      if (ev.value && !un.value && st.value) un.value = L.addDays(st.value, ev.value * (ev.value === '7' ? 9 : 5));
      if (!ev.value) return; const r = L.repeatDates(st.value, en.value, { every: ev.value, until: un.value });
      $('#rp-sum').textContent = r.ok ? `${r.dates.length} bookings: ${fd(r.dates[0].start)}, ${fd(r.dates[1].start)}${r.dates.length > 2 ? ` … ${fd(r.dates[r.dates.length - 1].start)}` : ''}.${($('#dlg [name=co]') || {}).checked ? ' Only the first is checked out now.' : ''}` : r.error;
    };
    [ev, un, st, en].forEach(x => { x.addEventListener('input', upd); x.addEventListener('change', upd); }); if ($('#dlg [name=co]')) $('#dlg [name=co]').addEventListener('change', upd);
  }
  // Of a repeating booking only the next one is listed; the rest are behind "Show".
  const openSeries = new Set();
  function foldSeries(bs) {
    const first = {}, more = {};
    bs.filter(b => b.series && b.status === 'booked').sort((a, b) => a.start.localeCompare(b.start)).forEach(b => { const k = b.series + b.itemId; if (first[k]) more[first[k]] = (more[first[k]] || 0) + 1; else first[k] = b.id; });
    foldSeries.more = more; const keep = new Set(Object.values(first));
    return bs.filter(b => !b.series || b.status !== 'booked' || keep.has(b.id) || openSeries.has(b.series));
  }
  const seriesTag = b => { if (!b.series) return ''; const n = (foldSeries.more || {})[b.id] || 0, every = b.every === 7 ? 'every week' : `every ${b.every / 7} weeks`;
    return `<div class="small muted">🔁 Repeats ${every}${n && b.status === 'booked' ? ` · ${n} more date${n === 1 ? '' : 's'} booked${view === 'bookings' || view === 'dashboard' ? ` · <a href="#" data-act="series" data-id="${b.series}">${openSeries.has(b.series) ? 'hide' : 'show'}</a>` : ''}` : ''}</div>`; };
  function bookingForm(pre, edit) {
    pre = pre || {};
    const out = !!edit && edit.status === 'out'; // already collected: only the return date and purpose can change
    as = { type: pre.assign ? pre.assign.type : (edit ? 'other' : 'patrol'), patrolId: (pre.assign || {}).patrolId, eventId: (pre.assign || {}).eventId, epId: (pre.assign || {}).epId, borrower: edit && !pre.assign ? edit.borrower : undefined };
    const t = todayStr();
    if (!S.items.length) return toast('Add an item first.');
    dialog(`<h2>${edit ? 'Edit booking' : 'New booking'}</h2>${out ? '<p class="small muted" style="margin-top:0">This is already checked out, so only the return date and purpose can change.</p>' : ''}${edit && edit.bundleGroup ? '<p class="small muted" style="margin-top:0">🔗 Bundled items change together.</p>' : ''}<form>
      <label>Item</label><select name="itemId" id="bk-item" ${edit ? 'disabled' : ''}>${S.items.map(i => `<option value="${i.id}" ${pre.itemId === i.id ? 'selected' : ''}>${esc(i.name)}${i.code ? ' [' + esc(i.code) + ']' : ''}</option>`).join('')}</select>
      <div class="two"><div><label>From</label><input type="date" name="start" id="bk-start" value="${pre.start || t}" ${out ? 'disabled' : ''} required></div>
      <div><label>Until (returned by)</label><input type="date" name="end" id="bk-end" value="${pre.end || pre.start || t}" required></div></div>
      <label>Quantity</label><input type="number" name="qty" id="bk-qty" min="1" value="${edit ? edit.qty : 1}" ${out ? 'disabled' : ''} style="max-width:140px">
      <div id="as-box" ${out ? 'hidden' : ''}>${assignHtml()}</div>
      <label>Purpose (optional)</label><input name="purpose" value="${esc(edit ? edit.purpose : '')}" placeholder="e.g. Summer camp">
      ${driverBox(edit ? edit.driver : '')}
      ${edit ? (edit.series ? '<p class="small muted">🔁 This changes only this date. The other repeats stay as they are.</p>' : '') : repeatBox()}
      ${edit ? '' : `<label style="display:flex;gap:.5rem;align-items:center;color:inherit;font-size:.95rem;margin-top:.7rem"><input type="checkbox" name="co"> <b style="white-space:nowrap">Check out now</b> <span class="muted small">(they're taking it away today – skips the separate check-out step)</span></label>`}
      <div id="co-states"></div>
      <div id="bk-av" class="small" style="margin-top:.5rem"></div><div class="err"></div>
      <div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">${edit ? 'Save changes' : 'Book it'}</button></div></form>`,
      async d => {
        if (edit) {
          const a = out ? { ok: true, assign: edit.assign } : await resolveAssign(d); if (!a.ok) return a;
          const r = await call('editBooking', edit.id, { start: d.start, end: d.end, qty: d.qty, borrower: d.borrower, assign: a.assign, purpose: d.purpose, driver: d.driver });
          if (r.ok) toast('Booking updated'); return r;
        }
        const a = await resolveAssign(d); if (!a.ok) return a;
        const bit = item(d.itemId), r = await call('createBooking', Object.assign({}, d, { repeat: readRepeat(d), assign: a.assign, checkOut: d.co === 'on', states: d.co === 'on' && hasStates(bit) ? readStates(bit, d, 'cst', L.readyOf(bit)) : undefined, extraStates: d.co === 'on' ? extraStatesFor([{ itemId: d.itemId, qty: parseInt(d.qty, 10) }], d) : undefined })); if (r.ok) toast(r.dates ? repeatToast(r) : (d.co === 'on' ? 'Booked and checked out' : 'Booked') + (r.bookings && r.bookings.length > 1 ? ` – ${r.bookings.length} bundled items` : '')); return r;
      });
    bindAssign(); bindCheckoutNow(); bindRepeat();
    const upd = () => {
      const it = item($('#bk-item').value), s = $('#bk-start').value, e = $('#bk-end').value;
      { const grp = edit && edit.bundleGroup ? S.bookings.filter(x => x.bundleGroup === edit.bundleGroup).map(x => item(x.itemId)) : it ? [it].concat(L.needsOf(S, it).map(x => x.item)) : []; showDriver(grp.filter(Boolean)); }
      if (!it || !s || !e || e < s) { $('#bk-av').textContent = ''; return; }
      { const k = L.stocktakeBlock(S, s, e, edit); if (k) { $('#bk-av').innerHTML = `<span class="tag red">📋 ${esc(k)}</span>`; return; } }
      const excl = {}; if (edit) S.bookings.filter(x => edit.bundleGroup ? x.bundleGroup === edit.bundleGroup : x.id === edit.id).forEach(x => { excl[x.itemId] = x.id; });
      const mb = L.maxBookable(S, it, s, e, todayStr(), excl), av = mb.max, parts = mb.parts;
      $('#bk-av').innerHTML = parts.length === 1 ? `<span class="tag ${av ? 'grn' : 'red'}">${av} of ${it.total} available</span> for those dates`
        : `<div>${parts.map(x => `<span class="tag ${x.can ? 'grn' : 'red'}">${esc(x.item.name)}: ${x.free} free</span>`).join(' ')}</div><div style="margin-top:.3rem">🔗 This also books ${parts.slice(1).map(x => `<b>${x.per}× ${esc(x.item.name)}</b>`).join(', ')} for each ${esc(it.name)}. You can book up to <b>${av}</b>.</div>`;
      $('#bk-qty').max = av || 1;
    };
    ['bk-item', 'bk-start', 'bk-end'].forEach(id => $('#' + id).oninput = upd);
    const coBox = () => { // "check out now" for something with states, or that brings something with states: ask for the condition here
      const co = $('#dlg [name=co]'), box = $('#co-states'), it = item($('#bk-item').value), q = parseInt($('#bk-qty').value, 10) || 0; if (!box) return;
      if (!(co && co.checked && it)) { box.innerHTML = ''; return; }
      box.innerHTML = (hasStates(it) ? stateInputs(it, 'cst', 'co', q, L.readyOf(it)) : '') + (q >= 1 ? extraStateBlocks([{ itemId: it.id, qty: q }]) : '');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    };
    ['bk-item', 'bk-qty'].forEach(id => $('#' + id).addEventListener('input', coBox)); $('#dlg [name=co]') && $('#dlg [name=co]').addEventListener('change', coBox);
    $('#bk-start').addEventListener('change', () => { if ($('#bk-end').value < $('#bk-start').value) $('#bk-end').value = $('#bk-start').value; upd(); });
    upd();
  }
  function massBookingForm(pre) {
    pre = pre || {};
    if (!S.items.length) return toast('Add an item first.');
    const t = todayStr();
    as = { type: pre.assign ? pre.assign.type : 'patrol', patrolId: (pre.assign || {}).patrolId, eventId: (pre.assign || {}).eventId, epId: (pre.assign || {}).epId };
    dialog(`<h2>Mass booking</h2><p class="small muted" style="margin-top:0">Book lots of items for the same people and dates. If anything isn't available, nothing is booked.</p><form>
      <div class="two"><div><label>From</label><input type="date" name="start" id="bk-start" value="${pre.start || t}" required></div>
      <div><label>Until (returned by)</label><input type="date" name="end" id="bk-end" value="${pre.end || pre.start || t}" required></div></div>
      <div id="as-box">${assignHtml()}</div>
      <label>Purpose (optional)</label><input name="purpose" placeholder="e.g. Summer camp">
      ${repeatBox()}
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit;font-size:.95rem;margin-top:.7rem"><input type="checkbox" name="co"> <b style="white-space:nowrap">Check out now</b> <span class="muted small">(they're taking it away today – skips the separate check-out step)</span></label>
      ${(S.kits || []).length ? `<div class="card" style="background:#f7faf8"><label style="margin-top:0">Start from a standard kit</label><div class="row"><select id="mb-kit" class="sp">${S.kits.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join('')}</select><button type="button" data-act="addkit">Fill in</button></div>
        <div class="small muted" id="mb-kitnote" style="margin-top:.3rem">${esc(S.kits[0].note || '')}</div>
        <div class="row" style="margin-top:.4rem"><span class="small sp">How many patrols / groups?</span><input type="number" id="mb-kitn" min="1" max="50" value="${kitMult(pre)}" style="width:70px"></div>
        <div class="small muted">Quantities are suggestions – change any of them below. Press again to add another kit.</div></div>` : ''}
      ${driverBox('')}
      <h3>Items</h3><input id="mb-q" type="search" placeholder="Filter items…" style="margin-bottom:.4rem">
      <div id="mb-items" style="max-height:38vh;overflow:auto">${S.items.slice().sort((a, b) => a.name.localeCompare(b.name)).map(i => `<div class="card row mbrow" style="margin:.25rem 0;padding:.35rem .6rem" data-n="${esc((i.name + ' ' + i.code + ' ' + i.category).toLowerCase())}"><div class="sp"><b>${esc(i.name)}</b>${i.code ? ` <span class="tag">${esc(i.code)}</span>` : ''}${alsoTag(i)} <span class="small" data-av="${i.id}"></span></div><input type="number" name="q_${i.id}" min="0" value="0" style="width:80px">${hasStates(i) ? `<div data-mbs="${i.id}" hidden style="flex-basis:100%">${stateRowHtml(i, 'ms_' + i.id + '_', 'mb_' + i.id, 0, L.readyOf(i))}</div>` : ''}</div>`).join('')}</div>
      <div id="mb-extra"></div>
      <div id="mb-sum" class="small muted" style="margin-top:.4rem"></div><div class="err"></div>
      <div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Book everything</button></div></form>`,
      async d => {
        const lines = Object.keys(d).filter(k => k.startsWith('q_') && parseInt(d[k], 10) > 0).map(k => { const it = item(k.slice(2)); return { itemId: k.slice(2), qty: parseInt(d[k], 10), states: d.co === 'on' && hasStates(it) ? readStates(it, d, `ms_${it.id}_`, L.readyOf(it)) : undefined }; });
        if (!lines.length) return { ok: false, error: 'Enter a quantity for at least one item.' };
        const a = await resolveAssign(d); if (!a.ok) return a;
        const r = await call('createBookings', { assign: a.assign, borrower: d.borrower, start: d.start, end: d.end, purpose: d.purpose, driver: d.driver, lines, repeat: readRepeat(d), checkOut: d.co === 'on', extraStates: d.co === 'on' ? extraStatesFor(lines.slice().sort((x, y) => x.itemId.localeCompare(y.itemId)), d) : undefined });
        if (r.ok) toast(r.dates ? repeatToast(r) : `${d.co === 'on' ? 'Booked and checked out' : 'Booked'} ${r.count} item${r.count === 1 ? '' : 's'}${r.count > lines.length ? ' (incl. bundled items)' : ''}`); return r;
      });
    bindAssign(); bindCheckoutNow(); bindRepeat();
    { const ks = $('#mb-kit'); if (ks) ks.onchange = () => { $('#mb-kitnote').textContent = ((S.kits || []).find(k => k.id === ks.value) || {}).note || ''; }; }
    const upd = () => {
      const s0 = $('#bk-start').value, e0 = $('#bk-end').value, ok = s0 && e0 && e0 >= s0;
      let n = 0, u = 0;
      const free = {}; // an item can only be booked as far as the things it brings along allow
      if (ok) for (const it of S.items) free[it.id] = L.maxBookable(S, it, s0, e0, todayStr()).max;
      for (const it of S.items) {
        const span = $(`#dlg [data-av="${it.id}"]`), inp = $(`#dlg [name="q_${it.id}"]`); if (!span) continue;
        if (ok) { const av = free[it.id]; span.className = 'small tag ' + (av ? 'grn' : 'red'); span.textContent = `${av} of ${it.total} free`; inp.max = av; if (parseInt(inp.value, 10) > av) inp.value = av; }
        const q = parseInt(inp.value, 10) || 0; if (q > 0) { n++; u += q; }
        const wrap = $(`#dlg [data-mbs="${it.id}"]`);
        if (wrap) { // gas bottles etc: ask for their condition when checking out now
          const show = $('#dlg [name=co]').checked && q > 0;
          if (show && !wrap.dataset.dirty) wrap.querySelectorAll('input[type=number]').forEach((x, k) => { x.value = k === 0 ? q : 0; });
          wrap.hidden = !show;
        }
      }
      { // things that come along automatically and have states (e.g. gas bottles for a BBQ), when checking out now
        const box = $('#mb-extra'), co = $('#dlg [name=co]').checked;
        const lines = co ? S.items.map(i => ({ itemId: i.id, qty: parseInt(($(`#dlg [name="q_${i.id}"]`) || {}).value, 10) || 0 })).filter(l => l.qty > 0).sort((x, y) => x.itemId.localeCompare(y.itemId)) : [];
        const html = lines.length ? extraStateBlocks(lines) : '', sig = html.replace(/value="\d+"/g, m => m);
        if (box.dataset.sig !== sig) { box.innerHTML = html; box.dataset.sig = sig; box.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      showDriver([...new Set(S.items.filter(i => (parseInt(($(`#dlg [name="q_${i.id}"]`) || {}).value, 10) || 0) > 0).flatMap(i => [i].concat(L.needsOf(S, i).map(x => x.item))))]);
      document.dispatchEvent(new Event('input'));
      { const k = ok && L.stocktakeBlock(S, s0, e0); if (k) { $('#mb-sum').innerHTML = `<span class="tag red">📋 ${esc(k)}</span>`; return; } }
      $('#mb-sum').textContent = n ? `${n} item type${n === 1 ? '' : 's'}, ${u} unit${u === 1 ? '' : 's'} selected` : 'Nothing selected yet.';
    };
    $('#dlg form').addEventListener('input', e => {
      if (e.target.id === 'mb-q') { const q = e.target.value.toLowerCase(); document.querySelectorAll('#dlg .mbrow').forEach(r => r.style.display = r.dataset.n.includes(q) ? '' : 'none'); return; } upd(); });
    $('#dlg form').addEventListener('change', () => setTimeout(upd, 0));
    $('#dlg form').addEventListener('input', e => { const w = e.isTrusted && e.target.closest && e.target.closest('[data-mbs]'); if (w) w.dataset.dirty = '1'; }); // typed by hand: stop auto-filling
    upd();
  }
  /* mass check-out and mass return: bookings grouped by who has/wants them */
  const groupBy = bs => { const g = {}; for (const b of bs) (g[b.borrower] = g[b.borrower] || []).push(b); return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0])); };
  // choosing Fail on a checklist line pre-fills "1 damaged" so the failure reaches the maintenance list
  document.addEventListener('change', e => {
    if (!(e.target.matches && e.target.matches('#dlg input[type=radio][value=fail]') && e.target.checked)) return;
    const scope = e.target.closest('[data-chk]'), key = scope && scope.dataset.chk;
    const dq = key === 'one' ? $('#dlg [name=dq]') : $(`#dlg [name="d_${key}"]`);
    if (dq && !(parseInt(dq.value, 10) > 0)) dq.value = 1;
    if (key !== 'one') { const row = $(`#dlg [name="r_${key}"]`); if (row) row.checked = true; }
  });
  function groupToggle() {
    $('#dlg form').addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.grp !== undefined) document.querySelectorAll(`#dlg [data-in="${CSS.escape(t.dataset.grp)}"]`).forEach(c => { c.checked = t.checked; });
      if (t.dataset.all !== undefined) document.querySelectorAll('#dlg [data-in],#dlg [data-grp]').forEach(c => { c.checked = t.checked; });
      const n = document.querySelectorAll('#dlg [data-in]:checked').length; const sm = $('#mm-sum'); if (sm) sm.textContent = n ? n + ' selected' : 'Nothing selected';
    });
    $('#dlg form').addEventListener('input', e => {
      if (e.target.id !== 'mm-q') return; const q = e.target.value.toLowerCase();
      document.querySelectorAll('#dlg .mm-grp').forEach(g => { let any = false; g.querySelectorAll('.mm-row').forEach(r => { const hit = r.dataset.n.includes(q) || g.dataset.n.includes(q); r.style.display = hit ? '' : 'none'; any = any || hit; }); g.style.display = any ? '' : 'none'; });
    });
  }
  // pre: what was just scanned, { bookingId: { units: [numbers], qty } }. Only those bookings are listed, ready ticked.
  const scannedNote = (b, p) => p && p.units.length ? `<div class="small muted" style="margin-left:1.4rem">📷 ${p.units.slice().sort((x, y) => x - y).map(n => '#' + n).join(', ')}${b.status === 'booked' && (b.units || []).length + p.units.length < b.qty ? ` · <b>all ${b.qty} will be marked as out</b>, but only ${p.units.length} scanned` : ''}</div>` : '';
  function massCheckoutForm(pre) {
    const t = todayStr(), bs = (pre ? S.bookings.filter(b => pre[b.id]) : foldSeries(S.bookings.filter(b => b.status === 'booked' && b.end >= t))).sort((a, b) => a.start.localeCompare(b.start));
    if (!bs.length) return toast('Nothing is waiting to be collected.');
    dialog(`<h2>${pre ? 'Check out what you scanned' : 'Mass check-out'}</h2><p class="small muted" style="margin-top:0">Tick everything being handed over. If any item can't be checked out, none are.</p><form>
      <div class="row"><input id="mm-q" type="search" placeholder="Filter by person, patrol or item…" class="sp"><label style="margin:0;color:inherit"><input type="checkbox" data-all> All</label></div>
      <div style="max-height:52vh;overflow:auto;margin-top:.4rem">${groupBy(bs).map(([who, rows]) => `<div class="card mm-grp" data-n="${esc(who.toLowerCase())}"><label style="margin:0;color:inherit"><input type="checkbox" data-grp="${esc(who)}"> <b>${esc(who)}</b></label>
        ${rows.map(b => { const it = item(b.itemId) || { name: '?' }, later = b.start > t; return `<label class="mm-row" data-n="${esc(it.name.toLowerCase())}" style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:.3rem 0 0 1.4rem"><input type="checkbox" name="c_${b.id}" data-in="${esc(who)}" ${later && !pre ? '' : 'checked'}> <span>${b.qty}× ${esc(it.name)} <span class="small muted">${fd(b.start)} → ${fd(b.end)}</span>${later ? ' <span class="tag blu">starts later</span>' : ''}</span></label>${scannedNote(b, pre && pre[b.id])}${hasStates(it) && b.status === 'booked' ? `<input type="hidden" name="q_${b.id}" value="${b.qty}"><div style="margin-left:1.4rem">${stateRowHtml(it, 's_' + b.id + '_', b.id, b.qty, L.readyOf(it))}</div>` : ''}`; }).join('')}</div>`).join('')}</div>
      <div id="mm-sum" class="small muted"></div><div class="err"></div>
      <div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Check out selected</button></div></form>`,
      async d => {
        const ids = Object.keys(d).filter(k => k.startsWith('c_')).map(k => k.slice(2)).map(id => { const it = item((S.bookings.find(x => x.id === id) || {}).itemId); const units = pre && pre[id] ? pre[id].units : []; return hasStates(it) || units.length ? { id, units, states: hasStates(it) && d['q_' + id] ? readStates(it, d, `s_${id}_`, L.readyOf(it)) : undefined } : id; });
        const r = await call('checkOutMany', ids); if (r.ok) { if (pre) scan = null; toast(`Checked out ${r.count} booking${r.count === 1 ? '' : 's'}`); } return r;
      });
    groupToggle(); $('#dlg form').dispatchEvent(new Event('change'));
  }
  function massReturnForm(pre) {
    const t = todayStr(), bs = S.bookings.filter(b => b.status === 'out' && (!pre || pre[b.id])).sort((a, b) => a.end.localeCompare(b.end));
    if (!bs.length) return toast('Nothing is out at the moment.');
    dialog(`<h2>${pre ? 'Return what you scanned' : 'Mass return'}</h2><p class="small muted" style="margin-top:0">Tick what's coming back. Change the number if some are missing (the rest stay out), and note anything damaged – it goes on the maintenance list. If any line is wrong, nothing is returned.</p><form>
      <div class="row"><input id="mm-q" type="search" placeholder="Filter by person, patrol or item…" class="sp"><label style="margin:0;color:inherit"><input type="checkbox" data-all> All</label></div>
      <div style="max-height:52vh;overflow:auto;margin-top:.4rem">${groupBy(bs).map(([who, rows]) => `<div class="card mm-grp" data-n="${esc(who.toLowerCase())}"><label style="margin:0;color:inherit"><input type="checkbox" data-grp="${esc(who)}"> <b>${esc(who)}</b></label>
        ${rows.map(b => { const it = item(b.itemId) || { name: '?', checklist: '' }, left = b.qty - (b.returned || 0), back = pre ? Math.min(left, pre[b.id].units.length || left) : left;
          return `<div class="mm-row" data-n="${esc(it.name.toLowerCase())}" style="margin:.4rem 0 0 1.4rem;padding-top:.3rem;border-top:1px solid var(--bd)"><label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:0"><input type="checkbox" name="r_${b.id}" data-in="${esc(who)}" ${pre ? 'checked' : ''}> <span>${left}× ${esc(it.name)} ${b.end < t ? '<span class="tag red">overdue</span>' : `<span class="small muted">due ${fd(b.end)}</span>`}</span></label>${scannedNote(b, pre && pre[b.id])}
          <div class="row small" style="margin-top:.25rem"><span>Returning</span><input type="number" name="q_${b.id}" min="1" max="${left}" value="${back}" style="width:64px"><span>Damaged</span><input type="number" name="d_${b.id}" min="0" max="${left}" value="0" style="width:64px"><input name="n_${b.id}" placeholder="What's wrong? (if damaged)" class="sp" style="min-width:140px"></div>
 ${(it.returnStates || []).length ? `<div class="small" data-states="${b.id}" style="margin-top:.25rem"><div class="row"><span class="muted">Condition:</span>${it.returnStates.map((nm, i) => `<label style="margin:0;color:inherit;display:flex;gap:.25rem;align-items:center">${esc(nm)} <input type="number" name="s_${b.id}_${i}" min="0" value="0" style="width:60px"></label>`).join('')}</div><div class="row" style="margin-top:.2rem">${it.returnStates.map((nm, i) => `<button type="button" class="sm" data-act="allstate" data-scope="${b.id}" data-i="${i}">All ${esc(nm)}</button>`).join('')}<span class="sp"></span><span class="muted" data-statesum="${b.id}"></span></div></div>` : ''}
          ${L.checklistLines(it).length ? `<details class="small" data-chk="${b.id}" ${it.checklistRequired ? 'open' : ''}><summary class="muted">Return checklist ${it.checklistRequired ? '<span class="tag red">compulsory – pass or fail each</span>' : '(optional)'}</summary>${checkRows(L.checklistLines(it), 'k_' + b.id + '_', false)}<button type="button" class="sm" data-act="allpass" data-scope="${b.id}">✔ Mark all pass</button></details>` : ''}</div>`; }).join('')}</div>`).join('')}</div>
      <div id="mm-sum" class="small muted"></div><div class="err"></div>
      <div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Return selected</button></div></form>`,
      async d => {
        const entries = Object.keys(d).filter(k => k.startsWith('r_')).map(k => { const id = k.slice(2); const bk = S.bookings.find(x => x.id === id), n = L.checklistLines(item(bk.itemId)).length; return { id, units: pre && pre[id] ? pre[id].units : undefined, qty: parseInt(d['q_' + id], 10), damaged: [{ qty: d['d_' + id], note: d['n_' + id] }], checks: Array.from({ length: n }, (_, i) => d[`k_${id}_${i}`] || ''), states: readStates(item(bk.itemId), d, `s_${id}_`) }; });
        const r = await call('returnMany', entries);
        if (r.ok && pre) scan = null;
        if (r.ok) toast(`Returned ${r.count} booking${r.count === 1 ? '' : 's'}` + (r.flagged ? ` – ${r.flagged} added to maintenance` : '')); return r;
      });
    groupToggle(); $('#dlg form').dispatchEvent(new Event('change'));
  }
  const checkRows = (lines, prefix, required) => lines.map((l, i) => `<div class="chkline" style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap;padding:.15rem 0"><span class="sp" style="min-width:140px">${esc(l)}</span>
    <label class="pf pass"><input type="radio" name="${prefix}${i}" value="pass" ${required ? 'required' : ''}> Pass</label><label class="pf fail"><input type="radio" name="${prefix}${i}" value="fail" ${required ? 'required' : ''}> Fail</label></div>`).join('');
  // "Condition of each one coming back": a number box per state, with quick "all Full" buttons
  // which quantity box a condition block adds up to
  const qtySel = sc => (sc === 'one' || sc === 'co') ? '#dlg [name=qty]' : sc.startsWith('ex_') ? `#dlg [data-exq="${sc}"]` : `#dlg [name="q_${sc.replace(/^mb_/, '')}"]`;
  // Things that come along automatically (a BBQ's gas bottle) also need their condition when checked out now.
  function extraStateBlocks(lines) {
    const plan = L.planLines(S, lines); if (!plan.ok) return '';
    return plan.extra.map((e, k) => { const ei = item(e.itemId); if (!hasStates(ei)) return '';
      return `<h3>Also being taken: ${e.qty}× ${esc(ei.name)} <span class="small muted">(with ${esc(item(e.root.itemId).name)})</span></h3><input type="hidden" data-exq="ex_${k}" value="${e.qty}">` + stateInputs(ei, 'xs_' + k + '_', 'ex_' + k, e.qty, L.readyOf(ei)); }).join('');
  }
  function extraStatesFor(lines, d) {
    const out = {}, plan = L.planLines(S, lines); if (!plan.ok) return out;
    plan.extra.forEach((e, k) => { const ei = item(e.itemId); if (hasStates(ei)) out[e.root.itemId + '>' + e.itemId] = readStates(ei, d, 'xs_' + k + '_', L.readyOf(ei)); });
    return out;
  }
  const stateInputs = (it, prefix, scope, pre, names) => (names = names || it.returnStates || []).length ? `<h3>Condition <span class="tag red">say for each one</span></h3><div class="card small" data-states="${scope}">
    <div class="row">${names.map((nm, i) => `<label style="margin:0;color:inherit"><span style="display:block">${esc(nm)}</span><input type="number" name="${prefix}${i}" min="0" value="${i === 0 && pre ? pre : 0}" style="width:72px"></label>`).join('')}</div>
    <div class="row" style="margin-top:.4rem">${names.map((nm, i) => `<button type="button" class="sm" data-act="allstate" data-scope="${scope}" data-i="${i}">All ${esc(nm)}</button>`).join('')}<span class="sp"></span><span class="muted" data-statesum="${scope}"></span></div></div>` : '';
  // compact version for rows in the mass forms
  const stateRowHtml = (it, prefix, scope, pre, names) => (names = names || it.returnStates) && `<div class="small" data-states="${scope}" style="margin-top:.25rem"><div class="row"><span class="muted">Condition:</span>${names.map((nm, i) => `<label style="margin:0;color:inherit;display:flex;gap:.25rem;align-items:center">${esc(nm)} <input type="number" name="${prefix}${i}" min="0" value="${i === 0 && pre ? pre : 0}" style="width:60px"></label>`).join('')}</div><div class="row" style="margin-top:.2rem">${names.map((nm, i) => `<button type="button" class="sm" data-act="allstate" data-scope="${scope}" data-i="${i}">All ${esc(nm)}</button>`).join('')}<span class="sp"></span><span class="muted" data-statesum="${scope}"></span></div></div>`;
  const readStates = (it, d, prefix, names) => { const o = {}; (names || it.returnStates || []).forEach((nm, i) => { o[nm] = d[prefix + i]; }); return o; };
  // taking away something with states (e.g. gas bottles): say what condition each is in as it leaves
  function checkoutForm(id, run) {
    const b = S.bookings.find(x => x.id === id), it = item(b.itemId);
    dialog(`<h2>Check out ${esc(it.name)}</h2><p class="muted">${esc(b.borrower)} · ${b.qty}× · ${fd(b.start)} → ${fd(b.end)}</p><form><input type="hidden" name="qty" value="${b.qty}">
      ${stateInputs(it, 'st', 'one', b.qty, L.readyOf(it))}<div class="small muted">Filled in as all ${esc(L.readyOf(it)[0])} – change it if they aren't. This is how we keep track of what's full or empty.</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Check out</button></div></form>`,
      async d => run(readStates(it, d, 'st', L.readyOf(it))));
    $('#dlg form').dispatchEvent(new Event('input', { bubbles: true }));
  }
  const hasStates = it => !!it && (it.returnStates || []).length > 0;
  function returnForm(id) {
    const b = S.bookings.find(x => x.id === id), it = item(b.itemId), left = b.qty - (b.returned || 0), lines = L.checklistLines(it);
    dialog(`<h2>Return ${esc(it.name)}</h2><p class="muted">${esc(b.borrower)} took ${b.qty}${b.returned ? ` · ${left} still out` : ''}</p><form>
      <label>How many are being returned now?</label><input type="number" name="qty" min="1" max="${left}" value="${left}">
      <div class="small muted">Return fewer than ${left} if some are missing – the rest stay marked as out.</div>
      ${stateInputs(it, 'st', 'one')}
      ${lines.length ? `<h3>Check on return ${it.checklistRequired ? '<span class="tag red">compulsory</span>' : '<span class="tag">optional</span>'}</h3><div class="card small" data-chk="one">${checkRows(lines, 'chk', it.checklistRequired)}<div class="row" style="margin-top:.4rem"><button type="button" class="sm" data-act="allpass" data-scope="one">✔ Mark all pass</button><span class="muted">${it.checklistRequired ? 'Every line must be marked pass or fail. ' : ''}A fail needs the damaged count below, and goes on the maintenance list.</span></div></div>` : ''}
      <h3>Any maintenance issues?</h3><div class="two"><div><label>How many damaged / need repair</label><input type="number" name="dq" min="0" value="0"></div>
      <div><label>What's wrong?</label><input name="dn" placeholder="e.g. torn flysheet, broken pole"></div></div>
      <label>Can it still be used?</label><select name="dfn"><option value="">Non-functional – out of service until fixed</option><option value="functional">Functional – needs maintenance but still usable</option></select><div class="small muted">Non-functional units are taken out of service; functional ones stay bookable. Both go on the maintenance list.</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Confirm return</button></div></form>`,
      async d => { const r = await call('returnBooking', id, { qty: d.qty, damaged: [{ qty: d.dq, note: d.dn, functional: d.dfn === 'functional' }], checks: lines.map((_, i) => d['chk' + i] || ''), states: readStates(it, d, 'st') });
        if (r.ok) toast(r.flagged ? `Returned – ${r.flagged} added to maintenance list` : 'Returned'); return r; });
  }

  /* patrols & events */
  function holdings(match) {
    const bs = S.bookings.filter(b => (b.status === 'booked' || b.status === 'out') && b.assign && match(b.assign)).sort((a, b) => a.start.localeCompare(b.start));
    return bs.length ? `<div class="small" style="margin-top:.3rem">${bs.map(b => `<div>${b.status === 'out' ? '<span class="tag grn">out</span>' : '<span class="tag blu">booked</span>'} ${b.qty - (b.returned || 0) || b.qty}× ${esc((item(b.itemId) || {}).name)} <span class="muted">${fd(b.start)} → ${fd(b.end)}</span></div>`).join('')}</div>` : '';
  }
  const memberLine = m => (m || []).length ? `<div class="small muted">👥 ${esc(m.join(', '))}</div>` : '<div class="small muted">No members listed</div>';
  function teams() {
    const ps = (S.patrols || []).slice().sort((a, b) => a.name.localeCompare(b.name)), evs = (S.events || []).slice().sort((a, b) => (b.start || '').localeCompare(a.start || ''));
    return `<div class="row"><h2 class="sp">Patrols &amp; Events</h2></div>
    <div class="row"><h3 class="sp">Patrols</h3><button class="pri" data-act="addpatrol">+ Patrol</button></div>
    ${ps.map(p => `<div class="card"><div class="row"><b class="sp">${esc(p.name)}</b><button class="sm" data-act="massbook" data-assign="patrol:${p.id}">+ Book items</button><button class="sm" data-act="editpatrol" data-id="${p.id}">Edit</button></div>${memberLine(p.members)}${holdings(a => a.patrolId === p.id)}</div>`).join('') || '<p class="muted small">No patrols yet. They are also created when you book something for a new patrol.</p>'}
    <div class="row"><h3 class="sp">Events</h3><button class="pri" data-act="addevent">+ Event</button></div>
    ${evs.map(e => `<div class="card"><div class="row"><b class="sp">${esc(e.name)}</b><span class="small muted">${e.start ? fd(e.start) + (e.end && e.end !== e.start ? ' → ' + fd(e.end) : '') : 'no dates'}</span><button class="sm" data-act="editevent" data-id="${e.id}">Edit</button></div>
      ${holdings(a => a.type === 'event' && a.eventId === e.id)}
      ${(e.patrols || []).map(p => `<div class="card" style="margin-left:1rem;background:#fafcfb"><div class="row"><span class="sp">🏕 <b>${esc(p.name)}</b></span><button class="sm" data-act="massbook" data-assign="eventPatrol:${e.id}:${p.id}">+ Book items</button><button class="sm" data-act="editep" data-event="${e.id}" data-id="${p.id}">Edit</button></div>${memberLine(p.members)}${holdings(a => a.epId === p.id)}</div>`).join('')}
      <div style="margin-top:.4rem"><button class="sm" data-act="addep" data-event="${e.id}">+ Patrol for this event</button> <button class="sm" data-act="massbook" data-assign="event:${e.id}">+ Book items for event</button> <button class="sm" data-act="moveret" data-id="${e.id}">📅 Move return date</button> <button class="sm" data-act="packing" data-id="${e.id}">📋 Packing list</button></div></div>`).join('') || '<p class="muted small">No events yet.</p>'}`;
  }
  // Everything booked for an event (and its patrols): who has what, with tick boxes. Printable.
  function packingRows(ev) {
    const rows = S.bookings.filter(b => (b.status === 'booked' || b.status === 'out') && b.assign && b.assign.eventId === ev.id)
      .map(b => ({ item: (item(b.itemId) || { name: '(deleted)' }).name, qty: b.qty - (b.returned || 0) || b.qty, who: b.assign.type === 'eventPatrol' ? b.borrower.replace(/^.*? – /, '') : 'Whole event', status: b.status, end: b.end }));
    return rows.sort((a, b) => a.item.localeCompare(b.item) || a.who.localeCompare(b.who));
  }
  // who is responsible for getting this event's gear back
  function resp(ev) { const n = [...new Set(S.bookings.filter(b => (b.status === 'booked' || b.status === 'out') && b.assign && b.assign.eventId === ev.id && b.createdBy).map(b => b.createdBy))].sort(); return n.length ? ' · Responsible: ' + esc(n.join(', ')) : ''; }
  function packingHtml(ev) {
    const rows = packingRows(ev), total = rows.reduce((n, r) => n + r.qty, 0);
    return `<h2 style="margin:0">${esc(ev.name)} – packing list</h2><div class="small muted" style="margin-bottom:.6rem">${ev.start ? fd(ev.start) + (ev.end && ev.end !== ev.start ? ' → ' + fd(ev.end) : '') + ' · ' : ''}${esc(groupName)} · printed ${fd(todayStr())}${resp(ev)}</div>`
      + (rows.length ? `<table class="pack"><tr><th>Item</th><th>Qty</th><th>For</th><th>Return by</th><th>Packed</th><th>Back</th></tr>${rows.map(r => `<tr><td>${esc(r.item)}</td><td>${r.qty}</td><td>${esc(r.who)}</td><td>${fd(r.end)}</td><td class="box">${r.status === 'out' ? '✔ out' : '☐'}</td><td class="box">☐</td></tr>`).join('')}</table><p class="small muted">${rows.length} line${rows.length === 1 ? '' : 's'}, ${total} item${total === 1 ? '' : 's'} in total.</p>` : '<p class="muted">Nothing is booked for this event yet.</p>');
  }
  function packingList(id) {
    const ev = S.events.find(x => x.id === id); if (!ev) return;
    dialog(`${packingHtml(ev)}<div class="row" style="margin-top:.6rem"><button class="pri" data-act="printpack" data-id="${id}">🖨 Print</button><button data-act="copypack" data-id="${id}">Copy as text</button><span class="sp"></span><button data-close>Close</button></div>`);
  }
  function printPacking(id) { const ev = S.events.find(x => x.id === id); if (ev) printHtml(packingHtml(ev)); }
  function printHtml(html) {
    const d = document.createElement('div'); d.id = 'printarea'; d.innerHTML = html; document.body.appendChild(d);
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); d.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done); window.print(); setTimeout(() => { if (document.getElementById('printarea')) done(); }, 60000);
  }
  function delBtn(act, data) { return `<button type="button" class="dng" data-del="${act}" ${data}>Delete</button>`; }
  function patrolForm(id) {
    const p = id ? S.patrols.find(x => x.id === id) : {};
    dialog(`<h2>${id ? 'Edit patrol' : 'New patrol'}</h2><form><label>Patrol name</label><input name="name" value="${esc(p.name)}" required>
      <label>Members (one per line)</label><textarea name="members" rows="6">${esc((p.members || []).join('\n'))}</textarea><div class="err"></div>
      <div class="row">${id ? delBtn('deletePatrol', `data-a="${id}"`) : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      d => call('savePatrol', { id, name: d.name, members: d.members }));
    bindDel();
  }
  function eventForm(id) {
    const e = id ? S.events.find(x => x.id === id) : {};
    dialog(`<h2>${id ? 'Edit event' : 'New event'}</h2><form><label>Event name</label><input name="name" value="${esc(e.name)}" required>
      <div class="two"><div><label>Starts</label><input type="date" name="start" value="${esc(e.start)}"></div><div><label>Ends</label><input type="date" name="end" value="${esc(e.end)}"></div></div><div class="err"></div>
      <div class="row">${id ? delBtn('deleteEvent', `data-a="${id}"`) : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      d => call('saveEvent', { id, name: d.name, start: d.start, end: d.end }));
    bindDel();
  }
  function epForm(eventId, id) {
    const ev = S.events.find(x => x.id === eventId), p = id ? ev.patrols.find(x => x.id === id) : {};
    dialog(`<h2>${id ? 'Edit' : 'New'} patrol at ${esc(ev.name)}</h2><form><label>Patrol name</label><input name="name" value="${esc(p.name)}" required>
      <label>Members (one per line)</label><textarea name="members" rows="6">${esc((p.members || []).join('\n'))}</textarea><div class="err"></div>
      <div class="row">${id ? delBtn('deleteEventPatrol', `data-a="${eventId}" data-b="${id}"`) : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      d => call('saveEventPatrol', { id, eventId, name: d.name, members: d.members }));
    bindDel();
  }
  function bindDel() {
    const b = $('#dlg [data-del]'); if (!b) return;
    b.onclick = async () => { if (!await ask('Delete this?')) return; const r = await call(b.dataset.del, b.dataset.a, ...(b.dataset.b ? [b.dataset.b] : [])); if (r.ok) closeDlg(); else $('#dlg .err').textContent = r.error; };
  }

  /* categories and printable sheets (e.g. everything for hiking, with blank columns to write patrol names in) */
  const categories = () => [...new Set(S.items.flatMap(L.catsOf))].sort((a, b) => a.localeCompare(b));
  function sheetHtml(cats, o) {
    const grp = i => L.catsOf(i).find(c => cats.includes(c)) || ''; // listed once, under the first of its categories that was ticked
    const sel = S.items.filter(i => L.inCats(i, cats)).sort((a, b) => ((grp(a) || '~').localeCompare(grp(b) || '~')) || a.name.localeCompare(b.name));
    const heads = o.heads, ncol = Math.max(1, Math.min(12, Math.max(o.cols, heads.length))), cols = Array.from({ length: ncol }, (_, k) => heads[k] || '');
    const many = new Set(sel.map(grp)).size > 1, title = o.title || cats.map(c => c === '__none__' ? 'Uncategorised' : c).join(' & ');
    let last = null, body = '';
    for (const i of sel) {
      if (many && grp(i) !== last) { last = grp(i); body += `<tr class="grp"><td colspan="${2 + (o.qty ? 1 : 0) + ncol}">${esc(last || 'Uncategorised')}</td></tr>`; }
      body += `<tr><td class="nm">${esc(i.name)}${i.code ? ` <span class="small muted">${esc(i.code)}</span>` : ''}</td>${o.qty ? `<td class="q">${i.total}</td>` : ''}${cols.map(() => '<td class="blank"></td>').join('')}</tr>`;
    }
    return `<h2 style="margin:0">${esc(title)}</h2><div class="small muted" style="margin-bottom:.6rem">${esc(groupName)} · printed ${fd(todayStr())} · ${sel.length} item${sel.length === 1 ? '' : 's'}</div>
      <table class="sheet"><tr><th class="nm">Item</th>${o.qty ? '<th class="q">Qty</th>' : ''}${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${body}</table>`;
  }
  function sheetForm() {
    const cs = categories(), none = S.items.filter(i => !L.catsOf(i).length).length;
    if (!S.items.length) return toast('Add an item first.');
    dialog(`<h2>Print a sheet</h2><p class="small muted" style="margin-top:0">A list of the gear in the categories you tick, with blank columns to write patrol names in and mark things off. Fill it in on paper later.</p><form>
      <label style="margin-top:0">Which categories?</label>
      ${cs.map(c => `<label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:.25rem 0"><input type="checkbox" name="c_${esc(c)}"> ${esc(c)} <span class="muted small">(${S.items.filter(i => inCat(i, c)).length})</span></label>`).join('')}
      ${none ? `<label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:.25rem 0"><input type="checkbox" name="c___none__"> Uncategorised <span class="muted small">(${none})</span></label>` : ''}
      <div class="two"><div><label>Blank columns</label><input type="number" name="cols" min="1" max="12" value="4"></div><div><label style="margin-top:.7rem">&nbsp;</label><label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="checkbox" name="qty" checked> Show quantity owned</label></div></div>
      <label>Column headings (optional, separated by commas)</label><input name="heads" placeholder="e.g. Eagles, Hawks, Owls – or leave empty">
      <label>Title (optional)</label><input name="title" placeholder="e.g. Hiking gear">
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Print</button></div></form>`,
      d => {
        const picked = Object.keys(d).filter(k => k.startsWith('c_')).map(k => k.slice(2)); if (!picked.length) return { ok: false, error: 'Tick at least one category.' };
        printHtml(sheetHtml(picked, { cols: parseInt(d.cols, 10) || 4, qty: d.qty === 'on', heads: String(d.heads || '').split(',').map(x => x.trim()).filter(Boolean), title: (d.title || '').trim() }));
        return { ok: true };
      });
  }
  /* standard kits */
  function kitsCard() {
    const ks = (S.kits || []).slice().sort((a, b) => a.name.localeCompare(b.name));
    if (!ks.length && !S.items.length) return '';
    return `<div class="card"><div class="row"><b class="sp">Standard kits</b><button class="sm" data-act="newkit">+ New kit</button></div>
      ${ks.length ? ks.map(k => `<div class="row small" style="margin-top:.35rem"><span class="sp"><b>${esc(k.name)}</b>${k.note ? ` <span class="small">– ${esc(k.note)}</span>` : ''}<div class="muted">${k.lines.map(l => `${l.qty}× ${esc((item(l.itemId) || {}).name || '?')}`).join(', ')}</div></span><button class="sm" data-act="editkit" data-id="${k.id}">Edit</button></div>`).join('') : '<div class="small muted" style="margin-top:.3rem">A kit is a ready-made list, e.g. "Patrol camp kit: 2 tents, 1 stove, 1 gas bottle". Add one to a mass booking in a single click.</div>'}</div>`;
  }
  // Default "how many patrols": the event's patrols when booking for an event, else 1.
  function kitMult(pre) { const a = (pre || {}).assign || {}, ev = a.eventId && S.events.find(x => x.id === a.eventId); return Math.max(1, ev && ev.patrols ? ev.patrols.length : 1); }
  function kitForm(id) {
    if (!S.items.length) return toast('Add an item first.');
    const k = id ? (S.kits || []).find(x => x.id === id) : { lines: [] }, has = {}; (k.lines || []).forEach(l => { has[l.itemId] = l.qty; });
    dialog(`<h2>${id ? 'Edit kit' : 'New kit'}</h2><form><label>Kit name</label><input name="name" value="${esc(k.name)}" placeholder="e.g. Patrol camp kit" required>
      <label>What it's for (optional)</label><input name="note" value="${esc(k.note || '')}" placeholder="e.g. Per patrol, for a day on the water" maxlength="200">
      <label>How many of each item is in one kit (per patrol or group)</label><input id="kit-q" type="search" placeholder="Filter items…" style="margin-bottom:.4rem">
      <div style="max-height:42vh;overflow:auto">${S.items.slice().sort((a, b) => a.name.localeCompare(b.name)).map(i => `<div class="card row kitrow" style="margin:.25rem 0;padding:.35rem .6rem" data-n="${esc((i.name + ' ' + i.code).toLowerCase())}"><div class="sp"><b>${esc(i.name)}</b>${i.code ? ` <span class="tag">${esc(i.code)}</span>` : ''}</div><input type="number" name="k_${i.id}" min="0" max="${i.total}" value="${has[i.id] || 0}" style="width:80px"></div>`).join('')}</div>
      <div class="err"></div><div class="row">${id && isAdmin() ? delBtn('deleteKit', `data-a="${id}"`) : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      d => call('saveKit', { id, name: d.name, note: d.note, lines: Object.keys(d).filter(x => x.startsWith('k_') && parseInt(d[x], 10) > 0).map(x => ({ itemId: x.slice(2), qty: parseInt(d[x], 10) })) }));
    bindDel();
    $('#dlg form').addEventListener('input', e => { if (e.target.id === 'kit-q') { const q = e.target.value.toLowerCase(); document.querySelectorAll('#dlg .kitrow').forEach(r => r.style.display = r.dataset.n.includes(q) ? '' : 'none'); } });
  }
  /* items */
  /* one list of every trailer / boat unit with its rego, so renewals can be entered in one go */
  const isReg = i => !!i.kind && (i.requirements || []).includes('Rego expiry');
  function regoRows() {
    const rows = []; S.items.filter(isReg).forEach(i => { for (let n = 1; n <= i.total; n++) { const u = (i.units || {})[n] || {}; rows.push({ i, n, reg: u.reg || '', date: (u.dates || {})['Rego expiry'] || '' }); } });
    return rows.sort((a, b) => (a.date || '0').localeCompare(b.date || '0') || a.i.name.localeCompare(b.i.name) || a.n - b.n);
  }
  function regoDialog() {
    const rows = regoRows(), t = todayStr(), w = L.expiryWarn(S);
    dialog(`<h2>🚗 Update regos</h2><form><p class="small muted" style="margin-top:0">Soonest first. Type a new date or tap <b>+1 year</b>, then Save. Only the ones you change are updated.</p>
      <div style="max-height:60vh;overflow:auto">${rows.map((r, k) => { const d = r.date ? L.diffDays(t, r.date) : null, st = d === null ? '<span class="muted">no date set</span>' : d < 0 ? `<span style="color:#b3261e;font-weight:600">expired ${-d} day${d === -1 ? '' : 's'} ago</span>` : d <= w.late ? `<span style="color:#9a6700;font-weight:600">expires in ${d} day${d === 1 ? '' : 's'}</span>` : `<span class="muted">expires ${esc(fd(r.date))}</span>`;
        return `<div class="card" style="margin:.3rem 0"><div class="row"><b class="sp">${esc(r.i.name)} #${r.n}${r.reg ? ' · ' + esc(r.reg) : ''}</b>${st}</div>
        <div class="row" style="margin-top:.3rem"><input type="date" name="r${k}" value="${esc(r.date)}" style="flex:1"><button type="button" class="sm" data-act="regplus" data-k="${k}">+1 year</button></div></div>`; }).join('')}</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async d => { const ent = rows.map((r, k) => ({ itemId: r.i.id, n: r.n, date: d['r' + k], was: r.date })).filter(e => e.date && e.date !== e.was); if (!ent.length) return { ok: false, error: 'Change at least one date first.' };
        const res = await call('renewRegos', ent.map(e => ({ itemId: e.itemId, n: e.n, date: e.date }))); if (res.ok) toast('Updated ' + ent.length + ' rego' + (ent.length === 1 ? '' : 's')); return res; });
  }
  // Items sorted by asset ID (lowest to highest). Runs of consecutive IDs on the same item are bundled into one line;
  // "one line per ID" lists every ID instead. Items without IDs follow, by name.
  const tagKey = t => { const m = /^(.*?)(\d+)$/.exec(t); return m ? { p: m[1].toLowerCase(), num: +m[2] } : { p: String(t).toLowerCase(), num: -1 }; };
  const cmpTag = (a, b) => { const x = tagKey(a), y = tagKey(b); return x.p < y.p ? -1 : x.p > y.p ? 1 : (x.num - y.num) || a.localeCompare(b); };
  function idList(xs) {
    const ents = [], noId = [];
    for (const it of xs) {
      const mine = it.tracked ? Object.keys(it.units || {}).map(Number).filter(n => n >= 1 && n <= it.total && String(it.units[n].reg || '').trim()).map(n => ({ it, n, tag: String(it.units[n].reg).trim() })).sort((a, b) => cmpTag(a.tag, b.tag)) : [];
      const missing = it.tracked ? it.total - mine.length : it.total;
      if (missing > 0) noId.push({ it, missing });
      if (iper) { ents.push(...mine.map(e => ({ ...e, run: [e] }))); continue; }
      let run = null;
      for (const e of mine) {
        const k = tagKey(e.tag), pk = run && tagKey(run[run.length - 1].tag);
        if (run && k.num >= 0 && pk.p === k.p && k.num === pk.num + 1) run.push(e); else { run = [e]; ents.push({ it, n: e.n, tag: e.tag, run }); }
      }
    }
    ents.sort((a, b) => cmpTag(a.tag, b.tag) || a.it.name.localeCompare(b.it.name));
    const rows = ents.map(e => {
      const last = e.run[e.run.length - 1], many = e.run.length > 1, st = { store: 0, out: 0, oos: 0 }; e.run.forEach(r => { st[L.unitInfo(S, e.it, r.n).state]++; });
      const stat = many ? `${st.store} in store${st.out ? ` · ${st.out} out` : ''}${st.oos ? ` · ${st.oos} need repair` : ''}` : st.out ? 'out' : st.oos ? 'needs repair' : 'in store';
      return `<div class="card row" data-act="${many || !e.it.tracked ? 'item' : 'unit'}" data-id="${e.it.id}" data-item="${e.it.id}" data-n="${e.n}" style="cursor:pointer"><div class="sp"><b>${esc(e.it.name)}</b> <span class="tag">${esc(e.tag)}${many ? ' – ' + esc(last.tag) : ''}</span>${many ? ` <span class="small muted">${e.run.length} items</span>` : ` <span class="small muted">#${e.n}</span>`}
        <div class="small muted">${stat}${e.it.category ? ' · ' + esc(e.it.category) : ''}${e.it.location ? ' · 📍 ' + esc(e.it.location) : ''}</div></div></div>`;
    }).join('');
    const none = noId.length ? `<h3>No asset ID</h3>` + noId.sort((a, b) => a.it.name.localeCompare(b.it.name)).map(x => `<div class="card row" data-act="item" data-id="${x.it.id}" style="cursor:pointer"><div class="sp"><b>${esc(x.it.name)}</b> <span class="small muted">${x.missing} without an ID${x.it.category ? ' · ' + esc(x.it.category) : ''}</span></div></div>`).join('') : '';
    return (rows || '<div class="card muted">No items have asset IDs yet. Import from Asset Tiger, or add an ID to each numbered item under Details &amp; dates.</div>') + none;
  }
  function items() {
    const t = todayStr(), qq = q.toLowerCase();
    const xs = S.items.filter(i => inCat(i, catf) && (!qq || (i.name + ' ' + i.code + ' ' + i.category + ' ' + i.location + ' ' + (i.tracked ? Object.keys(i.units || {}).map(n => (i.units[n] || {}).reg || '').join(' ') : '')).toLowerCase().includes(qq))).sort((a, b) => a.name.localeCompare(b.name));
    return `<div class="row"><h2 class="sp">Items</h2>${isAdmin() && S.items.some(isReg) ? '<button data-act="regos">🚗 Update regos</button>' : ''}${canScan() ? '<button data-act="scan" data-m="find">📷 Scan</button>' : ''}${isAdmin() ? '<button data-act="nav" data-v="stocktake">📋 Stocktake</button>' : ''}<button data-act="sheet">🖨 Print sheet</button><button data-act="allqr">🏷 QR labels</button><button class="pri" data-act="additem">+ Add item</button></div>
    ${kitsCard()}
    ${(() => { const v = L.totalValue(S); return v.total || S.items.some(i => typeof i.value === 'number') ? `<div class="small muted" style="margin:.2rem 0 .5rem">💲 Equipment value: <b>${money(v.total)}</b>${v.missing ? ` · ${v.missing} item${v.missing === 1 ? ' has' : 's have'} no value entered` : ''}</div>` : ''; })()}
    <div class="row" style="margin-bottom:.5rem"><input id="q" class="sp" placeholder="Search name, code, asset ID, category, location…" value="${esc(q)}">${categories().length ? `<select id="catf" style="width:auto;max-width:11rem"><option value="">All categories</option>${categories().map(c => `<option ${catf === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="__none__" ${catf === '__none__' ? 'selected' : ''}>(none)</option></select>` : ''}<select id="isort" style="width:auto" title="How to order the list"><option value="name" ${isort === 'name' ? 'selected' : ''}>Sort: Name</option><option value="id" ${isort === 'id' ? 'selected' : ''}>Sort: ID</option></select>${isort === 'id' ? `<label style="display:flex;gap:.3rem;align-items:center;margin:0;color:inherit;white-space:nowrap"><input type="checkbox" id="iper" ${iper ? 'checked' : ''}> One line per ID</label>` : ''}</div>
    ${isort === 'id' ? idList(xs) : xs.map((i, _, all) => { const s = L.stock(i, S.bookings, t), p = n => (n / i.total * 100).toFixed(1) + '%';
      return `<div class="card row" data-act="item" data-id="${i.id}" style="cursor:pointer">${i.photo ? thumb(i.photo, i.name) : all.some(x => x.photo) ? '<span class="thumb none" aria-hidden="true"></span>' : ''}<div class="sp"><b>${esc(i.name)}</b> ${i.code ? `<span class="tag">${esc(i.code)}</span>` : ''}${i.checklistRequired ? ' <span class="tag amb">✔ checklist required</span>' : ''}${alsoTag(i)}${i.category ? ` <span class="muted small">${esc(i.category)}</span>` : ''}
        ${levelsLine(i)}<div class="small muted">${s.inStore} in store · ${s.out} out · ${s.oos} need repair${(i.issues || []).filter(x => !x.resolved && x.functional).reduce((n, x) => n + x.qty, 0) ? ` · <span class="tag amb">${(i.issues || []).filter(x => !x.resolved && x.functional).reduce((n, x) => n + x.qty, 0)} usable, needs maintenance</span>` : ''}${s.expired ? ` · <b style="color:#b3261e">${s.expired} rego expired</b>` : ''} · ${s.reserved} reserved${i.location ? ' · 📍 ' + esc(i.location) : ''}</div></div>
        <div style="width:160px"><div class="bar"><i class="b-in" style="width:${p(s.inStore)}"></i><i class="b-out" style="width:${p(s.out)}"></i><i class="b-bad" style="width:${p(s.oos + s.expired)}"></i></div><div class="small muted" style="text-align:right">of ${i.total}</div></div></div>`; }).join('') || '<p class="muted">No items.</p>'}
    <div class="small muted"><span class="tag grn">green</span> in store · <span class="tag blu">blue</span> out · <span class="tag red">red</span> needs repair</div>`;
  }
  /* Suggestions under a text box (data-sug="category" or "location"): what other items already use, once typing starts.
     Our own list, as the browser's built-in one doesn't show reliably on phones. */
  const sugClose = () => document.querySelectorAll('.sug').forEach(x => { const i = x.previousElementSibling; if (i) i.setAttribute('aria-expanded', 'false'); x.remove(); });
  const sugPick = li => { const i = li.parentElement.previousElementSibling; i.value = (i.dataset.sug === 'category' ? i.value.replace(/[^,]*$/, '').replace(/,$/, ', ') : '') + li.textContent; sugClose(); i.focus(); };
  document.addEventListener('input', e => {
    const i = e.target, key = i.dataset && i.dataset.sug; if (!key) return; sugClose();
    const many = key === 'category', typed = (many ? i.value.split(',').pop() : i.value).trim(), v = typed.toLowerCase(); if (!v) return; const seen = new Map(), at = x => x.toLowerCase().indexOf(v);
    const used = many ? L.catsOf({ category: i.value.replace(/[^,]*$/, '') }).map(x => x.toLowerCase()) : []; // already in the box
    for (const x of S.items.flatMap(it => many ? L.catsOf(it) : [(it[key] || '').trim()])) { if (x && !used.includes(x.toLowerCase()) && !seen.has(x.toLowerCase())) seen.set(x.toLowerCase(), x); }
    const xs = [...seen.values()].filter(x => at(x) >= 0 && x !== typed).sort((p, r) => !!at(p) - !!at(r) || p.localeCompare(r)).slice(0, 6); if (!xs.length) return; // those starting with it come first
    i.parentElement.classList.add('sugbox'); i.setAttribute('role', 'combobox'); i.setAttribute('aria-expanded', 'true'); i.setAttribute('aria-controls', 'suglist');
    const ul = document.createElement('ul'); ul.className = 'sug'; ul.id = 'suglist'; ul.setAttribute('role', 'listbox'); ul.innerHTML = xs.map((x, k) => `<li role="option" id="sug${k}">${esc(x)}</li>`).join(''); i.after(ul);
  });
  document.addEventListener('mousedown', e => { if (e.target.closest('.sug')) e.preventDefault(); }); // keep the box focused, so the list is still there for the tap
  document.addEventListener('click', e => { const li = e.target.closest('.sug li'); if (li) sugPick(li); });
  document.addEventListener('focusout', e => { if (e.target.dataset && e.target.dataset.sug) sugClose(); });
  document.addEventListener('keydown', e => {
    const ul = e.target.dataset && e.target.dataset.sug && e.target.parentElement.querySelector('.sug'); if (!ul) return;
    const ls = [...ul.children], on = ls.findIndex(x => x.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const n = (on + (e.key === 'ArrowDown' ? 1 : on < 0 ? 0 : -1) + ls.length) % ls.length; ls.forEach((x, k) => x.classList.toggle('on', k === n)); e.target.setAttribute('aria-activedescendant', ls[n].id); }
    else if (e.key === 'Enter' && on >= 0) sugPick(ls[on]); else if (e.key === 'Escape') sugClose(); else return;
    e.preventDefault();
  });
  function needRow(selfId, n) {
    const others = S.items.filter(x => x.id !== selfId).sort((a, b) => a.name.localeCompare(b.name));
    const back = n && selfId && (item(n.itemId).needs || []).some(x => x.itemId === selfId && (x.per || 1) === 1);
    return `<div class="needrow" style="display:flex;flex-wrap:wrap;gap:.4rem;align-items:center;margin:.3rem 0"><select class="n-item" style="flex:1;min-width:9rem"><option value="">Choose an item…</option>${others.map(x => `<option value="${x.id}" ${n && n.itemId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <span class="small muted">×</span><input type="number" class="n-per" min="1" max="50" value="${n ? n.per || 1 : 1}" style="width:64px" title="How many are added for each one of this item"><span class="small muted">each</span>
      <label style="display:flex;gap:.3rem;align-items:center;margin:0;color:inherit;font-size:.85rem" title="Also make the other item bring this one along (e.g. sleeping bag and liner)"><input type="checkbox" class="n-both" ${back ? 'checked' : ''}> both ways</label>
      <button type="button" class="sm n-del" title="Remove">✕</button></div>`;
  }
  const needRows = i => (i.needs || []).filter(n => item(n.itemId)).map(n => needRow(i.id, n)).join('');
  // read-only: which other items bring this one along
  const usedBy = i => { const by = S.items.filter(x => (x.needs || []).some(n => n.itemId === i.id)); return by.length ? `<div class="small muted">🔗 Added automatically when booking: ${by.map(x => esc(x.name)).join(', ')}.</div>` : ''; };
  function itemForm(id) {
    const i = id ? item(id) : {};
    dialog(`<h2>${id ? 'Edit item' : 'Add item'}</h2><form>
      <label>Name (this is how it's tracked)</label><input name="name" value="${esc(i.name)}" required>
      <div class="two"><div><label>Code (optional)</label><input name="code" value="${esc(i.code)}" placeholder="e.g. TNT-01"></div>
      <div><label>Quantity owned</label><input type="number" name="total" min="1" value="${i.total || 1}"></div></div>
      <label id="trackedrow" style="display:${isReg(i) ? 'none' : 'flex'};gap:.5rem;align-items:center;color:inherit;font-size:.95rem"><input type="checkbox" name="tracked" ${i.tracked ? 'checked' : ''}> <b>Track each one individually</b> <span class="muted small">(numbered #1, #2… each with its own QR code – e.g. bell tents)</span></label>
      <label>Type</label><select name="kind"><option value="" ${i.kind ? '' : 'selected'}>Gear (tents, stoves, etc.)</option><option value="trailer" ${i.kind === 'trailer' ? 'selected' : ''}>Trailer</option><option value="boat" ${i.kind === 'boat' ? 'selected' : ''}>Boat</option></select>
      <label id="regorow" style="display:${i.kind === 'boat' ? 'flex' : 'none'};gap:.5rem;align-items:center;color:inherit;font-size:.95rem"><input type="checkbox" name="rego" ${i.noRego ? '' : 'checked'}> <b>Needs registration (rego)</b> <span class="muted small">– motorboats yes. Canoes and sailing boats: no rego, no skipper needed, treated like normal gear.</span></label>
      <div class="small muted" id="kindhint" style="display:${isReg(i) ? '' : 'none'}">Trailers and boats are tracked one by one. Each trailer or registered boat is its own item (quantity 1) with its Rego number, VIN and Rego expiry; one with expired rego can't be booked. Every booking needs a named driver / skipper.</div>
      <div id="vehunits"></div>
      <div class="two"><div><label>Purchase date (optional)</label><input type="date" name="purchased" value="${esc(i.purchased || '')}"></div>
      <div><label>Value of each one, $ (optional)</label><input name="value" inputmode="decimal" value="${i.value == null ? '' : i.value}" placeholder="e.g. 120.00"></div></div>
      <div class="two"><div><label>Categories <span class="muted">(commas between)</span></label><input name="category" value="${esc(i.category)}" placeholder="Camping, Cooking…" data-sug="category" autocomplete="off"></div>
      <div><label>Stored at</label><input name="location" value="${esc(i.location)}" placeholder="Shelf / cupboard" data-sug="location" autocomplete="off"></div></div>
      <details class="more" ${(i.minLevel || i.checklist || (i.needs || []).length || (i.returnStates || []).length || i.notes) ? 'open' : ''}><summary>More options <span class="muted small">(low-stock warning, checklist, also book, states, notes)</span></summary>
      <label>Warn me when fewer than this many are in store (optional; for items with states, only ones ready to go out count)</label><input type="number" name="minLevel" min="0" value="${i.minLevel || 0}">
      <label>Return checklist (one check per line, shown when returned)</label><textarea name="checklist" rows="3" placeholder="All pegs present&#10;No tears or holes&#10;Clean and dry">${esc(i.checklist)}</textarea>
      <label>Also book with this item (optional)</label>
      <div class="small muted" style="margin:-.2rem 0 .4rem">Anything listed here is added automatically whenever this item is booked. Example: on a <b>Stove</b>, add <b>Gas bottle</b>; on a <b>Lantern</b>, add the same <b>Gas bottle</b>. Gas bottles can still be booked on their own, and one bottle type can be listed on as many items as you like.</div>
      <div id="needs">${needRows(i)}</div><button type="button" class="sm" id="addneed">+ Add another item</button>
      ${id ? usedBy(i) : ''}
      <label>Return states (optional)</label><input name="returnStates" value="${esc((i.returnStates || []).join(', '))}" placeholder="e.g. Full, Partial, Empty">
      <div class="small muted">For things that come back in different conditions, like gas bottles. When returned, each one is put in a state (e.g. 2 Full, 2 Partial, 2 Empty) and it's recorded. Leave blank if it doesn't matter.</div>
      <label>Ready to go straight back out (optional)</label><input name="readyStates" value="${esc((i.readyStates || []).join(', '))}" placeholder="e.g. Full, Partial">
      <div class="small muted">States listed here can be checked out again as they are. Any other state (e.g. Empty) needs action first – it can't go out until you move it with <b>🔄 Change state</b> (e.g. after refilling). Blank = every state is fine.</div>
      <label>Checklist on return</label><select name="checklistMode"><option value="optional" ${i.checklistRequired ? '' : 'selected'}>Optional – shown as a reminder</option><option value="compulsory" ${i.checklistRequired ? 'selected' : ''}>Compulsory – every line must be marked pass or fail before a return can be confirmed</option></select>
      <label>Notes</label><textarea name="notes" rows="2">${esc(i.notes)}</textarea>
      </details>
      ${id ? '' : pickRow}
      <div class="err"></div><div class="row">${id && isAdmin() ? '<button type="button" class="dng" id="delitem">Delete</button>' : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async (d, f) => {
        d.id = id; d.noRego = d.kind === 'boat' && d.rego !== 'on';
        d.needs = [...f.querySelectorAll('.needrow')].filter(r => r.querySelector('.n-item').value).map(r => ({ itemId: r.querySelector('.n-item').value, per: r.querySelector('.n-per').value, both: r.querySelector('.n-both').checked }));
        if (d.kind && !d.noRego) { d.units = []; for (let m = 1; d['u' + m + '_reg'] !== undefined; m++) d.units.push({ reg: d['u' + m + '_reg'], serial: d['u' + m + '_vin'], dates: { 'Rego expiry': d['u' + m + '_exp'] || '' } }); }
        const r = await call('saveItem', d); if (!r.ok) return r;
        toast((send && await send({ itemId: r.item.id })) || 'Saved'); return r;
      });
    const send = id ? null : wirePick();
    const addNeed = () => { const h = document.createElement('div'); h.innerHTML = needRow(id, null); $('#needs').appendChild(h.firstElementChild); };
    $('#addneed').onclick = addNeed;
    { const ks = $('#dlg select[name=kind]'), rg = $('#dlg input[name=rego]'), tk = $('#dlg input[name=tracked]'), tot = $('#dlg input[name=total]'), box = $('#vehunits');
      const val = (n, k) => { const el = box.querySelector(`[name="u${n}_${k}"]`); return el ? el.value : undefined; };
      const renderVeh = () => {
        const reged = ks.value === 'trailer' || (ks.value === 'boat' && rg.checked);
        tot.readOnly = reged; if (reged) tot.value = 1; // each trailer / registered boat is its own item
        if (!reged) { box.innerHTML = ''; return; }
        const n = Math.max(1, Math.min(40, parseInt(tot.value, 10) || 1)), un = (i.units || {});
        box.innerHTML = '<h3 style="margin:.8rem 0 .3rem">Each ' + (ks.value === 'boat' ? 'boat' : 'trailer') + '</h3>' + Array.from({ length: n }, (_, k) => k + 1).map(m => { const u = un[m] || {}, g = (key, dflt) => { const v = val(m, key); return v === undefined ? dflt : v; };
          return `<div class="card" style="margin:.3rem 0"><b>#${m}</b><div class="two"><div><label style="margin-top:.2rem">${reged ? 'Rego number' : 'Name / ID'}</label><input name="u${m}_reg" value="${esc(g('reg', u.reg || ''))}" maxlength="40" placeholder="${reged ? 'e.g. 1AB 2CD' : 'e.g. hull number'}"></div>
            <div><label style="margin-top:.2rem">${reged ? 'VIN' : 'HIN / serial'}</label><input name="u${m}_vin" value="${esc(g('vin', u.serial || ''))}" maxlength="40"></div></div>
            ${reged ? `<label style="margin-top:.4rem">Rego expiry</label><input type="date" name="u${m}_exp" value="${esc(g('exp', (u.dates || {})['Rego expiry'] || ''))}">` : ''}</div>`; }).join('');
      };
      renderVeh(); tot.addEventListener('input', renderVeh); rg.addEventListener('change', renderVeh);
      ks.addEventListener('change', renderVeh);
      ks.onchange = () => { const v = ks.value === 'trailer' || (ks.value === 'boat' && rg.checked); $('#regorow').style.display = ks.value === 'boat' ? 'flex' : 'none'; $('#kindhint').style.display = v ? '' : 'none'; $('#trackedrow').style.display = v ? 'none' : 'flex'; if (v) tk.checked = true; }; rg.addEventListener('change', ks.onchange); }
    $('#needs').addEventListener('click', e => { if (e.target.matches('.n-del')) e.target.closest('.needrow').remove(); });
    const del = $('#delitem');
    if (del) del.onclick = async () => { if (!await ask('Delete this item and its booking history?')) return; const r = await call('deleteItem', id); if (r.ok) { closeDlg(); toast('Item deleted', () => call('restoreItem', r.removed)); } else $('#dlg .err').textContent = r.error; };
  }
  const money = n => '$' + Number(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // "Bought 12 Mar 2023 · $120.00 each · $1,200.00 for all 10"
  function worthLine(i) {
    const bits = []; if (i.purchased) bits.push('Bought ' + new Date(i.purchased + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }));
    if (typeof i.value === 'number') bits.push(money(i.value) + (i.total > 1 ? ' each · ' + money(L.itemWorth(i)) + ' for all ' + i.total : ''));
    return bits.length ? `<div class="small muted" style="margin:.3rem 0">💲 ${bits.join(' · ')}</div>` : '';
  }
  function itemDetail(id) {
    const i = item(id), t = todayStr(), s = L.stock(i, S.bookings, t);
    const bs = S.bookings.filter(b => b.itemId === id && (b.status === 'out' || b.status === 'booked')).sort((a, b) => a.start.localeCompare(b.start));
    dialog(`<div class="row"><h2 class="sp">${esc(i.name)} ${i.code ? `<span class="tag">${esc(i.code)}</span>` : ''}</h2>${canEditItem(i) ? `<button data-act="edititem" data-id="${id}">Edit</button>` : ''}</div>
      <div class="grid"><div class="stat"><b>${s.total}</b><span>owned</span></div><div class="stat"><b>${s.inStore}</b><span>in store</span></div><div class="stat"><b>${s.out}</b><span>out</span></div><div class="stat"><b>${s.oos}</b><span>need repair</span></div>${s.expired ? `<div class="stat"><b>${s.expired}</b><span>rego expired</span></div>` : ''}</div>
      ${photoBox({ itemId: id }, 'item', i.name)}${worthLine(i)}${levelsLine(i)}${hasStates(i) && can() ? `<div class="row"><button class="sm" data-act="movestate" data-id="${id}">🔄 Change state</button><button class="sm" data-act="setlevels" data-id="${id}">🔢 Count what's in store</button></div>` : ''}
      ${unitsBlock(i)}
      <h3>Bookings</h3>${bs.map(bookingCard).join('') || '<p class="muted small">None active.</p>'}
      <div class="row"><button class="pri" data-act="newbooking" data-item="${id}">+ Book</button><button data-act="qrlabels" data-id="${id}">🏷 QR label${i.tracked ? 's' : ''}</button><span class="sp"></span></div>
      ${returnsBlock(i)}
      ${maintBlock(i)}<div class="row" style="margin-top:1rem"><span class="sp"></span><button data-close>Close</button></div>`);
  }
  /* ---------- individually tracked units + QR codes ---------- */
  // Registration / ID shown next to a unit's number, and a tag when a dated requirement has run out or is close.
  const unitSub = (i, n) => { const u = (i.units || {})[n] || {};
    if (i.kind && !isReg(i)) { const bits = [u.reg ? 'ID ' + esc(u.reg) : '', u.serial ? 'HIN ' + esc(u.serial) : ''].filter(Boolean); return bits.length ? `<div class="small muted" style="font-weight:400">${bits.join(' · ')}</div>` : ''; }
    if (i.kind) { const ex = (u.dates || {})['Rego expiry'], bits = [u.reg ? 'Rego ' + esc(u.reg) : '', u.serial ? 'VIN ' + esc(u.serial) : '', ex ? 'expires ' + fd(ex) : 'no expiry set'].filter(Boolean); return `<div class="small muted" style="font-weight:400">${bits.join(' · ')}</div>`; }
    return u && u.reg ? ` <span class="muted small">${esc(u.reg)}</span>` : ''; };
  function expTag(i, n) {
    const w = L.expiryWarn(S), dt = ((i.units || {})[n] || {}).dates || {}, t = todayStr();
    const bad = (i.requirements || []).filter(r => dt[r]).map(r => ({ r, d: L.diffDays(t, dt[r]) })).sort((a, b) => a.d - b.d)[0];
    if (!bad || bad.d > w.early) return '';
    return `<span class="tag ${bad.d <= 7 ? 'red' : 'amb'}">${bad.d < 0 ? '⛔ ' + esc(bad.r) + ' expired' : '⚠ ' + esc(bad.r) + ' in ' + bad.d + 'd'}</span>`;
  }
  function unitDetailsForm(itemId, n) {
    const it = item(itemId), u = (it.units || {})[n] || {}, dt = u.dates || {}, veh = isReg(it);
    dialog(`<h2>${esc(L.unitName(it, n))} – details</h2><form><div class="two"><div><label style="margin-top:0">${veh ? 'Rego number' : 'Registration / ID'}</label><input name="reg" value="${esc(u.reg || '')}" maxlength="40" ${veh ? 'placeholder="e.g. 1AB 2CD"' : 'placeholder="e.g. plate or hull number"'}></div>
      <div><label style="margin-top:0">${veh ? 'VIN' : 'Serial'}</label><input name="serial" value="${esc(u.serial || '')}" maxlength="40"></div></div>
      ${(it.requirements || []).map((r, k) => `<label>${esc(r)}${/expiry/i.test(r) ? '' : ' runs out on'}</label><input type="date" name="d_${k}" value="${esc(dt[r] || '')}">`).join('')}
      ${(it.requirements || []).length ? '<div class="small muted">Leave a date empty if it doesn\'t apply. Once a date has passed this unit can\'t be booked until you renew it here.</div>' : ''}
      <label>Notes (optional)</label><textarea name="note" rows="2" maxlength="200">${esc(u.note || '')}</textarea>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async d => { const dates = {}; (it.requirements || []).forEach((r, k) => { dates[r] = d['d_' + k] || ''; }); const r = await call('saveUnit', itemId, n, { reg: d.reg, serial: d.serial, note: d.note, dates }); if (r.ok) setTimeout(() => unitDialog(itemId, n), 0); return r; });
  }
  function unitsBlock(i) {
    if (!i.tracked) return '';
    const rows = []; for (let n = 1; n <= i.total; n++) {
      const u = L.unitInfo(S, i, n);
      if (unitFilter === 'attn' && i.total > 6 && u.state !== 'oos' && !expTag(i, n)) continue;
      rows.push(`<div class="card row" data-act="unit" data-item="${i.id}" data-n="${n}" style="cursor:pointer;padding:.4rem .7rem;margin:.25rem 0">${thumb(((i.units || {})[n] || {}).photo, L.unitName(i, n))}<b class="sp">#${n}${unitSub(i, n)}</b>${expTag(i, n)}${u.state === 'oos' ? `<span class="tag red">🔧 ${esc(u.issues[0].note || 'out of service')}</span>` : u.state === 'out' ? `<span class="tag blu">out – ${esc(u.held.borrower)} (back ${fd(u.held.end)})</span>` : '<span class="tag grn">in store</span>'}</div>`);
    }
    const chips = i.total > 6 ? `<div class="tabs">${[['', 'All'], ['attn', 'Needs attention']].map(([k, n]) => `<button class="sm ${unitFilter === k ? 'on' : ''}" data-act="unitfilter" data-v="${k}" data-id="${i.id}">${n}</button>`).join('')}</div>` : '';
    return `<h3>Each one <span class="small muted">(tap one for its page, scan its QR code to open it on a phone)</span></h3>${chips}${rows.join('') || '<div class="card muted">Nothing needs attention. 🎉</div>'}`;
  }
  // A unit with its own asset ID (not a registered vehicle) gets a QR code made from that ID, so labels stay valid if numbering changes
  const assetTag = (it, n) => { const t = n && !isReg(it) ? String(((it.units || {})[n] || {}).reg || '').trim() : ''; return /^[A-Za-z0-9._-]{1,40}$/.test(t) && findTag(t).length === 1 ? t : ''; };
  const findTag = t => { const out = [], low = String(t).trim().toLowerCase(); if (!low) return out; S.items.forEach(it => { if (it.tracked && !isReg(it)) Object.keys(it.units || {}).forEach(n => { if (+n <= it.total && String(it.units[n].reg || '').trim().toLowerCase() === low) out.push([it, +n]); }); }); return out; };
  const qrUrl = (it, n) => location.origin + '/#' + (assetTag(it, n) ? `a=${assetTag(it, n)}` : n ? `u=${it.id}.${n}` : `i=${it.id}`);
  function qrSvg(url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
  function labelsHtml(ids) {
    const items = ids.map(item).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)), cells = [];
    for (const it of items) for (let n = it.tracked ? 1 : 0; n <= (it.tracked ? it.total : 0); n++) {
      cells.push(`<div class="qrl">${qrSvg(qrUrl(it, n))}<div class="qn">${esc(n ? L.unitName(it, n) : it.name)}${assetTag(it, n) ? ' · ' + esc(assetTag(it, n)) : ''}</div><div class="qs">${esc(groupName)}</div></div>`);
    }
    return cells.length ? `<div class="qrgrid">${cells.join('')}</div>` : '<p class="muted">Nothing to label.</p>';
  }
  function qrLabels(ids) {
    const n = (labelsHtml(ids).match(/class="qrl"/g) || []).length;
    dialog(`<h2>QR labels</h2><p class="small muted" style="margin-top:0">${n} label${n === 1 ? '' : 's'}. Each QR code opens that item${ids.length === 1 && item(ids[0]).tracked ? ' (or that exact one, for numbered items)' : ''} on a phone – you need to be signed in. Print on sticky labels or paper, then stick them on.</p>
      <div style="max-height:50vh;overflow:auto">${labelsHtml(ids)}</div><div class="row" style="margin-top:.6rem"><button class="pri" data-act="printqr" data-ids="${ids.join(',')}">🖨 Print</button><span class="sp"></span><button data-close>Close</button></div>`);
  }
  // What a phone sees after scanning a numbered unit's QR code
  function unitFacts(it, n) {
    const u = (it.units || {})[n] || {}, t = todayStr(), dt = u.dates || {}, w = L.expiryWarn(S), bits = [];
    if (u.reg) bits.push((it.kind ? 'Rego' : 'Reg/ID') + ' <b>' + esc(u.reg) + '</b>'); if (u.serial) bits.push((it.kind ? 'VIN' : 'Serial') + ' <b>' + esc(u.serial) + '</b>');
    const reqs = (it.requirements || []).map(r => { const d = dt[r] ? L.diffDays(t, dt[r]) : null; return `<div class="small">${esc(r)}: ${dt[r] ? `<b>${fd(dt[r])}</b> <span class="tag ${d < 0 || d <= 7 ? 'red' : d <= w.early ? 'amb' : 'grn'}">${d < 0 ? 'expired' : d === 0 ? 'today' : d + ' days'}</span>` : '<span class="muted">date not set</span>'}</div>`; }).join('');
    return (bits.length ? `<div class="small" style="margin:.3rem 0">${bits.join(' · ')}</div>` : '') + reqs + (u.note ? `<div class="small muted">${esc(u.note)}</div>` : '');
  }
  // One timeline for a unit: bookings, problems reported and fixed, and changes to its details and dates.
  function unitTimeline(it, n, u) {
    const ev = [];
    S.bookings.filter(b => b.itemId === it.id && (b.units || []).includes(n) && b.status !== 'cancelled' && b.status !== 'booked').forEach(b => {
      const late = b.status === 'returned' && b.returnedAt && b.returnedAt > b.end;
      ev.push({ d: b.start, t: `🚚 ${b.status === 'out' ? 'Out with' : 'Used by'} <b>${esc(b.borrower)}</b>, ${fd(b.start)} → ${fd(b.end)}${b.driver ? ' · ' + esc(b.driver) + ' driving' : ''}${late ? ' <span class="tag amb">returned late</span>' : ''}` }); });
    (it.issues || []).filter(x => x.unit === n).forEach(x => { ev.push({ d: x.date, t: `🔧 Problem: ${esc(x.note)}` }); if (x.resolved) ev.push({ d: x.resolvedOn || x.date, t: `✔ Fixed: ${esc(x.note)}${x.fix ? ' → ' + esc(x.fix) : ''}${x.cost ? ' · ' + money(x.cost) : ''}` }); });
    ((u && u.log) || []).forEach(l => ev.push({ d: l.date, t: `✎ ${esc(l.text)}${l.by ? ' <span class="muted">– ' + esc(l.by) + '</span>' : ''}` }));
    ev.sort((a, b) => b.d.localeCompare(a.d));
    return ev.length ? `<h3>History</h3><div class="small" style="max-height:30vh;overflow:auto">${ev.slice(0, 40).map(e => `<div style="padding:.15rem 0"><span class="muted">${fd(e.d)}</span> ${e.t}</div>`).join('')}</div>` : '';
  }
  function unitDialog(itemId, n) {
    const it = item(itemId); if (!it) return toast('That item no longer exists.');
    if (!it.tracked) return itemDetail(itemId);
    n = parseInt(n, 10); if (!(n >= 1 && n <= it.total)) return toast(`${it.name} only has ${it.total}.`);
    const t = todayStr(), u = L.unitInfo(S, it, n), editor = can();
    const tag = u.state === 'oos' ? '<span class="tag red">🔧 out of service</span>' : u.issues.length && u.state === 'store' ? '<span class="tag amb">🔧 needs maintenance (usable)</span>' : u.state === 'out' ? `<span class="tag blu">out with ${esc(u.held.borrower)}</span>` : '<span class="tag grn">in store</span>';
    const cands = S.bookings.filter(b => b.itemId === it.id && (b.units || []).length < b.qty && !(b.units || []).includes(n)
      && ((b.status === 'booked' && b.end >= t && b.start <= L.addDays(t, prefs.soonDays)) || b.status === 'out'));
    dialog(`<div class="row"><h2 class="sp">${esc(L.unitName(it, n))}</h2>${tag}</div>${it.code ? `<div class="small muted">${esc(it.code)}</div>` : ''}
      ${photoBox(it.total > 1 ? { itemId, unit: n } : { itemId }, n, L.unitName(it, n))}${it.total > 1 && !((it.units || {})[n] || {}).photo && it.photo ? `<div class="photo sml"><img src="${photoUrl(it.photo)}" alt="Photo of ${esc(it.name)}" data-act="photoview" data-id="${esc(it.photo)}"><div class="small muted">All ${esc(it.name)}</div></div>` : ''}
      ${unitFacts(it, n)}${canEditItem(it) ? `<div class="row" style="margin:.3rem 0"><button class="sm" data-act="unitdetails" data-item="${it.id}" data-n="${n}">✎ Details &amp; dates</button></div>` : ''}
      ${u.issues.map(x => `<div class="alert warn"><div class="sp"><div class="t">Problem: ${esc(x.note)} ${x.functional ? '<span class="tag amb">functional</span>' : '<span class="tag red">non-functional</span>'}</div><div class="d">reported ${fd(x.date)}${x.by ? ' by ' + esc(x.by) : ''}</div>${photoBox({ itemId, issueId: x.id }, n, 'the problem')}</div>${canMaint() ? `<button class="sm" data-act="togfn" data-n="${n}" data-item="${it.id}" data-id="${x.id}">${x.functional ? 'Mark non-functional' : 'Mark functional'}</button><button class="sm pri" data-act="resolve" data-item="${it.id}" data-id="${x.id}">Fixed</button>` : ''}</div>`).join('')}
      ${editor && !u.issues.length ? `<div class="row" style="margin:.7rem 0"><button class="pri" data-act="unitissue" data-item="${it.id}" data-n="${n}">🔧 Report a problem</button></div>` : ''}
      ${u.held ? `<div class="card"><div class="small">With <b>${esc(u.held.borrower)}</b>, due back ${fd(u.held.end)}</div>${editor ? `<div class="row" style="margin-top:.4rem"><button class="sm pri" data-act="return" data-id="${u.held.id}">↩ Return</button></div>` : ''}</div>` : ''}
      ${editor && !u.issues.length && !u.held ? cands.map(b => `<div class="card"><div class="small"><b>${esc(b.borrower)}</b> – ${b.qty} × ${esc(it.name)}, ${fd(b.start)} → ${fd(b.end)}${(b.units || []).length ? ` · ${b.units.length} of ${b.qty} scanned` : ''}</div><div class="row" style="margin-top:.4rem"><button class="sm pri" data-act="unitco" data-booking="${b.id}" data-item="${it.id}" data-n="${n}">${b.status === 'booked' ? 'Check out for them' : 'Add to their checkout'}</button></div></div>`).join('') : ''}
      ${editor && u.state === 'store' && !cands.length ? `<div class="row" style="margin:.5rem 0"><button data-act="newbooking" data-item="${it.id}">+ Book it</button></div>` : ''}
      ${unitTimeline(it, n, (it.units || {})[n])}
      <div class="row" style="margin-top:1rem"><button data-act="item" data-id="${it.id}">All ${esc(it.name)}</button><span class="sp"></span><button data-close>Close</button></div>`);
  }
  // live "x of y assigned" under each condition box
  document.addEventListener('input', () => {
    document.querySelectorAll('#dlg [data-states]').forEach(box => {
      const sc = box.dataset.states, qi = $(qtySel(sc)), q = qi ? parseInt(qi.value, 10) || 0 : 0;
      const sum = [...box.querySelectorAll('input[type=number]')].reduce((a, i) => a + (parseInt(i.value, 10) || 0), 0), sp = box.querySelector('[data-statesum]');
      if (sp) { sp.textContent = `${sum} of ${q} assigned`; sp.style.color = sum === q ? 'var(--g)' : 'var(--red)'; }
    });
  });
  /* ---------- scan lots in a row ---------- */
  // What a scanned code or typed ID means: { it, n } (n = 0 for things that aren't numbered) or { error }
  function readCode(text) {
    const t = String(text).trim(), h = /#(u|i|a)=([A-Za-z0-9._-]+)$/.exec(t);
    if (h && h[1] !== 'a') { const [id, n] = h[2].split('.'), it = item(id); if (!it) return { error: 'That label is for something that is no longer in Hitch.' };
      return it.tracked ? (+n >= 1 && +n <= it.total ? { it, n: +n } : { error: `${it.name} is numbered. Scan the label on the exact one.` }) : { it, n: 0 }; }
    const id = h ? h[2] : t, f = findTag(id), low = id.toLowerCase();
    if (f.length === 1) return { it: f[0][0], n: f[0][1] }; if (f.length) return { error: `${f.length} things have the ID ${id}.` };
    const m = /^(.+?)\s*#\s*(\d+)$/.exec(id), by = x => S.items.filter(i => (i.code || '').toLowerCase() === x || i.name.toLowerCase() === x), one = by(low), num = m ? by(m[1].toLowerCase()) : [];
    if (num.length === 1 && num[0].tracked && +m[2] >= 1 && +m[2] <= num[0].total) return { it: num[0], n: +m[2] };
    if (one.length === 1) return one[0].tracked ? { it: one[0], error: `${one[0].name} is numbered. Scan the label on the exact one, or type ${one[0].code || one[0].name} #1.` } : { it: one[0], n: 0 };
    return { error: `Nothing in Hitch matches "${id.slice(0, 40)}".` };
  }
  let scan = null, camStop = null; // scan = { mode: 'out' | 'in' | 'count' | 'find', who, list: [{ it: id, n, b: bookingId, alt: [ids] }], loc }
  const stopCam = () => { if (camStop) camStop(); camStop = null; };
  document.addEventListener('close', e => { if (e.target.id === 'dlg') stopCam(); }, true);
  // Who gear can be handed to: each borrower and set of dates waiting, plus numbered gear already out whose numbers weren't all noted
  function scanGroups() {
    const t = todayStr(), g = {};
    S.bookings.filter(b => (b.status === 'booked' && b.end >= t) || (b.status === 'out' && (item(b.itemId) || {}).tracked && (b.units || []).length < b.qty && !b.returned))
      .forEach(b => { const k = [b.start, b.end, b.borrower].join('|'); (g[k] = g[k] || { k, start: b.start, end: b.end, who: b.borrower, bs: [] }).bs.push(b); });
    return Object.values(g).sort((a, b) => a.start.localeCompare(b.start) || a.who.localeCompare(b.who));
  }
  const scanned = (id, n) => scan.list.some(x => x.it === id && x.n === n);
  // Returns { ok, msg } and adds to the list when it fits.
  function scanAdd(text) {
    const c = readCode(text);
    if (scan.mode === 'find' && c.it) { window.ScoutScan.beep(true); stopCam(); if (c.n) unitDialog(c.it.id, c.n); else itemDetail(c.it.id); return null; } // just open its page
    if (c.error) return { msg: c.error };
    const { it, n } = c, name = n ? L.unitName(it, n) : it.name, t = todayStr();
    if (scan.mode === 'count') return countScan(it, n, name);
    if (scanned(it.id, n)) return { ok: true, dup: true, msg: `${name} is already on the list.` };
    if (scan.mode === 'out') {
      const grp = scanGroups().find(g => g.k === scan.who); if (!grp) return { msg: 'Choose who is taking it first.' };
      const mine = grp.bs.filter(b => b.itemId === it.id); if (!mine.length) return { msg: `${name} isn't on the booking for ${grp.who}.` };
      const b = mine.find(x => n ? (x.units || []).length + scan.list.filter(y => y.b === x.id).length < x.qty : x.status === 'booked');
      if (!b) return { msg: `${grp.who} already has all ${mine.reduce((a, x) => a + x.qty, 0)} ${it.name}.` };
      const pr = n && L.unitProblem(S, it, n, b, t); if (pr) return { msg: pr };
      scan.list.unshift({ it: it.id, n, b: b.id, alt: [] }); return { ok: true, msg: name };
    }
    const held = n && L.unitInfo(S, it, n).held, outs = S.bookings.filter(b => b.itemId === it.id && b.status === 'out').sort((a, b) => a.end.localeCompare(b.end));
    const cand = held ? [held] : n ? outs.filter(b => (b.units || []).length + scan.list.filter(y => y.b === b.id && !(b.units || []).includes(y.n)).length < b.qty) : outs;
    if (!cand.length) return { msg: `${name} isn't out with anyone.` };
    scan.list.unshift({ it: it.id, n, b: cand[0].id, alt: cand.length > 1 ? cand.map(b => b.id) : [] });
    return { ok: true, msg: `${name} – ${cand.length > 1 ? 'check who had it' : cand[0].borrower}` };
  }
  function scanBody() {
    const row = (x, i) => { const it = item(x.it), b = S.bookings.find(y => y.id === x.b); if (!it || !b) return '';
      return `<div class="row" style="padding:.3rem 0;border-top:1px solid var(--bd)"><span class="sp"><b>${esc(x.n ? L.unitName(it, x.n) : `${b.status === 'out' ? b.qty - (b.returned || 0) : b.qty}× ${it.name}`)}</b>${scan.mode === 'in' && !x.alt.length ? ` <span class="small muted">${esc(b.borrower)}</span>` : ''}</span>
        ${x.alt.length ? `<select data-scanwho="${i}" aria-label="Who had it" style="width:auto;max-width:11rem">${x.alt.map(id => { const y = S.bookings.find(z => z.id === id); return `<option value="${id}" ${id === x.b ? 'selected' : ''}>${esc(y.borrower)}, due ${fd(y.end)}</option>`; }).join('')}</select>` : ''}<button class="sm" data-act="scandel" data-i="${i}" aria-label="Remove">✕</button></div>`; };
    let left = '';
    if (scan.mode === 'out') { const g = scanGroups().find(x => x.k === scan.who);
      const todo = g ? g.bs.map(b => { const it = item(b.itemId), got = scan.list.filter(x => x.b === b.id).length, need = it.tracked ? b.qty - (b.units || []).length - got : got ? 0 : b.qty; return need > 0 ? `${need}× ${it.name}` : ''; }).filter(Boolean) : [];
      left = g ? `<div class="small ${todo.length ? 'muted' : ''}" style="margin:.4rem 0">${todo.length ? 'Still to scan: ' + esc(todo.join(', ')) : '✅ Everything on this booking is scanned.'}</div>` : ''; }
    return `${left}${scan.list.map(row).join('')}`;
  }
  const drawScan = () => { if (!$('#scanlist') || !scan) return; $('#scanlist').innerHTML = scan.mode === 'count' ? countBody() : scanBody(); const go = $('#scango'); if (go) { go.disabled = !scan.list.length; go.textContent = scan.list.length ? `Continue (${scan.list.length})` : 'Continue'; } };
  function onScan(text) {
    if (!scan) return; const r = scanAdd(text); if (!r) return; const m = $('#scanmsg');
    window.ScoutScan.beep(!!r.ok); if (m) { m.textContent = (r.ok ? (r.dup ? '' : '✔ ') : '✕ ') + r.msg; m.className = 'scanmsg ' + (r.ok ? 'ok' : 'bad'); } drawScan();
  }
  function scanDialog(mode) {
    if (!scan || scan.mode !== mode) scan = { mode, who: '', list: [], loc: stk.loc };
    if (mode === 'count') scan.loc = stk.loc;
    scan.list = scan.list.filter(x => S.bookings.some(b => b.id === x.b && b.status !== 'returned' && b.status !== 'cancelled'));
    const gs = mode === 'out' ? scanGroups() : [], t = todayStr();
    if (mode === 'out' && !gs.length) { // nothing to hand out: stay on the tab that is open, or start on one that is useful
      if ($('#scanvid')) { scan = null; toast('Nothing is waiting to be collected.'); return scanDialog('in'); }
      return scanDialog(S.bookings.some(b => b.status === 'out') ? 'in' : 'find'); }
    if (mode === 'out' && !gs.some(g => g.k === scan.who)) { scan.who = gs[0].k; scan.list = []; }
    dialog(`<h2>${mode === 'count' ? 'Scan to count' : 'Scan gear'}</h2>
      ${mode === 'find' && !can() ? '' : mode === 'count' ? `<div class="small muted">${stk.loc ? `You are in <b>${esc(stk.loc)}</b>. Anything that belongs somewhere else is noted.` : 'Each scan is saved straight away.'}</div>` : `<div class="tabs"><button data-act="scanmode" data-m="out" class="${mode === 'out' ? 'on' : ''}">Going out</button><button data-act="scanmode" data-m="in" class="${mode === 'in' ? 'on' : ''}">Coming back</button><button data-act="scanmode" data-m="find" class="${mode === 'find' ? 'on' : ''}">Look up</button></div>`}
      ${mode === 'out' ? `<label>Who is taking it?</label><select id="scanwho">${gs.map(g => `<option value="${esc(g.k)}" ${g.k === scan.who ? 'selected' : ''}>${esc(g.who)}, ${fd(g.start)} → ${fd(g.end)}${g.start > t ? ' (starts later)' : ''}</option>`).join('')}</select>` : ''}
      <div class="scanbox"><video id="scanvid" playsinline muted></video><div id="scancam" class="small">Starting the camera…</div></div>
      <div id="scanmsg" class="scanmsg" role="status">${scan.list.length ? '' : mode === 'find' ? 'Point the camera at a label to open its page.' : 'Point the camera at a label.'}</div>
      <input id="scantext" placeholder="Or type an ID, or use a barcode scanner, then Enter" autocomplete="off" autocapitalize="off" aria-label="Type an ID">
      <div id="scanlist" style="max-height:30vh;overflow:auto"></div>
      <div class="row" style="margin-top:.8rem"><button data-close>${mode === 'count' ? 'Done' : 'Close'}</button><span class="sp"></span>${mode === 'count' || mode === 'find' ? '' : '<button class="pri" data-act="scango" id="scango">Continue</button>'}</div>`);
    drawScan(); stopCam();
    const say = m => { const x = $('#scancam'); if (x) { x.textContent = m; x.hidden = !m; } }, v = $('#scanvid');
    v.addEventListener('playing', () => say('')); window.ScoutScan.start(v, onScan, m => { say(m); }).then(stop => { if (v.isConnected && $('#dlg').open) camStop = stop; else stop(); });
  }
  document.addEventListener('keydown', e => { if (e.key !== 'Enter' || !e.target || e.target.id !== 'scantext') return; e.preventDefault(); const v = e.target.value.trim(); e.target.value = ''; if (v) onScan(v); });
  document.addEventListener('change', e => {
    if (!scan) return;
    if (e.target.id === 'scanwho') { scan.who = e.target.value; scan.list = []; drawScan(); }
    if (e.target.dataset.scanwho !== undefined) scan.list[+e.target.dataset.scanwho].b = e.target.value;
  });
  function scanGo() {
    const pre = {}; scan.list.forEach(x => { const p = pre[x.b] = pre[x.b] || { units: [] }; if (x.n) p.units.push(x.n); });
    stopCam(); if (scan.mode === 'out') massCheckoutForm(pre); else massReturnForm(pre);
  }

  /* ---------- stocktake (admins only; everyone else just sees the blocked dates) ---------- */
  let stk = { loc: '', todo: false, q: '' }, stkQueue = [], stkBusy = false;
  const stkDates = k => k.start === k.end ? fd(k.start) : `${fd(k.start)} → ${fd(k.end)}`;
  // Counts are saved as they're made. If the signal drops they wait here and are sent again.
  async function stkSave(id, entry) {
    if (entry) stkQueue.push({ id, entry }); if (stkBusy || !stkQueue.length) return; stkBusy = true; let size = 100;
    try {
      while (stkQueue.length) {
        const k = stkQueue[0].id, batch = stkQueue.filter(x => x.id === k).slice(0, size), r = await call('countStock', k, batch.map(x => x.entry));
        if (r.ok) stkQueue = stkQueue.filter(x => !batch.includes(x));
        else if (!r.offline && batch.length > 1) size = 1; // one of them was refused: send them one by one so the rest still count
        else if (!r.offline) { stkQueue = stkQueue.filter(x => !batch.includes(x)); toast(r.error); }
        else { toast('No connection. Your counts are kept on this phone and will be sent when it is back – keep Hitch open.'); setTimeout(() => stkSave(), 5000); break; }
      }
    } finally { stkBusy = false; if (view === 'stocktake') render(); drawScan(); }
  }
  function countScan(it, n, name) {
    const k = L.openStocktake(S, todayStr()); if (!k) return { msg: 'There is no stocktake open.' };
    if (!n) { const s = L.stocktakeReport(S, k.id, todayStr()).rows.find(r => r.id === it.id);
      dialog(`<h2>${esc(it.name)}</h2><form><label>How many are here?</label><input type="number" name="q" min="0" value="${s.expected}" required><div class="small muted">${s.expected} should be here${s.out ? ` (${s.out} out)` : ''}.</div><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save count</button></div></form>`,
        async d => { await stkSave(k.id, { itemId: it.id, qty: d.q, loc: stk.loc }); setTimeout(() => scanDialog('count'), 0); return { ok: true }; });
      window.ScoutScan.beep(true); return null; }
    const c = (k.counts || {})[it.id]; if ((c && (c.units || []).includes(n)) || stkQueue.some(x => x.entry.itemId === it.id && x.entry.n === n)) return { ok: true, dup: true, msg: `${name} is already counted.` };
    stkSave(k.id, { itemId: it.id, n, loc: stk.loc }); scan.recent = [name].concat(scan.recent || []).slice(0, 30);
    const h = L.unitInfo(S, it, n).held, off = stk.loc && it.location && it.location.toLowerCase() !== stk.loc.toLowerCase();
    return { ok: true, msg: name + (h ? ` (still marked as out with ${h.borrower})` : off ? ` (belongs in ${it.location})` : '') };
  }
  const countBody = () => `<div class="small muted" style="margin:.4rem 0">${stkQueue.length ? `⏳ ${stkQueue.length} waiting to be saved` : (scan.recent || []).length ? '✔ All saved' : ''}</div>${(scan.recent || []).map(x => `<div class="small" style="padding:.2rem 0;border-top:1px solid var(--bd)">${esc(x)}</div>`).join('')}`;
  const locations = () => [...new Set(S.items.map(i => (i.location || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const summaryTable = m => m.lines.length ? `<div style="overflow-x:auto"><table style="width:100%"><tr class="small muted"><th align="left">Item</th><th align="right">Expected</th><th align="right">Found</th><th align="left">What was different</th></tr>${m.lines.map(l => `<tr><td>${esc(l.name)}${l.location ? ` <span class="muted small">${esc(l.location)}</span>` : ''}</td><td align="right">${l.expected}</td><td align="right">${l.counted}</td><td class="small">${esc(l.note)}${l.fixed ? ` <span class="tag grn">${esc(l.fixed)}</span>` : ''}</td></tr>`).join('')}</table></div>` : '<p>✅ Everything counted was where it should be.</p>';
  function stocktake() {
    const t = todayStr(), all = S.stocktakes || [], open = L.openStocktake(S, t), plan = all.filter(k => !k.done && k !== open).sort((a, b) => a.start.localeCompare(b.start)), done = all.filter(k => k.done).slice().reverse();
    const adm = k => `<button class="sm" data-act="stkedit" data-id="${k.id}">✎ Change</button><button class="sm dng" data-act="stkdel" data-id="${k.id}">✕</button>`;
    const over = k => { const xs = L.stocktakeOverlaps(S, k).filter(b => b.end >= t); return xs.length ? `<details class="small" style="margin-top:.4rem"><summary>⚠ ${xs.length} booking${xs.length === 1 ? '' : 's'} made earlier will still have gear away</summary>${xs.map(b => `<div>${b.qty}× ${esc((item(b.itemId) || {}).name)} – ${esc(b.borrower)} <span class="muted">${fd(b.start)} → ${fd(b.end)}</span></div>`).join('')}</details>` : '<div class="small muted">Nothing is booked over it.</div>'; };
    let h = `<div class="row"><button data-act="nav" data-v="items">‹ Items</button><h2 class="sp">Stocktake</h2><button class="pri" data-act="stkedit">+ Plan a stocktake</button></div>`;
    if (!all.length) h += `<div class="card">Pick a date to count everything. Nobody can make a new booking over that date, so as much gear as possible is on the shelf.</div>`;
    if (open) {
      const r = L.stocktakeReport(S, open.id, t), qq = stk.q.toLowerCase(), here = r.rows.filter(x => (!stk.loc || x.location.trim() === stk.loc) && (!stk.todo || x.counted === null) && (!qq || x.name.toLowerCase().includes(qq))), groups = {};
      here.sort((a, b) => a.name.localeCompare(b.name)).forEach(x => { const l = x.location.trim(); (groups[l] = groups[l] || []).push(x); });
      const row = x => { const it = item(x.id), c = (open.counts || {})[x.id] || {}, cd = x.counted !== null, bad = cd && (x.missing || x.extra || x.outButHere.length);
        const st = !cd ? '' : bad ? `<span class="tag red">${[x.missing ? x.missing + ' missing' : '', x.extra ? x.extra + ' extra' : '', x.outButHere.length ? x.outButHere.map(n => '#' + n).join(', ') + ' marked as out' : ''].filter(Boolean).join(' · ')}</span>` : '<span class="tag grn">✔ all here</span>';
        const ctl = it.tracked ? `<div class="chips">${Array.from({ length: it.total }, (_, i) => i + 1).map(n => { const on = (c.units || []).includes(n), h2 = L.unitInfo(S, it, n).held, tag = String(((it.units || {})[n] || {}).reg || ''); return `<button class="sm ${on ? 'pri' : ''}" aria-pressed="${on}" data-act="stkunit" data-id="${it.id}" data-n="${n}" data-on="${on ? 1 : ''}" ${h2 ? `title="Out with ${esc(h2.borrower)}"` : ''}>${on ? '✔ ' : ''}#${n}${tag ? ' ' + esc(tag) : ''}${h2 ? ' (out)' : ''}</button>`; }).join('')}<button class="sm" data-act="stknone" data-id="${it.id}">None here</button></div>`
          : `<div class="row"><input type="number" min="0" data-stkqty="${it.id}" value="${cd ? c.qty : ''}" placeholder="?" aria-label="How many ${esc(it.name)}" style="width:80px"><button class="sm" data-act="stkall" data-id="${it.id}" data-q="${x.expected}">✔ All ${x.expected}</button></div>`;
        return `<div class="card" style="padding:.5rem .7rem;margin:.3rem 0"><div class="row"><div class="sp"><b>${esc(x.name)}</b> ${st}<div class="small muted">${x.expected} should be here${x.out ? ` · ${x.out} out` : ''}${cd && c.by ? ` · counted by ${esc(c.by)}` : ''}${x.misplaced.length ? ` · found in ${esc([...new Set(x.misplaced.map(m => m.loc))].join(', '))}` : ''}</div></div>${it.tracked ? '' : ctl}</div>${it.tracked ? ctl : ''}</div>`; };
      h += `<div class="card"><div class="row"><div class="sp"><b>Counting now</b> <span class="small muted">${stkDates(open)}</span>${open.note ? `<div class="small">${esc(open.note)}</div>` : ''}</div>${adm(open)}</div>${over(open)}
        <div class="bar" style="margin:.6rem 0 .2rem"><i class="b-in" style="width:${r.rows.length ? r.counted / r.rows.length * 100 : 0}%"></i></div><div class="row"><span class="sp small">${r.counted} of ${r.rows.length} counted${r.problems.length ? ` · <b>${r.problems.length} to look at</b>` : ''}</span>${isAdmin() ? `<button data-act="stkfinish" data-id="${open.id}" ${r.counted ? '' : 'disabled'}>Finish…</button>` : ''}</div></div>
        <div class="row" style="margin:.6rem 0">${canScan() ? '<button class="pri" data-act="scan" data-m="count">📷 Scan</button>' : ''}<select id="stkloc" aria-label="Location" style="width:auto;max-width:12rem"><option value="">All locations</option>${locations().map(l => `<option ${stk.loc === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><input id="stkq" type="search" class="sp" placeholder="Find an item…" value="${esc(stk.q)}"><label style="display:flex;gap:.3rem;align-items:center;margin:0;color:inherit;white-space:nowrap"><input type="checkbox" id="stktodo" ${stk.todo ? 'checked' : ''}> Not counted yet</label></div>
        ${Object.keys(groups).sort((a, b) => !a - !b || a.localeCompare(b)).map(l => `<h3>${l ? '📍 ' + esc(l) : 'No location'}</h3>${groups[l].map(row).join('')}`).join('') || '<div class="card muted">Nothing to show.</div>'}`;
    }
    if (plan.length) h += `<h3>Planned</h3>${plan.map(k => `<div class="card"><div class="row"><div class="sp"><b>📋 ${stkDates(k)}</b>${k.note ? `<div class="small">${esc(k.note)}</div>` : ''}<div class="small muted">No new bookings then. Counting opens on ${fd(k.start)}.</div></div>${adm(k)}</div>${over(k)}</div>`).join('')}`;
    if (done.length) h += `<h3>Finished</h3>${done.map(k => `<details class="card"><summary><b>${new Date(k.done + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</b> · ${k.summary.counted} of ${k.summary.items} counted · ${k.summary.lines.length ? k.summary.lines.length + ' different' : 'all correct'}</summary>${summaryTable(k.summary)}${k.summary.left.length ? `<p class="small muted">Not counted: ${esc(k.summary.left.join(', '))}</p>` : ''}<div class="row"><button class="sm" data-act="stkcsv" data-id="${k.id}">⬇ Download CSV</button></div></details>`).join('')}`;
    return h;
  }
  function stkForm(id) {
    const k = id && (S.stocktakes || []).find(x => x.id === id), t = todayStr();
    dialog(`<h2>${k ? 'Change the stocktake' : 'Plan a stocktake'}</h2><p class="small muted" style="margin-top:0">Nobody can make a new booking that overlaps these dates. Bookings already made stay as they are.</p><form>
      <div class="two"><div><label>From</label><input type="date" name="start" min="${k && k.start < t ? k.start : t}" value="${k ? k.start : ''}" required></div><div><label>To</label><input type="date" name="end" value="${k ? k.end : ''}"></div></div>
      <label>Note (optional)</label><input name="note" maxlength="200" value="${esc(k ? k.note : '')}" placeholder="e.g. Meet at the shed at 10"><div id="stk-over" class="small" style="margin-top:.5rem"></div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async d => { const r = await call('saveStocktake', { id, start: d.start, end: d.end || d.start, note: d.note }); if (r.ok) toast('Stocktake planned – those dates are blocked'); return r; });
    const f = $('#dlg form'), upd = () => { const a = f.start.value, b = f.end.value || a, xs = a && b >= a ? L.stocktakeOverlaps(S, { start: a, end: b }) : []; $('#stk-over').innerHTML = !a ? '' : xs.length ? `⚠ ${xs.length} booking${xs.length === 1 ? ' is' : 's are'} already made over those dates (${esc([...new Set(xs.map(x => x.borrower))].join(', '))}). Pick another date, or ask them to move.` : '<span class="tag grn">✔ Nothing is booked then</span>'; };
    f.addEventListener('input', upd); upd();
  }
  function stkFinish(id) {
    const r = L.stocktakeReport(S, id, todayStr()), can1 = x => item(x.id).tracked ? x.missing && x.missing === x.missingUnits.length : (x.missing || x.extra) && x.counted + x.out >= 1;
    dialog(`<h2>Finish the stocktake</h2>${r.left.length ? `<div class="alert warn"><div class="sp"><div class="t">${r.left.length} item${r.left.length === 1 ? ' hasn\'t' : 's haven\'t'} been counted</div><div class="d">${esc(r.left.slice(0, 12).map(x => x.name).join(', '))}${r.left.length > 12 ? '…' : ''}. They won't be changed.</div></div></div>` : ''}<form>
      ${r.problems.length ? `<p class="small muted">Tick what Hitch should correct. Loose gear gets the number you counted; numbered gear that wasn't found goes out of service as missing. Leave it unticked if you still expect to find it.</p>` : '<p>✅ Everything counted was where it should be.</p>'}
      <div style="max-height:45vh;overflow:auto">${r.problems.map(x => { const it = item(x.id), note = [x.missing ? `${x.missing} missing${x.missingUnits.length ? ` (${x.missing < x.missingUnits.length ? 'from ' : ''}${x.missingUnits.map(n => '#' + n).join(', ')})` : ''}` : '', x.extra ? `${x.extra} more than expected` : '', x.outButHere.length ? `${x.outButHere.map(n => '#' + n).join(', ')} here but marked as out – return ${x.outButHere.length === 1 ? 'it' : 'them'} from Bookings` : '', x.misplaced.length ? 'found in ' + [...new Set(x.misplaced.map(m => m.loc))].join(', ') : ''].filter(Boolean).join(' · ');
        return `<label class="card" style="display:flex;gap:.6rem;align-items:center;color:inherit;margin:.3rem 0">${can1(x) ? `<input type="checkbox" name="f_${x.id}">` : ''}<span class="sp"><b>${esc(x.name)}</b><span class="small muted" style="display:block">${esc(note)}</span>${can1(x) ? `<span class="small" style="display:block">→ ${it.tracked ? 'mark as missing' : `change quantity from ${it.total} to ${x.counted + x.out}`}</span>` : ''}</span></label>`; }).join('')}</div>
      <div class="small muted" style="margin-top:.5rem">Finishing opens those dates for booking again.</div><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Keep counting</button><button class="pri">Finish</button></div></form>`,
      async d => { if (stkQueue.length) return { ok: false, error: 'Some counts are still being saved. Try again in a moment.' }; const res = await call('finishStocktake', id, Object.keys(d).filter(k => k.startsWith('f_')).map(k => k.slice(2))); if (res.ok) toast('Stocktake finished'); return res; });
  }
  function openFromHash() {
    const a = /^#a=([A-Za-z0-9._-]{1,40})$/.exec(location.hash);
    if (a && me && S) { history.replaceState(null, '', location.pathname + location.search); const f = findTag(a[1]); if (f.length) unitDialog(f[0][0].id, f[0][1]); else toast('No item has the asset ID ' + a[1] + '.'); return; }
    const m = /^#(u|i)=([A-Za-z0-9]+)(?:\.(\d+))?$/.exec(location.hash); if (!m || !me || !S) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (m[1] === 'u') unitDialog(m[2], m[3]); else if (item(m[2])) itemDetail(m[2]); else toast('That item no longer exists.');
  }
  window.addEventListener('hashchange', openFromHash);
  // A barcode scanner types the asset ID and presses Enter: open that item straight away
  document.addEventListener('keydown', e => { if (e.key !== 'Enter' || !e.target || e.target.id !== 'q' || !S) return; const f = findTag(e.target.value); if (f.length === 1) { e.preventDefault(); q = ''; unitDialog(f[0][0].id, f[0][1]); } });
  // how it came back lately, for items with return states
  // what state the units sitting in store are in (from pickups, returns and counts)
  function levelsLine(i) {
    if (!hasStates(i)) return '';
    const lv = L.levelsInStore(S, i, todayStr()), ready = L.readyOf(i), differ = i.returnStates.length !== ready.length;
    const parts = i.returnStates.filter(nm => lv.counts[nm]).map(nm => `<span class="tag ${ready.includes(nm) ? 'grn' : 'amb'}" title="${ready.includes(nm) ? 'ready to go out' : 'needs action first'}">${lv.counts[nm]} ${esc(nm)}${ready.includes(nm) ? '' : ' ⚠'}</span>`);
    if (lv.unrecorded) parts.push(`<span class="tag">${lv.unrecorded} not recorded</span>`);
    if (!parts.length) return '';
    return `<div class="small" style="margin:.35rem 0">In store: ${parts.join(' ')}${differ && lv.needAction ? ` <span class="muted">· ${lv.ready} ready, ${lv.needAction} need action</span>` : ''}</div>`;
  }
  // refilled / serviced: move units that are in store to another state without checking anything out
  function moveForm(id) {
    const i = item(id), lv = L.levelsInStore(S, i, todayStr()), ready = L.readyOf(i);
    const from = [...i.returnStates.filter(nm => lv.counts[nm]).map(nm => [nm, `${nm} (${lv.counts[nm]})`]), ...(lv.unrecorded ? [['', `not recorded (${lv.unrecorded})`]] : [])];
    if (!from.length) return toast('Nothing recorded in store to move.');
    const first = from.find(f => f[0] && !ready.includes(f[0])) || from[0];
    dialog(`<h2>Change state – ${esc(i.name)}</h2><p class="small muted" style="margin-top:0">For units sitting in store, e.g. empties that have been refilled. Nothing is checked out.</p><form>
      <div class="two"><div><label>From</label><select name="from">${from.map(([v, n]) => `<option value="${esc(v)}" ${v === first[0] ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div><label>To</label><select name="to">${i.returnStates.map(nm => `<option ${nm === ready[0] ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select></div></div>
      <label>How many</label><input type="number" name="qty" min="1" value="${first[0] ? lv.counts[first[0]] : lv.unrecorded}" style="max-width:120px">
      <label>Note (optional)</label><input name="note" placeholder="e.g. refilled at the gas shop">
      <div class="err"></div><div class="row" style="margin-top:.6rem"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Move</button></div></form>`,
      async d => { const r = await call('moveState', id, d.from, d.to, d.qty, d.note); if (r.ok) { toast('Moved'); setTimeout(() => itemDetail(id), 0); } return r; });
  }
  function levelsForm(id) {
    const i = item(id), lv = L.levelsInStore(S, i, todayStr());
    dialog(`<h2>Count ${esc(i.name)} in store</h2><p class="small muted" style="margin-top:0">How many of the ${lv.inStore} in store are in each state? Leave the rest at 0 and they show as "not recorded".</p><form>
      <div class="row">${i.returnStates.map((nm, k) => `<label style="margin:0;color:inherit"><span style="display:block">${esc(nm)}</span><input type="number" name="lv${k}" min="0" max="${lv.inStore}" value="${lv.counts[nm] || 0}" style="width:72px"></label>`).join('')}</div>
      <div class="err"></div><div class="row" style="margin-top:.6rem"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save count</button></div></form>`,
      async d => { const r = await call('setLevels', id, readStates(i, d, 'lv')); if (r.ok) { toast('Counted'); setTimeout(() => itemDetail(id), 0); } return r; });
  }
  function returnsBlock(i) {
    if (!(i.returnStates || []).length) return '';
    const rows = []; S.bookings.filter(b => b.itemId === i.id).forEach(b => (b.stateLog || []).forEach(l => rows.push({ d: l.date, who: b.borrower, st: l.states })));
    rows.sort((a, b) => b.d.localeCompare(a.d));
    return `<h3>How it came back <span class="small muted">(${i.returnStates.map(esc).join(' / ')})</span></h3>` + (rows.length ? `<div class="small">${rows.slice(0, 8).map(r => `<div><span class="muted">${fd(r.d)}</span> ${esc(r.who)}: ${Object.entries(r.st).map(([k, v]) => `${v} ${esc(k)}`).join(', ')}</div>`).join('')}</div>` : '<p class="muted small">No returns recorded yet.</p>');
  }
  function maintBlock(i) {
    const t = todayStr();
    return `<h3>Maintenance</h3>${(i.issues || []).filter(x => !x.resolved).map(x => `<div class="alert warn"><div class="sp"><div class="t">${x.unit ? esc(L.unitName(i, x.unit)) : x.qty + '×'} needs repair ${x.functional ? '<span class="tag amb">functional</span>' : '<span class="tag red">non-functional</span>'}</div><div class="d">${esc(x.note)} · ${fd(x.date)}${x.by ? ' · returned by ' + esc(x.by) : ''}</div>${photoBox({ itemId: i.id, issueId: x.id }, 'item', 'the problem')}</div>${canMaint() ? `<button class="sm" data-act="togfn" data-item="${i.id}" data-id="${x.id}">${x.functional ? 'Mark non-functional' : 'Mark functional'}</button><button class="sm pri" data-act="resolve" data-item="${i.id}" data-id="${x.id}">Fixed</button>` : ''}</div>`).join('')}
      ${(i.tasks || []).map(k => { const due = L.taskDue(k), od = due < t; return `<div class="card row"><div class="sp">🔧 ${esc(k.name)} <span class="small muted">every ${k.everyDays} days</span><div class="small ${od ? '' : 'muted'}">${od ? '<span class="tag red">overdue</span> ' : ''}due ${fd(due)} · last done ${k.lastDone ? fd(k.lastDone) : 'never'}</div></div>${canMaint() ? `<button class="sm pri" data-act="taskdone" data-item="${i.id}" data-id="${k.id}">Done</button><button class="sm dng" data-act="taskdel" data-item="${i.id}" data-id="${k.id}">✕</button>` : ''}</div>`; }).join('')}
      <div class="row">${canMaint() ? `<button class="sm" data-act="addtask" data-id="${i.id}">+ Regular maintenance task</button>` : ''}<button class="sm" data-act="issue" data-id="${i.id}">+ Report a problem</button></div>
      ${repairsBlock(i)}${(i.history || []).some(h => !h.issueId) ? `<h3>Maintenance history</h3><div class="small">${i.history.filter(h => !h.issueId).slice(0, 8).map(h => `<div><span class="muted">${fd(h.date)}</span> ${esc(h.text)}</div>`).join('')}</div>` : ''}`;
  }

  /* maintenance */
  function maint() {
    const t = todayStr(), ms = L.maintenanceList(S.items, t, 14);
    const need = ms.filter(m => m.state !== 'ok'), sched = ms.filter(m => m.kind === 'task');
    return `<div class="row"><h2 class="sp">Maintenance</h2><button class="pri" data-act="addtask">+ Regular task</button></div>
    <h3>Needs attention (${need.length})</h3>
    ${need.map(m => m.kind === 'issue'
      ? `<div class="alert warn"><div class="sp"><div class="t">${m.issue.unit ? esc(L.unitName(m.item, m.issue.unit)) : m.issue.qty + '× ' + esc(m.item.name)} – repair ${m.issue.functional ? '<span class="tag amb">functional</span>' : '<span class="tag red">non-functional</span>'}</div><div class="d">${esc(m.issue.note) || 'No details'} · reported ${fd(m.issue.date)}${m.issue.by ? ' · returned by ' + esc(m.issue.by) : ''}</div>${photoBox({ itemId: m.item.id, issueId: m.issue.id }, '', 'the problem')}</div><button class="sm" data-act="togfn" data-item="${m.item.id}" data-id="${m.issue.id}">${m.issue.functional ? 'Mark non-functional' : 'Mark functional'}</button><button class="sm pri" data-act="resolve" data-item="${m.item.id}" data-id="${m.issue.id}">Mark fixed</button></div>`
      : `<div class="alert ${m.state === 'overdue' ? 'danger' : 'info'}"><div class="sp"><div class="t">${esc(m.item.name)}: ${esc(m.task.name)}</div><div class="d">${m.state === 'overdue' ? 'Overdue – was due' : 'Due'} ${fd(m.due)} (every ${m.task.everyDays} days)</div></div><button class="sm pri" data-act="taskdone" data-item="${m.item.id}" data-id="${m.task.id}">Done</button></div>`).join('') || '<div class="card">✅ Nothing needs maintenance.</div>'}
    <h3>All regular maintenance</h3>
    ${sched.length ? `<table><tr><th>Item</th><th>Task</th><th>Every</th><th>Last done</th><th>Next due</th></tr>${sched.map(m => `<tr><td>${esc(m.item.name)}</td><td>${esc(m.task.name)}</td><td>${m.task.everyDays}d</td><td>${m.task.lastDone ? fd(m.task.lastDone) : '–'}</td><td>${fd(m.due)} ${m.state === 'overdue' ? '<span class="tag red">overdue</span>' : m.state === 'due' ? '<span class="tag amb">soon</span>' : ''}</td></tr>`).join('')}</table>` : '<p class="muted">None set up. Examples: "Check pegs & guylines" every 90 days, "Test stove & hoses" every 180 days, "Check first aid kit expiry" every 30 days.</p>'}`;
  }
  function taskForm(itemId) {
    dialog(`<h2>Regular maintenance task</h2><form>
      <label>Item</label><select name="itemId">${S.items.map(i => `<option value="${i.id}" ${i.id === itemId ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>
      <label>Task</label><input name="name" placeholder="e.g. Check pegs & guylines" required>
      <label>Repeat every (days)</label><input type="number" name="every" min="1" value="90">
      <div class="small muted">Common: 7 weekly · 30 monthly · 90 quarterly · 365 yearly</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Add</button></div></form>`,
      d => call('addTask', d.itemId, d.name, d.every));
  }
  function fixForm(itemId, id) {
    const it = item(itemId), is = it && it.issues.find(x => x.id === id); if (!is) return;
    dialog(`<h2>Mark as fixed</h2><p class="muted" style="margin-top:0">${esc(is.unit ? L.unitName(it, is.unit) : it.name)}: ${esc(is.note || 'problem')}</p><form><label>What was done? (optional)</label><input name="n">
      <label>What did it cost? (optional)</label><input name="cost" inputmode="decimal" placeholder="e.g. 45.50" style="max-width:160px"><div class="small muted">Parts and labour in dollars. You can add or change it later under Repairs on the item.</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Fixed</button></div></form>`,
      async d => { const r = await call('resolveIssue', itemId, id, d.n, d.cost); if (r.ok) toast(is.functional ? 'Marked as fixed' : 'Back in service'); return r; });
  }
  function costForm(itemId, id) {
    const it = item(itemId), is = it && it.issues.find(x => x.id === id); if (!is) return;
    dialog(`<h2>Repair cost</h2><p class="muted" style="margin-top:0">${esc(is.unit ? L.unitName(it, is.unit) : it.name)}: ${esc(is.fix || is.note || 'repair')}</p><form><label>Cost</label><input name="cost" inputmode="decimal" value="${typeof is.cost === 'number' ? is.cost.toFixed(2) : ''}" placeholder="e.g. 45.50" style="max-width:160px"><div class="small muted">Leave it blank to remove the cost.</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async d => { const r = await call('setRepairCost', itemId, id, d.cost); if (r.ok) toast('Saved'); return r; });
  }
  // One line per repair, with its cost
  const repairLine = (itemId, id, label, date, text, cost) => `<div class="row" style="padding:.25rem 0;border-top:1px solid var(--bd)"><span class="sp"><span class="muted">${fd(date)}</span> ${esc(label)}${text ? ' – ' + esc(text) : ''}</span><b>${cost === null ? '' : money(cost)}</b>${canMaint() ? `<button class="sm" data-act="repcost" data-item="${itemId}" data-id="${id}">${cost === null ? '+ Cost' : '✎'}</button>` : ''}</div>`;
  function repairsBlock(i) {
    const xs = (i.issues || []).filter(x => x.resolved).sort((a, b) => (b.resolvedOn || '').localeCompare(a.resolvedOn || '')); if (!xs.length) return '';
    const all = L.repairCost(i), worth = L.itemWorth(i);
    return `<h3>Repairs${all ? ` <span class="small muted">${money(all)} spent so far${worth ? `, ${i.total > 1 ? 'all ' + i.total + ' are' : 'it is'} worth ${money(worth)}` : ''}</span>` : ''}</h3><div class="small">${xs.slice(0, 8).map(x => repairLine(i.id, x.id, x.unit ? '#' + x.unit : x.qty + '×', x.resolvedOn || x.date, [x.note, x.fix].filter(Boolean).join(' → '), typeof x.cost === 'number' ? x.cost : null)).join('')}</div>`;
  }
  function textPrompt(title, label, cb) {
    dialog(`<h2>${title}</h2><form><label>${label}</label><input name="n"><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">OK</button></div></form>`, d => cb(d.n));
  }
  function unitIssueForm(id, n) {
    const it = item(id);
    dialog(`<h2>Report a problem – ${esc(L.unitName(it, n))}</h2><form><label>What's wrong?</label><input name="note" required><label>Can it still be used?</label><select name="fn"><option value="">Non-functional – out of service until fixed</option><option value="functional">Functional – needs maintenance but still usable</option></select>${pickRow}<div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Report</button></div></form>`,
      async d => { const r = await call('reportUnitIssue', id, n, d.note, d.fn === 'functional'); if (r.ok) { toast((await send({ itemId: id, issueId: r.issueId })) || 'Reported – it is now on the maintenance list'); setTimeout(() => unitDialog(id, n), 0); } return r; });
    const send = wirePick();
  }
  function issueForm(id) {
    dialog(`<h2>Report a problem</h2><form><div class="two"><div><label>How many affected</label><input type="number" name="qty" min="1" value="1"></div><div><label>What's wrong?</label><input name="note" required></div></div>
      <label>Can it still be used?</label><select name="fn"><option value="">Non-functional – out of service until fixed</option><option value="functional">Functional – needs maintenance but still usable</option></select><div class="small muted">Non-functional units are taken out of service until marked fixed. Functional ones stay bookable but remain on the maintenance list.</div>${pickRow}<div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Report</button></div></form>`,
      async d => { const r = await call('reportIssue', id, d.qty, d.note, d.fn === 'functional'); if (r.ok) toast((await send({ itemId: id, issueId: r.issueId })) || 'Reported'); return r; });
    const send = wirePick();
  }

  /* settings */
  /* reports (admin) */
  function reports() {
    const r = L.usageReport(S, todayStr(), repDays), pct = n => `<div class="bar" style="width:90px;display:inline-block;vertical-align:middle"><i class="b-out" style="width:${n}%"></i></div> ${n}%`;
    const top = r.rows.filter(x => x.bookings).slice(0, 5), used = r.rows.filter(x => x.bookings).length;
    return `<div class="row"><h2 class="sp">Reports</h2><select id="repdays" style="width:auto">${[[30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 6 months'], [365, 'Last 12 months']].map(([v, n]) => `<option value="${v}" ${repDays === v ? 'selected' : ''}>${n}</option>`).join('')}</select><button data-act="repcsv">⬇ Download CSV</button></div>
    <div class="grid"><div class="stat"><b>${r.bookings}</b><span>bookings</span></div><div class="stat"><b>${used}/${r.rows.length}</b><span>items used</span></div><div class="stat"><b>${r.bookings ? Math.round(r.late / r.bookings * 100) : 0}%</b><span>came back late</span></div><div class="stat"><b>${r.idle.length}</b><span>never booked</span></div></div>
    ${top.length ? `<h3>Most used</h3><div class="card small">${top.map(x => `<div class="row"><span class="sp">${esc(x.name)}</span><span class="muted">${x.bookings} booking${x.bookings === 1 ? '' : 's'}</span></div>`).join('')}</div>` : ''}
    ${r.idle.length ? `<h3>Not used in this period <span class="muted small">(${r.idle.length})</span></h3><div class="card small">${r.idle.map(esc).join(', ')}<div class="muted" style="margin-top:.3rem">Worth checking whether you still need these.</div></div>` : ''}
    ${(() => { const c = L.repairReport(S, todayStr(), repDays); if (!c.items.length && !c.repairs.length) return '';
      return `<h3>Repairs <span class="muted small">${money(c.spent)} in this period</span></h3>${c.items.length ? `<div style="overflow-x:auto"><table style="width:100%"><tr class="small muted"><th align="left">Item</th><th align="right">This period</th><th align="right">Ever</th><th align="right">Worth</th></tr>${c.items.map(x => `<tr><td><a href="#" data-act="item" data-id="${x.id}">${esc(x.name)}</a>${x.over ? ' <span class="tag red">cost more than it\'s worth</span>' : x.overUnits.length ? ` <span class="tag red">${x.overUnits.map(n => '#' + n).join(', ')} cost more than ${x.overUnits.length === 1 ? "it's" : "they're"} worth</span>` : ''}</td><td align="right">${money(x.spent)}</td><td align="right">${money(x.all)}</td><td align="right">${x.worth ? money(x.worth) : '–'}</td></tr>`).join('')}</table></div>` : ''}
      ${c.repairs.length ? `<details class="card small"><summary>${c.repairs.length} repair${c.repairs.length === 1 ? '' : 's'}${c.repairs.some(x => x.cost === null) ? ` (${c.repairs.filter(x => x.cost === null).length} with no cost entered)` : ''}</summary>${c.repairs.slice(0, 100).map(x => repairLine(x.itemId, x.id, x.label, x.date, [x.note, x.fix].filter(Boolean).join(' → '), x.cost)).join('')}</details>` : ''}`; })()}
    <h3>All items</h3><div style="overflow-x:auto"><table style="width:100%"><tr class="small muted"><th align="left">Item</th><th align="right">Bookings</th><th align="left">Use of the stock</th><th align="right">Late</th><th align="right">Problems</th><th align="left">Last used</th></tr>
    ${r.rows.map(x => `<tr><td>${esc(x.name)}${x.category ? ` <span class="muted small">${esc(x.category)}</span>` : ''}</td><td align="right">${x.bookings}</td><td>${pct(x.util)}</td><td align="right">${x.late || '–'}</td><td align="right">${x.issues || '–'}</td><td class="small">${x.lastUsed ? fd(x.lastUsed) : '–'}</td></tr>`).join('')}</table></div>
    <div class="small muted" style="margin-top:.5rem">“Use of the stock” is the share of all the days in this period that an item's units were out or booked. Only collected (out or returned) bookings count.</div>`;
  }
  /* calendar (iCal) feeds */
  async function loadFeeds() { feedData = { loading: true, feeds: [] }; const r = await api('/api/feeds', { action: 'list' }); feedData = r.ok ? r : { feeds: [], error: r.error }; if ($('#feedwrap') && $('#dlg').open) drawFeedDialog(); else if (view === 'settings') render(); }
  let feedPref = '';
  function feedDialog() {
    feedPref = cal.cat && cal.cat !== '__none__' ? cal.cat : '';
    if (!feedData) loadFeeds(); drawFeedDialog();
  }
  function drawFeedDialog() { dialog(`<h2>📅 Calendar feed</h2><div id="feedwrap" style="max-height:75vh;overflow:auto">${feedsCard(feedPref, true)}</div><div class="row" style="margin-top:.6rem"><span class="sp"></span><button data-close>Close</button></div>`); }
  const feedUrl = t => location.origin + '/cal/' + t + '.ics';
  function feedsCard(pref, bare) {
    const h3 = bare ? '' : '<h3>Calendar feed (iCal)</h3>';
    if (!feedData || feedData.loading) return h3 + '<div class="card muted small">Loading…</div>';
    const cats = categories(), hasNone = S.items.some(i => !L.catsOf(i).length);
    return `${h3}<div class="card" id="feedbox"><p class="small muted" style="margin-top:0">Show the group's bookings in Google Calendar, Apple Calendar or Outlook. Each booking becomes one event named like <b>Scout hike - Checked out</b>, with the items listed in the description. The link is private: anyone who has it can see the bookings, so don't share it.</p>
      ${(feedData.feeds || []).map(f => `<div class="card" style="margin:.4rem 0"><div class="row"><b class="sp">${esc(f.label || (f.cats.length ? 'Some categories' : 'Everything'))}</b><button class="sm" data-act="feedcopy" data-t="${f.token}">Copy link</button><button class="sm dng" data-act="feeddel" data-t="${f.token}">Delete</button></div>
        <div class="small muted">${f.cats.length ? esc(f.cats.map(c => c === '__none__' ? 'No category' : c).join(', ')) : 'All categories'}</div><input readonly value="${esc(feedUrl(f.token))}" data-sel style="margin-top:.3rem;font-size:.8rem"></div>`).join('') || '<div class="small muted">No links yet.</div>'}
      <div class="card" style="margin:.6rem 0 0;background:#f7faf8"><b>New link</b>
        <label>Name (optional)</label><input id="fd-label" maxlength="40" placeholder="e.g. Camping gear, Boats">
        <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="radio" name="fd-all" value="all" ${pref ? '' : 'checked'}> All categories</label>
        <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="radio" name="fd-all" value="some" ${pref ? 'checked' : ''}> Only these:</label>
        <div id="fd-cats" style="margin-left:1.5rem">${cats.map(c => `<label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:.1rem 0"><input type="checkbox" class="fdc" value="${esc(c)}" ${pref === c ? 'checked' : ''}> ${esc(c)}</label>`).join('')}${hasNone ? '<label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:.1rem 0"><input type="checkbox" class="fdc" value="__none__"> No category</label>' : ''}${cats.length || hasNone ? '' : '<span class="small muted">No categories yet.</span>'}</div>
        <div class="err" id="fd-err"></div><button class="pri" data-act="feednew" style="margin-top:.4rem">Create link</button></div>
      <details style="margin-top:.6rem"><summary class="small">How to add it to your calendar</summary><div class="small muted" style="margin-top:.3rem"><b>Google Calendar:</b> Other calendars (+) → From URL → paste the link. Google can take several hours to refresh.<br><b>Apple Calendar:</b> File → New Calendar Subscription.<br><b>Outlook:</b> Add calendar → Subscribe from web.<br>Use "Copy link", not a download, so it keeps updating.</div></details></div>`;
  }
  /* categories (admins): merge or rename */
  const catCount = c => S.items.filter(i => L.catsOf(i).includes(c)).length, nItems = n => `${n} item${n === 1 ? '' : 's'}`;
  function catsCard() {
    const cs = categories(), low = cs.map(c => c.toLowerCase()), twin = c => low.filter(x => x === c.toLowerCase()).length > 1;
    return `<h3>Categories</h3><div class="card"><p class="small muted" style="margin-top:0">Tidy up by merging categories into one, or renaming one. Every item using them is updated.</p>
      ${cs.length ? `<div class="row" style="gap:.35rem">${cs.map(c => `<span class="tag ${twin(c) ? 'amb' : ''}">${esc(c)} · ${catCount(c)}</span>`).join('')}</div>${cs.some(twin) ? '<div class="small muted" style="margin-top:.4rem">The highlighted ones are the same word with different capitals.</div>' : ''}<div class="row" style="margin-top:.6rem"><button class="sm pri" data-act="catmerge">Merge or rename</button></div>` : '<div class="small muted">No items have a category yet.</div>'}</div>`;
  }
  function catForm() {
    let typed = false;
    dialog(`<h2>Merge or rename categories</h2><form><label style="margin-top:0">Tick the ones to merge, or just one to rename it</label>
      <div id="mcs" style="max-height:38vh;overflow:auto">${categories().map(c => `<label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin:.3rem 0"><input type="checkbox" class="mc" value="${esc(c)}"> ${esc(c)} <span class="muted small">(${nItems(catCount(c))})</span></label>`).join('')}</div>
      <label>New name</label><input name="to" maxlength="40" required autocomplete="off"><div class="small muted" id="mcsay">Nothing ticked yet.</div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Merge</button></div></form>`,
      async d => {
        const from = ticked(), r = await call('mergeCategories', from, d.to); if (!r.ok) return r;
        if (r.gone.includes(catf)) catf = r.to; if (r.gone.includes(cal.cat)) cal.cat = r.to; feedData = null; // filters in use follow the new name
        toast(`${nItems(r.changed)} moved to ${r.to}`); return r;
      });
    const ticked = () => [...document.querySelectorAll('#mcs .mc:checked')].map(x => x.value), box = $('#dlg [name=to]');
    const say = () => {
      const t = ticked(); if (!typed) box.value = t.slice().sort((x, y) => catCount(y) - catCount(x))[0] || ''; // suggests the one used most
      const to = box.value.trim(), n = S.items.filter(i => L.catsOf(i).some(c => t.includes(c) && c !== to)).length, out = t.filter(c => c !== to);
      $('#mcsay').textContent = !t.length ? 'Nothing ticked yet.' : !to ? 'Type the name to use.' : !out.length ? (t.length === 1 ? 'Tick another to merge, or type a new name to rename it.' : '') : `${out.join(', ')} → ${to}. ${nItems(n)} will change. This can't be undone with one click.`;
      $('#dlg button.pri').textContent = t.length === 1 && !categories().some(c => c !== t[0] && c === to) ? 'Rename' : 'Merge';
    };
    $('#mcs').addEventListener('change', say); box.addEventListener('input', () => { typed = !!box.value.trim(); say(); });
  }
  /* other calendars shown in Hitch's (admins) */
  const COLORS = ['Purple', 'Orange', 'Teal', 'Pink', 'Brown', 'Grey'];
  function calsCard() {
    const h3 = '<h3>Other calendars</h3>'; if (demoMode) return h3 + '<div class="card small muted">Admins can show other calendars here, like the hall bookings on the demo\'s Calendar page. Adding your own is switched off in the demo.</div>';
    if (!admData) return h3 + '<div class="card muted small">Loading…</div>';
    const cs = admData.calendars || [];
    return `${h3}<div class="card"><p class="small muted" style="margin-top:0">Show calendars you keep somewhere else, such as hall bookings, on Hitch's Calendar page. Hitch only reads them, and they don't affect gear bookings.</p>
      ${cs.map(c => `<div class="row" style="padding:.3rem 0;border-top:1px solid var(--bd)"><i class="dot x${c.color}"></i><div class="sp"><b>${esc(c.name)}</b><div class="small muted">${c.count}${c.more ? '+' : ''} event${c.count === 1 ? '' : 's'} · from ${esc(c.site)} · ${c.vis === 'all' ? 'everyone can see it' : 'leaders and admins only'}</div>${c.error ? `<div class="small" style="color:#b3261e">⚠ ${esc(c.error)}</div>` : ''}</div><button class="sm" data-act="calform" data-id="${esc(c.id)}">Edit</button></div>`).join('') || '<div class="small muted">None added yet.</div>'}
      <div class="row" style="margin-top:.5rem"><button class="sm pri" data-act="calform">+ Add a calendar</button></div></div>`;
  }
  function calForm(id) {
    const cs = admData.calendars || [], c = cs.find(x => x.id === id) || { name: '', color: cs.length % COLORS.length, vis: 'leaders' };
    const done = async r => { if (r.ok) { ext = null; await loadAdmin(); } return r; };
    dialog(`<h2>${id ? 'Edit calendar' : 'Add a calendar'}</h2><form><label>Name</label><input name="name" value="${esc(c.name)}" maxlength="40" placeholder="e.g. Hall bookings" required>
      <label>iCal link${id ? ' <span class="muted">(leave empty to keep the current one)</span>' : ''}</label><input name="url" type="text" inputmode="url" autocomplete="off" placeholder="https://…/basic.ics" ${id ? '' : 'required'}>
      <details style="margin-top:.4rem"><summary class="small">Where do I find the link?</summary><div class="small muted" style="margin-top:.3rem"><b>Google Calendar</b> (on a computer): the calendar's ⋮ → Settings and sharing → Integrate calendar → <b>Secret address in iCal format</b>.<br><b>Outlook:</b> Settings → Calendar → Shared calendars → Publish a calendar → copy the <b>ICS</b> link.<br><b>Apple:</b> share the calendar as a Public Calendar and copy its link.</div></details>
      <div class="two"><div><label>Colour</label><select name="color">${COLORS.map((n, i) => `<option value="${i}" ${i === c.color ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div><label>Who can see it</label><select name="vis"><option value="leaders">Leaders and admins</option><option value="all" ${c.vis === 'all' ? 'selected' : ''}>Everyone, viewers too</option></select></div></div>
      <p class="small muted">Event titles, times and places are shown, so check they don't name hirers you'd rather keep private. Descriptions and guests are never shown.</p>
      <div class="err"></div><div class="row">${id ? '<button type="button" class="dng" id="delcal">Remove</button>' : ''}<span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`,
      async d => { const r = await done(await api('/api/admin', { action: 'calSave', id, name: d.name, url: d.url, color: d.color, vis: d.vis })); if (r.ok) toast(r.count === undefined ? 'Saved' : `Saved – ${r.count} event${r.count === 1 ? '' : 's'} found`); return r; });
    const del = $('#delcal'); if (del) del.onclick = async () => { if (!await ask('Remove this calendar from Hitch? The original calendar isn\'t changed.', 'Remove')) return; const r = await done(await api('/api/admin', { action: 'calDelete', id })); if (r.ok) closeDlg(); else toast(r.error); };
  }
  // Settings is long, so every titled section folds away (remembers what you opened while you stay on the page)
  const openSec = new Set();
  function foldSections() {
    const root = $('#view'), kids = [...root.children];
    let cur = null;
    for (const el of kids) {
      if (el.tagName === 'H3') { const t = el.textContent.trim(); cur = document.createElement('details'); cur.className = 'sec'; cur.open = openSec.has(t);
        const sm = document.createElement('summary'); sm.textContent = t; cur.appendChild(sm); cur.addEventListener('toggle', e => { e.target.open ? openSec.add(t) : openSec.delete(t); }); root.replaceChild(cur, el); continue; }
      if (cur && el.tagName !== 'H2') cur.appendChild(el);
    }
  }
  /* ---------- import from a spreadsheet (Asset Tiger, Excel, CSV) ---------- */
  const IMP = window.ScoutImport;
  let imp = null;
  const impNew = () => ({ step: 1, fileName: '', sheets: [], sheetIdx: 0, headerRow: 0, preset: 'generic', map: {}, noteCols: [], opts: { group: false, units: false, fixCase: true, us: false, lineValue: false }, rows: [], catMap: {}, locMap: {}, busy: false, result: null, err: '' });
  const IMP_FIELDS = [['name', 'Item name *'], ['qty', 'Quantity'], ['category', 'Category'], ['location', 'Location'], ['code', 'Code / asset tag'], ['purchased', 'Purchase date'], ['value', 'Value (each)'], ['notes', 'Notes'], ['serial', 'Serial number (each one)'], ['status', 'Status / condition (each one)']];
  const impGrid = () => (imp.sheets[imp.sheetIdx] || { rows: [] }).rows;
  function impGuess() {
    const g = impGrid(); let h = g.findIndex((r, i) => i < 15 && r.filter(c => String(c).trim()).length >= 2); if (h < 0) h = 0; imp.headerRow = h;
    const heads = g[h] || []; imp.preset = IMP.detectPreset(heads); const m = IMP.guessMap(heads, imp.preset); imp.map = m.map; imp.noteCols = m.noteCols;
    imp.opts.group = imp.preset === 'assettiger'; imp.opts.units = imp.preset === 'assettiger' && imp.map.code >= 0; imp.opts.lineValue = imp.preset === 'scoutform';
  }
  function impRows() { imp.rows = IMP.buildRows(impGrid(), imp.headerRow, imp.map, imp.noteCols, imp.opts, S.items.map(i => i.name)); }
  const impCat = r => (r.category in imp.catMap ? imp.catMap[r.category] : r.category), impLoc = r => (r.location in imp.locMap ? imp.locMap[r.location] : r.location);
  function impPayload() {
    const out = [], seen = new Set();
    for (const r of imp.rows) {
      if (!r.include || (r.dup && r.action === 'skip')) continue;
      const k = r.name.trim().toLowerCase(); if (!k) return { error: 'An included row has no name.' };
      if (!r.dup) { if (seen.has(k)) return { error: `"${r.name}" appears twice. Rename one or untick it.` }; seen.add(k); }
      out.push({ name: r.name.trim(), total: r.units ? r.units.length : r.qty, units: r.units || undefined, category: impCat(r), location: impLoc(r), code: r.code, purchased: r.purchased, value: r.value, notes: r.notes, mode: r.dup ? 'merge' : 'new' });
    }
    return { rows: out };
  }
  function importView() {
    if (!imp) imp = impNew();
    const back = `<div class="row"><h2 class="sp">Import items</h2><button data-act="impexit">← Back to Settings</button></div>`;
    const steps = ['File', 'Columns', 'Clean up', 'Done'].map((n, i) => `<span class="${imp.step === i + 1 ? 'tag grn' : 'tag'}" style="margin-right:.3rem">${i + 1}. ${n}</span>`).join('');
    const err = imp.err ? `<div class="alert danger"><div class="sp"><div class="t">${esc(imp.err)}</div></div></div>` : '';
    if (imp.step === 1) return `${back}<div style="margin:.2rem 0 .7rem">${steps}</div>${err}
      <div class="card"><p style="margin-top:0">Bring your gear list in from another system. It works with an <b>Asset Tiger</b> export, an <b>Excel (.xlsx)</b> file or a <b>CSV</b> file. You'll match the columns, tidy the data, and check everything before anything is added.</p>
        <div class="row"><input type="file" id="impfile" accept=".csv,.txt,.xlsx,.xls"><button data-act="imptemplate" class="sm">⬇ Blank template (CSV)</button></div>
        <p class="small muted">Tip: in Asset Tiger use <b>Export → Excel / CSV</b>. It lists every asset on its own row; the next steps can combine them into items with a quantity. A backup is saved automatically just before importing, and nothing already in Hitch is changed unless you choose "Add to existing".</p>${imp.busy ? '<div class="muted">Reading the file…</div>' : ''}</div>`;
    if (imp.step === 2) {
      const g = impGrid(), heads = g[imp.headerRow] || [], opts = '<option value="-1">(none)</option>' + heads.map((h, i) => `<option value="${i}">${esc(String(h || 'Column ' + (i + 1)).slice(0, 40))}</option>`).join('');
      return `${back}<div style="margin:.2rem 0 .7rem">${steps}</div>${err}
      <div class="card"><div class="small muted" style="margin-top:0">File: <b>${esc(imp.fileName)}</b>${imp.preset === 'assettiger' ? ' · looks like an <b>Asset Tiger</b> export' : imp.preset === 'scoutform' ? ' · looks like the <b>Scouts Group Assets Checklist</b> form (section headings became categories)' : ''}</div>
        <div class="two">${imp.sheets.length > 1 ? `<div><label>Sheet</label><select data-imp="sheet">${imp.sheets.map((sh, i) => `<option value="${i}" ${i === imp.sheetIdx ? 'selected' : ''}>${esc(sh.name)} (${sh.rows.length} rows)</option>`).join('')}</select></div>` : ''}
        <div><label>Headings are on row</label><input type="number" min="1" max="${Math.max(1, g.length)}" value="${imp.headerRow + 1}" data-imp="header"></div></div>
        <div style="overflow:auto;margin:.5rem 0"><table class="pack"><tr>${heads.map(h => `<th>${esc(String(h).slice(0, 24))}</th>`).join('')}</tr>${g.slice(imp.headerRow + 1, imp.headerRow + 5).map(r => `<tr>${heads.map((_, i) => `<td class="small">${esc(String(r[i] == null ? '' : r[i]).slice(0, 30))}</td>`).join('')}</tr>`).join('')}</table></div>
        <h3 style="margin-top:.6rem">Which column is which?</h3>
        <div class="two">${IMP_FIELDS.map(([f, n]) => `<div><label>${n}</label><select data-imp="map" data-f="${f}">${opts.replace(`value="${imp.map[f]}"`, `value="${imp.map[f]}" selected`)}</select></div>`).join('')}</div>
        <label style="margin-top:.6rem">Also add these columns to the notes</label>
        <div>${heads.map((h, i) => String(h).trim() ? `<label style="display:inline-flex;gap:.3rem;align-items:center;margin:.1rem .6rem .1rem 0;color:inherit"><input type="checkbox" data-imp="notecol" data-i="${i}" ${imp.noteCols.includes(i) ? 'checked' : ''}> ${esc(String(h).slice(0, 24))}</label>` : '').join('')}</div>
        <div class="row" style="margin-top:.8rem"><button data-act="impback">← Choose another file</button><span class="sp"></span><button class="pri" data-act="impnext" ${imp.map.name >= 0 ? '' : 'disabled'}>Tidy up →</button></div>
        ${imp.map.name >= 0 ? '' : '<div class="small" style="color:var(--red)">Choose which column holds the item name.</div>'}</div>`;
    }
    if (imp.step === 3) {
      const rows = imp.rows, inc = rows.filter(r => r.include && !(r.dup && r.action === 'skip')), cats = {}, locs = {};
      rows.forEach(r => { if (r.category) cats[r.category] = (cats[r.category] || 0) + 1; if (r.location) locs[r.location] = (locs[r.location] || 0) + 1; });
      const ren = (map, kind) => Object.keys(map).sort().map(v => `<div class="row" style="margin:.15rem 0"><span class="sp small">${esc(v)} <span class="muted">(${map[v]})</span></span><input data-imp="${kind}" data-v="${esc(v)}" value="${esc(kind === 'cat' ? (v in imp.catMap ? imp.catMap[v] : v) : (v in imp.locMap ? imp.locMap[v] : v))}" style="max-width:55%"></div>`).join('') || '<div class="small muted">None in the file.</div>';
      const issues = rows.filter(r => r.issues.length || r.dup).length;
      return `${back}<div style="margin:.2rem 0 .7rem">${steps}</div>${err}
      <div class="card"><b>Clean-up options</b>
        <label style="display:flex;gap:.5rem;align-items:flex-start;color:inherit"><input type="checkbox" data-imp="opt" data-k="group" ${imp.opts.group ? 'checked' : ''}> <span><b>Combine rows with the same name into one item</b> with a quantity<br><span class="small muted">For lists with one row per asset (like Asset Tiger). Asset tags are kept in the notes.</span></span></label>
        ${imp.map.code >= 0 ? `<label style="display:flex;gap:.5rem;align-items:flex-start;color:inherit"><input type="checkbox" data-imp="opt" data-k="units" ${imp.opts.units ? 'checked' : ''}> <span><b>Track each one individually</b> (numbered #1, #2…) <span class="small muted"><br>With "combine" on, same-name assets become one bundled item, and each asset keeps its own <b>asset ID</b> as its label and QR code, its serial number and its status. Handy when you already have asset tags or barcodes on the gear.</span></span></label>` : ''}
        <label style="display:flex;gap:.5rem;align-items:flex-start;color:inherit"><input type="checkbox" data-imp="opt" data-k="lineValue" ${imp.opts.lineValue ? 'checked' : ''}> <span>The value is for the whole line (divide by quantity to get the value of each one)</span></label>
        <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="checkbox" data-imp="opt" data-k="fixCase" ${imp.opts.fixCase ? 'checked' : ''}> Fix ALL CAPS and all lowercase names, categories and locations</label>
        <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="checkbox" data-imp="opt" data-k="us" ${imp.opts.us ? 'checked' : ''}> Dates in the file are month/day/year (US style). Otherwise day/month/year.</label></div>
      <div class="two"><div class="card"><b>Categories</b><div class="small muted">Rename or merge: give two the same name to join them. A comma puts an item in more than one.</div>${ren(cats, 'cat')}</div>
        <div class="card"><b>Locations</b><div class="small muted">Same idea.</div>${ren(locs, 'loc')}</div></div>
      <div class="row" style="margin:.4rem 0"><h3 class="sp" style="margin:0">Check the items (${inc.length} will be imported${issues ? ', ' + issues + ' need a look' : ''})</h3><button class="sm" data-act="impall" data-v="1">Tick all</button><button class="sm" data-act="impall" data-v="0">Untick all</button></div>
      <div style="overflow:auto"><table class="pack" style="min-width:680px"><tr><th></th><th>Name</th><th>Qty</th><th>Category</th><th>Location</th><th>Value</th><th>Notes</th></tr>
      ${rows.map((r, i) => `<tr style="${r.include ? '' : 'opacity:.5'}"><td><input type="checkbox" data-imp="inc" data-i="${i}" ${r.include ? 'checked' : ''}></td>
        <td><input data-imp="name" data-i="${i}" value="${esc(r.name)}" style="min-width:9rem">${r.dup ? `<div class="small"><span class="tag amb">Already in Hitch</span> <select data-imp="dup" data-i="${i}" class="sm"><option value="skip" ${r.action === 'skip' ? 'selected' : ''}>Skip it</option><option value="merge" ${r.action === 'merge' ? 'selected' : ''}>Add ${r.qty} to the existing ${esc(r.dup)}</option></select></div>` : ''}${r.issues.map(x => `<div class="small" style="color:var(--amb)">⚠ ${esc(x)}</div>`).join('')}</td>
        <td><input type="number" min="1" data-imp="qty" data-i="${i}" value="${r.units ? r.units.length : r.qty}" ${r.units ? 'readonly title="One for each asset ID"' : ''} style="width:4.5rem"></td><td class="small">${esc(impCat(r))}</td><td class="small">${esc(impLoc(r))}</td><td class="small">${r.value ? '$' + esc(r.value) : ''}${r.purchased ? '<div class="muted">' + esc(r.purchased) + '</div>' : ''}</td><td class="small muted" style="max-width:14rem">${esc(r.notes.slice(0, 80))}${r.notes.length > 80 ? '…' : ''}${r.n > 1 ? `<div>${r.n} rows combined</div>` : ''}</td></tr>`).join('')}</table></div>
      <div class="row" style="margin-top:.8rem"><button data-act="impprev">← Columns</button><span class="sp"></span><button class="pri" data-act="impgo" ${inc.length && !imp.busy ? '' : 'disabled'}>${imp.busy ? 'Importing…' : 'Import ' + inc.length + ' item' + (inc.length === 1 ? '' : 's')}</button></div>`;
    }
    const r = imp.result || {};
    return `${back}<div style="margin:.2rem 0 .7rem">${steps}</div><div class="card"><h3 style="margin-top:0">✅ Imported</h3><p>${r.added || 0} new item${r.added === 1 ? '' : 's'} added${r.tracked ? `, with ${r.tracked} numbered one${r.tracked === 1 ? '' : 's'} keeping their asset IDs` : ''}${r.merged ? ` and ${r.merged} existing item${r.merged === 1 ? '' : 's'} topped up` : ''}.</p><p class="small muted">${demoMode ? '' : 'A backup of everything as it was is in Settings → Automatic backups if you need to roll back. '}Next you can open <b>Items</b> to fill in checklists, return states and numbering for the gear that needs them.</p>
      <div class="row"><button class="pri" data-act="impitems">Go to Items</button><button data-act="impagain">Import another file</button></div></div>`;
  }
  async function impLoad(file) {
    imp.err = ''; imp.busy = true; render();
    try {
      let sheets = await IMP.readFile(await file.arrayBuffer(), file.name);
      sheets.forEach(sh => { const f = IMP.flattenForm(sh.rows); if (f) { sh.rows = f; sh.form = true; } });
      sheets = sheets.filter(sh => sh.rows.some(r => r.some(c => String(c).trim()))); if (!sheets.length) throw new Error('That file looks empty.');
      Object.assign(imp, { fileName: file.name, sheets, sheetIdx: 0, step: 2, catMap: {}, locMap: {} }); impGuess();
    } catch (e) { imp.err = e.message || 'Could not read that file.'; }
    imp.busy = false; render();
  }
  async function impRun() {
    const p = impPayload(); if (p.error) { imp.err = p.error; return render(); }
    imp.err = ''; imp.busy = true; render();
    if (!demoMode) { const b = await api('/api/admin', { action: 'backupNow' }); if (!b.ok) { imp.err = 'Could not save a backup first: ' + b.error; imp.busy = false; return render(); } }
    let added = 0, merged = 0, tracked = 0; const chunks = []; let cur = [], units = 0;
    for (const r of p.rows) { const k = r.units ? r.units.length : 0; if (cur.length && (cur.length >= 60 || units + k > 80)) { chunks.push(cur); cur = []; units = 0; } cur.push(r); units += k; }
    if (cur.length) chunks.push(cur);
    for (const c of chunks) {
      const r = await call('importItems', c);
      if (!r.ok) { imp.err = (added || merged ? `Stopped part way (${added + merged} done before this). ` : '') + r.error; imp.busy = false; return render(); }
      added += r.added; merged += r.merged; tracked += r.tracked || 0;
    }
    imp.busy = false; imp.result = { added, merged, tracked }; imp.step = 4; render();
  }
  document.addEventListener('change', e => {
    if (e.target.id === 'impfile' && e.target.files[0] && imp) { impLoad(e.target.files[0]); return; }
    const el = e.target, k = el.dataset && el.dataset.imp; if (!k || !imp) return;
    const i = parseInt(el.dataset.i, 10);
    if (k === 'sheet') { imp.sheetIdx = parseInt(el.value, 10); impGuess(); }
    else if (k === 'header') { imp.headerRow = Math.max(0, (parseInt(el.value, 10) || 1) - 1); const m = IMP.guessMap(impGrid()[imp.headerRow] || [], imp.preset); imp.map = m.map; imp.noteCols = m.noteCols; }
    else if (k === 'map') imp.map[el.dataset.f] = parseInt(el.value, 10);
    else if (k === 'notecol') { imp.noteCols = imp.noteCols.filter(x => x !== i); if (el.checked) imp.noteCols.push(i); }
    else if (k === 'opt') { imp.opts[el.dataset.k] = el.checked; impRows(); }
    else if (k === 'cat') imp.catMap[el.dataset.v] = el.value.trim();
    else if (k === 'loc') imp.locMap[el.dataset.v] = el.value.trim();
    else if (k === 'inc') imp.rows[i].include = el.checked;
    else if (k === 'name') { imp.rows[i].name = el.value.trim(); const have = S.items.find(x => x.name.toLowerCase() === imp.rows[i].name.toLowerCase()); imp.rows[i].dup = have ? have.name : ''; if (have && !imp.rows[i].action) imp.rows[i].action = 'skip'; }
    else if (k === 'qty') imp.rows[i].qty = Math.max(1, parseInt(el.value, 10) || 1);
    else if (k === 'dup') imp.rows[i].action = el.value;
    else return;
    render();
  });
  function settings() {
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    if (isAdmin() && !admData) loadAdmin();
    if (!feedData) loadFeeds();
    const roles = r => ['admin', 'leader', 'viewer'].map(x => `<option ${x === r ? 'selected' : ''}>${x}</option>`).join('');
    return `<h2>Settings</h2>
    <div class="card"><div class="row"><b class="sp">${esc(me.name)}</b><span class="tag">${me.role}</span><button data-act="tour">Take the tour</button>${isAdmin() ? '<button data-act="chgroup">Rename group</button>' : ''}<button data-act="chemail">Change email</button><button data-act="chpw">Change password</button><button data-act="logout">Sign out</button></div>
      <div class="small" style="margin-top:.4rem">✉ ${esc(me.email || 'no email yet')}</div><div class="small muted" style="margin-top:.4rem">Admin: everything, plus team and data. Leader: bookings, items, maintenance. Viewer: look only.</div></div>
    <div class="card"><label style="margin-top:0">"Coming up" window – warn about bookings and returns within (days) <span class="muted">(this device)</span></label><input type="number" id="soon" min="1" max="60" value="${prefs.soonDays}" style="max-width:120px">
      <label>Browser notifications <span class="muted">(this device)</span></label><div class="row"><span>${prefs.notify && perm === 'granted' ? '<span class="tag grn">on</span>' : '<span class="tag">off</span>'}</span>
      <button data-act="notify">${prefs.notify ? 'Turn off' : 'Turn on'}</button><span class="small muted">Pops up urgent alerts while the page is open.</span></div></div>
    ${feedsCard()}
    ${isAdmin() ? calsCard() + catsCard() : ''}
    ${isAdmin() ? teamsCard() : ''}
    ${isAdmin() ? `<h3>Team</h3><div class="card">${admData ? `<table>${admData.users.map(u => `<tr><td>${esc(u.name)}<div class="small ${u.email ? 'muted' : ''}" style="${u.email ? '' : 'color:#b3261e'}">${u.email ? esc(u.email) : 'no email yet'} <a href="#" data-act="setemail" data-id="${u.id}">${u.email ? 'change' : 'set'}</a></div></td><td><select data-role="${u.id}" style="width:auto">${roles(u.role)}</select></td><td style="text-align:right"><button class="sm" data-act="resetpw" data-id="${u.id}">Reset password</button> <button class="sm dng" data-act="rmuser" data-id="${u.id}">Remove</button></td></tr>`).join('')}</table>
      ${admData.invites.length ? `<h3>Pending invites</h3>${admData.invites.map(i => `<div class="row small"><span class="sp">${i.multi ? `shared ${i.role} link (${i.uses} of ${i.max_uses} used)` : i.role} · expires ${fd(L.toISO(new Date(i.expires * 1000)))} · by ${esc(i.created_by)}</span><button class="sm" data-act="revoke" data-id="${i.id}">Revoke</button></div>`).join('')}` : ''}
      <div class="row" style="margin-top:.6rem"><select id="invrole" style="width:auto"><option>leader</option><option>viewer</option><option>admin</option></select><button class="pri" data-act="invite">+ Create invite link</button></div>
      <div class="small muted" style="margin-top:.3rem">One person per link – it stops working once used.</div>
      <div class="row" style="margin-top:.8rem"><select id="shrole" style="width:auto"><option>viewer</option><option>leader</option></select><button data-act="sharedlink">+ Create shared link</button></div>
      <div class="small muted" style="margin-top:.3rem">One link for a group of people (leaders or viewers only). It works until it expires or reaches its limit; you can revoke it any time.</div>` : '<span class="muted">Loading…</span>'}</div>` : ''}
    ${isAdmin() ? `<h3>Camera scanning</h3><div class="card"><p class="small muted" style="margin-top:0">Shows the 📷 Scan buttons, which read labels with the camera inside Hitch. When it's off, printed QR labels still open from the phone's own camera app, and USB or Bluetooth barcode scanners still work. Shared by the whole group.</p>
      <div class="row"><select id="camwho" aria-label="Who can scan with the camera" style="width:auto">${[['all', 'Everyone'], ['admin', 'Admins only'], ['off', 'Off']].map(([v, l]) => `<option value="${v}" ${L.cameraScan(S) === v ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="pri" data-act="camscan">Save</button></div></div>
    <h3>Ready-stock warnings</h3><div class="card"><p class="small muted" style="margin-top:0">For items with states (e.g. gas bottles): when a booking is coming up and too few units are <b>ready</b> to cover it, warn that more are needed. Shared by the whole group.</p>
      <div class="two"><div><label style="margin-top:0">Heads-up this many days before</label><input type="number" id="rw-early" min="1" max="90" value="${L.readyWarn(S).early}"></div>
      <div><label style="margin-top:0">"Needs action" this many days before</label><input type="number" id="rw-late" min="1" max="90" value="${L.readyWarn(S).late}"></div></div>
      <div class="err" id="rw-err"></div><div class="row" style="margin-top:.6rem"><button class="pri" data-act="readywarn">Save</button></div></div>
    <h3>Expiry warnings</h3><div class="card"><p class="small muted" style="margin-top:0">For dates on numbered units, like registration and insurance on trailers and boats. A heads-up appears this many days ahead, turns into a warning closer in, and is urgent in the last 7 days. Shared by the whole group.</p>
      <div class="two"><div><label style="margin-top:0">Heads-up this many days before</label><input type="number" id="ew-early" min="1" max="365" value="${L.expiryWarn(S).early}"></div>
      <div><label style="margin-top:0">Warning this many days before</label><input type="number" id="ew-late" min="1" max="365" value="${L.expiryWarn(S).late}"></div></div>
      <div class="err" id="ew-err"></div><div class="row" style="margin-top:.6rem"><button class="pri" data-act="expirywarn">Save</button></div></div>` : ''}
    ${isAdmin() ? digestCard() : ''}
    ${isAdmin() && !demoMode ? backupsCard() : ''}
    <h3>Data</h3><div class="card"><p class="small muted" style="margin-top:0">Shared by everyone in the group and saved on the server. Backups are a good habit.</p>
      ${isAdmin() ? '<div class="row" style="margin-bottom:.5rem"><button class="pri" data-act="goimport">📥 Import items from a spreadsheet</button><span class="small muted">Asset Tiger, Excel or CSV</span></div>' : ''}
      <div class="row">${isAdmin() ? '<button data-act="export">⬇ Export backup (JSON)</button><button data-act="import">⬆ Import backup</button>' : ''}<button data-act="csv">⬇ Items list (CSV)</button>${isAdmin() && allPhotos().length ? `<button data-act="photozip">⬇ All photos (${allPhotos().length})</button>` : ''}${isAdmin() && !demoMode ? '<button data-act="photoload">⬆ Load photos</button>' : ''}<button data-act="print">🖨 Print</button></div><input type="file" id="file" accept=".json" hidden></div>
    ${isAdmin() && demoMode ? '<div class="card"><div class="row"><span class="sp small muted">Put the demo back to the example data.</span><button class="dng" data-act="demoreset">Reset demo</button></div></div>' : ''}
    ${isAdmin() && !demoMode ? '<div class="card"><div class="row"><button data-act="demo">Load example data</button><span class="sp"></span><button class="dng" data-act="reset">Erase everything</button></div></div>' : ''}
    ${!can() ? '' : `<h3>Activity log</h3><div class="card small">${S.log.slice(0, 60).map(l => `<div><span class="muted">${l.t}</span> ${esc(l.msg)}${l.who ? ` <span class="muted">– ${esc(l.who)}</span>` : ''}</div>`).join('') || '<span class="muted">Empty.</span>'}</div>`}`;
  }
  async function loadBackups() { const r = await api('/api/admin', { action: 'backupList' }); bkData = r.ok ? r.backups : []; if (view === 'settings') render(); }
  function backupsCard() {
    if (!bkData) { loadBackups(); return '<h3>Automatic backups</h3><div class="card muted small">Loading…</div>'; }
    const kind = { auto: 'Nightly', monthly: 'Monthly (kept a year)', manual: 'Manual', restore: 'Before a restore' };
    return `<h3>Automatic backups</h3><div class="card"><p class="small muted" style="margin-top:0">A copy of all items, bookings and settings is saved every night (the last 30 are kept), plus one a month for a year. People's accounts and photos are not included (download photos under Data). Returned bookings older than 2 years move to the Archive (Bookings page), so nothing is lost.</p>
      ${bkData.map(b => `<div class="row" style="padding:.25rem 0;border-top:1px solid #eee"><span class="sp small"><b>${esc(b.taken)}</b> · ${kind[b.kind] || b.kind} · ${Math.max(1, Math.round(b.size / 1024))} KB</span><button class="sm" data-act="bkdl" data-id="${b.id}">Download</button><button class="sm dng" data-act="bkrestore" data-id="${b.id}">Restore</button></div>`).join('') || '<div class="small muted">No backups yet. The first one is taken tonight.</div>'}
      <div class="row" style="margin-top:.6rem"><button data-act="bknow">Back up now</button></div></div>`;
  }
  async function loadAdmin() {
    const r = await api('/api/admin', { action: 'list' }), g = await api('/api/admin', { action: 'digestGet' });
    if (g.ok) digData = g;
    if (r.ok) { admData = r; }
    if ((r.ok || g.ok) && (view === 'settings' || view === 'dashboard')) render();
  }
  function digestCard() {
    if (!digData) return '<h3>Email summary</h3><div class="card muted small">Loading…</div>';
    const c = digData.cfg;
    return `<h3>Email summary</h3><div class="card" id="digest">
      <p class="small muted" style="margin-top:0">Get overdue returns, missed collections, short stock and things coming up by email, so nobody has to open the app to find out. Nothing is sent on days when there's nothing to report.</p>
      ${digData.emailReady ? `<div class="small muted">✔ Sending through ${digData.provider === 'gmail' ? 'Google (Gmail)' : 'Resend'}${digData.from ? ' as ' + esc(digData.from) : ''}.</div>` : `<div class="card small" style="background:#fff7e6;border-color:#f0c36d"><b>Email sending isn't set up yet.</b> To send from your Google Workspace address, add three secrets in Cloudflare (your worker → Settings → Variables and Secrets): <code>GMAIL_CLIENT_ID</code>, <code>GMAIL_CLIENT_SECRET</code> and <code>GMAIL_REFRESH_TOKEN</code>. Or use a Resend account instead with <code>RESEND_API_KEY</code>. Step-by-step instructions are in the README.</div>`}
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit;margin-top:0"><input type="checkbox" id="dg-on" ${c.enabled ? 'checked' : ''}> <b>Send the email summary</b></label>
      <label>Send to (one or more email addresses)</label><textarea id="dg-to" rows="2" placeholder="quartermaster@example.com, leader@example.com">${esc(c.to.join(', '))}</textarea>
      <div class="two"><div><label>How often</label><select id="dg-freq">${[['daily', 'Every day'], ['weekdays', 'Weekdays only'], ['weekly', 'Mondays only']].map(([v, n]) => `<option value="${v}" ${c.freq === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div><label>"Coming up" window (days)</label><input type="number" id="dg-soon" min="1" max="60" value="${c.soon}"></div></div>
      <label>Time zone (sent around 6–7am)</label><input id="dg-tz" value="${esc(c.tz)}" list="tzs"><datalist id="tzs">${['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Perth', 'Australia/Hobart', 'Australia/Darwin'].map(z => `<option value="${z}">`).join('')}</datalist>
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="checkbox" id="dg-od" ${c.overdue !== false ? 'checked' : ''}> <b>Also email when something is overdue</b></label>
      <div class="small muted">Sent to the same addresses as soon as a return is late, then repeated until it's back. Not limited to the schedule above.</div>
      <label>Repeat the reminder every (days)</label><input type="number" id="dg-every" min="1" max="14" value="${c.every || 2}">
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="checkbox" id="dg-st" ${c.start !== false ? 'checked' : ''}> <b>Email the booker a packing list before pick-up</b></label>
      <div class="small muted">Each person gets the list of everything they booked for a pick-up, with tick boxes and where it's stored, so it can be printed or ticked off on a phone.</div>
      <label>Send it this many days before (0 = the morning of)</label><input type="number" id="dg-std" min="0" max="3" value="${c.startDays == null ? 1 : c.startDays}">
      <label style="display:flex;gap:.5rem;align-items:center;color:inherit"><input type="checkbox" id="dg-ex" ${c.expiry !== false ? 'checked' : ''}> <b>Mondays: email about rego / insurance dates coming up</b></label>
      <div class="err" id="dg-err"></div>
      <div class="row" style="margin-top:.6rem"><button class="pri" data-act="digestsave">Save</button><button data-act="digesttest" ${digData.emailReady ? '' : 'disabled'}>Send a test now</button></div></div>`;
  }
  function demo() { return call('replaceState', L.demoState(todayStr())); }

  /* ---------- notifications ---------- */
  function notifyUrgent() {
    if (!prefs.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    const t = todayStr(), sent = JSON.parse(localStorage.getItem('scoutInv.sent') || '{}');
    for (const a of alertsNow().filter(a => a.level === 'danger' || (a.level === 'warn' && a.type !== 'issue' && a.type !== 'low'))) {
      const k = t + a.type + a.title; if (sent[k]) continue; sent[k] = 1;
      try { new Notification(a.title, { body: a.detail }); } catch (e) {}
    }
    localStorage.setItem('scoutInv.sent', JSON.stringify(Object.fromEntries(Object.entries(sent).filter(([k]) => k.startsWith(t)))));
  }

  /* ---------- events ---------- */
  const A = {
    menu: () => { menuOpen = !menuOpen; $('#nav').classList.toggle('open', menuOpen); },
    nav: e => { menuOpen = false; view = e.v; closeDlg(); render(); window.scrollTo(0, 0); },
    calprev: () => { if (--cal.m < 0) { cal.m = 11; cal.y--; } render(); },
    calnext: () => { if (++cal.m > 11) { cal.m = 0; cal.y++; } render(); },
    exttoggle: e => { calHide.has(e.id) ? calHide.delete(e.id) : calHide.add(e.id); localStorage.setItem('cal-hide', JSON.stringify([...calHide])); render(); },
    caltoday: () => { const n = new Date(); cal.y = n.getFullYear(); cal.m = n.getMonth(); render(); },
    day: e => dayDialog(e.d),
    bktab: e => { bkTab = e.v; if (e.v === 'archive') arc = null; render(); },
    arckind: e => { arcKind = e.v; arc = null; render(); },
    newbooking: e => {
      const pre = { start: e.d, itemId: e.item };
      if (e.assign) { const [t, id] = e.assign.split(':'), ev = S.events.find(x => x.id === id); pre.assign = { type: t, eventId: id }; if (ev && ev.start) { pre.start = ev.start; pre.end = ev.end; } }
      bookingForm(pre);
    },
    massbook: e => {
      const pre = { start: e.d };
      if (e.assign) { const [t, id, ep] = e.assign.split(':'), ev = S.events.find(x => x.id === id); pre.assign = t === 'patrol' ? { type: t, patrolId: id } : { type: t, eventId: id, epId: ep }; if (ev && ev.start) { pre.start = ev.start; pre.end = ev.end; } }
      massBookingForm(pre);
    },
    masscheckout: () => massCheckoutForm(), massreturn: () => massReturnForm(),
    moveret: e => {
      const ev = S.events.find(x => x.id === e.id);
      const bs = S.bookings.filter(b => (b.status === 'booked' || b.status === 'out') && b.assign && b.assign.eventId === e.id);
      dialog(`<h2>Move return date – ${esc(ev.name)}</h2>
        <p class="small muted" style="margin-top:0">Changes the return date of everything still booked or out for this event, including its patrols.${ev.end ? ` It's currently <b>${fd(ev.end)}</b>.` : ''}</p>
        ${bs.length ? `<div class="card small">${bs.map(b => `<div>${b.qty - (b.returned || 0) || b.qty}× ${esc((item(b.itemId) || {}).name)} – ${esc(b.borrower)} <span class="muted">${fd(b.start)} → ${fd(b.end)}${b.status === 'out' ? ' · out' : ''}</span></div>`).join('')}</div>` : '<p class="muted small">Nothing is booked or out for this event yet – only the event\'s own date will change.</p>'}
        <form><label>New return date</label><input type="date" name="end" value="${esc(ev.end || '')}" ${ev.start ? `min="${esc(ev.start)}"` : ''} required>
        <div class="small muted">Making it later is checked against other bookings – if there isn't enough stock for an item, nothing is changed and you're told which one.</div><div class="err"></div>
        <div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Move return date</button></div></form>`,
        async d => { const r = await call('moveEventReturn', e.id, d.end); if (r.ok) toast(`Return date moved${r.count ? ` for ${r.count} booking${r.count === 1 ? '' : 's'}` : ''}`); return r; });
    },
    useevent: () => {
      const ev = (S.events || []).find(x => x.id === as.eventId); if (!ev || !ev.start) return;
      const co = $('#dlg [name=co]'), t = todayStr(), en = ev.end || ev.start;
      if (co && co.checked) $('#bk-end').value = en < t ? t : en; else { $('#bk-start').value = ev.start; $('#bk-end').value = en; }
      $('#bk-start').dispatchEvent(new Event('change', { bubbles: true }));
    },
    allpass: e => document.querySelectorAll(`#dlg [data-chk="${e.scope}"] input[value=pass]`).forEach(r => { r.checked = true; }),
    addpatrol: () => patrolForm(), editpatrol: e => patrolForm(e.id),
    addevent: () => eventForm(), editevent: e => eventForm(e.id),
    addep: e => epForm(e.event), editep: e => epForm(e.event, e.id),
    checkout: async e => {
      const b = S.bookings.find(x => x.id === e.id);
      if (b && hasStates(item(b.itemId))) return checkoutForm(e.id, async st => { const r = await call('checkOut', e.id, st); if (r.ok) toast('Checked out'); return r; });
      const r = await call('checkOut', e.id); if (r.ok) { closeDlg(); toast('Checked out'); } else toast(r.error);
    },
    allstate: e => {
      const q = parseInt(($(qtySel(e.scope)) || {}).value, 10) || 0, box = $(`#dlg [data-states="${e.scope}"]`);
      box.querySelectorAll('input[type=number]').forEach((inp, i) => { inp.value = i === +e.i ? q : 0; }); box.dispatchEvent(new Event('input', { bubbles: true }));
    },
    setlevels: e => levelsForm(e.id),
    movestate: e => moveForm(e.id),
    camscan: async () => { const r = await call('setCameraScan', $('#camwho').value); toast(r.ok ? 'Saved' : r.error); },
    scan: e => scanDialog(e.m || 'out'), scanmode: e => scanDialog(e.m), scango: () => scanGo(),
    scandel: e => { scan.list.splice(+e.i, 1); drawScan(); },
    stkedit: e => stkForm(e.id), stkfinish: e => stkFinish(e.id),
    stkdel: async e => { if (!await ask('Delete this stocktake and anything counted so far? Bookings open again for those dates.', 'Delete it')) return; const r = await call('deleteStocktake', e.id); toast(r.ok ? 'Stocktake deleted' : r.error); },
    stkunit: e => stkSave(L.openStocktake(S, todayStr()).id, { itemId: e.id, n: +e.n, off: !!e.on }),
    stknone: e => stkSave(L.openStocktake(S, todayStr()).id, { itemId: e.id, none: true }),
    stkall: e => stkSave(L.openStocktake(S, todayStr()).id, { itemId: e.id, qty: +e.q }),
    stkcsv: e => { const k = S.stocktakes.find(x => x.id === e.id), c = v => '"' + String(v).replace(/"/g, '""') + '"'; dl('stocktake-' + k.done + '.csv', ['Item,Location,Expected,Found,Difference,Corrected'].concat(k.summary.lines.map(l => [c(l.name), c(l.location), l.expected, l.counted, c(l.note), c(l.fixed)].join(',')), k.summary.left.map(n => [c(n), '', '', '', '"not counted"', ''].join(','))).join('\n'), 'text/csv'); },
    unit: e => unitDialog(e.item, e.n),
    unitissue: e => unitIssueForm(e.item, +e.n),
    unitco: async e => {
      const b = S.bookings.find(x => x.id === e.booking);
      if (b && b.status === 'booked' && hasStates(item(b.itemId))) return checkoutForm(e.booking, async st => { const r = await call('scanCheckOut', e.booking, e.n, st); if (r.ok) { toast('Checked out'); setTimeout(() => unitDialog(e.item, e.n), 0); } return r; });
      const r = await call('scanCheckOut', e.booking, e.n); if (r.ok) { toast('Checked out'); unitDialog(e.item, e.n); } else toast(r.error);
    },
    qrlabels: e => qrLabels([e.id]),
    allqr: () => qrLabels(S.items.map(i => i.id)),
    printqr: e => printHtml(labelsHtml(e.ids.split(','))),
    packing: e => packingList(e.id),
    printpack: e => printPacking(e.id),
    copypack: async e => { const ev = S.events.find(x => x.id === e.id), rows = packingRows(ev); const t = `${ev.name} – packing list\n` + rows.map(r => `[ ] ${r.qty}× ${r.item} – ${r.who} (back ${r.end})`).join('\n'); try { await navigator.clipboard.writeText(t); toast('Copied'); } catch (x) { toast('Could not copy'); } },
    expirywarn: async () => { const r = await call('setExpiryWarn', $('#ew-early').value, $('#ew-late').value); if (r.ok) toast('Saved'); else $('#ew-err').textContent = r.error; },
    readywarn: async () => { const r = await call('setReadyWarn', $('#rw-early').value, $('#rw-late').value); if (r.ok) toast('Saved'); else $('#rw-err').textContent = r.error; },
    digestsave: async () => {
      const r = await api('/api/admin', { action: 'digestSave', enabled: $('#dg-on').checked, to: $('#dg-to').value, freq: $('#dg-freq').value, soon: $('#dg-soon').value, tz: $('#dg-tz').value, overdue: $('#dg-od').checked, every: $('#dg-every').value, start: $('#dg-st').checked, startDays: $('#dg-std').value, expiry: $('#dg-ex').checked });
      if (r.ok) { toast('Saved'); loadAdmin(); } else $('#dg-err').textContent = r.error;
    },
    digesttest: async () => {
      $('#dg-err').textContent = '';
      await A.digestsave(); if ($('#dg-err').textContent) return;
      const r = await api('/api/admin', { action: 'digestTest' });
      if (r.ok) toast('Test sent – check your inbox'); else $('#dg-err').textContent = r.error;
    },
    retry: () => { bootError = null; render(); boot(); },
    editbooking: e => { const b = S.bookings.find(x => x.id === e.id); if (b) bookingForm(Object.assign({}, b), b); },
    series: e => { if (openSeries.has(e.id)) openSeries.delete(e.id); else openSeries.add(e.id); render(); },
    cancel: async e => {
      const cb = S.bookings.find(x => x.id === e.id), later = cb && cb.series ? new Set(S.bookings.filter(x => x.series === cb.series && x.status === 'booked' && x.start > cb.start).map(x => x.start)).size : 0;
      if (later) return dialog(`<h2>Cancel a repeating booking</h2><p class="muted">${esc((item(cb.itemId) || {}).name)} · ${esc(cb.borrower)} · ${fd(cb.start)}</p><form>
        <label style="color:inherit;font-size:1rem"><input type="radio" name="w" value="one" checked> Just this date</label><label style="color:inherit;font-size:1rem"><input type="radio" name="w" value="all"> This date and the ${later} after it</label>
        <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Keep it</button><button class="pri dng2">Cancel booking</button></div></form>`,
        async d => { const r = await call(d.w === 'all' ? 'cancelSeries' : 'cancelBooking', e.id); if (r.ok) setTimeout(() => toast(d.w === 'all' ? 'Repeat bookings cancelled' : 'Booking cancelled', () => call('undoCancel', r.ids)), 0); return r; }); if (!await ask('Cancel this booking?', 'Yes, cancel it')) return; const r = await call('cancelBooking', e.id); if (r.ok) { closeDlg(); toast('Booking cancelled', () => call('undoCancel', r.ids)); } else toast(r.error); },
    return: e => returnForm(e.id),
    sheet: () => sheetForm(),
    unitdetails: e => unitDetailsForm(e.item, parseInt(e.n, 10)),
    goimport: () => { imp = impNew(); view = 'import'; render(); },
    impexit: () => { view = 'settings'; render(); },
    imptemplate: () => dl('hitch-import-template.csv', 'Name,Quantity,Category,Location,Code,Purchase date,Value each,Notes\nPatrol tent,8,Camping,Container 1,TNT,2022-03-01,189,Spare pegs in the lid\nGas bottle,14,Cooking,Kitchen cupboard,,2024-05-10,18.50,\n', 'text/csv'),
    impback: () => { imp = impNew(); render(); },
    impprev: () => { imp.step = 2; imp.err = ''; render(); },
    impnext: () => { impRows(); imp.step = 3; imp.err = ''; render(); },
    impall: e => { imp.rows.forEach(r => { r.include = e.v === '1' && !!r.name; }); render(); },
    impgo: () => impRun(),
    impitems: () => { imp = null; view = 'items'; render(); },
    impagain: () => { imp = impNew(); render(); },
    regos: () => regoDialog(),
    regplus: e => { const inp = document.querySelector(`#dlg [name="r${e.k}"]`); if (!inp) return; const t = todayStr(), base = inp.value && inp.value >= t ? inp.value : t, x = L.parse(base); x.setFullYear(x.getFullYear() + 1); inp.value = L.toISO(x); },
    newkit: () => kitForm(), editkit: e => kitForm(e.id),
    addkit: () => {
      const k = (S.kits || []).find(x => x.id === $('#mb-kit').value), m = Math.max(1, parseInt($('#mb-kitn').value, 10) || 1); if (!k) return;
      const short = [], touched = [];
      for (const l of k.lines) { const inp = $(`#dlg [name="q_${l.itemId}"]`); if (!inp) continue; const want = (parseInt(inp.value, 10) || 0) + l.qty * m; inp.value = want; inp.dispatchEvent(new Event('input', { bubbles: true })); touched.push(inp); if ((parseInt(inp.value, 10) || 0) < want) short.push(item(l.itemId).name); }
      const msg = short.length ? `Filled in ${k.name}, but not enough free of: ${short.join(', ')}` : `✔ Filled in ${k.name}${m > 1 ? ' for ' + m + ' patrols' : ''}: ${touched.length} item${touched.length === 1 ? '' : 's'} updated. Change any quantity you like.`;
      const card = $('#mb-kit').closest('.card'); let note = card.querySelector('.kitmsg'); if (!note) { note = document.createElement('div'); note.className = 'small kitmsg'; note.style.cssText = 'margin-top:.4rem;font-weight:600'; card.appendChild(note); }
      note.style.color = short.length ? 'var(--amb)' : 'var(--g)'; note.textContent = msg;
      touched.forEach(inp => { const row = inp.closest('label,.row,.card,div') || inp; row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); });
      toast(short.length ? `Filled in, but not enough free of: ${short.join(', ')}` : `Filled in ${k.name}`);
    },
    repcsv: () => { const r = L.usageReport(S, todayStr(), repDays), q = v => '"' + String(v).replace(/"/g, '""') + '"';
      const rc = {}; L.repairReport(S, todayStr(), repDays).items.forEach(x => { rc[x.id] = x; });
      const csv = ['Item,Category,Owned,Bookings,Unit-days used,Use %,Late returns,Problems,Last used,Repair cost,Repair cost ever'].concat(r.rows.map(x => [q(x.name), q(x.category), x.total, x.bookings, x.unitDays, x.util, x.late, x.issues, x.lastUsed, (rc[x.id] || {}).spent || 0, (rc[x.id] || {}).all || 0].join(','))).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'usage-' + todayStr() + '.csv'; a.click(); },
    feeddlg: () => feedDialog(),
    event: e => eventDialog(e.k),
    feedcopy: async e => { try { await navigator.clipboard.writeText(feedUrl(e.t)); toast('Link copied'); } catch (x) { toast('Select the link and copy it'); } },
    bknow: async () => { const r = await api('/api/admin', { action: 'backupNow' }); toast(r.ok ? 'Backup saved' : r.error); loadBackups(); },
    bkdl: async e => { const r = await api('/api/admin', { action: 'backupGet', id: e.id }); if (!r.ok) return toast(r.error); dl('hitch-backup-' + r.taken + '.json', JSON.stringify(r.state, null, 1), 'application/json'); },
    bkrestore: async e => { if (!await ask('Replace everything with this backup? The current data is saved first so you can undo this.', 'Restore')) return; const r = await api('/api/admin', { action: 'backupRestore', id: e.id }); if (!r.ok) return toast(r.error); toast('Restored'); location.reload(); },
    feeddel: async e => { if (!await ask('Delete this calendar link? Calendars using it will stop updating.', 'Delete')) return; const r = await api('/api/feeds', { action: 'delete', token: e.t }); if (r.ok) loadFeeds(); else toast(r.error); },
    feednew: async () => { const some = document.querySelector('input[name=fd-all]:checked').value === 'some', cats = some ? [...document.querySelectorAll('.fdc:checked')].map(x => x.value) : [];
      if (some && !cats.length) { $('#fd-err').textContent = 'Tick at least one category, or choose All.'; return; }
      const r = await api('/api/feeds', { action: 'create', label: $('#fd-label').value, cats }); if (!r.ok) { $('#fd-err').textContent = r.error; return; } toast('Link created – copy it into your calendar'); openSec.add('Calendar feed (iCal)'); loadFeeds(); },
    unitfilter: e => { unitFilter = e.v; itemDetail(e.id); },
    editteam: e => teamForm(e.id),
    more: e => { showMore[e.lv] = !showMore[e.lv]; render(); },
    additem: () => itemForm(), edititem: e => itemForm(e.id), item: e => itemDetail(e.id),
    addtask: e => taskForm(e.id), issue: e => issueForm(e.id),
    taskdone: e => textPrompt('Mark task done', 'Notes (optional)', async n => { const r = await call('completeTask', e.item, e.id, n); if (r.ok) toast('Logged – next due date reset'); return r; }),
    taskdel: async e => { if (!await ask('Remove this regular task?')) return; const r = await call('deleteTask', e.item, e.id); if (r.ok) itemDetail(e.item); else toast(r.error); },
    togfn: async e => { const is = (item(e.item).issues || []).find(x => x.id === e.id); const r = await call('setIssueFunctional', e.item, e.id, !is.functional); if (r.ok) { if ($('#dlg').open) { if (e.n) unitDialog(e.item, e.n); else itemDetail(e.item); } toast(is.functional ? 'Marked non-functional – out of service' : 'Marked functional – still usable'); } else toast(r.error || 'Failed'); },
    resolve: e => fixForm(e.item, e.id),
    repcost: e => costForm(e.item, e.id),
    notify: async () => {
      if (prefs.notify) prefs.notify = false;
      else if (!('Notification' in window)) return toast('This browser does not support notifications');
      else { const p = await Notification.requestPermission(); prefs.notify = p === 'granted'; if (p !== 'granted') toast('Permission was not granted'); else notifyUrgent(); }
      savePrefs(); render();
    },
    authmode: e => { authMode = e.v; history.replaceState(null, '', location.pathname); render(); },
    demologin: async e => { const r = await api('/api/demo', { role: e.role }); if (!r.ok) return toast(r.error); await boot(); },
    demoreset: async () => { if (!await ask('Put the demo back to the example data?')) return; const r = await api('/api/demo/reset', {}); if (r.ok) { toast('Demo reset'); refresh(); } else toast(r.error); },
    tour: () => startTour(),
    tournext: () => { if (tour.i >= steps().length - 1) return A.tourend(); tour.i++; tourShow(); },
    tourback: () => { tour.i = Math.max(0, tour.i - 1); tourShow(); },
    tourend: () => { tour = null; localStorage.setItem('tour-done', '1'); tourShow(); view = 'dashboard'; render(); },
    updhide: () => { localStorage.setItem('upd-hide', String(admData.update.latest)); render(); },
    photoadd: async e => { const p = await pickPhoto(); if (!p) return; toast('Saving photo…'); const r = await sendPhoto({ itemId: e.item, unit: e.unit, issueId: e.issue }, p); toast(r.ok ? 'Photo saved' : r.error); if (r.ok) reopen(e); },
    photodel: async e => { if (!await ask('Remove this photo? It can\'t be undone.', 'Remove')) return; const r = await sendPhoto({ itemId: e.item, unit: e.unit, issueId: e.issue }, { remove: true }); toast(r.ok ? 'Photo removed' : r.error); if (r.ok) reopen(e); },
    photoview: e => { const d = document.createElement('dialog'); d.className = 'bigphoto'; d.innerHTML = `<img src="${photoUrl(e.id)}" alt="Photo"><div class="row"><span class="sp"></span><button type="button">Close</button></div>`; d.onclick = () => d.close(); d.onclose = () => d.remove(); document.body.appendChild(d); d.showModal(); },
    photozip: async () => {
      const list = allPhotos(), files = [], map = []; let bad = 0;
      for (const p of list) { if (files.length % 10 === 0) toast(`Getting photos… ${files.length} of ${list.length}`); try { const r = await fetch(photoUrl(p.id)); if (!r.ok) throw 0; files.push({ name: p.name, bytes: new Uint8Array(await r.arrayBuffer()) }); map.push({ file: p.name, ...p.of }); } catch (x) { bad++; } }
      if (!files.length) return toast('Could not get the photos. Check your internet and try again.');
      files.push({ name: 'hitch-photos.json', bytes: new TextEncoder().encode(JSON.stringify({ about: 'Says which item each photo belongs to. Keep it in the ZIP so Hitch can load the photos back in.', photos: map }, null, 1)) });
      dl('hitch-photos-' + todayStr() + '.zip', L.zip(files), 'application/zip'); toast(bad ? `${bad} photo${bad === 1 ? '' : 's'} could not be downloaded` : 'Photos downloaded');
    },
    photoload: () => { const f = document.createElement('input'); f.type = 'file'; f.accept = '.zip,application/zip'; f.onchange = async () => {
      if (!f.files[0]) return; const r = await loadPhotos(f.files[0]), ph = k => `${k} photo${k === 1 ? '' : 's'}`;
      dialog(`<h2>Load photos</h2>${r.error ? `<p style="color:#b3261e">${esc(r.error)}</p>` : ''}${r.done === undefined ? '' : `<p>✅ ${ph(r.done)} loaded.</p>${r.had ? `<p class="small muted">${ph(r.had)} skipped because the item already has one.</p>` : ''}${r.lost ? `<p class="small muted">${ph(r.lost)} skipped because the item or problem isn't in Hitch.</p>` : ''}${r.bad ? `<p class="small muted">${ph(r.bad)} missing from the ZIP or unreadable.</p>` : ''}`}<div class="row"><span class="sp"></span><button class="pri" data-close>Close</button></div>`); }; f.click(); },
    catmerge: () => catForm(), calform: e => calForm(e.id),
    gshide: () => { localStorage.setItem('gs-hide', '1'); render(); },
    chgroup: () => dialog(`<h2>Group name</h2><form><label>Name shown in the app, emails and printouts</label><input name="group" value="${esc(groupName)}" maxlength="60" required><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`, async d => { const r = await api('/api/admin', { action: 'setGroup', group: d.group }); if (r.ok) { groupName = r.group; toast('Saved'); render(); } return r; }),
    logout: async () => { await api('/api/logout', {}); me = null; S = null; feedData = null; admData = null; digData = null; ext = null; tour = null; tourShow(); view = 'dashboard'; authMode = ''; boot(); },
    handover: async e => {
      const b = S.bookings.find(x => x.id === e.id); if (!b) return; const r = await api('/api/people', {}); if (!r.ok) return toast(r.error);
      dialog(`<h2>Hand over responsibility</h2><p class="small muted" style="margin-top:0">${esc(b.borrower)} – the person responsible gets the overdue reminders and is expected to make sure everything comes back.</p><form><label>Who is responsible?</label><select name="who">${r.people.map(n => `<option ${n === b.createdBy ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Hand over</button></div></form>`,
        d => call('setResponsible', b.id, d.who));
    },
    chemail: () => dialog(`<h2>Change email</h2><form><label>Email address</label><input type="email" name="email" value="${esc(me.email || '')}" required><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Save</button></div></form>`, async d => { const r = await api('/api/email', { email: d.email }); if (r.ok) { me.email = r.email; toast('Saved'); render(); loadAdmin(); } return r; }),
    setemail: async e => { const v = prompt('Email address for this person:'); if (!v) return; const r = await api('/api/admin', { action: 'setEmail', id: e.id, email: v }); if (!r.ok) toast(r.error); loadAdmin(); },
    chpw: () => dialog('<h2>Change password</h2><form><label>Current password</label><input type="password" name="old" required><label>New password (8+ characters)</label><input type="password" name="new" minlength="8" required><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Change</button></div></form>', async d => { const r = await api('/api/password', d); if (r.ok) toast('Password changed'); return r; }),
    invite: async () => {
      const role = $('#invrole').value, r = await api('/api/admin', { action: 'invite', role }); if (!r.ok) return toast(r.error); // read the role now: the page redraws below
      const link = location.origin + '/#join=' + r.code; await loadAdmin();
      dialog(`<h2>Invite link</h2><p>Send this to the new ${esc(role)} – it works once and expires in 7 days:</p><input id="lnk" readonly value="${esc(link)}"><div class="row" style="margin-top:.6rem"><span class="sp"></span><button data-act="copylink" class="pri">Copy</button><button data-close>Close</button></div>`);
    },
    sharedlink: () => { const role = $('#shrole').value; dialog(`<h2>Shared invite link</h2><form><p class="small muted" style="margin-top:0">For ${esc(role)}s. Anyone with the link can join until it expires or fills up.</p>
      <div class="two"><div><label>Expires after (days)</label><input type="number" name="days" min="1" max="30" value="7"></div><div><label>Max people</label><input type="number" name="max" min="2" max="200" value="25"></div></div>
      <div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Create link</button></div></form>`,
      async d => {
        const r = await api('/api/admin', { action: 'invite', role, multi: true, days: d.days, max: d.max }); if (!r.ok) return r;
        const link = location.origin + '/#join=' + r.code; await loadAdmin();
        setTimeout(() => dialog(`<h2>Shared link</h2><p>Send this to your ${esc(role)}s – up to ${esc(String(d.max))} people can use it, for ${esc(String(d.days))} days:</p><input id="lnk" readonly value="${esc(link)}"><div class="row" style="margin-top:.6rem"><span class="sp"></span><button data-act="copylink" class="pri">Copy</button><button data-close>Close</button></div>`), 0);
        return { ok: true };
      }); },
    copylink: () => { const i = $('#lnk'); i.select(); try { navigator.clipboard.writeText(i.value); toast('Copied'); } catch (e) { document.execCommand('copy'); } },
    revoke: async e => { await api('/api/admin', { action: 'revokeInvite', id: e.id }); loadAdmin(); },
    rmuser: async e => { if (!await ask('Remove this user? They will be signed out.')) return; const r = await api('/api/admin', { action: 'remove', id: e.id }); if (!r.ok) toast(r.error); loadAdmin(); },
    resetpw: e => dialog('<h2>Reset password</h2><form><label>New temporary password (8+ characters)</label><input name="password" minlength="8" required><div class="err"></div><div class="row"><span class="sp"></span><button type="button" data-close>Cancel</button><button class="pri">Reset</button></div></form>', async d => { const r = await api('/api/admin', { action: 'resetPassword', id: e.id, password: d.password }); if (r.ok) toast('Password reset – tell them the new one'); return r; }),
    export: () => dl('hitch-' + todayStr() + '.json', JSON.stringify(S, null, 1), 'application/json'),
    import: () => $('#file').click(),
    csv: () => dl('items-' + todayStr() + '.csv', ['Name,Code,Category,Location,Owned,In store,Out,Needs repair,Purchase date,Value each,Total value'].concat(S.items.map(i => { const s = L.stock(i, S.bookings, todayStr()); return [i.name, i.code, i.category, i.location, i.total, s.inStore, s.out, s.oos, i.purchased || '', typeof i.value === 'number' ? i.value.toFixed(2) : '', typeof i.value === 'number' ? L.itemWorth(i).toFixed(2) : ''].map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(','); })).join('\n'), 'text/csv'),
    print: () => window.print(),
    demo: async () => { if (!S.items.length || await ask('Replace the group\'s data with example data?')) { const r = await demo(); if (!r.ok) toast(r.error); } },
    reset: async () => { if (await ask('Erase ALL items, bookings and history for everyone in the group?')) { const r = await call('replaceState', L.newState()); if (!r.ok) toast(r.error); } },
  };
  function dl(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); }

  document.addEventListener('click', e => {
    if (e.target.matches('[data-sel]')) e.target.select();
    if (!e.target.closest('details.bulk')) document.querySelectorAll('details.bulk[open]').forEach(d => { d.open = false; }); else if (e.target.closest('.menu button')) document.querySelectorAll('details.bulk[open]').forEach(d => { d.open = false; });
    const el = e.target.closest('[data-act]'); if (!el) return;
    const inner = e.target.closest('button[data-act]'); const t = inner || el;
    e.preventDefault(); if (A[t.dataset.act]) A[t.dataset.act](t.dataset);
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'repdays') { repDays = parseInt(e.target.value, 10); render(); }
    if (e.target.id === 'bq' && bkTab === 'archive') { bq = e.target.value; clearTimeout(arcT); arcT = setTimeout(loadArchive, 300); return; }
    if (e.target.id === 'bq') { bq = e.target.value; const p = e.target.selectionStart; render(); const n = $('#bq'); n.focus(); n.setSelectionRange(p, p); }
    if (e.target.id === 'stkq') { stk.q = e.target.value; const p = e.target.selectionStart; render(); const n = $('#stkq'); n.focus(); n.setSelectionRange(p, p); }
    if (e.target.id === 'q') { q = e.target.value; const p = e.target.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(p, p); }
    if (e.target.id === 'soon') { prefs.soonDays = Math.max(1, parseInt(e.target.value, 10) || 7); savePrefs(); }
  });
  document.addEventListener('submit', async e => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const btn = f.querySelector('button.pri'); btn.disabled = true;
    const r = await api('/api/' + f.dataset.form, Object.fromEntries(new FormData(f)));
    if (!r.ok) { f.querySelector('.err').textContent = r.error; btn.disabled = false; return; }
    history.replaceState(null, '', location.pathname); authMode = '';
    await boot();
  });
  document.addEventListener('change', async e => {
    if (e.target.dataset.role) { const r = await api('/api/admin', { action: 'setRole', id: e.target.dataset.role, role: e.target.value }); if (!r.ok) toast(r.error); loadAdmin(); }
    if (e.target.id === 'stkloc') { stk.loc = e.target.value; render(); }
    if (e.target.id === 'stktodo') { stk.todo = e.target.checked; render(); }
    if (e.target.dataset.stkqty) { const k = L.openStocktake(S, todayStr()), v = e.target.value.trim(); if (k) stkSave(k.id, v === '' ? { itemId: e.target.dataset.stkqty, clear: true } : { itemId: e.target.dataset.stkqty, qty: v }); }
    if (e.target.id === 'catf') { catf = e.target.value; render(); }
    if (e.target.id === 'isort') { isort = e.target.value; render(); }
    if (e.target.id === 'iper') { iper = e.target.checked; render(); }
    if (e.target.id === 'calcat') { cal.cat = e.target.value; if (cal.item && !inCat(item(cal.item), cal.cat)) cal.item = ''; render(); }
    if (e.target.id === 'calitem') { cal.item = e.target.value; render(); }
    if (e.target.id === 'file' && e.target.files[0]) {
      const r = new FileReader();
      r.onload = async () => { let j; try { j = JSON.parse(r.result); if (!j.items || !j.bookings) throw 0; } catch (x) { return toast('Not a valid backup file'); } if (!await ask('Replace the group\'s data with this backup?')) return; const res = await call('replaceState', j); toast(res.ok ? 'Imported' : res.error); };
      r.readAsText(e.target.files[0]); e.target.value = '';
    }
  });

  boot();
  setInterval(refresh, 20000); setInterval(() => { render(); notifyUrgent(); }, 3600000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
})();

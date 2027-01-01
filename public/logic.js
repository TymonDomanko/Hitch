/* Hitch – pure logic (no DOM). Dates are 'YYYY-MM-DD' strings. */
(function (root) {
  'use strict';
  const FAR = '9999-12-31';
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return toISO(d); };
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const newState = () => ({ items: [], bookings: [], log: [], patrols: [], events: [], settings: {} });

  /* ---------- stock levels ---------- */
  // Units currently out of service because of unresolved issues. A "functional" issue (needs maintenance but still usable) doesn't count.
  function oos(item) {
    const n = (item.issues || []).filter(i => !i.resolved && !i.functional).reduce((a, i) => a + i.qty, 0);
    return Math.min(n, item.total);
  }
  // What a booking is holding, and over which dates. Overdue items stay held until returned.
  function holding(b, today) {
    if (b.status === 'returned' || b.status === 'cancelled') return null;
    if (b.status === 'out') {
      const q = b.qty - (b.returned || 0);
      return q > 0 ? { start: b.start, end: b.end < today ? FAR : b.end, qty: q } : null;
    }
    if (b.end < today) return null; // never collected, window has passed
    return { start: b.start, end: b.end, qty: b.qty };
  }
  // Highest number of units held by other bookings at any moment in [start, end].
  function peak(itemId, bookings, start, end, today, excludeId) {
    const hs = [];
    for (const b of bookings) {
      if (b.itemId !== itemId || b.id === excludeId) continue;
      const h = holding(b, today);
      if (h && h.start <= end && h.end >= start) hs.push(h);
    }
    const pts = [start].concat(hs.map(h => h.start).filter(s => s > start && s <= end));
    let max = 0;
    for (const p of pts) {
      const sum = hs.filter(h => h.start <= p && h.end >= p).reduce((a, h) => a + h.qty, 0);
      if (sum > max) max = sum;
    }
    return max;
  }
  // Numbered units (trailers, boats…) with a dated requirement (registration, insurance…) that runs out before `end` can't be used for a booking ending then.
  // Units that already have a problem reported are counted once, as out of service.
  function datesBlocked(item, end) {
    if (!item.tracked || !(item.requirements || []).length || !end) return 0;
    const bad = new Set((item.issues || []).filter(i => !i.resolved && !i.functional && i.unit).map(i => i.unit)); let n = 0;
    for (let u = 1; u <= item.total; u++) {
      if (bad.has(u)) continue;
      const dt = ((item.units || {})[u] || {}).dates || {};
      if ((item.requirements || []).some(r => dt[r] && dt[r] < end)) n++;
    }
    return n;
  }
  function available(item, bookings, start, end, today, excludeId) {
    return item.total - oos(item) - datesBlocked(item, end) - peak(item.id, bookings, start, end, today, excludeId);
  }
  function stock(item, bookings, today) {
    const out = bookings.filter(b => b.itemId === item.id && b.status === 'out')
      .reduce((a, b) => a + (b.qty - (b.returned || 0)), 0);
    const bad = oos(item), exp = datesBlocked(item, today); // units whose rego / insurance has already run out can't go out
    const soon = bookings.filter(b => b.itemId === item.id && b.status === 'booked' && b.end >= today)
      .reduce((a, b) => a + b.qty, 0);
    return { total: item.total, out, oos: bad, expired: exp, inStore: Math.max(0, item.total - out - bad - exp), reserved: soon };
  }

  /* ---------- maintenance ---------- */
  function taskDue(t) { return addDays(t.lastDone || t.added, t.everyDays); }
  function maintenanceList(items, today, soon) {
    soon = soon == null ? 14 : soon;
    const out = [];
    for (const item of items) {
      for (const issue of item.issues || []) if (!issue.resolved) out.push({ kind: 'issue', item, issue, due: issue.date, state: 'issue' });
      for (const task of item.tasks || []) {
        const due = taskDue(task);
        const state = due < today ? 'overdue' : due <= addDays(today, soon) ? 'due' : 'ok';
        out.push({ kind: 'task', item, task, due, state });
      }
    }
    const rank = { issue: 0, overdue: 1, due: 2, ok: 3 };
    return out.sort((a, b) => rank[a.state] - rank[b.state] || a.due.localeCompare(b.due));
  }

  /* ---------- alerts / notifications ---------- */
  // How far ahead to warn when too few ready units cover a booking: heads-up from `early` days, needs-action from `late` days (shared setting).
  const readyWarn = s => { const w = (s.settings && s.settings.readyWarn) || {}, early = parseInt(w.early, 10) || 14, late = Math.min(parseInt(w.late, 10) || 7, early); return { early, late }; };
  function setReadyWarn(s, early, late, today) {
    early = parseInt(early, 10); late = parseInt(late, 10);
    if (!(early >= 1 && early <= 90) || !(late >= 1 && late <= 90)) return { ok: false, error: 'Enter whole numbers of days between 1 and 90.' };
    if (late > early) return { ok: false, error: 'The "needs action" days can\'t be more than the heads-up days.' };
    s.settings = s.settings || {}; s.settings.readyWarn = { early, late };
    log(s, `Ready-stock warnings set: heads-up ${early} days out, needs action ${late} days out`, today); return { ok: true };
  }
  // Who gets the 📷 Scan buttons: everyone (the default), admins only, or nobody.
  const cameraScan = s => ['admin', 'off'].includes((s.settings || {}).cameraScan) ? s.settings.cameraScan : 'all';
  function setCameraScan(s, who, today) {
    if (!['all', 'admin', 'off'].includes(who)) return { ok: false, error: 'Choose who can scan.' };
    s.settings = s.settings || {}; s.settings.cameraScan = who;
    log(s, `Camera scanning set to ${{ all: 'everyone', admin: 'admins only', off: 'off' }[who]}`, today); return { ok: true };
  }
  function alerts(state, today, soonDays) {
    soonDays = soonDays || (state.settings && state.settings.soonDays) || 7;
    const horizon = addDays(today, soonDays);
    const res = [];
    const item = id => state.items.find(i => i.id === id);
    const bks = state.bookings;
    for (const b of bks) {
      const it = item(b.itemId); if (!it) continue;
      const left = b.qty - (b.returned || 0);
      if (b.status === 'out' && b.end < today) {
        res.push({ level: 'danger', type: 'overdue', bookingId: b.id, itemId: it.id,
          title: `${left}× ${it.name} not returned`,
          detail: `${b.borrower} – was due back ${diffDays(b.end, today)} day(s) ago (${b.end})` });
      } else if (b.status === 'out' && b.end <= horizon) {
        const d = diffDays(today, b.end);
        res.push({ level: 'info', type: 'returnSoon', bookingId: b.id, itemId: it.id,
          title: `${left}× ${it.name} due back ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'in ' + d + ' days'}`,
          detail: `${b.borrower} (${b.end})` });
      } else if (b.status === 'booked' && b.end < today) {
        res.push({ level: 'warn', type: 'missed', bookingId: b.id, itemId: it.id,
          title: `${b.qty}× ${it.name} booking was never checked out`,
          detail: `${b.borrower} – ${b.start} to ${b.end}. Cancel it or check it out.` });
      } else if (b.status === 'booked' && b.start <= horizon) {
        const d = diffDays(today, b.start);
        res.push({ level: d <= 1 ? 'warn' : 'info', type: 'bookedSoon', bookingId: b.id, itemId: it.id,
          title: `${b.qty}× ${it.name} booked ${d <= 0 ? 'from today' : d === 1 ? 'for tomorrow' : 'in ' + d + ' days'}`,
          detail: `${b.borrower}${b.purpose ? ' – ' + b.purpose : ''} (${b.start} to ${b.end})` });
        // Will there actually be enough? Overdue items count as still out.
        const short = b.qty - available(it, bks, b.start, b.end, today, b.id);
        if (short > 0) {
          const late = bks.filter(o => o.itemId === it.id && o.status === 'out' && o.end < today && o.id !== b.id);
          const lateTxt = late.map(o => `${o.qty - (o.returned || 0)} with ${o.borrower}`).join(', ');
          const bad = oos(it);
          res.push({ level: 'danger', type: 'shortfall', bookingId: b.id, itemId: it.id,
            title: `${it.name}: short by ${Math.min(short, b.qty)} for ${b.borrower} on ${b.start}`,
            detail: [lateTxt && `Still out & overdue: ${lateTxt}`, bad && `${bad} out of service`].filter(Boolean).join('. ') || 'Over-booked.' });
        }
      }
    }
    for (const it of state.items) { // e.g. empty gas bottles waiting to be refilled
      if (!(it.returnStates || []).length) continue;
      const lv = levelsInStore(state, it, today);
      if (lv.needAction > 0) res.push({ level: 'info', type: 'stateAction', itemId: it.id, title: `${lv.needAction}× ${it.name} in store need action`,
        detail: `${it.returnStates.filter(n => !readyOf(it).includes(n) && lv.counts[n]).map(n => `${lv.counts[n]} ${n}`).join(', ')} – use "Change state" when done` });
    }
    // Registration, insurance etc. running out on numbered units (trailers, boats…)
    { const w = expiryWarn(state);
      for (const it of state.items) {
        if (!it.tracked || !(it.requirements || []).length) continue;
        for (let n = 1; n <= it.total; n++) {
          const u = (it.units || {})[n] || {};
          for (const r of it.requirements) {
            const date = (u.dates || {})[r]; if (!date) continue;
            const d = diffDays(today, date); if (d > w.early) continue;
            res.push({ level: d <= 7 ? 'danger' : d <= w.late ? 'warn' : 'info', type: 'expiry', itemId: it.id, unit: n,
              title: `${unitName(it, n)}: ${r} ${d < 0 ? 'expired ' + (-d) + ' day' + (d === -1 ? '' : 's') + ' ago' : d === 0 ? 'expires today' : 'expires in ' + d + ' day' + (d === 1 ? '' : 's')}`,
              detail: `${date}${u.reg ? ' · ' + u.reg : ''}${d < 0 ? ' – this unit can\'t be booked until it is renewed' : ''}` });
          }
        }
      }
    }
    // Items with states can be booked up to everything that exists, but warn when too few are READY for a booking coming up:
    // 2 weeks out it's a heads-up, a week out it needs action. Earlier bookings are counted first (running total).
    for (const it of state.items) {
      if (!(it.returnStates || []).length) continue;
      const ready = levelsInStore(state, it, today).ready, w = readyWarn(state); let used = 0;
      const ups = state.bookings.filter(b => b.itemId === it.id && b.status === 'booked' && b.start <= addDays(today, w.early)).sort((a, b) => a.start.localeCompare(b.start));
      for (const b of ups) {
        used += b.qty; const short = used - ready; if (short <= 0) continue;
        const need = Math.min(short, b.qty), d = Math.max(0, diffDays(today, b.start)), soon = d <= w.late;
        res.push({ level: soon ? 'warn' : 'info', type: 'readyShort', bookingId: b.id, itemId: it.id,
          title: `${it.name}: ${need} more ready needed for ${b.borrower}`,
          detail: `Starts ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'in ' + d + ' days'} (${b.start}) – ${b.qty} booked, only ${Math.max(0, Math.min(b.qty, ready - (used - b.qty)))} ready in store. Fix by refilling/repairing (Change state) or buying more.` });
      }
    }
    for (const m of maintenanceList(state.items, today, soonDays)) {
      if (m.kind === 'issue') res.push({ level: 'warn', type: 'issue', itemId: m.item.id,
        title: `${m.issue.unit ? unitName(m.item, m.issue.unit) : m.issue.qty + '× ' + m.item.name} needs repair`, detail: m.issue.note || 'Reported on return' });
      else if (m.state === 'overdue') res.push({ level: 'warn', type: 'taskOverdue', itemId: m.item.id,
        title: `${m.item.name}: ${m.task.name} overdue`, detail: `Was due ${m.due}` });
      else if (m.state === 'due') res.push({ level: 'info', type: 'taskDue', itemId: m.item.id,
        title: `${m.item.name}: ${m.task.name} due soon`, detail: `Due ${m.due}` });
    }
    for (const it of state.items) {
      const s = stock(it, bks, today), st = (it.returnStates || []).length > 0;
      const have = st ? levelsInStore(state, it, today).ready : s.inStore; // items with states: only units ready to go straight out count
      if (it.minLevel && have < it.minLevel) res.push({ level: 'warn', type: 'low', itemId: it.id,
        title: `Low stock: ${it.name}`, detail: st ? `${have} ready to go out (${s.inStore} in store), minimum is ${it.minLevel}` : `${s.inStore} in store, minimum is ${it.minLevel}` });
    }
    for (const k of state.stocktakes || []) if (!k.done) {
      const over = stocktakeOverlaps(state, k), on = k.start === k.end ? k.start : `${k.start} → ${k.end}`;
      if (k.end < today) res.push({ level: 'warn', type: 'stocktake', title: 'Stocktake not finished', detail: `It was for ${on}. Finish the count, or delete it.` });
      else if (k.start <= addDays(today, soonDays)) res.push({ level: over.length ? 'warn' : 'info', type: 'stocktake', title: `Stocktake ${k.start <= today ? 'is on now' : 'on ' + on}`,
        detail: over.length ? `${over.length} booking${over.length === 1 ? '' : 's'} made earlier will still have gear away: ${[...new Set(over.map(b => b.borrower))].slice(0, 5).join(', ')}.` : 'No new bookings on those dates. Nothing is due to be away.' });
    }
    const rank = { danger: 0, warn: 1, info: 2 };
    return res.sort((a, b) => rank[a.level] - rank[b.level]);
  }

  /* ---------- email digest: a plain summary of what needs attention ---------- */
  function digest(state, today, soonDays, groupName) {
    const al = alerts(state, today, soonDays), urgent = al.filter(a => a.level !== 'info'), soon = al.filter(a => a.level === 'info');
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const sec = (title, xs) => xs.length ? { title, xs } : null, parts = [sec('Needs action', urgent), sec('Coming up', soon)].filter(Boolean);
    const name = groupName || 'Hitch';
    const subject = urgent.length ? `${name}: ${urgent.length} thing${urgent.length === 1 ? '' : 's'} need${urgent.length === 1 ? 's' : ''} attention` : soon.length ? `${name}: ${soon.length} coming up` : `${name}: all clear`;
    const text = [`${name} – inventory summary for ${today}`, ''].concat(parts.length ? parts.flatMap(p => [p.title.toUpperCase()].concat(p.xs.map(a => `• ${a.title}\n  ${a.detail || ''}`.trimEnd()), [''])) : ['Nothing needs attention.', '']).join('\n');
    const html = `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#1d2a22"><h2 style="margin:0 0 .2rem">${esc(name)}</h2><div style="color:#66736b;margin-bottom:1rem">Inventory summary for ${esc(today)}</div>` +
      (parts.length ? parts.map(p => `<h3 style="margin:1rem 0 .3rem;color:${p.title === 'Needs action' ? '#b3261e' : '#1d2a22'}">${p.title}</h3>` + p.xs.map(a => `<div style="margin:.4rem 0;padding:.5rem .7rem;border-left:4px solid ${a.level === 'danger' ? '#b3261e' : a.level === 'warn' ? '#b26a00' : '#2b6cb0'};background:#f5f6f4"><b>${esc(a.title)}</b><div style="color:#66736b;font-size:.9rem">${esc(a.detail || '')}</div></div>`).join('')).join('') : '<p>Nothing needs attention. ✔</p>') + '</div>';
    return { count: al.length, urgent: urgent.length, subject, text, html };
  }

  // Overdue reminder: bookings still out past their return date that haven't been nagged about in the last `every` days.
  // reminded = { bookingId: 'YYYY-MM-DD' last reminder }. Returns null when there is nothing to send.
  function overdueReminder(state, today, reminded, every, groupName) {
    reminded = reminded || {}; every = Math.max(1, parseInt(every, 10) || 2);
    const esc = x => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const rows = state.bookings.filter(b => b.status === 'out' && b.end < today && (!reminded[b.id] || diffDays(reminded[b.id], today) >= every)).map(b => {
      const it = state.items.find(i => i.id === b.itemId); if (!it) return null;
      const left = b.qty - (b.returned || 0), late = diffDays(b.end, today);
      return { id: b.id, by: b.createdBy || '', line: `${left}× ${it.name} – ${b.borrower}${b.purpose ? ' (' + b.purpose + ')' : ''}${b.driver ? ' – ' + DRIVER.toLowerCase() + ' ' + b.driver : ''} – due back ${b.end}, ${late} day${late === 1 ? '' : 's'} late` };
    }).filter(Boolean);
    if (!rows.length) return null;
    const name = groupName || 'Hitch';
    const mail = (rs, intro) => { const n = rs.length; intro = intro || 'These have not come back yet:';
      return { subject: `${name}: ${n} overdue return${n === 1 ? '' : 's'}`,
        text: [`${name} – ${intro}`, ''].concat(rs.map(r => '• ' + r.line), ['', 'Mark them returned in the app once they are back.']).join('\n'),
        html: `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#1d2a22"><h2 style="margin:0 0 .5rem">${esc(name)}</h2><p>${esc(intro)}</p>` + rs.map(r => `<div style="margin:.4rem 0;padding:.5rem .7rem;border-left:4px solid #b3261e;background:#f5f6f4">${esc(r.line)}</div>`).join('') + '<p style="color:#66736b">Mark them returned in the app once they are back.</p></div>' }; };
    return Object.assign({ ids: rows.map(r => r.id), count: rows.length, rows, mail }, mail(rows));
  }


  /* ---------- booking-start reminders with a packing list, expiry email, usage report ---------- */
  const escH = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Bookings starting within `ahead` days that haven't been reminded yet: one email per person, group and pick-up day, listing everything to pack.
  function startReminders(state, today, sent, ahead, groupName) {
    sent = sent || {}; ahead = Math.max(0, parseInt(ahead, 10)); if (isNaN(ahead)) ahead = 1;
    const name = groupName || 'Hitch', limit = addDays(today, ahead);
    const due = state.bookings.filter(b => b.status === 'booked' && b.start >= today && b.start <= limit && !sent[b.id] && state.items.some(i => i.id === b.itemId));
    const groups = {}; for (const b of due) { const k = (b.createdBy || '') + '|' + b.borrower + '|' + b.start; (groups[k] = groups[k] || []).push(b); }
    return Object.values(groups).map(bs => {
      const b0 = bs[0], when = b0.start === today ? 'today' : b0.start === addDays(today, 1) ? 'tomorrow' : 'on ' + b0.start;
      const lines = bs.map(b => { const it = state.items.find(i => i.id === b.itemId); return { text: `${b.qty}× ${it.name}`, where: it.location || '', code: it.code || '', check: (it.checklist || '').split('\n').map(x => x.trim()).filter(Boolean) }; });
      const back = bs.reduce((m, b) => b.end > m ? b.end : m, bs[0].end), drv = bs.find(b => b.driver);
      const head = `${b0.borrower}${b0.purpose ? ' (' + b0.purpose + ')' : ''}`;
      const text = [`${name} – packing list`, '', `Pick-up ${when} (${b0.start}) for ${head}. Due back ${back}.`, drv ? `${DRIVER}: ${drv.driver}` : '', '', 'Tick off as you pack:']
        .concat(lines.map(l => `[ ] ${l.text}${l.where ? ' – ' + l.where : ''}`), ['', 'On return, check:'], lines.filter(l => l.check.length).map(l => `${l.text}: ${l.check.join('; ')}`), ['', 'Print this email and take it with you, or tick it off on your phone.'])
        .filter((x, i, a) => !(x === '' && a[i - 1] === '') ).join('\n');
      const html = `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#1d2a22"><h2 style="margin:0 0 .3rem">${escH(name)} – packing list</h2><p style="margin:.2rem 0">Pick-up <b>${escH(when)}</b> (${escH(b0.start)}) for <b>${escH(head)}</b>. Due back ${escH(back)}.${drv ? `<br>${escH(DRIVER)}: ${escH(drv.driver)}` : ''}</p>
        <table style="border-collapse:collapse;width:100%;margin:.6rem 0">${lines.map(l => `<tr><td style="border:1px solid #ccd;padding:.4rem .6rem;width:1.5rem;font-size:1.1rem">☐</td><td style="border:1px solid #ccd;padding:.4rem .6rem"><b>${escH(l.text)}</b>${l.where ? `<br><span style="color:#66736b;font-size:.85em">📍 ${escH(l.where)}</span>` : ''}</td></tr>`).join('')}</table>
        ${lines.some(l => l.check.length) ? `<p style="margin:.6rem 0 .2rem"><b>On return, check:</b></p><ul style="margin:0 0 .6rem 1.1rem;padding:0">${lines.filter(l => l.check.length).map(l => `<li>${escH(l.text)}: ${l.check.map(escH).join('; ')}</li>`).join('')}</ul>` : ''}
        <p style="color:#66736b;font-size:.85em">Print this email and take it with you, or tick it off on your phone.</p></div>`;
      return { by: b0.createdBy || '', ids: bs.map(b => b.id), subject: `${name}: pick-up ${when} – ${head}`, text, html };
    });
  }
  // Rego / insurance etc. running out, for the admins' weekly email. null when nothing is close.
  function expiryEmail(state, today, groupName) {
    const rows = alerts(state, today, 7).filter(a => a.type === 'expiry'); if (!rows.length) return null;
    const name = groupName || 'Hitch', n = rows.length, bad = rows.filter(r => r.level === 'danger').length;
    return { count: n, subject: `${name}: ${n} rego / expiry date${n === 1 ? '' : 's'} to deal with${bad ? ' (' + bad + ' urgent)' : ''}`,
      text: [`${name} – these are expiring or have expired:`, ''].concat(rows.map(r => `• ${r.title}${r.detail ? ' (' + r.detail + ')' : ''}`), ['', 'Update the date on the unit\'s page once renewed.']).join('\n'),
      html: `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#1d2a22"><h2 style="margin:0 0 .5rem">${escH(name)}</h2><p>These are expiring or have expired:</p>${rows.map(r => `<div style="margin:.4rem 0;padding:.5rem .7rem;border-left:4px solid ${r.level === 'danger' ? '#c0392b' : '#b9770e'};background:#f7f8f7"><b>${escH(r.title)}</b><br><span style="color:#66736b;font-size:.9em">${escH(r.detail || '')}</span></div>`).join('')}<p style="color:#66736b;font-size:.85em">Update the date on the unit's page once renewed.</p></div>` };
  }
  // How much each item is used over the last `days` days.
  function usageReport(state, today, days) {
    days = Math.min(730, Math.max(7, parseInt(days, 10) || 90)); const from = addDays(today, -(days - 1));
    const rows = state.items.map(it => {
      const bs = state.bookings.filter(b => b.itemId === it.id && (b.status === 'out' || b.status === 'returned') && b.end >= from && b.start <= today);
      let unitDays = 0, late = 0, last = '';
      for (const b of bs) { const a = b.start > from ? b.start : from, z = b.end < today ? b.end : today; unitDays += Math.max(0, diffDays(a, z) + 1) * b.qty;
        if ((b.status === 'returned' && b.returnedAt && b.returnedAt > b.end) || (b.status === 'out' && b.end < today)) late++; if (b.end > last) last = b.end; }
      const everUsed = state.bookings.filter(b => b.itemId === it.id && (b.status === 'out' || b.status === 'returned')).map(b => b.end).sort().pop() || '';
      const issues = (it.issues || []).filter(i => i.date >= from).length;
      return { id: it.id, name: it.name, category: it.category || '', total: it.total, bookings: bs.length, unitDays, util: Math.min(100, Math.round(unitDays / (it.total * days) * 100)), late, issues, lastUsed: everUsed };
    });
    const all = rows.reduce((a, r) => ({ b: a.b + r.bookings, l: a.l + r.late }), { b: 0, l: 0 });
    return { days, from, rows: rows.sort((a, b) => b.util - a.util || b.bookings - a.bookings || a.name.localeCompare(b.name)), bookings: all.b, late: all.l,
      idle: rows.filter(r => !r.bookings).map(r => r.name) };
  }


  /* ---------- iCal feed: one all-day event per booking name + dates + status, items listed in the description ---------- */
  const STATUS_LABEL = { booked: 'Booked', out: 'Checked out', returned: 'Returned' };
  // Bookings grouped the way people think of them: everything for one name + dates + status is a single event ("Scout hike - Checked out").
  function bookingEvents(state, keep) {
    const groups = {};
    for (const b of state.bookings) {
      if (!STATUS_LABEL[b.status]) continue;
      const it = state.items.find(i => i.id === b.itemId); if (!it || (keep && !keep(b, it))) continue;
      const key = [b.borrower, b.start, b.end, b.status].join('|'); (groups[key] = groups[key] || { key, b, borrower: b.borrower, start: b.start, end: b.end, status: b.status, label: STATUS_LABEL[b.status], title: `${b.borrower} - ${STATUS_LABEL[b.status]}`, rows: [] }).rows.push({ b, it });
    }
    return Object.values(groups).sort((a, b) => a.start.localeCompare(b.start) || a.borrower.localeCompare(b.borrower));
  }
  function icalFeed(state, o) {
    o = o || {}; const today = o.today, cats = Array.isArray(o.cats) && o.cats.length && !o.cats.includes('*') ? o.cats : null, from = addDays(today, -60);
    const ymd = d => d.replace(/-/g, '');
    const esc = t => String(t == null ? '' : t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const fold = line => { const enc = new TextEncoder(); let out = '', cur = '', n = 0; for (const ch of line) { const b = enc.encode(ch).length; if (n + b > 74) { out += cur + '\r\n '; cur = ''; n = 0; } cur += ch; n += b; } return out + cur; };
    const groups = bookingEvents(state, (b, it) => !(b.status === 'returned' && b.end < from) && (!cats || inCats(it, cats) || cats.includes((it.category || '').trim())));
    const stamp = o.stamp || (ymd(today) + 'T000000Z'), name = o.groupName || 'Hitch';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hitch//Gear bookings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:' + esc(o.label ? `${name} – ${o.label}` : name + ' – gear'), 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
    for (const g of groups) { const k = g.key;
      const b = g.b, label = STATUS_LABEL[b.status], uid = 'hb' + [...k].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7).toString(36) + '-' + ymd(b.start) + '@hitch';
      const items = g.rows.map(({ b: x, it }) => `• ${x.qty}× ${it.name}${(x.units || []).length ? ' (' + (x.units || []).map(n => '#' + n).join(', ') + ')' : ''}${x.status === 'out' && x.returned ? ` – ${x.returned} back already` : ''}${it.location ? ' – ' + it.location : ''}`);
      const who = [...new Set(g.rows.map(r => r.b.createdBy).filter(Boolean))], drv = g.rows.find(r => r.b.driver), purpose = g.rows.find(r => r.b.purpose);
      const desc = [`${b.borrower} - ${label}`, '', 'Items:'].concat(items, [''], purpose ? ['Purpose: ' + purpose.b.purpose] : [], who.length ? ['Responsible: ' + who.join(', ')] : [], drv ? [DRIVER + ': ' + drv.b.driver] : [],
        [`Dates: ${b.start} to ${b.end}`], b.status === 'out' && b.end < today ? ['⚠ Overdue'] : [], b.status === 'booked' && b.end < today ? ['⚠ Not collected'] : []).join('\n');
      lines.push('BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + ymd(b.start), 'DTEND;VALUE=DATE:' + ymd(addDays(b.end, 1)),
        'SUMMARY:' + esc(`${b.borrower} - ${label}`), 'DESCRIPTION:' + esc(desc), 'STATUS:CONFIRMED', 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  /* ---------- operations (mutate state, return {ok, error}) ---------- */
  const log = (s, msg, today) => { s.log.unshift({ t: today, msg, who: s.actor || '' }); if (s.log.length > 500) { (s.trimmed = s.trimmed || []).push(...s.log.splice(500)); } };
  const nameTaken = (s, name, exceptId) =>
    s.items.some(i => i.id !== exceptId && i.name.trim().toLowerCase() === name.trim().toLowerCase());

  // "Full, Partial, Empty": states each returned unit must be put into (optional, per item)
  function parseStates(v) {
    const arr = Array.isArray(v) ? v : String(v || '').split(/[\n,;]+/), out = [];
    for (const x of arr) { const t = String(x).trim().slice(0, 20); if (t && !out.some(o => o.toLowerCase() === t.toLowerCase())) out.push(t); }
    return out.slice(0, 8);
  }
  // Check a { state: count } answer adds up to qty. Returns { ok, sts } with only the non-zero counts.
  function readStateCounts(it, given, qty, verb) {
    const names = it.returnStates || [], sts = {}; let sum = 0; given = given || {};
    for (const nm of names) { const c = Math.max(0, parseInt(given[nm], 10) || 0); if (c) sts[nm] = c; sum += c; }
    if (sum !== qty) return { ok: false, error: `Say the state of each of the ${qty} ${verb} (${names.join(' / ')}) – ${sum} of ${qty} given.` };
    return { ok: true, sts };
  }
  // States a unit can leave in. Blank readyStates means every state is fine.
  const readyOf = it => (it.readyStates && it.readyStates.length) ? it.readyStates : (it.returnStates || []);
  // Running tally of what state the units sitting in store are in (units never recorded show as "not recorded").
  function levelsInStore(s, it, today) {
    const names = it.returnStates || [], inStore = stock(it, s.bookings, today).inStore, out = {}; let left = inStore;
    for (const nm of names) { const c = Math.min(left, Math.max(0, parseInt((it.levels || {})[nm], 10) || 0)); if (c) out[nm] = c; left -= c; }
    const ready = readyOf(it);
    return { counts: out, unrecorded: left, inStore, ready: left + names.filter(n => ready.includes(n)).reduce((a, n) => a + (out[n] || 0), 0), needAction: names.filter(n => !ready.includes(n)).reduce((a, n) => a + (out[n] || 0), 0) };
  }
  // Move units that are sitting in store from one state to another (e.g. refilled: Empty -> Full) without checking anything out.
  function moveState(s, itemId, from, to, qty, note, today) {
    const it = s.items.find(i => i.id === itemId), names = it ? (it.returnStates || []) : [];
    if (!names.length) return { ok: false, error: 'That item has no states.' };
    const find = x => names.find(n => n.toLowerCase() === String(x || '').trim().toLowerCase());
    from = from ? find(from) : ''; to = find(to); qty = parseInt(qty, 10);
    if (from === undefined) return { ok: false, error: 'Unknown state to move from.' };
    if (!to) return { ok: false, error: 'Choose the state to move them to.' };
    if (from === to) return { ok: false, error: 'They are already in that state.' };
    if (!(qty >= 1)) return { ok: false, error: 'Enter how many.' };
    const lv = levelsInStore(s, it, today), have = from ? (lv.counts[from] || 0) : lv.unrecorded;
    if (qty > have) return { ok: false, error: `Only ${have} ${it.name} ${from ? 'recorded as ' + from : 'not recorded'} in store.` };
    const levels = Object.assign({}, it.levels || {});
    if (from) levels[from] = (parseInt(levels[from], 10) || 0) - qty;
    levels[to] = (parseInt(levels[to], 10) || 0) + qty; it.levels = levels;
    const txt = `Moved ${qty}× ${it.name}: ${from || 'not recorded'} → ${to}${note ? ' (' + String(note).trim().slice(0, 80) + ')' : ''}`;
    it.history = it.history || []; it.history.unshift({ date: today, text: txt }); log(s, txt, today); return { ok: true };
  }
  function setLevels(s, itemId, levels, today) {
    const it = s.items.find(i => i.id === itemId); if (!it || !(it.returnStates || []).length) return { ok: false, error: 'That item has no states.' };
    const lv = {}; let sum = 0;
    for (const nm of it.returnStates) { const c = Math.max(0, parseInt((levels || {})[nm], 10) || 0); if (c) lv[nm] = c; sum += c; }
    const inStore = stock(it, s.bookings, today).inStore;
    if (sum > inStore) return { ok: false, error: `Only ${inStore} ${it.name} in store, but ${sum} counted.` };
    it.levels = lv; log(s, `Counted ${it.name} in store: ${Object.entries(lv).map(([k, v]) => `${v} ${k}`).join(', ') || 'none recorded'}`, today); return { ok: true };
  }
  const checklistLines = it => String((it && it.checklist) || '').split('\n').map(x => x.trim()).filter(Boolean);
  // Admins change any item, leaders only the ones they added themselves (items from before this was recorded have no addedBy).
  const NOT_YOURS = { ok: false, error: 'You can only change items you added. Ask an admin to change this one.' };
  const mayEditItem = (s, it, who = s.actor, role = s.actorRole) => !role || role === 'admin' || !!(role === 'leader' && it && it.addedBy && it.addedBy === who);
  function saveItem(s, data, today) {
    if (data.id && !mayEditItem(s, s.items.find(i => i.id === data.id))) return NOT_YOURS;
    const name = (data.name || '').trim();
    if (!name) return { ok: false, error: 'Give the item a name.' };
    if (nameTaken(s, name, data.id)) return { ok: false, error: 'An item with that name already exists.' };
    const total = parseInt(data.total, 10);
    if (!(total >= 1)) return { ok: false, error: 'Quantity must be at least 1.' };
    if ((data.kind === 'trailer' || (data.kind === 'boat' && !(data.noRego === undefined ? !!(data.id && (s.items.find(i => i.id === data.id) || {}).noRego) : data.noRego === true || data.noRego === 'on' || data.noRego === 'true'))) && total !== 1)
      return { ok: false, error: 'Each trailer or registered boat is its own item with quantity 1. Add one item per trailer (e.g. "Boat trailer A", "Boat trailer B").' };
    const required = data.checklistRequired === true || data.checklistRequired === 'on' || data.checklistMode === 'compulsory';
    if (required && !String(data.checklist || '').trim()) return { ok: false, error: 'Add at least one checklist line to make the checklist compulsory.' };
    const bought = String(data.purchased || '').trim(); // purchase date and what each one cost (both optional)
    if (bought && !/^\d{4}-\d\d-\d\d$/.test(bought)) return { ok: false, error: 'Purchase date should be a date.' };
    const vs = String(data.value == null ? '' : data.value).replace(/[$,\s]/g, ''), val = vs === '' ? null : Number(vs);
    if (val !== null && !(val >= 0 && val <= 10000000)) return { ok: false, error: 'Value should be a dollar amount, e.g. 120 or 119.95.' };
    let it = data.id && s.items.find(i => i.id === data.id);
    if (it && total < it.total) { // gear that is out must still exist when it comes back
      const outs = s.bookings.filter(b => b.itemId === it.id && b.status === 'out'), away = outs.reduce((a, b) => a + b.qty - (b.returned || 0), 0), top = Math.max(0, ...outs.flatMap(b => (b.units || []).filter(n => !(b.back || []).includes(n))));
      if (total < away) return { ok: false, error: `${away} ${it.name} ${away === 1 ? 'is' : 'are'} out right now, so the quantity can't be less than that.` };
      if (it.tracked && total < top) return { ok: false, error: `${unitName(it, top)} is out right now, so the quantity can't be less than ${top}. Return it first.` };
    }
    if (!it) { it = { id: uid(), issues: [], tasks: [], history: [], addedBy: s.actor || '' }; s.items.push(it); log(s, `Added ${name} (×${total})`, today); }
    const kind = data.kind === 'trailer' || data.kind === 'boat' ? data.kind : ''; // trailers and boats are always numbered, always need a driver, and carry a Rego expiry
    // canoes and sailing boats don't need registering, motorboats and trailers do (only boats can be marked unregistered)
    const noRego = kind === 'boat' && (data.noRego === undefined ? !!it.noRego : data.noRego === true || data.noRego === 'on' || data.noRego === 'true');
    // registered vehicles are always numbered, always need a skipper / driver and carry a Rego expiry; an unregistered boat is an ordinary item
    if (kind && !noRego) { data.tracked = true; data.needsDriver = true; data.requirements = REGO; }
    if (noRego) { data.needsDriver = false; data.requirements = []; if (data.tracked === undefined) data.tracked = !!it.tracked; }
    const tr = data.tracked === true || data.tracked === 'on';
    Object.assign(it, { kind, noRego, name, code: (data.code || '').trim(), category: catsOf(data).join(', '),
      location: (data.location || '').trim(), total, minLevel: parseInt(data.minLevel, 10) || 0,
      checklist: (data.checklist || '').trim(), checklistRequired: required, tracked: tr, returnStates: parseStates(data.returnStates), notes: (data.notes || '').trim(),
      purchased: bought, value: val === null ? null : Math.round(val * 100) / 100,
      requirements: tr ? (data.requirements === undefined ? (it.requirements || []) : parseStates(data.requirements).slice(0, 6)) : [], needsDriver: data.needsDriver === undefined ? !!it.needsDriver : data.needsDriver === true || data.needsDriver === 'on' });
    { const names = it.returnStates || [], want = parseStates(data.readyStates).map(x => names.find(n => n.toLowerCase() === x.toLowerCase())).filter(Boolean); // blank = every state is ready
      it.readyStates = want.length >= names.length ? [] : want; }
    if (data.bundle) { it.bundle = String(data.bundle).trim().replace(/\s+/g, ' ').slice(0, 40); migrateBundles(s); } // old-style input
    if (Array.isArray(data.needs)) setNeeds(s, it, data.needs);
    if (Array.isArray(data.units)) for (let k = 0; k < Math.min(it.total, data.units.length); k++) { // rego number, VIN and expiry typed on the same form
      const r = saveUnit(s, it.id, k + 1, Object.assign({ note: ((it.units || {})[k + 1] || {}).note }, data.units[k]), today); if (!r.ok) return r;
    }
    return { ok: true, item: it };
  }
  // What the equipment cost: per-item value x quantity owned. Items with no value entered are counted separately.
  const itemWorth = it => (typeof it.value === 'number' ? Math.round(it.value * it.total * 100) / 100 : 0);
  const totalValue = s => ({ total: Math.round(s.items.reduce((n, i) => n + itemWorth(i), 0) * 100) / 100, missing: s.items.filter(i => typeof i.value !== 'number').length });
  /* ---------- standard kits: a named list of items and quantities that can be added to a booking in one go ---------- */
  function saveKit(s, d, today) {
    s.kits = s.kits || []; const name = cleanName(d.name);
    if (!name) return { ok: false, error: 'Give the kit a name.' };
    if (s.kits.some(k => k.id !== d.id && k.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'A kit with that name already exists.' };
    const lines = [];
    for (const l of d.lines || []) {
      const it = s.items.find(i => i.id === l.itemId), qty = parseInt(l.qty, 10);
      if (!it || !(qty > 0) || lines.some(x => x.itemId === it.id)) continue;
      if (qty > it.total) return { ok: false, error: `${it.name}: the group only owns ${it.total}.` };
      lines.push({ itemId: it.id, qty });
    }
    if (!lines.length) return { ok: false, error: 'Put at least one item in the kit.' };
    let k = d.id && s.kits.find(x => x.id === d.id);
    if (!k) { k = { id: uid() }; s.kits.push(k); log(s, `Added kit ${name}`, today); } else log(s, `Edited kit ${name}`, today);
    k.name = name; k.note = String(d.note || '').trim().slice(0, 200); k.lines = lines; return { ok: true, id: k.id };
  }
  function deleteKit(s, id, today) {
    const k = (s.kits || []).find(x => x.id === id); if (!k) return { ok: false, error: 'Not found' };
    s.kits = s.kits.filter(x => x.id !== id); log(s, `Removed kit ${k.name}`, today); return { ok: true };
  }
  function deleteItem(s, id, today) {
    const it = s.items.find(i => i.id === id); if (!it) return { ok: false, error: 'Not found' };
    if (s.bookings.some(b => b.itemId === id && (b.status === 'booked' || b.status === 'out')))
      return { ok: false, error: 'This item has active bookings. Return or cancel them first.' };
    s.items = s.items.filter(i => i.id !== id);
    s.items.forEach(i => { if (i.needs) i.needs = i.needs.filter(n => n.itemId !== id); });
    (s.kits || []).forEach(k => { k.lines = k.lines.filter(l => l.itemId !== id); }); s.kits = (s.kits || []).filter(k => k.lines.length); // items leaving a kit; empty kits go
    const gone = s.bookings.filter(b => b.itemId === id);
    s.bookings = s.bookings.filter(b => b.itemId !== id);
    log(s, `Deleted ${it.name}`, today); return { ok: true, removed: { item: it, bookings: gone } };
  }
  // Undo deleting an item (admin): puts the item and its booking history back. Kit lines and "also book" links to it are not restored.
  function restoreItem(s, d, today) {
    const it = d && d.item; if (!it || !it.id || typeof it.name !== 'string') return { ok: false, error: 'Nothing to restore.' };
    if (s.items.some(i => i.id === it.id || i.name.trim().toLowerCase() === it.name.trim().toLowerCase())) return { ok: false, error: 'That item has already been restored or re-added.' };
    s.items.push(it); (Array.isArray(d.bookings) ? d.bookings : []).filter(b => b && b.itemId === it.id && !s.bookings.some(x => x.id === b.id)).forEach(b => s.bookings.push(b));
    log(s, `Restored ${it.name}`, today); return { ok: true };
  }
  /* ---------- stocktake: a date nobody can book over, and a count of what's really there ---------- */
  // Why these dates can't be booked ('' if they can). was = the booking being changed: one that already ran over the stocktake may stay.
  function stocktakeBlock(s, start, end, was) {
    const hit = (k, a, b) => a <= k.end && b >= k.start;
    const k = (s.stocktakes || []).find(x => !x.done && hit(x, start, end) && !(was && hit(x, was.start, was.end)));
    return k ? `There is a stocktake ${k.start === k.end ? 'on ' + k.start : 'from ' + k.start + ' to ' + k.end}, so gear can't be booked then.` : '';
  }
  const stocktakeOverlaps = (s, k) => s.bookings.filter(b => (b.status === 'out' || b.status === 'booked') && b.start <= k.end && b.end >= k.start);
  function saveStocktake(s, d, today) {
    d = d || {}; const day = /^\d{4}-\d\d-\d\d$/, start = String(d.start || ''), end = String(d.end || d.start || ''), list = s.stocktakes = s.stocktakes || [];
    if (!day.test(start) || !day.test(end)) return { ok: false, error: 'Choose the date of the stocktake.' };
    if (end < start) return { ok: false, error: 'End date is before the start date.' };
    if (diffDays(start, end) > 30) return { ok: false, error: 'A stocktake can block up to a month.' };
    let k = d.id && list.find(x => x.id === d.id);
    if (d.id && (!k || k.done)) return { ok: false, error: 'That stocktake is finished or no longer exists.' };
    if (end < today) return { ok: false, error: 'That date has already passed.' };
    if (list.some(x => x !== k && !x.done && x.start <= end && x.end >= start)) return { ok: false, error: 'There is already a stocktake on those dates.' };
    if (!k) { k = { id: uid(), counts: {} }; list.push(k); }
    Object.assign(k, { start, end, note: String(d.note || '').trim().slice(0, 200) });
    log(s, `Stocktake planned for ${start}${end !== start ? ' → ' + end : ''}: no new bookings then`, today); return { ok: true, id: k.id, overlaps: stocktakeOverlaps(s, k).length };
  }
  function deleteStocktake(s, id, today) {
    const k = (s.stocktakes || []).find(x => x.id === id); if (!k || k.done) return { ok: false, error: 'Not found' };
    s.stocktakes = s.stocktakes.filter(x => x !== k); log(s, `Stocktake for ${k.start} called off`, today); return { ok: true };
  }
  // The stocktake being counted now: the earliest unfinished one that has started.
  const openStocktake = (s, today) => (s.stocktakes || []).filter(k => !k.done && k.start <= today).sort((a, b) => a.start.localeCompare(b.start))[0] || null;
  // entries: { itemId, qty } counts loose gear; { itemId, n, off } ticks (or unticks) one numbered unit; { itemId, none } = none of the numbered ones are here;
  // { itemId, clear } = not counted after all. loc = where it was found, if known. Each entry stands alone, so several people can count at once.
  function countStock(s, id, entries, today) {
    const k = (s.stocktakes || []).find(x => x.id === id);
    if (!k || k.done) return { ok: false, error: 'That stocktake is finished or no longer exists.' };
    if (k.start > today) return { ok: false, error: `Counting opens on ${k.start}.` };
    entries = Array.isArray(entries) ? entries.slice(0, 300) : []; if (!entries.length) return { ok: false, error: 'Nothing to count.' };
    const next = clone(k.counts || {});
    for (const e of entries) {
      const it = s.items.find(i => i.id === (e || {}).itemId); if (!it) return { ok: false, error: 'That item no longer exists.' };
      if (e.clear) { delete next[it.id]; continue; }
      const c = next[it.id] || {}, loc = String(e.loc || '').trim().slice(0, 60);
      if (it.tracked) {
        c.units = c.units || [];
        if (e.none) c.units = [];
        else {
          const n = parseInt(e.n, 10); if (!unitOk(it, n)) return { ok: false, error: `${it.name} has no #${e.n}.` };
          c.units = c.units.filter(x => x !== n); if (!e.off) c.units = c.units.concat(n).sort((x, y) => x - y);
          c.at = Object.assign({}, c.at); delete c.at[n]; if (!e.off && loc) c.at[n] = loc;
        }
      } else {
        const q = parseInt(e.qty, 10); if (!(q >= 0 && q <= 100000)) return { ok: false, error: `${it.name}: enter how many are there.` };
        c.qty = q; if (loc) c.at = { 0: loc }; else delete c.at;
      }
      c.by = s.actor || ''; c.on = today; next[it.id] = c;
    }
    k.counts = next; return { ok: true };
  }
  // Compare the count with what should be on the shelf. Gear that is out on a booking isn't missing.
  function stocktakeReport(s, id, today) {
    const k = (s.stocktakes || []).find(x => x.id === id); if (!k) return null;
    const rows = s.items.map(it => {
      const c = (k.counts || {})[it.id], out = s.bookings.filter(b => b.itemId === it.id && b.status === 'out').reduce((a, b) => a + b.qty - (b.returned || 0), 0);
      const expected = Math.max(0, it.total - out), r = { id: it.id, name: it.name, location: it.location || '', total: it.total, out, expected, counted: null, missing: 0, extra: 0, missingUnits: [], outButHere: [], misplaced: [] };
      if (!c || (it.tracked ? !c.units : c.qty === undefined)) return r;
      if (it.tracked) {
        const seen = c.units.filter(n => n <= it.total), held = n => !!unitInfo(s, it, n).held;
        r.counted = seen.length; r.outButHere = seen.filter(held);
        const gone = []; for (let n = 1; n <= it.total; n++) if (!seen.includes(n) && !held(n)) gone.push(n);
        r.missing = Math.max(0, expected - (seen.length - r.outButHere.length)); // some may be out on a booking where nobody noted the numbers
        r.missingUnits = r.missing ? gone : [];
      } else { r.counted = c.qty; r.missing = Math.max(0, expected - c.qty); r.extra = Math.max(0, c.qty - expected); }
      for (const [n, loc] of Object.entries(c.at || {})) if (it.location && loc.toLowerCase() !== it.location.toLowerCase()) r.misplaced.push({ n: +n, loc });
      return r;
    });
    const done = rows.filter(r => r.counted !== null);
    return { rows, counted: done.length, left: rows.filter(r => r.counted === null), problems: done.filter(r => r.missing || r.extra || r.outButHere.length || r.misplaced.length) };
  }
  // Finish: keep a summary, remember when each thing was last seen, and (for the item ids in fix) correct the records:
  // loose gear gets the quantity that was counted, numbered units that weren't found go out of service as missing.
  function finishStocktake(s, id, fix, today) {
    const k = (s.stocktakes || []).find(x => x.id === id); if (!k || k.done) return { ok: false, error: 'That stocktake is finished or no longer exists.' };
    const rep = stocktakeReport(s, id, today); if (!rep.counted) return { ok: false, error: 'Nothing has been counted yet.' };
    fix = new Set(Array.isArray(fix) ? fix : []); const lines = [];
    for (const r of rep.problems) {
      const it = s.items.find(i => i.id === r.id), bits = []; let fixed = '';
      if (r.missing) bits.push(`${r.missing} missing${r.missingUnits.length ? ` (${r.missing < r.missingUnits.length ? 'from ' : ''}${r.missingUnits.map(n => '#' + n).join(', ')})` : ''}`);
      if (r.extra) bits.push(`${r.extra} more than expected`);
      if (r.outButHere.length) bits.push(`${r.outButHere.map(n => '#' + n).join(', ')} here but still marked as out`);
      if (r.misplaced.length) bits.push(`found somewhere else: ${r.misplaced.map(m => (m.n ? '#' + m.n + ' ' : '') + 'in ' + m.loc).join(', ')}`);
      if (fix.has(it.id) && it.tracked && r.missing && r.missing === r.missingUnits.length) {
        const add = r.missingUnits.filter(n => !unitInfo(s, it, n).blocking.length);
        add.forEach(n => it.issues.push({ id: uid(), qty: 1, unit: n, note: 'Missing at stocktake', date: today, resolved: false, functional: false, by: s.actor || '' }));
        fixed = 'marked as missing';
      } else if (fix.has(it.id) && !it.tracked && (r.missing || r.extra) && r.counted + r.out >= 1) {
        fixed = `quantity changed from ${it.total} to ${r.counted + r.out}`; it.total = r.counted + r.out;
      }
      lines.push({ name: it.name, location: r.location, expected: r.expected, counted: r.counted, note: bits.join('; '), fixed });
    }
    for (const it of s.items) { const c = (k.counts || {})[it.id]; if (!c) continue;
      if (it.tracked) { if ((c.units || []).length) { it.seen = Object.assign({}, it.seen); c.units.forEach(n => { it.seen[n] = c.on; }); } } else if (c.qty > 0) it.seen = { 0: c.on }; }
    k.done = today; k.by = s.actor || ''; k.summary = { items: s.items.length, counted: rep.counted, left: rep.left.map(r => r.name).slice(0, 300), lines: lines.slice(0, 300) }; delete k.counts;
    const old = s.stocktakes.filter(x => x.done).slice(0, -10); s.stocktakes = s.stocktakes.filter(x => !old.includes(x)); // the last ten are kept
    log(s, `Stocktake finished: ${rep.counted} of ${s.items.length} items counted, ${lines.length} to look at`, today); return { ok: true, id: k.id, problems: lines.length };
  }

  function createBookingRaw(s, d, today) {
    const it = s.items.find(i => i.id === d.itemId);
    if (!it) return { ok: false, error: 'Choose an item.' };
    const qty = parseInt(d.qty, 10);
    if (!(qty >= 1)) return { ok: false, error: 'Quantity must be at least 1.' };
    if (!d.start || !d.end) return { ok: false, error: 'Choose start and end dates.' };
    if (d.end < d.start) return { ok: false, error: 'End date is before the start date.' };
    let borrower = (d.borrower || '').trim(), assign = null;
    if (d.assign && d.assign.type && d.assign.type !== 'other') {
      const a = d.assign;
      assign = { type: a.type };
      if (a.type === 'patrol') assign.patrolId = a.patrolId;
      else if (a.type === 'event') assign.eventId = a.eventId;
      else if (a.type === 'eventPatrol') { assign.eventId = a.eventId; assign.epId = a.epId; }
      else return { ok: false, error: 'Choose who it is for.' };
      borrower = labelFor(s, assign);
      if (!borrower) return { ok: false, error: 'That patrol or event no longer exists.' };
    }
    if (!borrower) return { ok: false, error: 'Who is borrowing it?' };
    { const k = stocktakeBlock(s, d.start, d.end); if (k) return { ok: false, error: k }; }
    const driver = String(d.driver || '').trim().slice(0, 60);
    if (it.needsDriver && !driver) return { ok: false, error: `${it.name} needs a named ${DRIVER.toLowerCase()}.` };
    const av = available(it, s.bookings, d.start, d.end, today);
    if (qty > av) return { ok: false, error: `Only ${Math.max(av, 0)} of ${it.name} available for those dates.` };
    if (d.checkOut) { // book and hand over in one go
      if (d.start > today) return { ok: false, error: "Check out now only works when the booking starts today or earlier. Untick it, or change the start date." };
      const st = stock(it, s.bookings, today);
      if (st.inStore < qty) return { ok: false, error: `Only ${st.inStore} ${it.name} in store right now (others are out or need repair), so it can't be checked out.` };
      if ((it.returnStates || []).length) { const r = readStateCounts(it, d.states, qty, 'being taken'); if (!r.ok) return r; const pr = pickupProblem(s, it, r.sts, today); if (pr) return { ok: false, error: pr }; }
    }
    const b = { id: uid(), itemId: it.id, qty, start: d.start, end: d.end, borrower, assign,
      purpose: (d.purpose || '').trim(), status: 'booked', returned: 0, created: today, createdBy: s.actor || '' };
    if (it.needsDriver) b.driver = driver;
    s.bookings.push(b);
    log(s, `Booked ${qty}× ${it.name} for ${b.borrower} (${b.start} → ${b.end})`, today);
    if (d.checkOut) { const r = checkOut(s, b.id, d.states || null, today); if (!r.ok) { s.bookings.pop(); return r; } }
    return { ok: true, booking: b };
  }
  /* ---------- patrols & events ---------- */
  // Patrols are standing groups. Events can have their own patrols ("event patrols"), each with members.
  const ensure = s => { s.patrols = s.patrols || []; s.events = s.events || []; return s; };
  function parseMembers(m) {
    const arr = Array.isArray(m) ? m : String(m || '').split(/[\n,]+/), out = [];
    for (const x of arr) { const t = String(x).trim().slice(0, 60); if (t && !out.some(o => o.toLowerCase() === t.toLowerCase())) out.push(t); }
    return out.slice(0, 40);
  }
  function labelFor(s, a) {
    ensure(s);
    if (!a) return '';
    if (a.type === 'patrol') { const p = s.patrols.find(x => x.id === a.patrolId); return p ? p.name : ''; }
    const e = s.events.find(x => x.id === a.eventId); if (!e) return '';
    if (a.type === 'event') return e.name;
    const ep = (e.patrols || []).find(x => x.id === a.epId);
    return ep ? e.name + ' – ' + ep.name : '';
  }
  function refreshLabels(s) {
    for (const b of s.bookings) if (b.assign) { const l = labelFor(s, b.assign); if (l) b.borrower = l; }
  }
  const activeFor = (s, f) => s.bookings.some(b => (b.status === 'booked' || b.status === 'out') && b.assign && f(b.assign));
  const cleanName = n => String(n || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  function savePatrol(s, d, today) {
    ensure(s); const name = cleanName(d.name);
    if (!name) return { ok: false, error: 'Give the patrol a name.' };
    if (s.patrols.some(p => p.id !== d.id && p.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'A patrol with that name already exists.' };
    let p = d.id && s.patrols.find(x => x.id === d.id);
    if (!p) { p = { id: uid() }; s.patrols.push(p); log(s, `Added patrol ${name}`, today); }
    p.name = name; p.members = parseMembers(d.members); refreshLabels(s);
    return { ok: true, id: p.id };
  }
  function deletePatrol(s, id, today) {
    ensure(s); const p = s.patrols.find(x => x.id === id); if (!p) return { ok: false, error: 'Not found' };
    if (activeFor(s, a => a.patrolId === id)) return { ok: false, error: 'This patrol has items booked or out. Return or cancel those first.' };
    s.patrols = s.patrols.filter(x => x.id !== id); log(s, `Removed patrol ${p.name}`, today); return { ok: true };
  }
  function saveEvent(s, d, today) {
    ensure(s); const name = cleanName(d.name);
    if (!name) return { ok: false, error: 'Give the event a name.' };
    if (s.events.some(e => e.id !== d.id && e.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'An event with that name already exists.' };
    const start = d.start || '', end = d.end || '';
    if (start && end && end < start) return { ok: false, error: 'End date is before the start date.' };
    let e = d.id && s.events.find(x => x.id === d.id);
    if (!e) { e = { id: uid(), patrols: [] }; s.events.push(e); log(s, `Added event ${name}`, today); }
    e.name = name; e.start = start; e.end = end || start; refreshLabels(s);
    return { ok: true, id: e.id };
  }
  function deleteEvent(s, id, today) {
    ensure(s); const e = s.events.find(x => x.id === id); if (!e) return { ok: false, error: 'Not found' };
    if (activeFor(s, a => a.eventId === id)) return { ok: false, error: 'This event has items booked or out. Return or cancel those first.' };
    s.events = s.events.filter(x => x.id !== id); log(s, `Removed event ${e.name}`, today); return { ok: true };
  }
  function saveEventPatrol(s, d, today) {
    ensure(s); const e = s.events.find(x => x.id === d.eventId); if (!e) return { ok: false, error: 'Choose an event.' };
    const name = cleanName(d.name);
    if (!name) return { ok: false, error: 'Give the patrol a name.' };
    e.patrols = e.patrols || [];
    if (e.patrols.some(p => p.id !== d.id && p.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'This event already has a patrol with that name.' };
    let p = d.id && e.patrols.find(x => x.id === d.id);
    if (!p) { p = { id: uid() }; e.patrols.push(p); log(s, `Added patrol ${name} to ${e.name}`, today); }
    p.name = name; p.members = parseMembers(d.members); refreshLabels(s);
    return { ok: true, id: p.id };
  }
  function deleteEventPatrol(s, eventId, id, today) {
    ensure(s); const e = s.events.find(x => x.id === eventId); const p = e && (e.patrols || []).find(x => x.id === id);
    if (!p) return { ok: false, error: 'Not found' };
    if (activeFor(s, a => a.epId === id)) return { ok: false, error: 'This patrol has items booked or out. Return or cancel those first.' };
    e.patrols = e.patrols.filter(x => x.id !== id); log(s, `Removed patrol ${p.name} from ${e.name}`, today); return { ok: true };
  }
  // Move the return date of everything still booked or out for an event (the event itself and its patrols).
  // Extending is checked against other bookings' stock; if anything can't move, nothing does.
  function moveEventReturn(s, eventId, newEnd, today) {
    ensure(s); const e = s.events.find(x => x.id === eventId);
    if (!e) return { ok: false, error: 'Event not found.' };
    if (!/^\d{4}-\d\d-\d\d$/.test(newEnd || '')) return { ok: false, error: 'Choose the new return date.' };
    const bs = s.bookings.filter(b => (b.status === 'booked' || b.status === 'out') && b.assign && b.assign.eventId === eventId);
    const moved = s.bookings.map(b => bs.includes(b) ? Object.assign({}, b, { end: newEnd }) : b); // check against all of them at the new date, not one at a time
    for (const b of bs) {
      const it = s.items.find(i => i.id === b.itemId), label = `${it ? it.name : 'Item'} for ${b.borrower}`;
      if (newEnd < b.start) return { ok: false, error: `${label}: the new return date is before it starts (${b.start}).` };
      { const k = stocktakeBlock(s, b.start, newEnd, b); if (k) return { ok: false, error: `${label}: ${k}` }; }
      if (newEnd > b.end && it) {
        const need = b.status === 'out' ? b.qty - (b.returned || 0) : b.qty;
        for (const n of (b.units || []).filter(u => !(b.back || []).includes(u))) { const ex = expiredReqs(it, n, newEnd); if (ex.length) return { ok: false, error: `${unitName(it, n)}: ${ex[0].name} runs out on ${ex[0].date}, before ${newEnd}. Renew it first, or choose an earlier date.` }; }
        const av = available(it, moved, b.start, newEnd, today, b.id);
        if (av < need) return { ok: false, error: `${label}: not enough ${it.name} free until ${newEnd} (only ${Math.max(av, 0)} left, ${need} needed).` };
      }
    }
    for (const b of bs) b.end = newEnd;
    e.end = newEnd;
    if (e.start && e.end < e.start) e.start = e.end;
    log(s, `Moved return date for ${e.name} to ${newEnd} (${bs.length} booking${bs.length === 1 ? '' : 's'})`, today);
    return { ok: true, count: bs.length };
  }
  function membersFor(s, a) {
    ensure(s); if (!a) return [];
    if (a.type === 'patrol') { const p = s.patrols.find(x => x.id === a.patrolId); return p ? p.members || [] : []; }
    if (a.type === 'eventPatrol') { const e = s.events.find(x => x.id === a.eventId); const p = e && (e.patrols || []).find(x => x.id === a.epId); return p ? p.members || [] : []; }
    return [];
  }

  /* ---------- "also book": booking an item automatically books the items it needs ----------
     item.needs = [{ itemId, per }] means "every 1 of this item needs `per` of that item".
     It only goes one way (a stove needs a gas bottle; a bottle can still be booked alone) unless
     the link is made both ways (sleeping bag <-> liner). */
  const needsOf = (s, it) => ((it && it.needs) || []).map(n => ({ item: s.items.find(i => i.id === n.itemId), per: n.per || 1 })).filter(n => n.item);
  // Old data used shared bundle names; turn them into two-way links once.
  function migrateBundles(s) {
    const groups = {};
    s.items.forEach(i => { const k = String(i.bundle || '').trim().toLowerCase(); if (k) (groups[k] = groups[k] || []).push(i); });
    let changed = false;
    for (const g of Object.values(groups)) if (g.length > 1) for (const a of g) { // a lone name is kept until a partner turns up
      delete a.bundle; changed = true;
      for (const b of g) if (a !== b) { a.needs = a.needs || []; if (!a.needs.some(n => n.itemId === b.id)) a.needs.push({ itemId: b.id, per: 1 }); }
    }
    return changed;
  }
  function setNeeds(s, it, list) {
    const out = [], prev = (it.needs || []).map(n => n.itemId);
    for (const n of list.slice(0, 20)) {
      const o = s.items.find(i => i.id === n.itemId), per = Math.min(50, Math.max(1, parseInt(n.per, 10) || 1));
      if (!o || o.id === it.id || out.some(x => x.itemId === o.id)) continue;
      out.push({ itemId: o.id, per });
      o.needs = o.needs || [];
      const back = o.needs.findIndex(x => x.itemId === it.id);
      if (n.both === true || n.both === 'on') { if (back < 0) o.needs.push({ itemId: it.id, per: 1 }); }
      else if (back >= 0 && prev.includes(o.id) && o.needs[back].per === 1) o.needs.splice(back, 1); // "both ways" was switched off for an existing link
    }
    it.needs = out;
  }
  // Everything that booking `qty` of `it` brings along, e.g. [{ item, qty }]. null if the links loop and keep growing.
  function companions(s, it, qty) {
    const eff = { [it.id]: qty }, queue = [it]; let guard = 0;
    while (queue.length) {
      if (++guard > 300) return null;
      const x = queue.shift();
      for (const n of needsOf(s, x)) {
        const r = eff[x.id] * n.per;
        if (n.item.id === it.id) { if (r > qty) return null; continue; }
        if ((eff[n.item.id] || 0) < r) { eff[n.item.id] = r; queue.push(n.item); }
      }
    }
    return Object.keys(eff).filter(id => id !== it.id).map(id => ({ item: s.items.find(i => i.id === id), qty: eff[id] }));
  }
  // How many of `it` can be booked for these dates, counting the stock its companions need too.
  // excl = { itemId: bookingId } for bookings to ignore (the one being edited).
  function maxBookable(s, it, start, end, today, excl) {
    excl = excl || {};
    const comp = companions(s, it, 1); if (!comp) return { max: 0, parts: [] };
    const parts = [{ item: it, per: 1 }].concat(comp.map(c => ({ item: c.item, per: c.qty })));
    parts.forEach(p => { p.free = Math.max(0, available(p.item, s.bookings, start, end, today, excl[p.item.id])); p.can = Math.floor(p.free / p.per); });
    return { max: Math.min(...parts.map(p => p.can)), parts };
  }
  // A single booking for an item that needs others books those too.
  function createBooking(s, d, today) {
    const it = s.items.find(i => i.id === d.itemId), qty = parseInt(d.qty, 10);
    if (d.repeat) return createBookings(s, Object.assign({}, d, { lines: [{ itemId: d.itemId, qty: d.qty, states: d.states }] }), today);
    if (!it || !needsOf(s, it).length || !(qty >= 1)) return createBookingRaw(s, d, today);
    const r = createBookings(s, Object.assign({}, d, { lines: [{ itemId: it.id, qty, states: d.states }] }), today);
    return r.ok ? { ok: true, booking: r.bookings.find(b => b.itemId === it.id), bookings: r.bookings } : r;
  }

  // Book several items at once for the same who/when. All-or-nothing: if any line can't be
  // satisfied nothing is booked. d = { assign|borrower, start, end, purpose, lines: [{itemId, qty}] }
  // Work out what a set of booking lines brings along: { explicit: lines as chosen, extra: [{ itemId, qty, root, rootQty }] }.
  // Everything a line needs is its own extra booking, so two items that both need gas bottles each add their own.
  function planLines(s, linesIn) {
    const lines = [];
    for (const l of (linesIn || []).slice(0, 80)) {
      const q = parseInt(l.qty, 10); if (!(q >= 1)) continue;
      const ex = lines.find(x => x.itemId === l.itemId);
      if (ex) { ex.qty += q; if (l.states) { ex.states = ex.states || {}; Object.entries(l.states).forEach(([k, v]) => { ex.states[k] = (parseInt(ex.states[k], 10) || 0) + (parseInt(v, 10) || 0); }); } } else lines.push({ itemId: l.itemId, qty: q, states: l.states });
    }
    if (!lines.length) return { ok: false, error: 'Choose at least one item.' };
    const explicit = lines.map(l => Object.assign({}, l)), extra = [], need = {};
    for (const l of explicit) {
      const it = s.items.find(i => i.id === l.itemId); if (!it) continue;
      const comp = companions(s, it, l.qty);
      if (!comp) return { ok: false, error: `${it.name}: its "also book" links go round in a circle. Fix them on the item.` };
      for (const c of comp) {
        if (explicit.some(x => x.itemId === c.item.id)) { const n = need[c.item.id] = need[c.item.id] || { qty: 0, by: [] }; n.qty += c.qty; n.by.push(it.name); }
        else extra.push({ itemId: c.item.id, qty: c.qty, root: l, rootQty: l.qty });
      }
    }
    for (const [id, n] of Object.entries(need)) { // items you chose yourself must cover what the others need
      const ex = explicit.find(x => x.itemId === id);
      if (ex.qty < n.qty) { const it = s.items.find(i => i.id === id); return { ok: false, error: `${n.by.join(' and ')} need${n.by.length === 1 ? 's' : ''} ${n.qty}× ${it.name} booked with ${n.by.length === 1 ? 'it' : 'them'}, but only ${ex.qty} chosen.` }; }
    }
    return { ok: true, explicit, extra };
  }
  // Book several items at once for the same who/when. All-or-nothing: if any line can't be
  // satisfied nothing is booked. d = { assign|borrower, start, end, purpose, lines: [{itemId, qty, states}], extraStates: { 'rootItemId>itemId': states } }
  // d.repeat = { every: 7 | 14 | 28 (days), until: last date one may start, skip: leave out dates that aren't free }
  const EVERY = { 7: 'every week', 14: 'every 2 weeks', 28: 'every 4 weeks' };
  function repeatDates(start, end, rep) {
    const every = parseInt((rep || {}).every, 10), until = String((rep || {}).until || ''), day = /^\d{4}-\d\d-\d\d$/;
    if (!EVERY[every]) return { ok: false, error: 'Choose how often it repeats.' };
    if (!day.test(start || '') || !day.test(end || '')) return { ok: false, error: 'Choose start and end dates.' };
    if (end < start) return { ok: false, error: 'End date is before the start date.' };
    if (!day.test(until)) return { ok: false, error: 'Choose the date the repeats stop.' };
    if (until > addDays(start, 366)) return { ok: false, error: 'Repeats can run for up to a year.' };
    if (diffDays(start, end) >= every) return { ok: false, error: `Each booking has to finish before the next one starts, so it can be at most ${every} days long.` };
    const dates = []; for (let k = 0; addDays(start, k * every) <= until; k++) dates.push({ start: addDays(start, k * every), end: addDays(end, k * every) });
    return dates.length > 1 ? { ok: true, dates, every } : { ok: false, error: `Nothing would repeat: the next one would start on ${addDays(start, every)}, after the date the repeats stop.` };
  }
  function createRepeat(s, d, today) {
    if (d.assign && (d.assign.type === 'event' || d.assign.type === 'eventPatrol')) return { ok: false, error: 'Repeats are for patrols and people. An event has its own dates.' };
    const rd = repeatDates(d.start, d.end, d.repeat); if (!rd.ok) return rd;
    const plan = planLines(s, d.lines); if (!plan.ok) return plan;
    if (plan.explicit.concat(plan.extra).length * rd.dates.length > 500) return { ok: false, error: 'That is too many bookings in one go. Choose an earlier stop date, or fewer items.' };
    // Each date is tried on a small copy holding only the gear involved, so a year of repeats stays quick.
    const ids = new Set(plan.explicit.concat(plan.extra).map(l => l.itemId));
    const mini = { items: s.items.filter(i => ids.has(i.id)), bookings: s.bookings.filter(b => ids.has(b.itemId) && (b.status === 'booked' || b.status === 'out')), patrols: s.patrols, events: s.events, stocktakes: s.stocktakes, settings: s.settings, log: [], actor: s.actor, actorRole: s.actorRole };
    const at = (x, first) => Object.assign({}, d, x, { repeat: null, checkOut: first && d.checkOut });
    const good = [], bad = [];
    rd.dates.forEach((x, k) => { const r = createBookings(clone(mini), at(x, !k), today); if (r.ok) good.push(x); else bad.push(Object.assign({ error: r.error }, x)); });
    if (!good.length || (d.checkOut && bad.length && bad[0].start === d.start)) return { ok: false, error: bad[0].error };
    const short = x => parse(x.start).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
    if (bad.length && !d.repeat.skip) return { ok: false, error: `${bad.length} of the ${rd.dates.length} dates can't be booked: ${bad.slice(0, 6).map(short).join(', ')}${bad.length > 6 ? '…' : ''} (${bad[0].error.replace(/\.$/, '')}). Tick "Skip dates that aren't free" to book the rest.` };
    const series = uid(), out = [], keep = s.log; let n = 0;
    s.log = []; // one line in the activity log, not one for every date
    for (const x of good) { const r = createBookings(x.start === d.start ? s : Object.assign(mini, { bookings: [] }), at(x, x.start === d.start), today); if (x.start !== d.start) s.bookings.push(...r.bookings); r.bookings.forEach(b => { b.series = series; b.every = rd.every; }); out.push(...r.bookings); n++; }
    s.log = keep;
    log(s, `Booked ${plan.explicit.map(l => `${l.qty}× ${s.items.find(i => i.id === l.itemId).name}`).join(', ')} for ${out[0].borrower}, ${EVERY[rd.every]}, ${n} times (${good[0].start} → ${good[n - 1].end})${d.checkOut ? '; the first is checked out' : ''}`, today);
    return { ok: true, count: out.length, bookings: out, dates: n, skipped: bad.map(x => x.start) };
  }
  // Cancel this booking and every later one in the same repeat (only the ones not collected yet, and only your own unless you're an admin).
  function cancelSeries(s, id, today) {
    const b = s.bookings.find(x => x.id === id), mine = x => !s.actorRole || s.actorRole === 'admin' || (x.createdBy && x.createdBy === s.actor);
    if (!b || !b.series || b.status !== 'booked') return { ok: false, error: 'Only repeating bookings not yet collected can be cancelled this way.' };
    if (!mine(b)) return { ok: false, error: 'You can only cancel bookings you made. Ask an admin to cancel this one.' };
    const all = s.bookings.filter(x => x.series === b.series && x.status === 'booked' && x.start >= b.start && mine(x));
    all.forEach(x => { x.status = 'cancelled'; x.cancelledOn = today; });
    log(s, `Cancelled ${all.length} repeat booking${all.length === 1 ? '' : 's'} for ${b.borrower} from ${b.start}`, today); return { ok: true, count: all.length, ids: all.map(x => x.id) };
  }
  function createBookings(s, d, today) {
    if (d.repeat) return createRepeat(s, d, today);
    const plan = planLines(s, d.lines); if (!plan.ok) return plan;
    const { explicit, extra } = plan, all = explicit.concat(extra);
    for (const e of extra) e.states = (d.extraStates || {})[e.root.itemId + '>' + e.itemId];
    const make = (st, l) => createBookingRaw(st, { itemId: l.itemId, qty: l.qty, states: l.states, start: d.start, end: d.end, borrower: d.borrower, assign: d.assign, purpose: d.purpose, driver: d.driver, checkOut: d.checkOut }, today);
    const trial = JSON.parse(JSON.stringify(s));
    for (const l of all) {
      const r = make(trial, l);
      if (!r.ok) { const it = s.items.find(i => i.id === l.itemId); return { ok: false, error: (it ? it.name + ': ' : '') + r.error }; }
    }
    const made = new Map(all.map(l => [l, make(s, l).booking]));
    const bookings = Array.from(made.values()), groupOf = new Map(); // an item and what it brought along are cancelled together
    for (const e of extra) {
      const rootB = made.get(e.root), b = made.get(e);
      if (!groupOf.has(e.root)) { const id = uid(); groupOf.set(e.root, id); rootB.bundleGroup = id; rootB.ratio = 1; }
      b.bundleGroup = groupOf.get(e.root); b.ratio = e.qty / e.rootQty;
    }
    return { ok: true, count: bookings.length, bookings };
  }
  // Hand a booking over: whoever is responsible for getting it back. Admins, or the person currently responsible. Bundle partners go too.
  function setResponsible(s, id, name, today) {
    const b = s.bookings.find(x => x.id === id);
    if (!b || (b.status !== 'booked' && b.status !== 'out')) return { ok: false, error: 'Only bookings that are waiting or out can be handed over.' };
    if (s.actorRole && s.actorRole !== 'admin' && !(b.createdBy && b.createdBy === s.actor))
      return { ok: false, error: 'Only the person responsible, or an admin, can hand this over.' };
    name = String(name || '').trim(); if (!name) return { ok: false, error: 'Choose who is responsible.' };
    const all = b.bundleGroup ? s.bookings.filter(x => x.bundleGroup === b.bundleGroup && (x.status === 'booked' || x.status === 'out')) : [b];
    all.forEach(x => { x.createdBy = name; });
    log(s, `${name} is now responsible for ${b.borrower}'s booking` + (all.length > 1 ? ` (${all.length} bundled items)` : ''), today); return { ok: true, count: all.length };
  }
  function cancelBooking(s, id, today) {
    const b = s.bookings.find(x => x.id === id);
    if (!b || b.status !== 'booked') return { ok: false, error: 'Only bookings not yet collected can be cancelled.' };
    if (s.actorRole && s.actorRole !== 'admin' && !(b.createdBy && b.createdBy === s.actor))
      return { ok: false, error: 'You can only cancel bookings you made. Ask an admin to cancel this one.' };
    const all = b.bundleGroup ? s.bookings.filter(x => x.bundleGroup === b.bundleGroup && x.status === 'booked') : [b]; // its bundle partners go too
    all.forEach(x => { x.status = 'cancelled'; x.cancelledOn = today; });
    log(s, `Cancelled booking for ${b.borrower}` + (all.length > 1 ? ` (${all.length} bundled items)` : ''), today); return { ok: true, count: all.length, ids: all.map(x => x.id) };
  }
  // Undo a cancel (same people rules as cancelling), as long as the gear hasn't been booked by someone else meanwhile.
  function undoCancel(s, ids, today) {
    const bs = (Array.isArray(ids) ? ids : [ids]).map(id => s.bookings.find(x => x.id === id)).filter(b => b && b.status === 'cancelled');
    if (!bs.length) return { ok: false, error: 'Nothing to restore.' };
    if (s.actorRole && s.actorRole !== 'admin' && !bs.every(b => b.createdBy && b.createdBy === s.actor)) return { ok: false, error: 'Only the person who made it, or an admin, can restore it.' };
    for (const b of bs) { const it = s.items.find(i => i.id === b.itemId); if (!it) return { ok: false, error: 'That item no longer exists.' };
      if (b.qty > available(it, s.bookings, b.start, b.end, today)) return { ok: false, error: `Someone has booked ${it.name} for those dates since, so it can't be restored.` }; }
    bs.forEach(b => { b.status = 'booked'; delete b.cancelledOn; });
    log(s, `Restored booking for ${bs[0].borrower}` + (bs.length > 1 ? ` (${bs.length} bundled items)` : ''), today); return { ok: true, count: bs.length };
  }
  // Edit a booking. Admins can edit any; other people only the ones they made. Booked: dates, quantity, who/what for, purpose.
  // Already collected (out): only the return date and purpose. Bundle partners change together. All or nothing.
  function editBooking(s, id, d, today) {
    const b0 = s.bookings.find(x => x.id === id);
    if (!b0 || (b0.status !== 'booked' && b0.status !== 'out')) return { ok: false, error: 'Only bookings that are waiting or out can be edited.' };
    if (s.actorRole && s.actorRole !== 'admin' && !(b0.createdBy && b0.createdBy === s.actor))
      return { ok: false, error: 'You can only edit bookings you made. Ask an admin to change this one.' };
    d = d || {};
    const run = st => {
      const b = st.bookings.find(x => x.id === id), out = b.status === 'out';
      const group = b.bundleGroup ? st.bookings.filter(x => x.bundleGroup === b.bundleGroup && (x.status === 'booked' || x.status === 'out')) : [b];
      const start = out ? b.start : (d.start || b.start), end = d.end || b.end;
      if (!start || !end) return { ok: false, error: 'Choose start and end dates.' };
      if (end < start) return { ok: false, error: 'End date is before the start date.' };
      const early = group.find(x => x.status === 'out' && end < x.start); // part of a bundle may be collected already, and keeps its start date
      if (early) return { ok: false, error: `${(st.items.find(i => i.id === early.itemId) || {}).name || 'Part of this booking'} was already collected for ${early.start}, so it can't end before then.` };
      let qty = b.qty, root = 1; if (!out) {
        qty = parseInt(d.qty, 10); if (!(qty >= 1)) return { ok: false, error: 'Quantity must be at least 1.' };
        root = qty / (b.ratio || 1); if (!Number.isInteger(root)) return { ok: false, error: `That quantity doesn't fit the bundle – it needs a multiple of ${b.ratio}.` };
      }
      { const k = stocktakeBlock(st, start, end, b); if (k) return { ok: false, error: k }; }
      let borrower = b.borrower, assign = b.assign || null;
      if (!out) {
        borrower = (d.borrower || '').trim(); assign = null;
        if (d.assign && d.assign.type && d.assign.type !== 'other') {
          const a = d.assign; assign = { type: a.type };
          if (a.type === 'patrol') assign.patrolId = a.patrolId;
          else if (a.type === 'event') assign.eventId = a.eventId;
          else if (a.type === 'eventPatrol') { assign.eventId = a.eventId; assign.epId = a.epId; }
          else return { ok: false, error: 'Choose who it is for.' };
          borrower = labelFor(st, assign);
          if (!borrower) return { ok: false, error: 'That patrol or event no longer exists.' };
        }
        if (!borrower) return { ok: false, error: 'Who is borrowing it?' };
      }
      const purpose = (d.purpose || '').trim(), driver = String(d.driver == null ? '' : d.driver).trim().slice(0, 60);
      for (const x of group) { const xi = st.items.find(i => i.id === x.itemId); if (xi && xi.needsDriver && !driver && d.driver !== undefined) return { ok: false, error: `${xi.name} needs a named ${DRIVER.toLowerCase()}.` }; }
      for (const x of group) { // a numbered unit already on the booking must stay registered / in date until the new end
        const xi = st.items.find(i => i.id === x.itemId);
        for (const n of (x.units || []).filter(u => !(x.back || []).includes(u))) { const ex = expiredReqs(xi, n, end); if (ex.length) return { ok: false, error: `${unitName(xi, n)}: ${ex[0].name} runs out on ${ex[0].date}, before ${end}. Renew it first, or choose an earlier date.` }; }
      }
      for (const x of group) {
        const it = st.items.find(i => i.id === x.itemId), need = x.status === 'out' ? x.qty - (x.returned || 0) : root * (x.ratio || 1);
        const av = available(it, st.bookings, x.status === 'out' ? x.start : start, end, today, x.id);
        if (need > av) return { ok: false, error: `Only ${Math.max(av, 0)} of ${it.name} available for those dates.` };
      }
      for (const x of group) {
        x.end = end; x.purpose = purpose;
        { const xi = st.items.find(i => i.id === x.itemId); if (xi && xi.needsDriver && d.driver !== undefined) x.driver = driver; }
        if (x.status === 'booked' && !out) { x.start = start; x.qty = root * (x.ratio || 1); x.borrower = borrower; x.assign = assign; }
      }
      log(st, `Edited booking for ${b.borrower}${group.length > 1 ? ` (${group.length} bundled items)` : ''} (${b.start} → ${b.end})`, today);
      return { ok: true, count: group.length };
    };
    const trial = clone(s), r = run(trial);
    if (!r.ok) return r;
    Object.keys(s).forEach(k => delete s[k]); Object.assign(s, trial); // the trial copy is the new state
    return r;
  }
  // Units can only leave in a ready state, and only as many as are recorded in that state (or not recorded at all).
  function pickupProblem(s, it, sts, today) {
    const ready = readyOf(it), lv = levelsInStore(s, it, today);
    for (const [nm, c] of Object.entries(sts)) {
      if (!ready.includes(nm)) return `${nm} ${it.name} need action before they can go out again – use "Change state" once that's done (ready: ${ready.join(' / ')}).`;
      const have = (lv.counts[nm] || 0) + lv.unrecorded;
      if (c > have) return `Only ${have} ${it.name} ${have === 1 ? 'is' : 'are'} in store as ${nm}. If that's out of date, use "Change state" or count them first.`;
    }
    return '';
  }
  // states = { Full: 2, Empty: 1 }: what condition the units are in as they leave (needed for items with return states)
  function checkOut(s, id, states, today) {
    if (today === undefined && typeof states === 'string') { today = states; states = null; } // older callers: (s, id, today)
    const b = s.bookings.find(x => x.id === id);
    if (!b || b.status !== 'booked') return { ok: false, error: 'Booking is not waiting for collection.' };
    const it = s.items.find(i => i.id === b.itemId);
    const st = stock(it, s.bookings, today);
    if (st.inStore < b.qty) return { ok: false, error: `Only ${st.inStore} ${it.name} in store right now (others are out or need repair).` };
    let sts = null;
    if ((it.returnStates || []).length) {
      const r = readStateCounts(it, states, b.qty, 'being taken'); if (!r.ok) return r; sts = r.sts;
      const pr = pickupProblem(s, it, sts, today); if (pr) return { ok: false, error: pr };
      const lv = Object.assign({}, it.levels || {}); Object.entries(sts).forEach(([k, v]) => { lv[k] = Math.max(0, (parseInt(lv[k], 10) || 0) - v); }); it.levels = lv; // those leave the tally
      b.pickup = sts;
    }
    b.status = 'out'; b.outAt = today; b.returned = 0;
    log(s, `${b.borrower} took ${b.qty}× ${it.name}` + (sts ? ' (' + Object.entries(sts).map(([k, v]) => `${v} ${k}`).join(', ') + ')' : ''), today); return { ok: true };
  }
  const clone = s => JSON.parse(JSON.stringify(s));
  const who = (s, id) => { const b = s.bookings.find(x => x.id === id), it = b && s.items.find(i => i.id === b.itemId); return it ? `${it.name} for ${b.borrower}` : 'Booking'; };
  // Check out several bookings at once. All-or-nothing.
  // entries: booking ids, or { id, states } when the item has return states
  function checkOutMany(s, entries, today) {
    const seen = new Set(), list = [];
    for (const e of (entries || []).slice(0, 200)) { const o = typeof e === 'string' ? { id: e } : e; if (o && !seen.has(o.id)) { seen.add(o.id); list.push(o); } }
    if (!list.length) return { ok: false, error: 'Choose at least one booking.' };
    // units = the numbers that were scanned; the first one checks the booking out, the rest are added to it
    const run = (st, e) => {
      const units = Array.isArray(e.units) ? e.units.slice(0, 200) : [];
      if (!units.length) return checkOut(st, e.id, e.states || null, today);
      for (const n of units) { const r = scanCheckOut(st, e.id, n, e.states || null, today); if (!r.ok) return r; }
      return { ok: true };
    };
    const trial = clone(s);
    for (const e of list) { const r = run(trial, e); if (!r.ok) return { ok: false, error: `${who(s, e.id)}: ${r.error}` }; }
    for (const e of list) run(s, e);
    return { ok: true, count: list.length };
  }
  // entries = [{ id, qty, damaged: [{qty, note}] }]. All-or-nothing.
  function returnMany(s, entries, today) {
    entries = (entries || []).slice(0, 200);
    if (!entries.length) return { ok: false, error: 'Choose at least one booking to return.' };
    if (new Set(entries.map(e => e.id)).size !== entries.length) return { ok: false, error: 'A booking appears twice.' };
    const trial = clone(s);
    for (const e of entries) { const r = returnBooking(trial, e.id, e, today); if (!r.ok) return { ok: false, error: `${who(s, e.id)}: ${r.error}` }; }
    let flagged = 0;
    for (const e of entries) flagged += returnBooking(s, e.id, e, today).flagged || 0;
    return { ok: true, count: entries.length, flagged };
  }
  // r = { qty, damaged: [{qty, note}], note, units: [numbers that were scanned back in] }
  function returnBooking(s, id, r, today) {
    const b = s.bookings.find(x => x.id === id);
    if (!b || b.status !== 'out') return { ok: false, error: 'Nothing is out on this booking.' };
    const it = s.items.find(i => i.id === b.itemId);
    const left = b.qty - (b.returned || 0);
    const qty = parseInt(r.qty, 10);
    if (!(qty >= 1 && qty <= left)) return { ok: false, error: `Return between 1 and ${left}.` };
    const units = [...new Set((Array.isArray(r.units) ? r.units : []).map(n => parseInt(n, 10)))];
    for (const n of units) {
      if (!unitOk(it, n)) return { ok: false, error: 'That item is not tracked one by one, or that number does not exist.' };
      if ((b.back || []).includes(n)) return { ok: false, error: `${unitName(it, n)} has already been returned.` };
      const h = unitInfo(s, it, n).held; if (h && h !== b) return { ok: false, error: `${unitName(it, n)} is out with ${h.borrower}, not ${b.borrower}.` };
      if (!h && new Set((b.units || []).concat(units)).size > b.qty) return { ok: false, error: `${unitName(it, n)} isn't on the booking for ${b.borrower}.` };
    }
    if (units.length > qty) return { ok: false, error: `${units.length} were scanned but only ${qty} are being returned.` };
    // checklist: each line is answered 'pass' or 'fail' (true counts as pass, for older clients)
    const lines = checklistLines(it), norm = v => (v === true || v === 'pass') ? 'pass' : v === 'fail' ? 'fail' : '';
    const res = lines.map((_, i) => norm((Array.isArray(r.checks) ? r.checks : [])[i]));
    if (it.checklistRequired && lines.length && res.some(x => !x))
      return { ok: false, error: `Mark every item on the ${it.name} return checklist as pass or fail first.` };
    const failed = lines.filter((_, i) => res[i] === 'fail');
    const bad = (r.damaged || []).filter(d => parseInt(d.qty, 10) > 0);
    const badTotal = bad.reduce((a, d) => a + parseInt(d.qty, 10), 0);
    if (badTotal > qty) return { ok: false, error: 'More damaged items than items returned.' };
    if (failed.length && !badTotal) return { ok: false, error: `"${failed[0]}" failed on ${it.name} – say how many units are affected so they go on the maintenance list.` };
    // return states (e.g. Full / Partial / Empty): every unit coming back is put in exactly one
    const names = it.returnStates || [], sts = {};
    if (names.length) {
      const given = r.states || {}; let sum = 0;
      for (const nm of names) { const c = Math.max(0, parseInt(given[nm], 10) || 0); if (c) sts[nm] = c; sum += c; }
      if (sum !== qty) return { ok: false, error: `Say the state of each of the ${qty} coming back (${names.join(' / ')}) – ${sum} of ${qty} given.` };
    }
    b.returned = (b.returned || 0) + qty;
    if (units.length) { b.units = [...new Set((b.units || []).concat(units))].sort((x, y) => x - y); b.back = (b.back || []).concat(units); }
    if (b.returned >= b.qty) { b.status = 'returned'; b.returnedAt = today; }
    bad.forEach((d, i) => it.issues.push({ id: uid(), qty: parseInt(d.qty, 10), ...(units.length === 1 && qty === 1 ? { unit: units[0] } : {}), // we know exactly which one is damaged
      note: [i === 0 && failed.length ? 'Failed: ' + failed.join(', ') : '', (d.note || '').trim()].filter(Boolean).join(' – '),
      date: today, bookingId: b.id, by: b.borrower, resolved: false, functional: isFunc(d.functional) }));
    if (names.length) { (b.stateLog = b.stateLog || []).push({ date: today, qty, states: sts }); const lv = Object.assign({}, it.levels || {}); Object.entries(sts).forEach(([k, v]) => { lv[k] = (parseInt(lv[k], 10) || 0) + v; }); it.levels = lv; }
    if (res.some(Boolean)) (b.checkLog = b.checkLog || []).push({ date: today, qty, results: lines.map((l, i) => ({ line: l, result: res[i] })) });
    log(s, `${b.borrower} returned ${qty}× ${it.name}` + (names.length ? ' (' + Object.entries(sts).map(([k, v]) => `${v} ${k}`).join(', ') + ')' : '') + (badTotal ? ` (${badTotal} need maintenance)` : '') +
      (b.status === 'out' ? ` – ${b.qty - b.returned} still out` : ''), today);
    return { ok: true, flagged: badTotal };
  }
  // "Functional" = needs maintenance but is still safe to use, so it stays bookable.
  const isFunc = v => v === true || v === 'true' || v === 'functional' || v === 1 || v === '1';
  function reportIssue(s, itemId, qty, note, functional, today) {
    if (today === undefined) { today = functional; functional = false; }
    const it = s.items.find(i => i.id === itemId); qty = parseInt(qty, 10);
    if (!it || !(qty >= 1)) return { ok: false, error: 'Enter how many are affected.' };
    const is = { id: uid(), qty, note: (note || '').trim(), date: today, resolved: false, functional: isFunc(functional), reporter: s.actor || '' }; it.issues.push(is);
    log(s, `${isFunc(functional) ? 'Needs maintenance (still usable)' : 'Issue reported'}: ${qty}× ${it.name}${note ? ' – ' + note : ''}`, today); return { ok: true, issueId: is.id };
  }
  /* ---------- individually tracked units: "Bell tent #3" has its own QR code, issues and holder ---------- */
  const unitName = (it, n) => `${it.name} #${n}`;
  const DRIVER = 'Driver / skipper', REGO = 'Rego expiry';
  // A unit's dated requirements that run out before `by` (e.g. registration 2027-03-01).
  const expiredReqs = (it, n, by) => { const dt = ((it.units || {})[n] || {}).dates || {}; return (it.requirements || []).filter(r => dt[r] && dt[r] < by).map(r => ({ name: r, date: dt[r] })); };
  // Details and dates for one numbered unit: registration/ID, serial, notes, and a date for each of the item's dated requirements.
  // Bulk import from a spreadsheet: rows = [{ name, total, category, location, code, purchased, value, notes, mode: 'new' | 'merge' }]. All or nothing.
  function importItems(s, rows, today) {
    if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'Nothing to import.' };
    if (rows.length > 200) return { ok: false, error: 'Import at most 200 items at a time.' };
    const trial = clone(s); let added = 0, merged = 0, tracked = 0;
    // Asset IDs (kept as each numbered unit's label) must be different across the whole inventory.
    const tags = new Map(); trial.items.forEach(it => Object.keys(it.units || {}).forEach(n => { const t = String((it.units[n] || {}).reg || '').trim().toLowerCase(); if (t) tags.set(t, unitName(it, +n)); }));
    const mkUnits = (it, list, from) => {
      for (let k = 0; k < list.length; k++) {
        const u = list[k] || {}, tag = String(u.tag || '').trim().slice(0, 40), low = tag.toLowerCase();
        if (tag) { if (tags.has(low)) return `Asset ID ${tag} is already used by ${tags.get(low)}.`; tags.set(low, unitName(it, from + k + 1)); }
        it.units = it.units || {}; it.units[from + k + 1] = { reg: tag, serial: String(u.serial || '').trim().slice(0, 40), note: String(u.note || '').trim().slice(0, 200), dates: {}, log: [] };
      }
      return '';
    };
    let unitTotal = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {}, name = String(r.name || '').trim(), list = Array.isArray(r.units) && r.units.length ? r.units : null, total = list ? list.length : parseInt(r.total, 10);
      if (list) { unitTotal += list.length; if (unitTotal > 400 || list.length > 200) return { ok: false, error: 'Too many numbered items in one go.' }; }
      if (!name || !(total >= 1)) return { ok: false, error: `Row ${i + 1}: needs a name and a quantity of at least 1.` };
      const ex = trial.items.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (r.mode === 'merge') {
        if (!ex) return { ok: false, error: `${name}: no existing item to add to.` };
        const bump = ex.kind && !ex.noRego ? 0 : total; if (!bump) return { ok: false, error: `${name}: a trailer or registered boat is one item each.` };
        if (list && !ex.tracked) return { ok: false, error: `${name}: tick "Track each one individually" on that item first, or skip it.` };
        if (ex.tracked && !list) return { ok: false, error: `${name}: it is tracked one by one, so each one needs its own row with an asset ID.` };
        const from = ex.total; ex.total += bump;
        if (list) { const e = mkUnits(ex, list, from); if (e) return { ok: false, error: `${name}: ${e}` }; tracked += list.length; }
        if (!ex.category && r.category) ex.category = catsOf(r).join(', '); if (!ex.location && r.location) ex.location = String(r.location).trim();
        if ((ex.value == null) && r.value !== '' && r.value != null && !isNaN(Number(r.value))) ex.value = Number(r.value);
        if (!ex.purchased && /^\d{4}-\d\d-\d\d$/.test(r.purchased || '')) ex.purchased = r.purchased;
        merged++;
      } else {
        const res = saveItem(trial, { name, total, category: r.category, location: r.location, code: list ? '' : r.code, purchased: r.purchased || '', value: r.value == null ? '' : r.value, notes: String(r.notes || '').slice(0, 1000), tracked: !!list }, today);
        if (!res.ok) return { ok: false, error: `${name}: ${res.error}` };
        if (list) { const e = mkUnits(res.item, list, 0); if (e) return { ok: false, error: `${name}: ${e}` }; tracked += list.length; }
        added++;
      }
    }
    log(trial, `Imported ${added} new item${added === 1 ? '' : 's'}` + (merged ? ` and added to ${merged} existing` : '') + (tracked ? `, ${tracked} tracked one by one` : ''), today);
    Object.keys(s).forEach(k => delete s[k]); Object.assign(s, trial);
    return { ok: true, added, merged, tracked };
  }
  // Renew registrations in one go: entries = [{ itemId, n, date }] for numbered units that have a Rego expiry.
  function renewRegos(s, entries, today) {
    if (!Array.isArray(entries) || !entries.length) return { ok: false, error: 'Nothing to update.' };
    let changed = 0; const plan = [];
    for (const e of entries) {
      const it = s.items.find(i => i.id === e.itemId), n = parseInt(e.n, 10), v = String(e.date || '').trim();
      if (!unitOk(it, n) || !(it.requirements || []).includes(REGO)) return { ok: false, error: 'That unit does not have a Rego expiry.' };
      if (!/^\d{4}-\d\d-\d\d$/.test(v)) return { ok: false, error: `${unitName(it, n)}: enter a date.` };
      plan.push([it, n, v]);
    }
    for (const [it, n, v] of plan) {
      it.units = it.units || {}; const u = it.units[n] = Object.assign({ reg: '', serial: '', note: '' }, it.units[n]); u.dates = Object.assign({}, u.dates);
      const old = u.dates[REGO] || ''; if (old === v) continue;
      u.dates[REGO] = v; u.log = [{ date: today, by: s.actor || '', text: `${REGO} ${old || 'not set'} → ${v}` }].concat(u.log || []).slice(0, 40); changed++;
    }
    if (!changed) return { ok: false, error: 'No dates were changed.' };
    log(s, `Renewed rego for ${changed} unit${changed === 1 ? '' : 's'}`, today); return { ok: true, changed };
  }
  // An item can be in several categories, kept as one text with commas between ("Camping, Safety")
  function catsOf(it) {
    const seen = new Map(); for (const c of String((it && it.category) || '').split(',')) { const x = c.trim().replace(/\s+/g, ' '); if (x && !seen.has(x.toLowerCase())) seen.set(x.toLowerCase(), x); }
    return [...seen.values()];
  }
  const inCats = (it, cats) => { const own = catsOf(it); return own.length ? own.some(c => cats.includes(c)) : cats.includes('__none__'); };
  // Puts one or more categories into another (or renames one) on every item. Other spellings of the new name, like "camping", are joined to it too.
  function mergeCategories(s, from, to, today) {
    to = String(to || '').trim().replace(/\s+/g, ' '); from = Array.isArray(from) ? [...new Set(from.map(String))] : [];
    if (!from.length) return { ok: false, error: 'Tick at least one category.' };
    if (!to) return { ok: false, error: 'Type the name to use.' };
    if (to.includes(',')) return { ok: false, error: 'Use one name, without a comma.' };
    if (to.length > 40) return { ok: false, error: 'Use a name of 40 letters or fewer.' };
    let changed = 0; const gone = new Set();
    for (const it of s.items) {
      const own = catsOf(it), now = own.map(c => { if (c === to || !(from.includes(c) || c.toLowerCase() === to.toLowerCase())) return c; gone.add(c); return to; });
      if (now.every((c, k) => c === own[k])) continue; it.category = catsOf({ category: now.join(',') }).join(', '); changed++;
    }
    if (!changed) return { ok: false, error: 'Nothing to change: no other category was ticked.' };
    log(s, `Categories: ${[...gone].join(', ')} → ${to} (${changed} item${changed === 1 ? '' : 's'})`, today); return { ok: true, changed, to, gone: [...gone] };
  }
  /* Photos: what a photo is of is { itemId }, { itemId, unit } or { itemId, issueId }. The inventory only holds the photo's id. */
  function photoOf(s, t) {
    const it = s.items.find(i => i.id === (t || {}).itemId); if (!it) return null;
    if (t.issueId) { const is = (it.issues || []).find(x => x.id === t.issueId); return is ? { it, is, on: is } : null; }
    if (t.unit) { const n = parseInt(t.unit, 10); return unitOk(it, n) ? { it, n, on: (it.units || {})[n] || {} } : null; }
    return { it, on: it };
  }
  // Leaders can add a photo to anything that has none. Changing or removing one is for admins, the leader who added the item,
  // and for a problem's photo, whoever reported it or looks after repairs.
  function mayPhoto(s, t, who = s.actor, role = s.actorRole) {
    const p = photoOf(s, t); if (!p || role === 'viewer') return false;
    if (!role || role === 'admin' || !p.on.photo) return true;
    return p.is ? p.is.reporter === who || teamAccess(s, who).maintenance : mayEditItem(s, p.it, who, role);
  }
  function setPhoto(s, t, id, today) { // id '' removes it
    const p = photoOf(s, t); if (!p) return { ok: false, error: 'That no longer exists.' };
    if (!mayPhoto(s, t)) return { ok: false, error: 'It already has a photo. Ask an admin to change it.' };
    if (!id && !p.on.photo) return { ok: false, error: 'There is no photo to remove.' };
    const had = !!p.on.photo, name = p.n ? unitName(p.it, p.n) : p.it.name;
    if (p.n) { p.it.units = p.it.units || {}; p.it.units[p.n] = p.on; }
    if (id) p.on.photo = id; else delete p.on.photo;
    log(s, `${id ? (had ? 'Changed the' : 'Added a') : 'Removed the'} photo of ${p.is ? 'a problem with ' : ''}${name}`, today); return { ok: true };
  }
  // Many at once, when a photo ZIP is loaded (admins): [[what it is of, photo id], ...]
  function setPhotos(s, list, today) {
    let done = 0; for (const [t, id] of list) { const p = photoOf(s, t); if (!p) continue; if (p.n) { p.it.units = p.it.units || {}; p.it.units[p.n] = p.on; } p.on.photo = id; done++; }
    if (!done) return { ok: false, error: 'None of those items exist any more.' };
    log(s, `Loaded ${done} photo${done === 1 ? '' : 's'} from a file`, today); return { ok: true, done };
  }
  // Finds what a line of a ZIP's index is of: by id, or by the item's name if it was added again or this is another Hitch.
  function photoTarget(s, x) {
    if (!x || typeof x !== 'object') return null; const nm = String(x.item || '').trim().toLowerCase(), unit = parseInt(x.unit, 10) || 0;
    const it = s.items.find(i => i.id === x.itemId) || (!x.issueId && nm && s.items.find(i => i.name.trim().toLowerCase() === nm)); if (!it) return null;
    const t = { itemId: it.id, unit, issueId: String(x.issueId || '') }; return photoOf(s, t) ? t : null;
  }
  function saveUnit(s, itemId, n, d, today) {
    const it = s.items.find(i => i.id === itemId); n = parseInt(n, 10);
    if (!unitOk(it, n)) return { ok: false, error: 'That item is not tracked one by one, or that number does not exist.' };
    if (!mayEditItem(s, it)) return NOT_YOURS;
    d = d || {}; const dates = {};
    for (const r of it.requirements || []) {
      const v = String((d.dates || {})[r] || '').trim();
      if (v && !/^\d{4}-\d\d-\d\d$/.test(v)) return { ok: false, error: `${r}: enter a date.` };
      if (v) dates[r] = v;
    }
    it.units = it.units || {};
    const old = it.units[n] || {}, nu = { reg: String(d.reg || '').trim().slice(0, 40), serial: String(d.serial || '').trim().slice(0, 40), note: String(d.note || '').trim().slice(0, 200), dates }; if (old.photo) nu.photo = old.photo;
    const ch = []; // a short history of what changed (shown on the unit's page)
    if ((old.reg || '') !== nu.reg && (old.reg || nu.reg)) ch.push(`Rego/ID ${old.reg || '–'} → ${nu.reg || '–'}`);
    if ((old.serial || '') !== nu.serial && (old.serial || nu.serial)) ch.push(`VIN/serial ${old.serial || '–'} → ${nu.serial || '–'}`);
    for (const r of it.requirements || []) { const a = (old.dates || {})[r] || '', b = dates[r] || ''; if (a !== b) ch.push(`${r} ${a || 'not set'} → ${b || 'cleared'}`); }
    nu.log = (old.log || []).slice(); ch.forEach(c => nu.log.unshift({ date: today, by: s.actor || '', text: c })); nu.log = nu.log.slice(0, 40);
    it.units[n] = nu;
    log(s, `Updated details for ${unitName(it, n)}`, today); return { ok: true };
  }
  // How far ahead to warn about dates running out: heads-up from `early` days, urgent from `late` days (and always in the last 7).
  const expiryWarn = s => { const w = (s.settings && s.settings.expiryWarn) || {}, early = parseInt(w.early, 10) || 60, late = Math.min(parseInt(w.late, 10) || 30, early); return { early, late }; };
  // Teams: groups of leaders who can see each other's bookings; a team can also be given the Maintenance view.
  function saveTeam(s, d, today) {
    const name = String(d.name || '').trim().replace(/\s+/g, ' ').slice(0, 40); if (!name) return { ok: false, error: 'Give the team a name.' };
    s.teams = s.teams || [];
    if (s.teams.some(x => x.id !== d.id && x.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'There is already a team with that name.' };
    const members = [...new Set((Array.isArray(d.members) ? d.members : String(d.members || '').split('\n')).map(x => String(x).trim()).filter(Boolean))].slice(0, 200);
    let t = d.id && s.teams.find(x => x.id === d.id);
    if (!t) { t = { id: uid() }; s.teams.push(t); log(s, `Added team ${name}`, today); }
    Object.assign(t, { name, members, maintenance: d.maintenance === true || d.maintenance === 'on' });
    return { ok: true, team: t };
  }
  function deleteTeam(s, id, today) {
    const t = (s.teams || []).find(x => x.id === id); if (!t) return { ok: false, error: 'No such team.' };
    s.teams = s.teams.filter(x => x.id !== id); log(s, `Removed team ${t.name}`, today); return { ok: true };
  }
  // The teams a person belongs to, the other people they share bookings with, and whether any team gives them Maintenance.
  function teamAccess(s, name) {
    const mine = (s.teams || []).filter(t => (t.members || []).includes(name));
    return { teams: mine, mates: new Set(mine.flatMap(t => t.members)), maintenance: mine.some(t => t.maintenance) };
  }
  // Looking after repairs and regular tasks is for admins and leaders in a team that has Maintenance. (Any leader can report a problem.)
  const NO_MAINT = { ok: false, error: 'Only an admin, or a leader in a maintenance team, can do that.' };
  const mayMaintain = s => !s.actorRole || s.actorRole === 'admin' || teamAccess(s, s.actor).maintenance;
  // What a viewer (often a parent) is sent: no activity log, patrol members, teams, stocktake results, or what things are worth or cost to repair.
  function forViewer(s) {
    const noMembers = p => Object.assign({}, p, { members: [] });
    return Object.assign({}, s, { log: [], teams: [], patrols: (s.patrols || []).map(noMembers), events: (s.events || []).map(e => Object.assign({}, e, { patrols: (e.patrols || []).map(noMembers) })),
      stocktakes: (s.stocktakes || []).filter(k => !k.done).map(k => ({ id: k.id, start: k.start, end: k.end, note: k.note })),
      items: s.items.map(({ value, purchased, ...it }) => Object.assign(it, { issues: (it.issues || []).map(({ cost, ...is }) => is) })) });
  }
  function setExpiryWarn(s, early, late, today) {
    early = parseInt(early, 10); late = parseInt(late, 10);
    if (!(early >= 1 && early <= 365) || !(late >= 1 && late <= 365)) return { ok: false, error: 'Enter whole numbers of days between 1 and 365.' };
    if (late > early) return { ok: false, error: 'The "urgent" days can\'t be more than the heads-up days.' };
    s.settings = s.settings || {}; s.settings.expiryWarn = { early, late };
    log(s, `Expiry warnings set: heads-up ${early} days, urgent ${late} days`, today); return { ok: true };
  }
  const unitOk = (it, n) => it && it.tracked && Number.isInteger(n) && n >= 1 && n <= it.total;
  function unitInfo(s, it, n) {
    const held = s.bookings.find(b => b.itemId === it.id && b.status === 'out' && (b.units || []).includes(n) && !(b.back || []).includes(n));
    const issues = (it.issues || []).filter(i => !i.resolved && i.unit === n), blocking = issues.filter(i => !i.functional);
    return { held: held || null, issues, blocking, state: blocking.length ? 'oos' : held ? 'out' : 'store' };
  }
  function reportUnitIssue(s, itemId, n, note, functional, today) {
    if (today === undefined) { today = functional; functional = false; }
    const it = s.items.find(i => i.id === itemId); n = parseInt(n, 10);
    if (!unitOk(it, n)) return { ok: false, error: 'That item is not tracked one by one, or that number does not exist.' };
    note = String(note || '').trim(); if (!note) return { ok: false, error: "Say what's wrong." };
    const open = unitInfo(s, it, n).issues[0];
    if (open) return { ok: false, error: `${unitName(it, n)} already has a problem reported: ${open.note || 'no details'}.` };
    const is = { id: uid(), qty: 1, unit: n, note: note.slice(0, 200), date: today, resolved: false, functional: isFunc(functional), by: s.actor || '', reporter: s.actor || '' }; it.issues.push(is);
    log(s, `${isFunc(functional) ? 'Needs maintenance (still usable)' : 'Issue reported'}: ${unitName(it, n)} – ${note}`, today); return { ok: true, issueId: is.id };
  }
  // Why this exact unit can't go out on this booking ('' if it can).
  function unitProblem(s, it, n, b, today) {
    const info = unitInfo(s, it, n), ex = expiredReqs(it, n, b.end < today ? today : b.end);
    if (info.blocking.length) return `${unitName(it, n)} is out of service: ${info.blocking[0].note || 'problem reported'}.`;
    if (ex.length) return `${unitName(it, n)}: ${ex[0].name} ${ex[0].date < today ? 'expired' : 'runs out'} on ${ex[0].date}, so it can't be used for this booking.`;
    if (info.held) return `${unitName(it, n)} is already out with ${info.held.borrower}.`;
    return (b.units || []).includes(n) ? `${unitName(it, n)} is already on this booking.` : '';
  }
  // Scan a unit's QR code to check it out for a booking (checks the booking out first if it is still waiting) or add it to one already out.
  function scanCheckOut(s, bookingId, n, states, today) {
    if (today === undefined && typeof states === 'string') { today = states; states = null; }
    const b = s.bookings.find(x => x.id === bookingId), it = b && s.items.find(i => i.id === b.itemId); n = parseInt(n, 10);
    if (!b || (b.status !== 'booked' && b.status !== 'out')) return { ok: false, error: 'That booking is not waiting or out.' };
    if (!unitOk(it, n)) return { ok: false, error: 'That item is not tracked one by one, or that number does not exist.' };
    const pr = unitProblem(s, it, n, b, today); if (pr) return { ok: false, error: pr };
    if ((b.units || []).length >= b.qty) return { ok: false, error: `All ${b.qty} units for ${b.borrower} are already scanned.` };
    if (b.status === 'booked') { const r = checkOut(s, b.id, states || null, today); if (!r.ok) return r; }
    b.units = (b.units || []).concat(n).sort((x, y) => x - y);
    log(s, `${unitName(it, n)} checked out to ${b.borrower}`, today); return { ok: true };
  }
  // Change an open issue between "still usable" and "out of service".
  function setIssueFunctional(s, itemId, issueId, functional, today) {
    if (!mayMaintain(s)) return NO_MAINT;
    const it = s.items.find(i => i.id === itemId), is = it && it.issues.find(i => i.id === issueId);
    if (!is || is.resolved) return { ok: false, error: 'Not found' };
    is.functional = isFunc(functional);
    log(s, `${unitLabel(it, is)} marked ${is.functional ? 'functional (still usable)' : 'non-functional (out of service)'}`, today); return { ok: true };
  }
  const unitLabel = (it, is) => is.unit ? unitName(it, is.unit) : `${is.qty}× ${it.name}`;
  // '' = not given; otherwise dollars and cents ("$1,200.50" is fine). NaN if it isn't a sensible amount.
  function parseCost(v) {
    if (v == null || String(v).trim() === '') return null;
    const t = String(v).replace(/[$,\s]/g, ''), n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
    return n <= 1000000 ? Math.round(n * 100) / 100 : NaN;
  }
  const BAD_COST = { ok: false, error: 'Enter the cost as an amount, like 45 or 45.50.' };
  // Add or correct what a repair cost after it was marked fixed (the invoice often turns up later).
  function setRepairCost(s, itemId, issueId, cost, today) {
    if (!mayMaintain(s)) return NO_MAINT;
    const it = s.items.find(i => i.id === itemId), is = it && it.issues.find(i => i.id === issueId);
    if (!is || !is.resolved) return { ok: false, error: 'Not found' };
    const c = parseCost(cost); if (Number.isNaN(c)) return BAD_COST;
    if (c === null) delete is.cost; else is.cost = c;
    log(s, `Repair cost for ${unitLabel(it, is)} ${c === null ? 'removed' : 'set to $' + c.toFixed(2)}`, today); return { ok: true };
  }
  const repairCost = it => Math.round((it.issues || []).reduce((a, i) => a + (i.resolved && i.cost || 0), 0) * 100) / 100;
  // What repairs have cost: per item (in the period, and ever), and whether that is more than the thing is worth.
  function repairReport(state, today, days) {
    days = Math.min(730, Math.max(7, parseInt(days, 10) || 90)); const from = addDays(today, -(days - 1)), items = [], repairs = [];
    for (const it of state.items) {
      let spent = 0; const per = {};
      for (const i of it.issues || []) {
        if (!i.resolved) continue; const on = i.resolvedOn || i.date;
        if (on >= from) { spent += i.cost || 0; repairs.push({ itemId: it.id, id: i.id, label: unitLabel(it, i), date: on, note: i.note || '', fix: i.fix || '', cost: typeof i.cost === 'number' ? i.cost : null }); }
        if (i.unit && i.cost) per[i.unit] = (per[i.unit] || 0) + i.cost;
      }
      const all = repairCost(it); if (!all) continue;
      const each = typeof it.value === 'number' && it.value > 0 ? it.value : 0;
      items.push({ id: it.id, name: it.name, spent: Math.round(spent * 100) / 100, all, worth: each * it.total,
        over: !!each && all >= each * it.total, overUnits: each && it.total > 1 ? Object.keys(per).filter(n => per[n] >= each).map(Number) : [] });
    }
    items.sort((a, b) => b.spent - a.spent || b.all - a.all); repairs.sort((a, b) => b.date.localeCompare(a.date));
    return { items, repairs, spent: Math.round(items.reduce((a, r) => a + r.spent, 0) * 100) / 100 };
  }
  function resolveIssue(s, itemId, issueId, note, cost, today) {
    if (!mayMaintain(s)) return NO_MAINT;
    if (today === undefined) { today = cost; cost = null; } // older callers: no cost
    const it = s.items.find(i => i.id === itemId); const is = it && it.issues.find(i => i.id === issueId);
    if (!is) return { ok: false, error: 'Not found' };
    const c = parseCost(cost); if (Number.isNaN(c)) return BAD_COST;
    is.resolved = true; is.resolvedOn = today; is.fix = (note || '').trim(); if (c !== null) is.cost = c;
    it.history.unshift({ date: today, issueId: is.id, text: `Fixed ${is.qty}×: ${is.note || 'issue'}${is.fix ? ' → ' + is.fix : ''}` });
    log(s, `Repaired ${unitLabel(it, is)}${c ? ` ($${c.toFixed(2)})` : ''}`, today); return { ok: true };
  }
  function addTask(s, itemId, name, everyDays, today) {
    if (!mayMaintain(s)) return NO_MAINT;
    const it = s.items.find(i => i.id === itemId); everyDays = parseInt(everyDays, 10);
    if (!it || !(name || '').trim() || !(everyDays >= 1)) return { ok: false, error: 'Enter a task and how often (days).' };
    it.tasks.push({ id: uid(), name: name.trim(), everyDays, added: today, lastDone: '' });
    log(s, `Maintenance task added: ${it.name} – ${name.trim()}`, today); return { ok: true };
  }
  function deleteTask(s, itemId, taskId, today) {
    if (!mayMaintain(s)) return NO_MAINT;
    const it = s.items.find(i => i.id === itemId);
    if (!it || !it.tasks.some(t => t.id === taskId)) return { ok: false, error: 'Not found' };
    it.tasks = it.tasks.filter(t => t.id !== taskId); log(s, `Removed regular task from ${it.name}`, today); return { ok: true };
  }
  function completeTask(s, itemId, taskId, note, today) {
    if (!mayMaintain(s)) return NO_MAINT;
    const it = s.items.find(i => i.id === itemId); const t = it && it.tasks.find(x => x.id === taskId);
    if (!t) return { ok: false, error: 'Not found' };
    t.lastDone = today;
    it.history.unshift({ date: today, text: `${t.name}${note ? ' – ' + note : ''}` });
    log(s, `Maintenance done: ${it.name} – ${t.name}`, today); return { ok: true };
  }

  function demoState(t) {
    const a = n => addDays(t, n), s = newState();
    const add = (d) => saveItem(s, d, t).item;
    const tent = add({ name: 'Patrol tent', code: 'TNT', total: 8, category: 'Camping', location: 'Container 1', minLevel: 2, checklistMode: 'compulsory', checklist: 'All pegs present\nNo tears or holes\nDry before packing\nPoles complete' });
    const stove = add({ name: 'Trangia stove', code: 'STV', total: 10, category: 'Cooking', location: 'Kitchen cupboard', checklist: 'Burner clean\nAll parts present' });
    const gas = add({ name: 'Gas bottle', total: 14, category: 'Cooking', location: 'Kitchen cupboard', returnStates: 'Full\nPart used\nEmpty', readyStates: 'Full', minLevel: 4 });
    setLevels(s, gas.id, { Full: 9, 'Part used': 3, Empty: 2 }, t);
    stove.needs = [{ itemId: gas.id, per: 1 }]; // booking a stove books a gas bottle with it
    const gaz = add({ name: 'Gazebo', total: 2, category: 'Events', location: 'Shed' });
    const fak = add({ name: 'First aid kit', code: 'FAK', total: 4, category: 'Safety, Camping', location: 'Hall cupboard', minLevel: 2 });
    const ruck = add({ name: 'Rucksack 60L', total: 12, category: 'Hiking', location: 'Container 2' });
    add({ name: 'Sleeping bag', code: 'SLB', total: 12, category: 'Camping', location: 'Container 2', bundle: 'Sleeping kit' });
    add({ name: 'Sleeping bag liner', code: 'SBL', total: 10, category: 'Camping', location: 'Container 2', bundle: 'Sleeping kit' });
    addTask(s, tent.id, 'Check pegs, poles & guylines', 90, a(-120));
    addTask(s, stove.id, 'Test burners & fuel seals', 180, a(-60));
    addTask(s, fak.id, 'Check contents & expiry dates', 30, a(-45));
    addTask(s, gaz.id, 'Inspect frame & fabric', 365, a(-100));
    tent.tasks[0].lastDone = a(-95); fak.tasks[0].lastDone = a(-10); stove.tasks[0].lastDone = a(-20);
    const eagles = savePatrol(s, { name: 'Eagles', members: 'Sam\nJo\nLee\nPriya' }, t); savePatrol(s, { name: 'Hawks', members: 'Alex\nMo\nBen' }, t);
    const camp = saveEvent(s, { name: 'Summer Camp', start: a(20), end: a(24) }, t);
    const owls = saveEventPatrol(s, { eventId: camp.id, name: 'Owls', members: 'Al\nBea\nCal\nDee' }, t);
    const bk = (it, qty, st, en, who, why, out, ret) => { const b = createBooking(s, { itemId: it.id, qty, start: st, end: en, borrower: who, purpose: why }, a(-30)).booking; if (out) checkOut(s, b.id, st); if (ret) returnBooking(s, b.id, { qty }, en); return b; };
    bk(tent, 5, a(-9), a(-7), 'Scouts', 'Weekend camp', true, true);
    bk(tent, 4, a(-4), a(-2), 'Explorers', 'Hike & camp', true, false);   // overdue
    bk(tent, 5, a(2), a(4), 'Cubs', 'Sleepover', false);                   // short because Explorers late
    bk(stove, 6, a(1), a(3), 'Scouts', 'Cook-off', false);
    bk(gaz, 1, a(0), a(1), 'Beavers', 'Fete stall', true, false);
    bk(ruck, 8, a(10), a(12), 'Explorers', 'Duke of Edinburgh practice', false);
    bk(fak, 2, a(20), a(24), 'Scouts', 'Summer camp', false);
    createBooking(s, { itemId: tent.id, qty: 2, start: a(20), end: a(24), assign: { type: 'eventPatrol', eventId: camp.id, epId: owls.id } }, a(-30));
    createBooking(s, { itemId: stove.id, qty: 2, start: a(12), end: a(13), assign: { type: 'patrol', patrolId: eagles.id } }, a(-30));
    createBooking(s, { itemId: gaz.id, qty: 1, start: a(20), end: a(24), assign: { type: 'event', eventId: camp.id } }, a(-30));
    reportIssue(s, stove.id, 1, 'Burner dented, leaking fuel', a(-3));
    // trailers and boats: numbered units, dated requirements and a mandatory driver / skipper
    const trailer = (name, code, reg, d) => { const it = add({ name, code, total: 1, category: 'Boating', location: 'Boat shed', kind: 'trailer' }); saveUnit(s, it.id, 1, { reg, serial: '6T9BT2019K' + reg.slice(-3), note: '', dates: { 'Rego expiry': a(d) } }, t); return it; };
    const trl = trailer('Boat trailer A', 'BTA', 'TRL-101', 300), trlB = trailer('Boat trailer B', 'BTB', 'TRL-102', 12); trailer('Boat trailer C', 'BTC', 'TRL-103', -5); // C: expired, can't be booked
    createBooking(s, { itemId: trl.id, qty: 1, start: a(6), end: a(8), borrower: 'Explorers', purpose: 'Sailing day', driver: 'Pat Lee' }, a(-30));

    /* ---- more of everything, so the demo shows what the app can do ---- */
    const worth = (it, bought, value, notes) => Object.assign(it, { purchased: bought, value, notes: notes || it.notes || '' });
    worth(tent, a(-900), 189, 'Bought from the outdoor store. Spare pegs live in the lid of the Container 1 tub.'); worth(stove, a(-1200), 45); worth(gas, a(-60), 18.5);
    worth(gaz, a(-500), 420, 'Two 3x3 m gazebos. Weights are in the shed.'); worth(fak, a(-300), 65, 'Restock from the pharmacy list pinned inside the lid.'); worth(ruck, a(-700), 120);
    // numbered, QR-tracked tents
    const dome = add({ name: 'Dome tent', code: 'DOM', total: 4, category: 'Camping', location: 'Container 1', tracked: true, minLevel: 1, checklist: 'Inner and fly present\nZips run freely\nDry before packing' });
    worth(dome, a(-400), 240, 'Numbered 1-4. Each has its own QR sticker on the bag.');
    [[1, 'Blue bag'], [2, 'Small tear in groundsheet, patched'], [3, ''], [4, 'Newest, bought after Summer Camp']].forEach(([n, note]) => saveUnit(s, dome.id, n, { note }, t));
    // a kit, so a whole camp-out list goes on a booking in one go
    const sleep = s.items.find(i => i.name === 'Sleeping bag');
    saveKit(s, { name: 'Weekend hike kit', lines: [{ itemId: ruck.id, qty: 4 }, { itemId: dome.id, qty: 2 }, { itemId: fak.id, qty: 1 }] }, t);
    saveKit(s, { name: 'Patrol cooking kit', lines: [{ itemId: stove.id, qty: 2 }, { itemId: gas.id, qty: 2 }] }, t);
    // past usage: on time, late, and a cancelled booking, so History, Reports and unit history have something in them
    const past = (it, qty, st, en, who, why, retOn, units) => { const b = createBooking(s, { itemId: it.id, qty, start: a(st), end: a(en), borrower: who, purpose: why }, a(st - 14)).booking; if (units) units.forEach(n => scanCheckOut(s, b.id, n, null, a(st))); else checkOut(s, b.id, a(st)); returnBooking(s, b.id, { qty, units: units || undefined, checks: ['pass', 'pass', 'pass', 'pass'] }, a(retOn === undefined ? en : retOn)); return b; };
    past(fak, 2, -50, -48, 'Scouts', 'Autumn camp');
    past(tent, 3, -45, -42, 'Cubs', 'Pack holiday', -39);          // returned late
    past(gaz, 1, -30, -29, 'Beavers', 'Sausage sizzle');
    past(dome, 2, -26, -24, 'Venturers', 'Hiking weekend', -24, [1, 2]);
    past(dome, 1, -12, -11, 'Explorers', 'Overnight hike', -10, [3]);
    past(ruck, 6, -20, -18, 'Explorers', 'Duke of Edinburgh qualifier');
    const cx = createBooking(s, { itemId: fak.id, qty: 1, start: a(-8), end: a(-7), borrower: 'Cubs', purpose: 'Postponed outing' }, a(-15)).booking; cancelBooking(s, cx.id, a(-9));
    // maintenance: a fixed problem, tasks done on time, one overdue, one due soon
    reportIssue(s, tent.id, 1, 'Zip broken on door', a(-40)); resolveIssue(s, tent.id, tent.issues[0].id, 'Replaced zip', a(-33));
    reportIssue(s, dome.id, 1, 'Pole snapped', a(-6));
    addTask(s, dome.id, 'Waterproof the flysheets', 180, a(-200)); addTask(s, ruck.id, 'Check straps & buckles', 120, a(-130));
    completeTask(s, ruck.id, ruck.tasks[0].id, 'All good, two buckles replaced', a(-125));
    // trailers and boats: usage history on a trailer, a second trailer in use now, boats with their own Rego / skipper
    const tUse = (tr, st, en, who, why, drv) => { const b = createBooking(s, { itemId: tr.id, qty: 1, start: a(st), end: a(en), borrower: who, purpose: why, driver: drv }, a(st - 10)).booking; scanCheckOut(s, b.id, 1, null, a(st)); returnBooking(s, b.id, { qty: 1, units: [1] }, a(en)); };
    tUse(trl, -60, -58, 'Scouts', 'Regatta', 'Sam Wood'); tUse(trl, -33, -31, 'Venturers', 'Lake day', 'Priya Nair'); tUse(trlB, -21, -20, 'Explorers', 'Sailing training', 'Pat Lee'); tUse(trl, -9, -8, 'Scouts', 'Boat shed move', 'Sam Wood');
    const canoe = add({ name: 'Canoe', code: 'CAN', total: 5, category: 'Boating', location: 'Boat shed', kind: 'boat', noRego: true, tracked: true }); // canoes and sailing boats don't need registering or a skipper; numbered here so each canoe has its own history
    worth(canoe, a(-600), 650);
    [1, 2, 3, 4, 5].forEach(n => saveUnit(s, canoe.id, n, { reg: 'CAN-0' + n, serial: 'HIN-' + (7000 + n), note: n === 4 ? 'Cracked seat, still paddles fine' : '' }, t));
    // motorboats do need rego, and each one is its own item
    const motor = (name, code, reg, d, bought) => { const it = add({ name, code, total: 1, category: 'Boating', location: 'Boat shed', kind: 'boat' }); worth(it, a(bought), 4200); saveUnit(s, it.id, 1, { reg, serial: 'HIN-' + code, note: '', dates: { 'Rego expiry': a(d) } }, t); return it; };
    motor('Rescue boat Alpha', 'MBA', 'QB 4471', 200, -800); motor('Rescue boat Bravo', 'MBB', 'QB 4472', -2, -700); // Bravo's rego has run out
    const cb = createBooking(s, { itemId: canoe.id, qty: 2, start: a(-1), end: a(1), borrower: 'Venturers', purpose: 'River paddle', driver: 'Jo Marsh' }, a(-12)).booking; scanCheckOut(s, cb.id, 1, null, a(-1)); scanCheckOut(s, cb.id, 3, null, a(-1));
    createBooking(s, { itemId: canoe.id, qty: 3, start: a(14), end: a(16), borrower: 'Scouts', purpose: 'Canoe skills', driver: 'Pat Lee' }, a(-2));
    createBooking(s, { itemId: trl.id, qty: 1, start: a(14), end: a(16), borrower: 'Scouts', purpose: 'Canoe skills', driver: 'Pat Lee' }, a(-2));
    /* ---- the rest of the features: dated checks on gear, checklists, partial returns, mass bookings, low stock, responsibility ---- */
    const harness = add({ name: 'Climbing harness', code: 'HAR', total: 6, category: 'Adventure', location: 'Hall cupboard', tracked: true, requirements: 'Inspection due' });
    worth(harness, a(-500), 95, 'Gear must pass its annual inspection before it goes out. Log sheets are in the blue folder.');
    [[1, 'H-001', 300], [2, 'H-002', 18], [3, 'H-003', -9], [4, 'H-004', 220], [5, 'H-005', 150], [6, 'H-006', 340]].forEach(([n, reg, d]) => saveUnit(s, harness.id, n, { reg, note: '', dates: { 'Inspection due': a(d) } }, t));
    reportUnitIssue(s, harness.id, 4, 'Frayed leg loop, taken out of use', a(-4));
    reportUnitIssue(s, harness.id, 2, 'Buckle stiff, wants oiling (still safe)', true, a(-2));
    past(harness, 2, -16, -15, 'Venturers', 'Climbing wall night', -15, [1, 5]);
    // a tent returned with the compulsory checklist done, and one where a failed line sent a unit to maintenance
    const tp = createBooking(s, { itemId: tent.id, qty: 2, start: a(-33), end: a(-31), borrower: 'Scouts', purpose: 'Winter camp' }, a(-40)).booking; checkOut(s, tp.id, a(-33));
    returnBooking(s, tp.id, { qty: 2, checks: ['pass', 'fail', 'pass', 'pass'], damaged: [{ qty: 1, note: 'Fly torn near the guy loop' }] }, a(-31));
    // a partial return: five out, two back so far
    const pr = createBooking(s, { itemId: ruck.id, qty: 5, start: a(-3), end: a(1), borrower: 'Cubs', purpose: 'Pack hike' }, a(-9)).booking; checkOut(s, pr.id, a(-3)); returnBooking(s, pr.id, { qty: 2 }, a(-1));
    // a gas bottle booking that went out and came back with a mix of states
    const gb = createBooking(s, { itemId: gas.id, qty: 4, start: a(-14), end: a(-12), borrower: 'Eagles', purpose: 'Patrol cook-off' }, a(-20)).booking; checkOut(s, gb.id, { Full: 4 }, a(-14));
    returnBooking(s, gb.id, { qty: 4, states: { Full: 1, 'Part used': 2, Empty: 1 } }, a(-12));
    // one mass booking with a kit for a whole patrol, so a group of bookings is cancelled / edited together
    createBookings(s, { lines: [{ itemId: ruck.id, qty: 4 }, { itemId: dome.id, qty: 2 }, { itemId: fak.id, qty: 1 }], start: a(28), end: a(30), borrower: 'Eagles', purpose: 'Patrol hike', assign: { type: 'patrol', patrolId: eagles.id } }, a(-1));
    // a booking that brings its bundle: sleeping bags and their liners
    createBookings(s, { lines: [{ itemId: sleep.id, qty: 6 }], start: a(8), end: a(10), borrower: 'Cubs', purpose: 'Sleepover' }, a(-1));
    // a weekly booking, repair costs (one tent has cost more than it's worth), and a stocktake coming up
    createBooking(s, { itemId: gaz.id, qty: 1, start: a(7), end: a(7), borrower: 'Joeys', purpose: 'Weekly night', repeat: { every: 7, until: a(63), skip: true } }, a(-1));
    reportUnitIssue(s, dome.id, 2, 'Two broken poles', a(-150)); resolveIssue(s, dome.id, dome.issues[dome.issues.length - 1].id, 'New pole set', 95, a(-140));
    reportUnitIssue(s, dome.id, 2, 'Zip failed', a(-45)); resolveIssue(s, dome.id, dome.issues[dome.issues.length - 1].id, 'Zip replaced by the sail maker', 165, a(-30));
    saveStocktake(s, { start: a(33), end: a(34), note: 'Yearly count. Please leave everything in its place.' }, t);
    // stock below its minimum, so the low-stock warning shows
    reportIssue(s, fak.id, 3, 'Out of date dressings, needs restocking', a(-2));
    // somebody other than the booker is responsible for some bookings
    s.bookings.filter(b => b.status === 'booked' && b.borrower === 'Cubs').forEach(b => { setResponsible(s, b.id, 'Demo Leader', t); });
    // a patrol with no gear booked, a second event, and bookings made by other leaders
    const hike = saveEvent(s, { name: 'District hike', start: a(35), end: a(36) }, t);
    saveEventPatrol(s, { eventId: hike.id, name: 'Wolves', members: 'Kim\nRae\nTom' }, t);
    createBooking(s, { itemId: ruck.id, qty: 4, start: a(35), end: a(36), assign: { type: 'event', eventId: hike.id } }, a(-5));
    createBooking(s, { itemId: dome.id, qty: 2, start: a(7), end: a(9), borrower: 'Cubs', purpose: 'Pack holiday prep', createdBy: 'Demo Leader' }, a(-3));
    saveTeam(s, { name: 'Boating team', members: ['Demo Leader'], maintenance: false }, t);
    saveTeam(s, { name: 'Maintenance crew', members: ['Demo Leader'], maintenance: true }, t);
    s.bookings.filter(b => b.status === 'booked').slice(0, 3).forEach(b => { b.createdBy = 'Demo Leader'; }); // so the demo leader's Home has something to show
    // pictures (drawings that come with the app, as photos can't be added in the demo)
    tent.photo = 'demo-tent'; stove.photo = 'demo-stove'; canoe.photo = 'demo-canoe'; trl.photo = 'demo-trailer'; dome.photo = 'demo-tent';
    { const torn = tent.issues.find(x => !x.resolved && /torn/.test(x.note)); if (torn) torn.photo = 'demo-torn'; }
    return s;
  }

  const VERSION = 72; // the same number as in sw.js (a test checks): change both with every release
  // Is this copy behind the released version? `own` and `latest` are the numbers from public/sw.js. The nightly job keeps
  // the result; `since` is the day this version was first found to be behind, and starts again once the copy is updated.
  function trackUpdate(prev, own, latest, today) {
    if (!own || !latest) return prev || null; // couldn't tell tonight: keep what we knew
    return { own, latest, since: latest <= own ? '' : prev && prev.own === own && prev.since ? prev.since : today };
  }
  // Admins are told after two days, so a copy that updates itself overnight never shows the notice.
  const updateDue = (u, today) => !!(u && u.since) && diffDays(u.since, today) >= 2;

  // A plain .zip (nothing compressed: photos already are) from [{ name, bytes }]
  function zip(files) {
    const T = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const parts = [], dir = []; let at = 0, dirLen = 0;
    for (const f of files) {
      const name = new TextEncoder().encode(f.name); let c = 0xFFFFFFFF; for (const b of f.bytes) c = T[(c ^ b) & 255] ^ (c >>> 8); c = (c ^ 0xFFFFFFFF) >>> 0;
      const head = (sig, extra) => { const h = new DataView(new ArrayBuffer(extra ? 46 : 30)), o = extra ? 2 : 0; h.setUint32(0, sig, true); if (extra) h.setUint16(4, 20, true); h.setUint16(4 + o, 20, true); h.setUint16(6 + o, 0x800, true); h.setUint16(12 + o, 33, true); // names in UTF-8; dated 1 Jan 1980
        h.setUint32(14 + o, c, true); h.setUint32(18 + o, f.bytes.length, true); h.setUint32(22 + o, f.bytes.length, true); h.setUint16(26 + o, name.length, true); if (extra) h.setUint32(42, at, true); return new Uint8Array(h.buffer); };
      parts.push(head(0x04034b50), name, f.bytes); dir.push(head(0x02014b50, true), name); at += 30 + name.length + f.bytes.length; dirLen += 46 + name.length;
    }
    const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dirLen, true); e.setUint32(16, at, true);
    const all = parts.concat(dir, new Uint8Array(e.buffer)), out = new Uint8Array(at + dirLen + 22); let p = 0; for (const x of all) { out.set(x, p); p += x.length; } return out;
  }
  // Reads a .zip back to [{ name, bytes }], also one that was unpacked and zipped again on a computer. Null if it isn't a zip.
  async function unzip(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = []; let e = b.length - 22; while (e >= 0 && e > b.length - 66000 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0 || v.getUint32(e, true) !== 0x06054b50) return null;
    try {
      for (let k = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true); k > 0; k--) {
        if (v.getUint32(p, true) !== 0x02014b50) return null;
        const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
        const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = b.subarray(from, from + size); p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
        if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
        if (how === 0) out.push({ name, bytes: raw }); else if (how === 8) out.push({ name, bytes: new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) });
      }
    } catch (x) { return null; }
    return out;
  }
  // The demo's pretend hall calendar: two weekly hirers and a one-off
  function demoCalendar(today) {
    const events = [], add = (d, t, h, he, l) => events.push({ t, s: d, e: d, h, he, l });
    for (let k = -35; k <= 120; k++) { const d = addDays(today, k), w = parse(d).getDay(); if (w === 2) add(d, 'Karate club', '18:00', '19:30', 'Main hall'); if (w === 6) add(d, 'Dance class', '09:00', '12:00', 'Main hall'); }
    add(addDays(today, 16), 'Birthday party', '14:00', '18:00', 'Main hall and kitchen');
    return { calendar: { id: 'demo', name: 'Hall bookings', color: 1 }, events };
  }

  const api = { VERSION, mergeCategories, catsOf, inCats, zip, unzip, setPhotos, photoTarget, photoOf, mayPhoto, setPhoto, demoCalendar, trackUpdate, updateDue, mayEditItem, mayMaintain, forViewer, cameraScan, setCameraScan, stocktakeBlock, stocktakeOverlaps, saveStocktake, deleteStocktake, openStocktake, countStock, stocktakeReport, finishStocktake, repeatDates, cancelSeries, unitProblem, setRepairCost, repairCost, repairReport, importItems, renewRegos, bookingEvents, icalFeed, startReminders, expiryEmail, usageReport, undoCancel, restoreItem, saveTeam, deleteTeam, teamAccess, demoState, saveUnit, setExpiryWarn, expiryWarn, datesBlocked, DRIVER, itemWorth, totalValue, setResponsible, saveKit, deleteKit, readyWarn, setReadyWarn, readyOf, levelsInStore, setLevels, moveState, planLines, digest, unitName, unitInfo, reportUnitIssue, scanCheckOut, migrateBundles, needsOf, maxBookable, checklistLines, toISO, parse, addDays, diffDays, newState, oos, available, stock,
    overdueReminder, taskDue, maintenanceList, alerts, saveItem, deleteItem, createBooking, createBookings, cancelBooking, editBooking, checkOut, checkOutMany, returnMany,
    returnBooking, reportIssue, resolveIssue, setIssueFunctional, addTask, deleteTask, completeTask,
    savePatrol, deletePatrol, saveEvent, deleteEvent, saveEventPatrol, deleteEventPatrol, moveEventReturn, membersFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ScoutLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);

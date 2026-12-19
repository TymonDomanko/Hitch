// Fires requests in parallel at a running `wrangler dev` (default http://localhost:8787, FRESH local DB) to check that races are handled.
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:8787';
const today = new Date().toISOString().slice(0, 10), day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const client = () => {
  let cookie = '';
  return async (path, body) => {
    const r = await fetch(BASE + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-requested-with': 'scout', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return Object.assign(await r.json(), { status: r.status });
  };
};
let n = 0; const ok = m => console.log('ok -', m, ++n);
const results = {};
const check = (name, cond, detail) => { if (!cond) { results[name] = detail; console.log('FAIL -', name, detail === undefined ? '' : JSON.stringify(detail)); } else ok(name); };
(async () => {
  // 1. first-run setup: several people open a fresh install at once; only one may become the admin
  const people = Array.from({ length: 6 }, (_, i) => client());
  const setups = await Promise.all(people.map((c, i) => c('/api/setup', { group: 'G', name: 'Admin' + i + 'x', email: `a${i}@example.com`, password: 'password123' })));
  check('only one person can claim a fresh install', setups.filter(r => r.ok).length === 1, setups.filter(r => r.ok).length + ' admins created');
  const winner = people[setups.findIndex(r => r.ok)] || people[0], admin = winner;
  // 2. a single-use invite can be used once
  const inv = await admin('/api/admin', { action: 'invite', role: 'leader' });
  const joins = await Promise.all(Array.from({ length: 6 }, (_, i) => client()('/api/join', { code: inv.code, name: 'Joiner' + i + 'x', email: `j${i}@example.com`, password: 'password123' })));
  check('a single-use invite works once', joins.filter(r => r.ok).length === 1, joins.filter(r => r.ok).length + ' accounts created');
  // 3. login lock-out holds up against parallel guesses
  const bad = await Promise.all(Array.from({ length: 30 }, () => client()('/api/login', { name: 'Joiner0x', password: 'wrong-password' })));
  const after = await client()('/api/login', { name: 'Joiner0x', password: 'wrong-password' });
  check('parallel wrong passwords still lock the account', after.status === 429, 'status ' + after.status + ' after 30 parallel guesses');
  // 4. stock: many people book the last unit at once
  const it = (await admin('/api/op', { op: 'saveItem', args: [{ name: 'Last tent', total: 1 }], today })).state.items.find(i => i.name === 'Last tent');
  const bk = await Promise.all(Array.from({ length: 12 }, (_, i) => admin('/api/op', { op: 'createBooking', args: [{ itemId: it.id, qty: 1, start: day(3), end: day(4), borrower: 'P' + i }], today })));
  check('the last unit can only be booked once', bk.filter(r => r.ok).length === 1, bk.filter(r => r.ok).length + ' bookings');
  // 5. same name added at once
  const sv = await Promise.all(Array.from({ length: 8 }, () => admin('/api/op', { op: 'saveItem', args: [{ name: 'Twin item', total: 1 }], today })));
  const st = await admin('/api/state'); check('item names stay unique', st.state.items.filter(i => i.name === 'Twin item').length === 1, st.state.items.filter(i => i.name === 'Twin item').length + ' copies');
  // 6. no edit is lost when many people save different things at once
  const many = await Promise.all(Array.from({ length: 15 }, (_, i) => admin('/api/op', { op: 'saveItem', args: [{ name: 'Item ' + i, total: 2 }], today })));
  const st2 = await admin('/api/state'), made = st2.state.items.filter(i => /^Item \d+$/.test(i.name)).length;
  check('parallel edits are all kept (or told "busy")', made === many.filter(r => r.ok).length, made + ' saved vs ' + many.filter(r => r.ok).length + ' ok, busy: ' + many.filter(r => r.status === 409).length);
  const busy = many.filter(r => r.status === 409).length; if (busy) console.log('note:', busy, 'of 15 simultaneous saves answered "Busy"');
  console.log(Object.keys(results).length ? Object.keys(results).length + ' problem(s)' : 'all concurrency checks passed'); process.exit(Object.keys(results).length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

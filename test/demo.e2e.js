// Demo-mode API test against `wrangler dev --env demo` (default http://localhost:8788, fresh local DB).
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:8788';
const today = new Date().toISOString().slice(0, 10);
const client = () => {
  let cookie = '';
  return async (path, body) => {
    const r = await fetch(BASE + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'scout', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return Object.assign(await r.json(), { status: r.status });
  };
};
let n = 0; const ok = m => console.log('ok -', m, ++n);
(async () => {
  const admin = client(), leader = client(), viewer = client(), anon = client();
  const me = await anon('/api/me'); assert(me.demo && !me.needsSetup && !me.user); ok('demo flag on, no setup screen');
  assert.strictEqual((await anon('/api/setup', { group: 'x', name: 'Mallory', email: 'm@example.com', password: 'password123' })).status, 403); ok('cannot take over via setup');
  assert.strictEqual((await anon('/api/demo', { role: 'owner' })).ok, false); ok('unknown role refused');
  for (const [c, role] of [[admin, 'admin'], [leader, 'leader'], [viewer, 'viewer']]) assert((await c('/api/demo', { role })).ok);
  assert.strictEqual((await admin('/api/me')).user.role, 'admin'); assert.strictEqual((await viewer('/api/me')).user.role, 'viewer'); ok('sign in as any role');
  let st = (await admin('/api/state')).state; assert(st.items.length > 8 && st.bookings.length > 5); ok('sample data is loaded');
  assert((await leader('/api/op', { op: 'saveItem', args: [{ name: 'Demo canoe', total: 2 }], today })).ok); ok('leader can edit');
  assert.strictEqual((await viewer('/api/op', { op: 'saveItem', args: [{ name: 'Nope', total: 1 }], today })).ok, false); ok('viewer cannot edit');
  assert((await admin('/api/admin', { action: 'list' })).ok && (await admin('/api/admin', { action: 'digestGet' })).ok); ok('admin can look at team and email settings');
  for (const body of [{ action: 'invite', role: 'admin' }, { action: 'setRole', id: 1, role: 'viewer' }, { action: 'remove', id: 1 }, { action: 'resetPassword', id: 1, password: 'hacked12345' }, { action: 'setEmail', id: 1, email: 'a@b.co' }, { action: 'digestSave', to: ['x@y.co'] }, { action: 'digestTest' }, { action: 'setGroup', group: 'Hacked' }])
    assert.strictEqual((await admin('/api/admin', body)).status, 403, body.action);
  ok('admin cannot change team, passwords, email or group name');
  assert.strictEqual((await admin('/api/password', { old: 'x', new: 'newpassword1' })).status, 403); assert.strictEqual((await admin('/api/email', { email: 'a@b.co' })).status, 403); ok('password and email changes blocked');
  assert.strictEqual((await admin('/api/op', { op: 'replaceState', args: [{ items: [], bookings: [] }], today })).status, 403); ok('cannot wipe or import data');
  assert.strictEqual((await leader('/api/demo/reset', {})).status, 403); ok('only admin can reset');
  assert((await admin('/api/op', { op: 'saveItem', args: [{ name: 'Demo canoe 2', total: 2 }], today })).ok);
  assert((await admin('/api/demo/reset', {})).ok); st = (await admin('/api/state')).state; assert(!st.items.some(i => i.name.startsWith('Demo canoe'))); ok('admin can reset the demo to the sample data');
  { const c = (await viewer('/api/calendars')).calendars; assert.strictEqual(c.length, 1); assert((await viewer('/api/calendars?id=' + c[0].id)).events.length > 20); assert.strictEqual((await admin('/api/admin', { action: 'calSave', name: 'x', url: 'https://example.com/a.ics' })).status, 403); ok('the demo shows a pretend hall calendar and adding one is off'); }
  { const s = (await viewer('/api/state')).state, i = s.items.find(x => x.photo); assert(i); for (const k of ['tent', 'stove', 'canoe', 'trailer', 'torn']) assert.strictEqual((await fetch(BASE + '/demo-' + k + '.svg')).status, 200); assert.strictEqual((await admin('/api/photos', { itemId: i.id, data: '/9j/AAAA', thumb: '/9j/AAAA' })).status, 403); ok('the demo has sample pictures and adding one is off'); }
  // size cap: a big payload is refused
  const big = (await admin('/api/op', { op: 'saveItem', args: [{ name: 'Huge', total: 1, notes: 'x'.repeat(450000) }], today })); assert.strictEqual(big.ok, false); ok('demo size cap');
  { const r = await leader('/api/archive', { kind: 'booking', q: '' }); assert(r.ok && r.rows.length >= 4); const l = await leader('/api/archive', { kind: 'log', q: '' }); assert(l.ok && l.rows.length >= 3); ok('demo has archived bookings and activity'); }
  console.log(n + ' demo checks passed');
})().catch(e => { console.error(e); process.exit(1); });

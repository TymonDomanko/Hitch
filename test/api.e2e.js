// End-to-end API test against a running `wrangler dev` (default http://localhost:8787, fresh local DB).
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:8787';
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
  let r, r2; r = await anon('/api/me'); assert(r.needsSetup && !r.user); ok('fresh server needs setup');
  assert.strictEqual((await anon('/api/state')).status, 401); ok('state needs sign-in');
  assert((await anon('/api/setup', { group: 'Test Group', name: 'a', email: 'a@example.com', password: 'longenough' })).ok === false); ok('short name rejected');
  assert((await admin('/api/setup', { group: '1st Test', tz: 'Pacific/Auckland', name: 'Alice', email: 'alice@example.com', password: 'correct horse' })).ok); ok('setup creates admin');
  { const g = await admin('/api/admin', { action: 'digestGet' }); assert.strictEqual(g.cfg.tz, 'Pacific/Auckland'); ok('time zone chosen at setup is saved'); }
  assert.strictEqual((await admin('/api/admin', { action: 'setGroup', group: '   ' })).ok, false); assert.strictEqual((await admin('/api/admin', { action: 'setGroup', group: '2nd Test' })).group, '2nd Test'); assert.strictEqual((await anon('/api/me')).group, '2nd Test'); ok('admin can rename the group');
  assert.strictEqual((await anon('/api/setup', { group: 'x', name: 'Mallory', email: 'mallory@example.com', password: 'password123' })).status, 403); ok('setup cannot be repeated');
  r = await admin('/api/me'); assert.strictEqual(r.user.email, 'alice@example.com'); ok('account has its email');
  // CSRF guard
  const bad = await fetch(BASE + '/api/op', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'x' }, body: '{}' });
  assert.strictEqual(bad.status, 403); ok('requests without header refused');
  // invites
  r = await admin('/api/admin', { action: 'invite', role: 'leader' }); assert(r.code);
  assert((await leader('/api/join', { code: r.code, name: 'Bob', email: 'bob@example.com', password: 'bobs password' })).ok); ok('join with invite');
  assert(!(await anon('/api/join', { code: r.code, name: 'Eve', email: 'eve@example.com', password: 'evil password' })).ok); ok('invite is single use');
  assert.strictEqual((await leader('/api/op', { op: 'setReadyWarn', args: [10, 5], today })).status, 403);
  r = await admin('/api/op', { op: 'setReadyWarn', args: [10, 5], today }); assert(r.ok && r.state.settings.readyWarn.early === 10); ok('ready-stock warning days: admin only');
  assert.strictEqual((await leader('/api/op', { op: 'setCameraScan', args: ['off'], today })).status, 403); assert(!(await admin('/api/op', { op: 'setCameraScan', args: ['nobody'], today })).ok);
  r = await admin('/api/op', { op: 'setCameraScan', args: ['admin'], today }); assert(r.ok && r.state.settings.cameraScan === 'admin'); ok('camera scanning setting: admin only');
  assert(!(await anon('/api/join', { code: 'x', name: 'NoMail', password: 'long enough pass' })).ok); ok('sign-up needs an email');
  r = await admin('/api/admin', { action: 'invite', role: 'viewer' });
  r2 = await anon('/api/join', { code: r.code, name: 'Dup', email: 'ALICE@example.com', password: 'long enough pass' }); assert(!r2.ok && /already has an account/.test(r2.error)); ok('email must be unique');
  assert(!(await leader('/api/email', { email: 'nope' })).ok); assert((await leader('/api/email', { email: 'bob.new@example.com' })).ok); ok('people can change their own email');
  // shared (multi-use) links: leaders/viewers only, capped
  assert(!(await admin('/api/admin', { action: 'invite', role: 'admin', multi: true })).ok); ok('shared link cannot grant admin');
  r = await admin('/api/admin', { action: 'invite', role: 'viewer', multi: true, days: 3, max: 2 }); assert(r.ok && r.code); const sh = r.code;
  const s1 = client(), s2 = client(), s3 = client();
  assert((await s1('/api/join', { code: sh, name: 'Shared One', email: 'shared.one@example.com', password: 'shared pass 1' })).ok);
  assert(!(await s2('/api/join', { code: sh, name: 'Shared One', email: 'shared.x@example.com', password: 'shared pass 2' })).ok); // taken name must not use up a place
  assert((await s2('/api/join', { code: sh, name: 'Shared Two', email: 'shared.two@example.com', password: 'shared pass 2' })).ok);
  r = await s3('/api/join', { code: sh, name: 'Shared Three', email: 'shared.three@example.com', password: 'shared pass 3' }); assert(!r.ok && /as many people/.test(r.error)); ok('shared link: several sign-ups, then capped');
  assert((await s1('/api/me')).user.role === 'viewer'); ok('shared link gives the chosen role');
  r = await admin('/api/admin', { action: 'list' }); assert(r.invites.some(i => i.multi && i.uses === 2 && i.max_uses === 2));
  assert((await admin('/api/admin', { action: 'revokeInvite', id: r.invites.find(i => i.multi).id })).ok); ok('shared link can be revoked');
  r = await admin('/api/admin', { action: 'invite', role: 'viewer' });
  assert((await viewer('/api/join', { code: r.code, name: 'Vic', email: 'vic@example.com', password: 'vics password' })).ok);
  assert((await leader('/api/admin', { action: 'list' })).status === 403); ok('leader cannot use admin API');
  assert.strictEqual((await leader('/api/op', { op: 'importItems', args: [[{ name: 'Sneaky', total: 1 }]], today })).status, 403);
  ok('leaders cannot import items');
  assert.strictEqual((await leader('/api/admin', { action: 'digestGet' })).status, 403); ok('digest settings are admin-only');
  // inventory ops
  r = await leader('/api/op', { op: 'saveItem', args: [{ name: 'Patrol tent', code: 'PT', total: 5 }], today }); assert(r.ok && r.state.items.length === 1);
  const id = r.state.items[0].id; ok('leader adds item');
  assert((await viewer('/api/op', { op: 'saveItem', args: [{ name: 'X', total: 1 }], today })).status === 403); ok('viewer is read-only');
  assert((await viewer('/api/state')).state.items.length === 1); ok('viewer can read');
  assert((await leader('/api/op', { op: 'deleteItem', args: [id], today })).status === 403); ok('leader cannot delete items');
  assert((await leader('/api/op', { op: 'nope', args: [], today })).ok === false); ok('unknown op refused');
  // shared state + no double booking between users
  const bk = { itemId: id, qty: 4, start: today, end: today, borrower: 'Cubs' };
  const [a, b] = await Promise.all([admin('/api/op', { op: 'createBooking', args: [bk], today }), leader('/api/op', { op: 'createBooking', args: [Object.assign({}, bk, { borrower: 'Scouts' })], today })]);
  assert.strictEqual([a, b].filter(x => x.ok).length, 1); ok('simultaneous double-booking: exactly one wins');
  r = await viewer('/api/state'); assert.strictEqual(r.state.bookings.length, 1);
  assert((await admin('/api/state')).state.log[0].who); ok('actions record who did them');
  const v = r.version; assert((await viewer('/api/state?since=' + v)).unchanged); ok('polling reports unchanged');
  // patrols & events via the API
  r = await leader('/api/op', { op: 'saveEvent', args: [{ name: 'Camp', start: today, end: today }], today }); assert(r.ok && r.id);
  const evId = r.id;
  r = await leader('/api/op', { op: 'saveEventPatrol', args: [{ eventId: evId, name: 'Owls', members: 'Al\nBea' }], today }); assert(r.ok);
  const epId = r.id; assert.deepStrictEqual(r.state.events[0].patrols[0].members, ['Al', 'Bea']);
  assert((await viewer('/api/op', { op: 'savePatrol', args: [{ name: 'X' }], today })).status === 403); ok('viewer cannot add patrols');
  r = await leader('/api/op', { op: 'createBooking', args: [{ itemId: id, qty: 1, start: today, end: today, assign: { type: 'eventPatrol', eventId: evId, epId } }], today });
  assert(r.ok && r.booking.borrower === 'Camp – Owls'); ok('book for an event patrol');
  { const pe = (await admin('/api/people', {})).people; assert(pe.includes('Bob') && pe.includes('Alice') && !pe.includes('Vic')); }
  assert(!(await leader('/api/op', { op: 'setResponsible', args: [r.booking.id, 'Vic'], today })).ok); // viewers can't be responsible
  assert((await leader('/api/op', { op: 'setResponsible', args: [r.booking.id, 'alice'], today })).ok);
  assert(!(await leader('/api/op', { op: 'setResponsible', args: [r.booking.id, 'Bob'], today })).ok); // Bob handed it away
  r2 = await admin('/api/op', { op: 'setResponsible', args: [r.booking.id, 'Bob'], today }); assert(r2.ok && r2.state.bookings.find(x => x.id === r.booking.id).createdBy === 'Bob'); ok('hand over responsibility');
  assert((await leader('/api/op', { op: 'cancelBooking', args: [r.booking.id], today })).ok);
  // mass booking through the API
  r = await leader('/api/op', { op: 'saveItem', args: [{ name: 'Gas stove', total: 2 }], today }); const stoveId = r.state.items.find(i => i.name === 'Gas stove').id;
  const lines = [{ itemId: id, qty: 1 }, { itemId: stoveId, qty: 5 }];
  r = await leader('/api/op', { op: 'createBookings', args: [{ borrower: 'Cubs', start: '2027-02-01', end: '2027-02-02', lines }], today }); assert(!r.ok && /Gas stove/.test(r.error)); ok('mass booking rejected when one line is short');
  assert((await viewer('/api/state')).state.bookings.every(b => b.start !== '2027-02-01')); ok('...and nothing was booked');
  lines[1].qty = 2;
  r = await leader('/api/op', { op: 'createBookings', args: [{ borrower: 'Cubs', start: '2027-02-01', end: '2027-02-02', lines }], today }); assert(r.ok && r.count === 2); ok('mass booking succeeds');
  // move an event's return date
  r = await leader('/api/op', { op: 'saveEvent', args: [{ name: 'Moveable', start: today, end: today }], today }); const mvId = r.id;
  r = await leader('/api/op', { op: 'createBooking', args: [{ itemId: id, qty: 1, start: today, end: today, assign: { type: 'event', eventId: mvId } }], today }); assert(r.ok);
  assert((await viewer('/api/op', { op: 'moveEventReturn', args: [mvId, '2099-01-01'], today })).status === 403);
  r = await leader('/api/op', { op: 'moveEventReturn', args: [mvId, '2099-01-01'], today }); assert(r.ok && r.count === 1 && r.state.events.find(x => x.id === mvId).end === '2099-01-01'); ok('move event return date');
  assert((await leader('/api/op', { op: 'cancelBooking', args: [r.state.bookings.find(b => b.borrower === 'Moveable').id], today })).ok);
  // compulsory checklist is enforced by the server
  r = await leader('/api/op', { op: 'saveItem', args: [{ name: 'Checked tent', total: 1, checklistMode: 'compulsory', checklist: 'Pegs\nPoles' }], today }); assert(r.ok);
  const ckId = r.state.items.find(i => i.name === 'Checked tent').id;
  r = await leader('/api/op', { op: 'createBooking', args: [{ itemId: ckId, qty: 1, start: today, end: today, borrower: 'Cubs', checkOut: true }], today }); const ckb = r.booking.id;
  r = await leader('/api/op', { op: 'returnBooking', args: [ckb, { qty: 1 }], today }); assert(!r.ok && /checklist/.test(r.error)); ok('return refused without the compulsory checklist');
  r = await leader('/api/op', { op: 'returnBooking', args: [ckb, { qty: 1, checks: ['pass', 'fail'] }], today }); assert(!r.ok && /Poles/.test(r.error)); ok('a failed checklist line must be flagged for maintenance');
  r = await leader('/api/op', { op: 'returnBooking', args: [ckb, { qty: 1, checks: ['pass', 'fail'], damaged: [{ qty: 1, note: 'bent' }] }], today }); assert(r.ok && r.state.items.find(i => i.id === ckId).issues[0].note === 'Failed: Poles – bent'); ok('return allowed once every line is answered');
  // bundles via the API
  r = await leader('/api/op', { op: 'saveItem', args: [{ name: 'Sleeping bag', total: 4, bundle: 'Sleeping kit' }], today }); assert(r.ok);
  r = await leader('/api/op', { op: 'saveItem', args: [{ name: 'Sleeping bag liner', total: 2, bundle: 'Sleeping kit' }], today });
  const bagId = r.state.items.find(i => i.name === 'Sleeping bag').id;
  r = await leader('/api/op', { op: 'createBooking', args: [{ itemId: bagId, qty: 3, start: '2027-04-01', end: '2027-04-02', borrower: 'Cubs' }], today }); assert(!r.ok && /liner/.test(r.error)); ok('bundle: short companion refuses the whole booking');
  r = await leader('/api/op', { op: 'createBooking', args: [{ itemId: bagId, qty: 2, start: '2027-04-01', end: '2027-04-02', borrower: 'Cubs' }], today }); assert(r.ok && r.bookings.length === 2); ok('bundle: booking a bag books the liner');
  r = await leader('/api/op', { op: 'cancelBooking', args: [r.booking.id], today }); assert(r.ok && r.count === 2); ok('bundle: cancelling cancels both');
  // mass check-out / mass return
  r = await leader('/api/op', { op: 'createBookings', args: [{ borrower: 'Mass', start: today, end: today, lines: [{ itemId: id, qty: 1 }, { itemId: stoveId, qty: 2 }] }], today }); assert(r.ok);
  const mids = r.bookings.map(b => b.id);
  assert((await viewer('/api/op', { op: 'checkOutMany', args: [mids], today })).status === 403); ok('viewer cannot mass check out');
  r = await leader('/api/op', { op: 'checkOutMany', args: [mids], today }); assert(r.ok && r.count === 2); ok('mass check-out');
  r = await leader('/api/op', { op: 'returnMany', args: [[{ id: mids[0], qty: 5 }, { id: mids[1], qty: 2 }]], today }); assert(!r.ok); ok('mass return rejected if any line is wrong');
  r = await leader('/api/op', { op: 'returnMany', args: [[{ id: mids[0], qty: 1, damaged: [{ qty: 1, note: 'torn' }] }, { id: mids[1], qty: 2 }]], today }); assert(r.ok && r.flagged === 1); ok('mass return with damage');
  r = await leader('/api/op', { op: 'createBooking', args: [{ itemId: stoveId, qty: 1, start: today, end: today, borrower: 'Now', checkOut: true }], today }); assert(r.ok && r.booking.status === 'out'); ok('book and check out in one step');
  assert((await leader('/api/op', { op: 'returnBooking', args: [r.booking.id, { qty: 1 }], today })).ok);
  // return flow with damage
  const bid = r.state.bookings[0].id;
  assert((await leader('/api/op', { op: 'checkOut', args: [bid], today })).ok);
  r = await leader('/api/op', { op: 'returnBooking', args: [bid, { qty: 4, damaged: [{ qty: 1, note: 'torn' }] }], today });
  assert(r.ok && r.state.items[0].issues.length === 2); ok('return with damage flags maintenance');
  // admin: roles, password
  const users = (await admin('/api/admin', { action: 'list' })).users;
  const alice = users.find(u => u.name === 'Alice');
  assert(!(await admin('/api/admin', { action: 'setRole', id: alice.id, role: 'leader' })).ok); ok('cannot demote the last admin');
  const bob = users.find(u => u.name === 'Bob');
  assert((await admin('/api/admin', { action: 'resetPassword', id: bob.id, password: 'new password 1' })).ok);
  assert.strictEqual((await leader('/api/state')).status, 401); ok('password reset signs user out');
  assert((await leader('/api/login', { name: 'bob', password: 'new password 1' })).ok); ok('login (case-insensitive name)');
  assert((await admin('/api/admin', { action: 'remove', id: bob.id })).ok);
  assert.strictEqual((await leader('/api/state')).status, 401); ok('removed user loses access');
  // lockout
  for (let i = 0; i < 8; i++) await anon('/api/login', { name: 'Vic', password: 'wrong' + i });
  assert.strictEqual((await anon('/api/login', { name: 'Vic', password: 'vics password' })).status, 429); ok('lockout after repeated failures');
  // backup replace
  r = await admin('/api/op', { op: 'importItems', args: [[{ name: 'Imported tarp', total: 3, category: 'Shelter' }]], today }); assert(r.ok && r.added === 1 && r.state.items.some(i => i.name === 'Imported tarp')); ok('only admins can import items');
  r = await admin('/api/op', { op: 'importItems', args: [[{ name: 'Imported dome', total: 2, units: [{ tag: 'A-1', serial: 'S', note: '' }, { tag: 'A-2' }] }]], today }); assert(r.ok && r.tracked === 2 && r.state.items.some(i => i.tracked && i.units[1].reg === 'A-1'));
  r = await admin('/api/op', { op: 'importItems', args: [[{ name: 'Other', total: 1, units: [{ tag: 'a-1' }] }]], today }); assert(!r.ok && /already used/.test(r.error)); ok('imported assets keep unique asset IDs');
  r = await admin('/api/op', { op: 'replaceState', args: [{ items: [], bookings: [] }], today }); assert(r.ok && r.state.items.length === 0); ok('admin import/reset');
  r = await admin('/api/op', { op: 'replaceState', args: [{ items: [], bookings: [], kits: [{ id: 'k1', name: 'Camp kit', lines: [] }], teams: [{ id: 't1', name: 'Cubs', members: [] }], settings: { readyWarn: { early: 21, late: 3 } } }], today });
  assert.deepStrictEqual([r.state.kits.length, r.state.teams.length, r.state.settings.readyWarn.early], [1, 1, 21]); ok('importing a backup brings back kits, teams and settings');
  await admin('/api/op', { op: 'replaceState', args: [{ items: [], bookings: [], teams: [], settings: {} }], today }); // leave nothing behind for the tests below
  // email digest settings (admin only; sending itself needs a Resend key, so only validation and the "not set up" path run here)
  r = await admin('/api/admin', { action: 'digestGet' }); assert(r.ok && r.cfg.enabled === false && r.emailReady === false); ok('digest: defaults');
  assert(!(await admin('/api/admin', { action: 'digestSave', enabled: true, to: 'not-an-email', freq: 'daily', soon: 7, tz: 'Australia/Sydney' })).ok);
  assert(!(await admin('/api/admin', { action: 'digestSave', enabled: true, to: 'a@b.co', freq: 'hourly', soon: 7, tz: 'Australia/Sydney' })).ok);
  assert(!(await admin('/api/admin', { action: 'digestSave', enabled: true, to: 'a@b.co', freq: 'daily', soon: 7, tz: 'Mars/Base' })).ok); ok('digest: bad input refused');
  assert((await admin('/api/admin', { action: 'digestSave', enabled: true, to: 'A@b.co, c@d.org', freq: 'weekly', soon: 99, tz: 'Australia/Perth' })).ok);
  r = await admin('/api/admin', { action: 'digestGet' }); assert.deepStrictEqual(r.cfg.to, ['a@b.co', 'c@d.org']); assert(r.cfg.soon === 60 && r.cfg.freq === 'weekly'); ok('digest: saved and normalised');
  r = await admin('/api/admin', { action: 'digestTest' }); assert(!r.ok && /not set up/.test(r.error)); ok('digest: test says email is not set up');
  // individually tracked units (QR codes)
  r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Bell tent', total: 3, tracked: 'on' }], today }); assert(r.ok); const bellId = r.state.items.find(i => i.name === 'Bell tent').id;
  r = await admin('/api/op', { op: 'reportUnitIssue', args: [bellId, 2, 'Zip broken'], today }); assert(r.ok && r.state.items.find(i => i.id === bellId).issues[0].unit === 2); ok('unit: problem reported for one tent');
  r = await admin('/api/op', { op: 'createBooking', args: [{ itemId: bellId, qty: 1, start: today, end: today, borrower: 'Owls' }], today }); const bellB = r.booking.id;
  r = await admin('/api/op', { op: 'scanCheckOut', args: [bellB, 2], today }); assert(!r.ok && /out of service/.test(r.error)); ok('unit: broken tent cannot be checked out');
  r = await admin('/api/op', { op: 'scanCheckOut', args: [bellB, 3], today }); assert(r.ok && r.state.bookings.find(b => b.id === bellB).units[0] === 3); ok('unit: scan checks out and tags the tent');
  // return states
  r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Gas bottle', total: 6, returnStates: 'Full, Partial, Empty' }], today }); const gasId = r.state.items.find(i => i.name === 'Gas bottle').id;
  r = await admin('/api/op', { op: 'createBooking', args: [{ itemId: gasId, qty: 6, start: today, end: today, borrower: 'Owls', checkOut: true }], today }); assert(!r.ok && /Say the state/.test(r.error)); ok('pickup states: check out now refused without them');
  r = await admin('/api/op', { op: 'createBooking', args: [{ itemId: gasId, qty: 6, start: today, end: today, borrower: 'Owls', checkOut: true, states: { Full: 5, Partial: 1 } }], today }); const gasB = r.booking.id;
  assert(r.ok && r.booking.pickup.Full === 5); ok('pickup states: recorded on the booking');
  r = await admin('/api/op', { op: 'returnBooking', args: [gasB, { qty: 6 }], today }); assert(!r.ok && /Say the state/.test(r.error)); ok('states: return refused without them');
  r = await admin('/api/op', { op: 'returnMany', args: [[{ id: gasB, qty: 6, states: { Full: 2, Partial: 2, Empty: 2 } }]], today }); assert(r.ok && r.state.bookings.find(b => b.id === gasB).stateLog[0].states.Empty === 2); ok('states: 2 full / 2 partial / 2 empty mass return');
  r = await admin('/api/op', { op: 'setLevels', args: [gasId, { Full: 0 }], today }); assert(r.ok); ok('levels: count saved');
    // trailers and boats: dated requirements, mandatory driver, admin-only expiry window
  r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Boat trailer', total: 2, tracked: true, requirements: 'Registration', needsDriver: true }], today }); const trl = r.state.items.find(i => i.name === 'Boat trailer');
  assert(trl.needsDriver && trl.requirements[0] === 'Registration');
  assert((await admin('/api/op', { op: 'saveUnit', args: [trl.id, 1, { reg: 'TRL-1', dates: { Registration: '2020-01-01' } }], today })).ok);
  assert(!(await viewer('/api/op', { op: 'saveUnit', args: [trl.id, 1, {}], today })).ok);
  r = await admin('/api/op', { op: 'createBooking', args: [{ itemId: trl.id, qty: 2, start: today, end: today, borrower: 'Camp' }], today }); assert(!r.ok);
  r = await admin('/api/op', { op: 'createBooking', args: [{ itemId: trl.id, qty: 2, start: today, end: today, borrower: 'Camp', driver: 'Sam' }], today }); assert(!r.ok && /Only 1 of Boat trailer/.test(r.error)); // unit 1's registration ran out in 2020
  r = await admin('/api/op', { op: 'createBooking', args: [{ itemId: trl.id, qty: 1, start: today, end: today, borrower: 'Camp', driver: 'Sam' }], today }); assert(r.ok && r.booking.driver === 'Sam'); ok('trailers: expired unit blocked, driver mandatory');
  assert(!(await viewer('/api/op', { op: 'saveTeam', args: [{ name: 'Cubs', members: ['Bob'] }], today })).ok); r = await admin('/api/op', { op: 'saveTeam', args: [{ name: 'Cubs', members: ['Bob'], maintenance: true }], today }); assert(r.ok && r.state.teams[0].maintenance); ok('teams: admin only');
  { const it2 = (await admin('/api/op', { op: 'saveItem', args: [{ name: 'Undo tent', total: 3 }], today })).item;
    const bk = (await admin('/api/op', { op: 'createBooking', args: [{ itemId: it2.id, qty: 1, start: today, end: today, borrower: 'U' }], today })).booking;
    r = await admin('/api/op', { op: 'cancelBooking', args: [bk.id], today }); assert(r.ok && r.ids[0] === bk.id);
    r = await admin('/api/op', { op: 'undoCancel', args: [r.ids], today }); assert(r.ok && r.state.bookings.find(b => b.id === bk.id).status === 'booked');
    await admin('/api/op', { op: 'cancelBooking', args: [bk.id], today });
    r = await admin('/api/op', { op: 'deleteItem', args: [it2.id], today }); assert(r.ok && r.removed.item.id === it2.id);
    assert(!(await viewer('/api/op', { op: 'restoreItem', args: [r.removed], today })).ok);
    r = await admin('/api/op', { op: 'restoreItem', args: [r.removed], today }); assert(r.ok && r.state.items.some(i => i.id === it2.id)); ok('undo: cancel and delete come back'); }
  { await admin('/api/op', { op: 'saveItem', args: [{ name: 'Cal tent', total: 3, category: 'Camping' }], today }); await admin('/api/op', { op: 'saveItem', args: [{ name: 'Cal boat', total: 3, category: 'Boats' }], today });
    const st = (await admin('/api/state')).state, ct = st.items.find(i => i.name === 'Cal tent'), cb = st.items.find(i => i.name === 'Cal boat');
    await admin('/api/op', { op: 'createBooking', args: [{ itemId: ct.id, qty: 2, start: today, end: today, borrower: 'Scout hike' }], today });
    await admin('/api/op', { op: 'createBooking', args: [{ itemId: cb.id, qty: 1, start: today, end: today, borrower: 'Regatta' }], today });
    assert(!(await anon('/api/feeds', { action: 'list' })).ok);
    r = await admin('/api/feeds', { action: 'create', label: 'Camping', cats: ['Camping'] }); assert(r.ok && /^[0-9a-f]{64}$/.test(r.token));
    const get = async t => { const x = await fetch(BASE + '/cal/' + t + '.ics'); return [x.status, await x.text(), x.headers.get('content-type')]; };
    let [code, txt, ct2] = await get(r.token); assert(code === 200 && /text\/calendar/.test(ct2) && /SUMMARY:Scout hike - Booked/.test(txt) && !/Regatta/.test(txt) && /Cal tent/.test(txt.replace(/\r\n /g, '')) && /X-WR-CALNAME:.*Camping/.test(txt));
    const all = (await admin('/api/feeds', { action: 'create', cats: [] })).token; assert(/Regatta/.test((await get(all))[1]));
    assert((await get('0'.repeat(64)))[0] === 404 && (await admin('/api/feeds', { action: 'list' })).feeds.length === 2);
    assert(!(await viewer('/api/feeds', { action: 'delete', token: r.token })).feeds); assert((await get(r.token))[0] === 200); // someone else can't delete it
    await admin('/api/feeds', { action: 'delete', token: r.token }); assert((await get(r.token))[0] === 404); ok('iCal feed: private link, category filter, delete'); }
  assert(!(await viewer('/api/op', { op: 'setExpiryWarn', args: [60, 30], today })).ok && (await admin('/api/op', { op: 'setExpiryWarn', args: [60, 30], today })).ok); ok('expiry window: admin only');
  { // changing your password signs out your other devices, but not this one
    const inv = await admin('/api/admin', { action: 'invite', role: 'viewer' }), a = client(), b = client();
    assert((await a('/api/join', { code: inv.code, name: 'Two Phones', email: 'two@example.com', password: 'first password' })).ok && (await b('/api/login', { name: 'Two Phones', password: 'first password' })).ok);
    assert((await a('/api/password', { old: 'first password', new: 'second password' })).ok); assert.strictEqual((await b('/api/state')).status, 401); assert((await a('/api/state')).ok); ok('changing a password signs out other devices');
  }
  { // stocktake, repeats and repair costs: who may do what, over the real API
    const L = require('../public/logic.js'), v = (who, op, ...args) => who('/api/op', { op, args, today }), far = L.addDays(today, 300);
    assert(!(await v(viewer, 'saveStocktake', { start: far })).ok && !(await v(viewer, 'countStock', 'x', [])).ok && !(await v(viewer, 'setRepairCost', 'x', 'y', 1)).ok);
    const inv = await admin('/api/admin', { action: 'invite', role: 'leader' }), lead = client(); assert((await lead('/api/join', { code: inv.code, name: 'Stocktake Leader', email: 'stk@example.com', password: 'leaders pass' })).ok);
    for (const o of ['saveStocktake', 'countStock', 'finishStocktake', 'deleteStocktake']) assert.strictEqual((await v(lead, o, 'x', [])).status, 403); ok('stocktake is for admins only');
    { const mk = await v(lead, 'saveItem', { name: 'Leader item', total: 2, value: 50 }), id = mk.item.id, old = mk.state.items.find(i => i.id !== id).id; assert(mk.ok && (await v(lead, 'saveItem', { id, name: 'Leader item', total: 3, value: 50 })).ok);
      assert(!(await v(lead, 'saveItem', { id: old, name: 'Mine now', total: 1 })).ok && !(await v(lead, 'addTask', id, 'Check', 30)).ok); for (const o of ['deleteItem', 'deleteKit', 'renewRegos']) assert.strictEqual((await v(lead, o, id)).status, 403); ok('leaders change only items they added; maintenance needs a team');
      const see = (await viewer('/api/state')).state; assert(see.items.length && !see.log.length && see.items.every(i => i.value === undefined) && see.patrols.every(p => !p.members.length)); assert.strictEqual((await viewer('/api/archive', { kind: 'log' })).status, 403); ok('viewers are not sent the log, values, members or archive'); }
    const k = await v(admin, 'saveStocktake', { start: far }); assert(k.ok, k.error);
    const it = k.state.items.find(i => !i.kind && !i.needsDriver && !(i.needs || []).length), bk = { itemId: it.id, qty: 1, start: far, end: far, borrower: 'Repeat test' };
    assert(/stocktake/.test((await v(lead, 'createBooking', bk)).error)); ok('a stocktake blocks new bookings');
    const start = L.addDays(far, -21), r = await v(admin, 'createBooking', Object.assign({}, bk, { start, end: start, repeat: { every: 7, until: L.addDays(far, 7), skip: true } }));
    assert(r.ok, r.error); assert.deepStrictEqual([r.dates, r.skipped], [4, [far]]); assert(!r.state.log[0].msg.includes('undefined'));
    const c = await v(admin, 'cancelSeries', r.bookings[0].id); assert.strictEqual(c.count, 4); ok('repeat booking skips the stocktake, and cancels as a series');
    assert((await v(admin, 'deleteStocktake', k.id)).ok);
  }
  { // backups + hardening
    let r = await admin('/api/admin', { action: 'backupNow' }); assert(r.ok);
    r = await admin('/api/admin', { action: 'backupList' }); assert(r.ok && r.backups.length >= 1 && r.backups[0].kind === 'manual');
    const id = r.backups[0].id;
    const g = await admin('/api/admin', { action: 'backupGet', id }); assert(g.ok && Array.isArray(g.state.items)); ok('admin can take, list and download a backup');
    assert((await viewer('/api/admin', { action: 'backupList' })).status === 403); ok('only admins can see backups');
    // the nightly job (needs `wrangler dev --test-scheduled`): one nightly and one monthly copy, and running it again adds nothing
    if (process.env.NO_SCHEDULED !== '1') {
      const night = async () => { await fetch(BASE + '/__scheduled?cron=0+20+*+*+*'); await new Promise(res => setTimeout(res, 1500)); return (await admin('/api/admin', { action: 'backupList' })).backups; };
      let bl = await night(); bl = await night();
      assert.strictEqual(bl.filter(b => b.kind === 'auto').length, 1); assert.strictEqual(bl.filter(b => b.kind === 'monthly').length, 1);
      assert.strictEqual(bl.find(b => b.kind === 'monthly').taken.slice(0, 7), bl.find(b => b.kind === 'auto').taken.slice(0, 7)); ok('nightly job keeps one nightly and one monthly backup');
    }
    // released-version check, against a pretend GitHub on port 8799 (needs --var UPDATE_URL:http://localhost:8799/sw.js)
    if (process.env.NO_SCHEDULED !== '1') {
      let v = 999; const gh = require('http').createServer((q, s) => s.end(`const VERSION = 'v${v}';`)); await new Promise(res => gh.listen(8799, res));
      const check = async daysAgo => { assert((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=0+20+*+*+*&time=${Date.now() - daysAgo * 864e5}`)).ok); await new Promise(res => setTimeout(res, 1500)); return (await admin('/api/admin', { action: 'list' })).update; };
      const own = require('../public/logic.js').VERSION;
      v = own; assert.strictEqual(await check(5), null); v = 999; assert.strictEqual(await check(0), null);
      v = own; await check(5); v = 999; assert.deepStrictEqual(await check(3), { latest: 999 }); ok('admins are told when the copy has been behind for two days');
      gh.close(); assert.deepStrictEqual(await check(0), { latest: 999 }); ok('an unreachable GitHub changes nothing');
    }
    { // other calendars, read from a pretend calendar site on port 8798 (needs --var ALLOW_HTTP:1)
      const ev = (d, t) => `BEGIN:VEVENT\r\nUID:${t}\r\nDTSTART:${d.replace(/-/g, '')}T180000\r\nDURATION:PT1H\r\nRRULE:FREQ=WEEKLY;COUNT=3\r\nSUMMARY:${t}\r\nDESCRIPTION:phone 0400\r\nEND:VEVENT\r\n`;
      let hits = 0, body = () => 'BEGIN:VCALENDAR\r\n' + ev(today, 'Karate') + 'END:VCALENDAR\r\n'; const site = require('http').createServer((q, s) => { hits++; if (q.url !== '/secret.ics') s.statusCode = 404; s.end(body()); }); await new Promise(res => site.listen(8798, res));
      const save = o => admin('/api/admin', Object.assign({ action: 'calSave', name: 'Hall', url: 'http://localhost:8798/secret.ics', color: 1, vis: 'leaders' }, o)), list = async who => (await who('/api/calendars')).calendars;
      const inv = await admin('/api/admin', { action: 'invite', role: 'leader' }), leader = client(); assert((await leader('/api/join', { code: inv.code, name: 'Cal Leader', email: 'cal@example.com', password: 'calendar pass' })).ok);
      assert.strictEqual((await leader('/api/admin', { action: 'calSave' })).status, 403);
      for (const [o, re] of [[{ name: ' ' }, /name/], [{ url: 'nonsense' }, /iCal link/], [{ url: 'ftp://x.org/a.ics' }, /./], [{ url: 'https://calendar.google.com/calendar/embed?src=x' }, /Integrate calendar/], [{ url: 'http://localhost:8798/gone.ics' }, /refused the link \(404\)/]]) { r = await save(o); assert(!r.ok && re.test(r.error), JSON.stringify([o, r])); }
      const good = body; body = () => '<html>Sign in</html>'; r = await save({}); assert(!r.ok && /iCal/.test(r.error)); body = good; assert.strictEqual((await list(admin)).length, 0); ok('wrong calendar links are refused with a reason');
      r = await save({}); assert(r.ok && r.count === 3, JSON.stringify(r)); assert(!(await save({ name: 'hall' })).ok); const c = (await list(leader))[0]; assert.strictEqual(c.name, 'Hall');
      const h = hits; r = await leader('/api/calendars?id=' + c.id); assert(r.ok && r.events.length === 3 && r.events[0].t === 'Karate' && r.events[0].h === '18:00'); assert.strictEqual(hits, h); ok('leaders see an added calendar, from the stored copy');
      assert.deepStrictEqual(await list(viewer), []); assert.strictEqual((await viewer('/api/calendars?id=' + c.id)).status, 404); r = await save({ id: c.id, name: 'Hall hire', url: '', vis: 'all' }); assert(r.ok && r.count === undefined); assert.strictEqual((await list(viewer))[0].name, 'Hall hire'); ok('viewers see it only when it is for everyone; editing keeps the link');
      const all = JSON.stringify([await admin('/api/admin', { action: 'list' }), await admin('/api/calendars'), await admin('/api/calendars?id=' + c.id), await admin('/api/state')]); assert(!/secret\.ics|0400/.test(all) && /localhost/.test(all)); ok('the link and the descriptions never leave the server');
      assert.strictEqual((await client()('/api/calendars')).status, 401);
      assert((await admin('/api/admin', { action: 'calDelete', id: c.id })).ok); assert.deepStrictEqual(await list(admin), []); ok('a removed calendar is gone'); site.close();
    }
    { // merging categories: admins only, and calendar links follow
      const op = (who, op, ...args) => who('/api/op', { op, args, today }), id = (await op(admin, 'saveItem', { name: 'Merge me', total: 1, category: 'Zed, Other' })).item.id;
      const tok = (await admin('/api/feeds', { action: 'create', label: 'z', cats: ['Zed', 'Yak'] })).token, vt = (await viewer('/api/feeds', { action: 'create', label: 'v', cats: ['Zed', 'Keep'] })).token;
      assert.strictEqual((await op(viewer, 'mergeCategories', ['Zed'], 'Yak')).status, 403); r = await op(admin, 'mergeCategories', ['Zed'], 'Yak'); assert(r.ok, r.error); assert.strictEqual(r.state.items.find(i => i.id === id).category, 'Yak, Other');
      const cats = async (who, t) => (await who('/api/feeds', { action: 'list' })).feeds.find(f => f.token === t).cats; assert.deepStrictEqual(await cats(admin, tok), ['Yak']); assert.deepStrictEqual(await cats(viewer, vt), ['Yak', 'Keep']); ok('merging a category also updates calendar links limited to it');
      await op(admin, 'deleteItem', id); for (const [w, t] of [[admin, tok], [viewer, vt]]) await w('/api/feeds', { action: 'delete', token: t }); g.state = (await admin('/api/state')).state;
    }
    { // photos
      const jpg = k => Buffer.from([0xff, 0xd8, 0xff, 0xe0, k, 1, 2, 3, 4, 5, 6]).toString('base64'), d = k => ({ data: jpg(k), thumb: jpg(k + 1), today });
      const inv = await admin('/api/admin', { action: 'invite', role: 'leader' }), leader = client(); assert((await leader('/api/join', { code: inv.code, name: 'Pic Leader', email: 'pic@example.com', password: 'picture pass' })).ok);
      const op = (who, op, ...args) => who('/api/op', { op, args, today }); r = await op(admin, 'saveItem', { name: 'Photo tent', total: 2, tracked: true }); const id = r.item.id, find = x => x.state.items.find(i => i.id === id);
      const sess = (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'scout' }, body: JSON.stringify({ name: 'Pic Leader', password: 'picture pass' }) })).headers.get('set-cookie').split(';')[0], raw = (pid, c = sess) => fetch(BASE + '/api/photos/' + pid, { headers: { cookie: c } });
      for (const bad of [{ data: 'PHN2Zz4=' }, { data: '/9j/<script>' }, { thumb: '' }, { data: '/9j/' + 'A'.repeat(700000) }]) assert(!(await admin('/api/photos', Object.assign({ itemId: id }, d(1), bad))).ok); ok('only small JPEGs are accepted');
      assert.strictEqual((await viewer('/api/photos', Object.assign({ itemId: id }, d(1)))).status, 403); assert(!(await op(leader, 'setPhoto', { itemId: id }, 'a'.repeat(24))).ok); ok('viewers cannot add photos, and a made-up photo is refused');
      r = await leader('/api/photos', Object.assign({ itemId: id }, d(1))); assert(r.ok, r.error); const p1 = find(r).photo; let f = await raw(p1); assert.strictEqual(f.headers.get('content-type'), 'image/jpeg'); assert.strictEqual(Buffer.from(await f.arrayBuffer()).toString('base64'), jpg(1)); assert.strictEqual(Buffer.from(await (await raw(p1 + '/small')).arrayBuffer()).toString('base64'), jpg(2));
      assert.strictEqual((await raw(p1, 'x=1')).status, 401); ok('a leader adds a photo; signed-in people can see it, nobody else');
      assert(!(await leader('/api/photos', Object.assign({ itemId: id }, d(5)))).ok); r = await admin('/api/photos', Object.assign({ itemId: id }, d(7))); const p2 = find(r).photo; assert.notStrictEqual(p1, p2); assert.strictEqual((await raw(p1)).status, 404); assert.strictEqual((await raw(p2)).status, 200); ok('only an admin can replace it, and the old picture is deleted');
      r = await op(leader, 'reportUnitIssue', id, 1, 'Torn'); const q = await leader('/api/photos', Object.assign({ itemId: id, issueId: r.issueId }, d(9))); assert(q.ok && find(q).issues[0].photo); assert((await leader('/api/photos', Object.assign({ itemId: id, unit: 2 }, d(11)))).ok); ok('problems and numbered units have their own photos');
      r = await admin('/api/photos', { itemId: id, unit: 2, remove: true, today }); assert(r.ok && !find(r).units[2].photo);
      const both = await Promise.all([1, 2, 3].map(k => leader('/api/photos', Object.assign({ itemId: id, unit: 2 }, d(k * 20))))); assert.strictEqual(both.filter(x => x.ok).length, 1); const win = find((await admin('/api/state'))).units[2].photo; assert.strictEqual((await raw(win)).status, 200); ok('three people adding a photo at once: one is kept');
      assert((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=0+20+*+*+*`)).ok); await new Promise(res => setTimeout(res, 800)); assert.strictEqual((await raw(p2)).status, 200);
      const gone = await op(admin, 'deleteItem', id); assert((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=0+20+*+*+*`)).ok); await new Promise(res => setTimeout(res, 800)); assert.strictEqual((await raw(p2)).status, 200); assert((await op(admin, 'restoreItem', gone.removed)).ok); ok('the nightly tidy keeps photos in use, and those of an item deleted today'); await op(admin, 'deleteItem', id);
      { // loading a ZIP: pictures are held, then put on together
        const a = (await op(admin, 'saveItem', { name: 'Zip A', total: 2, tracked: true })).item.id, h = async (t, k) => ({ ...t, id: (await admin('/api/photos', { ...t, ...d(k), hold: true })).id });
        assert.strictEqual((await leader('/api/photos', { itemId: a, ...d(1), hold: true })).status, 403); const x = await h({ itemId: a }, 31), y = await h({ itemId: a, unit: 2 }, 33); assert.strictEqual((await leader('/api/photos', { attach: [x], today })).status, 403); assert(!(await op(admin, 'setPhotos', [[{ itemId: a }, x.id]])).ok);
        assert(!(await admin('/api/photos', { attach: [{ itemId: a, id: y.id }], today })).ok); assert(!(await admin('/api/photos', { attach: [{ ...x, id: 'f'.repeat(24) }], today })).ok);
        r = await admin('/api/photos', { attach: [x, y], today }); const i = r.state.items.find(q => q.id === a); assert(r.ok && r.done === 2 && i.photo === x.id && i.units[2].photo === y.id); const z = await h({ itemId: a }, 35); assert((await admin('/api/photos', { attach: [z], today })).ok); assert.strictEqual((await raw(x.id)).status, 404); assert.strictEqual((await raw(z.id)).status, 200); await op(admin, 'deleteItem', a); ok('photos from a file are put on together, by admins only');
      }
      g.state = (await admin('/api/state')).state;
    }
    const n0 = g.state.items.length;
    r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Temp thing', code: 'TT', total: 1 }], today }); assert(r.ok && r.state.items.length === n0 + 1);
    r = await admin('/api/admin', { action: 'backupRestore', id }); assert(r.ok);
    r = await admin('/api/state'); assert.strictEqual(r.state.items.length, n0);
    r = await admin('/api/admin', { action: 'backupList' }); assert(r.backups.some(b => b.kind === 'restore')); ok('restore rolls back and keeps a pre-restore copy');
    r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Big', code: 'BG', total: 1, notes: 'x'.repeat(120000) }], today }); assert(!r.ok); ok('oversized changes are refused');
    { // archive instead of delete
      const cur = (await admin('/api/state')).state;
      const old = { id: 'oldb1', itemId: cur.items[0].id, qty: 1, borrower: 'Archived Annie', purpose: 'Long ago', start: '2019-01-01', end: '2019-01-03', status: 'returned' };
      r = await admin('/api/op', { op: 'replaceState', args: [{ items: cur.items, bookings: cur.bookings.concat(old), log: cur.log }], today }); assert(r.ok);
      r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Nudge', code: 'NG', total: 1 }], today });
      assert(!r.state.bookings.some(b => b.id === 'oldb1'));
      r = await admin('/api/archive', { kind: 'booking', q: 'annie' }); assert(r.ok && r.rows.length === 1 && r.rows[0].data.borrower === 'Archived Annie'); ok('old bookings are archived, not deleted, and searchable');
      r = await admin('/api/archive', { kind: 'booking', q: 'nobody' }); assert(r.ok && r.rows.length === 0);
    }
    r = await admin('/api/op', { op: 'saveItem', args: [{ name: 'Rego trailer', code: 'RT', total: 1, kind: 'trailer' }], today }); const rt = r.state.items.find(i => i.name === 'Rego trailer');
    r = await viewer('/api/op', { op: 'renewRegos', args: [[{ itemId: rt.id, n: 1, date: '2030-01-01' }]], today }); assert.strictEqual(r.status, 403);
    r = await admin('/api/op', { op: 'renewRegos', args: [[{ itemId: rt.id, n: 1, date: '2030-01-01' }]], today }); assert(r.ok && r.state.items.find(i => i.id === rt.id).units[1].dates['Rego expiry'] === '2030-01-01'); ok('renew regos: leaders and admins only');
    r = await admin('/api/op', { op: 'replaceState', args: [{ items: [1], bookings: [] }], today }); assert(!r.ok); ok('import rejects malformed items');
  }
console.log(n + ' checks passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

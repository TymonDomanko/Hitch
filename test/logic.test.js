const assert = require('assert');
const L = require('../public/logic.js');
const T = '2026-12-05';
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const mk = () => {
  const s = L.newState();
  const tents = L.saveItem(s, { name: 'Patrol tent', code: 'PT', total: 5 }, T).item;
  return { s, tents };
};

t('item names are unique, codes optional', () => {
  const { s } = mk();
  assert(!L.saveItem(s, { name: 'patrol TENT', total: 1 }, T).ok);
  assert(L.saveItem(s, { name: 'Gazebo', total: 1 }, T).ok);
});
t('booking respects quantity and overlap', () => {
  const { s, tents } = mk();
  assert(L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-10', end: '2026-12-12', borrower: 'Beavers' }, T).ok);
  assert(!L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-12', end: '2026-12-14', borrower: 'Cubs' }, T).ok);
  assert(L.createBooking(s, { itemId: tents.id, qty: 2, start: '2026-12-12', end: '2026-12-14', borrower: 'Cubs' }, T).ok);
  assert(L.createBooking(s, { itemId: tents.id, qty: 5, start: '2026-12-13', end: '2026-12-14', borrower: 'x' }, T).ok === false);
  assert(L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-15', end: '2026-12-16', borrower: 'Scouts' }, T).ok);
});
t('peak handles a booking that starts mid-range', () => {
  const { s, tents } = mk();
  L.createBooking(s, { itemId: tents.id, qty: 2, start: '2026-12-10', end: '2026-12-11', borrower: 'A' }, T);
  L.createBooking(s, { itemId: tents.id, qty: 2, start: '2026-12-11', end: '2026-12-12', borrower: 'B' }, T);
  assert.strictEqual(L.available(tents, s.bookings, '2026-12-09', '2026-12-13', T), 1);
  assert.strictEqual(L.available(tents, s.bookings, '2026-12-12', '2026-12-13', T), 3);
});
t('check out, partial return, full return', () => {
  const { s, tents } = mk();
  const b = L.createBooking(s, { itemId: tents.id, qty: 4, start: T, end: '2026-12-07', borrower: 'Cubs' }, T).booking;
  assert(L.checkOut(s, b.id, T).ok);
  assert.strictEqual(L.stock(tents, s.bookings, T).inStore, 1);
  assert(L.returnBooking(s, b.id, { qty: 3 }, '2026-12-07').ok);
  assert.strictEqual(b.status, 'out');
  assert.strictEqual(L.stock(tents, s.bookings, T).out, 1);
  assert(!L.returnBooking(s, b.id, { qty: 2 }, T).ok);
  assert(L.returnBooking(s, b.id, { qty: 1 }, '2026-12-08').ok);
  assert.strictEqual(b.status, 'returned');
});
t('damaged on return goes to maintenance and out of service', () => {
  const { s, tents } = mk();
  const b = L.createBooking(s, { itemId: tents.id, qty: 2, start: T, end: T, borrower: 'Cubs' }, T).booking;
  L.checkOut(s, b.id, T);
  const r = L.returnBooking(s, b.id, { qty: 2, damaged: [{ qty: 1, note: 'torn flysheet' }] }, T);
  assert.strictEqual(r.flagged, 1);
  assert.strictEqual(L.stock(tents, s.bookings, T).oos, 1);
  assert.strictEqual(L.stock(tents, s.bookings, T).inStore, 4);
  assert(L.maintenanceList(s.items, T).some(m => m.kind === 'issue'));
  assert(!L.returnBooking(s, b.id, { qty: 1 }, T).ok);
  L.resolveIssue(s, tents.id, tents.issues[0].id, 'patched', T);
  assert.strictEqual(L.stock(tents, s.bookings, T).oos, 0);
});
t('cannot return more damaged than returned', () => {
  const { s, tents } = mk();
  const b = L.createBooking(s, { itemId: tents.id, qty: 2, start: T, end: T, borrower: 'C' }, T).booking;
  L.checkOut(s, b.id, T);
  assert(!L.returnBooking(s, b.id, { qty: 1, damaged: [{ qty: 2 }] }, T).ok);
});
t('overdue not returned + booked soon => shortfall alert', () => {
  const { s, tents } = mk();
  const a = L.createBooking(s, { itemId: tents.id, qty: 4, start: '2026-11-28', end: '2026-11-30', borrower: 'Explorers' }, '2026-11-20').booking;
  L.checkOut(s, a.id, '2026-11-28');
  const b = L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-08', end: '2026-12-09', borrower: 'Cubs' }, '2026-11-20');
  assert(b.ok);
  const al = L.alerts(s, T, 7);
  assert(al.some(x => x.type === 'overdue'));
  assert(al.some(x => x.type === 'bookedSoon'));
  const sf = al.find(x => x.type === 'shortfall');
  assert(sf && /Explorers/.test(sf.detail) && sf.level === 'danger');
  L.returnBooking(s, a.id, { qty: 4 }, T);
  assert(!L.alerts(s, T, 7).some(x => x.type === 'shortfall'));
});
t('booked outside the window does not alert', () => {
  const { s, tents } = mk();
  L.createBooking(s, { itemId: tents.id, qty: 1, start: '2026-12-30', end: '2026-12-31', borrower: 'X' }, T);
  assert(!L.alerts(s, T, 7).some(x => x.type === 'bookedSoon'));
});
t('recurring maintenance becomes due and resets when done', () => {
  const { s, tents } = mk();
  L.addTask(s, tents.id, 'Check pegs & guylines', 30, '2026-10-01');
  let m = L.maintenanceList(s.items, T).find(x => x.kind === 'task');
  assert.strictEqual(m.state, 'overdue');
  assert(L.alerts(s, T).some(x => x.type === 'taskOverdue'));
  L.completeTask(s, tents.id, tents.tasks[0].id, '', T);
  m = L.maintenanceList(s.items, T).find(x => x.kind === 'task');
  assert.strictEqual(m.state, 'ok');
  assert.strictEqual(m.due, '2027-01-04');
});
t('low stock level alert', () => {
  const { s, tents } = mk();
  tents.minLevel = 5; L.reportIssue(s, tents.id, 1, 'broken pole', T);
  assert(L.alerts(s, T).some(x => x.type === 'low'));
});
t('cannot delete item with active bookings; cancel works', () => {
  const { s, tents } = mk();
  const b = L.createBooking(s, { itemId: tents.id, qty: 1, start: T, end: T, borrower: 'X' }, T).booking;
  assert(!L.deleteItem(s, tents.id, T).ok);
  assert(L.cancelBooking(s, b.id, T).ok);
  assert(L.deleteItem(s, tents.id, T).ok);
});
t('patrols, events and event patrols can be assigned items', () => {
  const { s, tents } = mk();
  const p = L.savePatrol(s, { name: 'Eagles', members: 'Sam, Jo\nSam\n  Lee ' }, T);
  assert(p.ok); assert.deepStrictEqual(s.patrols[0].members, ['Sam', 'Jo', 'Lee']);
  assert(!L.savePatrol(s, { name: 'eagles' }, T).ok);
  const ev = L.saveEvent(s, { name: 'Summer Camp', start: '2026-12-10', end: '2026-12-14' }, T);
  assert(!L.saveEvent(s, { name: 'X', start: '2026-12-10', end: '2026-12-01' }, T).ok);
  const ep = L.saveEventPatrol(s, { eventId: ev.id, name: 'Owls', members: ['Al', 'Bea'] }, T);
  assert(!L.saveEventPatrol(s, { eventId: ev.id, name: 'OWLS' }, T).ok);
  const mk3 = (assign, qty) => L.createBooking(s, { itemId: tents.id, qty, start: '2026-12-10', end: '2026-12-11', assign }, T);
  const b1 = mk3({ type: 'patrol', patrolId: p.id }, 1); assert(b1.ok && b1.booking.borrower === 'Eagles');
  const b2 = mk3({ type: 'event', eventId: ev.id }, 1); assert(b2.booking.borrower === 'Summer Camp');
  const b3 = mk3({ type: 'eventPatrol', eventId: ev.id, epId: ep.id }, 1); assert(b3.booking.borrower === 'Summer Camp – Owls');
  assert.deepStrictEqual(L.membersFor(s, b3.booking.assign), ['Al', 'Bea']);
  assert(!mk3({ type: 'patrol', patrolId: 'nope' }, 1).ok);
  assert(!L.createBooking(s, { itemId: tents.id, qty: 1, start: T, end: T }, T).ok); // still needs a borrower
  // renaming flows through to bookings; deleting is blocked while in use
  L.saveEvent(s, { id: ev.id, name: 'Winter Camp', start: '2026-12-10', end: '2026-12-14' }, T);
  assert.strictEqual(b3.booking.borrower, 'Winter Camp – Owls');
  assert(!L.deleteEventPatrol(s, ev.id, ep.id, T).ok);
  assert(!L.deleteEvent(s, ev.id, T).ok);
  assert(!L.deletePatrol(s, p.id, T).ok);
  [b1, b2, b3].forEach(b => L.cancelBooking(s, b.booking.id, T));
  assert(L.deleteEventPatrol(s, ev.id, ep.id, T).ok && L.deleteEvent(s, ev.id, T).ok && L.deletePatrol(s, p.id, T).ok);
  assert.strictEqual(b3.booking.borrower, 'Winter Camp – Owls'); // history keeps its label
});
t('old data without patrols/events still works', () => {
  const s = { items: [], bookings: [], log: [], settings: {} };
  assert(L.savePatrol(s, { name: 'Hawks' }, T).ok && s.patrols.length === 1);
});
t('mass booking is all-or-nothing and merges duplicate lines', () => {
  const { s, tents } = mk();
  const stove = L.saveItem(s, { name: 'Stove', total: 3 }, T).item;
  const p = L.savePatrol(s, { name: 'Eagles' }, T);
  const base = { assign: { type: 'patrol', patrolId: p.id }, start: '2026-12-10', end: '2026-12-12', purpose: 'Camp' };
  let r = L.createBookings(s, Object.assign({ lines: [{ itemId: tents.id, qty: 2 }, { itemId: stove.id, qty: 3 }, { itemId: tents.id, qty: 1 }, { itemId: stove.id, qty: 0 }] }, base), T);
  assert(r.ok && r.count === 2 && s.bookings.length === 2);
  assert.strictEqual(s.bookings.find(b => b.itemId === tents.id).qty, 3);
  assert(s.bookings.every(b => b.borrower === 'Eagles' && b.purpose === 'Camp'));
  // second request: tents fit (2 left) but stoves don't -> nothing is booked
  r = L.createBookings(s, Object.assign({ lines: [{ itemId: tents.id, qty: 2 }, { itemId: stove.id, qty: 1 }] }, base), T);
  assert(!r.ok && /Stove/.test(r.error)); assert.strictEqual(s.bookings.length, 2);
  assert(!L.createBookings(s, Object.assign({ lines: [] }, base), T).ok);
  assert(!L.createBookings(s, { lines: [{ itemId: tents.id, qty: 1 }], start: T, end: T }, T).ok); // needs a borrower
});
t('book + check out in one step', () => {
  const { s, tents } = mk();
  let r = L.createBooking(s, { itemId: tents.id, qty: 3, start: T, end: '2026-12-07', borrower: 'Cubs', checkOut: true }, T);
  assert(r.ok && r.booking.status === 'out'); assert.strictEqual(L.stock(tents, s.bookings, T).inStore, 2);
  r = L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-09', end: '2026-12-10', borrower: 'X', checkOut: true }, T);
  assert(!r.ok && /starts today/.test(r.error)); assert.strictEqual(s.bookings.length, 1);
  L.reportIssue(s, tents.id, 1, 'pole', T); // 1 out of service, 3 out -> 1 in store
  r = L.createBooking(s, { itemId: tents.id, qty: 2, start: T, end: T, borrower: 'Y', checkOut: true }, T);
  assert(!r.ok && /Only 1/.test(r.error)); assert.strictEqual(s.bookings.length, 1);
});
t('mass booking can check everything out too', () => {
  const { s, tents } = mk();
  const st = L.saveItem(s, { name: 'Stove', total: 2 }, T).item;
  const r = L.createBookings(s, { borrower: 'Scouts', start: T, end: T, checkOut: true, lines: [{ itemId: tents.id, qty: 2 }, { itemId: st.id, qty: 2 }] }, T);
  assert(r.ok && s.bookings.every(b => b.status === 'out'));
});
t('mass check-out and mass return are all-or-nothing', () => {
  const { s, tents } = mk();
  const st = L.saveItem(s, { name: 'Stove', total: 2 }, T).item;
  const mkb = (it, qty) => L.createBooking(s, { itemId: it.id, qty, start: T, end: T, borrower: 'Cubs' }, T).booking;
  const b1 = mkb(tents, 2), b2 = mkb(st, 2);
  L.reportIssue(s, st.id, 1, 'leak', T); // only 1 stove usable now
  let r = L.checkOutMany(s, [b1.id, b2.id], T);
  assert(!r.ok && /Stove/.test(r.error)); assert(s.bookings.every(b => b.status === 'booked')); // b1 not checked out either
  L.resolveIssue(s, st.id, st.issues[0].id, '', T);
  r = L.checkOutMany(s, [b1.id, b2.id, b1.id], T); assert(r.ok && r.count === 2);
  assert(!L.checkOutMany(s, [b1.id], T).ok);
  r = L.returnMany(s, [{ id: b1.id, qty: 2, damaged: [{ qty: 1, note: 'torn' }] }, { id: b2.id, qty: 5 }], T);
  assert(!r.ok && /Stove/.test(r.error)); assert(s.bookings.every(b => b.status === 'out')); assert.strictEqual(tents.issues.length, 0);
  r = L.returnMany(s, [{ id: b1.id, qty: 2, damaged: [{ qty: 1, note: 'torn' }] }, { id: b2.id, qty: 1 }], T);
  assert(r.ok && r.count === 2 && r.flagged === 1);
  assert.strictEqual(b1.status, 'returned'); assert.strictEqual(b2.status, 'out'); assert.strictEqual(L.oos(tents), 1);
  assert(!L.returnMany(s, [], T).ok);
});
t('moving an event return date updates its bookings, checking stock', () => {
  const { s, tents } = mk();
  const ev = L.saveEvent(s, { name: 'Camp', start: '2026-12-10', end: '2026-12-12' }, T);
  const ep = L.saveEventPatrol(s, { eventId: ev.id, name: 'Owls' }, T);
  const a = L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-10', end: '2026-12-12', assign: { type: 'event', eventId: ev.id } }, T).booking;
  const b = L.createBooking(s, { itemId: tents.id, qty: 1, start: '2026-12-10', end: '2026-12-12', assign: { type: 'eventPatrol', eventId: ev.id, epId: ep.id } }, T).booking;
  const other = L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-14', end: '2026-12-15', borrower: 'Cubs' }, T).booking;
  // extending to the 14th collides with Cubs' 3 tents (4 + 3 > 5): nothing moves
  let r = L.moveEventReturn(s, ev.id, '2026-12-14', T);
  assert(!r.ok && /Patrol tent/.test(r.error)); assert.strictEqual(a.end, '2026-12-12'); assert.strictEqual(s.events[0].end, '2026-12-12');
  // extending to the 13th is fine
  r = L.moveEventReturn(s, ev.id, '2026-12-13', T);
  assert(r.ok && r.count === 2 && a.end === '2026-12-13' && b.end === '2026-12-13' && s.events[0].end === '2026-12-13');
  assert.strictEqual(other.end, '2026-12-15');
  // shortening is allowed, but not before the start
  assert(L.moveEventReturn(s, ev.id, '2026-12-11', T).ok && a.end === '2026-12-11');
  assert(!L.moveEventReturn(s, ev.id, '2026-12-09', T).ok);
  assert(!L.moveEventReturn(s, ev.id, 'nope', T).ok);
  // an overdue item out for the event is no longer overdue once the date is moved forward
  L.checkOut(s, a.id, '2026-12-10');
  assert(L.alerts(s, '2026-12-12', 7).some(x => x.type === 'overdue'));
  assert(L.moveEventReturn(s, ev.id, '2026-12-13', '2026-12-12').ok);
  assert(!L.alerts(s, '2026-12-12', 7).some(x => x.type === 'overdue'));
});
t('compulsory checklist must be fully ticked to return', () => {
  const s = L.newState();
  assert(!L.saveItem(s, { name: 'Tent', total: 2, checklistMode: 'compulsory', checklist: '  ' }, T).ok); // nothing to tick
  const it = L.saveItem(s, { name: 'Tent', total: 2, checklistMode: 'compulsory', checklist: 'Pegs present\n\nNo tears' }, T).item;
  assert.strictEqual(it.checklistRequired, true); assert.deepStrictEqual(L.checklistLines(it), ['Pegs present', 'No tears']);
  const opt = L.saveItem(s, { name: 'Mug', total: 2, checklist: 'Clean' }, T).item; assert.strictEqual(opt.checklistRequired, false);
  const mk2 = (item, q) => { const b = L.createBooking(s, { itemId: item.id, qty: q, start: T, end: T, borrower: 'Cubs' }, T).booking; L.checkOut(s, b.id, T); return b; };
  const b = mk2(it, 1);
  let r = L.returnBooking(s, b.id, { qty: 1 }, T); assert(!r.ok && /checklist/.test(r.error));
  r = L.returnBooking(s, b.id, { qty: 1, checks: [true, false] }, T); assert(!r.ok);
  r = L.returnBooking(s, b.id, { qty: 1, checks: [true] }, T); assert(!r.ok);
  assert.strictEqual(b.status, 'out'); // nothing changed by the refused attempts
  r = L.returnBooking(s, b.id, { qty: 1, checks: [true, true] }, T); assert(r.ok && b.status === 'returned');
  // optional checklists never block, and damage can still be reported alongside a full tick
  const m = mk2(opt, 1); assert(L.returnBooking(s, m.id, { qty: 1 }, T).ok);
  const b2 = mk2(it, 1); assert(L.returnBooking(s, b2.id, { qty: 1, checks: [true, true], damaged: [{ qty: 1, note: 'torn' }] }, T).ok);
  // existing items with no setting behave as optional; mass return enforces it too
  const old = { id: 'x', name: 'Old', total: 1, checklist: 'A', issues: [], tasks: [], history: [] }; s.items.push(old);
  const b3 = mk2(old, 1); assert(L.returnMany(s, [{ id: b3.id, qty: 1 }], T).ok);
  const b4 = mk2(it, 1); r = L.returnMany(s, [{ id: b4.id, qty: 1 }], T); assert(!r.ok && /Tent/.test(r.error) && b4.status === 'out');
  assert(L.returnMany(s, [{ id: b4.id, qty: 1, checks: [true, true] }], T).ok);
});
t('old-style bundles become two-way "also book" links; booking brings companions, in equal numbers', () => {
  const s = L.newState();
  const bag = L.saveItem(s, { name: 'Sleeping bag', total: 10, bundle: 'Sleeping kit' }, T).item;
  const liner = L.saveItem(s, { name: 'Sleeping bag liner', total: 6, bundle: ' sleeping  KIT ' }, T).item;
  const mug = L.saveItem(s, { name: 'Mug', total: 10 }, T).item;
  assert.deepStrictEqual(L.needsOf(s, bag).map(n => n.item.name), ['Sleeping bag liner']);
  assert.deepStrictEqual(L.needsOf(s, liner).map(n => n.item.name), ['Sleeping bag']); assert(!('bundle' in bag));
  const base = { start: '2026-12-10', end: '2026-12-12', borrower: 'Cubs' };
  // booking just the bag books the liner too
  let r = L.createBooking(s, Object.assign({ itemId: bag.id, qty: 4 }, base), T);
  assert(r.ok && r.bookings.length === 2 && r.booking.itemId === bag.id);
  assert(s.bookings.every(b => b.qty === 4 && b.status === 'booked'));
  assert(s.bookings[0].bundleGroup && s.bookings[0].bundleGroup === s.bookings[1].bundleGroup);
  // only 2 liners left: booking 3 bags fails as a whole, naming the short item
  r = L.createBooking(s, Object.assign({ itemId: bag.id, qty: 3 }, base), T);
  assert(!r.ok && /liner/.test(r.error)); assert.strictEqual(s.bookings.length, 2);
  // mass booking: unequal numbers are refused, equal ones accepted, missing companion added, others unaffected
  r = L.createBookings(s, Object.assign({ lines: [{ itemId: bag.id, qty: 2 }, { itemId: liner.id, qty: 1 }] }, base), T);
  assert(!r.ok && /needs 2× Sleeping bag liner/.test(r.error));
  r = L.createBookings(s, Object.assign({ lines: [{ itemId: liner.id, qty: 2 }, { itemId: mug.id, qty: 5 }] }, base), T);
  assert(r.ok && r.count === 3); assert(s.bookings.filter(b => b.borrower === 'Cubs' && b.itemId === bag.id).length === 2);
  assert(!r.bookings.find(b => b.itemId === mug.id).bundleGroup);
  // cancelling one cancels its partner (but not other bundles' or unrelated bookings)
  const first = s.bookings[0]; const c = L.cancelBooking(s, first.id, T);
  assert(c.ok && c.count === 2); assert.strictEqual(s.bookings.filter(b => b.status === 'cancelled').length, 2);
  assert.strictEqual(s.bookings.filter(b => b.status === 'booked').length, 3 + 0);
  // a partner already collected stays out; the rest still cancels
  const g = L.createBooking(s, Object.assign({ itemId: bag.id, qty: 1, start: T, end: T }, { borrower: 'Y' }), T);
  const bagB = g.bookings.find(b => b.itemId === bag.id), linB = g.bookings.find(b => b.itemId === liner.id);
  L.checkOut(s, linB.id, T); const c2 = L.cancelBooking(s, bagB.id, T);
  assert(c2.ok && c2.count === 1 && linB.status === 'out');
  // plain items are unaffected
  assert(L.createBooking(s, Object.assign({ itemId: mug.id, qty: 1 }, base), T).bookings === undefined);
  // checking out right away books and hands over the whole bundle
  const co = L.createBooking(s, { itemId: bag.id, qty: 1, start: T, end: T, borrower: 'Z', checkOut: true }, T);
  assert(co.ok && co.bookings.every(b => b.status === 'out'));
});
t('also-book links are one-way unless both ways; ratios, multiple links, edits and deleting', () => {
  const s = L.newState();
  const bottle = L.saveItem(s, { name: 'Gas bottle', total: 6 }, T).item;
  const stove = L.saveItem(s, { name: 'Stove', total: 4, needs: [{ itemId: bottle.id, per: 1 }] }, T).item;
  const lamp = L.saveItem(s, { name: 'Lantern', total: 4, needs: [{ itemId: bottle.id, per: 2 }] }, T).item;
  const base = { start: '2026-12-10', end: '2026-12-12', borrower: 'Cubs' };
  assert.deepStrictEqual(L.needsOf(s, bottle), []); // booking a bottle never drags a stove in
  let r = L.createBooking(s, Object.assign({ itemId: bottle.id, qty: 2 }, base), T);
  assert(r.ok && r.bookings === undefined);
  // one bottle can serve several items: each is its own "also book" link
  r = L.createBooking(s, Object.assign({ itemId: lamp.id, qty: 2 }, base), T); // 2 lanterns × 2 bottles
  assert(r.ok && r.bookings.length === 2 && r.bookings.find(b => b.itemId === bottle.id).qty === 4);
  // only 6 - 2 - 4 = 0 bottles left, so a stove can't be booked and nothing changes
  const n = s.bookings.length; r = L.createBooking(s, Object.assign({ itemId: stove.id, qty: 1 }, base), T);
  assert(!r.ok && /Gas bottle/.test(r.error) && s.bookings.length === n);
  assert.strictEqual(L.maxBookable(s, stove, base.start, base.end, T).max, 0);
  assert.strictEqual(L.maxBookable(s, lamp, '2026-12-20', '2026-12-21', T).max, 3);
  // editing the lantern quantity moves its bottles in step (ratio 2)
  const lb = s.bookings.find(b => b.itemId === lamp.id), gid = lb.bundleGroup;
  assert(L.editBooking(s, lb.id, { start: base.start, end: base.end, qty: 1, borrower: 'Cubs' }, T).ok);
  assert.strictEqual(s.bookings.filter(b => b.bundleGroup === gid).map(b => b.qty).sort().join(), '1,2');
  const I = it => s.items.find(i => i.id === it.id); // editBooking swaps in a fresh copy of the state
  // a link can't point at itself; a both-ways link adds the reverse, switching it off removes it
  L.saveItem(s, { id: stove.id, name: 'Stove', total: 4, needs: [{ itemId: stove.id, per: 1 }, { itemId: bottle.id, per: 1, both: true }] }, T);
  assert.strictEqual(I(stove).needs.length, 1); assert.deepStrictEqual(I(bottle).needs, [{ itemId: stove.id, per: 1 }]);
  L.saveItem(s, { id: stove.id, name: 'Stove', total: 4, needs: [{ itemId: bottle.id, per: 1 }] }, T);
  assert.strictEqual(I(bottle).needs.length, 0);
  // circular links that keep growing are refused; deleting an item cleans up links
  L.saveItem(s, { id: bottle.id, name: 'Gas bottle', total: 6, needs: [{ itemId: stove.id, per: 2 }] }, T);
  assert(!L.createBooking(s, Object.assign({ itemId: stove.id, qty: 1 }, base, { start: '2027-01-01', end: '2027-01-02' }), T).ok);
  assert(L.deleteItem(s, lamp.id, T).ok === false); // still has bookings
  L.cancelBooking(s, s.bookings.find(b => b.itemId === lamp.id).id, T);
  assert(L.deleteItem(s, stove.id, T).ok); assert(!(I(bottle).needs || []).length);
});
t('checklist lines are pass/fail; a fail must be flagged for maintenance', () => {
  const s = L.newState();
  const it = L.saveItem(s, { name: 'Tent', total: 4, checklistMode: 'compulsory', checklist: 'Pegs present\nNo tears\nDry' }, T).item;
  const opt = L.saveItem(s, { name: 'Mug', total: 4, checklist: 'Clean' }, T).item;
  const out = (item, q = 1) => { const b = L.createBooking(s, { itemId: item.id, qty: q, start: T, end: T, borrower: 'Cubs' }, T).booking; L.checkOut(s, b.id, T); return b; };
  let b = out(it, 2);
  assert(!L.returnBooking(s, b.id, { qty: 2, checks: ['pass', 'pass', ''] }, T).ok);              // compulsory: every line answered
  assert(!L.returnBooking(s, b.id, { qty: 2, checks: ['pass', 'fail', 'pass'] }, T).ok);           // a fail needs affected units
  assert(/No tears/.test(L.returnBooking(s, b.id, { qty: 2, checks: ['pass', 'fail', 'pass'] }, T).error));
  assert.strictEqual(b.status, 'out'); assert.strictEqual(it.issues.length, 0);
  let r = L.returnBooking(s, b.id, { qty: 2, checks: ['pass', 'fail', 'pass'], damaged: [{ qty: 1, note: 'flysheet ripped' }] }, T);
  assert(r.ok && r.flagged === 1 && b.status === 'returned');
  assert.strictEqual(it.issues[0].note, 'Failed: No tears – flysheet ripped');
  assert.deepStrictEqual(b.checkLog[0].results.map(x => x.result), ['pass', 'fail', 'pass']);
  // all pass is fine; older clients sending true still count as pass
  b = out(it); assert(L.returnBooking(s, b.id, { qty: 1, checks: ['pass', 'pass', 'pass'] }, T).ok);
  b = out(it); assert(L.returnBooking(s, b.id, { qty: 1, checks: [true, true, true] }, T).ok);
  // optional: may skip, but a fail still needs flagging
  b = out(opt); assert(L.returnBooking(s, b.id, { qty: 1 }, T).ok);
  b = out(opt); assert(!L.returnBooking(s, b.id, { qty: 1, checks: ['fail'] }, T).ok);
  assert(L.returnBooking(s, b.id, { qty: 1, checks: ['fail'], damaged: [{ qty: 1 }] }, T).ok);
  assert.strictEqual(opt.issues[0].note, 'Failed: Clean');
  // mass return follows the same rules
  b = out(it); assert(!L.returnMany(s, [{ id: b.id, qty: 1, checks: ['pass', 'fail', 'pass'] }], T).ok);
  assert(L.returnMany(s, [{ id: b.id, qty: 1, checks: ['pass', 'fail', 'pass'], damaged: [{ qty: 1 }] }], T).ok);
});
t('editing bookings: owner or admin only; out bookings only move the return date', () => {
  const { s, tents } = mk();
  const g = id => s.bookings.find(x => x.id === id);
  s.actor = 'Sam'; s.actorRole = 'leader';
  const b = L.createBooking(s, { itemId: tents.id, qty: 3, start: '2026-12-10', end: '2026-12-12', borrower: 'Beavers' }, T).booking;
  const c = L.createBooking(s, { itemId: tents.id, qty: 2, start: '2026-12-10', end: '2026-12-12', borrower: 'Cubs' }, T).booking;
  // owner can change dates/qty, but not beyond what is free (their own 3 don't count against them)
  assert(L.editBooking(s, b.id, { start: '2026-12-11', end: '2026-12-13', qty: 3, borrower: 'Beavers', purpose: 'Camp' }, T).ok);
  assert.strictEqual(g(b.id).purpose, 'Camp'); assert.strictEqual(g(b.id).start, '2026-12-11');
  assert(!L.editBooking(s, b.id, { start: '2026-12-11', end: '2026-12-13', qty: 4, borrower: 'Beavers' }, T).ok);
  assert.strictEqual(g(b.id).qty, 3); // failed edit changes nothing
  assert(!L.editBooking(s, b.id, { start: '2026-12-14', end: '2026-12-13', qty: 3, borrower: 'Beavers' }, T).ok);
  // someone else can't, an admin can
  s.actor = 'Alex'; s.actorRole = 'leader';
  assert(!L.editBooking(s, b.id, { start: g(b.id).start, end: g(b.id).end, qty: 1, borrower: 'x' }, T).ok);
  s.actorRole = 'admin';
  assert(L.editBooking(s, b.id, { start: g(b.id).start, end: g(b.id).end, qty: 1, borrower: 'Beavers' }, T).ok);
  assert.strictEqual(g(b.id).qty, 1);
  // once out: only end date and purpose
  const d = L.createBooking(s, { itemId: tents.id, qty: 1, start: T, end: T, borrower: 'Troop' }, T).booking;
  assert(L.checkOut(s, d.id, T).ok);
  assert(L.editBooking(s, d.id, { start: '2030-01-01', end: '2026-12-08', qty: 4, borrower: 'Hacker', purpose: 'Longer' }, T).ok);
  assert.strictEqual(g(d.id).end, '2026-12-08'); assert.strictEqual(g(d.id).start, T); assert.strictEqual(g(d.id).qty, 1); assert.strictEqual(g(d.id).borrower, 'Troop');
  assert(!L.editBooking(s, 'nope', {}, T).ok);
});
t('email digest lists what needs action and what is coming up', () => {
  const s = L.newState();
  const tent = L.saveItem(s, { name: 'Tent', total: 3 }, T).item;
  let d = L.digest(s, T, 7, '1st Test');
  assert.strictEqual(d.count, 0); assert(/all clear/.test(d.subject)); assert(/Nothing needs attention/.test(d.text));
  const b = L.createBooking(s, { itemId: tent.id, qty: 1, start: '2026-12-01', end: '2026-12-03', borrower: 'Cubs <b>' }, '2026-12-01').booking;
  L.checkOut(s, b.id, '2026-12-01');
  L.createBooking(s, { itemId: tent.id, qty: 1, start: '2026-12-08', end: '2026-12-09', borrower: 'Scouts' }, T);
  d = L.digest(s, T, 7, '1st Test');
  assert(d.urgent === 1 && /1 thing needs attention/.test(d.subject));
  assert(/NEEDS ACTION[\s\S]*not returned[\s\S]*COMING UP[\s\S]*booked in/.test(d.text));
  assert(d.html.includes('Cubs &lt;b&gt;') && !d.html.includes('Cubs <b>')); // names are escaped
});
t('individually tracked units: per-unit problems and scan check-out', () => {
  const s = L.newState();
  const tent = L.saveItem(s, { name: 'Bell tent', total: 4, tracked: 'on' }, T).item;
  const plain = L.saveItem(s, { name: 'Mug', total: 4 }, T).item;
  assert(tent.tracked && !plain.tracked && L.unitName(tent, 3) === 'Bell tent #3');
  // a problem on one unit takes just that unit out of service
  assert(L.reportUnitIssue(s, tent.id, 3, 'Zip broken', T).ok);
  assert(!L.reportUnitIssue(s, tent.id, 3, 'again', T).ok); assert(!L.reportUnitIssue(s, tent.id, 9, 'x', T).ok);
  assert(!L.reportUnitIssue(s, plain.id, 1, 'x', T).ok); assert(!L.reportUnitIssue(s, tent.id, 2, '  ', T).ok);
  assert.strictEqual(L.stock(tent, s.bookings, T).oos, 1); assert.strictEqual(L.unitInfo(s, tent, 3).state, 'oos');
  assert(/Bell tent #3 needs repair/.test(L.alerts(s, T, 7).find(a => a.type === 'issue').title));
  // scanning checks the booking out and tags the unit; further scans add units until the booking is full
  const b = L.createBooking(s, { itemId: tent.id, qty: 2, start: T, end: T, borrower: 'Owls' }, T).booking;
  assert(!L.scanCheckOut(s, b.id, 3, T).ok && b.status === 'booked'); // out of service
  assert(L.scanCheckOut(s, b.id, 1, T).ok && b.status === 'out' && b.units.join() === '1');
  assert(!L.scanCheckOut(s, b.id, 1, T).ok); // already on it
  const b2 = L.createBooking(s, { itemId: tent.id, qty: 1, start: T, end: T, borrower: 'Cubs' }, T).booking;
  assert(!L.scanCheckOut(s, b2.id, 1, T).ok && b2.status === 'booked'); // #1 is with Owls
  assert(L.scanCheckOut(s, b.id, 2, T).ok && b.units.join() === '1,2');
  assert(!L.scanCheckOut(s, b.id, 4, T).ok); // booking is full
  assert.strictEqual(L.unitInfo(s, tent, 2).held.borrower, 'Owls'); assert.strictEqual(L.unitInfo(s, tent, 4).state, 'store');
  // returning frees the units; fixing frees #3
  assert(L.returnBooking(s, b.id, { qty: 2 }, T).ok); assert.strictEqual(L.unitInfo(s, tent, 1).state, 'store');
  assert(L.resolveIssue(s, tent.id, tent.issues[0].id, 'new zip', T).ok); assert.strictEqual(L.unitInfo(s, tent, 3).state, 'store');
});
t('return states: each returned unit must be given a state; mass return and partial returns', () => {
  const s = L.newState();
  const gas = L.saveItem(s, { name: 'Gas bottle', total: 8, returnStates: 'Full, partial ,Empty, full' }, T).item;
  assert.deepStrictEqual(gas.returnStates, ['Full', 'partial', 'Empty']);
  const mug = L.saveItem(s, { name: 'Mug', total: 4 }, T).item;
  const out = (it, q) => { const b = L.createBooking(s, { itemId: it.id, qty: q, start: T, end: T, borrower: 'Cubs' }, T).booking; assert(L.checkOut(s, b.id, it.returnStates.length ? { [it.returnStates[0]]: q } : null, T).ok); return b; };
  let b = out(gas, 6);
  assert(!L.returnBooking(s, b.id, { qty: 6 }, T).ok);                                         // no states given
  assert(!L.returnBooking(s, b.id, { qty: 6, states: { Full: 2, partial: 2, Empty: 1 } }, T).ok); // adds up to 5, not 6
  assert(!L.returnBooking(s, b.id, { qty: 6, states: { Full: 7, Bogus: 1 } }, T).ok);            // unknown names are ignored
  assert.strictEqual(b.status, 'out'); assert.strictEqual(b.returned || 0, 0);                   // failed returns change nothing
  assert(L.returnBooking(s, b.id, { qty: 4, states: { Full: 2, partial: 2 } }, T).ok && b.status === 'out');
  assert(L.returnBooking(s, b.id, { qty: 2, states: { Empty: 2 } }, T).ok && b.status === 'returned');
  assert.deepStrictEqual(b.stateLog.map(l => l.states), [{ Full: 2, partial: 2 }, { Empty: 2 }]);
  assert(/4 returned|returned 2× Gas bottle \(2 Empty\)/.test(s.log[0].msg));
  // items without states are unaffected
  const m = out(mug, 2); assert(L.returnBooking(s, m.id, { qty: 2 }, T).ok && !m.stateLog);
  // mass return: 2 full / 2 partial / 2 empty for six, all or nothing
  L.setLevels(s, gas.id, {}, T); // forget the tally so these can go out as Full
  b = out(gas, 6); const m2 = out(mug, 1);
  assert(!L.returnMany(s, [{ id: m2.id, qty: 1 }, { id: b.id, qty: 6, states: { Full: 2 } }], T).ok && m2.status === 'out');
  assert(L.returnMany(s, [{ id: m2.id, qty: 1 }, { id: b.id, qty: 6, states: { Full: 2, partial: 2, Empty: 2 } }], T).ok);
  assert.deepStrictEqual(s.bookings.find(x => x.id === b.id).stateLog[0].states, { Full: 2, partial: 2, Empty: 2 });
  // states can be cleared again
  L.saveItem(s, { id: gas.id, name: 'Gas bottle', total: 8, returnStates: '' }, T); assert.deepStrictEqual(gas.returnStates, []);
});
t('pickup states: needed when something with states goes out, and a running tally of what is in store', () => {
  const s = L.newState();
  const gas = L.saveItem(s, { name: 'Gas bottle', total: 10, returnStates: 'Full, Partial, Empty' }, T).item;
  const mug = L.saveItem(s, { name: 'Mug', total: 4 }, T).item;
  const bk = (it, q, extra) => L.createBooking(s, Object.assign({ itemId: it.id, qty: q, start: T, end: T, borrower: 'Cubs' }, extra), T);
  assert.deepStrictEqual(L.levelsInStore(s, gas, T), { counts: {}, unrecorded: 10, inStore: 10, ready: 10, needAction: 0 });
  assert(L.setLevels(s, gas.id, { Full: 6, Partial: 2, Empty: 2 }, T).ok && !L.setLevels(s, gas.id, { Full: 11 }, T).ok);
  assert.deepStrictEqual(L.levelsInStore(s, gas, T).counts, { Full: 6, Partial: 2, Empty: 2 });
  // taking 4 bottles: must say what state they are in, and they leave the tally
  let b = bk(gas, 4).booking;
  assert(!L.checkOut(s, b.id, null, T).ok && !L.checkOut(s, b.id, { Full: 3 }, T).ok && b.status === 'booked');
  assert(L.checkOut(s, b.id, { Full: 4 }, T).ok && b.status === 'out'); assert.deepStrictEqual(b.pickup, { Full: 4 });
  assert.deepStrictEqual(L.levelsInStore(s, gas, T), { counts: { Full: 2, Partial: 2, Empty: 2 }, unrecorded: 0, inStore: 6, ready: 6, needAction: 0 });
  // they come back used: 1 full, 1 partial, 2 empty -> tally goes up by those
  assert(L.returnBooking(s, b.id, { qty: 4, states: { Full: 1, Partial: 1, Empty: 2 } }, T).ok);
  assert.deepStrictEqual(L.levelsInStore(s, gas, T).counts, { Full: 3, Partial: 3, Empty: 4 });
  // old-style callers and things without states still work; mass check-out takes states per booking
  const m = bk(mug, 1).booking; assert(L.checkOut(s, m.id, T).ok && m.status === 'out' && !m.pickup);
  const g2 = bk(gas, 3).booking, m2 = bk(mug, 1).booking;
  assert(!L.checkOutMany(s, [m2.id, { id: g2.id }], T).ok && m2.status === 'booked'); // all or nothing
  assert(L.checkOutMany(s, [m2.id, { id: g2.id, states: { Full: 2, Partial: 1 } }], T).ok && g2.pickup.Partial === 1);
  // booking + check out now, and scanning, carry states too
  assert(!bk(gas, 1, { checkOut: true }).ok && s.bookings.length === 4 && !/Booked 1× Gas/.test(s.log[0].msg));
  const r = bk(gas, 2, { checkOut: true, states: { Empty: 2 } }); assert(r.ok && r.booking.status === 'out' && r.booking.pickup.Empty === 2);
  // tally is capped by what is physically in store
  L.setLevels(s, gas.id, { Full: 1 }, T); assert.strictEqual(L.levelsInStore(s, gas, T).unrecorded, L.levelsInStore(s, gas, T).inStore - 1);
});
t('ready states, moving units between states, and what a booking brings along (BBQ + gas bottle)', () => {
  const s = L.newState();
  const gas = L.saveItem(s, { name: 'Gas bottle', total: 10, returnStates: 'Full, Partial, Empty', readyStates: 'full, Partial' }, T).item;
  assert.deepStrictEqual(gas.readyStates, ['Full', 'Partial']);
  const bbq = L.saveItem(s, { name: 'BBQ', total: 4, needs: [{ itemId: gas.id, per: 1 }] }, T).item;
  const lamp = L.saveItem(s, { name: 'Lantern', total: 6, needs: [{ itemId: gas.id, per: 2 }] }, T).item;
  assert(L.setLevels(s, gas.id, { Full: 4, Partial: 2, Empty: 4 }, T).ok);
  let lv = L.levelsInStore(s, gas, T); assert.strictEqual(lv.ready, 6); assert.strictEqual(lv.needAction, 4);
  assert(/4× Gas bottle in store need action/.test(L.alerts(s, T, 7).find(a => a.type === 'stateAction').title));
  // empties can't go out until they are moved; and not more than are recorded in a state
  const base = { start: T, end: T, borrower: 'Cubs' };
  let b = L.createBooking(s, Object.assign({ itemId: gas.id, qty: 2 }, base), T).booking;
  assert(!L.checkOut(s, b.id, { Empty: 2 }, T).ok && /need action/.test(L.checkOut(s, b.id, { Empty: 2 }, T).error));
  assert(!L.checkOut(s, b.id, { Full: 5, Partial: 1 }, T).ok && !L.checkOut(s, b.id, { Full: 5, Partial: 1 }, T).ok); // only 4 full
  assert(L.checkOut(s, b.id, { Full: 2 }, T).ok);
  // refill: move 4 empties to full, then they can go out; unknown / too many / same state are refused
  assert(!L.moveState(s, gas.id, 'Empty', 'Full', 5, '', T).ok && !L.moveState(s, gas.id, 'Empty', 'Empty', 1, '', T).ok && !L.moveState(s, gas.id, 'Empty', 'Bogus', 1, '', T).ok);
  assert(L.moveState(s, gas.id, 'empty', 'Full', 4, 'refilled', T).ok);
  lv = L.levelsInStore(s, gas, T); assert.deepStrictEqual(lv.counts, { Full: 6, Partial: 2 }); assert.strictEqual(lv.needAction, 0);
  assert(!L.alerts(s, T, 7).some(a => a.type === 'stateAction')); assert(/Empty → Full \(refilled\)/.test(s.log[0].msg));
  // mass booking: items that each need bottles add their own (BBQ x2 + Lantern x3 = 2 + 6 bottles), separately cancellable
  const later = Object.assign({}, base, { start: '2027-01-10', end: '2027-01-11' });
  let r = L.createBookings(s, Object.assign({ lines: [{ itemId: bbq.id, qty: 2 }, { itemId: lamp.id, qty: 3 }] }, later), T);
  assert(r.ok && r.count === 4); const gasQ = r.bookings.filter(x => x.itemId === gas.id).map(x => x.qty).sort((x, y) => x - y);
  assert.deepStrictEqual(gasQ, [2, 6]);
  assert(L.cancelBooking(s, r.bookings.find(x => x.itemId === bbq.id).id, T).ok); // takes its own 2 bottles, not the lanterns' 6
  assert.deepStrictEqual(s.bookings.filter(x => x.itemId === gas.id && x.status === 'booked' && x.start === '2027-01-10').map(x => x.qty), [6]);
  // not enough bottles for everyone: refused as a whole, naming the bottle
  r = L.createBookings(s, Object.assign({ lines: [{ itemId: bbq.id, qty: 4 }, { itemId: lamp.id, qty: 3 }] }, later), T); assert(!r.ok && /Gas bottle/.test(r.error));
  // check out now on a BBQ: the bottle it brings needs its condition too
  const key = bbq.id + '>' + gas.id;
  r = L.createBooking(s, { itemId: bbq.id, qty: 1, start: T, end: T, borrower: 'Hawks', checkOut: true }, T); assert(!r.ok && /Gas bottle/.test(r.error) && /Say the state/.test(r.error));
  r = L.createBooking(s, { itemId: bbq.id, qty: 1, start: T, end: T, borrower: 'Hawks', checkOut: true, extraStates: { [key]: { Empty: 1 } } }, T); assert(!r.ok && /need action/.test(r.error));
  r = L.createBooking(s, { itemId: bbq.id, qty: 1, start: T, end: T, borrower: 'Hawks', checkOut: true, extraStates: { [key]: { Full: 1 } } }, T);
  assert(r.ok && r.bookings.length === 2 && r.bookings.every(x => x.status === 'out') && r.bookings.find(x => x.itemId === gas.id).pickup.Full === 1);
});
t('cancelling: owner or admin only', () => {
  const { s, tents } = mk();
  s.actor = 'Sam'; s.actorRole = 'leader';
  const b = L.createBooking(s, { itemId: tents.id, qty: 1, start: '2026-12-10', end: '2026-12-12', borrower: 'Beavers' }, T).booking;
  s.actor = 'Alex';
  const r = L.cancelBooking(s, b.id, T); assert(!r.ok && /you made/.test(r.error));
  s.actor = 'Sam'; assert(L.cancelBooking(s, b.id, T).ok);
  s.actor = 'Alex'; s.actorRole = 'leader';
  s.actor = 'Sam'; const c = L.createBooking(s, { itemId: tents.id, qty: 1, start: '2026-12-10', end: '2026-12-12', borrower: 'Cubs' }, T).booking;
  s.actor = 'Alex'; s.actorRole = 'admin'; assert(L.cancelBooking(s, c.id, T).ok);
});
t('low stock counts only ready units; overdue reminders repeat every N days', () => {
  const { s } = mk();
  const gas = L.saveItem(s, { name: 'Gas', total: 6, minLevel: 3, returnStates: 'Full, Empty', readyStates: 'Full' }, T).item;
  assert(!L.alerts(s, T, 7).some(a => a.type === 'low' && a.itemId === gas.id)); // 6 unrecorded = ready
  assert(L.setLevels(s, gas.id, { Full: 2, Empty: 4 }, T).ok);
  const a = L.alerts(s, T, 7).find(x => x.type === 'low' && x.itemId === gas.id);
  assert(a && /2 ready/.test(a.detail));
  const b = L.createBooking(s, { itemId: gas.id, qty: 1, start: '2026-12-01', end: '2026-12-02', borrower: 'Owls' }, '2026-12-01').booking;
  assert(L.checkOut(s, b.id, { Full: 1 }, '2026-12-01').ok);
  assert.strictEqual(L.overdueReminder(s, '2026-12-02', {}, 2), null); // not late yet
  const m = L.overdueReminder(s, '2026-12-04', {}, 2, 'Scouts'); assert(m && m.ids[0] === b.id && /Owls/.test(m.text) && /1 overdue/.test(m.subject));
  assert.strictEqual(L.overdueReminder(s, '2026-12-05', { [b.id]: '2026-12-04' }, 2), null); // reminded yesterday
  assert(L.overdueReminder(s, '2026-12-06', { [b.id]: '2026-12-04' }, 2)); // two days on
  assert.strictEqual(m.rows[0].by, b.createdBy); assert(/you booked/.test(m.mail(m.rows, 'These items you booked have not come back yet:').text)); // per-booker emails
});
t('booking more than is ready is allowed, with a heads-up 2 weeks out and an escalation a week out', () => {
  const { s } = mk();
  const gas = L.saveItem(s, { name: 'Gas', total: 6, returnStates: 'Full, Empty', readyStates: 'Full' }, T).item;
  assert(L.setLevels(s, gas.id, { Full: 2, Empty: 4 }, T).ok);
  const far = L.addDays(T, 12), near = L.addDays(T, 5), later = L.addDays(T, 30);
  assert(L.createBooking(s, { itemId: gas.id, qty: 6, start: far, end: far, borrower: 'Owls' }, T).ok); // max that exist is allowed
  assert(L.createBooking(s, { itemId: gas.id, qty: 1, start: later, end: later, borrower: 'Cubs' }, T).ok);
  let a = L.alerts(s, T, 7).filter(x => x.type === 'readyShort');
  assert(a.length === 1 && a[0].level === 'info' && /4 more ready needed for Owls/.test(a[0].title)); // 30 days out is not flagged yet
  a = L.alerts(s, L.addDays(T, 6), 7).filter(x => x.type === 'readyShort');
  assert(a[0].level === 'warn' && /in 6 days/.test(a[0].detail));
  assert(L.moveState(s, gas.id, 'Empty', 'Full', 4, '', T).ok);
  assert.strictEqual(L.alerts(s, T, 7).filter(x => x.type === 'readyShort').length, 0);
  assert(!L.setReadyWarn(s, 5, 9, T).ok && !L.setReadyWarn(s, 0, 0, T).ok);
  assert(L.setLevels(s, gas.id, { Full: 2, Empty: 4 }, T).ok && L.setReadyWarn(s, 40, 20, T).ok); // heads-up now reaches the 30-day booking, and 'needs action' starts 20 days out
  a = L.alerts(s, T, 7).filter(x => x.type === 'readyShort');
  assert(a.length === 2 && a.find(x => /Owls/.test(x.title)).level === 'warn');
  void near;
});
t('standard kits: named lists of items and quantities', () => {
  const { s, tents } = mk();
  const gas = L.saveItem(s, { name: 'Gas', total: 6 }, T).item;
  assert(!L.saveKit(s, { name: '', lines: [{ itemId: tents.id, qty: 1 }] }, T).ok);
  assert(!L.saveKit(s, { name: 'Empty', lines: [] }, T).ok);
  assert(!L.saveKit(s, { name: 'Too many', lines: [{ itemId: gas.id, qty: 7 }] }, T).ok);
  const r = L.saveKit(s, { name: 'Patrol camp', lines: [{ itemId: tents.id, qty: 2 }, { itemId: gas.id, qty: 1 }, { itemId: 'nope', qty: 1 }] }, T);
  assert(r.ok && s.kits[0].lines.length === 2);
  assert(!L.saveKit(s, { name: 'patrol CAMP', lines: [{ itemId: gas.id, qty: 1 }] }, T).ok); // names are unique
  assert(L.saveKit(s, { id: r.id, name: 'Patrol camp', lines: [{ itemId: gas.id, qty: 2 }] }, T).ok && s.kits.length === 1 && s.kits[0].lines[0].qty === 2);
  assert(L.saveKit(s, { id: r.id, name: 'Patrol camp', note: 'Per patrol', lines: [{ itemId: gas.id, qty: 2 }] }, T).ok && s.kits[0].note === 'Per patrol');
  assert(L.deleteItem(s, gas.id, T).ok && s.kits.length === 0); // an emptied kit goes away
  const k2 = L.saveKit(s, { name: 'Tents', lines: [{ itemId: tents.id, qty: 1 }] }, T).id;
  assert(L.deleteKit(s, k2, T).ok && !L.deleteKit(s, k2, T).ok);
});
t('handing a booking over: the person responsible or an admin; bundle partners go too', () => {
  const { s, tents } = mk();
  const stove = L.saveItem(s, { name: 'Stove', total: 3 }, T).item;
  L.saveItem(s, { id: tents.id, name: tents.name, total: tents.total, needs: [{ itemId: stove.id, per: 1 }] }, T);
  s.actor = 'Sam'; s.actorRole = 'leader';
  assert(L.createBooking(s, { itemId: tents.id, qty: 1, start: '2026-12-10', end: '2026-12-12', borrower: 'Beavers' }, T).ok);
  const b = s.bookings.find(x => x.itemId === tents.id);
  s.actor = 'Alex'; assert(!L.setResponsible(s, b.id, 'Alex', T).ok);
  s.actor = 'Sam'; assert(L.setResponsible(s, b.id, 'Alex', T).ok);
  assert(s.bookings.every(x => x.createdBy === 'Alex')); // the bundled stove moved with it
  s.actor = 'Sam'; assert(!L.setResponsible(s, b.id, 'Sam', T).ok); // Sam no longer responsible
  s.actor = 'Alex'; assert(L.cancelBooking(s, b.id, T).ok); // and Alex now is
  assert(!L.setResponsible(s, b.id, 'Sam', T).ok); // cancelled bookings can't be handed over
});
t('purchase date and value', () => {
  const { s } = mk();
  assert(!L.saveItem(s, { name: 'Pot', total: 4, purchased: 'last year' }, T).ok);
  assert(!L.saveItem(s, { name: 'Pot', total: 4, value: 'lots' }, T).ok && !L.saveItem(s, { name: 'Pot', total: 4, value: -5 }, T).ok);
  const a = L.saveItem(s, { name: 'Pot', total: 4, purchased: '2024-03-12', value: '$19.95' }, T).item;
  assert.strictEqual(a.value, 19.95); assert.strictEqual(a.purchased, '2024-03-12'); assert.strictEqual(L.itemWorth(a), 79.8);
  const b = L.saveItem(s, { name: 'Pan', total: 2 }, T).item; assert.strictEqual(b.value, null); assert.strictEqual(L.itemWorth(b), 0);
  const v = L.totalValue(s); assert(v.total >= 79.8 && v.missing >= 1);
  assert.strictEqual(L.saveItem(s, { id: a.id, name: 'Pot', total: 4, value: '' }, T).item.value, null); // can be cleared
});
t('packing-list reminders: one email per pickup, bundles together, only once', () => {
  const s = L.newState(); const tent = L.saveItem(s, { name: 'Tent', total: 4, location: 'Shed A', checklist: 'Pegs\nPoles' }, '2026-12-01').item, gas = L.saveItem(s, { name: 'Gas bottle', total: 4 }, '2026-12-01').item;
  s.actor = 'Ann'; const a = L.createBooking(s, { itemId: tent.id, qty: 2, start: '2026-12-10', end: '2026-12-12', borrower: 'Cubs', purpose: 'Camp' }, '2026-12-01');
  L.createBooking(s, { itemId: gas.id, qty: 1, start: '2026-12-10', end: '2026-12-12', borrower: 'Cubs' }, '2026-12-01'); L.createBooking(s, { itemId: gas.id, qty: 1, start: '2026-12-20', end: '2026-12-21', borrower: 'Later' }, '2026-12-01');
  const m = L.startReminders(s, '2026-12-09', {}, 1, 'Grp'); assert(m.length === 1 && m[0].by === 'Ann' && m[0].ids.length === 2);
  assert(/\[ \] 2× Tent – Shed A/.test(m[0].text) && /\[ \] 1× Gas bottle/.test(m[0].text) && /tomorrow/.test(m[0].subject) && /☐/.test(m[0].html) && /Pegs; Poles/.test(m[0].text));
  assert(L.startReminders(s, '2026-12-08', {}, 1, 'Grp').length === 0);
  assert(L.startReminders(s, '2026-12-09', { [m[0].ids[0]]: 1, [m[0].ids[1]]: 1 }, 1, 'Grp').length === 0);
});
t('expiry email, usage report, undo cancel and undo delete, unit history', () => {
  const s = L.newState(); const v = L.saveItem(s, { name: 'Trailer', total: 1, kind: 'trailer' }, '2026-12-01').item; s.actor = 'Ann';
  assert(L.expiryEmail(s, '2026-12-01', 'G') === null);
  L.saveUnit(s, v.id, 1, { reg: 'AB1', serial: 'V1', dates: { 'Rego expiry': '2026-12-20' } }, '2026-12-01');
  const e = L.expiryEmail(s, '2026-12-01', 'G'); assert(e && e.count === 1 && /Trailer #1/.test(e.text));
  L.saveUnit(s, v.id, 1, { reg: 'AB1', serial: 'V1', dates: { 'Rego expiry': '2027-12-20' } }, '2026-12-02');
  assert(v.units[1].log.length >= 2 && /Rego expiry 2026-12-20 → 2027-12-20/.test(v.units[1].log[0].text));
  const b = L.createBooking(s, { itemId: v.id, qty: 1, start: '2026-12-05', end: '2026-12-06', borrower: 'X', driver: 'Pat' }, '2026-12-02').booking;
  const c = L.cancelBooking(s, b.id, '2026-12-02'); assert(c.ok && c.ids[0] === b.id && b.status === 'cancelled');
  assert(L.undoCancel(s, c.ids, '2026-12-02').ok && b.status === 'booked' && !L.undoCancel(s, c.ids, '2026-12-02').ok);
  s.bookings.push({ id: 'o', itemId: v.id, qty: 1, start: '2026-11-01', end: '2026-11-10', status: 'returned', returnedAt: '2026-11-12', returned: 1, borrower: 'Y' });
  const u = L.usageReport(s, '2026-12-02', 90); assert(u.rows[0].bookings === 1 && u.rows[0].late === 1 && u.late === 1 && u.rows[0].unitDays === 10);
  const g = L.saveItem(s, { name: 'Lantern', total: 1 }, '2026-12-02').item; assert(L.usageReport(s, '2026-12-02', 90).idle.includes('Lantern'));
  s.bookings = s.bookings.filter(x => x.id !== b.id);
  const d = L.deleteItem(s, g.id, '2026-12-02'); assert(d.ok && d.removed.item.id === g.id && !s.items.some(i => i.id === g.id));
  assert(L.restoreItem(s, d.removed, '2026-12-02').ok && s.items.some(i => i.id === g.id) && !L.restoreItem(s, d.removed, '2026-12-02').ok);
});
t('iCal feed: one event per booking name, dates and status, items in the description; category filter', () => {
  const s = L.newState(); const tent = L.saveItem(s, { name: 'Tent', total: 4, category: 'Camping' }, '2026-12-01').item, boat = L.saveItem(s, { name: 'Dinghy', total: 2, category: 'Boats' }, '2026-12-01').item, odd = L.saveItem(s, { name: 'Odd', total: 1 }, '2026-12-01').item;
  s.actor = 'Ann';
  const mk = (it, q, st, en, who) => L.createBooking(s, { itemId: it.id, qty: q, start: st, end: en, borrower: who, purpose: 'Hike', driver: it === boat ? 'Pat' : undefined }, '2026-12-01').booking;
  const b1 = mk(tent, 2, '2026-12-10', '2026-12-12', 'Scout hike'), b2 = mk(odd, 1, '2026-12-10', '2026-12-12', 'Scout hike'), b3 = mk(boat, 1, '2026-12-20', '2026-12-21', 'Regatta');
  const ics = o => L.icalFeed(s, Object.assign({ today: '2026-12-05', groupName: 'Grp', stamp: '20261205T000000Z' }, o));
  let c = ics({}); assert(/^BEGIN:VCALENDAR\r\n/.test(c) && /END:VCALENDAR\r\n$/.test(c));
  assert(c.match(/BEGIN:VEVENT/g).length === 2 && /SUMMARY:Scout hike - Booked/.test(c) && /SUMMARY:Regatta - Booked/.test(c));
  assert(/DTSTART;VALUE=DATE:20261210/.test(c) && /DTEND;VALUE=DATE:20261213/.test(c));
  const unfolded = c.replace(/\r\n /g, ''); assert(/• 2× Tent/.test(unfolded) && /• 1× Odd/.test(unfolded) && /Responsible: Ann/.test(unfolded));
  assert(!/Regatta/.test(ics({ cats: ['Camping'] })) && /Tent/.test(ics({ cats: ['Camping'] })) && !/Odd/.test(ics({ cats: ['Camping'] })) && /• 1× Odd/.test(ics({ cats: ['__none__'] }).replace(/\r\n /g, '')));
  L.checkOut(s, b1.id, null, '2026-12-10'); assert(/SUMMARY:Scout hike - Checked out/.test(ics({ today: '2026-12-10' })) && /SUMMARY:Scout hike - Booked/.test(ics({ today: '2026-12-10' })));
  L.returnBooking(s, b1.id, { qty: 2 }, '2026-12-11'); assert(/SUMMARY:Scout hike - Returned/.test(ics({ today: '2026-12-11' })));
  L.cancelBooking(s, b3.id, '2026-12-11'); assert(!/Regatta/.test(ics({ today: '2026-12-11' })));
  assert(c.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75));
});
t('teams: admin-made groups of leaders share bookings, and can be given Maintenance', () => {
  const s = { items: [], bookings: [], patrols: [], events: [], log: [], settings: {} };
  assert(!L.saveTeam(s, { name: ' ' }, '2026-12-01').ok);
  const a = L.saveTeam(s, { name: 'Cubs', members: ['Ann', 'Bob', 'Ann'] }, '2026-12-01').team;
  assert.deepStrictEqual(a.members, ['Ann', 'Bob']); assert(!L.saveTeam(s, { name: 'cubs' }, '2026-12-01').ok);
  L.saveTeam(s, { name: 'Fixers', members: ['Cy', 'Ann'], maintenance: true }, '2026-12-01');
  const ac = L.teamAccess(s, 'Ann'); assert(ac.teams.length === 2 && ac.mates.has('Bob') && ac.mates.has('Cy') && ac.maintenance);
  const bc = L.teamAccess(s, 'Bob'); assert(bc.teams.length === 1 && !bc.mates.has('Cy') && !bc.maintenance);
  assert(L.teamAccess(s, 'Zed').teams.length === 0);
  assert(L.deleteTeam(s, a.id, '2026-12-01').ok && !L.deleteTeam(s, a.id, '2026-12-01').ok && s.teams.length === 1);
});
t('vehicle type: trailers and boats are numbered, need a driver and carry a Rego expiry; gear is untouched', () => {
  const s = L.emptyState ? L.emptyState() : { items: [], bookings: [], patrols: [], events: [], log: [] };
  const v = L.saveItem(s, { name: 'Box trailer', total: 1, kind: 'trailer' }, '2026-12-01').item;
  assert(!L.saveItem(s, { name: 'Two trailers', total: 2, kind: 'trailer' }, '2026-12-01').ok && !L.saveItem(s, { name: 'Two motorboats', total: 3, kind: 'boat' }, '2026-12-01').ok); // one trailer / registered boat per item
  assert(L.saveItem(s, { name: 'Canoes', total: 4, kind: 'boat', noRego: true }, '2026-12-01').ok); // unregistered boats can be several
  assert(v.kind === 'trailer' && v.tracked && v.needsDriver && v.requirements.length === 1 && v.requirements[0] === 'Rego expiry');
  const g = L.saveItem(s, { name: 'Tent', total: 2 }, '2026-12-01').item;
  assert(g.kind === '' && !g.tracked && !g.needsDriver && !g.requirements.length);
  assert(L.saveUnit(s, v.id, 1, { reg: '1AB 2CD', serial: 'VIN123', dates: { 'Rego expiry': '2026-12-05' } }, '2026-12-01').ok);
  assert(L.datesBlocked(v, '2026-12-10') === 1 && L.datesBlocked(v, '2026-12-04') === 0);
  const e = L.saveItem(s, { id: g.id, name: 'Tent', total: 2 }, '2026-12-01').item; assert(e.kind === '');
});
t('trailers and boats: dated requirements block expired units; driver / skipper is mandatory per item', () => {
  const { s } = mk();
  const tr = L.saveItem(s, { name: 'Boat trailer', total: 3, tracked: true, requirements: 'Registration, Insurance', needsDriver: true }, T).item;
  assert.deepStrictEqual(tr.requirements, ['Registration', 'Insurance']); assert(tr.needsDriver);
  assert(!L.saveUnit(s, tr.id, 1, { dates: { Registration: 'soon' } }, T).ok && !L.saveUnit(s, tr.id, 9, {}, T).ok);
  assert(L.saveUnit(s, tr.id, 1, { reg: 'ABC-123', serial: 'VIN1', dates: { Registration: '2026-12-20', Insurance: '2027-06-01', Bogus: '2020-01-01' } }, T).ok);
  assert.deepStrictEqual(tr.units[1].dates, { Registration: '2026-12-20', Insurance: '2027-06-01' });
  const book = (qty, start, end, extra) => L.createBooking(s, Object.assign({ itemId: tr.id, qty, start, end, borrower: 'Scouts', driver: 'Sam' }, extra || {}), T);
  // unit 1's registration runs out on 2026-12-20: it can be used for a trip ending by then, not after
  assert(book(3, '2026-12-10', '2026-12-20').ok);
  assert.strictEqual(L.available(tr, s.bookings.filter(b => false), '2026-12-25', '2026-12-26', T), 2);
  let r = book(3, '2027-01-10', '2027-01-12'); assert(!r.ok && /Only 2 of Boat trailer/.test(r.error));
  assert(book(2, '2027-01-10', '2027-01-12').ok);
  // a unit that also has a reported problem is only counted once
  assert(L.reportUnitIssue(s, tr.id, 1, 'bent axle', T).ok); assert.strictEqual(L.available(tr, [], '2027-02-01', '2027-02-02', T), 2);
  // alerts: 60 / 30 / 7 day steps, and expired
  const al = day => L.alerts(s, day, 7).filter(x => x.type === 'expiry' && /Registration/.test(x.title));
  assert.strictEqual(al('2026-10-01').length, 0); assert.strictEqual(al('2026-11-01')[0].level, 'info');
  assert.strictEqual(al('2026-11-25')[0].level, 'warn'); assert.strictEqual(al('2026-12-15')[0].level, 'danger'); assert(/expired 2 days ago/.test(al('2026-12-22')[0].title));
  assert(!L.setExpiryWarn(s, 10, 20, T).ok); assert(L.setExpiryWarn(s, 20, 10, T).ok); assert.strictEqual(al('2026-11-01').length, 0); // heads-up now only 20 days out
  // driver / skipper
  r = L.createBooking(s, { itemId: tr.id, qty: 1, start: '2027-03-01', end: '2027-03-02', borrower: 'Scouts' }, T); assert(!r.ok && /needs a named driver/i.test(r.error));
  r = book(1, '2027-03-01', '2027-03-02', { driver: '  Pat Lee ' }); assert(r.ok && r.booking.driver === 'Pat Lee');
  s.actor = 'Sam'; s.actorRole = 'leader'; r.booking.createdBy = 'Sam';
  assert(!L.editBooking(s, r.booking.id, { start: '2027-03-01', end: '2027-03-02', qty: 1, borrower: 'Scouts', driver: '' }, T).ok);
  assert(L.editBooking(s, r.booking.id, { start: '2027-03-01', end: '2027-03-02', qty: 1, borrower: 'Scouts', driver: 'Kim' }, T).ok);
  assert.strictEqual(s.bookings.find(b => b.id === r.booking.id).driver, 'Kim');
  // a boat that brings its trailer: the trailer gets the same driver, and one is required
  const boat = L.saveItem(s, { name: 'Sailboat', total: 2, needsDriver: true, needs: [{ itemId: tr.id, per: 1 }] }, T).item;
  assert(!L.createBooking(s, { itemId: boat.id, qty: 1, start: '2027-04-01', end: '2027-04-02', borrower: 'Scouts' }, T).ok);
  const b2 = L.createBooking(s, { itemId: boat.id, qty: 1, start: '2027-04-01', end: '2027-04-02', borrower: 'Scouts', driver: 'Ari' }, T);
  assert(b2.ok && b2.bookings.length === 2 && b2.bookings.every(x => x.driver === 'Ari'));
  // mass booking: one driver covers every line that needs one
  assert(!L.createBookings(s, { borrower: 'Scouts', start: '2027-05-01', end: '2027-05-02', lines: [{ itemId: tr.id, qty: 1 }] }, T).ok);
  assert(L.createBookings(s, { borrower: 'Scouts', start: '2027-05-01', end: '2027-05-02', driver: 'Jo', lines: [{ itemId: tr.id, qty: 1 }] }, T).ok);
  // scanning an expired unit's QR is refused
  const tr2 = L.saveItem(s, { name: 'Box trailer', total: 2, tracked: true, requirements: 'Registration' }, T).item;
  assert(L.saveUnit(s, tr2.id, 2, { dates: { Registration: '2026-12-01' } }, T).ok);
  const bb = L.createBooking(s, { itemId: tr2.id, qty: 1, start: '2026-11-20', end: '2026-11-21', borrower: 'Cubs' }, '2026-11-20').booking;
  assert(L.scanCheckOut(s, bb.id, 1, null, '2026-11-20').ok);
  const bb2 = L.createBooking(s, { itemId: tr2.id, qty: 1, start: '2026-12-05', end: '2026-12-06', borrower: 'Owls' }, '2026-11-20');
  assert(bb2.ok); const r2 = L.scanCheckOut(s, bb2.booking.id, 2, null, '2026-12-05'); assert(!r2.ok && /Registration expired on 2026-12-01/.test(r2.error));
});
t('renewRegos updates many units at once, logs it, and unblocks an expired trailer', () => {
  const s = L.newState(), T = '2026-12-01';
  const a = L.saveItem(s, { name: 'Trailer A', total: 1, kind: 'trailer' }, T).item, a2 = L.saveItem(s, { name: 'Trailer A2', total: 1, kind: 'trailer' }, T).item, b = L.saveItem(s, { name: 'Boat B', total: 1, kind: 'boat' }, T).item;
  L.saveUnit(s, a.id, 1, { reg: 'A1', dates: { 'Rego expiry': '2026-11-20' } }, T); L.saveUnit(s, a2.id, 1, { reg: 'A2', dates: { 'Rego expiry': '2027-03-01' } }, T);
  assert(!L.renewRegos(s, [{ itemId: a.id, n: 1, date: 'nope' }], T).ok);
  assert(!L.renewRegos(s, [{ itemId: a.id, n: 9, date: '2027-12-01' }], T).ok);
  const r = L.renewRegos(s, [{ itemId: a.id, n: 1, date: '2027-11-20' }, { itemId: b.id, n: 1, date: '2027-06-01' }, { itemId: a2.id, n: 1, date: '2027-03-01' }], T);
  assert(r.ok && r.changed === 2);
  assert.strictEqual(a.units[1].dates['Rego expiry'], '2027-11-20'); assert.strictEqual(a.units[1].reg, 'A1'); assert(/Rego expiry 2026-11-20 → 2027-11-20/.test(a.units[1].log[0].text));
  assert.strictEqual(b.units[1].dates['Rego expiry'], '2027-06-01');
  assert(!L.renewRegos(s, [{ itemId: a.id, n: 1, date: '2027-11-20' }], T).ok);
  assert(!L.alerts(s, T).some(x => x.type === 'expiry' && x.itemId === a.id && x.unit === 1));
});
t('an expired rego takes that unit out of "in store" today', () => {
  const s = L.newState(), T = '2026-12-01', a = L.saveItem(s, { name: 'Trailer', total: 3, tracked: true, requirements: 'Rego expiry' }, T).item;
  L.saveUnit(s, a.id, 1, { dates: { 'Rego expiry': '2027-05-01' } }, T); L.saveUnit(s, a.id, 3, { dates: { 'Rego expiry': '2026-11-25' } }, T);
  const st = L.stock(a, s.bookings, T); assert.strictEqual(st.expired, 1); assert.strictEqual(st.inStore, 2);
  assert.strictEqual(L.stock(a, s.bookings, '2026-11-20').expired, 0);
});
t('boats can be unregistered (canoes, sailing boats); motorboats and trailers still need rego', () => {
  const s = L.newState(), T = '2026-12-01';
  const c = L.saveItem(s, { name: 'Canoe', total: 2, kind: 'boat', noRego: true }, T).item, m = L.saveItem(s, { name: 'Motorboat', total: 1, kind: 'boat' }, T).item, tr = L.saveItem(s, { name: 'Trailer', total: 1, kind: 'trailer', noRego: true }, T).item;
  assert.deepStrictEqual(c.requirements, []); assert(c.noRego && !c.tracked && !c.needsDriver);
  assert.deepStrictEqual(m.requirements, ['Rego expiry']); assert(!m.noRego); assert.deepStrictEqual(tr.requirements, ['Rego expiry']);
  assert(!L.renewRegos(s, [{ itemId: c.id, n: 1, date: '2027-01-01' }], T).ok);
  assert(L.createBooking(s, { itemId: c.id, qty: 1, start: '2026-12-05', end: '2026-12-06', borrower: 'X' }, T).ok); // no skipper needed
  assert(!L.createBooking(s, { itemId: m.id, qty: 1, start: '2026-12-05', end: '2026-12-06', borrower: 'X' }, T).ok); // motorboats still do
  L.saveItem(s, { id: c.id, name: 'Canoe', total: 2, kind: 'boat' }, T); assert(c.noRego && !c.needsDriver); // editing without saying keeps it unregistered
  assert(!L.saveItem(s, { id: c.id, name: 'Canoe', total: 2, kind: 'boat', noRego: false }, T).ok); // several can't be one registered item
  L.saveItem(s, { id: c.id, name: 'Canoe', total: 1, kind: 'boat', noRego: false }, T); assert(!c.noRego && c.requirements.length === 1 && c.needsDriver && c.tracked);
});
t('the demo data shows the main features', () => {
  const T = '2026-12-14', s = L.demoState(T), al = L.alerts(s, T).map(a => a.type), nm = x => s.items.find(i => i.name === x);
  ['overdue', 'missed', 'shortfall', 'expiry', 'issue', 'taskOverdue', 'low', 'returnSoon', 'bookedSoon', 'stateAction'].forEach(k => assert(al.includes(k), 'alert ' + k));
  assert(nm('Canoe').noRego && !nm('Canoe').needsDriver && nm('Rescue boat Alpha').requirements.length === 1 && nm('Boat trailer A').needsDriver && nm('Boat trailer A').total === 1);
  assert(nm('Climbing harness').requirements[0] === 'Inspection due' && nm('Dome tent').tracked && nm('Gas bottle').returnStates.length === 3);
  assert(s.kits.length >= 2 && s.teams.length >= 2 && s.patrols.length >= 2 && s.events.length >= 2);
  assert(s.bookings.some(b => b.status === 'cancelled') && s.bookings.some(b => b.status === 'returned' && b.returnedAt > b.end) && s.bookings.some(b => b.status === 'out' && b.returned > 0));
  assert(s.log.some(l => /is now responsible/.test(l.msg)) && s.bookings.some(b => b.checkLog && b.checkLog.some(c => c.results.some(r => r.result === 'fail'))));
});
t('importing items: new, merge, cleaned up, all or nothing', () => {
  const { s, tents } = mk();
  const r = L.importItems(s, [{ name: 'Gazebo', total: 2, category: 'Shelter', location: 'Shed', value: '50', purchased: '2024-01-02', notes: 'n' }, { name: 'patrol TENT', total: 3, mode: 'merge', category: 'Tents' }], T);
  assert(r.ok && r.added === 1 && r.merged === 1);
  const g = s.items.find(i => i.name === 'Gazebo'); assert(g.total === 2 && g.category === 'Shelter' && g.value === 50 && g.purchased === '2024-01-02');
  assert(s.items.find(i => i.id === tents.id).total === 8);
  assert(s.items.find(i => i.id === tents.id).category === 'Tents');
  const s2 = L.newState(); L.saveItem(s2, { name: 'Rope', total: 1 }, T); const snap = JSON.stringify(s2);
  assert(!L.importItems(s2, [{ name: 'Ok', total: 1 }, { name: 'Bad', total: 0 }], T).ok && JSON.stringify(s2) === snap);
  assert(!L.importItems(s2, [{ name: 'Ok', total: 1 }, { name: 'Rope', total: 1 }], T).ok && JSON.stringify(s2) === snap);
  assert(!L.importItems(s2, [{ name: 'Nope', total: 1, mode: 'merge' }], T).ok && !L.importItems(s2, [], T).ok);
  assert(!L.importItems(s2, Array.from({ length: 201 }, (_, i) => ({ name: 'x' + i, total: 1 })), T).ok);
  const tr = L.saveItem(s2, { name: 'Trailer', total: 1, kind: 'trailer' }, T); assert(tr.ok);
  assert(!L.importItems(s2, [{ name: 'Trailer', total: 1, mode: 'merge' }], T).ok);
});
t('editing an out booking cannot run past the rego of the unit it holds', () => {
  const s = L.newState(), T = '2026-12-08', tr = L.saveItem(s, { name: 'Trailer', total: 1, kind: 'trailer' }, T).item;
  L.saveUnit(s, tr.id, 1, { dates: { 'Rego expiry': '2026-12-10' } }, T);
  const b = L.createBooking(s, { itemId: tr.id, qty: 1, start: '2026-12-08', end: '2026-12-09', borrower: 'D', driver: 'Jo' }, T).booking;
  assert(L.scanCheckOut(s, b.id, 1, null, T).ok);
  const bad = L.editBooking(s, b.id, { end: '2026-12-20', driver: 'Jo' }, T); const cur = () => s.bookings.find(x => x.id === b.id);
  assert(!bad.ok && /Trailer #1: Rego expiry runs out on 2026-12-10/.test(bad.error) && cur().end === '2026-12-09');
  assert(L.editBooking(s, b.id, { end: '2026-12-10', driver: 'Jo' }, T).ok && cur().end === '2026-12-10');
  L.renewRegos(s, [{ itemId: tr.id, n: 1, date: '2027-12-10' }], T); assert(L.editBooking(s, b.id, { end: '2026-12-20', driver: 'Jo' }, T).ok);
});
t('importing numbered items keeps each asset ID, and IDs stay unique', () => {
  const s = L.newState(), U = (tag, serial, note) => ({ tag, serial, note });
  let r = L.importItems(s, [{ name: 'Dome tent', total: 99, category: 'Tents', units: [U('A-1', 'S1', 'ok'), U('A-2', '', 'Needs repair'), U('', '', '')] }], T); assert(r.ok && r.tracked === 3);
  const it = s.items[0]; assert(it.tracked && it.total === 3 && !it.code && it.units[1].reg === 'A-1' && it.units[1].serial === 'S1' && it.units[2].note === 'Needs repair' && it.units[3].reg === '');
  const snap = JSON.stringify(s);
  assert(!L.importItems(s, [{ name: 'Stove', total: 1, units: [U('a-2')] }], T).ok); // clashes with an existing ID, any case
  assert(!L.importItems(s, [{ name: 'Stove', total: 2, units: [U('Z-1'), U('z-1')] }], T).ok && JSON.stringify(s) === snap);
  assert(L.importItems(s, [{ name: 'dome TENT', total: 1, mode: 'merge', units: [U('A-9')] }], T).ok && s.items[0].total === 4 && s.items[0].units[4].reg === 'A-9');
  assert(!L.importItems(s, [{ name: 'Dome tent', total: 1, mode: 'merge' }], T).ok); // a tracked item needs its IDs
  L.saveItem(s, { name: 'Rope', total: 2 }, T); assert(!L.importItems(s, [{ name: 'Rope', total: 1, mode: 'merge', units: [U('R-1')] }], T).ok);
});
t('functional vs non-functional maintenance', () => {
  const s = L.newState(); L.saveItem(s, { name: 'Stove', total: 3 }, T); const st = s.items[0];
  assert(L.reportIssue(s, st.id, 1, 'dented', true, T).ok); // functional: still usable
  assert.strictEqual(L.stock(st, s.bookings, T).inStore, 3); assert.strictEqual(L.stock(st, s.bookings, T).oos, 0);
  assert.strictEqual(L.maintenanceList(s.items, T).filter(m => m.kind === 'issue').length, 1);
  assert(L.reportIssue(s, st.id, 1, 'leaks', T).ok); // old call shape = non-functional
  assert.strictEqual(L.stock(st, s.bookings, T).inStore, 2);
  assert(L.setIssueFunctional(s, st.id, st.issues[0].id, false, T).ok); assert.strictEqual(L.stock(st, s.bookings, T).inStore, 1);
  assert(L.setIssueFunctional(s, st.id, st.issues[1].id, true, T).ok); assert.strictEqual(L.stock(st, s.bookings, T).inStore, 2);
  assert(L.resolveIssue(s, st.id, st.issues[0].id, '', T).ok); assert(!L.setIssueFunctional(s, st.id, st.issues[0].id, true, T).ok);
  L.saveItem(s, { name: 'Tent', total: 3, tracked: true }, T); const t = s.items[1];
  assert(L.reportUnitIssue(s, t.id, 1, 'zip stiff', true, T).ok); assert.strictEqual(L.unitInfo(s, t, 1).state, 'store');
  const b = L.createBookings(s, { lines: [{ itemId: t.id, qty: 1 }], start: T, end: T, borrower: 'Cubs' }, T); assert(b.ok);
  assert(L.scanCheckOut(s, s.bookings[0].id, 1, T).ok);
  assert(L.reportUnitIssue(s, t.id, 2, 'pole snapped', T).ok); assert.strictEqual(L.unitInfo(s, t, 2).state, 'oos');
});
t('scanned units: batch check-out, partial return, damage goes on the right unit', () => {
  const s = L.newState(), it = L.saveItem(s, { name: 'Tent', total: 5, tracked: true }, T).item, rope = L.saveItem(s, { name: 'Rope', total: 5 }, T).item;
  const mk = (who, i, qty) => L.createBooking(s, { itemId: i.id, qty, start: T, end: L.addDays(T, 2), borrower: who }, T).booking;
  const a = mk('Cubs', it, 3), r = mk('Cubs', rope, 2), b = mk('Scouts', it, 1);
  assert(!L.checkOutMany(s, [{ id: a.id, units: [1, 2] }, { id: b.id, units: [2] }], T).ok); // #2 can't be in two places
  assert.strictEqual(a.status, 'booked'); assert(!a.units); // all or nothing
  assert(L.checkOutMany(s, [{ id: a.id, units: [1, 2] }, r.id, { id: b.id, units: [4] }], T).ok);
  assert.deepStrictEqual(a.units, [1, 2]); assert.strictEqual(r.status, 'out');
  assert(L.checkOutMany(s, [{ id: a.id, units: [3] }], T).ok); // a forgotten one can be added later
  assert(!L.returnMany(s, [{ id: a.id, qty: 1, units: [4] }], T).ok); // that's the Scouts' tent
  assert(!L.returnMany(s, [{ id: a.id, qty: 1, units: [1, 2] }], T).ok); // fewer than scanned
  assert(!L.returnBooking(s, r.id, { qty: 1, units: [1] }, T).ok); // rope isn't numbered
  assert(L.returnMany(s, [{ id: a.id, qty: 1, units: [2], damaged: [{ qty: 1, note: 'zip' }] }], T).ok);
  assert.strictEqual(it.issues[0].unit, 2); assert.strictEqual(L.unitInfo(s, it, 2).state, 'oos');
  assert.strictEqual(L.unitInfo(s, it, 2).held, null); assert.strictEqual(L.unitInfo(s, it, 1).held, a); // #2 is back, #1 is not
  assert(!L.returnBooking(s, a.id, { qty: 1, units: [2] }, T).ok); // not twice
  assert(L.returnBooking(s, a.id, { qty: 2, units: [1, 3] }, T).ok); assert.strictEqual(a.status, 'returned');
});
t('repeat bookings: dates, clashes, skipping, bundles, cancel from here on', () => {
  const s = L.newState(), it = L.saveItem(s, { name: 'Stove', total: 2 }, T).item, gas = L.saveItem(s, { name: 'Gas', total: 9 }, T).item; it.needs = [{ itemId: gas.id, per: 1 }];
  const wk = k => L.addDays(T, 7 * k), base = { itemId: it.id, qty: 2, start: T, end: L.addDays(T, 1), borrower: 'Cubs' };
  const rep = (o, d) => L.createBooking(s, Object.assign({}, base, d, { repeat: Object.assign({ every: 7, until: wk(4) }, o) }), T);
  for (const o of [{ every: 3 }, { until: '' }, { until: wk(60) }, { until: L.addDays(T, 5) }]) assert(!rep(o).ok, JSON.stringify(o));
  assert(!rep({}, { end: L.addDays(T, 7) }).ok); assert.strictEqual(s.bookings.length, 0); // would overlap the next one
  const ev = L.saveEvent(s, { name: 'Camp', start: T, end: T }, T); assert(!rep({}, { assign: { type: 'event', eventId: ev.id } }).ok);
  const other = L.createBookings(s, { lines: [{ itemId: it.id, qty: 1 }], start: wk(2), end: wk(2), borrower: 'Scouts' }, T); assert(other.ok);
  const before = s.bookings.length, logs = s.log.length; let r = rep({});
  assert(!r.ok && /1 of the 5 dates/.test(r.error)); assert.strictEqual(s.bookings.length, before); assert.strictEqual(s.log.length, logs);
  r = rep({ skip: true }, { checkOut: true }); assert(r.ok, r.error); assert.strictEqual(r.dates, 4); assert.deepStrictEqual(r.skipped, [wk(2)]);
  assert.strictEqual(r.count, 8); assert.strictEqual(s.log.length, logs + 1); // stove + gas each time, one log line
  assert.strictEqual(s.bookings.filter(b => b.status === 'out').length, 2); // only the first is handed over
  assert.strictEqual(new Set(r.bookings.map(b => b.id)).size, 8); assert.strictEqual(new Set(r.bookings.map(b => b.bundleGroup)).size, 4);
  assert.strictEqual(L.available(it, s.bookings, wk(3), wk(3), T), 0);
  const from = r.bookings.find(b => b.start === wk(3) && b.itemId === it.id);
  s.actor = 'Someone'; s.actorRole = 'leader'; assert(!L.cancelSeries(s, from.id, T).ok); s.actorRole = 'admin';
  const c = L.cancelSeries(s, from.id, T); assert.strictEqual(c.count, 4); assert.strictEqual(r.bookings.find(b => b.start === wk(1)).status, 'booked');
  assert(L.undoCancel(s, c.ids, T).ok);
});
t('repair costs: recorded, corrected later, compared with what it is worth', () => {
  const s = L.newState(), it = L.saveItem(s, { name: 'Stove', total: 1, value: 50 }, T).item, tent = L.saveItem(s, { name: 'Tent', total: 3, value: 200, tracked: true }, T).item;
  const fix = (i, cost) => { const x = i.issues[i.issues.length - 1]; return L.resolveIssue(s, i.id, x.id, 'done', cost, T); };
  L.reportIssue(s, it.id, 1, 'leak', T);
  for (const bad of ['lots', '-5', '1e9', '2000000']) assert(!fix(it, bad).ok, bad); assert(!it.issues[0].resolved);
  assert(fix(it, '$1,020.505').ok); assert.strictEqual(it.issues[0].cost, 1020.51);
  assert(L.setRepairCost(s, it.id, it.issues[0].id, '20', T).ok); let r = L.repairReport(s, T, 90);
  assert.strictEqual(r.spent, 20); assert.strictEqual(r.items[0].over, false);
  assert(L.setRepairCost(s, it.id, it.issues[0].id, 50, T).ok); assert(L.repairReport(s, T, 90).items[0].over);
  L.reportUnitIssue(s, tent.id, 2, 'pole', T); assert(fix(tent, 210).ok);
  r = L.repairReport(s, T, 90).items.find(x => x.id === tent.id); assert.strictEqual(r.over, false); assert.deepStrictEqual(r.overUnits, [2]);
  L.reportIssue(s, it.id, 1, 'again', T); assert(!L.setRepairCost(s, it.id, it.issues[1].id, 5, T).ok); // not fixed yet
  assert(fix(it, '').ok); assert(!('cost' in it.issues[1])); assert(L.setRepairCost(s, it.id, it.issues[0].id, '', T).ok); assert.strictEqual(L.repairCost(it), 0);
  assert.strictEqual(L.repairReport(s, L.addDays(T, 200), 90).spent, 0);
});
t('stocktake: blocks new bookings, counts, finds what is missing', () => {
  const s = L.newState(), D = k => L.addDays(T, k), rope = L.saveItem(s, { name: 'Rope', total: 10, location: 'Shed' }, T).item, tent = L.saveItem(s, { name: 'Tent', total: 4, tracked: true, location: 'Shed' }, T).item, pot = L.saveItem(s, { name: 'Pot', total: 3 }, T).item;
  const book = (it, q, a, b, o) => L.createBooking(s, Object.assign({ itemId: it.id, qty: q, start: a, end: b, borrower: 'Cubs' }, o), T);
  const early = book(rope, 2, D(9), D(11)).booking, late = book(rope, 1, D(1), D(2)).booking;
  assert(!L.saveStocktake(s, { start: D(-3) }, T).ok); assert(!L.saveStocktake(s, { start: '' }, T).ok); assert(!L.saveStocktake(s, { start: D(10), end: D(9) }, T).ok);
  const k = L.saveStocktake(s, { start: D(10), end: D(11) }, T); assert(k.ok); assert.strictEqual(k.overlaps, 1);
  assert(!L.saveStocktake(s, { start: D(11) }, T).ok);
  for (const [a, b] of [[10, 10], [8, 10], [11, 14], [5, 20]]) assert(/stocktake/.test(book(pot, 1, D(a), D(b)).error));
  assert(book(pot, 1, D(8), D(9)).ok); assert(book(pot, 1, D(12), D(12)).ok);
  assert(!L.editBooking(s, late.id, { start: D(1), end: D(10), qty: 1, borrower: 'Cubs' }, T).ok); // can't be stretched over it
  assert(L.editBooking(s, early.id, { start: D(9), end: D(12), qty: 2, borrower: 'Cubs' }, T).ok); // was there first
  const r = book(pot, 1, D(3), D(3), { repeat: { every: 7, until: D(24), skip: true } }); assert.deepStrictEqual(r.skipped, [D(10)]);
  assert.strictEqual(L.alerts(s, T, 14).find(a => a.type === 'stocktake').level, 'warn');
  assert(!L.countStock(s, k.id, [{ itemId: rope.id, qty: 1 }], T).ok); assert.strictEqual(L.openStocktake(s, T), null); // not before the day
  const N = D(10), c = e => L.countStock(s, k.id, e, N);
  L.checkOut(s, early.id, D(9)); const tb = { id: 'tb', itemId: tent.id, qty: 1, start: D(9), end: D(10), borrower: 'Scouts', status: 'out', returned: 0, units: [4] }; s.bookings.push(tb);
  assert.strictEqual(L.openStocktake(s, N).id, k.id); assert(!L.finishStocktake(s, k.id, [], N).ok);
  assert(!c([{ itemId: rope.id, qty: 5 }, { itemId: tent.id, n: 9 }]).ok); assert(!s.stocktakes[0].counts[rope.id]); // all or nothing
  assert(c([{ itemId: rope.id, qty: 7 }, { itemId: tent.id, n: 1, loc: 'Hall' }, { itemId: tent.id, n: 2, loc: 'Shed' }]).ok); assert(c([{ itemId: tent.id, n: 2, off: true }]).ok);
  let rep = L.stocktakeReport(s, k.id, N), row = i => rep.rows.find(x => x.id === i.id);
  assert.strictEqual(row(rope).missing, 1); // 10 owned, 2 out, 7 found
  assert.deepStrictEqual(row(tent).missingUnits, [2, 3]); assert.deepStrictEqual(row(tent).misplaced, [{ n: 1, loc: 'Hall' }]); assert.deepStrictEqual(rep.left.map(x => x.name), ['Pot']);
  assert(c([{ itemId: tent.id, n: 4 }]).ok); rep = L.stocktakeReport(s, k.id, N); assert.deepStrictEqual(row(tent).outButHere, [4]); assert.strictEqual(row(tent).missing, 2);
  assert(L.finishStocktake(s, k.id, [rope.id, tent.id], N).ok);
  const tn = s.items[1]; assert.strictEqual(s.items[0].total, 9); assert.strictEqual(L.unitInfo(s, tn, 3).state, 'oos'); assert.strictEqual(tn.seen[1], N); assert(!tn.seen[2]);
  assert.strictEqual(s.stocktakes[0].summary.lines.length, 2); assert(!s.stocktakes[0].counts); assert(!c([{ itemId: rope.id, qty: 1 }]).ok);
  assert(book(pot, 1, D(11), D(11)).ok); // finished early: bookings open again
});
// Faults found in the December 2026 review
t('moving an event\'s return date counts all its bookings together', () => {
  const s = L.newState(), tent = L.saveItem(s, { name: 'Tent', total: 6 }, T).item, D = k => L.addDays(T, k);
  const e = L.saveEvent(s, { name: 'Camp', start: D(1), end: D(2) }, T).id, a = L.saveEventPatrol(s, { eventId: e, name: 'A' }, T).id, b = L.saveEventPatrol(s, { eventId: e, name: 'B' }, T).id;
  for (const [ep, q] of [[a, 2], [b, 3]]) assert(L.createBooking(s, { itemId: tent.id, qty: q, start: D(1), end: D(2), assign: { type: 'eventPatrol', eventId: e, epId: ep } }, T).ok);
  assert(L.createBooking(s, { itemId: tent.id, qty: 2, start: D(5), end: D(6), borrower: 'Cubs' }, T).ok);
  const r = L.moveEventReturn(s, e, D(5), T); assert(!r.ok && /not enough Tent/.test(r.error)); // 2 + 3 + 2 is more than 6
  assert(s.bookings.every(x => x.borrower === 'Cubs' || x.end === D(2))); assert(L.moveEventReturn(s, e, D(4), T).ok);
});
t('an event can\'t be moved past the rego of a trailer it has out', () => {
  const s = L.newState(), D = k => L.addDays(T, k), tr = L.saveItem(s, { name: 'Trailer', kind: 'trailer', total: 1 }, T).item; assert(L.renewRegos(s, [{ itemId: tr.id, n: 1, date: D(5) }], T).ok);
  const e = L.saveEvent(s, { name: 'Camp', start: T, end: D(2) }, T).id, b = L.createBooking(s, { itemId: tr.id, qty: 1, start: T, end: D(2), driver: 'Sam', assign: { type: 'event', eventId: e } }, T);
  assert(b.ok && L.scanCheckOut(s, b.booking.id, 1, null, T).ok); assert(!L.moveEventReturn(s, e, D(8), T).ok); assert(L.moveEventReturn(s, e, D(4), T).ok);
});
t('editing a half-collected booking can\'t end the collected part before it starts', () => {
  const s = L.newState(), D = k => L.addDays(T, k), gas = L.saveItem(s, { name: 'Gas', total: 4 }, T).item, bbq = L.saveItem(s, { name: 'BBQ', total: 2, needs: [{ itemId: gas.id, per: 1 }] }, T).item;
  assert(L.createBooking(s, { itemId: bbq.id, qty: 1, start: D(4), end: D(6), borrower: 'Cubs' }, T).ok); const of = i => s.bookings.find(b => b.itemId === i.id);
  assert(L.checkOut(s, of(gas).id, null, T).ok); const r = L.editBooking(s, of(bbq).id, { start: D(1), end: D(2), qty: 1, borrower: 'Cubs' }, T);
  assert(!r.ok && /already collected/.test(r.error)); assert.strictEqual(of(gas).end, D(6));
});
t('the quantity owned can\'t drop below what is out', () => {
  const s = L.newState(), pot = L.saveItem(s, { name: 'Pot', total: 6 }, T).item, tent = L.saveItem(s, { name: 'Tent', total: 6, tracked: 'on' }, T).item;
  const out = (i, q) => { const b = L.createBooking(s, { itemId: i.id, qty: q, start: T, end: T, borrower: 'Cubs' }, T).booking; return b; };
  L.checkOut(s, out(pot, 4).id, null, T); assert(/4 .*out/.test(L.saveItem(s, { id: pot.id, name: 'Pot', total: 3 }, T).error)); assert(L.saveItem(s, { id: pot.id, name: 'Pot', total: 4 }, T).ok);
  L.scanCheckOut(s, out(tent, 1).id, 5, null, T); assert(/#5/.test(L.saveItem(s, { id: tent.id, name: 'Tent', total: 3, tracked: 'on' }, T).error)); assert(L.saveItem(s, { id: tent.id, name: 'Tent', total: 5, tracked: 'on' }, T).ok);
});
t('calendar feed: a semicolon in a name is escaped', () => {
  const s = L.newState(), pot = L.saveItem(s, { name: 'Pot', total: 6 }, T).item; L.createBooking(s, { itemId: pot.id, qty: 1, start: T, end: T, borrower: 'Cubs; Owls, A' }, T);
  assert(L.icalFeed(s, { today: T }).includes('SUMMARY:Cubs\\; Owls\\, A - Booked'));
});
t('who may do what: items, maintenance, and what viewers are sent', () => {
  const s = L.newState(), as = (who, role) => { s.actor = who; s.actorRole = role; }; as('Lee', 'leader');
  const r = L.saveItem(s, { name: 'Trailer A', kind: 'trailer', total: 1, value: 900, units: [{ reg: 'T1', serial: 'V1', dates: { 'Rego expiry': '2030-01-01' } }] }, T); assert(r.ok); const it = r.item; // leaders can add, rego included
  assert.deepStrictEqual([it.units[1].reg, it.units[1].dates['Rego expiry']], ['T1', '2030-01-01']); 
  const edit = () => [L.saveItem(s, { id: it.id, name: 'Trailer A', kind: 'trailer', total: 1, value: 900 }, T).ok, L.saveUnit(s, it.id, 1, { reg: 'T1', dates: { 'Rego expiry': '2030-01-01' } }, T).ok];
  assert.deepStrictEqual(edit(), [true, true]); as('Kim', 'leader'); assert.deepStrictEqual(edit(), [false, false]); as('Ann', 'admin'); assert.deepStrictEqual(edit(), [true, true]); // the leader who added it, or an admin
  delete it.addedBy; as('Lee', 'leader'); assert.deepStrictEqual(edit(), [false, false]);
  assert(L.reportIssue(s, it.id, 1, 'flat tyre', false, T).ok); const is = it.issues[0].id;
  const fix = () => [L.addTask(s, it.id, 'Grease', 90, T), L.completeTask(s, it.id, (it.tasks[0] || {}).id, '', T), L.setIssueFunctional(s, it.id, is, true, T), L.resolveIssue(s, it.id, is, 'tube', 20, T), L.setRepairCost(s, it.id, is, 25, T), L.deleteTask(s, it.id, (it.tasks[0] || {}).id, T)].map(x => x.ok);
  assert(fix().every(x => !x)); as('Ann', 'admin'); assert(L.saveTeam(s, { name: 'Fixers', members: ['Lee'], maintenance: true }, T).ok); as('Lee', 'leader'); assert(fix().every(Boolean));
  L.savePatrol(s, { name: 'Owls', members: 'Sam\nJo' }, T); const v = L.forViewer(s), txt = JSON.stringify(v);
  assert(!/Sam|900|"cost"|Fixers/.test(txt) && !v.log.length && v.items[0].name === 'Trailer A'); assert.strictEqual(it.value, 900); assert.strictEqual(s.patrols[0].members.length, 2); // the real data is untouched
});
t('a copy that misses a release is noticed after two days', () => {
  assert(require('fs').readFileSync(__dirname + '/../public/sw.js', 'utf8').includes(`VERSION = 'v${L.VERSION}'`), 'sw.js and logic.js must have the same VERSION');
  let u = L.trackUpdate(null, 66, 66, '2026-01-01'); assert(!L.updateDue(u, '2026-02-01'));
  u = L.trackUpdate(u, 66, 67, '2026-01-02'); assert(!L.updateDue(u, '2026-01-03')); assert(L.updateDue(u, '2026-01-04'));
  u = L.trackUpdate(u, 66, 68, '2026-01-04'); assert.strictEqual(u.since, '2026-01-02'); // another release doesn't restart the wait
  assert.deepStrictEqual(L.trackUpdate(u, 66, 0, '2026-01-05'), u); // GitHub unreachable
  u = L.trackUpdate(u, 67, 68, '2026-01-05'); assert(!L.updateDue(u, '2026-01-06')); // it did update, just not to the newest yet
  u = L.trackUpdate(u, 68, 68, '2026-01-06'); assert.strictEqual(u.since, ''); assert(!L.updateDue(null, '2026-01-06'));
});
t('an item can be in several categories', () => {
  const s = L.newState(), D = '2026-03-01', add = (name, category) => L.saveItem(s, { name, total: 2, category }, D).item;
  const a = add('Kit', ' Safety ,camping,, Safety,  Car   boot '), b = add('Tent', 'Camping'), c = add('Rope', ' , ');
  assert.strictEqual(a.category, 'Safety, camping, Car boot'); assert.deepStrictEqual(L.catsOf(a), ['Safety', 'camping', 'Car boot']); assert.strictEqual(c.category, '');
  assert(L.inCats(a, ['Safety']) && L.inCats(a, ['Car boot', 'x']) && !L.inCats(a, ['Car']) && !L.inCats(a, ['__none__']) && L.inCats(c, ['__none__']) && !L.inCats(undefined, ['Safety']));
  for (const it of [a, b, c]) L.createBooking(s, { itemId: it.id, qty: 1, start: D, end: D, borrower: 'For ' + it.name }, D);
  const feed = cats => ['Kit', 'Tent', 'Rope'].filter(n => L.icalFeed(s, { today: D, cats }).includes('For ' + n)); assert.deepStrictEqual(feed(['Safety']), ['Kit']); assert.deepStrictEqual(feed(['__none__']), ['Rope']); assert.deepStrictEqual(feed(['Car boot', 'Camping']), ['Kit', 'Tent']);
  assert.deepStrictEqual(feed(['Safety, camping, Car boot']), ['Kit']); // a link made when that was one category still works
  assert(L.importItems(s, [{ name: 'Lamp', total: 1, category: 'Camping,Cooking ', mode: 'new' }], D).ok); assert.strictEqual(s.items.find(i => i.name === 'Lamp').category, 'Camping, Cooking');
});
t('categories are merged or renamed on every item', () => {
  const s = L.newState(), D = '2026-03-01', add = (name, category) => L.saveItem(s, { name, total: 1, category }, D).item;
  const a = add('A', 'Tents, Camping'), b = add('B', 'tents'), c = add('C', 'Shelter, Tents'), d = add('D', 'Cooking'), m = (f, t) => L.mergeCategories(s, f, t, D), all = () => [a, b, c, d].map(x => x.category);
  for (const [f, t] of [[[], 'X'], ['Tents', 'X'], [['Tents'], ' '], [['Tents'], 'X, Y'], [['Cooking'], 'Cooking'], [['Nope'], 'X'], [['Tents'], 'x'.repeat(41)]]) assert(!m(f, t).ok, JSON.stringify([f, t])); assert.deepStrictEqual(all(), ['Tents, Camping', 'tents', 'Shelter, Tents', 'Cooking']);
  let r = m(['Shelter'], 'Tents'); assert.strictEqual(r.changed, 2); assert.deepStrictEqual(r.gone.sort(), ['Shelter', 'tents']); assert.deepStrictEqual(all(), ['Tents, Camping', 'Tents', 'Tents', 'Cooking']); // listed once; the odd spelling joins too
  r = m(['Cooking'], 'Kitchen'); assert(r.ok && d.category === 'Kitchen'); assert(/Cooking → Kitchen \(1 item\)/.test(JSON.stringify(s.log)));
});
t('photos: leaders add to anything without one, but only some can change one', () => {
  const s = L.newState(), D = '2026-03-01'; const it = L.saveItem(s, { name: 'Dome', total: 2, tracked: true }, D).item;
  Object.assign(s, { actor: 'Lee', actorRole: 'leader' });
  assert(L.setPhoto(s, { itemId: it.id }, 'aaa', D).ok); assert.strictEqual(it.photo, 'aaa'); assert(!L.setPhoto(s, { itemId: it.id }, 'bbb', D).ok); assert(!L.setPhoto(s, { itemId: it.id }, '', D).ok);
  assert(L.setPhoto(s, { itemId: it.id, unit: 2 }, 'u2', D).ok); assert(!L.setPhoto(s, { itemId: it.id, unit: 3 }, 'x', D).ok);
  const r = L.reportUnitIssue(s, it.id, 1, 'Torn', D); assert(r.issueId); const t1 = { itemId: it.id, issueId: r.issueId };
  assert(L.setPhoto(s, t1, 'i1', D).ok && L.setPhoto(s, t1, 'i2', D).ok); // the reporter can change it
  s.actor = 'Sam'; assert(!L.setPhoto(s, t1, 'i3', D).ok); assert(!L.mayPhoto(s, t1, 'Vic', 'viewer'));
  s.actor = 'Ada'; s.actorRole = 'admin'; assert(L.saveUnit(s, it.id, 2, { note: 'x', dates: {} }, D).ok); assert.strictEqual(it.units[2].photo, 'u2'); // editing details keeps it
  assert(L.saveItem(s, { id: it.id, name: 'Dome', total: 2, tracked: true }, D).ok); assert.strictEqual(it.photo, 'aaa');
  assert(L.setPhoto(s, { itemId: it.id }, '', D).ok); assert(!('photo' in it)); assert(!L.setPhoto(s, { itemId: it.id }, '', D).ok);
  s.actorRole = 'leader'; s.actor = 'Lee'; const own = L.saveItem(s, { name: 'Mine', total: 1 }, D).item; assert(L.setPhoto(s, { itemId: own.id }, 'a', D).ok && L.setPhoto(s, { itemId: own.id }, 'b', D).ok);
});
t('photos loaded from a file find their item by id, then by name', () => {
  const s = L.newState(), D = '2026-03-01', it = L.saveItem(s, { name: 'Dome', total: 2, tracked: true }, D).item, T = x => L.photoTarget(s, x);
  assert.strictEqual(T({ itemId: it.id, item: 'Old name' }).itemId, it.id); assert.strictEqual(T({ itemId: 'zzz', item: ' dome ', unit: 2 }).unit, 2);
  for (const x of [null, 5, {}, { itemId: 'zzz', item: 'Nope' }, { itemId: it.id, unit: 9 }, { itemId: it.id, issueId: 'x' }, { itemId: 'zzz', item: 'Dome', issueId: 'x' }]) assert.strictEqual(T(x), null);
  assert.strictEqual(L.setPhotos(s, [[{ itemId: it.id }, 'a'], [{ itemId: it.id, unit: 1 }, 'b'], [{ itemId: 'gone' }, 'c']], D).done, 2); assert(it.photo === 'a' && it.units[1].photo === 'b'); assert(!L.setPhotos(s, [[{ itemId: 'gone' }, 'c']], D).ok);
});
t('the photo download is a proper zip', () => {
  const fs = require('fs'), f = require('path').join(require('os').tmpdir(), 'hitch-zip-' + process.pid + '.zip');
  fs.writeFileSync(f, L.zip([{ name: 'Tent – #1.jpg', bytes: new Uint8Array([1, 2, 3]) }, { name: 'b.jpg', bytes: Buffer.from('hello') }]));
  const out = require('child_process').execFileSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip(),[(n,len(z.read(n))) for n in z.namelist()])', f], { encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8' }) }); fs.unlinkSync(f);
  assert.strictEqual(out.trim(), "None [('Tent – #1.jpg', 3), ('b.jpg', 5)]");
});
(async () => { // a zip is read back, including one made by another program
  const f = [{ name: 'Tent – #1.jpg', bytes: new Uint8Array([1, 2, 3]) }, { name: 'hitch-photos.json', bytes: new TextEncoder().encode('{}') }], same = async z => (await L.unzip(new Uint8Array(z))).map(x => [x.name, Buffer.from(x.bytes).toString()]);
  assert.deepStrictEqual(await same(L.zip(f)), f.map(x => [x.name, Buffer.from(x.bytes).toString()]));
  const other = require('child_process').execFileSync('python3', ['-c', 'import zipfile,sys,io;b=io.BytesIO();z=zipfile.ZipFile(b,"w",zipfile.ZIP_DEFLATED);z.writestr("photos/","");z.writestr("photos/a.txt","hello "*500);z.writestr("__MACOSX/a","x");z.close();sys.stdout.buffer.write(b.getvalue())']);
  assert.deepStrictEqual(await same(other), [['photos/a.txt', 'hello '.repeat(500)]]); assert.strictEqual(await L.unzip(new Uint8Array(100)), null); assert.strictEqual(await L.unzip(new Uint8Array(0)), null); assert.strictEqual(await L.unzip(L.zip(f).slice(60)), null);
  console.log('ok - zips are read back, and broken ones are refused'); n++;
  console.log(n + ' tests passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

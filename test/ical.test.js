// Reading other people's calendars: node test/ical.test.js
const assert = require('assert'), { read } = require('../src/ical.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const cal = (...evs) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...evs.map(e => 'BEGIN:VEVENT\r\n' + e.trim().split('\n').map(x => x.replace(/^ {2,}(?=\S)/, '')).join('\r\n') + '\r\nEND:VEVENT'), 'END:VCALENDAR'].join('\r\n');
const go = (text, o) => read(text, Object.assign({ home: 'Australia/Sydney', from: '2026-01-01', to: '2026-12-31' }, o)), S = 'DTSTART;TZID=Australia/Sydney:', E = 'DTEND;TZID=Australia/Sydney:';
const days = (text, o) => go(text, o).events.map(e => e.s);

t('single events: times, places, folded and escaped text', () => {
  const r = go(cal(`UID:1\n${S}20260310T183000\n${E}20260310T200000\nSUMMARY:Karate\\, juniors\\; be\n ginners\nLOCATION:Main hall\nDESCRIPTION:Call Sam 0400`)).events;
  assert.deepStrictEqual(r, [{ t: 'Karate, juniors; beginners', s: '2026-03-10', e: '2026-03-10', h: '18:30', he: '20:00', l: 'Main hall' }]);
});
t('all-day events end the day before DTEND; midnight finishes stay on the night', () => {
  assert.deepStrictEqual(go(cal('DTSTART;VALUE=DATE:20260501\nDTEND;VALUE=DATE:20260504\nSUMMARY:Fete', 'DTSTART;VALUE=DATE:20260601\nSUMMARY:One day', `${S}20260701T200000\n${E}20260702T000000\nSUMMARY:Party`, `${S}20260710T220000\nDURATION:PT4H\nSUMMARY:Late`)).events.map(e => [e.s, e.e, e.h, e.he]),
    [['2026-05-01', '2026-05-03', '', ''], ['2026-06-01', '2026-06-01', '', ''], ['2026-07-01', '2026-07-01', '20:00', '00:00'], ['2026-07-10', '2026-07-11', '22:00', '02:00']]);
});
t('other time zones are shown in the group\'s, daylight saving included', () => {
  const r = go(cal('DTSTART:20260115T080000Z\nDTEND:20260115T090000Z\nSUMMARY:summer', 'DTSTART:20260715T080000Z\nDTEND:20260715T090000Z\nSUMMARY:winter', 'DTSTART;TZID=AUS Eastern Standard Time:20260716T190000\nDTEND;TZID=AUS Eastern Standard Time:20260716T200000\nSUMMARY:outlook',
    'DTSTART;TZID="/freeassociation.sourceforge.net/Australia/Perth":20260717T230000\nDURATION:PT1H\nSUMMARY:perth', 'DTSTART;TZID=Nowhere/Land:20260718T100000\nSUMMARY:odd zone')).events;
  assert.deepStrictEqual(r.map(e => [e.s, e.h]), [['2026-01-15', '19:00'], ['2026-07-15', '18:00'], ['2026-07-16', '19:00'], ['2026-07-18', '01:00'], ['2026-07-18', '10:00']]);
});
t('weekly hall bookings: days, every second week, until, count, and keeping the same clock time', () => {
  const r = go(cal(`UID:w\n${S}20200107T180000\n${E}20200107T190000\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH\nSUMMARY:Cubs`), { from: '2026-04-01', to: '2026-04-09' }).events;
  assert.deepStrictEqual(r.map(e => [e.s, e.h]), [['2026-04-02', '18:00'], ['2026-04-07', '18:00'], ['2026-04-09', '18:00']]); // the clocks changed on 5 April
  assert.deepStrictEqual(days(cal(`${S}20260105T180000\nRRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20260202T070000Z`)), ['2026-01-05', '2026-01-19', '2026-02-02']);
  assert.deepStrictEqual(days(cal(`${S}20260105T180000\nRRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20260202T065900Z`)), ['2026-01-05', '2026-01-19']);
  assert.deepStrictEqual(days(cal(`${S}20251222T180000\nRRULE:FREQ=WEEKLY;COUNT=4`)), ['2026-01-05', '2026-01-12']); // two were last year
  assert.deepStrictEqual(days(cal('DTSTART:20260105T200000Z\nDURATION:PT1H\nRRULE:FREQ=WEEKLY;COUNT=2')), ['2026-01-06', '2026-01-13']);
});
t('daily, monthly and yearly repeats', () => {
  assert.deepStrictEqual(days(cal(`${S}20260130T180000\nRRULE:FREQ=DAILY;INTERVAL=3;COUNT=3`)), ['2026-01-30', '2026-02-02', '2026-02-05']);
  const m = r => days(cal(`${S}20250101T180000\nRRULE:${r}`), { to: '2026-04-30' });
  assert.deepStrictEqual(m('FREQ=MONTHLY;BYDAY=2TU'), ['2026-01-13', '2026-02-10', '2026-03-10', '2026-04-14']);
  assert.deepStrictEqual(m('FREQ=MONTHLY;BYDAY=-1FR'), ['2026-01-30', '2026-02-27', '2026-03-27', '2026-04-24']);
  assert.deepStrictEqual(m('FREQ=MONTHLY;BYMONTHDAY=-1'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepStrictEqual(m('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1'), ['2026-01-01', '2026-02-02', '2026-03-02', '2026-04-01']);
  assert.deepStrictEqual(days(cal(`${S}20250131T180000\nRRULE:FREQ=MONTHLY`), { to: '2026-05-31' }), ['2026-01-31', '2026-03-31', '2026-05-31']); // months without a 31st are skipped
  assert.deepStrictEqual(days(cal('DTSTART;VALUE=DATE:20100425\nRRULE:FREQ=YEARLY'), {}), ['2026-04-25']);
  assert.deepStrictEqual(days(cal('DTSTART;VALUE=DATE:20100502\nRRULE:FREQ=YEARLY;BYMONTH=5;BYDAY=2SU'), {}), ['2026-05-10']);
});
t('left-out, moved, cancelled and extra dates', () => {
  const base = `UID:m\n${S}20260105T180000\n${E}20260105T190000\nRRULE:FREQ=WEEKLY;COUNT=5\nSUMMARY:Band`;
  const r = go(cal(`${base}\nEXDATE;TZID=Australia/Sydney:20260112T180000\nEXDATE:20260119T070000Z`, `UID:m\nRECURRENCE-ID;TZID=Australia/Sydney:20260126T180000\n${S}20260127T173000\n${E}20260127T190000\nSUMMARY:Band (moved)`,
    `UID:m\nRECURRENCE-ID;TZID=Australia/Sydney:20260202T180000\n${S}20260202T180000\nSTATUS:CANCELLED\nSUMMARY:Band`)).events;
  assert.deepStrictEqual(r.map(e => [e.s, e.h, e.t]), [['2026-01-05', '18:00', 'Band'], ['2026-01-27', '17:30', 'Band (moved)']]);
  assert.deepStrictEqual(days(cal(`${S}20260105T180000\nRDATE;TZID=Australia/Sydney:20260108T180000`)), ['2026-01-05', '2026-01-08']);
  assert.deepStrictEqual(days(cal(`${S}20260105T180000\nSTATUS:CANCELLED`)), []);
});
t('private events keep their details hidden; reminders inside events are ignored', () => {
  const r = go(cal(`${S}20260105T180000\nSUMMARY:Secret party\nLOCATION:Kitchen\nCLASS:PRIVATE\nBEGIN:VALARM\nSUMMARY:nope\nEND:VALARM`)).events; assert.deepStrictEqual([r[0].t, r[0].l], ['Private event', '']);
  assert.strictEqual(go(cal(`${S}20260105T180000\nSUMMARY:Real\nBEGIN:VALARM\nDURATION:PT9H\nSUMMARY:nope\nEND:VALARM`)).events[0].t, 'Real');
});
t('not a calendar, broken events, and limits', () => {
  assert(!go('<html>Sign in</html>').ok); assert.deepStrictEqual(go(cal('SUMMARY:no date', 'DTSTART:rubbish', `${S}20260105T180000\nRRULE:FREQ=HOURLY`)).events.length, 1);
  const r = go(cal(`${S}20200101T180000\nRRULE:FREQ=DAILY`), { max: 10 }); assert(r.more && r.events.length === 10);
});
t('a large, old calendar is read quickly', () => {
  const evs = []; for (let i = 0; i < 6000; i++) evs.push(`UID:${i}\nDTSTART:20${String(10 + i % 16)}0${1 + i % 9}1${i % 9}T080000Z\nDTEND:20${String(10 + i % 16)}0${1 + i % 9}1${i % 9}T090000Z\nSUMMARY:Old ${i}\nDESCRIPTION:${'x'.repeat(150)}`);
  for (let i = 0; i < 15; i++) evs.push(`UID:r${i}\nDTSTART;TZID=Australia/Sydney:20200106T1${i % 9}0000\nDTEND;TZID=Australia/Sydney:20200106T190000\nRRULE:FREQ=WEEKLY\nSUMMARY:Weekly ${i}`);
  const x = cal(...evs); go(x); const t0 = process.hrtime.bigint(), r = go(x), ms = Number(process.hrtime.bigint() - t0) / 1e6; console.log(`     ${(x.length / 1e6).toFixed(1)} MB in ${ms.toFixed(0)} ms`); assert(r.events.length >= 700 && ms < 500);
});
console.log(n + ' calendar tests passed');

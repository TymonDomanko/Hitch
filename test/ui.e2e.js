// Browser test of the main screens, run against a freshly seeded demo: node test/ui.e2e.js [url] (needs Playwright)
const { chromium } = require('playwright'), assert = require('assert'), { execSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const URL_ = process.argv[2] || 'http://localhost:8788', SHOTS = process.env.SHOTS;
let n = 0; const ok = m => console.log('ok -', m, ++n);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hitch-ui-'));
  // a film of two printed labels (a QR code and a Code 128 barcode) for the pretend camera
  const b0 = await chromium.launch(), p0 = await b0.newPage({ viewport: { width: 1200, height: 900 } }); p0.setDefaultTimeout(8000);
  const login = async p => { await p.goto(URL_); await p.click('[data-act=demologin][data-role=admin]'); await p.waitForSelector('#nav [data-v=items]'); await p.evaluate(() => localStorage.setItem('tour-done', '1')); await p.waitForTimeout(700); if (await p.locator('button:has-text("Skip")').count()) await p.locator('button:has-text("Skip")').first().click(); };
  await login(p0);
  const op = async (p, op, ...args) => p.evaluate(([op, args, today]) => fetch('/api/op', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'scout' }, body: JSON.stringify({ op, args, today }) }).then(r => r.json()), [op, args, await p.evaluate(() => ScoutLogic.toISO(new Date()))]);
  const state = async p => (await p.evaluate(() => fetch('/api/state', { headers: { 'x-requested-with': 'scout' } }).then(r => r.json()))).state;
  let S = await state(p0); const today = await p0.evaluate(() => ScoutLogic.toISO(new Date())), it = x => S.items.find(i => i.name === x), dome = it('Dome tent'), ruck = it('Rucksack 60L');
  const day = async k => require('../public/logic.js').addDays(today, k);
  await p0.evaluate(([dome, base]) => { const q = qrcode(0, 'M'); q.addData(base + '/#u=' + dome + '.1'); q.make(); document.body.innerHTML = '<div style="background:#fff;position:fixed;inset:0;display:grid;place-items:center">' + q.createSvgTag({ cellSize: 8, margin: 4 }) + '</div>'; }, [dome.id, URL_]);
  await p0.screenshot({ path: dir + '/1.png' }); await b0.close();
  execSync(`ffmpeg -loglevel error -y -loop 1 -t 2 -i ${dir}/1.png -r 10 -pix_fmt yuv420p ${dir}/cam.y4m`);
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${dir}/cam.y4m`] });
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block', permissions: ['camera'] }), p = await ctx.newPage(), errs = []; p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shot = async x => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${x}.png` }); };
  const nav = async v => { await p.click(`#nav [data-v=${v}]`); await p.waitForTimeout(150); };
  await login(p);

  /* looking something up: one scan opens its page, inside the app */
  await p.click('#nav [data-v=items]'); await p.click('#view [data-act=scan]');
  await p.waitForFunction(() => { const h = document.querySelector('#dlg h2'); return h && /Dome tent #1/.test(h.textContent); }, null, { timeout: 15000 });
  assert(await p.evaluate(() => !document.querySelector('#scanvid'))); ok('a scanned label opens that item inside the app'); await shot('scan-lookup'); await p.click('#dlg [data-close]'); await p.click('#nav [data-v=bookings]');
  /* admins decide who can scan */
  const setCam = async v => { await nav('settings'); if (!await p.isVisible('#camwho')) await p.click('summary:has-text("Camera scanning")'); await p.selectOption('#camwho', v); await Promise.all([p.waitForResponse(r => r.url().endsWith('/api/op')), p.click('[data-act=camscan]')]); await p.waitForTimeout(100); }, asRole = async r => { const x = await b.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' }), y = await x.newPage(); await y.goto(URL_); await y.evaluate(role => fetch('/api/demo', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'scout' }, body: JSON.stringify({ role }) }), r); await y.reload(); await y.click('#nav [data-v=items]'); await y.waitForSelector('#q'); assert.strictEqual(await y.locator('#view [data-v=stocktake]').count(), 0); await y.locator('#view [data-act=item]:has-text("Dome tent")').first().click(); await y.waitForSelector('#dlg h2'); assert.strictEqual(await y.locator('#dlg [data-act=edititem]').count(), 0); assert.strictEqual(await y.locator('#dlg [data-act=addtask]').count(), r === 'leader' ? 1 : 0); /* the demo leader is in a maintenance team */ await y.evaluate(() => document.querySelector('#dlg').close());
    if (r === 'leader') { await y.click('[data-act=additem]'); await y.fill('#dlg [name=name]', 'Added by a leader ' + Date.now()); await y.click('#dlg button.pri'); await y.waitForSelector('#dlg', { state: 'hidden' }); await y.locator('#view [data-act=item]:has-text("Added by a leader")').first().click(); assert.strictEqual(await y.locator('#dlg [data-act=edititem]').count(), 1); await y.click('#dlg [data-act=edititem]'); assert.strictEqual(await y.locator('#delitem').count(), 0); await y.evaluate(() => document.querySelector('#dlg').close()); }
    else { assert(!/Equipment value/.test(await y.textContent('#view'))); await y.click('#nav [data-v=settings]'); assert.strictEqual(await y.locator('[data-act=export]').count(), 0); assert(!/Activity log/.test(await y.textContent('#view'))); await y.click('#nav [data-v=bookings]'); assert(!/Archive/.test(await y.textContent('#view .tabs'))); await y.click('#nav [data-v=items]'); }
    const c = await y.locator('#view [data-act=scan]').count(); await x.close(); return c; };
  await setCam('admin'); await p.locator('#camwho').scrollIntoViewIfNeeded(); await shot('camera-setting'); await nav('items'); assert.strictEqual(await p.locator('#view [data-act=scan]').count(), 1); assert.strictEqual(await asRole('leader'), 0);
  await setCam('off'); await nav('items'); assert.strictEqual(await p.locator('#view [data-act=scan]').count(), 0); await setCam('all'); assert.strictEqual(await asRole('leader'), 1); assert.strictEqual(await asRole('viewer'), 1); ok('admins choose who sees the scan buttons; only admins see stocktake; leaders edit what they added'); await nav('bookings');
  /* scanning out: the camera reads the QR code, the rest is typed like a barcode scanner would */
  await op(p, 'createBookings', { lines: [{ itemId: dome.id, qty: 2 }, { itemId: ruck.id, qty: 2 }], start: today, end: await day(1), borrower: 'Test crew' });
  await p.reload(); await p.waitForSelector('#nav [data-v=items]'); await nav('bookings');
  await p.click('#view [data-act=scan]'); await p.selectOption('#scanwho', { label: (await p.locator('#scanwho option').allTextContents()).find(x => x.startsWith('Test crew')) });
  await p.waitForFunction(() => /Dome tent #1/.test(document.querySelector('#scanlist').textContent), null, { timeout: 15000 }); ok('the camera reads a QR label');
  const type = async t => { await p.fill('#scantext', t); await p.press('#scantext', 'Enter'); await p.waitForTimeout(80); };
  await type('DOM #2'); assert(/#2/.test(await p.textContent('#scanmsg'))); await type('Gazebo'); assert(/isn't on the booking for Test crew/.test(await p.textContent('#scanmsg'))); await type('nonsense'); assert(/Nothing in Hitch/.test(await p.textContent('#scanmsg')));
  assert(/Still to scan: 2× Rucksack/.test(await p.textContent('#scanlist'))); await type('rucksack 60l'); assert(/Everything on this booking/.test(await p.textContent('#scanlist'))); await shot('scan');
  await p.click('#scango'); await shot('scan-out'); await p.click('#dlg button.pri:has-text("Check out selected")'); await p.waitForSelector('#dlg', { state: 'hidden' });
  S = await state(p); let bk = S.bookings.filter(x => x.borrower === 'Test crew'); assert(bk.every(x => x.status === 'out')); assert.deepStrictEqual(bk.find(x => x.itemId === dome.id).units, [1, 2]); ok('scanned gear is checked out in one go');
  assert(await p.evaluate(() => !document.querySelector('#scanvid'))); ok('the camera view is gone afterwards');
  await p.click('#view [data-act=scan]').catch(() => {}); await p.click('[data-act=scanmode][data-m=in]'); await p.waitForFunction(() => /Dome tent #1/.test(document.querySelector('#scanlist').textContent), null, { timeout: 15000 });
  await p.click('#scango'); assert.strictEqual(await p.inputValue('#dlg input[name^=q_]'), '1'); await p.click('#dlg button.pri'); await p.waitForSelector('#dlg', { state: 'hidden' });
  S = await state(p); bk = S.bookings.find(x => x.borrower === 'Test crew' && x.itemId === dome.id); assert.deepStrictEqual([bk.status, bk.returned, bk.back], ['out', 1, [1]]); ok('one of two tents scanned back in');

  /* repeat booking */
  await p.click('#view [data-act=newbooking]'); await p.selectOption('#bk-item', ruck.id); await p.fill('#bk-start', await day(14)); await p.fill('#bk-end', await day(14)); await p.selectOption('[name=atype]', 'other'); await p.fill('[name=borrower]', 'Weekly crew');
  await p.selectOption('#rp-every', '7'); await p.fill('#rp-until', await day(49)); assert(/6 bookings/.test(await p.textContent('#rp-sum'))); await shot('repeat'); await p.click('#dlg button.pri'); await p.waitForSelector('#dlg', { state: 'hidden' });
  S = await state(p); assert.strictEqual(S.bookings.filter(x => x.borrower === 'Weekly crew').length, 6); const cards = () => p.locator('#view .card:has-text("Weekly crew")').count(); assert.strictEqual(await cards(), 1); ok('a repeat books every date and lists as one');
  await p.locator('#view .card:has-text("Weekly crew") [data-act=series]').click(); assert.strictEqual(await cards(), 6); await shot('series');
  await p.locator('#view .card:has-text("Weekly crew") [data-act=cancel]').nth(2).click(); await p.click('#dlg input[value=all]'); await p.click('#dlg button.pri'); await p.waitForTimeout(400);
  S = await state(p); assert.strictEqual(S.bookings.filter(x => x.borrower === 'Weekly crew' && x.status === 'booked').length, 2); ok('cancelling from the third date keeps the first two');

  /* repair cost */
  await nav('maint'); await shot('maint'); await p.locator('#view .alert:has-text("Trangia") [data-act=resolve]').click(); await p.fill('#dlg [name=cost]', 'abc'); await p.click('#dlg button.pri'); await p.waitForSelector('#dlg .err:not(:empty)'); assert(/Enter the cost/.test(await p.textContent('#dlg .err')));
  await p.fill('#dlg [name=cost]', '$12.50'); await shot('fix'); await p.click('#dlg button.pri'); await p.waitForSelector('#dlg', { state: 'hidden' }); await nav('reports'); assert(/\$12\.50/.test(await p.textContent('#view'))); await p.selectOption('#repdays', '365'); assert(/#2 cost more than it's worth/.test(await p.textContent('#view'))); await shot('reports'); ok('repair costs show in Reports');

  /* stocktake */
  await nav('items'); await p.click('#view [data-v=stocktake]'); await shot('stk-plan'); await p.locator('#view [data-act=stkedit]').first().click(); await p.fill('#dlg [name=start]', today); await p.waitForTimeout(100); assert(/already made/.test(await p.textContent('#stk-over'))); await p.click('#dlg button.pri'); await p.waitForSelector('#dlg', { state: 'hidden' });
  const no = await op(p, 'createBooking', { itemId: ruck.id, qty: 1, start: today, end: today, borrower: 'X' }); assert(!no.ok && /stocktake/.test(no.error)); ok('a stocktake blocks new bookings');
  await p.locator('.card:has-text("Rucksack 60L") input[data-stkqty]').fill('3'); await p.keyboard.press('Tab'); await p.locator('.card:has-text("Gazebo") [data-act=stkall]').click(); await p.locator(`[data-act=stkunit][data-id="${dome.id}"][data-n="3"]`).click(); await p.waitForTimeout(500);
  await p.selectOption('#stkloc', 'Hall cupboard'); await p.click('#view [data-act=scan]'); await p.waitForFunction(() => /Dome tent #1/.test(document.querySelector('#scanlist').textContent), null, { timeout: 15000 }); await p.waitForTimeout(400); await shot('stk-scan'); await p.click('#dlg [data-close]'); await p.selectOption('#stkloc', ''); await shot('stk-count');
  assert(/missing/.test(await p.textContent('.card:has(input[data-stkqty]):has-text("Rucksack 60L")'))); assert(/found in Hall cupboard/.test(await p.textContent('#view'))); ok('counts by hand and by camera, and notes the wrong place');
  await ctx.setOffline(true); await p.locator('.card:has-text("Gas bottle") [data-act=stkall]').click(); await p.waitForTimeout(300); await ctx.setOffline(false); await p.waitForTimeout(6000); S = await state(p); assert(S.stocktakes.some(k => k.counts && k.counts[it('Gas bottle').id])); ok('a count made with no signal is sent later');
  await p.click('[data-act=stkfinish]'); await shot('stk-finish'); await p.locator(`#dlg [name="f_${ruck.id}"]`).check(); await p.click('#dlg button.pri'); await p.waitForSelector('#dlg', { state: 'hidden' }); S = await state(p); assert.strictEqual(S.items.find(i => i.id === ruck.id).total, 8); await p.locator('#view details.card summary').first().click(); await shot('stk-done'); ok('finishing corrects what was ticked');
  await nav('calendar'); if (!(await p.locator('.ev.stk').count())) await p.click('[data-act=calnext]'); await p.waitForTimeout(150); if (!(await p.locator('.ev.stk').count())) await p.click('[data-act=calnext]'); assert(await p.locator('.ev.stk').count()); await shot('cal'); ok('the stocktake is on the calendar');
  await p.click('[data-act=caltoday]'); await p.waitForSelector('.ev.ext'); await shot('other-calendar'); await p.locator('.ev.ext').first().click(); assert(/Hall bookings/.test(await p.textContent('#dlg'))); await shot('other-calendar-day'); await p.click('#dlg [data-close]');
  await nav('items'); await p.click('[data-act=additem]'); const sug = () => p.locator('.sug li').allTextContents(), box = n => p.locator(`#dlg [name=${n}]`);
  await box('category').pressSequentially('c'); assert.deepStrictEqual((await sug()).slice(0, 2), ['Camping', 'Cooking']); await shot('suggest'); await p.locator('.sug li', { hasText: 'Cooking' }).click(); assert.strictEqual(await box('category').inputValue(), 'Cooking'); assert.strictEqual((await sug()).length, 0);
  await box('location').pressSequentially('SHED'); assert.deepStrictEqual(await sug(), ['Shed', 'Boat shed']); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); assert.strictEqual(await box('location').inputValue(), 'Boat shed'); assert(await p.isVisible('#dlg'));
  await box('location').fill('Conta'); assert.strictEqual((await sug()).length, 2); await p.keyboard.press('Escape'); assert.strictEqual((await sug()).length, 0); assert(await p.isVisible('#dlg')); await box('location').fill('Brand new place'); assert.strictEqual((await sug()).length, 0); await p.evaluate(() => document.querySelector('#dlg').close()); ok('categories and places already in use are suggested while typing');
  await p.waitForSelector('img.thumb'); assert(await p.evaluate(() => [...document.querySelectorAll('img.thumb')].slice(0, 2).every(i => i.complete && i.naturalWidth))); await shot('photos-list'); await p.locator('#view [data-act=item]:has-text("Patrol tent")').first().click(); await p.click('.photo>img'); await p.click('.bigphoto button'); await p.waitForSelector('.bigphoto', { state: 'detached' }); await shot('photos-item'); await p.click('#dlg [data-close]'); await nav('calendar'); ok('pictures show in the list and on the item, and enlarge');
  await p.click('[data-act=exttoggle]'); assert.strictEqual(await p.locator('.ev.ext').count(), 0); await nav('items'); await nav('calendar'); assert.strictEqual(await p.locator('.ev.ext').count(), 0); await p.click('[data-act=exttoggle]'); assert(await p.locator('.ev.ext').count()); ok('another calendar shows beside the bookings and can be hidden');

  for (const v of ['dashboard', 'bookings', 'items', 'teams', 'settings']) await nav(v);
  await p.setViewportSize({ width: 390, height: 800 }); await p.evaluate(() => { document.querySelector('#nav [data-v=items]').click(); }); await p.click('#view [data-v=stocktake]'); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'page is wider than a phone'); await p.evaluate(() => { document.querySelector('#nav [data-v=bookings]').click(); }); await p.click('#view [data-act=scan]'); await p.waitForTimeout(600); await shot('phone-scan'); ok('fits a phone');
  { // the "newer version" notice, with the server's answer changed to say a release was missed
    await p.setViewportSize({ width: 1200, height: 900 }); let latest = 999;
    await p.route('**/api/admin', async r => { const x = await r.fetch(), j = await x.json(); if (j.users) j.update = { latest }; await r.fulfill({ response: x, json: j }); });
    const home = async () => { await p.goto(URL_); await p.waitForSelector('#nav [data-v=items]'); await p.waitForTimeout(700); };
    await home(); await p.waitForSelector('#updnote'); await shot('update-notice'); await p.click('[data-act=updhide]'); assert.strictEqual(await p.locator('#updnote').count(), 0);
    await home(); assert.strictEqual(await p.locator('#updnote').count(), 0); latest = 1000; await home(); await p.waitForSelector('#updnote'); ok('the update notice hides until the next release'); }
  assert.deepStrictEqual(errs.filter(e => !/ERR_INTERNET_DISCONNECTED/.test(e)), []); ok('no errors in the console');
  await b.close(); fs.rmSync(dir, { recursive: true }); console.log(n + ' browser checks passed');
})().catch(e => { console.error(e); process.exit(1); });

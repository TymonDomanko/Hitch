const assert = require('assert'), zlib = require('zlib'), I = require('../public/importer.js');
let n = 0; const queue = [];
const t = (name, fn) => queue.push([name, fn]);

// a tiny hand-made .xlsx (zip of xml files)
function zip(files) {
  const parts = [], cd = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name), raw = Buffer.from(text), def = zlib.deflateRawSync(raw), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(def.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
    parts.push(h, nb, def);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(def.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    cd.push(c, nb); off += 30 + nb.length + def.length;
  }
  const cdb = Buffer.concat(cd), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cd.length / 2, 8); e.writeUInt16LE(cd.length / 2, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
  const b = Buffer.concat([...parts, cdb, e]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
const xlsx = zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Gear &amp; kit" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><t>Qty</t></si><si><r><t>Tent </t></r><r><t>&amp; fly</t></r></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>4</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Rope</t></is></c></row></sheetData></worksheet>',
});

t('csv: commas, semicolons, tabs, quotes', () => {
  assert.deepStrictEqual(I.parseCSV('a,b\n"x, y","say ""hi"""\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.deepStrictEqual(I.parseCSV('a;b\r\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepStrictEqual(I.parseCSV('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
});
t('xlsx: shared, rich and inline strings, gaps, sheet names', async () => {
  const sh = await I.readXlsx(xlsx);
  assert.strictEqual(sh[0].name, 'Gear & kit');
  assert.deepStrictEqual(sh[0].rows, [['Name', '', 'Qty'], ['Tent & fly', '', '4'], ['Rope']]);
  assert.strictEqual((await I.readFile(xlsx, 'x'))[0].rows.length, 3);
});
t('readFile treats other bytes as CSV and rejects junk zips', async () => {
  assert.strictEqual((await I.readFile(Buffer.from('a,b\n1,2'), 'x.csv'))[0].rows.length, 2);
  await assert.rejects(() => I.readXlsx(new Uint8Array(40).buffer));
});
t('dates: day first, ISO, text months, serials, US style', () => {
  assert.strictEqual(I.normDate('03/04/2021').value, '2021-04-03');
  assert.strictEqual(I.normDate('03/04/2021', true).value, '2021-03-04');
  assert.strictEqual(I.normDate('2021-04-03').value, '2021-04-03');
  assert.strictEqual(I.normDate('3 Apr 2021').value, '2021-04-03');
  assert.strictEqual(I.normDate('44289').value, '2021-04-03');
  assert.strictEqual(I.normDate('').value, '');
  assert(I.normDate('31/02/2021').error && I.normDate('banana').error);
});
t('money and quantities', () => {
  assert.strictEqual(I.normMoney('$1,234.50').value, '1234.5'); assert(I.normMoney('-4').error); assert.strictEqual(I.normMoney('').value, '');
  assert.strictEqual(I.normQty('3').value, 3); assert(I.normQty('0').error); assert(I.normQty('abc').error); assert(I.normQty('').blank);
});
t('asset tiger: detected, one row per asset combined into a quantity', () => {
  const g = [['Asset Tag ID', 'Description', 'Purchase Date', 'Cost', 'Category', 'Site', 'Brand'],
    ['A-1', 'DOME TENT', '03/04/2021', '$100', 'tents', 'Shed', 'Coleman'], ['A-2', 'DOME TENT', '01/02/2020', '$100', 'tents', 'Shed', 'Coleman'],
    ['A-3', 'Gas stove', '', '', '', 'Shed', ''], ['', '', '', '', '', '', '']];
  const pre = I.detectPreset(g[0]); assert.strictEqual(pre, 'assettiger');
  const m = I.guessMap(g[0], pre); assert.strictEqual(m.map.name, 1); assert.strictEqual(m.map.code, 0); assert.strictEqual(m.map.value, 3); assert(m.noteCols.includes(6));
  const rows = I.buildRows(g, 0, m.map, m.noteCols, { group: true, fixCase: true }, ['gas STOVE']);
  assert.strictEqual(rows.length, 2);
  const tent = rows[0]; assert.strictEqual(tent.name, 'Dome Tent'); assert.strictEqual(tent.qty, 2); assert.strictEqual(tent.purchased, '2020-02-01'); assert.strictEqual(tent.category, 'Tents'); assert(/A-1, A-2/.test(tent.notes) && /Brand: Coleman/.test(tent.notes));
  assert.strictEqual(rows[1].dup, 'gas STOVE'); assert.strictEqual(rows[1].action, 'skip');
});
t('without combining, same names in a file are held back', () => {
  const g = [['Name', 'Qty'], ['Rope', '2'], ['rope', '3'], ['', '1']];
  const m = I.guessMap(g[0], 'generic'), rows = I.buildRows(g, 0, m.map, [], { fixCase: false }, []);
  assert.deepStrictEqual(rows.map(r => r.include), [true, false, false]);
});
t('scout form: section headings become categories, totals and form text skipped', () => {
  const g = [['FORM P8'], ['Formation :', 'x'], ['ITEM DESCRIPTION', '', '', '', '', 'QUANTITY', '', 'VALUE'], ['FLAGS'], ['Troop flag', '', '', '', '', '1', '', '40'], ['', '', '', '', '', 'Sub Total', '', '40'],
    ['TENTS / FLYS'], ['DOME TENT', '', '', '', '', '4', '', '800'], ['WATER ACTIVITIES (All types, PFD\'s etc)'], ['Canoe', '', '', '', '', '2', '', '300'], ['', '', '', '', '', 'Sub Total'],
    ['ITEM DESCRIPTION', '', '', '', '', 'QUANTITY', '', 'VALUE'], ['FURNITURE'], ['Table', '', '', '', '', '', '', '60'],
    ['TOTAL VALUE OF FURNITURE, EQUIPMENT etc', '', '', '', '', 'Total ', '', '1200'], ['Signature', '', '', '', '', '', '', '']];
  const f = I.flattenForm(g); assert(f);
  assert.deepStrictEqual(f, [['Item description', 'Quantity', 'Value', 'Category'], ['Troop flag', '1', '40', 'Flags'], ['DOME TENT', '4', '800', 'Tents / Flys'], ['Canoe', '2', '300', 'Water Activities'], ['Table', '', '60', 'Furniture']]);
  assert.strictEqual(I.detectPreset(f[0]), 'scoutform'); assert.strictEqual(I.flattenForm([['a', 'b']]), null);
  const m = I.guessMap(f[0], 'scoutform'), rows = I.buildRows(f, 0, m.map, [], { lineValue: true, fixCase: true }, []);
  assert.strictEqual(rows[1].qty, 4); assert.strictEqual(rows[1].value, '200'); assert.strictEqual(rows[1].category, 'Tents / Flys'); assert.strictEqual(rows[3].qty, 1); assert.strictEqual(rows[3].value, '60');
});
t('asset tiger: assets bundled into one item, each keeping its asset ID, serial and status', () => {
  const g = [['Asset Tag ID', 'Description', 'Serial No', 'Status', 'Cost', 'Category'],
    ['A-1', 'Dome tent', 'S1', 'Available', '$100', 'Tents'], ['A-2', 'dome TENT', 'S2', 'Needs repair', '$100', 'Tents'], ['A-3', 'Dome tent', '', '', '$100', 'Tents'], ['B-1', 'Stove', 'X', '', '$20', 'Cooking']];
  const m = I.guessMap(g[0], 'assettiger'); assert.strictEqual(m.map.serial, 2); assert.strictEqual(m.map.status, 3); assert(!m.noteCols.includes(2) && !m.noteCols.includes(3));
  const rows = I.buildRows(g, 0, m.map, m.noteCols, { group: true, units: true, fixCase: true }, []);
  assert.strictEqual(rows.length, 2); const t = rows[0];
  assert.strictEqual(t.qty, 3); assert.strictEqual(t.code, ''); assert.deepStrictEqual(t.units, [{ tag: 'A-1', serial: 'S1', note: 'Available' }, { tag: 'A-2', serial: 'S2', note: 'Needs repair' }, { tag: 'A-3', serial: '', note: '' }]);
  assert.strictEqual(rows[1].units.length, 1); assert.strictEqual(rows[1].units[0].tag, 'B-1');
  const dup = I.buildRows([g[0], ['A-1', 'Tent', '', '', '', ''], ['A-1', 'Pole', '', '', '', '']], 0, m.map, [], { group: true, units: true }, []);
  assert(dup.every(r => r.issues.some(x => /Asset ID used more than once/.test(x))));
  assert.strictEqual(I.buildRows(g, 0, m.map, m.noteCols, { group: true }, [])[0].units, null);
});
t('old .xls files are read, and match the same file as .xlsx', async () => {
  const fs = require('fs'), d = __dirname + '/fixtures/';
  const a = await I.readFile(fs.readFileSync(d + 'form.xls'), 'f.xls'), b = await I.readFile(fs.readFileSync(d + 'form.xlsx'), 'f.xlsx');
  const fa = I.flattenForm(a[0].rows); assert(fa && fa.length === 7); assert.deepStrictEqual(fa, I.flattenForm(b[0].rows));
  assert(fa.some(r => r[0] === 'Café fly – "big"') && fa.some(r => r[0].length > 300));
});

(async () => { for (const [name, fn] of queue) { await fn(); n++; console.log('ok -', name); } console.log(n + ' importer tests passed'); })().catch(e => { console.error(e); process.exit(1); });

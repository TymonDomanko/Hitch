/* Import helpers: read a CSV or Excel file, guess which column is which, and tidy the rows into items.
   Pure functions, used by the Import page in the browser and by the tests in Node. */
(function (root) {
  'use strict';

  /* ---------- reading files ---------- */
  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0] || '', sep = [',', ';', '\t'].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  const unxml = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
  const colIndex = ref => { let n = 0; for (const ch of ref.replace(/[^A-Z]/gi, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

  // An .xlsx file is a zip of XML files. Read the central directory, inflate what we need.
  async function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), files = {};
    let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('That does not look like an Excel (.xlsx) file.');
    let p = dv.getUint32(e + 16, true); const n = dv.getUint16(e + 10, true), dec = new TextDecoder();
    for (let i = 0; i < n; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      files[name] = { method, csize, off };
    }
    const read = async name => {
      const f = files[name]; if (!f) return null;
      const lnl = dv.getUint16(f.off + 26, true), lxl = dv.getUint16(f.off + 28, true), start = f.off + 30 + lnl + lxl, data = u8.subarray(start, start + f.csize);
      if (f.method === 0) return dec.decode(data);
      if (f.method !== 8) throw new Error('This Excel file uses a compression I can not read. Save it as CSV instead.');
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    return { read, has: n => !!files[n] };
  }

  // -> [{ name, rows: [[cell, ...], ...] }, ...]
  async function readXlsx(buf) {
    const z = await unzip(buf);
    const shared = []; const ss = await z.read('xl/sharedStrings.xml');
    if (ss) for (const m of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(unxml([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
    const wb = await z.read('xl/workbook.xml'), rels = (await z.read('xl/_rels/workbook.xml.rels')) || '';
    if (!wb) throw new Error('That does not look like an Excel (.xlsx) file.');
    const target = {}; for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) { const id = /Id="([^"]*)"/.exec(m[1]), t = /Target="([^"]*)"/.exec(m[1]); if (id && t) target[id[1]] = t[1].replace(/^\//, '').replace(/^(?!xl\/)/, 'xl/'); }
    const sheets = [];
    for (const m of wb.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
      const nm = /name="([^"]*)"/.exec(m[1]), rid = /r:id="([^"]*)"/.exec(m[1]); if (!nm || !rid || !target[rid[1]]) continue;
      const xml = await z.read(target[rid[1]]); if (!xml) continue;
      const rows = [];
      for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
        const cells = [];
        for (const c of (r[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const ref = /r="([A-Z]+\d+)"/.exec(c[1]), t = /t="([^"]*)"/.exec(c[1]), body = c[2] || '', v = /<v>([\s\S]*?)<\/v>/.exec(body);
          let val = '';
          if (t && t[1] === 's') val = v ? shared[+v[1]] || '' : '';
          else if (t && t[1] === 'inlineStr') val = unxml([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
          else if (v) val = unxml(v[1]);
          if (t && t[1] === 'b') val = v && v[1] === '1' ? 'TRUE' : 'FALSE';
          const idx = ref ? colIndex(ref[1]) : cells.length; while (cells.length < idx) cells.push(''); cells[idx] = val;
        }
        rows.push(cells);
      }
      sheets.push({ name: unxml(nm[1]), rows });
    }
    if (!sheets.length) throw new Error('No sheets found in that Excel file.');
    return sheets;
  }


  /* ---------- old binary .xls (Excel 97-2003, BIFF8 inside an OLE2 container) ---------- */
  function ole2Stream(u8, wanted) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(0, true) !== 0xE011CFD0) throw new Error('That does not look like an Excel file.');
    const ss = 1 << dv.getUint16(30, true), mss = 1 << dv.getUint16(32, true), nfat = dv.getUint32(44, true), dirStart = dv.getUint32(48, true), cutoff = dv.getUint32(56, true), mfStart = dv.getUint32(60, true), nmf = dv.getUint32(64, true);
    let difStart = dv.getUint32(68, true), ndif = dv.getUint32(72, true);
    const sect = i => 512 + i * ss, END = 0xFFFFFFFE;
    const difat = []; for (let i = 0; i < 109; i++) { const v = dv.getUint32(76 + i * 4, true); if (v < 0xFFFFFFFA) difat.push(v); }
    while (ndif-- > 0 && difStart < 0xFFFFFFFA) { const o = sect(difStart); for (let i = 0; i < ss / 4 - 1; i++) { const v = dv.getUint32(o + i * 4, true); if (v < 0xFFFFFFFA) difat.push(v); } difStart = dv.getUint32(o + ss - 4, true); }
    const fat = []; for (const f of difat.slice(0, nfat)) { const o = sect(f); if (o + ss > u8.length) continue; for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(o + i * 4, true)); }
    const chain = (start, tbl) => { const out = []; let c = start, g = 0; while (c < 0xFFFFFFFA && c !== END && g++ < 1e6) { out.push(c); c = tbl[c]; if (c === undefined) break; } return out; };
    const readChain = start => { const ch = chain(start, fat), out = new Uint8Array(ch.length * ss); ch.forEach((c, i) => out.set(u8.subarray(sect(c), sect(c) + ss), i * ss)); return out; };
    const dir = readChain(dirStart), ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength), ents = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const nl = ddv.getUint16(o + 64, true); if (!nl) continue;
      let nm = ''; for (let i = 0; i < nl / 2 - 1; i++) nm += String.fromCharCode(ddv.getUint16(o + i * 2, true));
      ents.push({ nm, type: dir[o + 66], start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true) });
    }
    const e = ents.find(x => x.type === 2 && wanted.includes(x.nm)); if (!e) throw new Error('No spreadsheet data found in that .xls file.');
    if (e.size >= cutoff) return readChain(e.start).subarray(0, e.size);
    const root = ents.find(x => x.type === 5), mini = readChain(root.start), mfat = []; const mf = readChain(mfStart), mdv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
    for (let i = 0; i < Math.min(nmf * ss, mf.length) / 4; i++) mfat.push(mdv.getUint32(i * 4, true));
    const ch = chain(e.start, mfat), out = new Uint8Array(ch.length * mss); ch.forEach((c, i) => out.set(mini.subarray(c * mss, c * mss + mss), i * mss)); return out.subarray(0, e.size);
  }
  function rkNum(v) { let n; if (v & 2) n = v >> 2; else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, v & 0xFFFFFFFC, true); n = b.getFloat64(0, true); } return v & 1 ? n / 100 : n; }
  function readXlsBuffer(buf) {
    const u8 = new Uint8Array(buf), wb = ole2Stream(u8, ['Workbook', 'Book']), dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
    const recs = []; for (let p = 0; p + 4 <= wb.length;) { const id = dv.getUint16(p, true), len = dv.getUint16(p + 2, true); recs.push({ id, p: p + 4, len }); p += 4 + len; }
    // shared string table, which can run on into CONTINUE records
    const sst = []; const si = recs.findIndex(r => r.id === 0xFC);
    if (si >= 0) {
      const chunks = [recs[si]]; for (let i = si + 1; i < recs.length && recs[i].id === 0x3C; i++) chunks.push(recs[i]);
      let ci = 0, pos = chunks[0].p + 8; const end = () => chunks[ci].p + chunks[ci].len;
      const u8at = () => { while (pos >= end()) { if (++ci >= chunks.length) return -1; pos = chunks[ci].p; } return wb[pos++]; };
      const u16at = () => { const a = u8at(), b = u8at(); return a | (b << 8); };
      const total = dv.getUint32(chunks[0].p + 4, true);
      for (let k = 0; k < total; k++) {
        if (pos >= end() && ci + 1 >= chunks.length) break;
        const cch = u16at(), fl = u8at(); let rich = 0, ext = 0;
        if (fl & 8) rich = u16at(); if (fl & 4) { ext = u8at() | (u8at() << 8) | (u8at() << 16) | (u8at() << 24); }
        let wide = !!(fl & 1), str = '';
        for (let i = 0; i < cch; i++) {
          if (pos >= end() && ci + 1 < chunks.length) { ci++; pos = chunks[ci].p; wide = !!(wb[pos++] & 1); }
          if (wide) { const a = wb[pos++], b = wb[pos++]; str += String.fromCharCode(a | (b << 8)); } else str += String.fromCharCode(wb[pos++]);
        }
        let skip = rich * 4 + ext; while (skip > 0) { const left = end() - pos; if (left <= 0) { if (++ci >= chunks.length) break; pos = chunks[ci].p; continue; } const t = Math.min(left, skip); pos += t; skip -= t; }
        sst.push(str);
      }
    }
    const sheetsInfo = [];
    for (const r of recs) if (r.id === 0x85) {
      const off = dv.getUint32(r.p, true), vis = wb[r.p + 5], cch = wb[r.p + 6], fl = wb[r.p + 7]; let nm = '';
      for (let i = 0; i < cch; i++) nm += fl & 1 ? String.fromCharCode(wb[r.p + 8 + i * 2] | (wb[r.p + 9 + i * 2] << 8)) : String.fromCharCode(wb[r.p + 8 + i]);
      if (vis === 0 && wb[r.p + 4] === 0) sheetsInfo.push({ name: nm, off });
    }
    const byPos = new Map(recs.map((r, i) => [r.p - 4, i])), sheets = [];
    for (const si2 of sheetsInfo) {
      let i = byPos.get(si2.off); if (i === undefined) continue; const rows = []; let depth = 0, last = null;
      const put = (r, c, v) => { if (r > 65535 || c > 255) return; while (rows.length <= r) rows.push([]); const row = rows[r]; while (row.length < c) row.push(''); row[c] = v; };
      for (; i < recs.length; i++) {
        const r = recs[i], p = r.p;
        if (r.id === 0x809) { depth++; continue; } if (r.id === 0x0A) { if (--depth <= 0) break; continue; }
        if (depth !== 1) continue;
        if (r.id === 0xFD) put(dv.getUint16(p, true), dv.getUint16(p + 2, true), sst[dv.getUint32(p + 6, true)] || '');
        else if (r.id === 0x204) { const n = dv.getUint16(p + 6, true), fl = wb[p + 8]; let s = ''; for (let k = 0; k < n; k++) s += fl & 1 ? String.fromCharCode(wb[p + 9 + k * 2] | (wb[p + 10 + k * 2] << 8)) : String.fromCharCode(wb[p + 9 + k]); put(dv.getUint16(p, true), dv.getUint16(p + 2, true), s); }
        else if (r.id === 0x203) put(dv.getUint16(p, true), dv.getUint16(p + 2, true), String(dv.getFloat64(p + 6, true)));
        else if (r.id === 0x27E) put(dv.getUint16(p, true), dv.getUint16(p + 2, true), String(rkNum(dv.getUint32(p + 6, true))));
        else if (r.id === 0xBD) { const row = dv.getUint16(p, true), c1 = dv.getUint16(p + 2, true), n = (r.len - 6) / 6; for (let k = 0; k < n; k++) put(row, c1 + k, String(rkNum(dv.getUint32(p + 4 + k * 6 + 2, true)))); }
        else if (r.id === 0x06) { const row = dv.getUint16(p, true), col = dv.getUint16(p + 2, true); if (wb[p + 12] === 0xFF && wb[p + 13] === 0xFF) last = [row, col]; else { last = null; put(row, col, String(dv.getFloat64(p + 6, true))); } }
        else if (r.id === 0x207 && last) { const n = dv.getUint16(p, true), fl = wb[p + 2]; let s = ''; for (let k = 0; k < n; k++) s += fl & 1 ? String.fromCharCode(wb[p + 3 + k * 2] | (wb[p + 4 + k * 2] << 8)) : String.fromCharCode(wb[p + 3 + k]); put(last[0], last[1], s); last = null; }
      }
      sheets.push({ name: si2.name, rows });
    }
    if (!sheets.length) throw new Error('No sheets found in that Excel file.');
    return sheets;
  }
  // Any spreadsheet file: .xlsx, old .xls or CSV text.
  async function readFile(buf, name) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0x50 && u8[1] === 0x4B) return readXlsx(buf);
    if (u8[0] === 0xD0 && u8[1] === 0xCF) return readXlsBuffer(buf);
    return [{ name: name || 'Sheet', rows: parseCSV(new TextDecoder().decode(u8)) }];
  }

  /* ---------- the Scouts Australia "Group Assets Checklist" form ---------- */
  // Item rows sit under CAPITAL section headings and finish with a Sub Total. Turn that into a plain table:
  // Item description | Quantity | Value | Category. Returns null if the sheet is not that form.
  function flattenForm(rows) {
    const hdr = r => { const c = (r || []).map(x => clean(x).toLowerCase()); return c.includes('item description') && c.includes('quantity') && c.includes('value'); };
    const first = rows.findIndex(hdr); if (first < 0) return null;
    const h = rows[first].map(x => clean(x).toLowerCase()), cn = h.indexOf('item description'), cq = h.indexOf('quantity'), cv = h.indexOf('value');
    const out = [['Item description', 'Quantity', 'Value', 'Category']]; let cat = '';
    for (let i = first + 1; i < rows.length; i++) {
      const r = rows[i] || [], name = clean(r[cn]), other = r.some((c, k) => k !== cn && clean(c));
      if (hdr(r) || /^(sub\s*)?total\b/i.test(clean(r[cq])) || /^(sub\s*)?total\b/i.test(name)) { if (/^total value|^grand total/i.test(name)) break; continue; }
      if (/^(total value|grand total|we hereby|insured value)/i.test(name)) break;
      if (!name) continue;
      const bare = name.replace(/\s*\(.*\)\s*$/, '');
      if (!other && bare === bare.toUpperCase() && /[A-Z]/.test(bare)) { cat = titleCase(bare.replace(/\s*\/\s*/g, ' / ')); continue; }
      out.push([name, clean(r[cq]), clean(r[cv]), cat]);
    }
    return out;
  }

  /* ---------- tidying values ---------- */
  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  function titleCase(s) {
    s = clean(s); if (!s) return s;
    if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s; // mixed case: someone chose it, leave it
    return s.toLowerCase().replace(/(^|[\s(\/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
  }
  const pad = n => String(n).padStart(2, '0');
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function validDate(y, m, d) { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; }
  // -> { value: 'YYYY-MM-DD' | '', error?: true }. Day first (Australian) unless `us` is set.
  function normDate(v, us) {
    const s = clean(v); if (!s) return { value: '' };
    let m, y, mo, d;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/.exec(s))) { y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900; if (us) { mo = +m[1]; d = +m[2]; } else { d = +m[1]; mo = +m[2]; } }
    else if ((m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(s))) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
    else if ((m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; y = +m[3]; }
    else if (/^\d{5}(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) { const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000); return { value: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}` }; } // Excel serial number
    else return { value: '', error: true };
    if (!mo || !validDate(y, mo, d)) return { value: '', error: true };
    return { value: `${y}-${pad(mo)}-${pad(d)}` };
  }
  function normMoney(v) {
    const s = clean(v).replace(/[^\d.,\-]/g, ''); if (!s) return { value: '' };
    const n = Number(s.replace(/,/g, '')); if (!isFinite(n) || n < 0) return { value: '', error: true };
    return { value: String(Math.round(n * 100) / 100) };
  }
  function normQty(v) { const s = clean(v); if (!s) return { value: 1, blank: true }; const n = Number(s.replace(/,/g, '')); if (!isFinite(n) || n < 1 || n > 100000) return { value: 1, error: true }; return { value: Math.floor(n) }; }

  /* ---------- guessing the columns ---------- */
  const norm = h => clean(h).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const ALIASES = {
    name: ['item name', 'asset name', 'name', 'item', 'equipment', 'equipment name', 'gear', 'description', 'asset description', 'title', 'asset'],
    qty: ['quantity', 'qty', 'number owned', 'number', 'count', 'total', 'owned', 'amount', 'how many', 'no'],
    category: ['category', 'asset category', 'type', 'group', 'section', 'class', 'kind'],
    location: ['location', 'storage', 'stored', 'stored in', 'where', 'room', 'shed', 'site', 'container', 'store'],
    code: ['asset tag id', 'asset tag', 'tag', 'code', 'asset id', 'id', 'sku', 'barcode', 'label'],
    purchased: ['purchase date', 'date purchased', 'date bought', 'bought', 'purchased', 'acquired', 'date acquired', 'date of purchase', 'date'],
    value: ['cost', 'purchase cost', 'unit cost', 'cost each', 'value', 'price', 'each', 'unit price', 'replacement value', 'cost price'],
    notes: ['notes', 'note', 'comments', 'comment', 'remarks', 'condition'],
    serial: ['serial no', 'serial number', 'serial', 'serial num', 'vin'],
    status: ['status'],
  };
  const ASSET_TIGER_FIRST = { name: ['description', 'asset name', 'name'] }; // Asset Tiger calls the item's name "Description"; one row per asset
  const EXTRA_NOTES = ['brand', 'make', 'model', 'serial no', 'serial number', 'serial', 'vin', 'rego', 'registration', 'assigned to', 'status', 'vendor', 'supplier', 'department', 'site', 'warranty expiration', 'condition'];

  function detectPreset(headers) {
    const h = headers.map(norm);
    if (h.includes('asset tag id')) return 'assettiger';
    if (h.includes('item description') && h.includes('quantity') && h.includes('value') && h.includes('category')) return 'scoutform';
    return 'generic';
  }
  // -> { map: {field: columnIndex | -1}, noteCols: [columnIndex] }
  function guessMap(headers, preset) {
    const h = headers.map(norm), used = new Set(), map = {};
    const find = list => { for (const a of list) { const i = h.findIndex((x, k) => x === a && !used.has(k)); if (i >= 0) return i; } return -1; };
    for (const f of ['name', 'qty', 'code', 'category', 'location', 'purchased', 'value', 'notes', 'serial', 'status']) {
      const list = f === 'name' && preset === 'assettiger' ? ASSET_TIGER_FIRST.name : ALIASES[f];
      let i = find(list);
      if (i < 0) i = h.findIndex((x, k) => !used.has(k) && list.some(a => a.length > 3 && x.includes(a)));
      map[f] = i; if (i >= 0) used.add(i);
    }
    const noteCols = []; h.forEach((x, k) => { if (!used.has(k) && EXTRA_NOTES.includes(x)) noteCols.push(k); });
    return { map, noteCols };
  }

  /* ---------- turning rows into items ---------- */
  // opts: { group, fixCase, us }. existing: names already in the inventory.
  function buildRows(grid, headerRow, map, noteCols, opts, existing) {
    opts = opts || {}; const headers = (grid[headerRow] || []).map(clean), out = [];
    const get = (r, i) => (i >= 0 && i < r.length ? r[i] : '');
    for (let ri = headerRow + 1; ri < grid.length; ri++) {
      const r = grid[ri]; if (!r || r.every(c => !clean(c))) continue;
      const issues = []; let name = clean(get(r, map.name)); if (opts.fixCase !== false) name = titleCase(name);
      if (!name) issues.push('No name');
      const q = normQty(map.qty >= 0 ? get(r, map.qty) : ''); if (q.error) issues.push('Quantity was not a number, using 1');
      const d = normDate(get(r, map.purchased), opts.us); if (d.error) issues.push('Purchase date not understood, left blank');
      const v = normMoney(get(r, map.value)); if (opts.lineValue && v.value && q.value > 1) v.value = String(Math.round(Number(v.value) / q.value * 100) / 100); if (v.error) issues.push('Value not understood, left blank');
      const notes = [clean(get(r, map.notes))].filter(Boolean);
      (noteCols || []).forEach(c => { const x = clean(get(r, c)); if (x) notes.push((headers[c] || 'Column ' + (c + 1)) + ': ' + x); });
      const unit = opts.units ? { tag: clean(get(r, map.code)).slice(0, 40), serial: clean(get(r, map.serial)).slice(0, 40), note: clean(get(r, map.status)).slice(0, 200) } : null;
      out.push({ src: ri + 1, units: unit ? [unit] : null, name, qty: unit ? 1 : q.value, category: titleCase(get(r, map.category)), location: titleCase(get(r, map.location)), code: clean(get(r, map.code)), purchased: d.value, value: v.value, notes: notes.join('. '), issues, n: 1, tags: [] });
    }
    let rows = out;
    if (opts.group) { // one row per asset in the file: combine same names into one item with a quantity
      const by = new Map(); rows = [];
      for (const r of out) {
        const k = r.name.toLowerCase(); if (!k) { rows.push(r); continue; }
        const g = by.get(k);
        if (!g) { r.tags = r.code ? [r.code] : []; by.set(k, r); rows.push(r); continue; }
        g.qty += r.qty; g.n++; if (r.code) g.tags.push(r.code); if (g.units && r.units) g.units.push(r.units[0]);
        if (!g.category) g.category = r.category; if (!g.location) g.location = r.location; if (!g.value) g.value = r.value;
        if (r.purchased && (!g.purchased || r.purchased < g.purchased)) g.purchased = r.purchased;
        r.issues.forEach(x => { if (!g.issues.includes(x)) g.issues.push(x); });
      }
      rows.forEach(g => { if (g.units) { g.code = ''; g.qty = g.units.length; } else if (g.n > 1) { g.code = ''; if (g.tags.length) g.notes = [g.notes, 'Asset tags: ' + g.tags.join(', ')].filter(Boolean).join('. '); } });
    }
    if (opts.units) { // asset IDs become each item's own label, so they must be different
      const cnt = {}; rows.forEach(r => (r.units || []).forEach(u => { if (u.tag) cnt[u.tag.toLowerCase()] = (cnt[u.tag.toLowerCase()] || 0) + 1; }));
      rows.forEach(r => { if (r.units && !opts.group) r.code = ''; const d = [...new Set((r.units || []).filter(u => u.tag && cnt[u.tag.toLowerCase()] > 1).map(u => u.tag))]; if (d.length) r.issues.push('Asset ID used more than once: ' + d.slice(0, 3).join(', ')); });
    }
    const have = new Map((existing || []).map(n => [String(n).toLowerCase(), n])), seen = new Set();
    rows.forEach(r => {
      r.notes = r.notes.slice(0, 900);
      r.include = !!r.name; r.dup = '';
      const k = r.name.toLowerCase();
      if (k && have.has(k)) { r.dup = have.get(k); r.action = 'skip'; r.include = true; }
      else if (k && seen.has(k)) { r.issues.push('This name is in the file more than once'); r.include = false; }
      if (k) seen.add(k);
    });
    return rows;
  }

  const api = { parseCSV, readXlsx, readXlsBuffer, readFile, flattenForm, normDate, normMoney, normQty, titleCase, detectPreset, guessMap, buildRows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ScoutImport = api;
})(typeof window !== 'undefined' ? window : globalThis);

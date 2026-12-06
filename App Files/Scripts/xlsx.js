/* Data Lens — dependency-free Excel (.xlsx / .xlsm) reader.
   An .xlsx file is a ZIP of XML parts; we unzip with the browser's built-in DecompressionStream
   and read the sheets with DOMParser. Output: [{ name, rows: [[cell strings]] }] for the existing CSV pipeline. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';

  class XlsxError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  // ---------- ZIP ----------
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new XlsxError('NO_DECOMPRESS', 'This browser cannot unzip Excel files. Use a recent Chrome, Edge, Firefox or Safari.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /** Returns Map<path, () => Promise<Uint8Array>> of zip entries (lazy decompression). */
  function readZip(buf) {
    const b = new Uint8Array(buf), dv = new DataView(buf);
    if (b.length < 22) throw new XlsxError('NOT_ZIP', 'The file is too small to be an Excel workbook.');
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new XlsxError('NOT_ZIP', 'The file is not a valid Excel workbook (it may be damaged or not really .xlsx).');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    const dec = new TextDecoder();
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
      p += 46 + nlen + elen + clen;
      entries.set(name.replace(/^\//, ''), async () => {
        const ln = dv.getUint16(off + 26, true), le = dv.getUint16(off + 28, true);
        const data = b.subarray(off + 30 + ln + le, off + 30 + ln + le + csize);
        if (method === 0) return data;
        if (method === 8) return inflateRaw(data);
        throw new XlsxError('ZIP_METHOD', 'The workbook uses an unsupported compression method.');
      });
    }
    return entries;
  }

  async function readXML(zip, path) {
    const get = zip.get(path);
    if (!get) return null;
    const text = new TextDecoder('utf-8').decode(await get());
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new XlsxError('BAD_XML', `Part "${path}" of the workbook is damaged.`);
    return doc;
  }

  // Namespace-agnostic helpers (Excel uses prefixes inconsistently across producers).
  const kids = (node, name) => node ? Array.from(node.getElementsByTagNameNS('*', name)) : [];
  const child = (node, name) => { for (const c of node.childNodes) if (c.localName === name) return c; return null; };
  const attr = (node, name) => {
    if (node.hasAttribute(name)) return node.getAttribute(name);
    for (const a of node.attributes) if (a.localName === name) return a.value;
    return null;
  };

  function resolvePath(base, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/'); parts.pop();
    target.split('/').forEach(s => { if (s === '..') parts.pop(); else if (s !== '.') parts.push(s); });
    return parts.join('/');
  }

  // ---------- styles: which cells are dates ----------
  const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
  function isDateFormat(code) {
    const c = code.replace(/"[^"]*"/g, '').replace(/\[(?!h\]|hh\]|m\]|mm\]|s\]|ss\])[^\]]*\]/gi, '').replace(/\\./g, '');
    return /[dmyhs]/i.test(c) && !/^(general|@|0|#)/i.test(c.trim());
  }
  async function readDateStyles(zip, path) {
    const doc = path ? await readXML(zip, path) : null;
    if (!doc) return [];
    const custom = {};
    kids(doc, 'numFmt').forEach(n => { custom[+attr(n, 'numFmtId')] = attr(n, 'formatCode') || ''; });
    const xfsNode = kids(doc, 'cellXfs')[0];
    if (!xfsNode) return [];
    return kids(xfsNode, 'xf').map(xf => {
      const id = +(attr(xf, 'numFmtId') || 0);
      if (id === 9 || id === 10 || (custom[id] != null && /%/.test(custom[id].replace(/"[^"]*"/g, '')))) return 'percent';
      const cur = custom[id] != null && custom[id].match(/[$€£¥₹₩₽₺฿₫]/);
      if (cur && !isDateFormat(custom[id])) return 'currency:' + cur[0];
      if (custom[id] != null) return isDateFormat(custom[id]) ? (/[hs]/i.test(custom[id].replace(/"[^"]*"/g, '')) ? 'datetime' : 'date') : null;
      return BUILTIN_DATE.has(id) ? ([18, 19, 20, 21, 22, 45, 46, 47].includes(id) ? 'datetime' : 'date') : null;
    });
  }

  function serialToISO(serial, date1904, kind) {
    const ms = Math.round((serial + (date1904 ? 1462 : 0) - 25569) * 86400000);
    const d = new Date(ms);
    if (isNaN(d)) return String(serial);
    const iso = d.toISOString();
    if (kind === 'datetime' && (serial % 1) !== 0) return iso.slice(0, 16).replace('T', ' ');
    return iso.slice(0, 10);
  }

  function colIndex(ref) {
    let n = 0;
    for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); }
    return n - 1;
  }

  function textOf(node) {
    // Concatenate <t> runs, skipping phonetic hints (<rPh>).
    let s = '';
    kids(node, 't').forEach(t => { if (!t.parentNode || t.parentNode.localName !== 'rPh') s += t.textContent; });
    return s;
  }

  const MAX_ROWS = 1000000, MAX_COLS = 2000;

  function readSheet(doc, shared, dateStyles, date1904) {
    const rows = [];
    const data = kids(doc, 'sheetData')[0];
    if (!data) return rows;
    let nextRow = 0;
    for (const row of data.childNodes) {
      if (row.localName !== 'row') continue;
      const r = attr(row, 'r') ? +attr(row, 'r') - 1 : nextRow;
      if (r >= MAX_ROWS) break;
      while (rows.length < r) rows.push([]);           // keep blank rows so line numbers match Excel
      const cells = [];
      let nextCol = 0;
      for (const c of row.childNodes) {
        if (c.localName !== 'c') continue;
        const ref = attr(c, 'r');
        const ci = ref ? colIndex(ref) : nextCol;
        nextCol = ci + 1;
        if (ci >= MAX_COLS) continue;
        const t = attr(c, 't') || 'n';
        const vNode = child(c, 'v');
        const v = vNode ? vNode.textContent : '';
        let out = '';
        if (t === 's') out = shared[+v] ?? '';
        else if (t === 'inlineStr') { const is = child(c, 'is'); out = is ? textOf(is) : ''; }
        else if (t === 'str') out = v;
        else if (t === 'b') out = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
        else if (t === 'e') out = v;                      // #N/A etc. → treated as missing by the cleaner
        else if (t === 'd') out = v.slice(0, 10);
        else if (v !== '') {
          const num = Number(v);
          const kind = dateStyles[+(attr(c, 's') || 0)];
          if (kind === 'percent' && isFinite(num)) out = parseFloat((num * 100).toPrecision(12)) + '%';
          else if (kind && kind.startsWith('currency:') && isFinite(num)) out = (num < 0 ? '-' : '') + kind.slice(9) + parseFloat(Math.abs(num).toPrecision(15));
          else if (kind && isFinite(num) && num > 0 && num < 2958466) out = serialToISO(num, date1904, kind);
          else out = isFinite(num) ? String(parseFloat(num.toPrecision(15))) : v;
        }
        while (cells.length < ci) cells.push('');
        cells[ci] = out;
      }
      rows[r] = cells;
      nextRow = r + 1;
    }
    return rows;
  }

  /** Read every worksheet. Returns { sheets: [{ name, rows, filled }] }. */
  async function read(buf) {
    const head = new Uint8Array(buf.slice(0, 8));
    if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0)
      throw new XlsxError('ENCRYPTED_OR_XLS', 'This workbook is password-protected, or it is an old-style .xls file saved with an .xlsx name.');
    if (!(head[0] === 0x50 && head[1] === 0x4B)) throw new XlsxError('NOT_ZIP', 'The file is not a valid Excel workbook.');

    const zip = readZip(buf);
    const rootRels = await readXML(zip, '_rels/.rels');
    let wbPath = 'xl/workbook.xml';
    if (rootRels) {
      const rel = kids(rootRels, 'Relationship').find(r => /officeDocument$/.test(attr(r, 'Type') || ''));
      if (rel) wbPath = resolvePath('', attr(rel, 'Target'));
    }
    const wb = await readXML(zip, wbPath);
    if (!wb) throw new XlsxError('NO_WORKBOOK', 'No workbook was found inside the file. It may not be an Excel spreadsheet.');
    const wbPr = kids(wb, 'workbookPr')[0];
    const date1904 = !!(wbPr && /^(1|true)$/i.test(attr(wbPr, 'date1904') || ''));

    const relsPath = wbPath.replace(/[^/]+$/, '_rels/') + wbPath.split('/').pop() + '.rels';
    const rels = await readXML(zip, relsPath);
    const relMap = {};
    let sharedPath = null, stylesPath = null;
    kids(rels, 'Relationship').forEach(r => {
      const target = resolvePath(wbPath, attr(r, 'Target'));
      relMap[attr(r, 'Id')] = target;
      const type = attr(r, 'Type') || '';
      if (/sharedStrings$/.test(type)) sharedPath = target;
      if (/styles$/.test(type)) stylesPath = target;
    });

    const shared = [];
    const ss = await readXML(zip, sharedPath || 'xl/sharedStrings.xml');
    if (ss) kids(ss, 'si').forEach(si => shared.push(textOf(si)));
    const dateStyles = await readDateStyles(zip, stylesPath || 'xl/styles.xml');

    const sheets = [];
    for (const s of kids(wb, 'sheet')) {
      const name = attr(s, 'name') || `Sheet${sheets.length + 1}`;
      const path = relMap[attr(s, 'id')];
      if (attr(s, 'state') === 'veryHidden') continue;
      if (!path || !zip.has(path)) continue;          // chart sheets / macro sheets
      const doc = await readXML(zip, path);
      if (!doc || !kids(doc, 'sheetData').length) continue;
      const rows = readSheet(doc, shared, dateStyles, date1904);
      const filled = rows.reduce((n, r) => n + r.filter(c => c !== '').length, 0);
      sheets.push({ name, rows, filled, hidden: attr(s, 'state') === 'hidden' });
    }
    if (!sheets.length) throw new XlsxError('NO_SHEETS', 'The workbook has no worksheets with cell data.');
    return { sheets };
  }

  function isExcel(name) { return /\.(xlsx|xlsm)$/i.test(name || ''); }

  DL.xlsx = { read, isExcel, XlsxError };
})(window.DL);

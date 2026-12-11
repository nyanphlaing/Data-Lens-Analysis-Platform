/* Data Lens — cleaning & organising raw tabular data. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const { isNullToken } = DL.parser;
  const V = DL.values;

  const TOTAL_RE = /^(grand\s*)?(sub[\s-]?)?totals?:?$|^sum:?$/i;
  const TXN_RE = /order|invoice|receipt|transaction|txn|ticket|booking|payment|bill/i;
  const YEAR_VAL_RE = /^(FY\s*)?(1[5-9]|20)\d\d([-\/](\d\d|\d{4}))?$/i;   // 2024, FY2024, 2023/24
  const PERIOD_TOTAL_RE = /^(grand |row |overall |annual |full[\s-]year )?(total|sum|ytd|year[\s-]to[\s-]date|average|avg|mean|full[\s-]year)s?( \(?.*\)?)?$/i;
  const SEASON_RE = /^(J-?D|D-?N|DJF|MAM|JJA|SON|H[12]|Q[1-4])$/i;   // part-year and full-year figures beside months
  const YEAR_RE = /^((fiscal|financial|calendar|tax)[\s_-]*)?(year|yr|fy)$/i;
  // Extra key-like names, only trusted for the first column: "hostid", "custkey", "No.", "Number", "Host number".
  // Compound words are matched against known nouns so "Paid" or "Valid" never look like "…id".
  const KEY_NOUNS = 'host|user|item|row|record|node|site|page|doc|account|acct|cust|customer|client|product|prod|order|entity|object|member|emp|employee|student|patient|store|branch|loc|location|txn|trans|invoice|ticket|case|asset|device|session|event|vendor|supplier';
  const KEY_NAME_RE = new RegExp(`^(no|nr|num|number)\\.?$|^(${KEY_NOUNS})(id|key|no|num|nr|code)$|\\b(number|no\\.?|nr\\.?)$`, 'i');
  const COMPOUND_ID_RE = new RegExp(`^(${KEY_NOUNS})(id|key)$`, 'i');   // "userid", "HOSTID", "custkey"
  const ID_NAME_RE =/(^|[\s_\-.])(id|uuid|guid|key|code|sku|zip|postcode|postal|phone|tel|mobile|invoice\s*no|order\s*no|ref)([\s_\-.#]|$)|^(no|#|s\/?n|row)$|_id$/i;
  // camelCase endings (customerId, CustomerID) are matched case-sensitively, so words like "Paid" or "Valid" never count.
  // "Account Number", "Employee No", "Serial #": a number that names something.
  const NUMBER_OF_RE = new RegExp(`(^|[\\s_-])(${KEY_NOUNS}|staff|phone|passport|licen[cs]e|serial|tracking|batch|card|badge|roll|registration|reg|reference|policy|cheque|contract|project|vat|po)[\\s_-]*(number|num|no\\.?|nr\\.?|#)$`, 'i');
  const isIdName = name => NUMBER_OF_RE.test(name) || ID_NAME_RE.test(name) || /[a-z](Code|SKU|Sku)$/.test(name) || COMPOUND_ID_RE.test(name) || /[a-z](Id|ID)$/.test(name);

  function normHeader(h) {
    return String(h == null ? '' : h).replace(/^﻿/, '').replace(/\s+/g, ' ').trim();
  }

  function looksLikeHeader(row) {
    const cells = row.map(c => String(c).trim()).filter(c => c !== '');
    if (!cells.length) return false;
    const valueLike = cells.filter(c => V.parseNumber(c) || V.parseDate(c)).length;
    const unique = new Set(cells.map(c => c.toLowerCase())).size === cells.length;
    return valueLike / cells.length < 0.34 && unique;
  }

  /**
   * Clean raw parsed rows. Returns a structured dataset:
   * { columns:[{name,type,role,...}], rows:[[typed values]], sourceRows:[original line numbers], log:[{step,detail,count}] }
   */
  function clean(rawRows, opts = {}) {
    const log = [];
    const note = (step, detail, count) => { if (count === undefined || count > 0) log.push({ step, detail, count }); };
    // opts.lineMap: for merged data, maps each raw row index to its line in its own source file.
    const lineMap = opts.lineMap || null;
    // opts.overrides: manual corrections per column (keyed by header), see cleanBody step 11.
    const overrides = opts.overrides || {};

    const t = extractTable(rawRows, note);
    if (t.empty) return { columns: [], rows: [], sourceRows: [], log, rawCount: rawRows.length, headerDetected: false, malformed: 0, warnings: [], questions: [], unsure: 0 };
    let { rows, headers } = t;
    const { headerDetected, padded, truncated } = t;

    const data = opts.data || {}, warnings = [], questions = [];

    // 6b. European numbers ("1.250,50", or "1.250" in a European file) → 1250.50, before anything reads them.
    const tmp = rows.map(r => r.cells);
    const styles = V.unifyNumbers(tmp, headers.length, { delimiter: opts.delimiter, excel: opts.excel, numbers: data.numbers });
    note('Read European-style numbers', 'Dot as thousands separator, comma as decimal mark: ' + styles.converted.map(i => headers[i]).join(', '), styles.converted.length);
    const unsureNums = styles.unsure.filter(i => (overrides[headers[i]] || {}).use !== 'exclude');
    if (unsureNums.length) questions.push({ kind: 'numbers', cols: unsureNums.map(i => headers[i]), samples: V.unclearSamples(tmp.map(r => r[unsureNums[0]]), 'numbers') });
    if (unsureNums.length) warnings.push(`Check the numbers in ${unsureNums.map(i => `"${headers[i]}"`).join(', ')}: values such as "${numExample(tmp, unsureNums[0])}" could be in the thousands or have decimals, and the file doesn't show which. If the totals look wrong, set the number style under Adjust columns.`);

    // 7. Total / subtotal rows.
    const before = rows.length;
    const tr = data.totals === 'keep' ? { drop: new Set(), kept: 0 } : findTotals(rows, headers.length, data.totals === 'remove');
    rows = rows.filter(r => !tr.drop.has(r));
    note('Removed total / subtotal rows', 'Summary rows would double-count figures', tr.drop.size);
    if (tr.kept) warnings.push(`${tr.kept} row(s) are labelled "Total" but don't look like summary rows, so they were kept. If they are totals, remove them under Adjust columns.`);
    else if (tr.drop.size >= 5 && tr.drop.size / before > 0.1 && !data.totals) warnings.push(`${tr.drop.size} of ${before} rows were left out as totals or subtotals. If any of them are real records, keep them under Adjust columns.`);
    // 7b. One column per month, quarter or year → one row per period.
    const notes = [];
    const wide = data.wide === 'keep' ? null : unpivot(rows, headers, headerDetected);
    if (wide) {
      ({ rows, headers } = wide);
      note('Turned period columns into rows', wide.detail, wide.count);
      notes.push(`This sheet had one column per ${wide.kind} (${wide.range}). They were turned into rows, with a "${wide.periodName}" and a "${wide.valueName}" column, so trends can be tracked.`);
    }
    const out = cleanBody(rows, headers, headerDetected, padded, truncated, log, note, rawRows.length, lineMap, overrides, { data, warnings, questions, notes, unsure: unsureNums.length, across: opts.across, acrossSure: opts.acrossSure });
    if (wide) out.columns.forEach(c => { if (wide.once.includes(c.origName)) c.once = true; });
    return out;
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const monthNo = w => { const x = String(w).toLowerCase(); return x === 'sept' ? 8 : x.length === 3 ? MONTHS.indexOf(x) : FULL_MONTHS.indexOf(x); };

  /** A heading that names a period: "Jan 2025", "Jan-25", "2025-01", "Q1 2025", "FY2024", "2024", "January". Or null. */
  function parsePeriod(h) {
    const s = String(h == null ? '' : h).trim();
    const at = (kind, y, m) => { y = +y; if (y < 100) y += 2000; return m >= 0 && m < 12 && y >= 1900 && y <= 2100 ? { kind, at: y * 12 + m, value: `${y}-${String(m + 1).padStart(2, '0')}-01` } : null; };
    let m;
    if ((m = s.match(/^([A-Za-z]{3,9})\.?[\s\-_/']*(\d{4}|\d{2})$/)) && monthNo(m[1]) >= 0) return at('month', m[2], monthNo(m[1]));
    if ((m = s.match(/^(\d{4})[\s\-_/]*([A-Za-z]{3,9})$/)) && monthNo(m[2]) >= 0) return at('month', m[1], monthNo(m[2]));
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})$/))) return at('month', m[1], m[2] - 1);
    if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return at('month', m[2], m[1] - 1);
    if ((m = s.match(/^Q([1-4])[\s\-_/']*(?:FY)?\s*(\d{4}|\d{2})$/i))) return at('quarter', m[2], (m[1] - 1) * 3);
    if ((m = s.match(/^(\d{4})[\s\-_/]*Q([1-4])$/i))) return at('quarter', m[1], (m[2] - 1) * 3);
    if ((m = s.match(/^(?:FY\s*)?((?:19|20)\d\d)$/i))) return at('year', m[1], 0);
    if ((m = s.match(/^[A-Za-z]{3,9}\.?$/)) && monthNo(s.replace('.', '')) >= 0) return { kind: 'name', at: monthNo(s.replace('.', '')), value: s };
    const t = /\d/.test(s) && !/^\d+([.,]\d+)?$/.test(s) ? V.parseDate(s) : null;
    if (t != null) return { kind: 'date', at: t, value: V.fmtDate(t) };
    return null;
  }

  /**
   * Is this a heading row with one column per period ("Region | Jan 2025 | Feb 2025 | …") over columns of numbers?
   * Returns { kind, cols: [{ i, value }], drop: [totals such as "Total", "YTD" or a year among months] } or null.
   */
  function periodColumns(cells, rows) {
    const found = cells.map((c, i) => { const p = parsePeriod(c); return p && Object.assign(p, { i }); }).filter(Boolean);
    if (found.length < 2 || rows.length < 2) return null;
    const count = {};
    found.forEach(p => { count[p.kind] = (count[p.kind] || 0) + 1; });
    const kind = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const cols = found.filter(p => p.kind === kind);
    if (cols.length < (kind === 'name' || kind === 'date' ? 3 : 2)) return null;
    // In order, without repeats; month names may wrap once (a financial year running April to March).
    let backs = 0;
    for (let k = 1; k < cols.length; k++) if (cols[k].at <= cols[k - 1].at) backs++;
    if (backs > (kind === 'name' ? 1 : 0) && backs !== cols.length - 1) return null;
    if (new Set(cols.map(p => p.at)).size !== cols.length) return null;
    // Something must label the rows, and it can't itself be a number (that would be data, not a heading).
    const others = cells.map((c, i) => i).filter(i => !found.some(p => p.i === i));
    if (!others.length || others.some(i => V.parseNumber(cells[i]))) return null;
    const sample = rows.slice(0, 300);
    let nums = 0, filled = 0, years = 0;
    cols.forEach(p => sample.forEach(r => {
      const v = String(r.cells[p.i] == null ? '' : r.cells[p.i]).trim();
      if (!v || isNullToken(v)) return;
      filled++;
      if (V.parseNumber(v)) nums++;
      if (/^(19|20)\d\d$/.test(v)) years++;
    }));
    if (!filled || nums / filled < 0.8 || (kind === 'year' && years / filled > 0.5)) return null;
    const drop = found.filter(p => p.kind !== kind).map(p => p.i)
      .concat(others.filter(i => PERIOD_TOTAL_RE.test(String(cells[i]).trim()) || (kind !== 'year' && kind !== 'quarter' && SEASON_RE.test(String(cells[i]).trim()))));
    if (drop.length >= cells.length - cols.length) return null;
    return { kind, cols, drop };
  }

  /** Turn one column per period into one row per period. rows: [{ cells, line }]. Returns null when the table isn't laid out that way. */
  function unpivot(rows, headers, headerDetected) {
    const pc = headerDetected ? periodColumns(headers, rows) : null;
    if (!pc) return null;
    const isPeriod = new Set(pc.cols.map(p => p.i)), gone = new Set(pc.drop);
    const keep = headers.map((_, i) => i).filter(i => !isPeriod.has(i) && !gone.has(i));
    // A column of other figures (a price, a target) belongs to the whole row: repeating it would multiply its total.
    const once = new Set(keep.filter(i => {
      if (i === 0 || isIdName(headers[i]) || KEY_NAME_RE.test(headers[i]) || YEAR_RE.test(headers[i])) return false;
      const vals = rows.map(r => r.cells[i]).filter(v => v && !isNullToken(v.trim()));
      return vals.length && vals.filter(v => V.parseNumber(v)).length / vals.length >= 0.8;
    }));
    const yearCol = pc.kind === 'name' ? keep.find(i => YEAR_RE.test(headers[i]) && rows.every(r => /^\s*((1[5-9]|20)\d\d)?\s*$/.test(r.cells[i]))) : undefined;
    const free = (...names) => names.find(n => !keep.some(i => headers[i].toLowerCase() === n.toLowerCase()));
    const kind = { month: 'month', name: 'month', quarter: 'quarter', year: 'year', date: 'date' }[pc.kind];
    const periodName = pc.kind === 'month' || pc.kind === 'name' ? free('Month', 'Period', 'Month (column)') : pc.kind === 'quarter' ? free('Quarter', 'Period', 'Quarter (column)') : pc.kind === 'year' ? free('Year', 'Period', 'Year (column)') : free('Date', 'Period', 'Date (column)');
    const valueName = free('Value', 'Amount', 'Figure', 'Value (columns)');
    const out = [];
    rows.forEach(r => {
      let first = true;
      pc.cols.forEach(p => {
        const v = r.cells[p.i];
        if (v == null || !String(v).trim() || isNullToken(String(v).trim())) return;
        const y = yearCol != null ? r.cells[yearCol].trim() : '';
        const when = y ? `${y}-${String(p.at + 1).padStart(2, '0')}-01` : p.value;
        out.push({ cells: keep.map(i => (once.has(i) && !first ? '' : r.cells[i])).concat(when, v), line: r.line });
        first = false;
      });
    });
    const name = i => headers[i];
    const range = `${name(pc.cols[0].i)} to ${name(pc.cols[pc.cols.length - 1].i)}`;
    return {
      once: [...once].map(name), rows: out, headers: keep.map(name).concat(periodName, valueName), kind, range, periodName, valueName, count: pc.cols.length,
      detail: `${pc.cols.length} columns (${range}) became "${periodName}" and "${valueName}"${pc.drop.length ? `; left out ${pc.drop.map(name).join(', ')} as totals` : ''}`
    };
  }

  const numExample = (rows, ci) => { const r = rows.find(x => /^\D*[1-9]\d{0,2}[.,]\d{3}\D*$/.test(x[ci] || '')); return r ? String(r[ci]).trim() : ''; };

  /**
   * Which rows are totals rather than records? A label saying "Total" isn't enough: it may be a brand or a product. A row
   * counts as a total when its label can't be anything else ("Grand total", "Subtotal", "Sum"), when it leaves a label
   * column blank that records fill in, or when its figures equal the sum of the rows it would be summarising.
   */
  function findTotals(rows, width, force) {
    const label = r => r.cells.map(c => c.trim()).filter(c => c && !V.parseNumber(c)).slice(0, 2).find(c => TOTAL_RE.test(c));
    const cand = rows.filter(label);
    if (!cand.length || force) return { drop: new Set(cand), kept: 0 };
    const isCand = new Set(cand), others = rows.filter(r => !isCand.has(r));
    const plain = cand.filter(r => /^totals?$/i.test(label(r)));          // could be a name; the rest are clearly totals
    const drop = new Set(cand.filter(r => !plain.includes(r)));
    if (!plain.length) return { drop, kept: 0 };
    const num = v => { const p = V.parseNumber(v); return p ? p.value : null; };
    const idx = Array.from({ length: width }, (_, i) => i);
    const filled = i => others.filter(r => r.cells[i].trim() && !isNullToken(r.cells[i].trim()));
    const labelCols = idx.filter(i => { const f = filled(i); return others.length && f.length / others.length >= 0.9 && f.filter(r => num(r.cells[i]) == null).length / f.length >= 0.8; });
    const numCols = idx.filter(i => { const f = filled(i); return f.length && f.filter(r => num(r.cells[i]) != null).length / f.length >= 0.8; });
    const sumsTo = (r, group) => group.length >= 2 && numCols.some(i => {
      const v = num(r.cells[i]);
      if (v == null || Math.abs(v) < 10) return false;
      const s = group.reduce((t, x) => t + (num(x.cells[i]) || 0), 0);
      return Math.abs(s - v) <= Math.max(0.011, Math.abs(v) * 1e-5);
    });
    const summed = new Set();
    let block = [], all = [];
    rows.forEach(r => {
      if (!isCand.has(r)) { block.push(r); all.push(r); return; }
      const key = i => r.cells[i].trim().toLowerCase();
      const tc = idx.find(i => TOTAL_RE.test(r.cells[i].trim()));
      const keys = labelCols.filter(i => i !== tc);
      if (sumsTo(r, block) || sumsTo(r, all) || (keys.length && sumsTo(r, others.filter(x => keys.every(i => x.cells[i].trim().toLowerCase() === key(i)))))) summed.add(r);
      block = [];
    });
    const blank = r => labelCols.some(i => !r.cells[i].trim());
    const isLast = plain.length === 1 && rows.slice(-3).includes(plain[0]);
    const bySum = summed.size / plain.length >= 0.5;                      // a chance match on one brand row proves nothing
    plain.forEach(r => { if (blank(r) || bySum || isLast) drop.add(r); });
    return { drop, kept: plain.filter(r => !drop.has(r)).length };
  }

  /**
   * Steps 1–6: find the actual table inside raw rows (skip blanks and title lines, detect the header,
   * repair ragged rows, drop repeated headers). Shared by single-file cleaning and multi-file merging.
   */
  function extractTable(rawRows, note) {
    note = note || (() => {});
    // Attach original line numbers so findings can point back to the source file.
    let rows = rawRows.map((r, i) => ({ cells: r.map(c => (c == null ? '' : String(c))), line: i + 1 }));

    // 1. Drop fully blank rows.
    const before = rows.length;
    rows = rows.filter(r => r.cells.some(c => c.trim() !== ''));
    note('Removed blank rows', 'Rows with no content at all', before - rows.length);
    if (!rows.length) return { empty: true, rows: [], headers: [] };

    // 2. Modal width (most common count of filled cells' span).
    const widthOf = r => { let w = r.cells.length; while (w > 0 && r.cells[w - 1].trim() === '') w--; return w; };
    const freq = {};
    rows.forEach(r => { const w = widthOf(r); freq[w] = (freq[w] || 0) + 1; });
    const modalWidth = +Object.entries(freq).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];

    // 3. Skip preamble (report titles, notes) before the real table starts.
    const minFilled = Math.max(2, Math.ceil(modalWidth * 0.5));
    let start = rows.findIndex(r => r.cells.filter(c => c.trim() !== '').length >= minFilled);
    if (start < 0) start = 0;
    if (start > 0) note('Removed title / preamble lines', 'Lines above the table (titles, notes): ' + rows.slice(0, start).map(r => `"${r.cells.filter(c => c.trim()).join(' ').slice(0, 40)}"`).join(', '), start);
    rows = rows.slice(start);

    // 4. Header detection.
    let headerDetected = looksLikeHeader(rows[0].cells) || !!periodColumns(rows[0].cells, rows.slice(1));
    let width = Math.max(modalWidth, headerDetected ? widthOf(rows[0]) : 0);
    let headers;
    if (headerDetected) {
      headers = rows[0].cells.slice(0, width).map(normHeader);
      rows = rows.slice(1);
    } else {
      headers = [];
      note('Generated column names', 'No header row found — columns were named automatically', 1);
    }
    while (headers.length < width) headers.push('');
    const renamed = [];
    const seen = {};
    headers = headers.map((h, i) => {
      let name = h || `Column ${i + 1}`;
      if (!h && headerDetected) renamed.push(name);
      const key = name.toLowerCase();
      if (seen[key]) { seen[key]++; name = `${name} (${seen[key]})`; renamed.push(name); } else seen[key] = 1;
      return name;
    });
    note('Fixed column names', 'Blank or duplicate headers renamed: ' + renamed.join(', '), renamed.length);

    // 5. Ragged rows → pad / truncate.
    let padded = 0, truncated = 0;
    rows.forEach(r => {
      const w = widthOf(r);
      if (r.cells.length < width) { if (w < width && w > 0 && w !== width) padded++; while (r.cells.length < width) r.cells.push(''); }
      if (r.cells.length > width) {
        if (w > width) truncated++;
        r.cells = r.cells.slice(0, width);
      }
    });
    note('Repaired short rows', 'Rows with missing trailing fields were padded with blanks', padded);
    note('Trimmed overlong rows', 'Rows with extra fields beyond the header were cut to fit', truncated);

    // 6. Repeated header rows (common in concatenated exports).
    const hdrKey = headers.join('\u0001').toLowerCase();
    let rep = 0;
    if (headerDetected) rows = rows.filter(r => { const k = r.cells.map(normHeader).join('\u0001').toLowerCase(); if (k === hdrKey) { rep++; return false; } return true; });
    note('Removed repeated header rows', 'Header lines found again inside the data', rep);
    return { empty: false, rows, headers, headerDetected, padded, truncated };
  }

  const fmtLong = t => { if (t == null) return '(unreadable)'; const d = new Date(t); return `${d.getUTCDate()} ${V.MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

  /** Steps 8+: values, types, labels, duplicates, ordering. */
  /** Manual corrections: { use: 'auto'|'measure'|'date'|'category'|'text'|'id'|'exclude', dateOrder: 'auto'|'dmy'|'mdy', rename }. */
  function cleanBody(rows, headers, headerDetected, padded, truncated, log, note, rawCount, lineMap, overrides = {}, ctx = { data: {}, warnings: [], questions: [], notes: [], unsure: 0 }) {
    const { data, warnings, questions } = ctx;
    let unsure = ctx.unsure;
    // 8. Trim + null tokens.
    let trimmed = 0, nulled = 0;
    rows.forEach(r => {
      r.cells = r.cells.map(c => {
        const t = c.replace(/\s+/g, ' ').trim();
        if (t !== c) trimmed++;
        if (isNullToken(t)) { if (t !== '') nulled++; return null; }
        return t;
      });
    });
    note('Trimmed whitespace', 'Leading/trailing/double spaces removed from cells', trimmed);
    note('Standardised missing values', 'Placeholders like "N/A", "null", "-", "?" converted to empty', nulled);

    // 8b. Rows that became empty.
    const b2 = rows.length;
    rows = rows.filter(r => r.cells.some(c => c != null));
    note('Removed empty rows', 'Rows containing only placeholders', b2 - rows.length);

    // 9. Empty columns.
    let keep = headers.map((_, i) => rows.some(r => r.cells[i] != null));
    const dropped = headers.filter((_, i) => !keep[i]);
    note('Removed empty columns', dropped.join(', '), dropped.length);
    headers = headers.filter((_, i) => keep[i]);
    rows.forEach(r => { r.cells = r.cells.filter((_, i) => keep[i]); });

    const ovOf = h => overrides[h] || {};

    // 10. Exact duplicate rows. Two identical rows are only certain to be the same record when something identifies each
    // record: an ID, a code or a time stamp that otherwise never repeats. Without one they may be genuine repeats (two
    // identical coffees sold on one day), so they are kept and reported.
    // Found before any column is excluded: leaving out an order number must not make different sales look identical.
    // ctx.across (merged data): rows that may also be in another file, as line → { group, copy }.
    const firstOf = new Map(), members = new Map(), again = new Set();
    const across = ctx.across || new Map();
    let hollow = 0, dups = 0, repeats = 0;
    rows = rows.filter(r => {
      const x = across.get(r.line);
      const k = x ? '\u0002' + x.group : r.cells.map(c => (c == null ? '\u0000' : c.toLowerCase())).join('\u0001');
      const first = firstOf.get(k);
      if (!first) { firstOf.set(k, r); return true; }
      // A nearly blank row that repeats says nothing new.
      if (!x && r.cells.filter(c => c != null).length < r.cells.length / 2) { hollow++; return false; }
      if (!members.has(k)) members.set(k, [first]);
      members.get(k).push(r); again.add(r);
      return true;
    });
    const firsts = [...firstOf.values()];
    // Those something in the data shows to be copies.
    const certain = new Set(), left = new Set(again);
    const sure = r => { certain.add(r); left.delete(r); };
    if (ctx.acrossSure) again.forEach(r => { if ((across.get(r.line) || {}).copy) sure(r); });
    // A receipt or order number may cover several items, yet a whole line repeated under it is still a copy. Checked row
    // by row, since in merged data only some files may carry such a number.
    if (left.size) headers.forEach((h, i) => {
      if (!TXN_RE.test(h) || !(isIdName(h) || KEY_NAME_RE.test(h) || /#/.test(h))) return;
      const vals = firsts.map(r => r.cells[i]).filter(v => v != null);
      const copies = [...left].filter(r => r.cells[i] != null);
      if (!copies.length || new Set(vals).size < vals.length * 0.2 || copies.length > vals.length * 0.02) return;
      copies.forEach(sure);
    });
    if (left.size) {
      const identifies = headers.some((h, i) => {
        const vals = firsts.map(r => r.cells[i]).filter(v => v != null);
        if (vals.length < firsts.length * 0.95 || new Set(vals).size < firsts.length * 0.95) return false;
        return isIdName(h) || KEY_NAME_RE.test(h) || /#/.test(h) || ovOf(h).use === 'id'
          || vals.every(v => /^[A-Za-z]{1,6}[-_#]?\d{2,}[A-Za-z0-9-]*$/.test(v)) || vals.every(v => /\d:\d{2}/.test(v));
      });
      if (identifies) [...left].forEach(sure);
    }
    // data.repeats: the user's choice, 'keep' | 'remove' | { row: how many of it to keep }.
    const pick = data.repeats;
    let gone = certain;
    if (pick === 'remove') gone = again;
    else if (pick === 'keep') gone = new Set();
    else if (pick) { gone = new Set(); members.forEach((rs, k) => { if (pick[k] >= 1) rs.slice(pick[k]).forEach(r => gone.add(r)); }); }
    const acrossGone = [...gone].filter(r => (across.get(r.line) || {}).copy).map(r => r.line - 1);
    if (gone.size) rows = rows.filter(r => !gone.has(r));
    dups = hollow + gone.size - acrossGone.length;
    repeats = again.size - gone.size;
    if (repeats && !pick) warnings.push(`${repeats.toLocaleString()} row(s) are identical to another row. Nothing in the file (such as an order number) shows whether they are copies or genuine repeats, so they were kept. If they are copies, remove them under Adjust columns.`);
    note('Removed duplicate rows', typeof pick === 'object' ? 'Copies you chose to remove' : 'Exact duplicate records (case-insensitive)', dups);
    note('Removed rows found in more than one file', 'Each was counted once', acrossGone.length);
    const copies = { n: again.size, certain: certain.size, headers, groups: [...members].map(([key, rs]) => ({ key, cells: rs[0].cells, lines: rs.map(r => (lineMap ? lineMap[r.line - 1] : r.line)), files: rs.map(r => (lineMap ? r.cells[r.cells.length - 1] : null)), sure: rs.slice(1).every(r => certain.has(r)) })) };

    // 10b. Columns the user chose to exclude.
    const excluded = headers.filter(h => ovOf(h).use === 'exclude');
    if (excluded.length) {
      keep = headers.map(h => ovOf(h).use !== 'exclude');
      headers = headers.filter((_, i) => keep[i]);
      rows.forEach(r => { r.cells = r.cells.filter((_, i) => keep[i]); });
      note('Excluded columns (your correction)', excluded.join(', '), excluded.length);
    }

    // 11. Type inference + conversion.
    const n = rows.length;
    const columns = headers.map((name, ci) => {
      const raw = rows.map(r => r.cells[ci]);
      const present = raw.filter(v => v != null);
      const col = { name, origName: name, index: ci, type: 'text', role: 'text', percent: false, missing: 0, coerced: 0, unique: 0, merged: 0 };
      const ov = ovOf(name);
      const picked = ov.use && ov.use !== 'auto' ? ov.use : null;
      const agg = picked === 'sum' || picked === 'mean' ? picked : null;   // a measure, with how to combine it
      const use = agg ? 'measure' : picked;
      if (agg) col.agg = agg;
      if (use || (ov.dateOrder && ov.dateOrder !== 'auto') || (ov.rename && ov.rename.trim())) col.corrected = true;
      if (!present.length) { col.type = 'text'; return { col, values: raw }; }

      const sample = present.length > 3000 ? present.filter((_, i) => i % Math.ceil(present.length / 3000) === 0) : present;
      const dinfo = V.dateOrderInfo(present);
      const order = dinfo.order;
      const dateShare = sample.filter(v => V.parseDate(v, order) != null).length / sample.length;
      const numParsed = sample.map(v => V.parseNumber(v));
      const numShare = numParsed.filter(Boolean).length / sample.length;
      const boolShare = sample.filter(v => V.parseBool(v) != null).length / sample.length;

      const dOrder = ov.dateOrder === 'dmy' || ov.dateOrder === 'mdy' ? ov.dateOrder : !dinfo.sure && data.dates ? data.dates : order;
      // Codes written with leading zeros (zip codes, account or product numbers such as "08383") are
      // identifiers, not amounts: keep them exactly as written, or the zeros would be lost.
      // Only when it really looks like a code: every value the same width ("08383", "12345"), many values
      // zero-padded, or a code-like name. A stray "05" in a column of quantities stays a number.
      let zeroCode = false;
      if ((!use || use === 'id') && numShare >= 0.8 && present.every(v => /^\d+$/.test(v))) {
        const padded = present.filter(v => /^0\d/.test(v)).length;
        const width = present[0].length, sameWidth = width >= 2 && present.every(v => v.length === width);
        zeroCode = padded > 0 && (sameWidth || padded / present.length >= 0.3 || use === 'id' || isIdName(name) || KEY_NAME_RE.test(name));
      }
      // Codes that mix digits and letters ("85123A", "C536379") are names for things too: reading them as numbers would
      // blank the lettered ones, or take "85123B" for 85,123 billion.
      if (!zeroCode && (!use || use === 'id') && numShare >= 0.5) {
        const lettered = present.filter(v => /^[A-Z]{1,3}\d{3,}$|^\d{3,}[A-Z]{1,3}$/i.test(v) && !/^(19|20)\d\d$/.test(v));
        const plain = present.filter(v => /^\d{3,}$/.test(v)).length;
        zeroCode = lettered.length > 0 && (isIdName(name) || (lettered.length >= present.length * 0.02 && (plain + lettered.length) / present.length >= 0.95 && lettered.some(v => !/[kmb]$/i.test(v))));
      }
      // A column of years labels the rows; adding years together means nothing.
      const yearCol = !use && YEAR_RE.test(name) && present.every(v => YEAR_VAL_RE.test(v));
      const kind = yearCol ? 'text' : zeroCode ? 'code' : use === 'measure' ? 'number' : use === 'date' ? 'date' : (use === 'category' || use === 'text') ? 'text'
        : dateShare >= 0.8 ? 'date' : numShare >= 0.8 ? 'number' : boolShare >= 0.9 ? 'boolean' : 'text';

      let values;
      if (kind === 'code') {
        col.type = 'text'; col.role = 'id'; col.leadingZeros = true;
        values = raw.slice();
      } else if (kind === 'date') {
        col.type = 'date'; col.role = 'time'; col.dateOrder = dOrder;
        if (YEAR_RE.test(name)) col.unit = 'year';
        col.unsureOrder = !dinfo.sure && !data.dates && ov.dateOrder !== 'dmy' && ov.dateOrder !== 'mdy';
        col.sureOrder = dinfo.sure && dinfo.n ? order : null;
        values = raw.map(v => { if (v == null) return null; const t = V.parseDate(v, dOrder); if (t == null) col.coerced++; return t; });
      } else if (kind === 'number') {
        col.type = 'number';
        col.percent = numParsed.filter(p => p && p.percent).length / sample.length > 0.5;
        // "8%" and "0.08" in one column mean the same thing: put both on the same scale.
        const pcts = [], plainNums = [];
        raw.forEach(v => { const p = v == null ? null : V.parseNumber(v); if (p) (p.percent ? pcts : plainNums).push(Math.abs(p.value)); });
        let scalePlain = 1;
        if (pcts.length && plainNums.length && pcts.length / (pcts.length + plainNums.length) >= 0.05) {
          const mid = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
          const mp = mid(pcts), mq = mid(plainNums);
          if (plainNums.every(v => v <= 1) && mp > 1 && mq * 100 >= mp / 10 && mq * 100 <= mp * 10) {
            scalePlain = 100; col.percent = true;
            note('Aligned percentages', `${name}: fractions such as 0.08 rewritten as 8%, to match the rest of the column`, plainNums.filter(v => v).length);
          } else if (!(mq >= mp / 10 && mq <= mp * 10)) { warnings.push(`"${name}" mixes percentages with other numbers, so its average may be wrong.`); unsure++; }
        }
        // Currency: remember which currency every value is marked with ("£12" → GBP), so mixed currencies can be
        // caught and converted later. A code in the header ("Revenue (USD)") covers values without a mark.
        if (!col.percent) {
          const rowCur = raw.map(v => (v == null ? null : V.detectCurrency(v)));
          const counts = {};
          rowCur.forEach(c => { if (c) counts[c] = (counts[c] || 0) + 1; });
          const codes = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
          const marked = codes.reduce((s, c) => s + counts[c], 0);
          const hdr = V.detectCurrency(name);
          if (hdr || codes.length > 1 || (codes.length && marked / present.length >= 0.3)) {
            const main = hdr && !codes.length ? hdr : codes[0];
            col.currencyCode = main;
            col.currency = V.currencySymbol(main);
            col.currencyCounts = counts;
            col.unmarked = present.length - marked;
            col.unmarkedAs = hdr || main;          // values with no mark are assumed to be in this currency
            col.mixedCurrency = codes.length > 1 || (!!hdr && codes.some(c => c !== hdr));
            col.rowCur = rowCur;
          }
        }
        values = raw.map(v => { if (v == null) return null; const p = V.parseNumber(v); if (!p) { col.coerced++; return null; } return p.percent || scalePlain === 1 ? p.value : +(p.value * scalePlain).toPrecision(12); });
      } else if (kind === 'boolean') {
        col.type = 'boolean'; col.role = 'dimension';
        values = raw.map(v => { if (v == null) return null; const b = V.parseBool(v); if (b == null) col.coerced++; return b; });
      } else {
        // Text: merge case / spacing variants of the same label ("north", "North ", "NORTH").
        const groups = new Map();
        present.forEach(v => {
          const k = v.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
          if (!groups.has(k)) groups.set(k, new Map());
          const g = groups.get(k); g.set(v, (g.get(v) || 0) + 1);
        });
        const canon = new Map();
        groups.forEach((g, k) => {
          const forms = [...g.entries()].sort((a, b) => b[1] - a[1]);
          let best = forms[0][0];
          // Codes ("WH-1002") are never re-cased: only plain words ("NORTH" → "North") are tidied.
          if (!/\d/.test(best) && !isIdName(name) && (best === best.toLowerCase() || best === best.toUpperCase())) {
            const nicer = forms.find(f => f[0] !== f[0].toLowerCase() && f[0] !== f[0].toUpperCase());
            if (nicer) best = nicer[0];
            else if (best.length > 3) best = best.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
          }
          if (forms.length > 1) col.merged += forms.length - 1;
          canon.set(k, best);
        });
        values = raw.map(v => (v == null ? null : canon.get(v.toLowerCase().replace(/[\s_-]+/g, ' ').trim())));
        const uniq = groups.size;
        const avgLen = present.reduce((s, v) => s + v.length, 0) / present.length;
        col.type = use === 'category' ? 'category' : use === 'text' ? 'text' : (uniq <= Math.max(25, n * 0.5) && avgLen < 60) ? 'category' : 'text';
        col.role = col.type === 'category' ? 'dimension' : 'text';
      }
      col.missing = values.filter(v => v == null).length;
      col.unique = new Set(values.filter(v => v != null)).size;

      // Identifier detection — IDs are organised but never summed or charted as metrics.
      const nonNull = values.filter(v => v != null);
      if (use) {
        if (use === 'id') col.role = 'id';
        else if (use === 'measure') col.role = 'measure';
      } else if (col.type === 'number') {
        const allInt = nonNull.every(v => Number.isInteger(v));
        const allUnique = col.unique === nonNull.length && nonNull.length > 5;
        let sequential = false;
        if (allInt && allUnique) {
          const sorted = [...nonNull].sort((a, b) => a - b);
          sequential = (sorted[sorted.length - 1] - sorted[0]) === sorted.length - 1;
        }
        // A leading column of plain whole numbers named like a key, or with no header at all, is an
        // identifier (e.g. "hostid" in a headerless export) — even when values repeat (a foreign key).
        const plainInts = allInt && present.every(v => /^\d+$/.test(v));
        const keyName = isIdName(name) || KEY_NAME_RE.test(name) || /^Column \d+$/.test(name);   // "Column 1" = generated (no header, also after merging)
        const leadingKey = ci === 0 && plainInts && keyName;
        col.role = (isIdName(name) && allInt) || sequential || leadingKey ? 'id' : 'measure';
      } else if ((col.type === 'text' || col.type === 'category') && isIdName(name) && col.unique > n * 0.8) {
        col.role = 'id'; col.type = 'text';
      } else if (col.type === 'text' && col.unique === nonNull.length && nonNull.length > 5 && /^[A-Za-z]{0,5}[-_#]?\d+$/.test(String(nonNull[0]))) {
        col.role = 'id';
      }
      return { col, values, yearCol };
    });

    // No date column, but a Year column (perhaps with a Month or Quarter column)? Then that is the timeline.
    if (!columns.some(c => c.col.type === 'date')) {
      const yc = columns.find(c => c.yearCol), yearOf = ri => { const m = String(rows[ri].cells[yc.col.index] || '').match(/\d{4}/); return m ? +m[0] : null; };
      if (yc && new Set(yc.values.filter(v => v != null)).size >= 2) {
        const monthOf = v => { const s = String(v == null ? '' : v).trim().replace(/\.$/, ''); return /^\d{1,2}$/.test(s) ? +s - 1 : monthNo(s); };
        const quarterOf = v => { const m = String(v == null ? '' : v).trim().match(/^Q?(?:tr)?\s*([1-4])$/i); return m ? (m[1] - 1) * 3 : -1; };
        const part = [[/^(month|mon|mth|month (no|num|number|name))\.?$/i, monthOf, 'month'], [/^(quarter|qtr|q)$/i, quarterOf, 'quarter']].map(([re, fn, unit]) => {
          const c = columns.find(x => re.test(x.col.name) && !ovOf(x.col.origName).use);
          if (!c) return null;
          const vals = rows.map(r => r.cells[c.col.index]), ok = vals.filter(v => v != null);
          return ok.length && ok.every(v => { const m = fn(v); return m >= 0 && m < 12; }) ? { c, fn, unit, vals } : null;
        }).find(Boolean);
        const target = part ? part.c : yc;
        target.values = rows.map((r, ri) => { const y = yearOf(ri), m = part ? (part.vals[ri] == null ? null : part.fn(part.vals[ri])) : 0; return y == null || m == null ? null : Date.UTC(y, m, 1); });
        Object.assign(target.col, { type: 'date', role: 'time', unit: part ? part.unit : 'year', percent: false, missing: target.values.filter(v => v == null).length, unique: new Set(target.values).size, dateOrder: null });
        note('Used as the timeline', part ? `"${yc.col.name}" and "${part.c.col.name}" read together as dates` : `"${yc.col.name}" read as dates`, 1);
      }
    }

    // Dates that read both ways: follow another date column in the file that is clear, else say so.
    const clear = (columns.find(c => c.col.sureOrder) || { col: {} }).col.sureOrder;
    columns.forEach(c => {
      if (!c.col.unsureOrder) return;
      if (clear) {
        if (clear !== c.col.dateOrder) { c.col.dateOrder = clear; c.values = rows.map(r => r.cells[c.col.index]).map(v => (v == null ? null : V.parseDate(v, clear))); c.col.missing = c.values.filter(v => v == null).length; }
        return;
      }
      unsure++;
      const samples = V.unclearSamples(rows.map(r => r.cells[c.col.index]), 'dates');
      const asked = questions.find(q => q.kind === 'dates');
      if (asked) asked.cols.push(c.col.name); else if (samples.length) questions.push({ kind: 'dates', cols: [c.col.name], samples });
      const eg = rows.map(r => r.cells[c.col.index]).find(v => { const m = String(v || '').match(/^(\d{1,2})\D(\d{1,2})\D/); return m && m[1] !== m[2]; });
      warnings.push(`Check the dates in "${c.col.name}": they could be day-first or month-first, and the file doesn't show which. They were read ${c.col.dateOrder === 'dmy' ? 'day-first' : 'month-first'}, so "${eg}" became ${fmtLong(V.parseDate(eg, c.col.dateOrder))}. If that is wrong, change the date order under Adjust columns.`);
    });

    // Renames (your correction), kept unique.
    columns.forEach(({ col }) => {
      const r = (ovOf(col.origName).rename || '').trim();
      if (!r || r === col.name) return;
      let nm = r, k = 2;
      while (columns.some(o => o.col !== col && o.col.name.toLowerCase() === nm.toLowerCase())) nm = `${r} (${k++})`;
      col.name = nm;
    });
    const corrected = columns.filter(c => c.col.corrected).map(c => c.col);
    note('Applied your corrections', corrected.map(c => c.origName + (c.name !== c.origName ? ` → "${c.name}"` : '') + ` (${c.role === 'id' ? 'ID' : c.type}${c.dateOrder && ovOf(c.origName).dateOrder && ovOf(c.origName).dateOrder !== 'auto' ? (c.dateOrder === 'dmy' ? ', day-first' : ', month-first') : ''})`).join('; '), corrected.length);
    const typed = columns.map(c => c.values);
    const outRows = rows.map((_, ri) => typed.map(vals => vals[ri]));
    const cols = columns.map(c => c.col);

    const conv = cols.filter(c => c.type === 'number').length;
    note('Converted numbers', 'Currency symbols, thousands separators, % and (negatives) parsed into numeric values', conv ? conv : 0);
    const dcols = cols.filter(c => c.type === 'date');
    note('Standardised dates', 'Mixed date formats converted to ISO (YYYY-MM-DD): ' + dcols.map(c => `${c.name} (${c.unit ? 'by ' + c.unit : c.dateOrder === 'dmy' ? 'day-first' : 'month-first'})`).join(', '), dcols.length);
    const merged = cols.filter(c => c.merged > 0);
    note('Unified category labels', merged.map(c => `${c.name}: ${c.merged} variant spelling(s) merged`).join('; '), merged.reduce((s, c) => s + c.merged, 0));
    const coerced = cols.filter(c => c.coerced > 0);
    note('Invalid values blanked', coerced.map(c => `${c.name}: ${c.coerced} value(s) didn't match the column type`).join('; '), coerced.reduce((s, c) => s + c.coerced, 0));
    const ids = cols.filter(c => c.role === 'id');
    note('Identified ID columns', ids.map(c => c.name).join(', ') + ' — kept but excluded from metrics', ids.length);

    // 12. Organise: sort chronologically when there is a date column.
    const timeIdx = cols.findIndex(c => c.type === 'date' && c.missing < n * 0.5);
    let order = outRows.map((_, i) => i);
    if (timeIdx >= 0) {
      order.sort((a, b) => {
        const x = outRows[a][timeIdx], y = outRows[b][timeIdx];
        if (x == null) return 1; if (y == null) return -1; return x - y;
      });
      if (order.some((v, i) => v !== i)) note('Sorted chronologically', `Rows ordered by "${cols[timeIdx].name}"`, 1);
    }

    cols.forEach(c => { if (c.rowCur) c.rowCur = order.map(i => c.rowCur[i]); });   // keep per-row currencies aligned

    return {
      columns: cols,
      rows: order.map(i => outRows[i]),
      sourceRows: order.map(i => (lineMap ? lineMap[rows[i].line - 1] : rows[i].line)),
      log,
      rawCount,
      headerDetected,
      malformed: padded + truncated,
      duplicates: dups,
      repeats,
      copies,            // every repeated row, for the question in app.js (checkStep)
      acrossGone,        // merged data: raw rows left out because another file has them
      warnings,          // points the reader should check, shown with the results and in both reports
      notes: ctx.notes,  // things worth knowing that don't put the figures in doubt
      questions,         // the same points as questions to ask before analysing (see confirm.js)
      unsure             // how many columns could not be read with certainty
    };
  }

  /** Serialise cleaned data back to CSV text. */
  function toCSV(ds) {
    const esc = v => {
      const s = v == null ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const fmt = (v, c) => {
      if (v == null) return '';
      if (c.type === 'date') return V.fmtDate(v, c.unit);
      return v;
    };
    const lines = [ds.columns.map(c => esc(c.name)).join(',')];
    ds.rows.forEach(r => lines.push(r.map((v, i) => esc(fmt(v, ds.columns[i]))).join(',')));
    return lines.join('\r\n');
  }

  /** For merging: a file's table with its total rows dropped and period columns turned into rows, if it is laid out that way. */
  function extractLong(rawRows, data = {}) {
    const t = extractTable(rawRows);
    if (t.empty || data.wide === 'keep' || !t.headerDetected || !periodColumns(t.headers, t.rows)) return t;
    const tot = data.totals === 'keep' ? new Set() : findTotals(t.rows, t.headers.length, data.totals === 'remove').drop;
    const w = unpivot(t.rows.filter(r => !tot.has(r)), t.headers, true);
    return w ? Object.assign({}, t, { rows: w.rows, headers: w.headers, wide: w }) : t;
  }

  DL.cleaner = { clean, extractTable, extractLong, normHeader, toCSV };
})(window.DL);

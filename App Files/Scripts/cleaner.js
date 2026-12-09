/* Data Lens — cleaning & organising raw tabular data. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const { isNullToken } = DL.parser;
  const V = DL.values;

  const TOTAL_RE = /^(grand\s*)?(sub[\s-]?)?totals?:?$|^sum:?$/i;
  // Extra key-like names, only trusted for the first column: "hostid", "custkey", "No.", "Number", "Host number".
  // Compound words are matched against known nouns so "Paid" or "Valid" never look like "…id".
  const KEY_NOUNS = 'host|user|item|row|record|node|site|page|doc|account|acct|cust|customer|client|product|prod|order|entity|object|member|emp|employee|student|patient|store|branch|loc|location|txn|trans|invoice|ticket|case|asset|device|session|event|vendor|supplier';
  const KEY_NAME_RE = new RegExp(`^(no|nr|num|number)\\.?$|^(${KEY_NOUNS})(id|key|no|num|nr|code)$|\\b(number|no\\.?|nr\\.?)$`, 'i');
  const COMPOUND_ID_RE = new RegExp(`^(${KEY_NOUNS})(id|key)$`, 'i');   // "userid", "HOSTID", "custkey"
  const ID_NAME_RE =/(^|[\s_\-.])(id|uuid|guid|key|code|sku|zip|postcode|postal|phone|tel|mobile|invoice\s*no|order\s*no|ref)([\s_\-.#]|$)|^(no|#|s\/?n|row)$|_id$/i;
  // camelCase endings (customerId, CustomerID) are matched case-sensitively, so words like "Paid" or "Valid" never count.
  const isIdName = name => ID_NAME_RE.test(name) || COMPOUND_ID_RE.test(name) || /[a-z](Id|ID)$/.test(name);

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
    if (t.empty) return { columns: [], rows: [], sourceRows: [], log, rawCount: rawRows.length, headerDetected: false, malformed: 0 };
    let { rows, headers } = t;
    const { headerDetected, padded, truncated } = t;

    // 7. Total / subtotal rows.
    let totals = 0;
    rows = rows.filter(r => {
      const firstText = r.cells.map(c => c.trim()).filter(c => c && !V.parseNumber(c)).slice(0, 2);
      if (firstText.some(c => TOTAL_RE.test(c))) { totals++; return false; }
      return true;
    });
    note('Removed total / subtotal rows', 'Summary rows would double-count figures', totals);
    return cleanBody(rows, headers, headerDetected, padded, truncated, log, note, rawRows.length, lineMap, overrides);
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
    let headerDetected = looksLikeHeader(rows[0].cells);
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

  /** Steps 8+: values, types, labels, duplicates, ordering. */
  /** Manual corrections: { use: 'auto'|'measure'|'date'|'category'|'text'|'id'|'exclude', dateOrder: 'auto'|'dmy'|'mdy', rename }. */
  function cleanBody(rows, headers, headerDetected, padded, truncated, log, note, rawCount, lineMap, overrides = {}) {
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

    // 9b. Columns the user chose to exclude.
    const ovOf = h => overrides[h] || {};
    const excluded = headers.filter(h => ovOf(h).use === 'exclude');
    if (excluded.length) {
      keep = headers.map(h => ovOf(h).use !== 'exclude');
      headers = headers.filter((_, i) => keep[i]);
      rows.forEach(r => { r.cells = r.cells.filter((_, i) => keep[i]); });
      note('Excluded columns (your correction)', excluded.join(', '), excluded.length);
    }

    // 10. Exact duplicate rows.
    const seenRows = new Set();
    let dups = 0;
    rows = rows.filter(r => {
      const k = r.cells.map(c => (c == null ? '\u0000' : c.toLowerCase())).join('\u0001');
      if (seenRows.has(k)) { dups++; return false; }
      seenRows.add(k); return true;
    });
    note('Removed duplicate rows', 'Exact duplicate records (case-insensitive)', dups);

    // 11. Type inference + conversion.
    const n = rows.length;
    const columns = headers.map((name, ci) => {
      const raw = rows.map(r => r.cells[ci]);
      const present = raw.filter(v => v != null);
      const col = { name, origName: name, index: ci, type: 'text', role: 'text', percent: false, missing: 0, coerced: 0, unique: 0, merged: 0 };
      const ov = ovOf(name);
      const use = ov.use && ov.use !== 'auto' ? ov.use : null;
      if (use || (ov.dateOrder && ov.dateOrder !== 'auto') || (ov.rename && ov.rename.trim())) col.corrected = true;
      if (!present.length) { col.type = 'text'; return { col, values: raw }; }

      const sample = present.length > 3000 ? present.filter((_, i) => i % Math.ceil(present.length / 3000) === 0) : present;
      const order = V.detectDateOrder(sample);
      const dateShare = sample.filter(v => V.parseDate(v, order) != null).length / sample.length;
      const numParsed = sample.map(v => V.parseNumber(v));
      const numShare = numParsed.filter(Boolean).length / sample.length;
      const boolShare = sample.filter(v => V.parseBool(v) != null).length / sample.length;

      const dOrder = ov.dateOrder === 'dmy' || ov.dateOrder === 'mdy' ? ov.dateOrder : order;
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
      const kind = zeroCode ? 'code' : use === 'measure' ? 'number' : use === 'date' ? 'date' : (use === 'category' || use === 'text') ? 'text'
        : dateShare >= 0.8 ? 'date' : numShare >= 0.8 ? 'number' : boolShare >= 0.9 ? 'boolean' : 'text';

      let values;
      if (kind === 'code') {
        col.type = 'text'; col.role = 'id'; col.leadingZeros = true;
        values = raw.slice();
      } else if (kind === 'date') {
        col.type = 'date'; col.role = 'time'; col.dateOrder = dOrder;
        values = raw.map(v => { if (v == null) return null; const t = V.parseDate(v, dOrder); if (t == null) col.coerced++; return t; });
      } else if (kind === 'number') {
        col.type = 'number';
        col.percent = numParsed.filter(p => p && p.percent).length / sample.length > 0.5;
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
        values = raw.map(v => { if (v == null) return null; const p = V.parseNumber(v); if (!p) { col.coerced++; return null; } return p.value; });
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
          if (best === best.toLowerCase() || best === best.toUpperCase()) {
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
      return { col, values };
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
    note('Standardised dates', 'Mixed date formats converted to ISO (YYYY-MM-DD): ' + dcols.map(c => `${c.name} (${c.dateOrder === 'dmy' ? 'day-first' : 'month-first'})`).join(', '), dcols.length);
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
      duplicates: dups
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
      if (c.type === 'date') return V.fmtDate(v);
      return v;
    };
    const lines = [ds.columns.map(c => esc(c.name)).join(',')];
    ds.rows.forEach(r => lines.push(r.map((v, i) => esc(fmt(v, ds.columns[i]))).join(',')));
    return lines.join('\r\n');
  }

  DL.cleaner = { clean, extractTable, normHeader, toCSV };
})(window.DL);

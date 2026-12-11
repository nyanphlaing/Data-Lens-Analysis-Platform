/* Data Lens — merge several raw files into one table that follows a single schema.
   Each file's table is located separately (titles, headers, ragged rows), columns are matched by name,
   known synonyms or close spelling, dates are standardised per file, files that don't fit are excluded,
   and records repeated across files are removed. The result feeds the normal cleaning pipeline. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const V = DL.values;
  const SOURCE_COL = 'Source File';

  // Column names that mean the same thing in different exports.
  const SYNONYMS = [
    ['date', 'orderdate', 'transactiondate', 'saledate', 'salesdate', 'invoicedate', 'purchasedate'],
    ['quantity', 'qty', 'units', 'unitssold', 'quantitysold', 'qtysold'],
    ['revenue', 'sales', 'salesamount', 'totalsales', 'salesvalue', 'turnover', 'netsales', 'total', 'totalamount', 'amount', 'linetotal'],
    ['payment', 'paymentmethod', 'paymenttype', 'tender'],
    ['unitprice', 'price', 'priceperunit'],
    ['customer', 'customername', 'client', 'clientname', 'buyer'],
    ['product', 'productname', 'item', 'itemname', 'sku'],
    ['category', 'productcategory', 'itemcategory'],
    ['region', 'area', 'territory', 'zone'],
    ['salesrep', 'salesperson', 'rep', 'agent', 'seller'],
    ['orderid', 'orderno', 'ordernumber', 'order', 'invoiceid', 'invoiceno', 'invoicenumber', 'transactionid', 'receipt', 'receiptno', 'receiptnumber', 'receiptid'],
    ['discount', 'discountpct', 'discountrate', 'discountpercent'],
    ['rating', 'customerrating', 'score', 'stars']
  ];
  const SYN = new Map();
  SYNONYMS.forEach((g, gi) => g.forEach(k => SYN.set(k, gi)));

  /** "Revenue ($)" → "revenue", "Order_Date" → "orderdate". */
  function normKey(name) {
    return String(name).toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/\b(usd|eur|gbp|mmk|in|of|the)\b/g, '').replace(/[^a-z0-9]/g, '');
  }

  function similarity(a, b) {
    if (a === b) return 1;
    if (!a || !b) return 0;
    const m = a.length, n = b.length;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return 1 - prev[n] / Math.max(m, n);
  }

  function kindOf(values) {
    const vals = values.filter(v => v != null && String(v).trim() !== '' && !DL.parser.isNullToken(v)).slice(0, 400);
    if (!vals.length) return 'empty';
    const order = V.detectDateOrder(vals);
    if (vals.filter(v => V.parseDate(v, order) != null).length / vals.length >= 0.8) return 'date';
    if (vals.filter(v => V.parseNumber(v)).length / vals.length >= 0.8) return 'number';
    return 'text';
  }

  // Day-first or month-first? Decided per file. When every date reads both ways (e.g. all "01/07/2025"),
  // use what the other files showed, else the part that never changes is the day (monthly data on the 1st).
  let orderVotes = { dmy: 0, mdy: 0 };
  function dateOrder(sample) {
    let n = 0;
    sample.forEach(v => {
      const m = String(v).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
      if (!m) return;
      n++;
    });
    const pick = o => ({ order: o, sure: false });
    const info = V.dateOrderInfo(sample);
    if (!n || info.sure) return { order: info.order, sure: n > 0 && info.sure };
    if (orderVotes.dmy !== orderVotes.mdy) return pick(orderVotes.dmy > orderVotes.mdy ? 'dmy' : 'mdy');
    return Object.assign(pick(info.order), { guess: n > 0 });
  }

  /**
   * sources: [{ name, sheet?, raw: [[cells]] }]
   * Returns { raw, lineMap, report } where raw is a single table (header row first) and
   * lineMap[i] is the line number of raw row i inside its own file.
   * opts.mapping: manual column matching, { [file label]: { [file column]: target column name | '__new' | '__ignore' } }.
   * A file with any manual mapping is always merged (the user has decided how it fits).
   */
  function merge(sources, opts = {}) {
    const mapping = opts.mapping || {};
    orderVotes = { dmy: 0, mdy: 0 };
    const report = { files: [], columns: [], duplicatesAcross: 0, conflicts: [], warnings: [], checks: [], questions: [], sourceColumn: SOURCE_COL };
    const unified = [];            // [{ name, key, group }]
    const tables = [];

    // Locate each file's table first, then let the file that shares the most columns with the others set the
    // schema, so one unrelated file listed first can't push the real data out.
    const pre = sources.map(src => DL.cleaner.extractLong(src.raw, opts.data));
    const labelOf = src => (src.sheet ? `${src.name} › ${src.sheet}` : src.name);
    // Lookup tables (ID → name) are held back and joined onto the merged rows afterwards — unless every
    // file looks like one, or the user has mapped the file's columns by hand.
    const lookups = sources.map((src, i) => {
      const man = mapping[labelOf(src)] || {};
      return !Object.values(man).some(Boolean) && lookupShape(pre[i]);
    });
    if (lookups.every(Boolean)) lookups.fill(null);
    const lookupInfo = si => {
      if (report.files[si]) return report.files[si];
      const src = sources[si], t = pre[si];
      return (report.files[si] = { label: labelOf(src), name: src.name, sheet: src.sheet || null, rows: t.rows.length, cols: t.headers.length, headers: t.headers.slice(), included: false, reason: '', matches: [], added: [] });
    };
    const data = sources.map((_, i) => i).filter(i => !lookups[i]);
    const keySets = pre.map(t => (t.empty || !t.headerDetected ? [] : t.headers.map(normKey)));
    const canon = k => (SYN.has(k) ? 'g' + SYN.get(k) : k);
    const shared = (a, b) => { const B = new Set(keySets[b].map(canon)); return keySets[a].filter(k => B.has(canon(k))).length; };
    const score = sources.map((_, a) => data.reduce((s, b) => s + (a === b ? 0 : shared(a, b)), 0));
    const rowsOf = i => (pre[i].empty ? 0 : pre[i].rows.length);
    const anchor = data.slice().sort((a, b) => (score[b] - score[a]) || (rowsOf(b) - rowsOf(a)) || (a - b))[0];
    const order = [anchor, ...data.filter(i => i !== anchor).sort((a, b) => (shared(b, anchor) - shared(a, anchor)) || (a - b))];

    // Dates or numbers in a file that could be read two ways: [{ kind, file, cols, samples }], for the user to settle.
    const ask = (kind, file, cols, values) => {
      const q = report.questions.find(x => x.kind === kind && x.file === file);
      if (q) q.cols.push(...cols); else report.questions.push({ kind, file, cols, samples: V.unclearSamples(values, kind) });
    };
    order.forEach(si => {
      const src = sources[si];
      const label = src.sheet ? `${src.name} › ${src.sheet}` : src.name;
      const t = pre[si];
      const info = { label, name: src.name, sheet: src.sheet || null, rows: t.empty ? 0 : t.rows.length, cols: t.empty ? 0 : t.headers.length, included: false, reason: '', matches: [], added: [] };
      report.files[si] = info;
      if (t.empty || !t.rows.length) { info.reason = 'No data rows found'; return; }
      if (t.wide) report.warnings.push(`${label} had one column per ${t.wide.kind} (${t.wide.range}). They were turned into rows, with a "${t.wide.periodName}" and a "${t.wide.valueName}" column.`);
      // Number style is decided per file too (one may write 1,250.50 and another 1.250,50).
      const ns = V.unifyNumbers(t.rows.map(r => r.cells), t.headers.length, { delimiter: src.delimiter, excel: src.excel, numbers: opts.numbers || (opts.numbersBy || {})[label] });
      if (ns.unsure.length) ask('numbers', label, ns.unsure.map(i => t.headers[i]), t.rows.map(r => r.cells[ns.unsure[0]]));

      const headers = t.headers;
      info.headers = headers.slice();
      const map = new Array(headers.length).fill(-1);   // file column → unified column (-2 = ignored by the user)
      const used = new Set();
      const man = mapping[label] || {};
      const manual = Object.keys(man).some(h => headers.includes(h) && man[h]);
      // Manual choices first, so the automatic passes work around them.
      headers.forEach((h, i) => {
        const tgt = man[h];
        if (!tgt || tgt === '__new') return;
        if (tgt === '__ignore') { map[i] = -2; info.matches.push({ from: h, to: '—', how: 'ignored by you' }); return; }
        let ui = unified.findIndex(u => u.name.toLowerCase() === tgt.toLowerCase());
        if (ui < 0) { const k = normKey(tgt); unified.push({ name: tgt, key: k, group: SYN.has(k) ? SYN.get(k) : -1 }); ui = unified.length - 1; }
        if (used.has(ui)) return;
        map[i] = ui; used.add(ui);
        info.matches.push({ from: h, to: unified[ui].name, how: 'set by you' });
      });

      if (!t.headerDetected && !manual) {
        // No header: only usable if the shape matches the schema exactly (positional match).
        if (unified.length && headers.length === unified.length) {
          headers.forEach((_, i) => { map[i] = i; used.add(i); info.matches.push({ from: `Column ${i + 1}`, to: unified[i].name, how: 'position' }); });
          report.warnings.push(`${label} has no header row; its columns were matched by position.`);
        } else if (!unified.length && si === anchor) {
          // The first file sets the layout; with no header its generated names ("Column 1"…) are the schema.
          headers.forEach((h, i) => { unified.push({ name: h, key: normKey(h), group: -1 }); map[i] = i; used.add(i); });
        } else if (!unified.length) {
          info.reason = 'No header row, so its columns could not be identified'; return;
        } else { info.reason = `No header row and ${headers.length} columns instead of ${unified.length}`; return; }
      } else {
        const keys = headers.map(normKey);
        // Pass 1: exact name match. Pass 2: synonym group. Pass 3: close spelling.
        const passes = [
          (k, u) => k === u.key,
          (k, u) => SYN.has(k) && SYN.get(k) === u.group,
          (k, u) => k.length >= 5 && u.key.length >= 5 && similarity(k, u.key) >= 0.84
        ];
        const how = ['same name', 'synonym', 'similar name'];
        passes.forEach((test, pi) => {
          keys.forEach((k, i) => {
            if (map[i] !== -1 || man[headers[i]] === '__new') return;
            const ui = unified.findIndex((u, j) => !used.has(j) && !u.locked && test(k, u));   // locked = kept separate by the user
            if (ui >= 0) {
              map[i] = ui; used.add(ui);
              info.matches.push({ from: headers[i], to: unified[ui].name, how: pi === 0 && headers[i] === unified[ui].name ? 'same name' : how[pi] });
            }
          });
        });

        const matched = map.filter(x => x >= 0).length;
        if (unified.length && !manual) {
          const overlap = matched / Math.min(headers.length, unified.length);
          if (matched < 2 || overlap < 0.5) {
            info.reason = `Different layout: only ${matched} of ${headers.length} columns match the other files`;
            info.matches = [];
            return;
          }
        }
        // Columns new to the schema are added (blank for files that don't have them).
        headers.forEach((h, i) => {
          if (map[i] !== -1) return;
          let name = h, n = 2;
          while (unified.some(u => u.name.toLowerCase() === name.toLowerCase())) name = `${h} (${n++})`;
          unified.push({ name, key: keys[i], group: SYN.has(keys[i]) ? SYN.get(keys[i]) : -1, locked: man[h] === '__new' });
          map[i] = unified.length - 1;
          if (man[h] === '__new') info.matches.push({ from: h, to: name, how: 'kept separate by you' });
          if (tables.length) info.added.push(name);
        });
      }

      // Standardise dates per file (one file may be day-first, another month-first).
      const cells = t.rows.map(r => r.cells.slice());
      headers.forEach((_, i) => {
        const col = cells.map(r => r[i]);
        const sample = col.filter(v => v && v.trim());
        if (!sample.length) return;
        const u = map[i] >= 0 ? unified[map[i]].name : headers[i];
        const ovr = ((opts.overrides || {})[u] || {}).dateOrder;
        const own = ovr === 'dmy' || ovr === 'mdy' ? ovr : (opts.datesBy || {})[label];      // the user's choice, for dates that read both ways
        const d = dateOrder(sample), sure = d.sure;
        const order = !sure && (own === 'dmy' || own === 'mdy') ? own : d.order;
        if (sample.filter(v => V.parseDate(v, order) != null).length / sample.length < 0.8) return;
        if (d.guess && order === d.order && own !== order) ask('dates', label, [u], sample);
        if (sure) orderVotes[order]++;
        cells.forEach(r => { const ts = V.parseDate(r[i], order); if (ts != null) r[i] = V.fmtDate(ts); });
      });

      // A currency named only in this file's header ("Sales (£)") is attached to its values, so after merging under
      // another file's header ("Revenue (USD)") they are still known to be pounds.
      headers.forEach((h, i) => {
        const hc = V.detectCurrency(h);
        if (!hc) return;
        cells.forEach(r => { const v = r[i]; if (v && String(v).trim() && !V.detectCurrency(v) && V.parseNumber(v)) r[i] = `${hc} ${String(v).trim()}`; });
      });

      info.included = true;
      tables.push({ si, label, map, cells, lines: t.rows.map(r => r.line), info, headers });
    });

    if (!tables.length) {
      sources.forEach((src, si) => { if (lookups[si]) lookupInfo(si).reason = 'Looks like a lookup table, but there is no data file to add it to'; });
      return { raw: [], lineMap: [], report };
    }
    let srcName = SOURCE_COL;
    while (unified.some(u => u.name.toLowerCase() === srcName.toLowerCase())) srcName += ' (merged)';
    report.sourceColumn = srcName;

    // Build the merged table.
    const header = unified.map(u => u.name).concat(srcName);
    const raw = [header], lineMap = [0];
    const presence = unified.map(() => new Array(sources.length).fill(false));
    tables.forEach(tb => tb.map.forEach(ui => { if (ui >= 0) presence[ui][tb.si] = true; }));
    // Records repeated across files: same values in every column the files share (one may carry an extra
    // column the other lacks), if they share at least 3 columns. Repeats within one file are left to the cleaner.
    const common = unified.map((_, ui) => ui).filter(ui => tables.every(tb => presence[ui][tb.si]));
    const cellKey = c => { const t = String(c).trim(), n = V.parseNumber(t); return n ? String(Math.round(n.value * 1e6) / 1e6) : t.toLowerCase(); };
    const keyOf = (row, idx) => idx.map(i => cellKey(row[i])).join('\u0001');
    // Only trust this when rows are distinctive: if identical rows (on the shared columns) are routine inside a
    // single file — e.g. two lattes sold on the same day — matching rows in another file aren't proof of overlap.
    const rowOf = (tb, r) => { const row = new Array(unified.length).fill(''); tb.map.forEach((ui, ci) => { if (ui >= 0) row[ui] = r[ci] == null ? '' : r[ci]; }); return row; };
    let dedupeAcross = common.length >= 3 && tables.length > 1;
    if (dedupeAcross) {
      const repeatShare = tables.map(tb => {
        const keys = tb.cells.map(r => keyOf(rowOf(tb, r), common));
        return keys.length ? 1 - new Set(keys).size / keys.length : 0;
      });
      if (Math.max(...repeatShare) > 0.02) {
        dedupeAcross = false;
        if (!opts.keepAcross) report.warnings.push('Rows repeat often within the files and there is no column that tells records apart (such as an order or receipt number), so matching rows in different files were kept rather than treated as overlaps.');
      }
    }
    const seenCommon = new Map();
    // opts.keepAcross: leave such rows in and say which they are, so the user can decide (see cleaner step 10).
    const across = new Map(), matchable = common.length >= 3 && tables.length > 1;
    tables.forEach(tb => {
      tb.cells.forEach((r, ri) => {
        const row = rowOf(tb, r);
        if (!row.some(c => String(c).trim() !== '')) return;
        if (opts.keepAcross && matchable) {
          const ck = keyOf(row, common), own = seenCommon.get(ck), full = row.join('\u0001'), line = raw.length + 1;
          if (!own) seenCommon.set(ck, { si: tb.si, full, line, more: [] });
          else if (own.si !== tb.si) {
            if (!across.has(own.line)) [own.line, ...own.more].forEach(l => across.set(l, { group: own.line, copy: false }));
            across.set(line, { group: own.line, copy: true });
          } else if (own.full === full) own.more.push(line);
        } else if (dedupeAcross) {
          const ck = keyOf(row, common);
          const owner = seenCommon.get(ck);
          if (owner != null && owner !== tb.si) { report.duplicatesAcross++; return; }
          if (owner == null) seenCommon.set(ck, tb.si);
        }
        raw.push(row.concat(tb.label));
        lineMap.push(tb.lines[ri]);
      });
    });

    // Lookup tables: add their text column to every row whose ID matches, e.g. hostid → hostname.
    sources.forEach((src, si) => {
      if (!lookups[si]) return;
      const t = pre[si], L = lookups[si], info = lookupInfo(si);
      const dict = new Map();
      t.rows.forEach(r => { const k = idKey(r.cells[L.key]); if (k != null && !dict.has(k)) dict.set(k, String(r.cells[L.val] || '').trim()); });
      const keyHeader = t.headers[L.key];
      let best = -1, bestCov = 0;
      unified.forEach((u, ui) => {
        const seen = new Set();
        let filled = 0, bad = 0;
        for (let r = 1; r < raw.length; r++) {
          const v = raw[r][ui];
          if (v == null || String(v).trim() === '') continue;
          filled++;
          const k = idKey(v);
          if (k == null) bad++; else seen.add(k);
        }
        if (!filled || bad / filled > 0.05 || seen.size < Math.min(5, raw.length - 1)) return;
        let hits = 0;
        seen.forEach(k => { if (dict.has(k)) hits++; });
        const cov = hits / seen.size;
        const named = t.headerDetected && normKey(keyHeader) === u.key;
        if ((cov >= 0.8 || (named && cov >= 0.5)) && cov > bestCov) { best = ui; bestCov = cov; }
      });
      if (best < 0) { info.reason = 'Looks like a lookup table (ID → name), but none of the other files has matching IDs'; return; }
      const base = t.headerDetected && !/^Column \d+$/.test(t.headers[L.val]) ? t.headers[L.val] : nameFromFile(src.name);
      let name = base, n = 2;
      while (unified.some(u => u.name.toLowerCase() === name.toLowerCase()) || name.toLowerCase() === srcName.toLowerCase()) name = `${base} (${n++})`;
      unified.push({ name, key: normKey(name), group: -1 });
      presence.push(sources.map((_, i) => tables.some(tb => tb.si === i)));
      raw[0].splice(raw[0].length - 1, 0, name);
      let hit = 0;
      for (let r = 1; r < raw.length; r++) {
        const k = idKey(raw[r][best]);
        const v = k != null && dict.has(k) ? dict.get(k) : '';
        if (v) hit++;
        raw[r].splice(raw[r].length - 1, 0, v);
      }
      info.included = true;
      info.lookup = { key: unified[best].name, column: name, matched: hit, total: raw.length - 1 };
      info.matches = [{ from: keyHeader, to: unified[best].name, how: 'lookup key' }, { from: t.headers[L.val], to: name, how: 'looked up by ID' }];
      info.mapping = info.matches.map(m => ({ from: m.from, to: m.to }));
      report.warnings.push(`${info.label} was used as a lookup table: "${name}" was added to ${hit.toLocaleString()} of ${(raw.length - 1).toLocaleString()} rows by matching ${unified[best].name}.`);
    });

    // Schema overview + type conflicts between files.
    report.columns = unified.map((u, ui) => {
      const kinds = {};
      tables.forEach(tb => {
        const ci = tb.map.indexOf(ui);
        if (ci < 0) return;
        const k = kindOf(tb.cells.map(r => r[ci]));
        if (k !== 'empty') kinds[tb.label] = k;
      });
      const distinct = [...new Set(Object.values(kinds))];
      if (distinct.length > 1) report.conflicts.push({ column: u.name, kinds });
      return { name: u.name, presentIn: presence[ui] };
    });
    tables.forEach(tb => { tb.info.mapping = tb.headers.map((h, i) => ({ from: h, to: tb.map[i] >= 0 ? unified[tb.map[i]].name : tb.map[i] === -2 ? '__ignore' : null })); });
    report.files.forEach(f => { f.mergedRows = 0; });
    raw.slice(1).forEach(r => { const f = report.files.find(x => x.label === r[r.length - 1]); if (f) f.mergedRows++; });

    const missingCols = report.columns.filter(c => tables.some(tb => !c.presentIn[tb.si]));
    if (missingCols.length) report.warnings.push(`${missingCols.length} column(s) exist in only some files and are left blank for the others: ${missingCols.map(c => c.name).join(', ')}.`);
    report.conflicts.forEach(c => report.warnings.push(`"${c.column}" holds different kinds of values across files (${Object.entries(c.kinds).map(([f, k]) => `${k} in ${f}`).join(', ')}); values that don't fit were blanked.`));
    report.questions = report.questions.filter(q => q.samples.length && report.files.some(f => f.label === q.file && f.included));
    const where = kind => report.questions.filter(q => q.kind === kind).map(q => `${q.cols.map(c => `"${c}"`).join(', ')} in ${q.file}`).join('; ');
    if (where('dates')) report.checks.push(`Check the dates in ${where('dates')}: they could be day-first or month-first, and the file doesn't show which. They were read month-first. If that is wrong, change the date order under Adjust columns.`);
    if (where('numbers')) report.checks.push(`Check the numbers in ${where('numbers')}: they could be in the thousands or have decimals, and the file doesn't show which. If the totals look wrong, set the number style under Adjust columns.`);
    if (report.duplicatesAcross) report.warnings.push(`${report.duplicatesAcross} record(s) appeared in more than one file and were counted once.`);
    report.files.filter(f => !f.included).forEach(f => report.warnings.push(`${f.label} was not merged: ${f.reason}.`));
    return { raw, lineMap, report, across, acrossSure: dedupeAcross };
  }

  /** A whole-number ID as a comparable key ("007" = "7"), or null if the value isn't one. */
  function idKey(v) {
    const s = String(v == null ? '' : v).trim();
    return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : null;
  }

  /**
   * Is this table an ID → name lookup (e.g. hostid → hostname)? Exactly two filled columns: one of unique
   * whole numbers, one of text. Returns { key, val } column indexes, or null.
   */
  function lookupShape(t) {
    if (!t || t.empty || t.rows.length < 5) return null;
    const filledCols = t.headers.map((_, i) => i).filter(i => t.rows.some(r => String(r.cells[i] || '').trim()));
    if (filledCols.length !== 2) return null;
    const stats = filledCols.map(i => {
      const vals = t.rows.map(r => String(r.cells[i] || '').trim()).filter(Boolean);
      const ids = vals.filter(v => idKey(v) != null);
      return { i, n: vals.length, idShare: ids.length / Math.max(1, vals.length), unique: new Set(ids.map(idKey)).size, numShare: vals.filter(v => V.parseNumber(v)).length / Math.max(1, vals.length) };
    });
    const key = stats.find(s => s.idShare >= 0.95 && s.unique >= s.n * 0.95);
    const val = key && stats.find(s => s !== key && s.numShare < 0.5);
    return key && val ? { key: key.i, val: val.i } : null;
  }

  /** "WEBSPAM-UK2007-hostnames.txt" → "hostname": a column name for a headerless lookup's values. */
  function nameFromFile(file) {
    const words = String(file).replace(/\.[^.]+$/, '').split(/[\s_\-.]+/).filter(w => /[a-z]/i.test(w) && !/\d/.test(w));
    const w = words.length ? words[words.length - 1] : 'Looked-up value';
    return w.length > 3 && /[^s]s$/i.test(w) ? w.slice(0, -1) : w;
  }

  DL.merger = { merge, normKey, lookupShape, SOURCE_COL };
})(window.DL);

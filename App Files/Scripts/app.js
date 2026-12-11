/* Data Lens — application controller: upload → validate → clean → analyse → dashboard / report. */
(function (DL) {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = DL.util.esc;
  const F = DL.fmt, V = DL.values, AN = DL.analyzer;
  const tick = () => new Promise(r => setTimeout(r, 60));

  const STEPS = ['Reading file', 'Checking file', 'Reading table structure', 'Cleaning & organising data', 'Checking currencies', 'Validating data viability', 'Analysing trends, segments & anomalies', 'Building report & dashboard'];
  let current = null; // { ds, A, meta }

  const DOC_ERROR = name => ({ code: 'DOCUMENTATION', title: 'This looks like documentation, not a table', message: `"${name}" reads like a README or notes file: its lines are sentences or lists, not rows of values.`, fix: 'Open the data file itself. If it came with a README, you can select both together and the README will be skipped.' });

  // ---------- storage helpers (best effort; never required) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode etc. */ } }
  };

  // ---------- theme ----------
  const theme = store.get('datalens.theme', null);
  if (theme) document.documentElement.dataset.theme = theme;
  $('#themeBtn').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    store.set('datalens.theme', document.documentElement.dataset.theme);
  });

  // ---------- views ----------
  function show(view) {
    ['upload', 'progress', 'error', 'results'].forEach(v => $('#view-' + v).classList.toggle('hidden', v !== view));
    $('#newBtn').classList.toggle('hidden', view === 'upload' || view === 'progress');
    window.scrollTo(0, 0);
  }

  // ---------- upload wiring ----------
  const dz = $('#dropzone'), input = $('#fileInput');
  dz.addEventListener('click', () => input.click());
  dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  $('#browseBtn').addEventListener('click', e => { e.stopPropagation(); input.click(); });
  input.addEventListener('change', () => { if (input.files.length) handleFiles(input.files); input.value = ''; });
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e => { if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); if (!$('#view-upload').classList.contains('hidden')) return; if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });

  const sampleFile = (text, name) => new File([text], name, { type: 'text/csv' });
  $('#sampleBtn').addEventListener('click', () => { resetCorrections(); run(sampleFile(DL.samples.messySales(), 'Sales Data (Messy).csv')); });
  $('#badSampleBtn').addEventListener('click', () => { resetCorrections(); run(sampleFile(DL.samples.invalidSample(), 'Invalid - Too Few Rows.csv')); });
  $('#errSampleBtn').addEventListener('click', () => { resetCorrections(); run(sampleFile(DL.samples.messySales(), 'Sales Data (Messy).csv')); });

  // ---------- manual corrections (Adjust columns) ----------
  // Kept while the same files are re-analysed (Apply, Add files); cleared when new files are opened.
  let corrections = { columns: {}, mapping: {} };
  let adjustCtx = null;   // { ds, merge } from the latest run, even a failed one, so the user can fix a misread column
  function resetCorrections() { corrections = { columns: {}, mapping: {} }; }
  const correctionsCopy = () => (DL.adjust.isEmpty(corrections) && !corrections.currency && !corrections.scale ? null : JSON.parse(JSON.stringify(corrections, (k, v) => (k === 'repeats' && v && typeof v === 'object' ? 'chosen row by row' : v))));

  // ---------- currencies ----------
  // Mixed currencies stop the pipeline until the user decides: convert (at rates they confirm) or keep as is.
  async function currencyStep(ds) {
    const info = DL.currency.analyse(ds);
    if (info.mixed && !corrections.currency) {
      $('#progressTitle').textContent = 'Different currencies found — waiting for your choice…';
      corrections.currency = (await DL.currency.prompt({ ds, mode: 'mixed' })) || { convert: false };
      $('#progressTitle').textContent = 'Analysing your data…';
    }
    const s = corrections.currency;
    const res = s && s.convert ? DL.currency.apply(ds, s) : null;
    return { info, s, res };
  }
  const currencyMeta = cur => ({ main: cur.info.main, mixed: cur.info.mixed, converted: !!(cur.s && cur.s.convert), target: cur.s && cur.s.convert ? cur.s.target : null, rates: cur.res ? cur.res.ratesText : '', source: cur.res ? cur.res.rateSource : '', live: !!(cur.res && cur.res.liveUsed) });
  $('#currencyBtn').addEventListener('click', async () => {
    if (!current) return;
    const r = await DL.currency.prompt({ ds: current.ds, mode: 'display', current: corrections.currency });
    if (r) { corrections.currency = r; rerun(); }
  });
  function currencyChecks(val, cur) {
    const converted = !!(cur.s && cur.s.convert);
    const mixedCols = cur.info.money.filter(m => m.mixed);
    let detail;
    if (converted) detail = `Amounts shown in ${cur.s.target}, converted using ${cur.s.rateSource || 'exchange rates you confirmed'}`;
    else if (mixedCols.length) detail = `${mixedCols.map(m => m.name).join(', ')} mix${mixedCols.length === 1 ? 'es' : ''} currencies`;
    else if (cur.info.mixed) detail = 'The files use different currencies';
    else detail = cur.info.main ? `All amounts in ${cur.info.main}` : 'No currency symbols or codes found';
    val.checks.push({ label: 'Consistent currency', ok: converted || !cur.info.mixed, level: 'warn', detail });
    if (cur.info.mixed && !converted) {
      val.warnings.unshift(`${mixedCols.length ? mixedCols.map(m => `"${m.name}" mixes ${Object.keys(m.counts).join(' and ')}`).join('; ') : 'The files use different currencies'} — amounts were added together as they are, so totals may be wrong. Use the Currency button to convert them.`);
      val.score = Math.max(0, val.score - 10);
    }
    if (cur.res && cur.res.missingRate) val.warnings.unshift(`${cur.res.missingRate} amount(s) had no exchange rate and were left blank.`);
  }
  // ---------- units & scale (merged files) ----------
  // A file that records a column in another unit (kg vs lb) or scale (thousands vs units) stops the pipeline
  // until the user decides; only the files they approve are rescaled.
  let scaleInfo = null;
  async function scaleStep(ds, merge, cur) {
    const info = DL.scale.analyse(ds, merge, cur);
    if (info.findings.length && !(corrections.scale && info.findings.every(f => f.key in corrections.scale.fixes))) {
      $('#progressTitle').textContent = 'Units or scale may not match — waiting for your choice…';
      const r = await DL.scale.prompt({ info, mode: 'found', current: corrections.scale });
      corrections.scale = { fixes: Object.assign({}, corrections.scale && corrections.scale.fixes, r ? r.fixes : Object.fromEntries(info.findings.map(f => [f.key, 1]))) };
      $('#progressTitle').textContent = 'Analysing your data…';
    }
    const res = DL.scale.apply(ds, info, corrections.scale);
    scaleInfo = info;
    return { info, res };
  }
  function scaleChecks(val, sc) {
    const fixes = (corrections.scale && corrections.scale.fixes) || {};
    const kept = sc.info.findings.filter(f => !fixes[f.key] || fixes[f.key] === 1);
    const fixed = sc.info.findings.length - kept.length;
    val.checks.push({ label: 'Consistent units & scale', ok: !kept.length, level: 'warn',
      detail: !sc.info.findings.length ? 'The files use matching units and scale' : kept.length ? `${kept.map(f => `${f.colName} in ${f.file}`).join(', ')} may be in a different unit or scale` : `${fixed} file column${fixed > 1 ? 's' : ''} rescaled to match the others` });
    if (kept.length) {
      val.warnings.unshift(`${kept.map(f => `"${f.colName}" in ${f.file}`).join('; ')} ${kept.length === 1 ? 'looks' : 'look'} like a different unit or scale from the other files, and ${kept.length === 1 ? 'was' : 'were'} added in as ${kept.length === 1 ? 'it is' : 'they are'} — totals may be wrong. Use the Units button to fix this.`);
      val.score = Math.max(0, val.score - 10);
    }
  }
  const scaleMeta = sc => {
    const fixes = (corrections.scale && corrections.scale.fixes) || {};
    return { found: sc.info.findings.length, applied: sc.res.applied, kept: sc.info.findings.filter(f => !fixes[f.key] || fixes[f.key] === 1).map(f => `${f.colName} in ${f.file}`) };
  };
  $('#scaleBtn').addEventListener('click', async () => {
    if (!current || !scaleInfo || !scaleInfo.findings.length) return;
    const r = await DL.scale.prompt({ info: scaleInfo, mode: 'review', current: corrections.scale });
    if (r) { corrections.scale = r; rerun(); }
  });

  // ---------- dates and numbers that can be read two ways ----------
  // Stops the pipeline until the user decides. Answers are kept per file: { [file]: { dates, numbers } }.
  async function confirmStep(questions) {
    const open = questions.filter(q => !((corrections.answers || {})[q.file] || {})[q.kind]);
    if (!open.length) return false;
    $('#progressTitle').textContent = 'A quick question — waiting for your answer…';
    const got = await DL.confirm.prompt(open);
    $('#progressTitle').textContent = 'Analysing your data…';
    corrections.answers = corrections.answers || {};
    open.forEach((q, i) => { (corrections.answers[q.file] = corrections.answers[q.file] || {})[q.kind] = got[i]; });
    return got.some(a => a !== 'skip');          // true = read the data again with the answers
  }
  const answerFor = (file, kind) => { const a = ((corrections.answers || {})[file] || {})[kind]; return a && a !== 'skip' ? a : undefined; };
  const answersBy = kind => Object.fromEntries(Object.keys(corrections.answers || {}).map(f => [f, answerFor(f, kind)]));
  /** Note the answers in the cleaning log, and mark whatever the user couldn't confirm. */
  function noteAnswers(ds, files) {
    const words = { dmy: 'dates read day-first', mdy: 'dates read month-first', eu: 'numbers read European-style (1.250,50)', us: 'numbers read UK/US-style (1,250.50)' };
    const done = files.flatMap(f => ['dates', 'numbers'].map(k => answerFor(f, k)).filter(Boolean).map(a => `${files.length > 1 ? f + ': ' : ''}${words[a]}`));
    if (done.length) ds.log.push({ step: 'Applied your answers', detail: done.join('; '), count: done.length });
    ds.warnings = ds.warnings.map(w => (/^Check the (dates|numbers) in/.test(w) ? 'Not confirmed. ' + w : w));
  }

  // ---------- repeated rows, codes, totals among rows, and what to add up or average (checks.js) ----------
  // reread: cleans the data again, for an answer that changes which rows are kept. Returns the data to go on with.
  const repeatsAnswer = () => { const a = ((corrections.answers || {})['*checks'] || {}).repeats; return a === 'skip' ? undefined : a; };
  async function checkStep(ds, name, reread) {
    const all = corrections.answers = corrections.answers || {};
    const mine = all['*checks'] || {};
    const qs = DL.checks.find(ds, name, mine);
    if (ds.copies && ds.copies.n && !mine.repeats && !(corrections.data || {}).repeats) qs.unshift({ kind: 'repeats', id: 'repeats', cols: [], ...ds.copies });
    if (qs.length) {
      $('#progressTitle').textContent = 'A quick question — waiting for your answer…';
      const got = await DL.confirm.prompt(qs);
      $('#progressTitle').textContent = 'Analysing your data…';
      qs.forEach((q, i) => { if (q.kind === 'combine') Object.entries(got[i]).forEach(([k, v]) => { mine['combine:' + k] = v; }); else mine[q.id] = got[i]; });
      all['*checks'] = mine;
      if (qs[0].kind === 'repeats' && repeatsAnswer() && !(mine.repeats === 'remove' && qs[0].certain === qs[0].n)) { await tick(); ds = reread(); }
    }
    if (mine.repeats === 'skip' && ds.repeats && !(corrections.data || {}).repeats) {
      ds.unsure++;
      ds.warnings = ds.warnings.map(w => (/^[\d,]+ row\(s\) are identical/.test(w) ? 'Not confirmed. ' + w : w));
    }
    DL.checks.apply(ds, mine);
    return ds;
  }

  function rerun() {
    if (currentFiles.length > 1) return runMany(currentFiles);
    const f = currentFiles[0];
    return run(f, book && book.file === f ? book.index : undefined);
  }
  function openAdjust() {
    if (!adjustCtx) return;
    DL.adjust.open({ ds: adjustCtx.ds, merge: adjustCtx.merge, corrections, onApply: c => { corrections = Object.assign(c, { currency: corrections.currency, scale: corrections.scale }); rerun(); } });
  }
  $('#adjustBtn').addEventListener('click', openAdjust);
  $('#adjustErrBtn').addEventListener('click', openAdjust);
  $('#undoErrBtn').addEventListener('click', () => { resetCorrections(); rerun(); });
  $('#retryBtn').addEventListener('click', () => { show('upload'); });
  $('#newBtn').addEventListener('click', () => { show('upload'); });

  // ---------- pipeline ----------
  function setStep(i, status) {
    const li = $('#steps').children[i];
    if (!li) return;
    li.className = status;
    li.querySelector('.st').textContent = status === 'done' ? '✓' : status === 'fail' ? '✕' : '';
  }

  async function readText(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
    let text = new TextDecoder('utf-8').decode(buf);
    const bad = (text.slice(0, 50000).match(/�/g) || []).length;
    if (bad && DL.parser.binaryRatio(text.replace(/�/g, '')) < 0.01) {
      try { text = new TextDecoder('windows-1252').decode(buf); } catch { /* keep utf-8 */ }
    }
    return text.replace(/^﻿/, '');
  }

  // Excel workbook kept in memory so the user can switch sheets without re-uploading.
  let book = null; // { file, sheets, index }

  function pickSheet(sheets) {
    let best = 0;
    sheets.forEach((s, i) => { const b = sheets[best]; if ((s.hidden ? 0 : s.filled) > (b.hidden ? 0 : b.filled)) best = i; });
    return best;
  }

  function sheetPicker() {
    if (!book || book.sheets.length < 2) return '';
    return `<label class="badge" style="gap:6px">Sheet <select id="sheetSel" style="border:none;background:transparent;font:inherit;font-weight:600;cursor:pointer">${book.sheets.map((s, i) => `<option value="${i}"${i === book.index ? ' selected' : ''}>${esc(s.name)}${s.filled ? '' : ' (empty)'}</option>`).join('')}</select></label>`;
  }
  function bindSheetPicker() {
    const sel = $('#sheetSel');
    if (sel) sel.addEventListener('change', () => { resetCorrections(); run(book.file, +sel.value); });
  }

  async function run(file, sheetIndex) {
    currentFiles = [file];
    adjustCtx = null;
    show('progress');
    $('#progressTitle').textContent = 'Analysing your data…';
    $('#progressFile').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB`;
    const excel = DL.xlsx.isExcel(file.name);
    if (!excel || (book && book.file !== file)) book = null;
    $('#steps').innerHTML = STEPS.map(s => `<li><span class="st"></span>${esc(s)}</li>`).join('');
    let step = 0;
    const next = async () => { setStep(step, 'done'); step++; setStep(step, 'active'); await tick(); };
    const fail = (errors, checks, extra) => {
      setStep(step, 'fail');
      $('#progressTitle').textContent = 'Validation failed';
      setTimeout(() => showError(file, errors, checks, extra), 500);
    };

    try {
      setStep(0, 'active'); await tick();
      let pre = DL.validator.validateFile(file, null);
      if (pre.length) return fail(pre);
      let raw, delim, sourceName = file.name;
      if (excel) {
        if (!book) {
          const buf = await file.arrayBuffer();
          await next();
          try {
            const wb = await DL.xlsx.read(buf);
            book = { file, sheets: wb.sheets, index: 0 };
          } catch (e) {
            if (!(e instanceof DL.xlsx.XlsxError)) throw e;
            return fail([{ code: e.code, title: 'The Excel file could not be read', message: e.message, fix: 'Open the workbook in Excel, remove any password protection, and use "Save As → Excel Workbook (.xlsx)" or "CSV UTF-8".' }]);
          }
        } else await next();
        book.index = sheetIndex != null ? sheetIndex : pickSheet(book.sheets);
        const sheet = book.sheets[book.index];
        // Excel omits trailing empty cells; pad rows to a common width so they aren't mistaken for broken rows.
        const maxW = sheet.rows.reduce((m, r) => Math.max(m, r.length), 0);
        raw = sheet.rows.map(r => (r.length < maxW ? r.concat(new Array(maxW - r.length).fill('')) : r));
        delim = `Excel sheet "${sheet.name}"`;
        if (book.sheets.length > 1) sourceName = `${file.name} › ${sheet.name}`;
        $('#progressFile').textContent = `${file.name} · sheet "${sheet.name}"${book.sheets.length > 1 ? ` (1 of ${book.sheets.length})` : ''}`;
        await next();
        if (!sheet.filled) return fail([{ code: 'EMPTY_SHEET', title: 'This sheet is empty', message: `Sheet "${sheet.name}" has no cell values.`, fix: book.sheets.length > 1 ? 'Pick another sheet from the list above.' : 'Add data to the sheet, save, and upload again.' }]);
      } else {
        const text = await readText(file);
        await next();
        pre = DL.validator.validateFile(file, text);
        if (pre.length) return fail(pre);
        if (DL.parser.looksLikeDocumentation(text, file.name)) return fail([DOC_ERROR(file.name)]);
        await next();
        delim =DL.parser.detectDelimiter(text);
        raw = DL.parser.parseCSV(text, delim);
      }
      await next();

      const readData = () => DL.cleaner.clean(raw, { overrides: corrections.columns, data: Object.assign({ numbers: answerFor(sourceName, 'numbers'), dates: answerFor(sourceName, 'dates'), repeats: repeatsAnswer() }, corrections.data), delimiter: delim, excel: /^Excel sheet/.test(delim) });
      let ds = readData();
      if (await confirmStep(ds.questions.map(q => ({ ...q, file: sourceName })))) ds = readData();
      noteAnswers(ds, [sourceName]);
      ds = await checkStep(ds, sourceName, () => { const d = readData(); noteAnswers(d, [sourceName]); return d; });
      adjustCtx = { ds, merge: null };
      await next();

      const cur = await currencyStep(ds);
      await next();

      const val = DL.validator.validateDataset(ds, raw);
      if (!val.viable) return fail(val.errors, val.checks, { rows: ds.rows.length, cols: ds.columns.length });
      currencyChecks(val, cur);
      await next();

      const A = AN.analyze(ds, val);
      ds._analysis = A;
      await next();

      const meta = { fileName: sourceName, size: file.size, rawLines: raw.length, rawCols: raw.reduce((m, r) => Math.max(m, r.length), 0), delimiter: delim, corrections: correctionsCopy(), currency: currencyMeta(cur) };
      current = { ds, A, meta };
      setStep(step, 'done');
      await tick();
      showResults();
    } catch (e) {
      console.error(e);
      fail([{ code: 'UNEXPECTED', title: 'The file could not be processed', message: e.message || String(e), fix: 'Check the file opens correctly in a spreadsheet app and is saved as CSV or .xlsx, then try again.' }]);
    }
  }

  // ---------- several files → one merged table ----------
  let currentFiles = [];
  const fileKey = f => `${f.name}|${f.size}|${f.lastModified}`;

  function handleFiles(list, append) {
    if (!append) resetCorrections();
    let files = [...list];
    if (append) {
      const have = new Set(currentFiles.map(fileKey));
      files = currentFiles.concat(files.filter(f => !have.has(fileKey(f))));
      if (repeatsAnswer()) delete corrections.answers['*checks'].repeats;   // the new files may bring repeats of their own
    }
    if (files.length === 1) return run(files[0]);
    return runMany(files);
  }

  const MERGE_STEPS = ['Reading files', 'Checking each file', 'Matching columns & merging files', 'Cleaning & organising data', 'Checking currencies', 'Checking units & scale', 'Validating data viability', 'Analysing trends, segments & anomalies', 'Building report & dashboard'];

  async function runMany(files) {
    currentFiles = files;
    book = null;
    adjustCtx = null;
    show('progress');
    const total = files.reduce((s, f) => s + f.size, 0);
    const label = { name: `${files.length} files: ${files.map(f => f.name).join(', ')}` };
    $('#progressTitle').textContent = `Merging ${files.length} files…`;
    $('#progressFile').textContent = `${files.length} files · ${(total / 1024).toFixed(1)} KB`;
    $('#steps').innerHTML = MERGE_STEPS.map(s => `<li><span class="st"></span>${esc(s)}</li>`).join('');
    let step = 0;
    const next = async () => { setStep(step, 'done'); step++; setStep(step, 'active'); await tick(); };
    const fail = (errors, checks, extra) => {
      setStep(step, 'fail');
      $('#progressTitle').textContent = 'Validation failed';
      setTimeout(() => showError(label, errors, checks, extra), 500);
    };

    try {
      setStep(0, 'active'); await tick();
      const sources = [], skipped = [];
      for (const f of files) {
        $('#progressFile').textContent = `Reading ${f.name}…`;
        const pre = DL.validator.validateFile(f, null);
        if (pre.length) { skipped.push({ name: f.name, reason: pre[0].title }); continue; }
        try {
          if (DL.xlsx.isExcel(f.name)) {
            const wb = await DL.xlsx.read(await f.arrayBuffer());
            const sheet = wb.sheets[pickSheet(wb.sheets)];
            if (!sheet || !sheet.filled) { skipped.push({ name: f.name, reason: 'Every sheet is empty' }); continue; }
            const maxW = sheet.rows.reduce((m, r) => Math.max(m, r.length), 0);
            sources.push({ name: f.name, sheet: wb.sheets.length > 1 ? sheet.name : null, excel: true, raw: sheet.rows.map(r => (r.length < maxW ? r.concat(new Array(maxW - r.length).fill('')) : r)) });
          } else {
            const text = await readText(f);
            const pre2 = DL.validator.validateFile(f, text);
            if (pre2.length) { skipped.push({ name: f.name, reason: pre2[0].title }); continue; }
            if (DL.parser.looksLikeDocumentation(text, f.name)) { skipped.push({ name: f.name, reason: 'looks like documentation, not a table' }); continue; }
            const delimiter = DL.parser.detectDelimiter(text);
            sources.push({ name: f.name, delimiter, raw: DL.parser.parseCSV(text, delimiter) });
          }
        } catch (e) {
          skipped.push({ name: f.name, reason: e.message || String(e) });
        }
      }
      $('#progressFile').textContent = `${files.length} files · ${(total / 1024).toFixed(1)} KB`;
      await next();
      if (!sources.length) {
        return fail([{ code: 'NO_READABLE_FILES', title: 'None of the files could be read', message: skipped.map(s => `${s.name}: ${s.reason}`).join(' · '), fix: 'Upload CSV, TSV or .xlsx files that open correctly in a spreadsheet app.' }]);
      }
      await next();

      const mergeAll = () => DL.merger.merge(sources, { keepAcross: true, mapping: corrections.mapping, data: corrections.data, overrides: corrections.columns, numbers: (corrections.data || {}).numbers, numbersBy: answersBy('numbers'), datesBy: answersBy('dates') });
      let m = mergeAll();
      if (await confirmStep(m.report.questions)) m = mergeAll();
      adjustCtx = { ds: { columns: [], rows: [] }, merge: m.report };
      skipped.forEach(s => {
        m.report.files.push({ label: s.name, name: s.name, sheet: null, rows: 0, cols: 0, included: false, reason: s.reason, matches: [], added: [], mergedRows: 0 });
        m.report.warnings.push(`${s.name} was not merged: ${s.reason}.`);
      });
      const used = m.report.files.filter(f => f.included);
      if (m.raw.length < 2) {
        return fail([{ code: 'MERGE_FAILED', title: 'The files could not be merged', message: m.report.files.map(f => `${f.label}: ${f.reason || 'no usable rows'}`).join(' · '), fix: 'Merge files that describe the same kind of records with mostly the same column headings (e.g. monthly exports of one sales report).' }]);
      }
      if (used.length < 2) m.report.warnings.unshift(`Only ${used[0].label} could be used — the other file(s) did not fit its layout, so nothing was merged.`);
      await next();

      const readMerged = () => {
        const d = DL.cleaner.clean(m.raw, { lineMap: m.lineMap, across: m.across, acrossSure: m.acrossSure, overrides: corrections.columns, excel: true, data: Object.assign({ repeats: repeatsAnswer() }, corrections.data, { numbers: 'us' }) });
        // Points where a file itself was unclear, found while merging.
        d.warnings.unshift(...m.report.checks);
        d.unsure += m.report.checks.length;
        noteAnswers(d, m.report.files.filter(f => f.included).map(f => f.label));
        const srcCol = d.columns.find(c => c.origName === m.report.sourceColumn);
        if (srcCol) { srcCol.source = true; srcCol.type = 'category'; srcCol.role = 'dimension'; }
        return d;
      };
      const ds = await checkStep(readMerged(), used.map(f => f.label).join(' '), readMerged);
      const acrossGone = ds.acrossGone || [];
      m.report.duplicatesAcross = acrossGone.length;
      acrossGone.forEach(i => { const f = m.report.files.find(x => x.label === m.raw[i][m.raw[i].length - 1]); if (f) f.mergedRows--; });
      if (acrossGone.length) m.report.warnings.push(`${acrossGone.length.toLocaleString()} record(s) appeared in more than one file and were counted once.`);
      adjustCtx = { ds, merge: m.report };
      await next();

      const cur = await currencyStep(ds);
      await next();

      const sc = await scaleStep(ds, m.report, cur);
      await next();

      const val = DL.validator.validateDataset(ds, m.raw);
      if (!val.viable) return fail(val.errors, val.checks, { rows: ds.rows.length, cols: ds.columns.length });
      val.warnings.unshift(...m.report.warnings);
      currencyChecks(val, cur);
      scaleChecks(val, sc);
      await next();

      const A = AN.analyze(ds, val);
      ds._analysis = A;
      await next();

      const meta = {
        fileName: used.length === 1 ? used[0].label : `Merged data (${used.length} files)`,
        size: total, rawLines: m.raw.length, rawCols: m.raw[0].length,
        delimiter: `Merged from ${used.length} of ${files.length} files`,
        files: m.report.files.map(f => f.label), merge: m.report, corrections: correctionsCopy(), currency: currencyMeta(cur), scale: scaleMeta(sc)
      };
      current = { ds, A, meta };
      setStep(step, 'done');
      await tick();
      showResults();
    } catch (e) {
      console.error(e);
      fail([{ code: 'UNEXPECTED', title: 'The files could not be merged', message: e.message || String(e), fix: 'Check each file opens correctly in a spreadsheet app, then try again.' }]);
    }
  }

  function showError(file, errors, checks, extra) {
    show('error');
    $('#errorFile').innerHTML = `${esc(file.name)}${extra ? ` · ${extra.rows} usable row(s), ${extra.cols} column(s) after cleaning` : ''} ${sheetPicker()}`;
    bindSheetPicker();
    $('#errorList').innerHTML = errors.map(e => `<div class="err-item"><b>${esc(e.title)}</b><div>${esc(e.message)}</div><div class="fix">${esc(e.fix)}</div></div>`).join('');
    $('#errorChecks').innerHTML = checks ? `<h3 style="margin:20px 0 8px;font-size:14px">All validation checks</h3>${checksHTML(checks)}` : '';
    // Offer manual corrections when the data was read but may have been misinterpreted.
    const canAdjust = !!adjustCtx && (adjustCtx.ds.columns.length > 0 || !!(adjustCtx.merge && adjustCtx.merge.files.some(f => f.headers)));
    const n = DL.adjust.count(corrections);
    $('#adjustErrBtn').classList.toggle('hidden', !canAdjust);
    $('#undoErrBtn').classList.toggle('hidden', !n);
    $('#adjustHint').classList.toggle('hidden', !canAdjust);
    $('#retryBtn').classList.toggle('primary', !canAdjust);
    $('#adjustHint').textContent = n
      ? `${n} correction${n > 1 ? 's' : ''} of yours ${n > 1 ? 'are' : 'is'} applied — they may be the cause. Adjust them, or undo them to go back to automatic detection.`
      : 'If a column was read wrongly (for example numbers treated as text, or the wrong files matched), use Adjust columns to correct it.';
  }

  function checksHTML(checks) {
    return `<ul class="checks">${checks.map(c => `<li><span class="ck ${c.level}">${c.ok ? '✓' : c.level === 'error' ? '✕' : '!'}</span><div><b>${esc(c.label)}</b><div class="muted small">${esc(c.detail)}</div></div></li>`).join('')}</ul>`;
  }

  // ---------- results ----------
  function showResults() {
    const { ds, A, meta } = current;
    show('results');
    $('#resTitle').textContent = meta.fileName;
    const sc = A.validation.score;
    const badges = [
      `<span class="badge good">✓ Viable for reporting</span>`,
      `<span class="badge ${sc >= 80 ? 'good' : sc >= 60 ? 'warn' : 'bad'}">Quality ${sc}/100</span>`,
      `<span class="badge">${A.n.toLocaleString()} records</span>`,
      `<span class="badge">${ds.columns.length} columns</span>`
    ];
    if (A.time) badges.push(`<span class="badge">${esc(V.fmtDate(A.time.minT, A.time.unit))} → ${esc(V.fmtDate(A.time.maxT, A.time.unit))}</span>`);
    if (A.anomalies.total) badges.push(`<span class="badge bad">${A.anomalies.total} anomalies</span>`);
    if (meta.merge) {
      const inc = meta.merge.files.filter(f => f.included && !f.lookup), look = meta.merge.files.filter(f => f.lookup).length;
      badges.unshift(`<span class="badge" title="${esc(meta.merge.files.filter(f => f.included).map(f => f.label).join(', '))}">⧉ ${inc.length} file${inc.length === 1 ? '' : 's'} merged${look ? ` + ${look} lookup` : ''}${meta.merge.files.some(f => !f.included) ? ` · ${meta.merge.files.filter(f => !f.included).length} skipped` : ''}</span>`);
    }
    const mc = meta.currency || {};
    $('#currencyBtn').textContent = `💱 Currency${mc.target || mc.main ? ': ' + (mc.target || mc.main) : ''}`;
    if (mc.converted) badges.push(`<span class="badge" title="${esc(mc.rates || '')}">💱 Amounts in ${esc(DL.currency.label(mc.target))}</span>`);
    else if (mc.mixed) badges.push(`<span class="badge bad" title="Totals add different currencies together — use the Currency button to convert">Mixed currencies</span>`);
    const sm = meta.scale;
    $('#scaleBtn').classList.toggle('hidden', !(sm && sm.found));
    if (sm && sm.kept.length) badges.push(`<span class="badge bad" title="${esc(sm.kept.join(', '))} — use the Units button to fix">Units / scale mismatch</span>`);
    else if (sm && sm.applied.length) badges.push(`<span class="badge" title="${esc(sm.applied.join('; '))}">📏 ${sm.applied.length} column${sm.applied.length > 1 ? 's' : ''} rescaled</span>`);
    const nc = DL.adjust.count(meta.corrections);
    if (nc) badges.push(`<span class="badge warn" title="Columns adjusted by you — see Validation &amp; cleaning">✎ ${nc} correction${nc > 1 ? 's' : ''}</span>`);
    $('#resMeta').innerHTML = sheetPicker() + badges.join('');
    bindSheetPicker();
    const w = A.validation.warnings;
    // Columns still carrying generated names ("Column 1"…) because the file had no header row.
    const unnamed = ds.columns.filter(c => !c.source && /^Column \d+$/.test(c.name));
    const nameHint = unnamed.length ? `<div class="banner info"><span class="ico">✎</span><div><b>${unnamed.length === ds.columns.filter(c => !c.source).length ? 'This file has no header row' : 'Some columns had no heading'}</b>, so ${unnamed.length === 1 ? 'one column was' : `${unnamed.length} columns were`} named automatically (${esc(unnamed.slice(0, 4).map(c => c.name).join(', '))}${unnamed.length > 4 ? '…' : ''}). Give ${unnamed.length === 1 ? 'it a real name' : 'them real names'} so charts and reports read clearly. <button type="button" class="btn small-btn" id="nameColsBtn">✎ Name the columns</button></div></div>` : '';
    $('#warnBanner').innerHTML = nameHint + (w.length ? `<div class="banner"><span class="ico">⚠</span><div><b>Data is viable, with ${w.length} note${w.length > 1 ? 's' : ''}:</b><ul>${w.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${w.some(x => /under Adjust columns/.test(x)) ? '<button type="button" class="btn small-btn" id="warnAdjustBtn">✎ Adjust columns</button>' : ''}</div></div>` : '');
    const wab = $('#warnAdjustBtn');
    if (wab) wab.addEventListener('click', () => openAdjust());
    const ncb = $('#nameColsBtn');
    if (ncb) ncb.addEventListener('click', openAdjust);

    rendered = {};
    Object.keys(reportCache).forEach(k => delete reportCache[k]);
    selectTab('dashboard');
  }

  let rendered = {};
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => selectTab(t.dataset.tab)));
  // Two report styles share the same analysis: a plain-language business report and the detailed technical one.
  let reportType = store.get('datalens.reportType', 'business');
  const reportCache = {};
  function showReport(type) {
    reportType = type;
    store.set('datalens.reportType', type);
    document.querySelectorAll('[data-rt]').forEach(b => { b.classList.toggle('active', b.dataset.rt === type); b.setAttribute('aria-selected', b.dataset.rt === type); });
    const { ds, A, meta } = current;
    if (!reportCache[type]) reportCache[type] = type === 'business' ? DL.narrative.build(ds, A, meta) : DL.report.build(ds, A, meta);
    const body = $('#reportBody');
    body.className = 'report' + (type === 'business' ? ' narrative' : '');
    body.innerHTML = reportCache[type];
    $('#reportDesc').textContent = type === 'business'
      ? 'Written in plain language for managers and stakeholders: key findings, numbered figures, issues and recommendations.'
      : 'Full detail for analysts: validation checks, cleaning log, statistics, trend tables, correlations, every anomaly and column profiles.';
  }

  function selectTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    ['dashboard', 'report', 'data', 'quality'].forEach(v => $('#view-' + v).classList.toggle('hidden', v !== name));
    DL.charts.hideTip();
    const { ds, A, meta } = current;
    if (name === 'dashboard') { if (!rendered.dashboard) { DL.dashboard.render(ds, A, $('#view-dashboard')); rendered.dashboard = true; } else DL.dashboard.refresh(); }
    if (name === 'report' && !rendered.report) {
      $('#view-report').innerHTML = `
        <div class="report-actions">
          <div class="seg-toggle" role="tablist" aria-label="Report type">
            <button data-rt="business" role="tab">Business report</button>
            <button data-rt="technical" role="tab">Technical report</button>
          </div>
          <span style="flex:1"></span>
          <button class="btn primary" id="dlReport">Download this report</button><button class="btn" id="printReport">Print / Save as PDF</button>
          <button class="btn" id="dlCsv">Cleaned CSV</button><button class="btn" id="dlJson">JSON summary</button>
        </div>
        <p class="report-desc" id="reportDesc"></p>
        <article class="report" id="reportBody"></article>`;
      document.querySelectorAll('[data-rt]').forEach(b => b.addEventListener('click', () => showReport(b.dataset.rt)));
      $('#dlReport').addEventListener('click', downloadReport);
      $('#printReport').addEventListener('click', () => window.print());
      $('#dlCsv').addEventListener('click', downloadCSV);
      $('#dlJson').addEventListener('click', downloadJSON);
      showReport(reportType);
      rendered.report = true;
    }
    if (name === 'data' && !rendered.data) { renderData(); rendered.data = true; }
    if (name === 'quality' && !rendered.quality) { renderQuality(); rendered.quality = true; }
  }

  // ---------- cleaned data table ----------
  function renderData() {
    const { ds, A } = current;
    const flagged = new Set(A.anomalies.items.map(a => a.row + ':' + a.col));
    const st = { page: 0, q: '', size: 100 };
    $('#view-data').innerHTML = `<div class="controls"><div class="control grow"><label for="dSearch">Search rows</label><input id="dSearch" type="search" placeholder="Type to filter…"></div><div class="control" style="min-width:auto"><label>&nbsp;</label><button class="btn" id="dDl">Download cleaned CSV</button></div></div>
      <div class="table-wrap" id="dTable"></div><div class="pager"><span class="muted small" id="dInfo"></span><div class="pager-nav"><button class="btn" id="dFirst" title="First page">« First</button><button class="btn" id="dPrev">← Prev</button><label class="pager-go" for="dPage">Page <input id="dPage" type="number" min="1" step="1" inputmode="numeric" aria-label="Go to page"> of <span id="dPages">1</span></label><button class="btn" id="dNext">Next →</button><button class="btn" id="dLast" title="Last page">Last »</button></div></div>`;
    const typeBadge = c => `<span class="badge ${c.type === 'number' ? 'type-number' : ''}" style="font-size:10px;padding:0 6px;margin-left:4px">${c.role === 'id' ? 'id' : c.type}</span>`;
    const draw = () => {
      const q = st.q.toLowerCase();
      const idx = [];
      ds.rows.forEach((r, i) => { if (!q || r.some((v, ci) => v != null && F.value(v, ds.columns[ci]).toLowerCase().includes(q))) idx.push(i); });
      const pages = Math.max(1, Math.ceil(idx.length / st.size));
      st.page = Math.min(st.page, pages - 1);
      const slice = idx.slice(st.page * st.size, (st.page + 1) * st.size);
      $('#dTable').innerHTML = `<table><thead><tr><th class="n">Line</th>${ds.columns.map(c => `<th${c.type === 'number' ? ' class="n"' : ''}>${esc(c.name)}${typeBadge(c)}</th>`).join('')}</tr></thead><tbody>${slice.map(i => `<tr data-row="${i}"><td class="n muted">${ds.sourceRows[i]}</td>${ds.rows[i].map((v, ci) => {
        const c = ds.columns[ci], f = flagged.has(i + ':' + ci);
        return `<td data-col="${ci}" class="${c.type === 'number' ? 'n' : ''}${v == null ? ' null' : ''}"${f ? ' style="background:var(--bad-soft);font-weight:600" title="Flagged as anomaly"' : ''}>${v == null ? 'empty' : esc(c.type === 'number' ? (c.role === 'id' ? String(v) : v.toLocaleString(undefined, { maximumFractionDigits: 6 }) + (c.percent ? '%' : '')) : F.value(v, c))}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table>`;
      $('#dInfo').textContent = `${idx.length.toLocaleString()} row(s)${q ? ' matching' : ''} · ${st.size} per page · anomalies highlighted in red`;
      st.pages = pages;
      $('#dPrev').disabled = $('#dFirst').disabled = st.page === 0;
      $('#dNext').disabled = $('#dLast').disabled = st.page >= pages - 1;
      const pg = $('#dPage'); pg.max = pages; pg.value = st.page + 1; pg.disabled = pages === 1;
      $('#dPages').textContent = pages.toLocaleString();
    };
    // Typed page number: applied on Enter or when the box loses focus; out-of-range numbers are clamped.
    const goTo = () => {
      const n = parseInt($('#dPage').value, 10);
      st.page = Number.isFinite(n) ? Math.min(Math.max(n, 1), st.pages) - 1 : st.page;
      draw();
    };
    let t;
    $('#dSearch').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; st.page = 0; draw(); }, 150); });
    $('#dPrev').addEventListener('click', () => { st.page--; draw(); });
    $('#dNext').addEventListener('click', () => { st.page++; draw(); });
    $('#dFirst').addEventListener('click', () => { st.page = 0; draw(); });
    $('#dLast').addEventListener('click', () => { st.page = st.pages - 1; draw(); });
    $('#dPage').addEventListener('change', goTo);
    $('#dPage').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); goTo(); } });
    $('#dDl').addEventListener('click', downloadCSV);
    draw();

    // Jump to one record (used by the dashboard's Anomalies section).
    jumpToRow = (rowIdx, colIdx) => {
      st.q = ''; $('#dSearch').value = '';
      st.page = Math.floor(rowIdx / st.size);
      draw();
      const tr = $(`#dTable tr[data-row="${rowIdx}"]`);
      if (!tr) return;
      $('#dTable').scrollIntoView({ block: 'start' });
      tr.scrollIntoView({ block: 'center' });
      const cell = colIdx != null ? tr.querySelector(`td[data-col="${colIdx}"]`) : null;
      if (cell) cell.scrollIntoView({ block: 'nearest', inline: 'center' });
      tr.classList.remove('flash-row'); void tr.offsetWidth; tr.classList.add('flash-row');
      $('#dInfo').textContent = `Showing line ${ds.sourceRows[rowIdx]} of the original file (highlighted) · flagged values in red`;
    };
  }
  let jumpToRow = null;
  DL.app = {
    showRow(rowIdx, colIdx) {
      selectTab('data');
      if (jumpToRow) jumpToRow(rowIdx, colIdx);
    }
  };

  // ---------- validation & cleaning tab ----------
  function renderQuality() {
    const { ds, A, meta } = current;
    const v = A.validation;
    const tone = v.score >= 80 ? 'good' : v.score >= 60 ? 'warn' : 'bad';
    $('#view-quality').innerHTML = `
      <div class="grid-2">
        <div class="card"><div class="card-head"><h3>Viability</h3></div>
          <div class="score-ring"><div class="big" style="color:var(--${tone})">${v.score}</div><div><b>Data quality score</b><div class="muted small">Out of 100 · based on completeness, structure, duplicates, type consistency and size</div><div style="margin-top:6px"><span class="badge good">✓ Viable — report generated</span></div></div></div>
          <h4 style="margin:16px 0 4px">Checks</h4>${checksHTML(v.checks)}</div>
        <div class="card"><div class="card-head"><h3>Before → after</h3></div>
          ${DL.report.table(['', 'Raw file', 'Cleaned'], [['Lines / records', meta.rawLines.toLocaleString(), A.n.toLocaleString()], ['Columns (widest row)', meta.rawCols.toLocaleString(), ds.columns.length.toLocaleString()], ['Source format', esc(meta.delimiter.length > 1 ? meta.delimiter : meta.delimiter === ' ' ? 'Text, space separated' : `CSV, "${meta.delimiter === '\t' ? 'Tab' : meta.delimiter}" separated`), 'CSV, comma separated'], ['Header row', ds.headerDetected ? 'Detected' : 'Missing (generated)', '✓']], [1, 2])}
          <h4 style="margin:16px 0 4px">Cleaning steps applied</h4>
          ${ds.log.length ? DL.report.table(['Step', 'Affected', 'Detail'], ds.log.map(l => [esc(l.step), l.count == null ? '' : l.count.toLocaleString(), `<span class="muted small" style="white-space:normal">${esc(l.detail)}</span>`]), [1]) : '<p class="muted">The data was already clean.</p>'}</div>
      </div>
      ${meta.merge ? mergeCard(meta.merge) : ''}
      <div class="card"><div class="card-head"><h3>Column profiles</h3><span class="sub">How each column was interpreted</span></div>
        ${DL.report.table(['Column', 'Detected type', 'Role', 'Filled', 'Unique', 'Invalid → blank', 'Merged label variants'], ds.columns.map((c, i) => [`<b>${esc(c.name)}</b>`, c.type + (c.percent ? ' (%)' : '') + (c.dateOrder ? ` (${c.dateOrder === 'dmy' ? 'day-first' : 'month-first'})` : ''), c.role, F.share(1 - A.profiles[i].missingPct), c.unique.toLocaleString(), c.coerced || '—', c.merged || '—']), [3, 4, 5, 6])}</div>`;
  }

  function mergeCard(r) {
    const files = r.files;
    const inc = files.filter(f => f.included && !f.lookup);   // lookup tables add a column but no rows
    const fileRows = files.map(f => [
      `<b>${esc(f.label)}</b>`,
      f.rows.toLocaleString(), f.cols.toLocaleString(), f.lookup ? `${f.lookup.matched.toLocaleString()} matched` : f.included ? f.mergedRows.toLocaleString() : '—',
      f.lookup ? `<span class="badge" title="Used as a lookup table">Lookup</span> <span class="muted small" style="white-space:normal">added "${esc(f.lookup.column)}" by ${esc(f.lookup.key)}</span>` : f.included ? '<span class="badge good">Merged</span>' : `<span class="badge bad">Skipped</span> <span class="muted small" style="white-space:normal">${esc(f.reason)}</span>`,
      `<span class="muted small" style="white-space:normal">${esc([
        ...f.matches.filter(x => x.how !== 'same name').map(x => `${x.from} → ${x.to} (${x.how})`),
        ...(f.added.length ? [`new: ${f.added.join(', ')}`] : [])
      ].join(' · ') || (f.included ? 'Same column names' : ''))}</span>`
    ]);
    const presence = r.columns.map(c => [`<b>${esc(c.name)}</b>`, ...inc.map(f => (c.presentIn[r.files.indexOf(f)] ? '<span style="color:var(--good)">✓</span>' : '<span class="muted">—</span>'))]);
    const conflicts = r.conflicts.length ? `<h4 style="margin:16px 0 4px">Type conflicts</h4>${DL.report.table(['Column', 'Kinds of value per file'], r.conflicts.map(c => [`<b>${esc(c.column)}</b>`, esc(Object.entries(c.kinds).map(([f, k]) => `${k} in ${f}`).join(', '))]))}` : '';
    return `<div class="card"><div class="card-head"><h3>Merged files</h3><span class="sub">${inc.length} of ${files.length} files merged into one schema · ${r.duplicatesAcross.toLocaleString()} cross-file duplicate(s) removed · each record keeps its origin in "${esc(r.sourceColumn)}"</span></div>
      ${DL.report.table(['File', 'Rows read', 'Columns', 'Rows merged', 'Status', 'Column matching'], fileRows, [1, 2, 3])}
      <h4 style="margin:16px 0 4px">Unified schema</h4>
      ${DL.report.table(['Column', ...inc.map(f => f.label)], presence)}
      ${conflicts}</div>`;
  }

  // ---------- downloads ----------
  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  // "Sales.xlsx › Q1" → "Sales - Q1"; strips the extension and characters Windows doesn't allow in file names.
  const base = () => current.meta.fileName.replace(/\.(csv|tsv|txt|xlsx|xlsm)(?= › |$)/i, '').replace(/ › /g, ' - ').replace(/[\\/:*?"<>|]/g, '');
  function downloadCSV() { download(base() + ' - Cleaned Data.csv', '﻿' + DL.cleaner.toCSV(current.ds), 'text/csv;charset=utf-8'); }
  function downloadReport() { download(`${base()} - ${reportType === 'business' ? 'Business' : 'Technical'} Report.html`, DL.report.exportHTML(current.ds, current.A, current.meta, reportType), 'text/html;charset=utf-8'); }
  function downloadJSON() {
    const { ds, A, meta } = current;
    const out = {
      file: meta.fileName, sourceFiles: meta.files, merge: meta.merge, corrections: meta.corrections, currency: meta.currency, unitsAndScale: meta.scale, generated: new Date().toISOString(), records: A.n,
      validation: { viable: A.validation.viable, score: A.validation.score, warnings: A.validation.warnings, checks: A.validation.checks },
      cleaning: ds.log,
      columns: ds.columns.map((c, i) => ({ name: c.name, type: c.type, role: c.role, missing: c.missing, unique: c.unique, stats: A.profiles[i].stats })),
      trends: A.time ? A.time.metrics.map(m => ({ metric: m.name, aggregation: m.agg, granularity: A.time.gran, growth: m.growth && { trendChange: m.growth.trendChange, halfChange: m.growth.halfChange, lastChange: m.growth.lastChange, direction: m.growth.direction, r2: m.growth.r2 }, series: m.series.map(p => ({ period: p.label, value: p.value, ...(p.partial ? { partial: true } : {}) })) })) : null,
      segments: A.segments.map(s => ({ by: s.name, groups: s.groups })),
      correlations: A.correlations,
      anomalies: A.anomalies.items.map(a => ({ ...(meta.merge ? { file: ds.rows[a.row][ds.columns.findIndex(c => c.source)] } : {}), line: ds.sourceRows[a.row], column: a.column, value: a.value, typical: a.typical, kind: a.kind })),
      insights: A.insights
    };
    download(base() + ' - Summary.json', JSON.stringify(out, null, 2), 'application/json');
  }
  $('#dlCsvTop').addEventListener('click', downloadCSV);
  const addInput = $('#addInput');
  $('#addFilesBtn').addEventListener('click', () => addInput.click());
  addInput.addEventListener('change', () => { if (addInput.files.length) handleFiles(addInput.files, true); addInput.value = ''; });
  $('#dlReportTop').addEventListener('click', downloadReport);

  // Earlier versions kept a list of past analyses in the browser; clear it.
  try { localStorage.removeItem('datalens.history'); } catch { /* private mode etc. */ }

  show('upload');
})(window.DL);

/* Data Lens — viability checks. Errors stop the pipeline; warnings are reported but analysis continues. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';

  const MAX_BYTES = 150 * 1024 * 1024;
  const MIN_ROWS = 5;

  /** Checks on the file itself, before parsing. */
  function validateFile(file, text) {
    const errors = [];
    const name = (file && file.name) || 'data';
    if (file && file.size === 0) errors.push(err('EMPTY_FILE', 'The file is empty', `"${name}" contains no data.`, 'Export the data again and make sure the file was saved with content.'));
    if (file && file.size > MAX_BYTES) errors.push(err('TOO_LARGE', 'File too large', `"${name}" is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${MAX_BYTES / 1048576} MB.`, 'Split the file into smaller parts or filter it before uploading.'));
    if (file && /\.(xls|ods|numbers)$/i.test(name)) errors.push(err('OLD_FORMAT', 'Spreadsheet format not supported', `"${name}" is an older or non-Excel spreadsheet format (.xls / .ods / .numbers).`, 'Open it and use "Save As → Excel Workbook (.xlsx)" or "CSV UTF-8", then upload that file.'));
    else if (file && !/\.(csv|tsv|txt|xlsx|xlsm)$/i.test(name)) errors.push(err('WRONG_TYPE', 'Unsupported file type', `"${name}" is not a CSV or Excel file.`, 'Upload a .csv, .tsv, .txt, .xlsx or .xlsm file. From most apps: File → Save As → CSV or Excel Workbook.'));
    if (text != null && !errors.length) {
      if (!text.trim()) errors.push(err('EMPTY_FILE', 'The file is empty', 'The file contains only whitespace.', 'Check that the export finished correctly.'));
      else if (DL.parser.binaryRatio(text) > 0.02) errors.push(err('BINARY', 'File is not readable text', 'The file looks like a binary format (for example .xlsx renamed to .csv) or uses an unsupported encoding.', 'Open it in Excel / Sheets and use "Save As → CSV UTF-8".'));
    }
    return errors;
  }

  /** Checks on the parsed + cleaned dataset. Returns {viable, errors, warnings, score, checks}. */
  function validateDataset(ds, rawRows) {
    const errors = [], warnings = [], checks = [];
    const n = ds.rows.length, cols = ds.columns;
    const check = (label, ok, detail, level) => checks.push({ label, ok, detail, level: ok ? 'pass' : level });

    // Structure
    const widths = rawRows.filter(r => r.some(c => String(c).trim())).map(r => r.length);
    const singleCol = widths.length && widths.every(w => w <= 1);
    check('Tabular structure', !singleCol, singleCol ? 'Only one field per line — no delimiter detected' : `${cols.length} columns detected`, 'error');
    if (singleCol) errors.push(err('NO_STRUCTURE', 'No table structure found', 'Every line contains a single field, so the file has no columns to analyse.', 'Make sure values are separated by commas, semicolons, tabs or pipes.'));

    const malformedShare = ds.rawCount ? ds.malformed / ds.rawCount : 0;
    check('Consistent row lengths', malformedShare <= 0.3, `${ds.malformed} row(s) had the wrong number of fields`, malformedShare > 0.3 ? 'error' : 'warn');
    if (malformedShare > 0.3) errors.push(err('RAGGED', 'Rows are badly misaligned', `${Math.round(malformedShare * 100)}% of rows have a different number of fields than the header, so values can't be matched to columns reliably.`, 'Check for unquoted commas inside text fields, or a mixed delimiter.'));
    else if (ds.malformed > 0) warnings.push(`${ds.malformed} row(s) had missing or extra fields and were repaired.`);

    // Volume
    check('Enough records', n >= MIN_ROWS, `${n} usable row(s) after cleaning (minimum ${MIN_ROWS})`, 'error');
    if (!singleCol && n < MIN_ROWS) errors.push(err('TOO_FEW_ROWS', 'Not enough data', `Only ${n} usable row(s) remain after cleaning. At least ${MIN_ROWS} are needed for a meaningful report.`, 'Upload a larger extract, or check that the data rows were not all blank or duplicates.'));
    else if (n < 30) warnings.push(`Small sample (${n} rows): statistics and trends may not be reliable.`);

    // Measures
    const measures = cols.filter(c => c.type === 'number' && c.role === 'measure');
    check('Numeric measures present', measures.length > 0, measures.length ? measures.map(c => c.name).join(', ') : 'No numeric columns (other than IDs) found', 'error');
    // An ID column plus one text column (e.g. hostid → hostname) is a lookup table, not data to analyse on its own.
    const lookupLike = cols.length === 2 && cols.some(c => c.role === 'id') && cols.some(c => c.type === 'text' || c.type === 'category');
    if (!singleCol && n >= MIN_ROWS && !measures.length && lookupLike) errors.push(err('NO_MEASURES', 'This looks like a lookup table', `It holds only an ID column (${cols.find(c => c.role === 'id').name}) and a name or label for each ID (${cols.find(c => c.role !== 'id').name}), so there are no figures to analyse on their own.`, 'Open it together with the data file that uses these IDs (select both files at once). Data Lens will then add the names to that file\'s rows.'));
    else if (!singleCol && n >= MIN_ROWS && !measures.length) errors.push(err('NO_MEASURES', 'No numeric data to analyse','None of the columns contain numbers that can be measured (sales, amounts, counts, scores…). ID-like columns are excluded.', 'Make sure numeric columns contain numbers, not text such as "twelve". Remove unit words mixed into values.'));

    // Completeness
    const full = cols.filter(c => !c.once);          // figures kept on one row per item are blank elsewhere by design
    const cells = n * full.length;
    const missing = full.reduce((s, c) => s + c.missing, 0);
    const missRatio = cells ? missing / cells : 1;
    check('Completeness', missRatio <= 0.6, `${(100 - missRatio * 100).toFixed(1)}% of cells are filled`, missRatio > 0.6 ? 'error' : 'warn');
    if (n >= MIN_ROWS && missRatio > 0.6) errors.push(err('TOO_SPARSE', 'Too much data is missing', `${Math.round(missRatio * 100)}% of all cells are empty, so any report would be misleading.`, 'Fill in the missing values at the source, or remove mostly-empty columns before uploading.'));
    full.forEach(c => { if (n && c.missing / n > 0.4 && c.missing < n) warnings.push(`"${c.name}" is ${Math.round(c.missing / n * 100)}% empty.`); });

    const usableMeasures = measures.filter(c => n - c.missing >= MIN_ROWS);
    if (measures.length && !usableMeasures.length && n >= MIN_ROWS) errors.push(err('MEASURES_EMPTY', 'Numeric columns are mostly empty', `Numeric columns exist but none has at least ${MIN_ROWS} values.`, 'Check that numbers were exported and not replaced by placeholders.'));
    const constant = usableMeasures.filter(c => c.unique <= 1);
    if (usableMeasures.length && constant.length === usableMeasures.length) warnings.push('Every numeric column holds a single repeated value — there is no variation to analyse.');

    // Type quality
    const coerced = cols.reduce((s, c) => s + c.coerced, 0);
    const coercedShare = cells ? coerced / cells : 0;
    check('Values match column types', coercedShare < 0.05, `${coerced} value(s) didn't fit their column's type`, 'warn');
    if (coerced) warnings.push(`${coerced} value(s) did not match their column type and were treated as missing.`);

    // Time dimension
    const dates = cols.filter(c => c.type === 'date');
    check('Date column for trends', dates.length > 0, dates.length ? dates.map(c => c.name).join(', ') : 'No date column — trend and growth analysis will be skipped', 'warn');
    if (!dates.length) warnings.push('No date column found — growth and trend tracking is not available for this file.');

    // Duplicates
    const dupShare = (ds.duplicates || 0) / Math.max(1, n + (ds.duplicates || 0));
    check('Duplicate records', dupShare < 0.1, `${ds.duplicates || 0} duplicate row(s) removed`, 'warn');
    if (dupShare >= 0.1) warnings.push(`${Math.round(dupShare * 100)}% of records were exact duplicates — check how the data was exported.`);

    // Points where the file itself was unclear (see cleaner.js)
    if (ds.notes) warnings.push(...ds.notes);
    if (ds.warnings && ds.warnings.length) warnings.unshift(...ds.warnings);
    if (ds.repeats) check('Repeated rows', false, `${ds.repeats} identical row(s) kept, as they may be genuine`, 'warn');
    if (ds.unsure) check('Numbers and dates are clear', false, `${ds.unsure} column(s) could be read in more than one way`, 'warn');

    // Quality score (0–100)
    let score = 100;
    score -= Math.min(35, missRatio * 70);
    score -= Math.min(15, malformedShare * 50);
    score -= Math.min(15, dupShare * 60);
    score -= Math.min(15, coercedShare * 150);
    score -= Math.min(20, (ds.unsure || 0) * 10);
    if (!dates.length) score -= 5;
    if (n < 30) score -= 10;
    if (errors.length) score = Math.min(score, 30);
    score = Math.max(0, Math.round(score));

    return { viable: errors.length === 0, errors, warnings, checks, score, missingRatio: missRatio };
  }

  function err(code, title, message, fix) { return { code, title, message, fix }; }

  DL.validator = { validateFile, validateDataset };
})(window.DL);

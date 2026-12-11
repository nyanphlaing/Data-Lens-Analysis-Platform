#!/usr/bin/env node
/*
 * Data Lens — sample-data regression check (developer tool, not part of the app).
 *
 * Loads the app's own scripts into Node and runs every file in "Sample Data" through
 * read → parse → clean → validate, plus every "open together" folder through merge → clean → validate.
 *
 *   node tests/regression.js                 compare against tests/baseline.json (exit 1 on any difference)
 *   node tests/regression.js --update        write the current results to tests/baseline.json
 *   node tests/regression.js --print         print the current results as JSON
 *   node tests/regression.js <file-or-folder> ...   also run extra paths (not stored in the baseline)
 *
 * Needs Node 18+ (for DecompressionStream / TextDecoder used by the Excel reader).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = path.join(ROOT, 'App Files', 'Scripts');
const SAMPLES = path.join(ROOT, 'Sample Data');
const BASELINE = path.join(__dirname, 'baseline.json');

global.window = global;
if (typeof DOMParser === 'undefined') global.DOMParser = MiniDOMParser();
for (const f of ['parser.js', 'xlsx.js', 'cleaner.js', 'merge.js', 'validator.js']) {
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(path.join(SCRIPTS, f), 'utf8'));
}
const DL = global.DL;

/** Same decoding as app.js readText(). */
function readText(buf) {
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

function pickSheet(sheets) {
  let best = 0;
  sheets.forEach((s, i) => { const b = sheets[best]; if ((s.hidden ? 0 : s.filled) > (b.hidden ? 0 : b.filled)) best = i; });
  return best;
}

/** Read one file the way the app does. Returns {raw, delimiter} or {error}. */
async function load(file) {
  const buf = fs.readFileSync(file);
  const name = path.basename(file);
  const fileLike = { name, size: buf.length };
  const pre = DL.validator.validateFile(fileLike, null);
  if (pre.length) return { error: pre[0].code };
  if (DL.xlsx.isExcel(name)) {
    const wb = await DL.xlsx.read(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const sheet = wb.sheets[pickSheet(wb.sheets)];
    const maxW = sheet.rows.reduce((m, r) => Math.max(m, r.length), 0);
    return { raw: sheet.rows.map(r => (r.length < maxW ? r.concat(new Array(maxW - r.length).fill('')) : r)), delimiter: `excel:${sheet.name}`, sheet: sheet.name };
  }
  const text = readText(buf);
  const pre2 = DL.validator.validateFile(fileLike, text);
  if (pre2.length) return { error: pre2[0].code };
  if (DL.parser.looksLikeDocumentation(text, name)) return { error: 'DOCUMENTATION' };   // app.js does the same
  const delimiter = DL.parser.detectDelimiter(text);
  return { raw: DL.parser.parseCSV(text, delimiter), delimiter, text };
}

const roles = ds => ds.columns.map(c => `${c.name}:${c.type}/${c.role}`).join(' | ');

async function runFile(file) {
  const r = await load(file);
  if (r.error) return { fileError: r.error };
  const ds = DL.cleaner.clean(r.raw, { delimiter: r.delimiter, excel: /^excel:/.test(r.delimiter) });
  const val = DL.validator.validateDataset(ds, r.raw);
  return {
    delimiter: r.delimiter === '\t' ? 'TAB' : r.delimiter,
    rawRows: r.raw.length, rows: ds.rows.length, cols: ds.columns.length,
    header: !!ds.headerDetected, viable: val.viable, score: val.score,
    errors: val.errors.map(e => e.code).join(','), columns: roles(ds)
  };
}

async function runGroup(files) {
  const sources = [], skipped = [];
  for (const f of files) {
    const r = await load(f);
    if (r.error) { skipped.push(`${path.basename(f)}:${r.error}`); continue; }
    sources.push({ name: path.basename(f), raw: r.raw, text: r.text, delimiter: r.delimiter, excel: /^excel:/.test(r.delimiter) });
  }
  const m = DL.merger.merge(sources, {});
  const out = {
    files: m.report.files.map(f => `${f.label}:${f.included ? 'in' : 'out'}${f.reason ? ` (${f.reason})` : ''}`).join(' | '),
    skippedBeforeMerge: skipped.join(' | '), mergedRows: m.raw.length
  };
  if (m.raw.length < 2) return Object.assign(out, { viable: false, errors: 'MERGE_FAILED' });
  const ds = DL.cleaner.clean(m.raw, { lineMap: m.lineMap, excel: true, data: { numbers: 'us' } });
  const srcCol = ds.columns.find(c => c.origName === m.report.sourceColumn);
  if (srcCol) { srcCol.source = true; srcCol.type = 'category'; srcCol.role = 'dimension'; }
  const val = DL.validator.validateDataset(ds, m.raw);
  return Object.assign(out, { rows: ds.rows.length, cols: ds.columns.length, viable: val.viable, score: val.score, errors: val.errors.map(e => e.code).join(','), columns: roles(ds) });
}

const DATA_EXT = /\.(csv|tsv|txt|xlsx|xlsm)$/i;
function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p) : (DATA_EXT.test(e.name) ? [p] : []);
  }).sort();
}
/** Folders whose files are meant to be opened together, plus the top-level "Merge N" set. */
function listGroups() {
  const groups = {};
  const top = fs.readdirSync(SAMPLES).filter(n => /^Merge \d/.test(n)).sort().map(n => path.join(SAMPLES, n));
  if (top.length) groups['Merge 1-4'] = top;
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    if (!e.isDirectory()) return;
    const p = path.join(dir, e.name);
    const files = fs.readdirSync(p).filter(n => DATA_EXT.test(n)).sort().map(n => path.join(p, n));
    if (files.length > 1 && !fs.readdirSync(p, { withFileTypes: true }).some(x => x.isDirectory())) groups[path.relative(SAMPLES, p)] = files;
    walk(p);
  });
  walk(SAMPLES);
  return groups;
}

async function collect() {
  const res = { files: {}, groups: {}, builtIn: {} };
  for (const f of listFiles(SAMPLES)) res.files[path.relative(SAMPLES, f)] = await runFile(f);
  for (const [k, files] of Object.entries(listGroups())) res.groups[k] = await runGroup(files);
  return res;
}

async function main() {
  const args = process.argv.slice(2);
  const extra = args.filter(a => !a.startsWith('--'));
  if (extra.length) {
    for (const p of extra) {
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        const files = fs.readdirSync(p).filter(n => DATA_EXT.test(n)).sort().map(n => path.join(p, n));
        console.log(`\n== GROUP ${p}`); console.log(JSON.stringify(await runGroup(files), null, 1));
        for (const f of files) { console.log(`\n-- ${path.basename(f)}`); console.log(JSON.stringify(await runFile(f), null, 1)); }
      } else { console.log(`\n-- ${p}`); console.log(JSON.stringify(await runFile(p), null, 1)); }
    }
    return;
  }
  const now = await collect();
  if (args.includes('--print')) return console.log(JSON.stringify(now, null, 1));
  if (args.includes('--update')) { fs.writeFileSync(BASELINE, JSON.stringify(now, null, 1) + '\n'); return console.log(`Baseline written: ${Object.keys(now.files).length} files, ${Object.keys(now.groups).length} groups.`); }
  if (!fs.existsSync(BASELINE)) { console.error('No baseline yet. Run with --update first.'); process.exit(2); }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  let diffs = 0, same = 0;
  for (const sec of ['files', 'groups']) {
    const keys = new Set([...Object.keys(base[sec] || {}), ...Object.keys(now[sec])]);
    for (const k of [...keys].sort()) {
      const a = (base[sec] || {})[k], b = now[sec][k];
      if (JSON.stringify(a) === JSON.stringify(b)) { same++; continue; }
      diffs++;
      console.log(`\nDIFF ${sec}: ${k}`);
      if (!a || !b) { console.log(a ? '  removed' : '  new'); continue; }
      for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (JSON.stringify(a[f]) !== JSON.stringify(b[f])) console.log(`  ${f}:\n    before: ${JSON.stringify(a[f])}\n    after:  ${JSON.stringify(b[f])}`);
      }
    }
  }
  console.log(`\n${same} identical, ${diffs} different.`);
  process.exit(diffs ? 1 : 0);
}

/**
 * Just enough of DOMParser for xlsx.js in Node: elements, attributes, text, namespaces ignored.
 * (Browsers have the real one; this is only for the test harness.)
 */
function MiniDOMParser() {
  const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const unesc = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m));
  const local = n => n.includes(':') ? n.split(':').pop() : n;
  class Text { constructor(t, p) { this.parentNode = p; this.text = t; this.localName = null; } get textContent() { return this.text; } }
  class El {
    constructor(name, attrs, p) { this.nodeName = name; this.localName = local(name); this.attrs = attrs; this.parentNode = p; this.childNodes = []; }
    get attributes() { return Object.entries(this.attrs).map(([k, v]) => ({ name: k, localName: local(k), value: v })); }
    hasAttribute(n) { return n in this.attrs; }
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
    get textContent() { return this.childNodes.map(c => c.textContent).join(''); }
    getElementsByTagNameNS(ns, n) { const out = []; const w = e => e.childNodes.forEach(c => { if (c instanceof El) { if (c.localName === n) out.push(c); w(c); } }); w(this); return out; }
    getElementsByTagName(n) { const out = []; const w = e => e.childNodes.forEach(c => { if (c instanceof El) { if (c.nodeName === n) out.push(c); w(c); } }); w(this); return out; }
  }
  return class {
    parseFromString(xml) {
      const doc = new El('#document', {}, null);
      let cur = doc;
      const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!(?:[^>])*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
      let m;
      while ((m = re.exec(xml))) {
        if (m[1] != null) cur.childNodes.push(new Text(m[1], cur));
        else if (m[2]) cur = cur.parentNode || doc;
        else if (m[3]) {
          const attrs = {};
          (m[4] || '').replace(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, a, b) => { attrs[k] = unesc(a != null ? a : b); });
          const el = new El(m[3], attrs, cur);
          cur.childNodes.push(el);
          if (!m[5]) cur = el;
        } else if (m[6] != null) cur.childNodes.push(new Text(unesc(m[6]), cur));
      }
      return doc;
    }
  };
}

main().catch(e => { console.error(e); process.exit(2); });

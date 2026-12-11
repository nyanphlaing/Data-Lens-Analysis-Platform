/* Data Lens — "Adjust" panel: manual corrections when automatic detection gets a column wrong.
   Per column: use as measure / date / category / text / ID, exclude it, fix the date order, rename it.
   For merged data: choose which column each file's column goes into, or ignore it.
   Corrections are applied by re-running the whole pipeline from the original files. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = DL.util.esc;
  const V = DL.values;

  const GEN_RE = /^Column \d+$/;   // names generated for a file with no header row
  const USES = [
    ['auto', 'Automatic'],
    ['measure', 'Measure — number to total / average'],
    ['sum', 'Measure — always add up (total)'],
    ['mean', 'Measure — always average'],
    ['date', 'Date'],
    ['category', 'Category — group & filter by it'],
    ['text', 'Text — notes, descriptions'],
    ['id', 'ID — keep, but don\'t analyse'],
    ['exclude', 'Exclude this column']
  ];

  const DATA_OPTS = [
    ['numbers', 'Number style', 'How thousands and decimals are written in the file', [['us', '1,250.50 (comma = thousands)'], ['eu', '1.250,50 (dot = thousands)']]],
    ['repeats', 'Identical rows', 'Automatic follows the choice you made before analysing', [['keep', 'Keep them all'], ['remove', 'Remove copies'], ['ask', 'Ask me again']]],
    ['totals', 'Rows labelled "Total"', 'Automatic removes only rows that look like summaries', [['keep', 'Keep them all'], ['remove', 'Remove them all']]],
    ['wide', 'One column per month or year', 'Automatic turns columns such as "Jan 2025" into rows, so trends can be tracked', [['keep', 'Leave as columns']]]
  ];

  function detected(c) {
    if (c.role === 'id') return 'ID';
    if (c.type === 'date') return c.unit ? `Date (${c.unit})` : `Date (${c.dateOrder === 'dmy' ? 'day-first' : 'month-first'})`;
    if (c.type === 'number') return `Measure${c.percent ? ' (%)' : c.currency ? ` (${c.currency})` : ''}, ${DL.analyzer.aggKind(c) === 'mean' ? 'averaged' : 'added up'}`;
    if (c.type === 'boolean') return 'Yes / no';
    if (c.type === 'category') return 'Category';
    return 'Text';
  }

  function examples(ds, ci) {
    const c = ds.columns[ci], seen = new Set(), out = [];
    for (const r of ds.rows) {
      const v = r[ci];
      if (v == null) continue;
      const s = c.type === 'date' ? V.fmtDate(v, c.unit) : String(v);
      if (seen.has(s)) continue;
      seen.add(s); out.push(s.length > 24 ? s.slice(0, 23) + '…' : s);
      if (out.length === 3) break;
    }
    return out.join(' · ') || '(empty)';
  }

  /**
   * open({ ds, merge, corrections, onApply })
   * ds: the cleaned dataset (columns carry origName); merge: the merge report or null;
   * corrections: { columns: {[origName]: {use, dateOrder, rename}}, mapping: {[file]: {[column]: target}} }.
   */
  function open({ ds, merge, corrections, onApply }) {
    const dlg = document.getElementById('adjustDlg');
    const cc = corrections.columns || {};
    const rows = ds.columns.map((c, i) => ({ key: c.origName || c.name, name: c.name, det: detected(c), ex: examples(ds, i), isDate: c.type === 'date', source: !!c.source }))
      .filter(r => !r.source);
    // Columns excluded earlier are no longer in the data, but must stay listed so they can be brought back.
    Object.entries(cc).forEach(([k, v]) => { if (v.use === 'exclude' && !rows.some(r => r.key === k)) rows.push({ key: k, name: k, det: 'Excluded', ex: '—', isDate: false }); });

    const colRows = rows.map((r, i) => {
      const o = cc[r.key] || {};
      const use = o.use || 'auto';
      return `<tr data-i="${i}">
        <td><b>${esc(r.key)}</b>${r.name !== r.key ? `<div class="muted small">shown as "${esc(r.name)}"</div>` : GEN_RE.test(r.key) ? '<div class="muted small">No heading in the file — name it under Rename</div>' : ''}</td>
        <td class="muted small">${esc(r.ex)}</td>
        <td><span class="badge">${esc(r.det)}</span></td>
        <td><select class="adj-use" aria-label="Use ${esc(r.key)} as">${USES.map(([v, l]) => `<option value="${v}"${v === use ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
        <td><select class="adj-order" aria-label="Date order for ${esc(r.key)}">
          <option value="auto"${!o.dateOrder || o.dateOrder === 'auto' ? ' selected' : ''}>Auto</option>
          <option value="dmy"${o.dateOrder === 'dmy' ? ' selected' : ''}>Day first (31/12)</option>
          <option value="mdy"${o.dateOrder === 'mdy' ? ' selected' : ''}>Month first (12/31)</option></select></td>
        <td><input class="adj-rename${GEN_RE.test(r.key) && !o.rename ? ' adj-needs-name' : ''}" type="text" placeholder="${GEN_RE.test(r.key) ? 'Type a name, e.g. Host ID' : esc(r.key)}" value="${esc(o.rename || '')}" aria-label="New name for ${esc(r.key)}"></td>
      </tr>`;
    }).join('');

    let mergeHTML = '';
    const files = merge ? merge.files.filter(f => f.headers && f.headers.length) : [];
    if (files.length) {
      const targets = merge.columns.map(c => c.name);
      mergeHTML = `<h3 class="adj-h">Matching columns between files</h3>
        <p class="muted small">Choose where each file's column belongs. A skipped file is merged once you set any of its columns.</p>
        ${files.map((f, fi) => {
          const man = (corrections.mapping || {})[f.label] || {};
          const cur = h => { const m = (f.mapping || []).find(x => x.from === h); return m ? (m.to === '__ignore' ? 'ignored' : m.to) : null; };
          return `<details class="adj-file" data-f="${fi}"${!f.included || Object.keys(man).length ? ' open' : ''}>
            <summary><b>${esc(f.label)}</b> ${f.lookup ? '<span class="badge">Lookup</span>' : f.included ? '<span class="badge good">Merged</span>' : `<span class="badge bad">Skipped</span> <span class="muted small">${esc(f.reason)}</span>`}</summary>
            <table class="adj-table"><thead><tr><th>Column in this file</th><th>Goes into</th></tr></thead><tbody>
            ${f.headers.map((h, hi) => {
              const v = man[h] || '';
              const now = cur(h);
              return `<tr data-h="${hi}"><td>${esc(h)}</td><td><select class="adj-map" aria-label="Where ${esc(h)} goes">
                <option value=""${!v ? ' selected' : ''}>Automatic${f.included ? ` (now: ${esc(now || 'not used')})` : ''}</option>
                ${targets.map(t => `<option value="${esc(t)}"${v === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}
                <option value="__new"${v === '__new' ? ' selected' : ''}>A new column of its own</option>
                <option value="__ignore"${v === '__ignore' ? ' selected' : ''}>Ignore this column</option>
              </select></td></tr>`;
            }).join('')}</tbody></table></details>`;
        }).join('')}`;
    }

    dlg.innerHTML = `<form method="dialog" class="adj">
      <div class="adj-head"><div><h2>Adjust columns</h2><p class="muted small">Correct anything that was detected wrongly. The data is then cleaned and analysed again from the original file${files.length ? 's' : ''}.</p></div>
        <button class="btn ghost" value="cancel" aria-label="Close">✕</button></div>
      <div class="adj-body">
        <h3 class="adj-h">Columns</h3>
        ${rows.some(r => GEN_RE.test(r.key)) ? '<p class="banner info small" style="margin:0 0 10px"><span class="ico">✎</span><span>Columns named <b>Column 1, Column 2…</b> had no heading in the file. Type a real name in the <b>Rename</b> box and it is used everywhere: dashboard, reports and downloads.</span></p>' : ''}
        <div class="table-wrap"><table class="adj-table"><thead><tr><th>Column</th><th>Example values</th><th>Detected as</th><th>Use as</th><th>Date order</th><th>Rename</th></tr></thead><tbody>${colRows}</tbody></table></div>
        ${mergeHTML}
        <h3 class="adj-h">Reading the data</h3>
        <table class="adj-table adj-data"><tbody>${DATA_OPTS.map(([k, l, hint, opts]) => `<tr><td><b>${l}</b><div class="muted small">${hint}</div></td><td><select data-k="${k}" aria-label="${l}"><option value="">Automatic</option>${opts.map(([v, t]) => `<option value="${v}"${(corrections.data || {})[k] === v ? ' selected' : ''}>${t}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>
      </div>
      <div class="adj-foot">
        <button type="button" class="btn ghost" id="adjReset">Undo all corrections</button>
        <span style="flex:1"></span>
        <button class="btn" value="cancel">Cancel</button>
        <button type="button" class="btn primary" id="adjApply">Apply &amp; re-analyse</button>
      </div></form>`;

    // Date order only matters for date columns.
    const syncOrder = tr => {
      const r = rows[+tr.dataset.i], use = tr.querySelector('.adj-use').value;
      const on = use === 'date' || (use === 'auto' && r.isDate);
      const sel = tr.querySelector('.adj-order');
      sel.disabled = !on; if (!on) sel.value = 'auto';
    };
    dlg.querySelectorAll('tbody tr[data-i]').forEach(tr => { syncOrder(tr); tr.querySelector('.adj-use').addEventListener('change', () => syncOrder(tr)); });

    // Enter in a rename box applies (instead of the form's default, which would close without applying).
    dlg.querySelectorAll('.adj-rename').forEach(inp => inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('#adjApply').click(); } }));
    dlg.querySelector('#adjReset').addEventListener('click', () => { dlg.close(); onApply({ columns: {}, mapping: {} }); });
    dlg.querySelector('#adjApply').addEventListener('click', () => {
      const out = { columns: {}, mapping: {} };
      dlg.querySelectorAll('tbody tr[data-i]').forEach(tr => {
        const r = rows[+tr.dataset.i];
        const use = tr.querySelector('.adj-use').value, dateOrder = tr.querySelector('.adj-order').value;
        const rename = tr.querySelector('.adj-rename').value.trim();
        const o = {};
        if (use !== 'auto') o.use = use;
        if (dateOrder !== 'auto') o.dateOrder = dateOrder;
        if (rename && rename !== r.key) o.rename = rename;
        if (Object.keys(o).length) out.columns[r.key] = o;
      });
      dlg.querySelectorAll('.adj-file').forEach(d => {
        const f = files[+d.dataset.f];
        d.querySelectorAll('tr[data-h]').forEach(tr => {
          const v = tr.querySelector('.adj-map').value;
          if (!v) return;
          (out.mapping[f.label] = out.mapping[f.label] || {})[f.headers[+tr.dataset.h]] = v;
        });
      });
      const data = {};
      dlg.querySelectorAll('.adj-data select').forEach(s => { if (s.value) data[s.dataset.k] = s.value; });
      out.answers = corrections.answers;   // what was settled before analysing (confirm.js) still holds
      if (data.repeats) { if (out.answers && out.answers['*checks']) delete out.answers['*checks'].repeats; if (data.repeats === 'ask') delete data.repeats; }
      if (Object.keys(data).length) out.data = data;
      dlg.close();
      onApply(out);
    });
    dlg.showModal();
  }

  const answered = c => Object.values(c.answers || {}).reduce((s, a) => s + Object.entries(a).filter(([k, v]) => v !== 'skip' && !k.startsWith('combine:')).length + (Object.keys(a).some(k => k.startsWith('combine:')) ? 1 : 0), 0);
  const isEmpty = c => !c || (!Object.keys(c.columns || {}).length && !Object.keys(c.mapping || {}).length && !Object.keys(c.data || {}).length && !answered(c));
  const count = c => (isEmpty(c) ? 0 : Object.keys(c.columns || {}).length + Object.keys(c.data || {}).length + answered(c) + Object.values(c.mapping || {}).reduce((s, m) => s + Object.keys(m).length, 0));

  DL.adjust = { open, isEmpty, count };
})(window.DL);

/* Data Lens — questions asked before analysing, when a file can be read in two ways and nothing in it settles which:
   dates such as 06/08/2025 (day or month first?) and numbers such as 1.250 (thousands or decimals?).
   A wrong guess here would make every figure wrong, so the user decides. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = DL.util.esc;
  const V = DL.values;

  const long = t => { const d = new Date(t); return `${d.getUTCDate()} ${V.MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  const num = v => v.toLocaleString('en-US', { maximumFractionDigits: 6 });
  const list = a => a.map(x => `“${esc(x)}”`).join(', ');

  const rowsOf = n => `${n.toLocaleString()} row${n === 1 ? '' : 's'}`;
  const SHOWN = 100;   // repeated rows listed one by one; one choice covers the rest
  /** The repeated rows, each with how many of it to keep. */
  function pickList(q) {
    const groups = q.groups, rest = groups.length - SHOWN;
    const lines = g => {
      const at = g.lines.slice(0, 4).map((l, i) => (g.files[i] ? `${g.files[i]} row ${l}` : `${i ? '' : 'rows '}${l}`)).join(', ');
      return at + (g.lines.length > 4 ? ` and ${g.lines.length - 4} more` : '');
    };
    const cells = g => q.headers.map((h, i) => [h, g.cells[i]]).filter(([h, v], i) => v != null && !(g.files[0] && i === g.cells.length - 1));
    return `<div class="cf-pick hidden">
      <div class="cf-bulk"><button type="button" class="btn" data-all="1">Keep one of each</button><button type="button" class="btn" data-all="max">Keep all</button></div>
      <div class="cf-comb">${groups.slice(0, SHOWN).map((g, k) => { const c = cells(g), text = c.map(([, v]) => v).join(' · '); return `<div class="cf-row"><span><b title="${esc(c.map(([h, v]) => `${h}: ${v}`).join('\n'))}">${esc(text.length > 120 ? text.slice(0, 119) + '…' : text)}</b><span class="muted small">${esc(lines(g))}</span></span><label class="cf-keep">Keep <input type="number" min="1" max="${g.lines.length}" value="${g.sure ? 1 : g.lines.length}" data-g="${k}"> of ${g.lines.length}</label></div>`; }).join('')}
      ${rest > 0 ? `<div class="cf-row"><span><b>The other ${rest.toLocaleString()}</b><span class="muted small">Repeated rows not listed here</span></span><select class="cf-rest" aria-label="The other repeated rows"><option value="max">Keep all</option><option value="1">Keep one of each</option></select></div>` : ''}</div></div>`;
  }

  /** The answers to choose from for one question: [value, headline, explanation]. */
  function options(q) {
    const eg = (q.samples || [])[0];
    if (q.kind === 'dates') {
      return [
        ['dmy', long(V.parseDate(eg, 'dmy')), 'Day first (UK, Europe, Australia)'],
        ['mdy', long(V.parseDate(eg, 'mdy')), 'Month first (United States)'],
        ['skip', 'I’m not sure', 'Carry on as month first, marked as not confirmed']
      ];
    }
    if (q.kind === 'codes') return [
      ['blank', 'A code for “missing”', 'Leave those cells empty'],
      ['real', 'A real value', 'Include it in totals, averages and trends'],
      ['skip', 'I’m not sure', 'Leave them empty, marked as not confirmed']
    ];
    if (q.kind === 'parts') return [
      ['drop', 'Yes, leave them out', 'So the same amounts aren’t counted twice'],
      ['keep', 'No, keep every row', 'They are separate figures'],
      ['skip', 'I’m not sure', 'Keep them, marked as not confirmed']
    ];
    if (q.kind === 'repeats') return [
      ['remove', 'Remove the copies', `Keep one of each, so ${rowsOf(q.n)} ${q.n === 1 ? 'goes' : 'go'}`],
      ['keep', 'Keep every row', 'They are real, such as two identical sales on one day'],
      ['pick', 'Choose for each one', 'See the repeated rows and decide'],
      ['skip', 'I’m not sure', q.certain === q.n ? 'Remove them, as the data shows they are copies' : q.certain ? `Remove the ${q.certain.toLocaleString()} that are clearly copies, keep the rest, marked as not confirmed` : 'Keep them, marked as not confirmed']
    ];
    const us = V.parseNumber(eg), eu = V.parseNumber(String(eg).replace(/\d[\d.,]*/, m => m.replace(/\./g, '').replace(',', '.')));
    const dot = /\./.test(eg);
    return [
      ['eu', num(eu.value), dot ? 'The dot separates thousands (European style)' : 'The comma is a decimal point (European style)'],
      ['us', num(us.value), dot ? 'The dot is a decimal point (UK and US style)' : 'The comma separates thousands (UK and US style)'],
      ['skip', 'I’m not sure', `Carry on as ${num(us.value)}, marked as not confirmed`]
    ];
  }

  /**
   * questions: [{ kind: 'dates' | 'numbers', file, cols: [names], samples: [raw values] }]
   * Resolves the answers in the same order: 'dmy' | 'mdy' | 'eu' | 'us' | 'skip'.
   */
  function prompt(questions) {
    const dlg = document.getElementById('confirmDlg');
    const manyFiles = new Set(questions.map(q => q.file)).size > 1;
    const radios = (q, i) => `<div class="cf-opts">${options(q).map(([v, h, d]) => `<label class="cf-opt"><input type="radio" name="cf${i}" value="${v}"><span><b>${esc(h)}</b><span class="muted small">${esc(d)}</span></span></label>`).join('')}</div>`;
    const some = (a, n) => list(a.slice(0, n)) + (a.length > n ? ` and ${a.length - n} more` : '');
    const cards = questions.map((q, i) => {
      if (q.kind === 'repeats') return `<fieldset class="cf-q" data-i="${i}"><legend>${q.n === 1 ? 'One row is repeated. Is it a <b>copy</b>' : `${rowsOf(q.n)} are repeats of another row. Are they <b>copies</b>`}?</legend>
        <p class="muted small">${q.certain === q.n ? 'Probably yes: something in the data, such as an order number, shows it.' : 'Copies inflate your totals, but identical rows can also be real.'}${q.groups.some(g => g.files[0] && new Set(g.files).size > 1) ? ' Some appear in more than one file.' : ''}</p>${radios(q, i)}${pickList(q)}</fieldset>`;
      if (q.kind === 'codes') return `<fieldset class="cf-q" data-i="${i}"><legend>What does <b>${q.value}</b> mean?</legend>
        <p class="muted small">It appears ${q.n.toLocaleString()} times in ${some(q.cols, 4)}, far from every other value.</p>${radios(q, i)}</fieldset>`;
      if (q.kind === 'parts') return `<fieldset class="cf-q" data-i="${i}"><legend>Are some rows <b>totals of other rows</b>?</legend>
        <p class="muted small">${list(q.cols)} includes ${some(q.values, 5)}.</p>${radios(q, i)}</fieldset>`;
      if (q.kind === 'combine') return `<fieldset class="cf-q" data-i="${i}"><legend>How should ${q.items.length > 1 ? 'these figures' : 'this figure'} be <b>combined</b>?</legend>
        <p class="muted small">Add up amounts, such as sales. Average readings, such as prices or scores. The likelier choice is picked for you.</p>
        <div class="cf-comb">${q.items.map((u, k) => `<div class="cf-row"><span><b>${esc(u.name)}</b><span class="muted small">${u.sample.map(v => esc(num(v))).join(' · ')}</span></span><select data-k="${k}" aria-label="${esc(u.name)}"><option value="sum"${u.guess === 'sum' ? ' selected' : ''}>Add up</option><option value="mean"${u.guess === 'mean' ? ' selected' : ''}>Average</option></select></div>`).join('')}</div></fieldset>`;
      const eg = q.samples[0], more = q.samples.slice(1);
      return `<fieldset class="cf-q" data-i="${i}"><legend>What does <b>${esc(eg)}</b> mean?</legend>
        <p class="muted small">${q.cols.length > 1 ? 'Columns' : 'Column'} ${list(q.cols)} in ${esc(q.file)}${more.length ? `, which also has ${list(more)}` : ''}.</p>
        <div class="cf-opts">${options(q).map(([v, h, d]) => `<label class="cf-opt"><input type="radio" name="cf${i}" value="${v}"><span><b>${esc(h)}</b><span class="muted small">${esc(d)}</span></span></label>`).join('')}</div>
      </fieldset>`;
    }).join('');
    dlg.innerHTML = `<form method="dialog" class="adj">
      <div class="adj-head"><div><h2>${questions.length > 1 ? 'Quick questions' : 'One quick question'} before analysing</h2>
        <p class="muted small">The file${manyFiles ? 's don’t' : ' doesn’t'} say which is right, and your answer changes the results.</p></div></div>
      <div class="adj-body">${cards}
        <p class="muted small cf-note hidden" role="status">The same answer was filled in for the other files. Change any that differ.</p></div>
      <div class="adj-foot"><span class="muted small">You can change this later with ✎ Adjust columns.</span><span style="flex:1"></span>
        <button type="button" class="btn primary" id="cfApply" disabled>Continue</button></div></form>`;
    const apply = dlg.querySelector('#cfApply');
    questions.forEach((q, i) => {
      if (q.kind !== 'repeats') return;
      const box = dlg.querySelector(`.cf-q[data-i="${i}"]`), pick = box.querySelector('.cf-pick');
      if (q.certain === q.n) box.querySelector('input[value="remove"]').checked = true;
      box.querySelectorAll('.cf-opt input').forEach(inp => inp.addEventListener('change', () => { pick.classList.toggle('hidden', !(inp.checked && inp.value === 'pick')); if (inp.value === 'pick') pick.scrollIntoView({ block: 'nearest' }); }));
      pick.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => {
        pick.querySelectorAll('[data-g]').forEach(n => { n.value = b.dataset.all === 'max' ? n.max : 1; });
        const r = pick.querySelector('.cf-rest'); if (r) r.value = b.dataset.all;
      }));
      pick.querySelectorAll('[data-g]').forEach(n => n.addEventListener('change', () => { n.value = Math.min(+n.max, Math.max(1, Math.round(+n.value) || 1)); }));
    });
    /** { row: how many to keep } for the rows chosen one by one. */
    const choice = (q, i) => {
      const box = dlg.querySelector(`.cf-q[data-i="${i}"]`), rest = box.querySelector('.cf-rest');
      return Object.fromEntries(q.groups.map((g, k) => { const n = box.querySelector(`[data-g="${k}"]`), v = n ? n.value : rest.value; return [g.key, v === 'max' ? g.lines.length : Math.min(g.lines.length, Math.max(1, Math.round(+v) || 1))]; }));
    };
    const picked = i => dlg.querySelector(`input[name="cf${i}"]:checked`);
    dlg.querySelectorAll('.cf-opt input').forEach(inp => inp.addEventListener('change', () => {
      const me = +inp.closest('.cf-q').dataset.i;
      // Files from one place usually agree: fill in the rest, which the user can still change.
      questions.forEach((q, i) => {
        if (i === me || q.kind !== questions[me].kind || !q.file || picked(i)) return;
        dlg.querySelector(`input[name="cf${i}"][value="${inp.value}"]`).checked = true;
        dlg.querySelector('.cf-note').classList.remove('hidden');
      });
      ready();
    }));
    function ready() { apply.disabled = !questions.every((q, i) => q.kind === 'combine' || picked(i)); }
    ready();
    const answer = (q, i) => (q.kind === 'combine' ? Object.fromEntries(q.items.map((u, k) => [u.key, dlg.querySelector(`.cf-q[data-i="${i}"] select[data-k="${k}"]`).value])) : picked(i).value === 'pick' ? choice(q, i) : picked(i).value);
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; dlg.close(); resolve(v); };
      dlg.oncancel = e => e.preventDefault();                       // Esc can't skip the decision; "I'm not sure" can
      dlg.onclose = () => finish(questions.map(q => (q.kind === 'combine' ? Object.fromEntries(q.items.map(u => [u.key, u.guess])) : 'skip')));
      dlg.querySelector('form').addEventListener('submit', e => { e.preventDefault(); if (!apply.disabled) apply.click(); });
      apply.addEventListener('click', () => finish(questions.map(answer)));
      dlg.showModal();
      dlg.querySelector('.cf-opt input, .cf-row select').focus();
    });
  }

  DL.confirm = { prompt };
})(window.DL);

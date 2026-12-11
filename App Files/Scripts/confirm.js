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

  /** The answers to choose from for one question: [value, headline, explanation]. */
  function options(q) {
    const eg = q.samples[0];
    if (q.kind === 'dates') {
      return [
        ['dmy', long(V.parseDate(eg, 'dmy')), 'Day first (UK, Europe, Australia)'],
        ['mdy', long(V.parseDate(eg, 'mdy')), 'Month first (United States)'],
        ['skip', 'I’m not sure', 'Carry on as month first, marked as not confirmed']
      ];
    }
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
    const cards = questions.map((q, i) => {
      const eg = q.samples[0], more = q.samples.slice(1);
      return `<fieldset class="cf-q" data-i="${i}"><legend>What does <b>${esc(eg)}</b> mean?</legend>
        <p class="muted small">${q.cols.length > 1 ? 'Columns' : 'Column'} ${list(q.cols)} in ${esc(q.file)}${more.length ? `, which also has ${list(more)}` : ''}.</p>
        <div class="cf-opts">${options(q).map(([v, h, d]) => `<label class="cf-opt"><input type="radio" name="cf${i}" value="${v}"><span><b>${esc(h)}</b><span class="muted small">${esc(d)}</span></span></label>`).join('')}</div>
      </fieldset>`;
    }).join('');
    dlg.innerHTML = `<form method="dialog" class="adj">
      <div class="adj-head"><div><h2>${questions.length > 1 ? 'Quick questions' : 'One quick question'} before analysing</h2>
        <p class="muted small">Some values can be read in two ways, and nothing in the file${manyFiles ? 's' : ''} shows which is right. Your answer changes the results.</p></div></div>
      <div class="adj-body">${cards}
        <p class="muted small cf-note hidden" role="status">The same answer was filled in for the other files. Change any that differ.</p></div>
      <div class="adj-foot"><span class="muted small">You can change this later with ✎ Adjust columns.</span><span style="flex:1"></span>
        <button type="button" class="btn primary" id="cfApply" disabled>Continue</button></div></form>`;
    const apply = dlg.querySelector('#cfApply');
    const picked = i => dlg.querySelector(`input[name="cf${i}"]:checked`);
    dlg.querySelectorAll('.cf-opt input').forEach(inp => inp.addEventListener('change', () => {
      const me = +inp.closest('.cf-q').dataset.i;
      // Files from one place usually agree: fill in the rest, which the user can still change.
      questions.forEach((q, i) => {
        if (i === me || q.kind !== questions[me].kind || picked(i)) return;
        dlg.querySelector(`input[name="cf${i}"][value="${inp.value}"]`).checked = true;
        dlg.querySelector('.cf-note').classList.remove('hidden');
      });
      apply.disabled = !questions.every((_, i) => picked(i));
    }));
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; dlg.close(); resolve(v); };
      dlg.oncancel = e => e.preventDefault();                       // Esc can't skip the decision; "I'm not sure" can
      dlg.onclose = () => finish(questions.map(() => 'skip'));
      dlg.querySelector('form').addEventListener('submit', e => { e.preventDefault(); if (!apply.disabled) apply.click(); });
      apply.addEventListener('click', () => finish(questions.map((_, i) => picked(i).value)));
      dlg.showModal();
      dlg.querySelector('.cf-opt input').focus();
    });
  }

  DL.confirm = { prompt };
})(window.DL);

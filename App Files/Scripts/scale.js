/* Data Lens — unit & scale checks for merged files.
   Spots a file that records the same column in a different unit (kg vs lb) or scale (thousands vs units),
   asks the user, and rescales that file's values only if they approve. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = DL.util.esc;
  const num = v => DL.fmt.num(v);

  // ---------- units named in column headings ----------
  // Each group converts to a base unit; a file's values are rescaled into the unit most files use.
  const GROUPS = {
    mass: { label: 'weight', u: { mg: 0.001, g: 1, gram: 1, grams: 1, kg: 1000, kgs: 1000, kilo: 1000, kilos: 1000, kilogram: 1000, kilograms: 1000, t: 1e6, tonne: 1e6, tonnes: 1e6, lb: 453.59237, lbs: 453.59237, oz: 28.349523 } },
    length: { label: 'length', u: { mm: 1, cm: 10, metre: 1000, metres: 1000, meter: 1000, meters: 1000, km: 1e6, in: 25.4, inch: 25.4, inches: 25.4, ft: 304.8, feet: 304.8, mi: 1609344, mile: 1609344, miles: 1609344 } },
    volume: { label: 'volume', u: { ml: 1, l: 1000, litre: 1000, litres: 1000, liter: 1000, liters: 1000, gal: 3785.41, gallon: 3785.41, gallons: 3785.41 } },
    scale: { label: 'scale', u: { '000': 1e3, '000s': 1e3, k: 1e3, thousand: 1e3, thousands: 1e3, mn: 1e6, million: 1e6, millions: 1e6, bn: 1e9, billion: 1e9, billions: 1e9 } }
  };
  const NAMES = { kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', g: 'g', gram: 'g', grams: 'g', mg: 'mg', t: 'tonnes', tonne: 'tonnes', tonnes: 'tonnes', lb: 'lb', lbs: 'lb', oz: 'oz',
    mm: 'mm', cm: 'cm', metre: 'm', metres: 'm', meter: 'm', meters: 'm', km: 'km', in: 'inches', inch: 'inches', inches: 'inches', ft: 'feet', feet: 'feet', mi: 'miles', mile: 'miles', miles: 'miles',
    ml: 'ml', l: 'litres', litre: 'litres', litres: 'litres', liter: 'litres', liters: 'litres', gal: 'gallons', gallon: 'gallons', gallons: 'gallons',
    '000': 'thousands', '000s': 'thousands', k: 'thousands', thousand: 'thousands', thousands: 'thousands', mn: 'millions', million: 'millions', millions: 'millions', bn: 'billions', billion: 'billions', billions: 'billions' };
  // Short tokens only count inside brackets ("Weight (lb)"); longer, unambiguous words count anywhere ("Weight kg").
  const LOOSE = new Set(['kg', 'kgs', 'kilograms', 'lbs', 'km', 'ml', 'tonnes', 'grams', 'litres', 'liters', 'gallons', 'miles', 'inches', 'thousands', 'millions', 'billions', '000s']);

  function headerUnit(h) {
    const s = String(h || '').toLowerCase().replace(/’/g, "'");
    const inBr = [];
    s.replace(/[(\[]([^)\]]*)[)\]]/g, (_, x) => { inBr.push(...x.split(/[^a-z0-9']+/)); return ''; });
    const loose = s.replace(/[(\[][^)\]]*[)\]]/g, ' ').split(/[^a-z0-9']+/).filter(t => LOOSE.has(t));
    if (/\bin thousands\b/.test(s)) loose.push('thousands');
    if (/\bin millions\b/.test(s)) loose.push('millions');
    for (const raw of [...inBr, ...loose]) {
      const t = raw.replace(/^'/, '');
      for (const g in GROUPS) if (Object.prototype.hasOwnProperty.call(GROUPS[g].u, t)) return { group: g, token: t, factor: GROUPS[g].u[t], name: NAMES[t] || t };
    }
    return null;
  }

  // ---------- helpers ----------
  const median = a => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  const pct = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
  function factorLabel(f) {
    if (f === 1) return 'Keep as it is';
    const pretty = v => (v >= 1 ? v.toLocaleString() : String(+v.toPrecision(4)));
    return f > 1 ? `Multiply by ${pretty(f)}` : `Divide by ${pretty(+(1 / f).toPrecision(6))}`;
  }
  const POWERS = [1e-6, 1e-3, 1e-2, 0.1, 10, 100, 1e3, 1e6];

  /**
   * Find files whose values in a column look like a different unit or scale from the other files.
   * cur: result of the currency step — amounts that still mix currencies are left to that check.
   * Returns { findings:[{key, col, colName, file, reason, evidence, suggest, options:[{factor,label}]}], srcIdx }.
   */
  function analyse(ds, merge, cur) {
    const out = { findings: [], srcIdx: ds.columns.findIndex(c => c.source) };
    if (!merge || out.srcIdx < 0) return out;
    const files = merge.files.filter(f => f.included && !f.lookup);
    if (files.length < 2) return out;
    const skipMoney = cur && cur.info && cur.info.mixed && !(cur.s && cur.s.convert);
    const moneyNames = new Set(skipMoney ? cur.info.money.map(m => m.name) : []);

    ds.columns.forEach((c, ci) => {
      if (c.type !== 'number' || c.role === 'id' || c.source || moneyNames.has(c.name)) return;
      const key0 = c.origName || c.name;
      // Values per file
      const by = new Map(files.map(f => [f.label, []]));
      ds.rows.forEach(r => { const v = r[ci]; if (v == null || v === 0) return; const b = by.get(r[out.srcIdx]); if (b) b.push(Math.abs(v)); });
      // Units named in each file's own heading for this column
      const unit = new Map(files.map(f => {
        const m = (f.mapping || []).find(x => x.to === key0);
        return [f.label, m ? headerUnit(m.from) : null];
      }));
      const stats = files.map(f => { const v = by.get(f.label); return { f, v, n: v.length, med: v.length ? median(v) : null }; }).filter(s => s.n >= 5 && s.med > 0);
      const found = new Map(); // file label -> finding

      // 1) Values: anchor on the group of files that agree (within ~3×) and hold the most values.
      if (stats.length >= 2) {
        let anchor = null, best = -1;
        stats.forEach(s => {
          const weight = stats.filter(o => Math.abs(Math.log10(o.med / s.med)) < 0.5).reduce((t, o) => t + o.n, 0);
          if (weight > best || (weight === best && s.n > anchor.n)) { best = weight; anchor = s; }
        });
        const group = stats.filter(o => Math.abs(Math.log10(o.med / anchor.med)) < 0.5);
        const pool = group.flatMap(o => o.v).sort((a, b) => a - b);
        const lo = pct(pool, 0.05), hi = pct(pool, 0.95), refMed = median(pool);
        stats.forEach(s => {
          if (group.includes(s)) return;
          const ratio = refMed / s.med; // multiply this file by ~ratio to match
          if (Math.max(ratio, 1 / ratio) < 8) return;
          const inside = s.v.filter(v => v >= lo && v <= hi).length / s.v.length;
          if (inside >= 0.25) return; // ranges overlap a lot: more likely a real difference than a unit mix-up
          const k = Math.round(Math.log10(ratio));
          const suggest = Math.abs(Math.log10(ratio) - k) <= 0.35 && k !== 0 ? Math.pow(10, k) : 1;
          const times = ratio >= 1 ? `about ${num(+ratio.toPrecision(2))}× smaller` : `about ${num(+(1 / ratio).toPrecision(2))}× larger`;
          found.set(s.f.label, { evidence: `Typical value ${num(+s.med.toPrecision(3))} vs ${num(+refMed.toPrecision(3))} in ${group.length === 1 ? group[0].f.label : 'the other files'} (${times})`, suggest, reason: 'values', ratio });
        });
      }

      // 2) Headings: the same column named in different units ("Weight (kg)" vs "Weight (lb)", "Sales (000s)" vs "Sales").
      const named = files.filter(f => unit.get(f.label));
      if (named.length) {
        const groups = new Set(named.map(f => unit.get(f.label).group));
        groups.forEach(g => {
          const inG = files.filter(f => unit.get(f.label) && unit.get(f.label).group === g);
          // Reference unit: the one used by the files with the most values (a file without a unit counts as "units" for scale words).
          const weightOf = tok => files.filter(f => ((unit.get(f.label) && unit.get(f.label).group === g) ? unit.get(f.label).token : (g === 'scale' ? '' : null)) === tok).reduce((t, f) => t + by.get(f.label).length, 0);
          const toks = [...new Set(inG.map(f => unit.get(f.label).token).concat(g === 'scale' ? [''] : []))];
          const refTok = toks.sort((a, b) => weightOf(b) - weightOf(a))[0];
          const refFactor = refTok === '' ? 1 : GROUPS[g].u[refTok];
          const refName = refTok === '' ? 'plain units' : NAMES[refTok] || refTok;
          const candidates = g === 'scale' ? files : inG;
          candidates.forEach(f => {
            const u = unit.get(f.label) && unit.get(f.label).group === g ? unit.get(f.label) : null;
            const fFactor = u ? u.factor : (g === 'scale' ? 1 : null);
            if (fFactor == null || fFactor === refFactor) return;
            const factor = fFactor / refFactor;
            // Scale words alone are only trusted when the values agree they're off; physical units are trusted as written.
            const sv = stats.find(s => s.f === f), others = stats.filter(s => s.f !== f);
            if (g === 'scale') {
              if (!sv || !others.length) return;
              const ratio = median(others.flatMap(o => o.v)) / sv.med;
              if (!(ratio > 1 ? factor > 1 && ratio >= 3 : factor < 1 && ratio <= 1 / 3)) return;
            }
            const prev = found.get(f.label);
            found.set(f.label, { evidence: `Heading "${(f.mapping.find(x => x.to === key0) || {}).from}" is in ${u ? u.name : 'plain units'}; ${files.length === 2 ? 'the other file uses' : 'most files use'} ${refName}${prev ? '. ' + prev.evidence : ''}`, suggest: +factor.toPrecision(8), reason: 'heading', unitFrom: u ? u.name : 'plain units', unitTo: refName });
          });
        });
      }

      found.forEach((fd, label) => {
        const opts = [1];
        if (fd.suggest !== 1) opts.push(fd.suggest);
        POWERS.forEach(p => { if (!opts.some(o => Math.abs(o / p - 1) < 1e-9)) opts.push(p); });
        out.findings.push({
          key: label + '\u0001' + key0, col: key0, colName: c.name, file: label, evidence: fd.evidence, reason: fd.reason, suggest: fd.suggest,
          options: opts.map(f => ({ factor: f, label: factorLabel(f) + (fd.unitFrom && f === fd.suggest && f !== 1 ? ` (${fd.unitFrom} → ${fd.unitTo})` : '') + (f === fd.suggest && f !== 1 ? ' — suggested' : '') }))
        });
      });
    });
    return out;
  }

  /** Rescale the chosen files' values in place. s = { fixes: {key: factor} }. Returns { changed, applied:[text] }. */
  function apply(ds, info, s) {
    const res = { changed: 0, applied: [] };
    if (!s || !s.fixes) return res;
    info.findings.forEach(fd => {
      const f = s.fixes[fd.key];
      if (!f || f === 1) return;
      const ci = ds.columns.findIndex(c => (c.origName || c.name) === fd.col);
      if (ci < 0) return;
      let n = 0;
      ds.rows.forEach(r => { if (r[info.srcIdx] === fd.file && r[ci] != null) { r[ci] = +(r[ci] * f).toPrecision(12); n++; } });
      res.changed += n;
      res.applied.push(`${fd.colName} in ${fd.file}: ${factorLabel(f).toLowerCase()}`);
    });
    if (res.changed) ds.log.push({ step: 'Rescaled units (your choice)', detail: res.applied.join('; '), count: res.changed });
    return res;
  }

  /**
   * Ask what to do. mode 'found' (first time: must choose) or 'review' (from the Units button).
   * Resolves { fixes: {key: factor} } or null when cancelled.
   */
  function prompt({ info, mode, current }) {
    const dlg = document.getElementById('scaleDlg');
    const cur = (current && current.fixes) || {};
    const rows = info.findings.map(fd => {
      const sel = cur[fd.key] != null ? cur[fd.key] : (mode === 'found' ? fd.suggest : 1);
      return `<tr data-k="${esc(fd.key)}"><td><b>${esc(fd.colName)}</b></td><td>${esc(fd.file)}</td><td class="small">${esc(fd.evidence)}</td>
        <td><select class="sc-fix" aria-label="What to do with ${esc(fd.colName)} in ${esc(fd.file)}">${fd.options.map(o => `<option value="${o.factor}"${Math.abs(o.factor / sel - 1) < 1e-9 ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></td></tr>`;
    }).join('');
    dlg.innerHTML = `<form method="dialog" class="adj">
      <div class="adj-head"><div><h2>${mode === 'found' ? 'Units or scale may not match' : 'Units & scale'}</h2>
        <p class="muted small">${mode === 'found' ? 'Some files seem to record the same column in a different unit or scale. Added together as they are, totals and averages would be wrong.' : 'Choose how each file\'s values are adjusted. Nothing changes in your original files.'}</p></div>
        ${mode === 'review' ? '<button class="btn ghost" value="cancel" aria-label="Close">✕</button>' : ''}</div>
      <div class="adj-body">
        <table class="adj-table"><thead><tr><th>Column</th><th>File</th><th>Why it looks different</th><th>What to do</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="muted small">Only the file named on each row is changed; every other file stays exactly as it was. You can change this later with the 📏 Units button.</p>
      </div>
      <div class="adj-foot">
        <button type="button" class="btn" id="scKeep">Keep all as they are</button>
        <span style="flex:1"></span>
        ${mode === 'review' ? '<button class="btn" value="cancel">Cancel</button>' : ''}
        <button type="button" class="btn primary" id="scApply">${mode === 'found' ? 'Apply these fixes' : 'Apply'}</button>
      </div></form>`;
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; dlg.close(); resolve(v); };
      const collect = keep => { const fixes = {}; dlg.querySelectorAll('tr[data-k]').forEach(tr => { fixes[tr.dataset.k] = keep ? 1 : +tr.querySelector('.sc-fix').value; }); return { fixes }; };
      dlg.oncancel = e => { if (mode === 'found') e.preventDefault(); };   // Esc can't skip the decision
      dlg.onclose = () => finish(null);
      dlg.querySelector('#scKeep').addEventListener('click', () => finish(collect(true)));
      dlg.querySelector('#scApply').addEventListener('click', () => finish(collect(false)));
      dlg.showModal();
      const first = dlg.querySelector('.sc-fix'); if (first) first.focus();
    });
  }

  DL.scale = { analyse, apply, prompt, headerUnit };
})(window.DL);

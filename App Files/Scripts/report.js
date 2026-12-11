/* Data Lens — structured written report (in-app view + standalone HTML export). */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = s => DL.util.esc(s);
  const F = () => DL.fmt;
  const V = () => DL.values;
  const AN = () => DL.analyzer;

  function table(head, rows, numCols = []) {
    return `<div class="table-wrap"><table><thead><tr>${head.map((h, i) => `<th${numCols.includes(i) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr${r.flag ? ' class="flag"' : ''}>${(r.cells || r).map((c, i) => `<td${numCols.includes(i) ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  // color: the measure's own colour (same as on the dashboard), applied to the chart's series.
  function chartSVG(fn, opts, color) {
    const box = document.createElement('div');
    box.style.width = '880px';
    fn(box, Object.assign({ width: 880 }, opts));
    return `<div class="chart-box"${color ? ` style="--series-1:${color}"` : ''}>${box.innerHTML}</div>`;
  }
  const swatch = color => `<i class="sw" style="background:${color}" aria-hidden="true"></i>`;

  /** Table of anomalous values with context so each one can be found in the source file. */
  function anomalyTable(ds, items) {
    const A = ds._analysis;
    const dateIdx = A ? A.dateIdx : -1;
    const dimIdx = A && A.segDims.length ? A.segDims[0] : -1;
    const kindLabel = { outlier: 'Outlier', negative: 'Unexpected negative', 'future-date': 'Future date' };
    const head = ['Source line', 'Column', 'Value', 'Typical', 'Issue'];
    if (dateIdx >= 0) head.splice(1, 0, ds.columns[dateIdx].name);
    if (dimIdx >= 0) head.splice(dateIdx >= 0 ? 2 : 1, 0, ds.columns[dimIdx].name);
    const rows = items.map(a => {
      const r = ds.rows[a.row], col = ds.columns[a.col];
      const cells = [String(ds.sourceRows[a.row])];
      if (dateIdx >= 0) cells.push(esc(V().fmtDate(r[dateIdx], ds.columns[dateIdx].unit)));
      if (dimIdx >= 0) cells.push(esc(r[dimIdx] == null ? '—' : r[dimIdx]));
      const ratio = a.typical ? a.value / a.typical : null;
      cells.push(esc(col.name), `<b>${esc(F().value(a.value, col))}</b>`, a.typical == null ? '—' : esc(F().value(a.typical, col)),
        esc(kindLabel[a.kind] + (a.kind === 'outlier' ? (a.direction === 'high' ? ' (high' : ' (low') + (ratio && Math.abs(ratio) >= 2 ? `, ${Math.abs(ratio).toFixed(1)}× typical)` : ')') : '')));
      return cells;
    });
    const nIdx = head.indexOf('Value');
    return table(head, rows, [0, nIdx, nIdx + 1]);
  }

  /** The main results with and without the records flagged for checking. */
  function sensitivityTable(A) {
    const s = A.sensitivity;
    return table(['Result', 'As reported', `Without ${s.count === 1 ? 'the flagged record' : `the ${s.count} flagged records`}`], s.rows.map(r => r.map((c, i) => (i === 2 && r[2] !== r[1] ? `<b>${esc(c)}</b>` : esc(c)))), [1, 2])
      + '<p class="caption">Records flagged in the main measure may be genuine. Both figures are shown so the effect of any mistake is clear.</p>';
  }

  function build(ds, A, meta) {
    const cols = ds.columns, val = A.validation;
    const pc = A.primary >= 0 ? cols[A.primary] : null;
    const parts = [];
    const now = new Date();
    const colorOf = i => DL.charts.metricColor(A, i);

    // ---------- Title ----------
    parts.push(`<h1>Data Analysis Report</h1>
      <div class="r-meta">${esc(meta.fileName)} · generated ${esc(now.toLocaleString())} · ${A.n.toLocaleString()} records × ${cols.length} columns · data quality ${val.score}/100</div>`);

    // ---------- 1. Executive summary ----------
    const top = A.insights.filter(i => i.type !== 'quality').slice(0, 7);
    parts.push(`<h2>1. Executive summary</h2>`);
    const figs = [];
    if (pc) {
      const s = A.profiles[A.primary].stats, kind = AN().aggKind(pc);
      figs.push([kind === 'mean' ? `Average ${pc.name}` : `Total ${pc.name}`, F().value(kind === 'mean' ? s.mean : s.sum, pc)]);
      if (A.time) {
        const g = A.time.metrics[0].growth;
        if (A.headline) figs.push([`${pc.name}, ${A.headline.short}`, F().pct(A.headline.change)]);
        if (g) figs.push([`Best ${A.time.gran}`, `${g.best.label}`]);
      }
    }
    figs.push(['Records analysed', A.n.toLocaleString()], ['Anomalies flagged', A.anomalies.total.toLocaleString()]);
    parts.push(`<div class="fig-grid">${figs.map(f => `<div class="fig"><div class="l">${esc(f[0])}</div><div class="v">${esc(f[1])}</div></div>`).join('')}</div>`);
    parts.push(`<div class="insights">${top.map(insightHTML).join('')}</div>`);

    // ---------- 2. Validation ----------
    parts.push(`<h2>2. Data validation</h2>
      <p><b>Verdict: ${val.viable ? 'Viable for reporting' : 'Not viable'}</b> — quality score ${val.score}/100. ${val.warnings.length ? 'The following points should be kept in mind:' : 'No warnings were raised.'}</p>
      ${val.warnings.length ? `<ul>${val.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      ${table(['Check', 'Result', 'Detail'], val.checks.map(c => [esc(c.label), c.ok ? '✔ Pass' : c.level === 'error' ? '✖ Fail' : '⚠ Warning', esc(c.detail)]))}`);

    // ---------- 3. Cleaning ----------
    parts.push(`<h2>3. Cleaning &amp; organisation</h2>
      <p>${meta.merge ? `Merged from ${meta.merge.files.filter(f => f.included).length} of ${meta.merge.files.length} files (${esc(meta.merge.files.map(f => f.label + (f.lookup ? ` – lookup table, added "${f.lookup.column}" to ${f.lookup.matched} rows by ${f.lookup.key}` : f.included ? ` – ${f.mergedRows} rows` : ` – skipped: ${f.reason}`)).join('; '))}); ${meta.merge.duplicatesAcross} cross-file duplicate(s) removed. The combined table` : 'The raw file'} contained ${meta.rawLines.toLocaleString()} lines. After cleaning, ${A.n.toLocaleString()} records across ${cols.length} columns remain.${meta.currency && meta.currency.converted ? ` Amounts are in ${esc(meta.currency.target)}${meta.currency.rates ? `, converted using ${esc(meta.currency.source || 'user-confirmed rates')}: ${esc(meta.currency.rates)}` : ''}.` : meta.currency && meta.currency.mixed ? ' <b>Amounts mix currencies and were not converted.</b>' : ''}${meta.scale && meta.scale.applied.length ? ` Rescaled to match the other files (unit or scale differed): ${esc(meta.scale.applied.join('; '))}.` : ''}${meta.scale && meta.scale.kept.length ? ` <b>Possible unit or scale mismatch left as is: ${esc(meta.scale.kept.join(', '))}.</b>` : ''}</p>
      ${ds.log.length ? table(['Step', 'Affected', 'Detail'], ds.log.map(l => [esc(l.step), l.count == null ? '' : l.count.toLocaleString(), esc(l.detail)]), [1]) : '<p>No cleaning was required.</p>'}`);

    // ---------- 4. Key figures ----------
    if (A.measures.length) {
      parts.push(`<h2>4. Key figures</h2>
        ${table(['Measure', 'Count', 'Total', 'Average', 'Median', 'Min', 'Max', 'Std dev'], A.measures.map(i => {
          const s = A.profiles[i].stats, c = cols[i], sum = AN().aggKind(c) === 'sum';
          return [`${swatch(colorOf(i))}<b>${esc(c.name)}</b>`, s.count.toLocaleString(), sum ? esc(F().value(s.sum, c)) : '<span class="muted">n/a</span>', esc(F().value(s.mean, c)), esc(F().value(s.median, c)), esc(F().value(s.min, c)), esc(F().value(s.max, c)), esc(F().value(s.std, c))];
        }), [1, 2, 3, 4, 5, 6, 7])}
        <p class="caption">"Total" is only shown for additive measures; rates, prices and scores are averaged.</p>`);
    }

    // ---------- 5. Trends ----------
    let sec = 5;
    if (A.time) {
      const T = A.time;
      parts.push(`<h2>${sec++}. Trends &amp; growth</h2><p>Period covered: <b>${esc(V().fmtDate(T.minT, T.unit))}</b> to <b>${esc(V().fmtDate(T.maxT, T.unit))}</b>, grouped by ${T.gran} using "${esc(T.dateName)}".${T.win.excluded ? ` ${T.win.excluded} record(s) with future or stray dates were excluded from trend lines.` : ''}</p>`);
      parts.push(table(['Metric', 'First period', 'Last period', 'Trend change', '2nd half vs 1st', `Avg ${T.gran} change`, `Best ${T.gran}`, `Worst ${T.gran}`, 'Direction'],
        T.metrics.filter(m => m.growth).map(m => {
          const g = m.growth, c = cols[m.col];
          return [`${swatch(colorOf(m.col))}<b>${esc((m.agg === 'mean' ? 'Avg ' : '') + m.name)}</b>`, esc(F().value(g.first.value, c)), esc(F().value(g.last.value, c)), F().pct(g.trendChange), F().pct(g.halfChange), F().pct(g.avgChange), `${esc(g.best.label)}<br><span class="muted">${esc(F().value(g.best.value, c))}</span>`, `${esc(g.worst.label)}<br><span class="muted">${esc(F().value(g.worst.value, c))}</span>`, g.direction === 'up' ? '▲ Up' : g.direction === 'down' ? '▼ Down' : '■ Flat'];
        }), [1, 2, 3, 4, 5]));
      T.metrics.slice(0, 3).forEach(m => {
        if (!m.growth) return;
        const c = cols[m.col];
        const an = m.anomalies.map(a => a.i);
        parts.push(`<h3>${esc((m.agg === 'mean' ? 'Average ' : '') + m.name)} by ${T.gran}</h3>`);
        parts.push(chartSVG(DL.charts.line, { points: m.series, name: m.name, fmt: v => F().value(v, c), trend: { slope: m.growth.slope, intercept: m.growth.intercept }, anomalies: an, height: 260 }, colorOf(m.col)));
        parts.push(`<p class="caption">Solid line: ${esc(m.name)}. Dashed line: linear trend (R² ${m.growth.r2.toFixed(2)}).${an.length ? ' Red rings mark unusual periods.' : ''}</p>`);
      });
    }

    // ---------- Segments ----------
    if (A.segments.length && pc) {
      parts.push(`<h2>${sec++}. Segment analysis</h2><p>How ${esc(pc.name)} splits across the main categories in the data.</p>`);
      A.segments.slice(0, 3).forEach((s, si) => {
        const mean = AN().aggKind(pc) === 'mean';
        parts.push(`<h3>${esc(pc.name)} by ${esc(s.name)}</h3>`);
        parts.push(chartSVG(DL.charts.bars, { items: s.groups.map(g => ({ label: g.key, value: g.value, share: g.share, count: g.count })), name: pc.name, fmt: v => F().value(v, pc), mean, max: 10 }, colorOf(A.primary)));
        if (si === 0 && A.time) {
          const T = A.time, ht = AN().segmentTime(ds, T.dateIdx, s.dim, A.primary, T.gran, null, T.win, 24, 10);
          if (ht.cols.length >= 2 && ht.rows.length >= 2) {
            parts.push(chartSVG(DL.charts.heatmap, { rows: ht.rows, cols: ht.cols, name: pc.name, fmt: v => F().value(v, pc) }));
            parts.push(`<p class="caption">${mean ? 'Average' : 'Total'} ${esc(pc.name)} by ${esc(s.name)} and ${T.gran}, on a continuous scale from low (first step) to high (last step); "–" means no records.${ht.periods > 24 ? ` Latest 24 of ${ht.periods} ${T.gran}s.` : ''}${ht.groups > 10 ? ` Top 10 of ${ht.groups} groups.` : ''}</p>`);
          }
        }
        parts.push(table([s.name, mean ? `Avg ${pc.name}` : pc.name, 'Share', 'Records'], s.groups.slice(0, 15).map(g => [esc(g.key), esc(F().value(g.value, pc)), g.share == null ? '—' : F().share(g.share), g.count.toLocaleString()]), [1, 2, 3]));
      });
    }

    // ---------- Correlations ----------
    parts.push(`<h2>${sec++}. Relationships between measures</h2>`);
    if (A.correlations.length) parts.push(table(['Measure A', 'Measure B', 'Correlation (r)', 'Without flagged rows', 'Strength', 'Rows'], A.correlations.slice(0, 12).map(c => [esc(c.a), esc(c.b), c.r.toFixed(2), c.rClean.toFixed(2), (r => `${r >= 0.8 ? 'Very strong' : r >= 0.65 ? 'Strong' : r >= 0.5 ? 'Moderate' : 'Weak'} ${c.r > 0 ? 'positive' : 'negative'}${r < 0.5 ? ' (rests on flagged rows)' : ''}`)(Math.min(Math.abs(c.r), Math.abs(c.rClean))), c.n.toLocaleString()]), [2, 3, 5]) + '<p class="caption">Correlation shows measures moving together; it does not prove that one causes the other.</p>');
    else parts.push('<p>No moderate or strong relationships (|r| ≥ 0.5) were found between numeric measures.</p>');

    // ---------- Anomalies ----------
    parts.push(`<h2>${sec++}. Anomalies</h2>`);
    if (A.anomalies.total) {
      parts.push(`<p>${A.anomalies.total} value(s) were flagged as unusual. Outliers are judged with a robust (median-based) score, on a log scale for skewed measures, and must also sit outside the normal interquartile range. "Source line" is the line number in the original file.</p>`);
      parts.push(anomalyTable(ds, A.anomalies.items.slice(0, 40)));
      if (A.anomalies.total > 40) parts.push(`<p class="caption">Showing the 40 most extreme of ${A.anomalies.total}.</p>`);
      if (A.sensitivity) parts.push(`<h3>Effect of flagged records on the main results</h3>` + sensitivityTable(A));
    } else parts.push('<p>No record-level anomalies were detected.</p>');
    if (A.time) {
      const per = A.time.metrics.flatMap(m => m.anomalies.map(a => ({ m, a })));
      if (per.length) parts.push(`<h3>Unusual periods</h3>` + table(['Metric', 'Period', 'Actual', 'Expected (trend)', 'Deviation'], per.map(({ m, a }) => [esc(m.name), esc(a.label), esc(F().value(a.value, cols[m.col])), esc(F().value(a.expected, cols[m.col])), `${a.z > 0 ? 'Above' : 'Below'} (${Math.abs(a.z).toFixed(1)} σ)`]), [2, 3]));
    }

    // ---------- Column profiles ----------
    parts.push(`<h2>${sec++}. Column profiles</h2>` + table(['Column', 'Type', 'Role', 'Filled', 'Unique', 'Summary'], A.profiles.map(p => {
      let summary = '';
      if (p.stats && p.stats.count) summary = `${F().num(p.stats.min)} – ${F().num(p.stats.max)}, median ${F().num(p.stats.median)}`;
      else if (p.type === 'date') summary = `${V().fmtDate(p.min)} → ${V().fmtDate(p.max)}`;
      else if (p.top) summary = p.top.slice(0, 3).map(t => `${t.key} (${F().share(t.share, 0)})`).join(', ');
      return [`<b>${esc(p.name)}</b>`, p.type, p.role, F().share(1 - p.missingPct), p.unique.toLocaleString(), esc(summary)];
    }), [3, 4]));

    // ---------- Limitations & caveats (only the points that apply to this dataset) ----------
    const notes = [];
    const summed = A.measures.filter(i => AN().aggKind(cols[i]) === 'sum').map(i => cols[i].name);
    const averaged = A.measures.filter(i => AN().aggKind(cols[i]) === 'mean').map(i => cols[i].name);
    if (summed.length || averaged.length) notes.push(`<b>How measures are combined.</b> ${summed.length ? `Added up per period and group: ${esc(summed.join(', '))}.` : ''}${averaged.length ? ` Averaged, because adding them up would not be meaningful (rates, prices, scores): ${esc(averaged.join(', '))}.` : ''} If a measure is combined the wrong way, change it with Adjust columns.`);
    const gappy = A.measures.filter(i => A.profiles[i].missingPct >= 0.05);
    if (gappy.length) notes.push(`<b>Missing values.</b> ${gappy.map(i => `${esc(cols[i].name)} is empty in ${F().share(A.profiles[i].missingPct, 0)} of records`).join('; ')}. Totals and averages use only the filled values, so ${gappy.length > 1 ? 'these totals' : 'this total'} may be understated.`);
    if (A.time) {
      const T = A.time, cs = T.count.series;
      if (T.win.excluded) notes.push(`<b>Records left out of trends.</b> ${T.win.excluded.toLocaleString()} record(s) with a future or outlying date are excluded from the trend lines and period tables, but are still counted in the key figures.`);
      if (cs.length >= 3) {
        const prev = cs.slice(0, -1).map(p => p.count).sort((x, y) => x - y), med = prev[Math.floor(prev.length / 2)], last = cs[cs.length - 1];
        const cut = cs.filter(p => p.partial).map(p => esc(p.label));
        if (cut.length) notes.push(`<b>Partly covered ${T.gran}${cut.length > 1 ? 's' : ''}.</b> The data covers only part of ${cut.join(' and ')}, so ${cut.length > 1 ? 'they are' : 'it is'} shown on charts and counted in totals but left out of trend and growth figures.`);
        if (!last.partial && med && last.count < med * 0.5) notes.push(`<b>The latest ${T.gran} looks incomplete.</b> ${esc(last.label)} has ${last.count.toLocaleString()} record(s) against a typical ${med.toLocaleString()}, so its change versus the previous ${T.gran} probably reflects missing data rather than a real drop.`);
      }
      if (cs.length < 4) notes.push(`<b>Short history.</b> The data covers only ${cs.length} ${T.gran}(s), so trend and growth figures are indicative only.`);
      notes.push(`<b>Trend change</b> is measured on a straight line fitted across all full ${T.gran}s, so one unusual first or last ${T.gran} does not distort it. A low R² (below about 0.3) on a trend chart means the data does not follow a clear trend.`);
    } else notes.push('<b>No date column was found</b>, so trends and growth over time could not be measured.');
    if (A.n < 30) notes.push(`<b>Small dataset.</b> With ${A.n} records, averages, correlations and outlier flags can change noticeably with a few more rows.`);
    if (meta.currency && meta.currency.mixed && !meta.currency.converted) notes.push('<b>Mixed currencies.</b> Amounts in different currencies were added together as they are; totals are not meaningful until they are converted.');
    if (meta.scale && meta.scale.kept.length) notes.push(`<b>Possible unit or scale mismatch</b> left as is in ${esc(meta.scale.kept.join(', '))}; totals that combine these files may be distorted.`);
    const ids = cols.filter(c => c.role === 'id').map(c => c.name);
    const texts = cols.filter(c => c.type === 'text' && c.role !== 'id' && !c.source).map(c => c.name);
    if (ids.length || texts.length) notes.push(`<b>Columns not analysed.</b> ${ids.length ? `Identifiers kept for reference only: ${esc(ids.join(', '))}.` : ''}${texts.length ? ` Free text with too many different values to group by: ${esc(texts.join(', '))}.` : ''}`);
    parts.push(`<h2>${sec++}. Limitations &amp; caveats</h2><p>Points to keep in mind when using the figures in this report.</p><ul>${notes.map(n => `<li>${n}</li>`).join('')}</ul>`);

    return parts.join('\n');
  }

  function insightHTML(i) {
    return `<div class="insight ${i.tone}"><div><span class="tag">${esc(i.type)}</span><b>${esc(i.title)}</b><span>${esc(i.text)}</span></div></div>`;
  }

  const EXPORT_CSS = `
  :root{--text:#1a1d23;--text-2:#545c69;--text-3:#7f8794;--border:#dde2e9;--surface:#fff;--surface-2:#eef1f5;--series-1:#1067a6;--cat-1:#1067a6;--cat-2:#c65d26;--cat-3:#3d97c1;--cat-4:#a4932e;--cat-5:#ab5b8a;--cat-6:#c48019;--cat-7:#008967;--seq-0:#f4f1e1;--seq-1:#e2d9a6;--seq-2:#c3b369;--seq-3:#a59c74;--seq-4:#8a8678;--seq-5:#707173;--seq-6:#575d6d;--seq-7:#3b496c;--seq-8:#00224e;--heat-ink-a:#1a1d23;--heat-ink-b:#fff;--accent-ink:#0d568c;--cat-other:#8a919c;--grid:#e9edf2;--good:#2f7d43;--bad:#b23a48;--warn:#9c6a00;--critical:#c42f45;--bad-soft:#f9e8ea;--font:"Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif}
  body{font:14px/1.55 var(--font);color:var(--text);background:#fff;margin:0}
  .report{max-width:960px;margin:0 auto;padding:40px 32px}
  h1{font-size:26px;margin:0 0 4px}.r-meta{color:var(--text-2);font-size:13px;margin-bottom:24px}
  h2{font-size:18px;margin:32px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--border)}h3{font-size:15px;margin:18px 0 6px}
  table{border-collapse:collapse;width:100%;font-size:13px;margin:8px 0 4px}th,td{padding:6px 9px;text-align:left;border-bottom:1px solid var(--border);vertical-align:top}
  th{background:var(--surface-2);font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}tr.flag td{background:var(--bad-soft)}
  .table-wrap{overflow-x:auto}.muted,.caption{color:var(--text-2)}.caption{font-size:12px}
  .insights{display:grid;gap:8px;margin:10px 0}.insight{padding:10px 12px;border-radius:8px;background:var(--surface-2);border-left:3px solid var(--text-3)}
  .insight.good{border-left-color:var(--good)}.insight.bad{border-left-color:var(--bad)}.insight.warn{border-left-color:var(--warn)}.insight b{display:block}
  .tag{font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--text-3)}
  .fig-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:10px 0}.fig{border:1px solid var(--border);border-radius:10px;padding:10px 12px}
  .fig .l{font-size:12px;color:var(--text-2)}.fig .v{font-size:20px;font-weight:700}
  .chart{display:block;max-width:100%;height:auto}.grid{stroke:var(--grid)}.grid.zero{stroke:var(--border)}.axis-label{fill:var(--text-3);font-size:11px;font-family:var(--font)}
  .series-line{fill:none;stroke:var(--series-1);stroke-width:2}.series-area{fill:color-mix(in srgb,var(--series-1) 12%,transparent)}.series-dot{fill:var(--series-1);stroke:#fff;stroke-width:1.5}
  .trend-line{stroke:var(--text-3);stroke-width:1.5;stroke-dasharray:5 4}.anomaly-ring{fill:none;stroke:var(--critical);stroke-width:2}
  .crosshair,.hover-dot{display:none}.bar{fill:var(--series-1)}.bar.other{fill:var(--cat-other)}.bar-label{fill:var(--text);font-size:12px;font-family:var(--font)}.bar-value{fill:var(--text-2);font-size:12px;font-family:var(--font)}
  .bar.muted{opacity:.4}
  .sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
  .heat-cell{stroke:#fff;stroke-width:2}.heat-val{font-size:11px;font-family:var(--font);fill:var(--heat-ink-a)}.heat-val.s5,.heat-val.s6,.heat-val.s7,.heat-val.s8{fill:var(--heat-ink-b)}
  .heat-empty{fill:var(--surface-2)}.heat-none{fill:var(--text-3);font-size:12px}
  .heat-cell.s0{fill:var(--seq-0)}.heat-cell.s1{fill:var(--seq-1)}.heat-cell.s2{fill:var(--seq-2)}.heat-cell.s3{fill:var(--seq-3)}.heat-cell.s4{fill:var(--seq-4)}.heat-cell.s5{fill:var(--seq-5)}.heat-cell.s6{fill:var(--seq-6)}.heat-cell.s7{fill:var(--seq-7)}.heat-cell.s8{fill:var(--seq-8)}
  .heat-legend{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-2);margin-top:8px;flex-wrap:wrap}.heat-legend .ramp{display:inline-flex;gap:2px}.heat-legend .ramp i{width:18px;height:10px;border-radius:2px}
  .heat-legend .ramp i.s0{background:var(--seq-0);box-shadow:inset 0 0 0 1px var(--border)}.heat-legend .ramp i.s1{background:var(--seq-1)}.heat-legend .ramp i.s2{background:var(--seq-2)}.heat-legend .ramp i.s3{background:var(--seq-3)}.heat-legend .ramp i.s4{background:var(--seq-4)}.heat-legend .ramp i.s5{background:var(--seq-5)}.heat-legend .ramp i.s6{background:var(--seq-6)}.heat-legend .ramp i.s7{background:var(--seq-7)}.heat-legend .ramp i.s8{background:var(--seq-8)}
  .heat-legend .none{display:inline-grid;place-items:center;width:18px;height:10px;border-radius:2px;background:var(--surface-2);color:var(--text-3);font-size:10px;line-height:1;margin-left:10px}
  .narrative{font-family:Georgia,"Times New Roman",serif;font-size:15.5px;line-height:1.65;max-width:820px}
  .narrative h1,.narrative h2,.narrative h3,.narrative .fig,.narrative figcaption,.narrative .r-meta,.narrative .nr-kicker,.narrative .caption{font-family:var(--font)}
  .nr-title{border-bottom:3px solid var(--cat-1);padding-bottom:14px;margin-bottom:8px}.nr-kicker{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent-ink)}
  .narrative h1{font-size:30px}.narrative h2{border-bottom:none;margin-top:30px}.narrative .lead{font-size:17px}
  .fig-block{margin:18px 0 22px;padding:14px 16px 10px;border:1px solid var(--border);border-radius:10px}.fig-block figcaption{font-size:12.5px;color:var(--text-2);margin-top:6px}
  .narrative ul,.narrative ol{padding-left:22px}.narrative li{margin:6px 0}.recs li{margin:10px 0}
  @media print{.report{padding:0}h2{break-after:avoid}table,.chart-box,.insight,.fig,.fig-block{break-inside:avoid}}`;

  /** type: 'business' (plain-language) or 'technical'. */
  function exportHTML(ds, A, meta, type) {
    const business = type === 'business';
    const body = business ? DL.narrative.build(ds, A, meta) : build(ds, A, meta);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${business ? 'Business' : 'Technical'} report — ${esc(meta.fileName)}</title><style>${EXPORT_CSS}</style></head><body><article class="report${business ? ' narrative' : ''}">${body}</article></body></html>`;
  }

  DL.report = { build, exportHTML, anomalyTable, insightHTML, table, sensitivityTable };
})(window.DL);

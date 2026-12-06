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

  function chartSVG(fn, opts) {
    const box = document.createElement('div');
    box.style.width = '880px';
    fn(box, opts);
    return `<div class="chart-box">${box.innerHTML}</div>`;
  }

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
      if (dateIdx >= 0) cells.push(esc(V().fmtDate(r[dateIdx])));
      if (dimIdx >= 0) cells.push(esc(r[dimIdx] == null ? '—' : r[dimIdx]));
      const ratio = a.typical ? a.value / a.typical : null;
      cells.push(esc(col.name), `<b>${esc(F().value(a.value, col))}</b>`, a.typical == null ? '—' : esc(F().value(a.typical, col)),
        esc(kindLabel[a.kind] + (a.kind === 'outlier' ? (a.direction === 'high' ? ' (high' : ' (low') + (ratio && Math.abs(ratio) >= 2 ? `, ${Math.abs(ratio).toFixed(1)}× typical)` : ')') : '')));
      return cells;
    });
    const nIdx = head.indexOf('Value');
    return table(head, rows, [0, nIdx, nIdx + 1]);
  }

  function build(ds, A, meta) {
    const cols = ds.columns, val = A.validation;
    const pc = A.primary >= 0 ? cols[A.primary] : null;
    const parts = [];
    const now = new Date();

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
        if (g) figs.push([`${pc.name} growth (trend)`, F().pct(g.trendChange)], [`Best ${A.time.gran}`, `${g.best.label}`]);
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
      <p>${meta.merge ? `Merged from ${meta.merge.files.filter(f => f.included).length} of ${meta.merge.files.length} files (${esc(meta.merge.files.map(f => f.label + (f.included ? ` – ${f.mergedRows} rows` : ` – skipped: ${f.reason}`)).join('; '))}); ${meta.merge.duplicatesAcross} cross-file duplicate(s) removed. The combined table` : 'The raw file'} contained ${meta.rawLines.toLocaleString()} lines. After cleaning, ${A.n.toLocaleString()} records across ${cols.length} columns remain.</p>
      ${ds.log.length ? table(['Step', 'Affected', 'Detail'], ds.log.map(l => [esc(l.step), l.count == null ? '' : l.count.toLocaleString(), esc(l.detail)]), [1]) : '<p>No cleaning was required.</p>'}`);

    // ---------- 4. Key figures ----------
    if (A.measures.length) {
      parts.push(`<h2>4. Key figures</h2>
        ${table(['Measure', 'Count', 'Total', 'Average', 'Median', 'Min', 'Max', 'Std dev'], A.measures.map(i => {
          const s = A.profiles[i].stats, c = cols[i], sum = AN().aggKind(c) === 'sum';
          return [`<b>${esc(c.name)}</b>`, s.count.toLocaleString(), sum ? esc(F().value(s.sum, c)) : '<span class="muted">n/a</span>', esc(F().value(s.mean, c)), esc(F().value(s.median, c)), esc(F().value(s.min, c)), esc(F().value(s.max, c)), esc(F().value(s.std, c))];
        }), [1, 2, 3, 4, 5, 6, 7])}
        <p class="caption">"Total" is only shown for additive measures; rates, prices and scores are averaged.</p>`);
    }

    // ---------- 5. Trends ----------
    let sec = 5;
    if (A.time) {
      const T = A.time;
      parts.push(`<h2>${sec++}. Trends &amp; growth</h2><p>Period covered: <b>${esc(V().fmtDate(T.minT))}</b> to <b>${esc(V().fmtDate(T.maxT))}</b>, grouped by ${T.gran} using "${esc(T.dateName)}".${T.win.excluded ? ` ${T.win.excluded} record(s) with future or stray dates were excluded from trend lines.` : ''}</p>`);
      parts.push(table(['Metric', 'First period', 'Last period', 'Trend change', '2nd half vs 1st', `Avg ${T.gran} change`, `Best ${T.gran}`, `Worst ${T.gran}`, 'Direction'],
        T.metrics.filter(m => m.growth).map(m => {
          const g = m.growth, c = cols[m.col];
          return [`<b>${esc((m.agg === 'mean' ? 'Avg ' : '') + m.name)}</b>`, esc(F().value(g.first.value, c)), esc(F().value(g.last.value, c)), F().pct(g.trendChange), F().pct(g.halfChange), F().pct(g.avgChange), `${esc(g.best.label)}<br><span class="muted">${esc(F().value(g.best.value, c))}</span>`, `${esc(g.worst.label)}<br><span class="muted">${esc(F().value(g.worst.value, c))}</span>`, g.direction === 'up' ? '▲ Up' : g.direction === 'down' ? '▼ Down' : '■ Flat'];
        }), [1, 2, 3, 4, 5]));
      T.metrics.slice(0, 3).forEach(m => {
        if (!m.growth) return;
        const c = cols[m.col];
        const an = m.anomalies.map(a => a.i);
        parts.push(`<h3>${esc((m.agg === 'mean' ? 'Average ' : '') + m.name)} by ${T.gran}</h3>`);
        parts.push(chartSVG(DL.charts.line, { points: m.series, name: m.name, fmt: v => F().value(v, c), trend: { slope: m.growth.slope, intercept: m.growth.intercept }, anomalies: an, height: 260 }));
        parts.push(`<p class="caption">Solid line: ${esc(m.name)}. Dashed line: linear trend (R² ${m.growth.r2.toFixed(2)}).${an.length ? ' Red rings mark unusual periods.' : ''}</p>`);
      });
    }

    // ---------- Segments ----------
    if (A.segments.length && pc) {
      parts.push(`<h2>${sec++}. Segment analysis</h2><p>How ${esc(pc.name)} splits across the main categories in the data.</p>`);
      A.segments.slice(0, 3).forEach(s => {
        const mean = AN().aggKind(pc) === 'mean';
        parts.push(`<h3>${esc(pc.name)} by ${esc(s.name)}</h3>`);
        parts.push(chartSVG(DL.charts.bars, { items: s.groups.map(g => ({ label: g.key, value: g.value, share: g.share, count: g.count })), name: pc.name, fmt: v => F().value(v, pc), mean, max: 10 }));
        parts.push(table([s.name, mean ? `Avg ${pc.name}` : pc.name, 'Share', 'Records'], s.groups.slice(0, 15).map(g => [esc(g.key), esc(F().value(g.value, pc)), g.share == null ? '—' : F().share(g.share), g.count.toLocaleString()]), [1, 2, 3]));
      });
    }

    // ---------- Correlations ----------
    parts.push(`<h2>${sec++}. Relationships between measures</h2>`);
    if (A.correlations.length) parts.push(table(['Measure A', 'Measure B', 'Correlation (r)', 'Strength', 'Rows'], A.correlations.slice(0, 12).map(c => [esc(c.a), esc(c.b), c.r.toFixed(2), `${Math.abs(c.r) >= 0.8 ? 'Very strong' : Math.abs(c.r) >= 0.65 ? 'Strong' : 'Moderate'} ${c.r > 0 ? 'positive' : 'negative'}`, c.n.toLocaleString()]), [2, 4]) + '<p class="caption">Correlation shows measures moving together; it does not prove that one causes the other.</p>');
    else parts.push('<p>No moderate or strong relationships (|r| ≥ 0.5) were found between numeric measures.</p>');

    // ---------- Anomalies ----------
    parts.push(`<h2>${sec++}. Anomalies</h2>`);
    if (A.anomalies.total) {
      parts.push(`<p>${A.anomalies.total} value(s) were flagged as unusual. Outliers are judged with a robust (median-based) score, on a log scale for skewed measures, and must also sit outside the normal interquartile range. "Source line" is the line number in the original file.</p>`);
      parts.push(anomalyTable(ds, A.anomalies.items.slice(0, 40)));
      if (A.anomalies.total > 40) parts.push(`<p class="caption">Showing the 40 most extreme of ${A.anomalies.total}.</p>`);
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

    // ---------- Method ----------
    parts.push(`<h2>${sec++}. Method &amp; notes</h2><ul>
      <li>All processing happened locally in the browser; no data was uploaded anywhere.</li>
      <li>Additive measures (sales, revenue, units…) are summed per period; rates, prices and scores are averaged.</li>
      <li>Trend change is measured on a straight-line fit across all periods, which is less sensitive to a single unusual first or last period than a simple first-vs-last comparison.</li>
      <li>The most recent period may be incomplete; treat its change versus the previous period with caution.</li>
      <li>ID-like columns (${esc(cols.filter(c => c.role === 'id').map(c => c.name).join(', ') || 'none')}) were kept but not analysed as measures.</li></ul>`);

    return parts.join('\n');
  }

  function insightHTML(i) {
    return `<div class="insight ${i.tone}"><div><span class="tag">${esc(i.type)}</span><b>${esc(i.title)}</b><span>${esc(i.text)}</span></div></div>`;
  }

  const EXPORT_CSS = `
  :root{--text:#191919;--text-2:#5c6370;--text-3:#8a909a;--border:#e2e5ea;--surface:#fff;--surface-2:#f4f5f8;--series-1:#257de0;--series-area:rgba(37,125,224,.1);--grid:#eceef2;--good:#0a8a1f;--bad:#c62f30;--warn:#b37400;--critical:#dc3c3d;--bad-soft:#fdecec;--font:"Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif}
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
  .series-line{fill:none;stroke:var(--series-1);stroke-width:2}.series-area{fill:var(--series-area)}.series-dot{fill:var(--series-1);stroke:#fff;stroke-width:1.5}
  .trend-line{stroke:var(--text-3);stroke-width:1.5;stroke-dasharray:5 4}.anomaly-ring{fill:none;stroke:var(--critical);stroke-width:2}
  .crosshair,.hover-dot{display:none}.bar{fill:var(--series-1)}.bar.other{fill:var(--text-3)}.bar-label{fill:var(--text);font-size:12px;font-family:var(--font)}.bar-value{fill:var(--text-2);font-size:12px;font-family:var(--font)}
  .bar.muted{opacity:.4}
  .narrative{font-family:Georgia,"Times New Roman",serif;font-size:15.5px;line-height:1.65;max-width:820px}
  .narrative h1,.narrative h2,.narrative h3,.narrative .fig,.narrative figcaption,.narrative .r-meta,.narrative .nr-kicker,.narrative .caption{font-family:var(--font)}
  .nr-title{border-bottom:3px solid var(--series-1);padding-bottom:14px;margin-bottom:8px}.nr-kicker{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--series-1)}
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

  DL.report = { build, exportHTML, anomalyTable, insightHTML, table };
})(window.DL);

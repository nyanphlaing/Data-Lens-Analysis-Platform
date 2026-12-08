/* Data Lens — plain-language "business" report: a traditional written report with numbered figures,
   findings, issues and recommendations. Generated entirely from the analysis results. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = s => DL.util.esc(s);
  const F = () => DL.fmt;
  const V = () => DL.values;
  const AN = () => DL.analyzer;

  // ---------- wording helpers ----------
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const pctAbs = v => `${Math.abs(v * 100) >= 10 ? Math.round(Math.abs(v * 100)) : Math.abs(v * 100).toFixed(1)}%`;
  function change(v) {
    if (v == null || !isFinite(v)) return 'unchanged';
    if (Math.abs(v) < 0.02) return 'roughly flat';
    return `${v > 0 ? 'up' : 'down'} ${pctAbs(v)}`;
  }
  function times(a, b) {
    if (!b) return '';
    const r = a / b;
    return r >= 2 ? `about ${r >= 10 ? Math.round(r) : r.toFixed(1)} times` : r <= 0.5 && r > 0 ? `about ${Math.round((1 - r) * 100)}% below` : '';
  }
  function prettyName(file) {
    return file.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase());
  }
  const dateLong = t => { const d = new Date(t); return `${d.getUTCDate()} ${V().MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  const coarser = { day: 'week', week: 'month', month: 'quarter', quarter: 'year', year: null };

  // ---------- figures ----------
  function makeFigures() {
    let n = 0;
    return (svgHTML, caption) => { n++; return { n, html: `<figure class="fig-block">${svgHTML}<figcaption><b>Figure ${n}.</b> ${esc(caption)}</figcaption></figure>` }; };
  }
  // color: the measure's own colour (same as on the dashboard), applied to the chart's series.
  function draw(fn, opts, color) {
    const box = document.createElement('div');
    fn(box, Object.assign({ width: 760 }, opts));
    return color ? `<div style="--series-1:${color}">${box.innerHTML}</div>` : box.innerHTML;
  }

  function mergeSentence(r) {
    const inc = r.files.filter(f => f.included && !f.lookup);
    const look = r.files.filter(f => f.lookup);
    return `${inc.length === 1 ? `The data came from ${esc(inc[0].label)}` : `The data was combined from ${plural(inc.length, 'file')} (${inc.map(f => esc(f.label)).join(', ')}), lining up columns with matching or equivalent names`}${r.duplicatesAcross ? ` and counting ${plural(r.duplicatesAcross, 'record')} that appeared in more than one file only once` : ''}.${look.map(f => ` ${esc(f.label)} was used as a lookup table, adding "${esc(f.lookup.column)}" to ${f.lookup.matched.toLocaleString()} of ${f.lookup.total.toLocaleString()} records by matching ${esc(f.lookup.key)}.`).join('')}${r.files.filter(f => !f.included).map(f => ` ${esc(f.label)} was left out (${esc(String(f.reason || 'it did not fit').replace(/^./, c => c.toLowerCase()))}).`).join('')}`;
  }

  function build(ds, A, meta) {
    const cols = ds.columns, out = [];
    const fig = makeFigures();
    const pc = A.primary >= 0 ? cols[A.primary] : null;
    const pName = pc ? pc.name : 'records';
    const pColor = DL.charts.metricColor(A, A.primary);
    const fv = v => F().value(v, pc);
    const isMean = pc && AN().aggKind(pc) === 'mean';
    const ps = pc ? A.profiles[A.primary].stats : null;
    const T = A.time;
    const tm = T ? T.metrics.find(m => m.col === A.primary) : null;
    const g = tm && tm.growth;
    const gran = T ? T.gran : '';
    const seg = A.segments[0];
    const recs = [];      // recommendations collected along the way
    const issues = [];    // plain-language issue bullets

    // Segment growth: compare each group's second half with its first half.
    let segGrowth = [];
    if (T && seg && pc) {
      segGrowth = seg.groups.filter(x => x.key !== '(missing)').slice(0, 8).map(grp => {
        const rows = [];
        ds.rows.forEach((r, i) => { const k = r[seg.dim]; if (k != null && String(typeof k === 'boolean' ? (k ? 'Yes' : 'No') : k) === grp.key) rows.push(i); });
        const ser = AN().timeSeries(ds, T.dateIdx, A.primary, gran, rows, T.win);
        const gg = ser.length > 3 ? AN().growth(ser) : null;
        return { key: grp.key, change: gg ? gg.halfChange : null };
      }).filter(x => x.change != null && isFinite(x.change)).sort((a, b) => b.change - a.change);
    }

    // ---------- Title page ----------
    const title = pc ? `${cap(pName)} Performance Report` : `${prettyName(meta.fileName)} Report`;
    out.push(`<header class="nr-title"><div class="nr-kicker">Business report</div><h1>${esc(title)}</h1>
      <div class="r-meta">Source: ${esc(meta.fileName)}${T ? ` · Period: ${esc(dateLong(T.minT))} – ${esc(dateLong(T.maxT))}` : ''} · Prepared ${esc(dateLong(Date.now()))}</div></header>`);

    // ---------- 1. Summary ----------
    const sum = [];
    sum.push(`This report reviews ${plural(A.n, 'record')} from <i>${esc(meta.fileName)}</i>${T ? `, covering ${esc(dateLong(T.minT))} to ${esc(dateLong(T.maxT))}` : ''}.`);
    if (pc) sum.push(isMean ? `Average ${esc(pName)} was <b>${esc(fv(ps.mean))}</b>.` : `Total ${esc(pName)} came to <b>${esc(fv(ps.sum))}</b>, an average of ${esc(fv(ps.mean))} per record.`);
    if (g) {
      if (g.direction === 'flat') sum.push(`${cap(esc(pName))} held broadly steady over the period.`);
      else sum.push(`${cap(esc(pName))} ${g.direction === 'up' ? 'grew' : 'fell'} by about <b>${pctAbs(g.trendChange)}</b> over the period, based on the overall trend, and ${esc(g.best.label)} was the strongest ${gran}.`);
    }
    if (seg && pc && seg.groups[0] && seg.groups[0].share != null) sum.push(`${esc(seg.groups[0].key)} was the largest ${esc(seg.name.toLowerCase())}, contributing ${pctAbs(seg.groups[0].share)} of the total.`);
    if (A.anomalies.total) sum.push(`${plural(A.anomalies.total, 'unusual record')} ${A.anomalies.total === 1 ? 'was' : 'were'} found and should be checked before the figures are relied upon.`);
    out.push(`<h2>1. Summary</h2><p class="lead">${sum.join(' ')}</p>`);

    const tiles = [];
    if (pc) tiles.push([isMean ? `Average ${pName}` : `Total ${pName}`, isMean ? fv(ps.mean) : fv(ps.sum)]);
    if (g) tiles.push(['Growth over period', `${g.trendChange >= 0 ? '+' : '−'}${pctAbs(g.trendChange)}`], [`Best ${gran}`, g.best.label]);
    if (seg && seg.groups[0]) tiles.push([`Top ${seg.name}`, seg.groups[0].key]);
    tiles.push(['Records reviewed', A.n.toLocaleString()]);
    out.push(`<div class="fig-grid">${tiles.slice(0, 5).map(t => `<div class="fig"><div class="l">${esc(t[0])}</div><div class="v">${esc(t[1])}</div></div>`).join('')}</div>`);

    // ---------- 2. Performance over time ----------
    let sec = 2;
    if (T && tm && g) {
      out.push(`<h2>${sec++}. Performance over time</h2>`);
      const p = [];
      p.push(`${cap(esc(isMean ? 'average ' + pName : pName))} started the period at ${esc(fv(g.first.value))} in ${esc(g.first.label)} and ended at ${esc(fv(g.last.value))} in ${esc(g.last.label)}.`);
      if (g.halfChange != null) p.push(`Comparing the two halves of the period, the second half was ${change(g.halfChange)} on the first.`);
      p.push(`The best ${gran} was ${esc(g.best.label)} (${esc(fv(g.best.value))}) and the weakest was ${esc(g.worst.label)} (${esc(fv(g.worst.value))}).`);
      if (g.r2 < 0.3 && g.direction !== 'flat') p.push(`Results varied a good deal from ${gran} to ${gran}, so the overall trend should be read as a general direction rather than a steady pattern.`);
      out.push(`<p>${p.join(' ')}</p>`);
      const f1 = fig(draw(DL.charts.line, { points: tm.series, name: pName, fmt: fv, trend: { slope: g.slope, intercept: g.intercept }, anomalies: tm.anomalies.map(a => a.i), height: 270 }, pColor),
        `${cap(isMean ? 'average ' + pName : pName)} by ${gran}. The dashed line shows the overall trend${tm.anomalies.length ? '; circled points are unusual ' + gran + 's' : ''}.`);
      out.push(f1.html);

      // Coarser roll-up (e.g. quarters) as a column chart.
      const cg = coarser[gran];
      if (cg) {
        const cs = AN().timeSeries(ds, T.dateIdx, A.primary, cg, null, T.win);
        if (cs.length >= 2 && cs.length <= 16) {
          const cgG = AN().growth(cs);
          const best = cs.reduce((a, b) => ((b.value ?? -Infinity) > (a.value ?? -Infinity) ? b : a));
          out.push(`<p>Grouped by ${cg}, ${esc(best.label)} was the strongest ${cg} at ${esc(fv(best.value))}${cgG && cgG.lastChange != null ? `, and the most recent ${cg} (${esc(cs[cs.length - 1].label)}) was ${change(cgG.lastChange)} on the one before it` : ''}.</p>`);
          out.push(fig(draw(DL.charts.columns, { items: cs.map(p2 => ({ label: p2.label, value: p2.value, count: p2.count })), name: pName, fmt: fv, highlight: cs.indexOf(best) }, pColor), `${cap(isMean ? 'average ' + pName : pName)} by ${cg}. The strongest ${cg} is highlighted.`).html);
        }
      }
      if (g.direction === 'up') recs.push(`<b>Build on the growth.</b> ${cap(esc(pName))} is trending upward. Look at what drove the strongest ${gran} (${esc(g.best.label)}) and see whether it can be repeated.`);
      else if (g.direction === 'down') recs.push(`<b>Address the decline.</b> ${cap(esc(pName))} is trending downward. Review what changed after the strongest ${gran} (${esc(g.best.label)}) and set a target for recovery.`);
      else recs.push(`<b>Set growth targets.</b> ${cap(esc(pName))} has been flat. Agree specific targets and actions if growth is expected.`);

      // Secondary metric(s)
      const others = T.metrics.filter(m => m.col !== A.primary && m.growth && m.growth.direction !== 'flat').slice(0, 3);
      if (others.length) {
        out.push(`<h3>Other measures</h3><ul>${others.map(m => `<li><b>${esc(m.agg === 'mean' ? 'Average ' + m.name.toLowerCase() : m.name)}:</b> ${m.growth.direction === 'up' ? 'rising' : 'falling'}, ${change(m.growth.trendChange)} over the period.</li>`).join('')}</ul>`);
      }
    } else if (!T) {
      out.push(`<h2>${sec++}. Performance over time</h2><p>The data has no date column, so changes over time could not be measured. Adding a date (for example the order or transaction date) would allow growth to be tracked in future reports.</p>`);
      recs.push('<b>Record dates.</b> Include a date for each record so that growth and trends can be tracked.');
    }

    // ---------- 3. Breakdown ----------
    if (A.segments.length && pc) {
      out.push(`<h2>${sec++}. Where the results come from</h2>`);
      A.segments.slice(0, 2).forEach((s, si) => {
        const grp = s.groups.filter(x => x.key !== '(missing)');
        if (grp.length < 2) return;
        const top = grp[0], bot = grp[grp.length - 1];
        const p = [];
        if (top.share != null) {
          p.push(`By ${esc(s.name.toLowerCase())}, <b>${esc(top.key)}</b> contributed the most (${esc(fv(top.value))}, or ${pctAbs(top.share)} of the total), while ${esc(bot.key)} contributed the least (${pctAbs(bot.share)}).`);
          const t = times(top.value, bot.value);
          if (t && t.includes('times')) p.push(`The leading ${esc(s.name.toLowerCase())} brought in ${t} as much as the smallest.`);
        } else p.push(`By ${esc(s.name.toLowerCase())}, average ${esc(pName)} was highest for <b>${esc(top.key)}</b> (${esc(fv(top.value))}) and lowest for ${esc(bot.key)} (${esc(fv(bot.value))}).`);
        if (si === 0 && segGrowth.length >= 2) {
          const up = segGrowth[0], down = segGrowth[segGrowth.length - 1];
          p.push(`Over time, ${esc(up.key)} improved the most (${change(up.change)} in the second half of the period)${down.change < 0 ? `, while ${esc(down.key)} weakened (${change(down.change)})` : `, and ${esc(down.key)} improved the least (${change(down.change)})`}.`);
          if (up.change > 0.1) recs.push(`<b>Back the fastest-growing ${esc(s.name.toLowerCase())}.</b> ${esc(up.key)} improved ${pctAbs(up.change)} between the first and second half of the period; consider directing more resources there.`);
          if (down.change < -0.05) recs.push(`<b>Review ${esc(down.key)}.</b> Its ${esc(pName)} fell ${pctAbs(down.change)} in the second half of the period.`);
        }
        out.push(`<p>${p.join(' ')}</p>`);
        out.push(fig(draw(DL.charts.bars, { items: s.groups.map(x => ({ label: x.key, value: x.value, share: x.share, count: x.count })), name: pName, fmt: fv, mean: isMean, max: 8 }, pColor),
          `${cap(isMean ? 'average ' + pName : pName)} by ${s.name.toLowerCase()}${top.share != null ? ', with each group\'s share of the total' : ''}.`).html);
        // Heatmap: the same split over time, at a grain coarse enough to stay readable (12 periods or fewer).
        if (si === 0 && T) {
          let hg = gran;
          while (hg && AN().timeSeries(ds, T.dateIdx, A.primary, hg, null, T.win).length > 12) hg = coarser[hg];
          const ht = hg && AN().segmentTime(ds, T.dateIdx, s.dim, A.primary, hg, null, T.win, 12, 8);
          if (ht && ht.cols.length >= 2 && grp.length >= 2) {
            out.push(fig(draw(DL.charts.heatmap, { rows: ht.rows, cols: ht.cols, name: pName, fmt: fv }),
              `${cap(isMean ? 'average ' + pName : pName)} by ${s.name.toLowerCase()} and ${hg}. Each square is one ${s.name.toLowerCase()} in one ${hg}; the scale runs from the lowest to the highest values${ht.groups > 8 ? ` (largest 8 of ${ht.groups} shown)` : ''}.`).html);
          }
        }
        if (top.share != null && top.share > 0.4 && grp.length > 2) recs.push(`<b>Reduce reliance on ${esc(top.key)}.</b> It accounts for ${pctAbs(top.share)} of ${esc(pName)}, so a setback there would have a large effect on the overall result.`);
      });
    }

    // ---------- 4. Relationships ----------
    const strong = A.correlations.filter(c => Math.abs(c.r) >= 0.6).slice(0, 3);
    if (strong.length) {
      out.push(`<h2>${sec++}. Links between measures</h2><ul>${strong.map(c => `<li>Records with higher ${esc(c.a.toLowerCase())} tend to have ${c.r > 0 ? 'higher' : 'lower'} ${esc(c.b.toLowerCase())}${Math.abs(c.r) >= 0.8 ? ' — a very consistent pattern' : ''}.</li>`).join('')}</ul><p class="caption">These are associations in the data, not proof that one causes the other.</p>`);
    }

    // ---------- 5. Issues ----------
    const kindText = (a) => {
      const r = ds.rows[a.row], c = cols[a.col];
      const when = T && r[T.dateIdx] != null ? `On ${dateLong(r[T.dateIdx])}, ` : '';
      const where = seg && r[seg.dim] != null ? ` (${seg.name}: ${r[seg.dim]})` : '';
      if (a.kind === 'future-date') return `${esc(c.name)} is set in the future (${esc(dateLong(a.value))}) on line ${ds.sourceRows[a.row]} — likely a typing error.`;
      if (a.kind === 'negative') return `${esc(when)}a record${esc(where)} shows a negative ${esc(c.name.toLowerCase())} of ${esc(F().value(a.value, c))}. This may be a refund or a mistake.`;
      const t = times(a.value, a.typical);
      return `${esc(when)}a record${esc(where)} shows ${esc(c.name.toLowerCase())} of <b>${esc(F().value(a.value, c))}</b>${t ? `, ${t} the typical value of ${esc(F().value(a.typical, c))}` : ''}.`;
    };
    A.anomalies.items.filter((a, i, arr) => arr.findIndex(b => b.row === a.row) === i).slice(0, 5).forEach(a => issues.push(kindText(a)));
    if (tm) tm.anomalies.slice(0, 2).forEach(a => issues.push(`${esc(a.label)} was unusually ${a.z > 0 ? 'strong' : 'weak'}: ${esc(pName)} was ${esc(fv(a.value))} against roughly ${esc(fv(a.expected))} expected from the trend.`));
    out.push(`<h2>${sec++}. Issues needing attention</h2>`);
    if (issues.length) {
      out.push(`<p>The following ${issues.length === 1 ? 'item stands' : 'items stand'} out from the normal pattern and should be confirmed with the people who own the data:</p><ul class="issues">${issues.map(i => `<li>${i}</li>`).join('')}</ul>`);
      if (A.anomalies.total > 5) out.push(`<p class="caption">${A.anomalies.total} unusual values were found in total; the full list is in the technical report.</p>`);
      if (A.anomalies.total) recs.push(`<b>Verify unusual records.</b> Check the ${plural(A.anomalies.total, 'flagged value')} at source; large one-off values can distort totals and trends.`);
    } else out.push('<p>No unusual records or periods were found. The data follows a consistent pattern.</p>');

    // Data quality → recommendations
    const gaps = cols.filter(c => c.missing / Math.max(1, A.n) > 0.1);
    if (gaps.length) recs.push(`<b>Improve data capture.</b> ${gaps.map(c => esc(c.name)).join(', ')} ${gaps.length === 1 ? 'is' : 'are'} missing in more than 10% of records.`);
    if (g && g.lastChange != null) recs.push(`<b>Confirm the latest ${gran}.</b> ${esc(g.last.label)} may not be complete yet; recheck it before comparing it with earlier ${gran}s.`);

    // ---------- 6. Conclusions ----------
    out.push(`<h2>${sec++}. Conclusions and recommendations</h2>`);
    const concl = [];
    if (g) concl.push(g.direction === 'up' ? `Overall, ${esc(pName)} is moving in the right direction.` : g.direction === 'down' ? `Overall, ${esc(pName)} is moving in the wrong direction and needs attention.` : `Overall, ${esc(pName)} has been stable.`);
    if (seg && seg.groups[0] && seg.groups[0].share != null) concl.push(`Results depend most on ${esc(seg.groups[0].key)}.`);
    concl.push(A.validation.score >= 80 ? 'The data is of good quality, so these findings can be used with reasonable confidence.' : 'Some data quality issues were found, so these findings should be treated with caution.');
    out.push(`<p>${concl.join(' ')}</p><ol class="recs">${recs.slice(0, 6).map(r => `<li>${r}</li>`).join('')}</ol>`);

    // ---------- About the data ----------
    const cleaned = ds.log.filter(l => /Removed|Repaired|Unified|Standardised|blanked/.test(l.step)).map(l => l.step.toLowerCase()).slice(0, 4);
    out.push(`<h2>About the data</h2><p class="caption">${meta.merge ? mergeSentence(meta.merge) : `The source file contained ${plural(meta.rawLines, 'line')}.`}${meta.currency && meta.currency.converted ? ` All amounts are shown in ${esc(DL.currency.label(meta.currency.target))}${meta.currency.rates ? `, converted using ${esc(meta.currency.source || 'exchange rates confirmed by the user')} (${esc(meta.currency.rates)})` : ''}.` : meta.currency && meta.currency.mixed ? ' <b>Note:</b> the amounts are in more than one currency and were not converted, so totals mix currencies.' : ''}${meta.scale && meta.scale.applied.length ? ` Some files recorded values in a different unit or scale, so they were rescaled to match the others (${esc(meta.scale.applied.join('; '))}).` : ''}${meta.scale && meta.scale.kept.length ? ` <b>Note:</b> ${esc(meta.scale.kept.join(', '))} may be in a different unit or scale from the other files and ${meta.scale.kept.length === 1 ? 'was' : 'were'} not adjusted, so totals may be affected.` : ''} Before analysis it was checked and cleaned automatically${cleaned.length ? ` (${cleaned.join('; ')})` : ''}, leaving ${plural(A.n, 'record')}. The data quality score is ${A.validation.score}/100. ${isMean ? `${cap(esc(pName))} is reported as an average because it is a rate or price.` : ''} All processing was done on this computer; no data was sent elsewhere${meta.currency && meta.currency.live ? ' (only currency codes were sent to look up exchange rates)' : ''}.</p>`);

    return out.filter(Boolean).join('\n');
  }

  DL.narrative = { build };
})(window.DL);

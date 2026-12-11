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
  const dayOf = (t, unit) => (unit ? V().fmtDate(t, unit) : dateLong(t));   // yearly data shows "2024", not "1 Jan 2024"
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
    // The Source File column says where a row came from, not what drives results: shown only if nothing else is available,
    // and never used for advice.
    const real = A.segments.filter(s => !cols[s.dim].source);
    const segs = real.length ? real : A.segments;
    const seg = segs[0];
    const advise = real.length > 0;
    const H = A.headline, S = A.sensitivity, mood = A.polarity;   // mood: +1 a rise is good, −1 bad, 0 unknown
    const higher = h => (h.direction === 'flat' ? 'about the same as' : `<b>${pctAbs(h.change)} ${h.change > 0 ? 'higher' : 'lower'}</b> than`);
    const recs = [];      // recommendations collected along the way
    const issues = [];    // plain-language issue bullets

    // Segment growth: compare each group's second half with its first half.
    let segGrowth = [];
    if (T && seg && pc) {
      segGrowth = seg.groups.filter(x => x.key !== '(missing)').slice(0, 8).map(grp => {
        const rows = [];
        ds.rows.forEach((r, i) => { const k = r[seg.dim]; if (k != null && String(typeof k === 'boolean' ? (k ? 'Yes' : 'No') : k) === grp.key) rows.push(i); });
        // Same two halves of the calendar for every group; records flagged for checking are left out.
        const clean = S ? rows.filter(i => !S.drop.has(i)) : rows;
        const hv = tm ? AN().halves(tm.series, gran, T.win) : null;
        if (!hv) return { key: grp.key, change: null };
        const h1 = AN().windowValue(ds, T.dateIdx, A.primary, hv[0], hv[1], clean), h2 = AN().windowValue(ds, T.dateIdx, A.primary, hv[2], hv[3], clean);
        return { key: grp.key, change: h1.n >= 3 && h2.n >= 3 && h1.value > 0 ? (h2.value - h1.value) / h1.value : null };
      }).filter(x => x.change != null && isFinite(x.change)).sort((a, b) => b.change - a.change);
    }

    // ---------- Title page ----------
    const title = pc ? `${cap(pName)} Performance Report` : `${prettyName(meta.fileName)} Report`;
    out.push(`<header class="nr-title"><div class="nr-kicker">Business report</div><h1>${esc(title)}</h1>
      <div class="r-meta">Source: ${esc(meta.fileName)}${T ? ` · Period: ${esc(dayOf(T.minT, T.unit))} – ${esc(dayOf(T.maxT, T.unit))}` : ''} · Prepared ${esc(dateLong(Date.now()))}</div></header>`);

    // ---------- 1. Summary ----------
    const sum = [];
    sum.push(`This report reviews ${plural(A.n, 'record')} from <i>${esc(meta.fileName)}</i>${T ? `, covering ${esc(dayOf(T.minT, T.unit))} to ${esc(dayOf(T.maxT, T.unit))}` : ''}.`);
    if (pc) sum.push(isMean ? `Average ${esc(pName)} was <b>${esc(fv(ps.mean))}</b>.` : `Total ${esc(pName)} came to <b>${esc(fv(ps.sum))}</b>, an average of ${esc(fv(ps.mean))} per record.`);
    if (H) sum.push(`${isMean ? `Average ${esc(pName)}` : cap(esc(pName))} ${esc(H.now)} was ${higher(H)} ${esc(H.then)}.${H.basis === 'half' && H.direction !== 'flat' ? ' With less than two years of data, this may partly reflect the time of year.' : ''}`);
    if (g && !(S && S.bestChanged)) sum.push(`${esc(g.best.label)} was the ${gran} with the highest ${isMean ? 'average' : 'total'}${g.r2 < 0.3 ? `, though results varied a good deal from ${gran} to ${gran}` : ''}.`);
    if (seg && pc && seg.groups[0] && seg.groups[0].share != null) sum.push(`${esc(seg.groups[0].key)} was the largest ${esc(seg.name.toLowerCase())}, contributing ${pctAbs(seg.groups[0].share)} of the total.`);
    if (A.anomalies.total) {
      const found = `${plural(A.anomalies.total, 'unusual value')} ${A.anomalies.total === 1 ? 'was' : 'were'} found`;
      if (S && S.material) {
        const fx = [`${isMean ? 'average' : 'total'} ${esc(pName)} would be ${esc(S.rows[0][2])}`];
        if (S.directionChanged) fx.push(`the change ${esc(H.now)} would be ${esc(F().pct(S.change))} instead of ${esc(F().pct(H.change))}`);
        if (S.bestChanged) fx.push(`the best ${gran} would be ${esc(S.best.label)} instead of ${esc(g.best.label)}`);
        if (S.topChanged) fx.push(`the top ${esc(S.rows[S.rows.length - 1][0].replace(/^Top /, '').toLowerCase())} would be ${esc(S.rows[S.rows.length - 1][2])}`);
        sum.push(`${found}, including ${S.count === 1 ? 'one' : S.count} that ${S.count === 1 ? 'affects' : 'affect'} the main results. Without ${S.count === 1 ? 'it' : 'those'}, ${fx.length > 1 ? fx.slice(0, -1).join(', ') + ' and ' + fx[fx.length - 1] : fx[0]}.`);
      }
      else sum.push(`${found}; ${S || !A.anomalies.all.some(a => a.col === A.primary) ? `the main results hold with or without ${A.anomalies.total === 1 ? 'it' : 'them'}` : 'see Issues needing attention'}.`);
    }
    out.push(`<h2>1. Summary</h2><p class="lead">${sum.join(' ')}</p>`);

    const tiles = [];
    if (pc) tiles.push([isMean ? `Average ${pName}` : `Total ${pName}`, isMean ? fv(ps.mean) : fv(ps.sum)]);
    if (H) tiles.push([cap(H.short), `${H.change >= 0 ? '+' : '−'}${pctAbs(H.change)}`]);
    if (g) tiles.push([`Best ${gran}`, g.best.label]);
    if (seg && seg.groups[0]) tiles.push([`Top ${seg.name}`, seg.groups[0].key]);
    tiles.push(['Records reviewed', A.n.toLocaleString()]);
    out.push(`<div class="fig-grid">${tiles.slice(0, 5).map(t => `<div class="fig"><div class="l">${esc(t[0])}</div><div class="v">${esc(t[1])}</div></div>`).join('')}</div>`);

    // ---------- 2. Performance over time ----------
    let sec = 2;
    if (T && tm && g) {
      out.push(`<h2>${sec++}. Performance over time</h2>`);
      const p = [];
      const cut = g.partial.map(x => esc(x.label));
      p.push(`${cap(esc(isMean ? 'average ' + pName : pName))} started the period at ${esc(fv(g.first.value))} in ${esc(g.first.label)} and ended at ${esc(fv(g.last.value))} in ${esc(g.last.label)}.`);
      if (g.halfChange != null) p.push(`Comparing the two halves of the period, the second half was ${change(g.halfChange)} on the first.`);
      p.push(`The best ${gran} was ${esc(g.best.label)} (${esc(fv(g.best.value))}) and the weakest was ${esc(g.worst.label)} (${esc(fv(g.worst.value))}).${S && S.bestChanged ? ` However, ${esc(g.best.label)} depends on records flagged for checking; without them the best ${gran} would be ${esc(S.best.label)} (${esc(fv(S.best.value))}).` : ''}`);
      if (g.r2 < 0.3 && g.direction !== 'flat') p.push(`Results varied a good deal from ${gran} to ${gran}, so the overall trend should be read as a general direction rather than a steady pattern.`);
      if (cut.length) p.push(`The data covers only part of ${cut.join(' and ')}, so ${cut.length > 1 ? 'those are' : 'that is'} shown on the chart but left out of these comparisons.`);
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
          out.push(`<p>Grouped by ${cg}, ${esc(best.label)} was the strongest ${cg} at ${esc(fv(best.value))}${cgG && cgG.lastChange != null ? `, and the latest full ${cg} (${esc(cgG.last.label)}) was ${change(cgG.lastChange)} on the one before it` : ''}.</p>`);
          out.push(fig(draw(DL.charts.columns, { items: cs.map(p2 => ({ label: p2.label, value: p2.value, count: p2.count })), name: pName, fmt: fv, highlight: cs.indexOf(best) }, pColor), `${cap(isMean ? 'average ' + pName : pName)} by ${cg}. The strongest ${cg} is highlighted.`).html);
        }
      }
      // Advice follows the headline growth, uses the best period that does not hinge on flagged records, and only calls a
      // rise good or bad when the measure's name says which it is.
      const bestP = S && S.bestChanged ? S.best : g.best, name = cap(esc(isMean ? 'average ' + pName : pName));
      if (H && (!S || !S.directionChanged)) {
        if (H.direction === 'flat') { if (mood > 0) recs.push(`<b>Set growth targets.</b> ${name} has been flat. Agree specific targets and actions if growth is expected.`); }
        else if (mood > 0 && H.direction === 'up') recs.push(`<b>Build on the growth.</b> ${name} is up. Look at what drove the strongest ${gran} (${esc(bestP.label)}) and see whether it can be repeated.`);
        else if (mood > 0) recs.push(`<b>Address the decline.</b> ${name} is down. Review what has changed since the strongest ${gran} (${esc(bestP.label)}) and set a target for recovery.`);
        else if (mood < 0 && H.direction === 'up') recs.push(`<b>Look into the rise.</b> ${name} is up, which is usually unwelcome. Start with the highest ${gran} (${esc(bestP.label)}).`);
        else if (mood < 0) recs.push(`<b>Keep up the improvement.</b> ${name} is down. Find out what brought it down so that it can be maintained.`);
        else recs.push(`<b>Explain the ${H.direction === 'up' ? 'rise' : 'fall'}.</b> ${name} is ${H.direction}. Decide whether that is welcome, starting with the highest ${gran} (${esc(bestP.label)}).`);
      }

      // Secondary metric(s)
      const others = T.metrics.filter(m => m.col !== A.primary && m.growth && m.growth.halfChange != null && Math.abs(m.growth.halfChange) > 0.05).slice(0, 3);
      if (others.length) {
        out.push(`<h3>Other measures</h3><ul>${others.map(m => `<li><b>${esc(m.agg === 'mean' ? 'Average ' + m.name.toLowerCase() : m.name)}:</b> ${change(m.growth.halfChange)} in the second half of the period compared with the first.</li>`).join('')}</ul>`);
      }
    } else if (!T) {
      out.push(`<h2>${sec++}. Performance over time</h2><p>The data has no date column, so changes over time could not be measured. Adding a date (for example the order or transaction date) would allow growth to be tracked in future reports.</p>`);
      recs.push('<b>Record dates.</b> Include a date for each record so that growth and trends can be tracked.');
    }

    // ---------- 3. Breakdown ----------
    if (segs.length && pc) {
      let backed = null;   // group already named in a "grow" recommendation
      out.push(`<h2>${sec++}. Where the results come from</h2>`);
      segs.slice(0, 2).forEach((s, si) => {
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
          p.push(`Between the first and second half of the period, ${esc(up.key)} had the strongest change (${change(up.change)}) and ${esc(down.key)} the weakest (${change(down.change)})${S ? ', leaving out records flagged for checking' : ''}.`);
          if (advise && mood > 0 && up.change > 0.1) {
            backed = up.key;
            recs.push(up.key === top.key && top.share > 0.4
              ? `<b>Keep growing ${esc(up.key)}, but not alone.</b> It rose ${pctAbs(up.change)} between the two halves of the period and already makes up ${pctAbs(top.share)} of ${esc(pName)}, so develop other ${esc(s.name.toLowerCase())} groups alongside it.`
              : `<b>Back the fastest-growing ${esc(s.name.toLowerCase())}.</b> ${esc(up.key)} rose ${pctAbs(up.change)} between the first and second half of the period; consider directing more resources there.`);
          }
          if (advise && mood < 0 && up.change > 0.1) recs.push(`<b>Review ${esc(up.key)}.</b> Its ${esc(pName)} rose ${pctAbs(up.change)} between the first and second half of the period, the most of any ${esc(s.name.toLowerCase())}.`);
          if (advise && mood > 0 && down.change < -0.05) recs.push(`<b>Review ${esc(down.key)}.</b> Its ${esc(pName)} fell ${pctAbs(down.change)} in the second half of the period.`);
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
        if (advise && mood > 0 && top.key !== backed && top.share != null && top.share > 0.4 && grp.length > 2) recs.push(`<b>Reduce reliance on ${esc(top.key)}.</b> It accounts for ${pctAbs(top.share)} of ${esc(pName)}, so a setback there would have a large effect on the overall result.`);
      });
    }

    // ---------- 4. Relationships ----------
    const strong = A.correlations.filter(c => Math.min(Math.abs(c.r), Math.abs(c.rClean)) >= 0.6 && c.r * c.rClean > 0).slice(0, 3);
    if (strong.length) {
      out.push(`<h2>${sec++}. Links between measures</h2><ul>${strong.map(c => `<li>Records with higher ${esc(c.a.toLowerCase())} tend to have ${c.r > 0 ? 'higher' : 'lower'} ${esc(c.b.toLowerCase())}${Math.min(Math.abs(c.r), Math.abs(c.rClean)) >= 0.8 ? ' — a very consistent pattern' : ''}.</li>`).join('')}</ul><p class="caption">These are associations in the data, not proof that one causes the other.</p>`);
    }

    // ---------- 5. Issues ----------
    const kindText = (a) => {
      const r = ds.rows[a.row], c = cols[a.col];
      const when = T && r[T.dateIdx] != null ? `${ds.columns[T.dateIdx].unit ? 'In' : 'On'} ${dayOf(r[T.dateIdx], ds.columns[T.dateIdx].unit)}, ` : '';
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
      if (S) out.push(`<h3>How much the flagged records matter</h3>${DL.report.sensitivityTable(A)}`);
      if (A.anomalies.total) recs[S && S.material ? 'unshift' : 'push'](`<b>Verify unusual records.</b> Check the ${plural(A.anomalies.total, 'flagged value')} at source; large one-off values can distort totals and trends.`);
    } else out.push('<p>No unusual records or periods were found. The data follows a consistent pattern.</p>');

    // Data quality → recommendations
    const gaps = cols.filter(c => c.missing / Math.max(1, A.n) > 0.1);
    if (gaps.length) recs.push(`<b>Improve data capture.</b> ${gaps.map(c => esc(c.name)).join(', ')} ${gaps.length === 1 ? 'is' : 'are'} missing in more than 10% of records.`);
    const unfinished = g && tm.series.length && tm.series[tm.series.length - 1].partial ? tm.series[tm.series.length - 1] : null;
    if (unfinished) recs.push(`<b>Update the figures once ${esc(unfinished.label)} is complete.</b> The data covers only part of it, so it is left out of the trend and growth figures.`);

    // ---------- 6. Conclusions ----------
    out.push(`<h2>${sec++}. Conclusions and recommendations</h2>`);
    const concl = [];
    if (H && S && S.directionChanged) concl.push(`Whether ${esc(pName)} is rising or falling depends on the flagged records, so confirm them first.`);
    else if (H) {
      const good = mood * (H.direction === 'up' ? 1 : -1);
      concl.push(H.direction === 'flat' ? `Overall, ${esc(pName)} has been stable.` : good > 0 ? `Overall, ${esc(pName)} is moving in the right direction.` : good < 0 ? `Overall, ${esc(pName)} is moving in the wrong direction and needs attention.` : `Overall, ${esc(pName)} is ${H.direction === 'up' ? 'rising' : 'falling'}; whether that is good depends on what it measures.`);
    }
    if (advise && seg && !(S && S.topChanged) && seg.groups[0] && seg.groups[0].share != null) concl.push(`Results depend most on ${esc(seg.groups[0].key)}.`);
    concl.push(A.validation.score >= 80 ? (S && S.material ? `The file itself is in good order, but the results above depend partly on ${plural(S.count, 'flagged record')}. Confirm ${S.count === 1 ? 'it' : 'them'} before acting on the figures.` : 'The data is of good quality, so these findings can be used with reasonable confidence.') : 'Some data quality issues were found, so these findings should be treated with caution.');
    out.push(`<p>${concl.join(' ')}</p><ol class="recs">${recs.slice(0, 6).map(r => `<li>${r}</li>`).join('')}</ol>`);

    // ---------- About the data ----------
    const cleaned = ds.log.filter(l => /Removed|Repaired|Unified|Standardised|blanked/.test(l.step)).map(l => l.step.toLowerCase()).slice(0, 4);
    if (ds.warnings && ds.warnings.length) out.push(`<p><b>Check before relying on these figures:</b></p><ul>${ds.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>`);
    out.push(`<h2>About the data</h2><p class="caption">${meta.merge ? mergeSentence(meta.merge) : `The source file contained ${plural(meta.rawLines, 'line')}.`}${meta.currency && meta.currency.converted ? ` All amounts are shown in ${esc(DL.currency.label(meta.currency.target))}${meta.currency.rates ? `, converted using ${esc(meta.currency.source || 'exchange rates confirmed by the user')} (${esc(meta.currency.rates)})` : ''}.` : meta.currency && meta.currency.mixed ? ' <b>Note:</b> the amounts are in more than one currency and were not converted, so totals mix currencies.' : ''}${meta.scale && meta.scale.applied.length ? ` Some files recorded values in a different unit or scale, so they were rescaled to match the others (${esc(meta.scale.applied.join('; '))}).` : ''}${meta.scale && meta.scale.kept.length ? ` <b>Note:</b> ${esc(meta.scale.kept.join(', '))} may be in a different unit or scale from the other files and ${meta.scale.kept.length === 1 ? 'was' : 'were'} not adjusted, so totals may be affected.` : ''} Before analysis it was checked and cleaned automatically${cleaned.length ? ` (${cleaned.join('; ')})` : ''}, leaving ${plural(A.n, 'record')}. The data quality score is ${A.validation.score}/100. ${isMean ? `${cap(esc(pName))} is reported as an average because it is a rate or price.` : ''} All processing was done on this computer; no data was sent elsewhere${meta.currency && meta.currency.live ? ' (only currency codes were sent to look up exchange rates)' : ''}.</p>`);

    return out.filter(Boolean).join('\n');
  }

  DL.narrative = { build };
})(window.DL);

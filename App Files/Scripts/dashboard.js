/* Data Lens — interactive dashboard: metric tracking, filters, KPIs, charts and anomaly list. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  DL.util = { esc };

  const AN = () => DL.analyzer;
  const F = () => DL.fmt;
  const V = () => DL.values;

  let ctx = null; // { ds, A, root, state }

  function render(ds, A, root) {
    const dims = A.dims;
    ctx = {
      ds, A, root,
      state: {
        metric: A.primary,
        gran: A.time ? A.time.gran : null,
        segDim: A.segDims.length ? A.segDims[0] : (dims[0] ?? -1),
        filterDim: -1, filterVal: '',
        from: A.time ? V().fmtDate(A.time.minT) : '', to: A.time ? V().fmtDate(A.time.maxT) : '',
        showTable: false,
        heatTable: false
      }
    };
    root.innerHTML = `
      <div class="controls" id="dbControls"></div>
      <div class="kpis" id="dbKpis"></div>
      <div class="card"><div class="card-head"><h3>Metric tracker</h3><span class="sub">Every measure in the file — click one to track it</span></div><div class="tracker" id="dbTracker"></div></div>
      <div class="card" id="dbTrendCard"></div>
      <div class="card" id="dbHeatCard"></div>
      <div class="grid-2">
        <div class="card" id="dbSegCard"></div>
        <div class="card" id="dbDistCard"></div>
      </div>
      <div class="card" id="dbAnomCard"></div>`;
    renderControls();
    update();
  }

  function metricColor(i) { return DL.charts.metricColor(ctx.A, i); }
  function colName(i) { return i < 0 ? 'Record count' : ctx.ds.columns[i].name; }
  function metricFmt(i) { const c = i < 0 ? null : ctx.ds.columns[i]; return v => (c ? F().value(v, c) : F().num(v, { compact: false })); }

  function renderControls() {
    const { ds, A, state } = ctx;
    const opt = (v, label, sel) => `<option value="${v}"${sel ? ' selected' : ''}>${esc(label)}</option>`;
    const metrics = A.measures.map(i => opt(i, ds.columns[i].name + (AN().aggKind(ds.columns[i]) === 'mean' ? ' (avg)' : ''), i === state.metric)).join('') + opt(-1, 'Record count', state.metric === -1);
    const dimOpts = sel => A.dims.map(i => opt(i, ds.columns[i].name, i === sel)).join('');
    let html = `
      <div class="control grow"><label for="cMetric">Track metric</label><select id="cMetric">${metrics}</select></div>`;
    if (A.time) {
      html += `<div class="control"><label for="cGran">Period</label><select id="cGran">${['day', 'week', 'month', 'quarter', 'year'].map(g => opt(g, g[0].toUpperCase() + g.slice(1), g === state.gran)).join('')}</select></div>
        <div class="control"><label for="cFrom">From</label><input type="date" id="cFrom" value="${state.from}"></div>
        <div class="control"><label for="cTo">To</label><input type="date" id="cTo" value="${state.to}"></div>`;
    }
    if (A.dims.length) {
      html += `<div class="control"><label for="cSeg">Break down by</label><select id="cSeg">${dimOpts(state.segDim)}</select></div>
        <div class="control"><label for="cFDim">Filter</label><select id="cFDim">${opt(-1, 'No filter', state.filterDim < 0)}${dimOpts(state.filterDim)}</select></div>
        <div class="control" id="cFValWrap"${state.filterDim < 0 ? ' style="display:none"' : ''}><label for="cFVal">Value</label><select id="cFVal"></select></div>`;
    }
    html += `<div class="control" style="min-width:auto"><label>&nbsp;</label><button class="btn" id="cReset">Reset</button></div>`;
    const box = ctx.root.querySelector('#dbControls');
    box.innerHTML = html;
    fillFilterValues();
    const on = (id, ev, fn) => { const e = box.querySelector(id); if (e) e.addEventListener(ev, fn); };
    on('#cMetric', 'change', e => { state.metric = +e.target.value; update(); });
    on('#cGran', 'change', e => { state.gran = e.target.value; update(); });
    on('#cFrom', 'change', e => { state.from = e.target.value; update(); });
    on('#cTo', 'change', e => { state.to = e.target.value; update(); });
    on('#cSeg', 'change', e => { state.segDim = +e.target.value; update(); });
    on('#cFDim', 'change', e => { state.filterDim = +e.target.value; state.filterVal = ''; box.querySelector('#cFValWrap').style.display = state.filterDim < 0 ? 'none' : ''; fillFilterValues(); update(); });
    on('#cFVal', 'change', e => { state.filterVal = e.target.value; update(); });
    on('#cReset', 'click', () => { render(ctx.ds, ctx.A, ctx.root); });
  }

  function fillFilterValues() {
    const sel = ctx.root.querySelector('#cFVal');
    if (!sel) return;
    const { ds, state } = ctx;
    if (state.filterDim < 0) { sel.innerHTML = ''; return; }
    const vals = AN().segment(ds, state.filterDim, -1).map(g => g.key);
    if (!state.filterVal) state.filterVal = vals[0];
    sel.innerHTML = vals.map(v => `<option${v === state.filterVal ? ' selected' : ''}>${esc(v)}</option>`).join('');
  }

  function filteredRows() {
    const { ds, A, state } = ctx;
    const from = state.from ? Date.parse(state.from + 'T00:00:00Z') : null;
    const to = state.to ? Date.parse(state.to + 'T23:59:59Z') : null;
    const out = [];
    ds.rows.forEach((r, i) => {
      if (state.filterDim >= 0) {
        let k = r[state.filterDim];
        k = k == null ? '(missing)' : typeof k === 'boolean' ? (k ? 'Yes' : 'No') : String(k);
        if (k !== state.filterVal) return;
      }
      if (A.time && (from != null || to != null)) {
        const t = r[A.dateIdx];
        if (t == null) return;
        if (from != null && t < from) return;
        if (to != null && t > to) return;
      }
      out.push(i);
    });
    return out;
  }

  function window_() {
    const { A, state } = ctx;
    if (!A.time) return null;
    const w = { ...A.time.win };
    if (state.from) w.minT = Math.max(w.minT, Date.parse(state.from + 'T00:00:00Z'));
    if (state.to) w.maxT = Math.min(w.maxT, Date.parse(state.to + 'T23:59:59Z'));
    return w;
  }

  /** The same like-for-like growth figure the reports lead with, for the rows currently shown. */
  const growthNow = (m, rows, win) => (ctx.A.headline && ctx.A.headline.like && m === ctx.A.primary && rows.length === ctx.ds.rows.length ? ctx.A.headline : null) || AN().headlineGrowth(ctx.ds, ctx.A.dateIdx, m, ctx.A.time.gran, win, rows) || AN().headlineGrowth(ctx.ds, ctx.A.dateIdx, m, ctx.state.gran, win, rows);

  function update() {
    DL.charts.hideTip();
    const { ds, A, state } = ctx;
    const rows = filteredRows();
    const m = state.metric;
    const fmt = metricFmt(m);
    const kind = m < 0 ? 'sum' : AN().aggKind(ds.columns[m]);
    const vals = m < 0 ? rows.map(() => 1) : rows.map(i => ds.rows[i][m]);
    const s = AN().stats(vals);
    const win = window_();
    const series = A.time ? AN().timeSeries(ds, A.dateIdx, m, state.gran, rows, win) : [];
    const g = series.length > 1 ? AN().growth(series) : null;
    const anomRows = new Set(rows);
    const anoms = A.anomalies.items.filter(a => anomRows.has(a.row));

    // KPIs
    const k = [];
    const headline = m < 0 ? rows.length : kind === 'mean' ? s.mean : s.sum;
    k.push(kpi(kind === 'mean' ? `Average ${colName(m)}` : `Total ${colName(m)}`, m < 0 ? rows.length.toLocaleString() : compact(headline, m), kind === 'mean' ? `median ${fmt(s.median)}` : `avg ${fmt(s.mean)} per record`));
    if (g) {
      const h = growthNow(m, rows, win);
      if (h) k.push(kpi('Growth', deltaHTML(h.change), esc(h.short)));
      else k.push(kpi('Growth (trend)', deltaHTML(g.trendChange), `${esc(g.first.label)} → ${esc(g.last.label)}${g.r2 < 0.3 ? ' · noisy' : ''}`));
      k.push(kpi(`Latest ${series[series.length - 1].partial ? 'full ' : ''}${state.gran}`, compact(g.last.value, m), `${deltaHTML(g.lastChange, true)} vs previous ${state.gran}`));
      k.push(kpi(`Best ${state.gran}`, compact(g.best.value, m), esc(g.best.label)));
    } else if (s.count) {
      k.push(kpi('Median', fmt(s.median), `middle value`));
      k.push(kpi('Highest', fmt(s.max), `lowest ${fmt(s.min)}`));
    }
    // With no filter of the user's own, rows can still be left out by the default date range: records with no date,
    // or stray dates far from the rest (e.g. a typo in 2031). Say so instead of calling it "filtered".
    const untouched = state.filterDim < 0 && (!A.time || (state.from === V().fmtDate(A.time.minT) && state.to === V().fmtDate(A.time.maxT)));
    const left = ds.rows.length - rows.length;
    k.push(kpi('Records', rows.length.toLocaleString(), !left ? 'all rows'
      : untouched ? `<span title="Records with no date or a date far outside the main range (see Anomalies) are kept in the data but left out of the dashboard's date range">of ${ds.rows.length.toLocaleString()} · ${left.toLocaleString()} with ${left === 1 ? 'an outlying or missing date' : 'outlying or missing dates'} left out</span>`
      : `of ${ds.rows.length.toLocaleString()} total (filtered)`));
    const periodAnoms = g ? AN().seriesAnomalies(series, { slope: g.slope, intercept: g.intercept }) : [];
    const anomTotal = anoms.length + periodAnoms.length;
    ctx.root.style.setProperty('--series-1', metricColor(m));
    k.push(anomTotal
      ? `<button type="button" class="kpi kpi-link" id="kpiAnom" title="Show the records causing the problem"><div class="k-label">Anomalies</div><div class="k-value">${anomTotal.toLocaleString()}</div><div class="k-sub"><span class="delta down">needs review</span> · <span class="kpi-cta">see details →</span></div></button>`
      : kpi('Anomalies', '0', 'none flagged'));
    ctx.root.querySelector('#dbKpis').innerHTML = k.join('');
    const kb = ctx.root.querySelector('#kpiAnom');
    if (kb) kb.addEventListener('click', () => focusAnomalies());

    renderTracker(rows, win);
    renderTrend(series, g, m, fmt);
    renderHeatmap(rows, win, series, m, fmt);
    renderSegments(rows, m, fmt);
    renderDistribution(rows, m, fmt);
    renderAnomalies(anoms, periodAnoms, m, fmt);
  }

  function focusAnomalies() {
    const card = ctx.root.querySelector('#dbAnomCard');
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
    const first = card.querySelector('.anom-row');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 400);
  }

  function compact(v, m) {
    const c = m < 0 ? null : ctx.ds.columns[m];
    if (v == null) return '—';
    const t = F().num(Math.abs(v)), sign = v < 0 ? '-' : '';
    if (c && c.percent) return F().num(v) + '%';
    return c && c.currency ? sign + c.currency + t : F().num(v);
  }
  function kpi(label, value, sub) { return `<div class="kpi"><div class="k-label">${esc(label)}</div><div class="k-value">${value}</div><div class="k-sub">${sub || ''}</div></div>`; }
  function deltaHTML(v, small) {
    if (v == null || !isFinite(v)) return '<span class="delta flat">—</span>';
    const dir = v > 0.005 ? 'up' : v < -0.005 ? 'down' : 'flat';
    const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■';
    return `<span class="delta ${dir}">${arrow} ${F().pct(v)}</span>`;
  }

  function renderTracker(rows, win) {
    const { ds, A, state } = ctx;
    const list = A.measures.slice(0, 11).concat([-1]);
    const box = ctx.root.querySelector('#dbTracker');
    box.innerHTML = list.map(mi => {
      const kind = mi < 0 ? 'sum' : AN().aggKind(ds.columns[mi]);
      const vals = mi < 0 ? rows.map(() => 1) : rows.map(i => ds.rows[i][mi]);
      const s = AN().stats(vals);
      const head = mi < 0 ? rows.length : kind === 'mean' ? s.mean : s.sum;
      let spark = '', gHTML = '';
      if (A.time) {
        const ser = AN().timeSeries(ds, A.dateIdx, mi, state.gran, rows, win);
        const g = ser.length > 1 ? AN().growth(ser) : null;
        const h = g ? growthNow(mi, rows, win) : null;
        gHTML = h ? deltaHTML(h.change) : g ? deltaHTML(g.trendChange) : '';
        spark = sparkline(ser.map(p => p.value));
      }
      return `<button class="track${mi === state.metric ? ' active' : ''}" data-m="${mi}" style="--m:${metricColor(mi)}" title="Track ${esc(colName(mi))}">
        <div class="t-name">${kind === 'mean' ? 'Avg ' : ''}${esc(colName(mi))}</div>
        <div class="t-row"><span class="t-val">${compact(head, mi)}</span><span class="small">${gHTML}</span></div>${spark}</button>`;
    }).join('');
    box.querySelectorAll('.track').forEach(b => b.addEventListener('click', () => {
      state.metric = +b.dataset.m;
      const sel = ctx.root.querySelector('#cMetric'); if (sel) sel.value = state.metric;
      update();
    }));
  }

  function sparkline(vals) {
    const v = vals.map(x => (x == null ? null : x));
    const nn = v.filter(x => x != null);
    if (nn.length < 2) return '<svg></svg>';
    const lo = Math.min(...nn), hi = Math.max(...nn), W = 180, H = 28;
    const pts = v.map((x, i) => (x == null ? null : `${(i / (v.length - 1)) * W},${H - 2 - ((x - lo) / (hi - lo || 1)) * (H - 4)}`)).filter(Boolean).join(' ');
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline class="spark" points="${pts}" vector-effect="non-scaling-stroke"/></svg>`;
  }

  function renderTrend(series, g, m, fmt) {
    const { A, state } = ctx;
    const card = ctx.root.querySelector('#dbTrendCard');
    if (!A.time) {
      card.innerHTML = `<div class="card-head"><h3>Trend over time</h3></div><p class="muted">No date column was found, so growth over time can't be tracked. Add a date column (e.g. order date) to unlock trends, growth and period comparisons.</p>`;
      return;
    }
    const anomIdx = g ? AN().seriesAnomalies(series, { slope: g.slope, intercept: g.intercept }).map(a => a.i) : [];
    const name = (m >= 0 && AN().aggKind(ctx.ds.columns[m]) === 'mean' ? 'Average ' : '') + colName(m);
    card.innerHTML = `<div class="card-head"><div><h3>${esc(name)} by ${state.gran}</h3><span class="sub">${g ? `Trend ${F().pct(g.trendChange)} over the period · R² ${g.r2.toFixed(2)}` : 'Not enough periods for a trend'}</span></div>
      <div class="legend"><span><i></i>${esc(name)}</span><span><i class="dash"></i>Trend line</span>${anomIdx.length ? '<span><i class="ring"></i>Unusual period</span>' : ''}<button class="link-btn" id="tglTable">${state.showTable ? 'Show chart' : 'Show as table'}</button></div></div>
      <div id="trendBody"></div>`;
    if (g && g.partial.length) card.querySelector('.sub').textContent += ` · ${g.partial.map(p => p.label).join(' and ')} not complete, so left out of the trend`;
    const body = card.querySelector('#trendBody');
    if (state.showTable) {
      body.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Period</th><th class="n">${esc(name)}</th><th class="n">Change</th><th class="n">Records</th></tr></thead><tbody>${series.map((p, i) => {
        const prev = i ? series[i - 1].value : null;
        return `<tr${anomIdx.includes(i) ? ' class="flag"' : ''}><td>${esc(p.label)}${p.partial ? ' <span class="muted small">(part)</span>' : ''}</td><td class="n">${p.value == null ? '—' : esc(fmt(p.value))}</td><td class="n">${prev && !p.partial && !series[i - 1].partial ? F().pct((p.value - prev) / Math.abs(prev)) : '—'}</td><td class="n">${p.count}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    } else {
      DL.charts.line(body, { points: series, name, fmt, trend: g ? { slope: g.slope, intercept: g.intercept } : null, anomalies: anomIdx, height: 300 });
    }
    card.querySelector('#tglTable').addEventListener('click', () => { state.showTable = !state.showTable; renderTrend(series, g, m, fmt); });
  }

  // Metric by group × period on a continuous (Cividis) scale: shows where and when values run high or low.
  function renderHeatmap(rows, win, series, m, fmt) {
    const { ds, A, state } = ctx;
    const card = ctx.root.querySelector('#dbHeatCard');
    if (!A.time || state.segDim < 0 || series.length < 2) { card.classList.add('hidden'); card.innerHTML = ''; return; }
    card.classList.remove('hidden');
    const MAXP = 24, MAXG = 10;
    const ht = AN().segmentTime(ds, A.dateIdx, state.segDim, m, state.gran, rows, win, MAXP, MAXG);
    const mean = m >= 0 && AN().aggKind(ds.columns[m]) === 'mean';
    const notes = [];
    if (ht.periods > MAXP) notes.push(`latest ${MAXP} of ${ht.periods} ${state.gran}s`);
    if (ht.groups > MAXG) notes.push(`top ${MAXG} of ${ht.groups} groups`);
    const dimName = ds.columns[state.segDim].name;
    card.innerHTML = `<div class="card-head"><div><h3>${esc(colName(m))} by ${esc(dimName)} and ${state.gran}</h3>
      <span class="sub">${mean ? 'Average' : 'Total'} per cell${state.heatTable ? '' : ', from low to high on the scale below'}${notes.length ? ' · ' + notes.join(' · ') : ''}</span></div>
      <div class="legend"><button class="link-btn" id="tglHeat">${state.heatTable ? 'Show chart' : 'Show as table'}</button></div></div>
      <div class="heat-wrap" id="heatBody"></div>`;
    const body = card.querySelector('#heatBody');
    if (state.heatTable) {
      // Same numbers as the heatmap, readable without a mouse (keyboard, screen readers, copying).
      body.innerHTML = `<div class="table-wrap heat-table"><table><caption class="sr-only">${esc(colName(m))} by ${esc(dimName)} and ${state.gran}</caption>
        <thead><tr><th scope="col">${esc(dimName)}</th>${ht.cols.map(c => `<th scope="col" class="n">${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${ht.rows.map(r => `<tr><th scope="row">${esc(r.label)}</th>${r.cells.map(c => (c.value == null || !c.count ? '<td class="n null" title="No records">—</td>' : `<td class="n" title="${c.count} record${c.count === 1 ? '' : 's'}">${esc(fmt(c.value))}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
    } else {
      DL.charts.heatmap(body, { rows: ht.rows, cols: ht.cols, name: colName(m), fmt });
    }
    card.querySelector('#tglHeat').addEventListener('click', () => { state.heatTable = !state.heatTable; renderHeatmap(rows, win, series, m, fmt); card.querySelector('#tglHeat').focus(); });
  }

  function renderSegments(rows, m, fmt) {
    const { ds, state } = ctx;
    const card = ctx.root.querySelector('#dbSegCard');
    if (state.segDim < 0) { card.innerHTML = `<div class="card-head"><h3>Breakdown</h3></div><p class="muted">No category columns (like region or product) were found to break the data down by.</p>`; return; }
    const groups = AN().segment(ds, state.segDim, m, rows);
    const mean = m >= 0 && AN().aggKind(ds.columns[m]) === 'mean';
    card.innerHTML = `<div class="card-head"><h3>${esc(colName(m))} by ${esc(ds.columns[state.segDim].name)}</h3><span class="sub">${mean ? 'Average per group' : 'Total and share per group'}</span></div><div id="segBody"></div>`;
    DL.charts.bars(card.querySelector('#segBody'), { items: groups.map(g => ({ label: g.key, value: g.value, share: g.share, count: g.count })), name: colName(m), fmt, mean });
  }

  function renderDistribution(rows, m, fmt) {
    const { ds } = ctx;
    const card = ctx.root.querySelector('#dbDistCard');
    if (m < 0) { card.innerHTML = `<div class="card-head"><h3>Distribution</h3></div><p class="muted">Pick a numeric metric to see how its values are distributed.</p>`; return; }
    const vals = rows.map(i => ds.rows[i][m]);
    const s = AN().stats(vals);
    card.innerHTML = `<div class="card-head"><h3>Distribution of ${esc(colName(m))}</h3><span class="sub">median ${esc(fmt(s.median))} · middle 50% ${esc(fmt(s.q1))} – ${esc(fmt(s.q3))}</span></div><div id="distBody"></div>`;
    DL.charts.histogram(card.querySelector('#distBody'), { values: vals, name: colName(m), fmt, height: Math.max(220, card.parentElement.querySelector('#dbSegCard').offsetHeight - 70) });
  }

  // ---------- Anomalies section ----------
  const KIND = {
    high: { label: 'Unusually high', cls: 'bad' },
    low: { label: 'Unusually low', cls: 'bad' },
    negative: { label: 'Unexpected negative', cls: 'warn' },
    'future-date': { label: 'Future date', cls: 'warn' }
  };
  const kindOf = a => (a.kind === 'outlier' ? a.direction : a.kind);

  /** Plain-language reason a value was flagged. */
  function explain(a) {
    const c = ctx.ds.columns[a.col];
    const v = x => F().value(x, c);
    if (a.kind === 'future-date') return `The date ${V().fmtDate(a.value)} is in the future, which is most likely a typing error.`;
    if (a.kind === 'negative') return `${c.name} is negative (${v(a.value)}), but almost every other record is positive. It may be a refund, a return or a data-entry error.`;
    const ratio = a.typical ? a.value / a.typical : null;
    if (a.direction === 'high') return ratio && ratio >= 2
      ? `${c.name} is ${v(a.value)}, about ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× the typical ${v(a.typical)}. It is far outside the normal range.`
      : `${c.name} is ${v(a.value)}, far above the normal range (typical value ${v(a.typical)}).`;
    return `${c.name} is ${v(a.value)}, far below the normal range (typical value ${v(a.typical)}).`;
  }

  function recordTable(rowIdx, flagCols) {
    const { ds } = ctx;
    const r = ds.rows[rowIdx];
    return `<div class="table-wrap rec-wrap"><table><thead><tr>${ds.columns.map((c, ci) => `<th${flagCols.has(ci) ? ' class="flag-col"' : ''}>${esc(c.name)}</th>`).join('')}</tr></thead>
      <tbody><tr>${r.map((v, ci) => `<td class="${flagCols.has(ci) ? 'flag-cell' : ''}${v == null ? ' null' : ''}">${v == null ? 'empty' : esc(ds.columns[ci].role === 'id' ? String(v) : F().value(v, ds.columns[ci]))}</td>`).join('')}</tr></tbody></table></div>`;
  }

  function renderAnomalies(anoms, periodAnoms, m, fmt) {
    const { ds, A, state } = ctx;
    const card = ctx.root.querySelector('#dbAnomCard');
    card.setAttribute('id', 'dbAnomCard');
    const dateIdx = A.time ? A.dateIdx : -1;
    const srcIdx = ds.columns.findIndex(c => c.source);   // merged data: which file each record came from
    const segIdx = A.segDims.find(i => i !== srcIdx) ?? -1;

    // Filters: issue type and column.
    const types = [...new Set(anoms.map(kindOf))];
    const colsIn = [...new Set(anoms.map(a => a.col))];
    if (state.anomType && !types.includes(state.anomType)) state.anomType = '';
    if (state.anomCol != null && state.anomCol >= 0 && !colsIn.includes(state.anomCol)) state.anomCol = -1;
    const shown = anoms.filter(a => (!state.anomType || kindOf(a) === state.anomType) && (state.anomCol == null || state.anomCol < 0 || a.col === state.anomCol));
    const limit = state.anomAll ? shown.length : 25;

    let html = `<div class="card-head"><div><h3>Anomalies</h3><span class="sub">${anoms.length ? `${anoms.length} flagged value${anoms.length > 1 ? 's' : ''} in ${new Set(anoms.map(a => a.row)).size} record(s)` : 'No flagged records'}${periodAnoms.length ? ` · ${periodAnoms.length} unusual ${state.gran}${periodAnoms.length > 1 ? 's' : ''}` : ''} in the current view</span></div>
      <span class="sub">Click a row to see the full record</span></div>`;

    if (!anoms.length && !periodAnoms.length) {
      card.innerHTML = html + '<p class="muted">✓ Nothing unusual in the current selection.</p>';
      return;
    }

    if (anoms.length) {
      html += `<div class="anom-filters"><div class="chips" role="group" aria-label="Filter by issue">
          <button type="button" class="chip${!state.anomType ? ' active' : ''}" data-type="">All <b>${anoms.length}</b></button>
          ${types.map(t => `<button type="button" class="chip${state.anomType === t ? ' active' : ''}" data-type="${t}"><span class="dot ${KIND[t].cls}"></span>${KIND[t].label} <b>${anoms.filter(a => kindOf(a) === t).length}</b></button>`).join('')}
        </div>
        ${colsIn.length > 1 ? `<select id="anomCol" aria-label="Filter by column"><option value="-1">All columns</option>${colsIn.map(ci => `<option value="${ci}"${state.anomCol === ci ? ' selected' : ''}>${esc(ds.columns[ci].name)}</option>`).join('')}</select>` : ''}
      </div>
      <div class="table-wrap anom-wrap"><table class="anom-table"><thead><tr>${srcIdx >= 0 ? '<th>File</th>' : ''}<th class="n">Line</th>${dateIdx >= 0 ? `<th>${esc(ds.columns[dateIdx].name)}</th>` : ''}${segIdx >= 0 ? `<th>${esc(ds.columns[segIdx].name)}</th>` : ''}<th>Column</th><th class="n">Value</th><th class="n">Typical</th><th>Issue</th><th></th></tr></thead><tbody>
      ${shown.slice(0, limit).map((a, k) => {
        const r = ds.rows[a.row], c = ds.columns[a.col], t = kindOf(a);
        const flagCols = new Set(A.anomalies.items.filter(b => b.row === a.row).map(b => b.col));
        const nCols = 6 + (dateIdx >= 0) + (segIdx >= 0) + (srcIdx >= 0);
        return `<tr class="anom-row" tabindex="0" data-k="${k}" aria-expanded="false">
            ${srcIdx >= 0 ? `<td class="small">${esc(r[srcIdx] == null ? '—' : r[srcIdx])}</td>` : ''}<td class="n muted">${ds.sourceRows[a.row]}</td>
            ${dateIdx >= 0 ? `<td>${esc(V().fmtDate(r[dateIdx], ds.columns[dateIdx].unit))}</td>` : ''}${segIdx >= 0 ? `<td>${esc(r[segIdx] == null ? '—' : r[segIdx])}</td>` : ''}
            <td>${esc(c.name)}</td><td class="n"><b>${esc(F().value(a.value, c))}</b></td><td class="n muted">${a.typical == null ? '—' : esc(F().value(a.typical, c))}</td>
            <td><span class="badge ${KIND[t].cls}">${KIND[t].label}</span></td><td class="n"><span class="chev">▸</span></td></tr>
          <tr class="anom-detail hidden" data-k="${k}"><td colspan="${nCols}">
            <p class="why"><b>Why it's flagged:</b> ${esc(explain(a))}</p>
            <div class="small muted" style="margin:6px 0 4px">Full record (line ${ds.sourceRows[a.row]} of the original file) — flagged value${flagCols.size > 1 ? 's' : ''} highlighted:</div>
            ${recordTable(a.row, flagCols)}
            <div class="detail-actions"><button type="button" class="btn small-btn" data-goto="${a.row}" data-col="${a.col}">Show in data table →</button>
            <span class="small muted">Check this record at its source before relying on totals and trends.</span></div>
          </td></tr>`;
      }).join('')}</tbody></table></div>
      ${shown.length > limit ? `<div class="pager"><span class="small muted">Showing ${limit} of ${shown.length}</span><button type="button" class="btn" id="anomAll">Show all ${shown.length}</button></div>` : ''}`;
    }

    if (periodAnoms.length) {
      html += `<h4 class="anom-sub">Unusual ${state.gran}s for ${esc(colName(m))}</h4>
        <div class="table-wrap"><table><thead><tr><th>Period</th><th class="n">Actual</th><th class="n">Expected (trend)</th><th>Issue</th></tr></thead><tbody>
        ${periodAnoms.map(p => `<tr><td>${esc(p.label)}</td><td class="n"><b>${esc(fmt(p.value))}</b></td><td class="n muted">${esc(fmt(p.expected))}</td><td><span class="badge bad">${p.z > 0 ? 'Much higher than expected' : 'Much lower than expected'}</span></td></tr>`).join('')}
        </tbody></table></div><p class="small muted">These are the circled points on the trend chart. They are often caused by the individual records listed above.</p>`;
    }
    card.innerHTML = html;

    // Interactions
    card.querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => { state.anomType = b.dataset.type; state.anomAll = false; renderAnomalies(anoms, periodAnoms, m, fmt); }));
    const cs = card.querySelector('#anomCol');
    if (cs) cs.addEventListener('change', () => { state.anomCol = +cs.value; state.anomAll = false; renderAnomalies(anoms, periodAnoms, m, fmt); });
    const all = card.querySelector('#anomAll');
    if (all) all.addEventListener('click', () => { state.anomAll = true; renderAnomalies(anoms, periodAnoms, m, fmt); });
    const toggle = tr => {
      const d = card.querySelector(`.anom-detail[data-k="${tr.dataset.k}"]`);
      const open = d.classList.toggle('hidden') === false;
      tr.setAttribute('aria-expanded', open);
      tr.classList.toggle('open', open);
    };
    card.querySelectorAll('.anom-row').forEach(tr => {
      tr.addEventListener('click', () => toggle(tr));
      tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(tr); } });
    });
    card.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); DL.app.showRow(+b.dataset.goto, +b.dataset.col); }));
  }

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (ctx && ctx.root.offsetParent) update(); }, 150); });

  DL.dashboard = { render, refresh: () => ctx && update() };
})(window.DL);

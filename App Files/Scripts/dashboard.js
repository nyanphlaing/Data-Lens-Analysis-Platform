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
        showTable: false
      }
    };
    root.innerHTML = `
      <div class="controls" id="dbControls"></div>
      <div class="kpis" id="dbKpis"></div>
      <div class="card"><div class="card-head"><h3>Metric tracker</h3><span class="sub">Every measure in the file — click one to track it</span></div><div class="tracker" id="dbTracker"></div></div>
      <div class="card" id="dbTrendCard"></div>
      <div class="grid-2">
        <div class="card" id="dbSegCard"></div>
        <div class="card" id="dbDistCard"></div>
      </div>
      <div class="card" id="dbAnomCard"></div>`;
    renderControls();
    update();
  }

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
      k.push(kpi('Growth (trend)', deltaHTML(g.trendChange), `${esc(g.first.label)} → ${esc(g.last.label)}${g.r2 < 0.3 ? ' · noisy' : ''}`));
      k.push(kpi(`Latest ${state.gran}`, compact(g.last.value, m), `${deltaHTML(g.lastChange, true)} vs previous ${state.gran}`));
      k.push(kpi(`Best ${state.gran}`, compact(g.best.value, m), esc(g.best.label)));
    } else if (s.count) {
      k.push(kpi('Median', fmt(s.median), `middle value`));
      k.push(kpi('Highest', fmt(s.max), `lowest ${fmt(s.min)}`));
    }
    k.push(kpi('Records', rows.length.toLocaleString(), rows.length === ds.rows.length ? 'all rows' : `of ${ds.rows.length.toLocaleString()} total (filtered)`));
    k.push(kpi('Anomalies', anoms.length.toLocaleString(), anoms.length ? '<span class="delta down">needs review</span>' : 'none flagged'));
    ctx.root.querySelector('#dbKpis').innerHTML = k.join('');

    renderTracker(rows, win);
    renderTrend(series, g, m, fmt);
    renderSegments(rows, m, fmt);
    renderDistribution(rows, m, fmt);
    renderAnomalies(anoms);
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
        gHTML = g ? deltaHTML(g.trendChange) : '';
        spark = sparkline(ser.map(p => p.value));
      }
      return `<button class="track${mi === state.metric ? ' active' : ''}" data-m="${mi}" title="Track ${esc(colName(mi))}">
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
    const body = card.querySelector('#trendBody');
    if (state.showTable) {
      body.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Period</th><th class="n">${esc(name)}</th><th class="n">Change</th><th class="n">Records</th></tr></thead><tbody>${series.map((p, i) => {
        const prev = i ? series[i - 1].value : null;
        return `<tr${anomIdx.includes(i) ? ' class="flag"' : ''}><td>${esc(p.label)}</td><td class="n">${p.value == null ? '—' : esc(fmt(p.value))}</td><td class="n">${prev ? F().pct((p.value - prev) / Math.abs(prev)) : '—'}</td><td class="n">${p.count}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    } else {
      DL.charts.line(body, { points: series, name, fmt, trend: g ? { slope: g.slope, intercept: g.intercept } : null, anomalies: anomIdx, height: 300 });
    }
    card.querySelector('#tglTable').addEventListener('click', () => { state.showTable = !state.showTable; renderTrend(series, g, m, fmt); });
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

  function renderAnomalies(anoms) {
    const card = ctx.root.querySelector('#dbAnomCard');
    card.innerHTML = `<div class="card-head"><h3>Anomalies in view</h3><span class="sub">${anoms.length} flagged record value(s)</span></div>` + (anoms.length ? DL.report.anomalyTable(ctx.ds, anoms.slice(0, 50)) : '<p class="muted">No anomalies in the current selection.</p>');
  }

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (ctx && ctx.root.offsetParent) update(); }, 150); });

  DL.dashboard = { render, refresh: () => ctx && update() };
})(window.DL);

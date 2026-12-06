/* Data Lens — statistics, trends, growth, segments, correlations, anomalies and written insights. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const V = DL.values;
  const DAY = 86400000;

  // ---------- formatting ----------
  function fmtNum(v, opts = {}) {
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (opts.compact !== false && a >= 1e4) {
      const units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
      for (const [d, s] of units) if (a >= d) return (v / d).toFixed(a / d >= 100 ? 0 : 1).replace(/\.0$/, '') + s;
    }
    const dp = opts.dp != null ? opts.dp : (a >= 100 || Number.isInteger(v) ? 0 : a >= 1 ? 2 : 3);
    return v.toLocaleString(undefined, { maximumFractionDigits: dp, minimumFractionDigits: 0 });
  }
  function fmtPct(v, dp = 1) { return v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(dp) + '%'; }
  function fmtShare(v, dp = 1) { return v == null || !isFinite(v) ? '—' : (v * 100).toFixed(dp) + '%'; }
  function fmtValue(v, col) {
    if (v == null) return '—';
    if (col && col.type === 'date') return V.fmtDate(v);
    if (col && col.percent) return fmtNum(v, { compact: false, dp: 2 }) + '%';
    if (col && col.currency && typeof v === 'number') return (v < 0 ? '-' : '') + col.currency + fmtNum(Math.abs(v), { compact: false, dp: Math.abs(v) >= 1000 ? 0 : 2 });
    if (typeof v === 'number') return fmtNum(v, { compact: false });
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }

  // ---------- core stats ----------
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  function stats(values) {
    const xs = values.filter(v => v != null && isFinite(v));
    const n = xs.length;
    if (!n) return { count: 0 };
    const sorted = [...xs].sort((a, b) => a - b);
    const sum = xs.reduce((s, v) => s + v, 0), mean = sum / n;
    const variance = n > 1 ? xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
    const std = Math.sqrt(variance);
    const skew = n > 2 && std > 0 ? xs.reduce((s, v) => s + ((v - mean) / std) ** 3, 0) / n : 0;
    const median = quantile(sorted, 0.5);
    const mad = quantile([...xs.map(v => Math.abs(v - median))].sort((a, b) => a - b), 0.5);
    return {
      count: n, sum, mean, median, std, min: sorted[0], max: sorted[n - 1],
      q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75), skew, mad,
      cv: mean !== 0 ? std / Math.abs(mean) : null, negatives: xs.filter(v => v < 0).length, zeros: xs.filter(v => v === 0).length
    };
  }

  function linreg(ys) {
    const pts = ys.map((y, x) => [x, y]).filter(p => p[1] != null);
    const n = pts.length;
    if (n < 2) return null;
    const mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    pts.forEach(([x, y]) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; });
    const slope = sxx ? sxy / sxx : 0, intercept = my - slope * mx;
    const r2 = sxx && syy ? (sxy * sxy) / (sxx * syy) : 0;
    return { slope, intercept, r2, mean: my };
  }

  function pearson(a, b) {
    const pairs = [];
    for (let i = 0; i < a.length; i++) if (a[i] != null && b[i] != null) pairs.push([a[i], b[i]]);
    const n = pairs.length;
    if (n < 8) return null;
    const ma = pairs.reduce((s, p) => s + p[0], 0) / n, mb = pairs.reduce((s, p) => s + p[1], 0) / n;
    let num = 0, da = 0, db = 0;
    pairs.forEach(([x, y]) => { num += (x - ma) * (y - mb); da += (x - ma) ** 2; db += (y - mb) ** 2; });
    if (!da || !db) return null;
    return { r: num / Math.sqrt(da * db), n };
  }

  // ---------- metric understanding ----------
  const METRIC_KEYWORDS = [
    [/revenue|sales|turnover|gmv|income/i, 10], [/profit|margin|earnings|ebit/i, 9], [/amount|total|value|spend|payment|price/i, 7],
    [/order|transaction|purchase/i, 6], [/quantity|qty|units|volume|count|sold/i, 6], [/customer|user|subscriber|visitor|lead|signup/i, 6],
    [/cost|expense/i, 5], [/growth|conversion|rate|score|rating/i, 4]
  ];
  const MEAN_RE = /price|rate|ratio|percent|pct|%|score|rating|avg|average|mean|age|temp|margin|satisfaction|nps|conversion|discount|per\s|_per_|latitude|longitude/i;

  function metricScore(col) {
    let s = 0;
    METRIC_KEYWORDS.forEach(([re, w]) => { if (re.test(col.name)) s = Math.max(s, w); });
    return s;
  }
  /** How a metric should be rolled up over time / segments. */
  function aggKind(col) {
    if (!col || col.id === '__count') return 'sum';
    if (col.percent || MEAN_RE.test(col.name)) return 'mean';
    return 'sum';
  }

  // ---------- time handling ----------
  function periodStart(t, gran) {
    const d = new Date(t);
    const y = d.getUTCFullYear(), m = d.getUTCMonth();
    switch (gran) {
      case 'day': return Date.UTC(y, m, d.getUTCDate());
      case 'week': { const day = (d.getUTCDay() + 6) % 7; return Date.UTC(y, m, d.getUTCDate() - day); }
      case 'month': return Date.UTC(y, m, 1);
      case 'quarter': return Date.UTC(y, Math.floor(m / 3) * 3, 1);
      default: return Date.UTC(y, 0, 1);
    }
  }
  function nextPeriod(t, gran) {
    const d = new Date(t);
    const y = d.getUTCFullYear(), m = d.getUTCMonth();
    switch (gran) {
      case 'day': return t + DAY;
      case 'week': return t + 7 * DAY;
      case 'month': return Date.UTC(y, m + 1, 1);
      case 'quarter': return Date.UTC(y, m + 3, 1);
      default: return Date.UTC(y + 1, 0, 1);
    }
  }
  function periodLabel(t, gran) {
    if (gran === 'week') return 'Wk of ' + V.fmtDate(t);
    return V.fmtDate(t, gran);
  }
  function autoGranularity(minT, maxT) {
    const span = (maxT - minT) / DAY;
    if (span <= 45) return 'day';
    if (span <= 200) return 'week';
    if (span <= 365 * 4) return 'month';
    if (span <= 365 * 12) return 'quarter';
    return 'year';
  }

  /**
   * Aggregate a metric over time. metricIdx = column index or -1 for record count.
   * rowIdx = optional list of row indices to include (filters).
   */
  /** Date window for trends: drops future dates and stray far-away dates so one typo can't stretch the timeline. */
  function trendWindow(ts) {
    const now = Date.now() + DAY;
    let s = ts.filter(t => t != null && t <= now).sort((a, b) => a - b);
    if (!s.length) s = ts.filter(t => t != null).sort((a, b) => a - b);
    const maxDrop = Math.max(1, Math.floor(s.length * 0.01));
    let lo = 0, hi = s.length - 1, dropped = 0;
    while (hi - lo > 4 && dropped < maxDrop) {
      const span = s[hi] - s[lo];
      if (s[lo + 1] - s[lo] > span * 0.2) { lo++; dropped++; }
      else if (s[hi] - s[hi - 1] > span * 0.2) { hi--; dropped++; }
      else break;
    }
    return { minT: s[lo], maxT: s[hi], excluded: ts.filter(t => t != null && (t < s[lo] || t > s[hi])).length };
  }

  function timeSeries(ds, dateIdx, metricIdx, gran, rowIdx, win) {
    const idx = rowIdx || ds.rows.map((_, i) => i);
    const kind = metricIdx < 0 ? 'sum' : aggKind(ds.columns[metricIdx]);
    const buckets = new Map();
    let minT = Infinity, maxT = -Infinity;
    idx.forEach(i => {
      const r = ds.rows[i], t = r[dateIdx];
      if (t == null || (win && (t < win.minT || t > win.maxT))) return;
      const v = metricIdx < 0 ? 1 : r[metricIdx];
      if (v == null) return;
      const p = periodStart(t, gran);
      minT = Math.min(minT, p); maxT = Math.max(maxT, p);
      const b = buckets.get(p) || { sum: 0, n: 0 };
      b.sum += v; b.n++; buckets.set(p, b);
    });
    if (!buckets.size) return [];
    const out = [];
    let guard = 0;
    for (let t = minT; t <= maxT && guard < 5000; t = nextPeriod(t, gran), guard++) {
      const b = buckets.get(t);
      out.push({ t, label: periodLabel(t, gran), value: b ? (kind === 'mean' ? b.sum / b.n : b.sum) : (kind === 'mean' ? null : 0), count: b ? b.n : 0 });
    }
    return out;
  }

  /** Growth & trend summary for a period series. */
  function growth(series) {
    const pts = series.filter(p => p.value != null);
    if (pts.length < 2) return null;
    const first = pts[0], last = pts[pts.length - 1];
    const pop = [];
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1].value;
      pop.push(prev ? (pts[i].value - prev) / Math.abs(prev) : null);
    }
    const validPop = pop.filter(v => v != null && isFinite(v));
    const lr = linreg(series.map(p => p.value));
    const fitStart = lr.intercept, fitEnd = lr.intercept + lr.slope * (series.length - 1);
    const trendChange = fitStart ? (fitEnd - fitStart) / Math.abs(fitStart) : null;
    const half = Math.floor(pts.length / 2);
    const h1 = pts.slice(0, half).reduce((s, p) => s + p.value, 0), h2 = pts.slice(pts.length - half).reduce((s, p) => s + p.value, 0);
    const sorted = [...pts].sort((a, b) => b.value - a.value);
    let streak = 0, streakDir = 0;
    for (let i = pop.length - 1; i >= 0; i--) {
      const d = Math.sign(pop[i] || 0);
      if (!d) break;
      if (!streakDir) streakDir = d;
      if (d !== streakDir) break;
      streak++;
    }
    const direction = trendChange == null ? 'flat' : trendChange > 0.05 ? 'up' : trendChange < -0.05 ? 'down' : 'flat';
    return {
      first, last,
      totalChange: first.value ? (last.value - first.value) / Math.abs(first.value) : null,
      lastChange: pop.length ? pop[pop.length - 1] : null,
      avgChange: validPop.length ? validPop.reduce((s, v) => s + v, 0) / validPop.length : null,
      halfChange: h1 ? (h2 - h1) / Math.abs(h1) : null,
      trendChange, r2: lr.r2, slope: lr.slope, intercept: lr.intercept, direction,
      best: sorted[0], worst: sorted[sorted.length - 1], streak, streakDir,
      volatility: (() => { const s = stats(validPop); return s.count ? s.std : null; })()
    };
  }

  /** Periods that break from the trend line (robust z on residuals). */
  function seriesAnomalies(series, lr) {
    const pts = series.map((p, i) => ({ ...p, i })).filter(p => p.value != null);
    if (pts.length < 6 || !lr) return [];
    const res = pts.map(p => p.value - (lr.intercept + lr.slope * p.i));
    const med = quantile([...res].sort((a, b) => a - b), 0.5);
    const mad = quantile(res.map(r => Math.abs(r - med)).sort((a, b) => a - b), 0.5);
    const scale = mad > 0 ? mad * 1.4826 : (stats(res).std || 0);
    if (!scale) return [];
    return pts.map((p, k) => ({ ...p, expected: lr.intercept + lr.slope * p.i, z: (res[k] - med) / scale }))
      .filter(p => Math.abs(p.z) >= 3)
      .sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
  }

  /** Row-level outliers per measure via modified z-score (median / MAD). */
  function rowAnomalies(ds, measures, limit = 200) {
    const out = [];
    measures.forEach(ci => {
      const col = ds.columns[ci];
      const vals = ds.rows.map(r => r[ci]);
      const s = stats(vals);
      if (s.count < 8) return;
      // Right-skewed positive data (money, counts) is judged on a log scale so ordinary big orders aren't flagged.
      const useLog = s.negatives / s.count <= 0.05 && s.skew > 1 && vals.filter(v => v > 0).length >= 8;
      const tf = v => (useLog ? Math.log1p(v) : v);
      const basis = useLog ? vals.filter(v => v != null && v > 0).map(tf) : vals;
      const t = stats(basis);
      let scale = t.mad * 1.4826;
      if (!scale) scale = (t.q3 - t.q1) / 1.349;
      if (!scale) scale = t.std;
      if (!scale) return;
      // A value must break both the robust z-score and the 1.5×IQR fence (guards against multi-modal columns like price tiers).
      const iqr = t.q3 - t.q1;
      // Isolated extremes: far beyond the 99th percentile even if the column is wide-ranging.
      const sortedAll = vals.filter(v => v != null).sort((a, b) => a - b);
      const p99 = quantile(sortedAll, 0.99);
      // A value that recurs often (e.g. a menu price, a standard order size) is a normal level, not an outlier.
      const freq = new Map();
      sortedAll.forEach(v => freq.set(v, (freq.get(v) || 0) + 1));
      const common = v => { const f = freq.get(v) || 0; return f >= 3 && f / sortedAll.length >= 0.01; };
      const posMedian = useLog ? quantile(sortedAll.filter(v => v > 0), 0.5) : 0;
      vals.forEach((v, ri) => {
        if (v == null || (useLog && v <= 0) || common(v)) return;
        const x = tf(v);
        let z = (x - t.median) / scale;
        // On a log scale small counts stretch out; only call a value "low" if it is far below the typical level.
        if (useLog && z < 0 && v > posMedian * 0.05) return;
        const outsideFence = !iqr || x > t.q3 + 1.5 * iqr || x < t.q1 - 1.5 * iqr;
        const extreme = s.count >= 50 && p99 > 0 && v > 2.5 * p99;
        if (extreme && z < 3.5) z = 3.5 + v / p99 / 10;
        if ((Math.abs(z) >= 3.5 && outsideFence) || extreme) out.push({ kind: 'outlier', row: ri, col: ci, column: col.name, value: v, z, typical: s.median, direction: z > 0 ? 'high' : 'low' });
      });
      // Unexpected negatives in an otherwise non-negative measure.
      if (s.negatives > 0 && s.negatives / s.count <= 0.05) {
        vals.forEach((v, ri) => {
          if (v != null && v < 0 && !out.some(o => o.row === ri && o.col === ci)) out.push({ kind: 'negative', row: ri, col: ci, column: col.name, value: v, z: -3.5, typical: s.median, direction: 'low' });
        });
      }
    });
    // Future-dated records.
    const now = Date.now() + DAY;
    ds.columns.forEach((c, ci) => {
      if (c.type !== 'date') return;
      ds.rows.forEach((r, ri) => { if (r[ci] != null && r[ci] > now) out.push({ kind: 'future-date', row: ri, col: ci, column: c.name, value: r[ci], z: 4, typical: null, direction: 'high' }); });
    });
    out.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    return { items: out.slice(0, limit), total: out.length };
  }

  /** Group a metric by a dimension. */
  function segment(ds, dimIdx, metricIdx, rowIdx) {
    const idx = rowIdx || ds.rows.map((_, i) => i);
    const kind = metricIdx < 0 ? 'sum' : aggKind(ds.columns[metricIdx]);
    const g = new Map();
    idx.forEach(i => {
      const r = ds.rows[i];
      let k = r[dimIdx];
      k = k == null ? '(missing)' : typeof k === 'boolean' ? (k ? 'Yes' : 'No') : String(k);
      const v = metricIdx < 0 ? 1 : r[metricIdx];
      const b = g.get(k) || { sum: 0, n: 0, rows: 0 };
      b.rows++;
      if (v != null) { b.sum += v; b.n++; }
      g.set(k, b);
    });
    const total = [...g.values()].reduce((s, b) => s + b.sum, 0);
    return [...g.entries()].map(([key, b]) => ({ key, value: kind === 'mean' ? (b.n ? b.sum / b.n : null) : b.sum, count: b.rows, share: kind === 'sum' && total ? b.sum / total : null }))
      .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  }

  /**
   * A measure split by group and period, for heatmaps. Keeps the latest maxP periods and the top maxG groups.
   * Returns { cols:[label], rows:[{label, cells:[{value,count}]}], periods, groups } (periods/groups = totals before trimming).
   */
  function segmentTime(ds, dateIdx, dimIdx, metricIdx, gran, rowIdx, win, maxP = 24, maxG = 10) {
    const idx = rowIdx || ds.rows.map((_, i) => i);
    const all = timeSeries(ds, dateIdx, metricIdx, gran, idx, win);
    const periods = all.slice(-maxP);
    const groups = segment(ds, dimIdx, metricIdx, idx);
    const shown = groups.slice(0, maxG);
    const byKey = new Map(shown.map(g => [g.key, []]));
    idx.forEach(i => {
      let k = ds.rows[i][dimIdx];
      k = k == null ? '(missing)' : typeof k === 'boolean' ? (k ? 'Yes' : 'No') : String(k);
      const list = byKey.get(k); if (list) list.push(i);
    });
    const rows = shown.map(g => {
      const at = new Map(timeSeries(ds, dateIdx, metricIdx, gran, byKey.get(g.key), win).map(p => [p.t, p]));
      return { label: g.key, cells: periods.map(p => { const q = at.get(p.t); return q && q.count ? { value: q.value, count: q.count } : { value: null, count: 0 }; }) };
    });
    return { cols: periods.map(p => p.label), rows, periods: all.length, groups: groups.length };
  }

  // ---------- full analysis ----------
  function analyze(ds, validation) {
    const cols = ds.columns, n = ds.rows.length;
    const colVals = ci => ds.rows.map(r => r[ci]);

    const measures = cols.map((c, i) => i).filter(i => cols[i].type === 'number' && cols[i].role === 'measure' && cols[i].missing < n);
    const dims = cols.map((c, i) => i).filter(i => (cols[i].type === 'category' || cols[i].type === 'boolean') && cols[i].unique >= 2 && cols[i].unique <= 50);
    const dateCols = cols.map((c, i) => i).filter(i => cols[i].type === 'date' && cols[i].missing < n);
    const dateIdx = dateCols.length ? dateCols.sort((a, b) => cols[a].missing - cols[b].missing)[0] : -1;

    // Profiles
    const profiles = cols.map((c, i) => {
      const vals = colVals(i);
      const p = { name: c.name, type: c.type, role: c.role, missing: c.missing, missingPct: n ? c.missing / n : 0, unique: c.unique };
      if (c.type === 'number') p.stats = stats(vals);
      if (c.type === 'date') { const ts = vals.filter(v => v != null); p.min = Math.min(...ts); p.max = Math.max(...ts); }
      if (c.type === 'category' || c.type === 'boolean' || c.type === 'text') {
        const f = new Map(); vals.forEach(v => { if (v != null) f.set(v, (f.get(v) || 0) + 1); });
        p.top = [...f.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, cnt]) => ({ key: typeof k === 'boolean' ? (k ? 'Yes' : 'No') : k, count: cnt, share: cnt / Math.max(1, n - c.missing) }));
      }
      return p;
    });

    // Primary metric: keyword match first, then the one with most variation.
    const ranked = [...measures].sort((a, b) => {
      const d = metricScore(cols[b]) - metricScore(cols[a]);
      if (d) return d;
      return (profiles[b].stats.cv || 0) * (n - cols[b].missing) - (profiles[a].stats.cv || 0) * (n - cols[a].missing);
    });
    const primary = ranked.length ? ranked[0] : -1;

    // Best segment dimension: fewest missing, 2–15 groups.
    const segDims = dims.filter(i => cols[i].unique <= 15).sort((a, b) => ((cols[a].source ? 1 : 0) - (cols[b].source ? 1 : 0)) || (cols[a].missing - cols[b].missing) || (cols[a].unique - cols[b].unique));

    // Time analysis
    let time = null;
    if (dateIdx >= 0) {
      const win = trendWindow(colVals(dateIdx));
      const { minT, maxT } = win;
      const gran = autoGranularity(minT, maxT);
      const metricsT = ranked.slice(0, 8).map(mi => {
        const series = timeSeries(ds, dateIdx, mi, gran, null, win);
        const g = growth(series);
        const lr = g ? { slope: g.slope, intercept: g.intercept } : null;
        return { col: mi, name: cols[mi].name, agg: aggKind(cols[mi]), series, growth: g, anomalies: seriesAnomalies(series, lr) };
      });
      const countSeries = timeSeries(ds, dateIdx, -1, gran, null, win);
      time = { dateIdx, dateName: cols[dateIdx].name, minT, maxT, win, gran, metrics: metricsT, count: { series: countSeries, growth: growth(countSeries) } };
    }

    // Segments for primary metric
    const segments = primary >= 0 ? segDims.slice(0, 4).map(di => ({ dim: di, name: cols[di].name, groups: segment(ds, di, primary) })) : [];

    // Correlations
    const corr = [];
    const cm = ranked.slice(0, 12);
    for (let a = 0; a < cm.length; a++) for (let b = a + 1; b < cm.length; b++) {
      const r = pearson(colVals(cm[a]), colVals(cm[b]));
      if (r && Math.abs(r.r) >= 0.5 && Math.abs(r.r) < 0.9999) corr.push({ a: cols[cm[a]].name, b: cols[cm[b]].name, r: r.r, n: r.n });
    }
    corr.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));

    const anomalies = rowAnomalies(ds, measures);

    const result = { n, measures: ranked, dims, segDims, dateIdx, primary, profiles, time, segments, correlations: corr, anomalies, validation };
    result.insights = buildInsights(ds, result);
    return result;
  }

  function corrWord(r) { const a = Math.abs(r); return a >= 0.8 ? 'very strong' : a >= 0.65 ? 'strong' : 'moderate'; }

  function buildInsights(ds, A) {
    const out = [];
    const cols = ds.columns;
    const add = (type, title, text, tone = 'neutral') => out.push({ type, title, text, tone });
    const pc = A.primary >= 0 ? cols[A.primary] : null;
    const ps = pc ? A.profiles[A.primary].stats : null;

    if (pc) {
      const kind = aggKind(pc);
      if (kind === 'sum') add('figure', `Total ${pc.name}`, `${pc.name} totals ${fmtValue(ps.sum, pc)} across ${ps.count.toLocaleString()} records (average ${fmtValue(ps.mean, pc)} per record, median ${fmtValue(ps.median, pc)}).`);
      else add('figure', `Average ${pc.name}`, `${pc.name} averages ${fmtValue(ps.mean, pc)} (median ${fmtValue(ps.median, pc)}, range ${fmtValue(ps.min, pc)} – ${fmtValue(ps.max, pc)}).`);
    }

    if (A.time) {
      const T = A.time;
      add('figure', 'Time coverage', `Data runs from ${V.fmtDate(T.minT)} to ${V.fmtDate(T.maxT)} and is tracked by ${T.gran}.${T.win.excluded ? ` ${T.win.excluded} record(s) with future or stray dates were left out of the trend lines.` : ''}`);
      T.metrics.slice(0, 3).forEach(m => {
        const g = m.growth;
        if (!g) return;
        const what = m.agg === 'mean' ? `Average ${m.name}` : m.name;
        if (g.direction === 'flat') add('trend', `${what} is stable`, `${what} shows no clear trend over the period (trend-line change ${fmtPct(g.trendChange)}).`);
        else add('trend', `${what} is trending ${g.direction}`, `${what} moved from ${fmtValue(g.first.value, cols[m.col])} (${g.first.label}) to ${fmtValue(g.last.value, cols[m.col])} (${g.last.label}). The trend line implies ${fmtPct(g.trendChange)} over the period; the second half is ${fmtPct(g.halfChange)} vs the first half.${g.r2 < 0.3 ? ' The trend is noisy (R² ' + g.r2.toFixed(2) + ').' : ''}`, g.direction === 'up' ? 'good' : 'bad');
        if (m === T.metrics[0]) {
          add('figure', `Peak ${T.gran}`, `The strongest ${T.gran} for ${m.name} was ${g.best.label} (${fmtValue(g.best.value, cols[m.col])}); the weakest was ${g.worst.label} (${fmtValue(g.worst.value, cols[m.col])}).`);
          if (g.streak >= 3) add('trend', `${g.streak}-${T.gran} ${g.streakDir > 0 ? 'growth' : 'decline'} streak`, `${m.name} has ${g.streakDir > 0 ? 'increased' : 'decreased'} for ${g.streak} consecutive ${T.gran}s up to ${g.last.label}.`, g.streakDir > 0 ? 'good' : 'bad');
          if (g.lastChange != null) add('trend', `Latest ${T.gran} change`, `${m.name} changed ${fmtPct(g.lastChange)} in ${g.last.label} versus the previous ${T.gran}. Note: the latest period may be incomplete.`, g.lastChange >= 0 ? 'good' : 'bad');
        }
        m.anomalies.slice(0, 2).forEach(a => add('anomaly', `Unusual ${T.gran}: ${a.label}`, `${m.name} was ${fmtValue(a.value, cols[m.col])} in ${a.label}, ${a.z > 0 ? 'well above' : 'well below'} the expected ~${fmtValue(a.expected, cols[m.col])}.`, 'warn'));
      });
    }

    A.segments.slice(0, 2).forEach(s => {
      const g = s.groups.filter(x => x.key !== '(missing)');
      if (g.length < 2 || !pc) return;
      const top = g[0], bottom = g[g.length - 1];
      if (top.share != null) {
        add('segment', `${top.key} leads by ${s.name}`, `${top.key} contributes ${fmtShare(top.share)} of total ${pc.name} (${fmtValue(top.value, pc)}); ${bottom.key} contributes the least (${fmtShare(bottom.share)}).`);
        if (top.share > 0.5 && g.length > 2) add('segment', 'High concentration', `Over half of ${pc.name} comes from a single ${s.name} (${top.key}) — a concentration risk worth monitoring.`, 'warn');
      } else {
        add('segment', `${top.key} is highest by ${s.name}`, `Average ${pc.name} is highest for ${top.key} (${fmtValue(top.value, pc)}) and lowest for ${bottom.key} (${fmtValue(bottom.value, pc)}).`);
      }
    });

    A.correlations.slice(0, 3).forEach(c => add('relationship', `${c.a} ↔ ${c.b}`, `${c.a} and ${c.b} have a ${corrWord(c.r)} ${c.r > 0 ? 'positive' : 'negative'} relationship (r = ${c.r.toFixed(2)}, ${c.n} rows): when one rises, the other tends to ${c.r > 0 ? 'rise' : 'fall'}. Correlation does not prove cause.`));

    if (A.anomalies.total) {
      const byCol = {};
      A.anomalies.items.forEach(a => { byCol[a.column] = (byCol[a.column] || 0) + 1; });
      add('anomaly', `${A.anomalies.total} anomalous value${A.anomalies.total > 1 ? 's' : ''} detected`, 'Flagged: ' + Object.entries(byCol).map(([k, v]) => `${v} in ${k}`).join(', ') + '. See the Anomalies section for each record.', 'warn');
    } else add('anomaly', 'No significant outliers', 'No values were far enough from the typical range to be flagged.', 'good');

    A.measures.slice(0, 6).forEach(ci => {
      const s = A.profiles[ci].stats;
      if (s.count > 20 && Math.abs(s.skew) > 2) add('distribution', `${cols[ci].name} is highly skewed`, `${cols[ci].name} has a long ${s.skew > 0 ? 'upper' : 'lower'} tail: the mean (${fmtValue(s.mean, cols[ci])}) is ${s.skew > 0 ? 'pulled above' : 'pulled below'} the median (${fmtValue(s.median, cols[ci])}) by a few extreme values.`);
    });

    if (A.validation) add('quality', `Data quality score: ${A.validation.score}/100`, `${A.validation.warnings.length ? A.validation.warnings.length + ' warning(s) noted.' : 'No data quality warnings.'} ${(100 - A.validation.missingRatio * 100).toFixed(1)}% of cells are filled after cleaning.`, A.validation.score >= 80 ? 'good' : A.validation.score >= 60 ? 'warn' : 'bad');
    return out;
  }

  DL.analyzer = { analyze, stats, timeSeries, trendWindow, segment, segmentTime, growth, seriesAnomalies, autoGranularity, aggKind, periodLabel };
  DL.fmt = { num: fmtNum, pct: fmtPct, share: fmtShare, value: fmtValue };
})(window.DL);

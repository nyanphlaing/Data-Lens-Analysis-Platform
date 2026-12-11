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
    if (col && col.type === 'date') return V.fmtDate(v, col.unit);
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
  const MEAN_RE = /\b(prices?|rates?|ratios?|percent(age|ile)?|pct|scores?|ratings?|avg|average|mean|median|ages?|temp|temperature|margins?|satisfaction|nps|conversion|discounts?|per|hourly|unit cost|unit value|latitude|longitude)\b|%/i;
  // Levels, not flows: the same staff, stock or balance is counted again in every period, so adding periods up is wrong.
  const LEVEL_RE = /\b(headcount|head count|fte|employees|(stock|inventory)( level| on hand| balance)?|on hand|(account |closing |opening |current )?balance|capacity|occupancy)\b(?! (sold|movement|in|out|received|adjustment|cost|value))/i;
  // Readings taken of one thing at a time (health, weather, school, machines): adding them up means nothing.
  const READING_RE = /\b(humidity|bmi|body mass index|blood pressure|(systolic|diastolic)( bp)?|bp|pressure|heart ?rate|pulse|bpm|cholesterol|glucose|insulin|h(a)?emoglobin|hba1c|spo2|oxygen level|(exam|test|assignment|coursework|final|midterm|quiz|subject|maths?|reading|writing|science|english) (marks?|grades?|results?)|marks?|grades?|gpa|cgpa|iq|percentile|rank|ranking|(body|birth) ?weight|height|bmi|waist|speed|velocity|acceleration|mph|km ?\/ ?h|kmh|m ?\/ ?s|mpg|rpm|horsepower|voltage|density|concentration|ppm|ph|altitude|elevation|depth|diameter|radius|thickness|(sepal|petal) (length|width)|(response|reaction|load|processing|cycle|lead|wait|waiting|delivery|turnaround|resolution|handling) (time|days|hours|minutes)|days to [a-z]+|time to [a-z]+|latency|ping|uptime|utili[sz]ation|(cpu|memory|ram|disk|gpu) (usage|load|use|utili[sz]ation)|dew point|visibility|uv index|aqi|pm ?2 ?5|pm ?10|noise level|decibels?|tenure|years? of experience|experience|life expectancy|unemployment|inflation|index|efficiency|accuracy|confidence|probability|csat|ces|credit limit)\b/i;
  // …unless the name says it counts or prices something ("Grade A sold", "Pressure washer sales").
  const FLOW_RE = /\b(sold|sales|revenue|qty|quantity|units|orders?|cost|spend|amount|fees?|fines?|count|number of|no of|washers?)\b/i;
  // "unitPrice", "unit_price" and "Unit-Price" all read as "unit price".
  const words = name => String(name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ');

  function metricScore(col) {
    let s = 0;
    METRIC_KEYWORDS.forEach(([re, w]) => { if (re.test(col.name)) s = Math.max(s, w); });
    // A price says little by itself: lead with how much was sold when the file has that.
    if (/\bprices?\b/i.test(words(col.name)) && aggKind(col) === 'mean') s = Math.min(s, 3);
    return s;
  }
  /** How a metric should be rolled up over time / segments. */
  function aggKind(col) {
    if (!col || col.id === '__count') return 'sum';
    if (col.agg) return col.agg;   // chosen by hand in Adjust columns
    const name = words(col.name);
    if (col.percent || /\b(avg|average|mean)\b/i.test(name)) return 'mean';
    // "Total price", "Discount amount" or a margin in money are amounts, which do add up.
    if (/\btotal\b/i.test(name) || /\b(discount|margin)s?\b.*\b(amount|value|total)\b/i.test(name) || (col.currency && /\b(discount|margin)s?\b/i.test(name))) return 'sum';
    if (MEAN_RE.test(name) || LEVEL_RE.test(name)) return 'mean';
    if ((READING_RE.test(name) || READING_RE.test(col.name)) && !FLOW_RE.test(name)) return 'mean';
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

  /** Data stamped only with the 1st of a month, quarter or year can't be split finer than that. */
  function stampedGranularity(ts, gran) {
    const days = new Set(ts);
    if (days.size < 2) return gran;
    let lvl = 'year';
    for (const t of days) {
      const d = new Date(t);
      if (t % DAY || d.getUTCDate() !== 1) return gran;
      if (d.getUTCMonth() % 3) lvl = 'month'; else if (lvl === 'year' && d.getUTCMonth()) lvl = 'quarter';
    }
    const order = ['day', 'week', 'month', 'quarter', 'year'];
    return order.indexOf(lvl) > order.indexOf(gran) ? lvl : gran;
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
    // A stray date is far off compared with how the rest are spaced, so yearly or monthly data is never trimmed.
    const steps = [];
    for (let i = 1; i < s.length; i++) if (s[i] > s[i - 1]) steps.push(s[i] - s[i - 1]);
    const usual = steps.length > 2 ? quantile(steps.sort((a, b) => a - b), 0.5) * 3 : 0;
    const far = (g, span) => g > span * 0.2 && g > usual;
    const maxDrop = Math.max(1, Math.floor(s.length * 0.01));
    let lo = 0, hi = s.length - 1, dropped = 0;
    while (hi - lo > 4 && dropped < maxDrop) {
      const span = s[hi] - s[lo];
      if (far(s[lo + 1] - s[lo], span)) { lo++; dropped++; }
      else if (far(s[hi] - s[hi - 1], span)) { hi--; dropped++; }
      else break;
    }
    return { minT: s[lo], maxT: s[hi], excluded: ts.filter(t => t != null && (t < s[lo] || t > s[hi])).length };
  }

  const SLACK = { week: 0, month: 1, quarter: 3, year: 7 };   // days a period may miss at its edge and still count as whole
  const covers = new WeakMap();
  /** The sorted distinct days in a date column, and how far apart they normally are. */
  function dayCover(ds, dateIdx) {
    let byCol = covers.get(ds.rows);
    if (!byCol) covers.set(ds.rows, byCol = new Map());
    let c = byCol.get(dateIdx);
    if (!c) {
      const set = new Set();
      ds.rows.forEach(r => { if (r[dateIdx] != null) set.add(Math.floor(r[dateIdx] / DAY)); });
      const days = [...set].sort((a, b) => a - b);
      const gaps = days.slice(1).map((d, i) => d - days[i]).sort((a, b) => a - b);
      const wd = [0, 0, 0, 0, 0, 0, 0];
      days.forEach(d => { wd[d % 7 < 0 ? d % 7 + 7 : d % 7]++; });
      // Daily data: only the weekdays it normally has count as missing (an office closed at weekends). Otherwise go by the usual gap.
      const daily = gaps.length && quantile(gaps, 0.5) === 1 && quantile(gaps, 0.95) <= 3;
      byCol.set(dateIdx, c = { days, gap: !gaps.length ? Infinity : daily ? 1 : quantile(gaps, 0.95), open: wd.map(x => !daily || x >= days.length * 0.05) });
    }
    return c;
  }
  /**
   * Which of the first and last periods are only partly covered by the data: an export taken on 5 January holds five
   * days of that month, which must not be compared with whole months. Data with few dates gets more benefit of the doubt.
   */
  function partialPeriods(ds, dateIdx, gran, win) {
    const out = new Set();
    if (gran === 'day') return out;
    const { days, gap, open } = dayCover(ds, dateIdx);
    const lo = win ? Math.floor(win.minT / DAY) : -Infinity, hi = win ? Math.floor(win.maxT / DAY) : Infinity;
    const first = days.find(d => d >= lo);
    let last; for (let i = days.length - 1; i >= 0 && last == null; i--) if (days[i] <= hi) last = days[i];
    if (first == null || last == null || first > last) return out;
    const slack = Math.max(SLACK[gran], gap - 1);
    const p0 = periodStart(first * DAY, gran), p1 = periodStart(last * DAY, gran);
    const missing = (from, to) => { let n = 0; for (let d = from; d < to; d++) if (open[((d % 7) + 7) % 7]) n++; return n; };
    if (missing(p0 / DAY, first) > slack) out.add(p0);
    if (missing(last + 1, nextPeriod(p1, gran) / DAY) > slack) out.add(p1);
    return out;
  }

  /** Each point: { t, label, value, count, partial } — partial = an added-up figure for a period the data only partly covers. */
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
    const cut = kind === 'sum' ? partialPeriods(ds, dateIdx, gran, win) : new Set();
    const out = [];
    let guard = 0;
    for (let t = minT; t <= maxT && guard < 5000; t = nextPeriod(t, gran), guard++) {
      const b = buckets.get(t);
      out.push({ t, label: periodLabel(t, gran), value: b ? (kind === 'mean' ? b.sum / b.n : b.sum) : (kind === 'mean' ? null : 0), count: b ? b.n : 0, partial: cut.has(t) });
    }
    return out;
  }

  /** Growth & trend summary for a period series. Partly covered periods are left out of every comparison. */
  function growth(series) {
    const usable = p => p.value != null && !p.partial;
    const pts = series.filter(usable);
    if (pts.length < 2) return null;
    const first = pts[0], last = pts[pts.length - 1];
    const pop = [];
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1].value;
      pop.push(prev ? (pts[i].value - prev) / Math.abs(prev) : null);
    }
    const validPop = pop.filter(v => v != null && isFinite(v));
    const lr = linreg(series.map(p => (usable(p) ? p.value : null)));
    const fitAt = p => lr.intercept + lr.slope * series.indexOf(p);
    const fitStart = fitAt(first), fitEnd = fitAt(last);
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
      partial: series.filter(p => p.partial), best: sorted[0], worst: sorted[sorted.length - 1], streak, streakDir,
      volatility: (() => { const s = stats(validPop); return s.count ? s.std : null; })()
    };
  }

  /** Periods that break from the trend line (robust z on residuals). */
  function seriesAnomalies(series, lr) {
    const pts = series.map((p, i) => ({ ...p, i })).filter(p => p.value != null && !p.partial);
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
      if (s.negatives > 0 && s.negatives / s.count <= 0.05 && aggKind(col) !== 'mean') {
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
    return { items: out.slice(0, limit), total: out.length, all: out };
  }

  // ---------- growth headline ----------
  /** Is a rise good (+1), bad (−1) or neither (0) for a measure with this name? */
  const BAD_UP_RE = /cost|expense|spend|refund|\breturns?\b(?!\s+on)|complaint|churn|defect|error|fault|downtime|delay|overdue|debt|loss|absen|waste|scrap|injur|incident|cancel|lead.?time|wait/i;
  const GOOD_UP_RE = /revenue|sales|turnover|profit|income|margin|earnings|gmv|billed|order|sold|customer|subscriber|visitor|sign-?up|conversion|rating|score|satisfaction|nps/i;
  const polarity = name => (BAD_UP_RE.test(name) ? -1 : GOOD_UP_RE.test(name) ? 1 : 0);

  /** Total (or average) of a metric over rows dated from `from` up to, not including, `to`. */
  function windowValue(ds, dateIdx, mi, from, to, idx) {
    let sum = 0, n = 0;
    idx.forEach(i => { const t = ds.rows[i][dateIdx], v = mi < 0 ? 1 : ds.rows[i][mi]; if (t != null && v != null && t >= from && t < to) { sum += v; n++; } });
    return { n, value: !n ? null : aggKind(ds.columns[mi]) === 'mean' ? sum / n : sum };
  }

  /** The two halves of a series as [start, end, start, end), leaving out periods the data only partly covers. */
  function halves(series, gran, win) {
    const s = series.filter(p => !p.partial), half = Math.floor(s.length / 2);
    if (half < 2) return null;
    return [s[0].t, s[half].t, s[s.length - half].t, Math.min(nextPeriod(s[s.length - 1].t, gran), win.maxT + 1)];
  }

  /**
   * The growth figure reports lead with: the latest 12 complete months against the 12 before them (like for like, so
   * seasons cancel out) or, with under two years of data, the second half of the period against the first.
   * Unlike the trend line it compares real totals, so it stays meaningful when results jump around.
   */
  function headlineGrowth(ds, dateIdx, mi, gran, win, rowIdx) {
    const idx = rowIdx || ds.rows.map((_, i) => i);
    const make = (a, b, c, d, words) => {
      const base = windowValue(ds, dateIdx, mi, a, b, idx), now = windowValue(ds, dateIdx, mi, c, d, idx);
      if (!base.n || !now.n || !(base.value > 0)) return null;
      const change = (now.value - base.value) / base.value;
      return { change, direction: change > 0.05 ? 'up' : change < -0.05 ? 'down' : 'flat', ...words };
    };
    const inWin = idx.map(i => ds.rows[i][dateIdx]).filter(t => t != null && t >= win.minT && t <= win.maxT);
    if (!inWin.length) return null;
    // Whole months only: a first or last month that is only partly covered is left out. Data stamped with one date a
    // month (e.g. always the 1st) counts as covering that month.
    const days = new Map();
    inWin.forEach(t => { const p = periodStart(t, 'month'); if (!days.has(p)) days.set(p, new Set()); days.get(p).add(t); });
    const stamped = [...days.values()].every(s => s.size === 1);
    let start = periodStart(win.minT, 'month'), end = nextPeriod(periodStart(win.maxT, 'month'), 'month');
    if (!stamped && win.minT - start > 7 * DAY) start = nextPeriod(start, 'month');
    if (!stamped && end - win.maxT > 8 * DAY) end = periodStart(win.maxT, 'month');
    // Figures stamped once a quarter or a year stand for the whole of it.
    if (stamped && days.size > 1) {
      const ms = [...days.keys()].map(t => new Date(t).getUTCMonth());
      const g = ms.every(x => x === 0) ? 'year' : ms.every(x => x % 3 === 0) ? 'quarter' : null;
      if (g) end = nextPeriod(periodStart(win.maxT, g), g);
    }
    const e = new Date(end), y = e.getUTCFullYear(), m = e.getUTCMonth();
    const mid = Date.UTC(y - 1, m, 1), from = Date.UTC(y - 2, m, 1);
    if (from >= start) {
      const last = periodLabel(Date.UTC(y, m - 1, 1), 'month');
      const r = make(from, mid, mid, end, m === 0
        ? { basis: 'year', now: `in ${y - 1}`, then: `in ${y - 2}`, short: `${y - 1} vs ${y - 2}` }
        : { basis: 'year', now: `in the 12 months to ${last}`, then: 'in the 12 months before', short: `12 months to ${last} vs 12 before` });
      if (r) return r;
    }
    const ser = timeSeries(ds, dateIdx, mi, gran, idx, win);
    const hv = halves(ser, gran, win);
    if (!hv || ser.filter(p => !p.partial).length < 4) return null;
    return make(...hv, { basis: 'half', now: 'in the second half of the period', then: 'in the first half', short: '2nd half vs 1st half' });
  }

  /**
   * How far the main results depend on values flagged for checking: the same figures with and without those rows.
   * Null when nothing is flagged in the main measure, or so many rows are that they look normal for this data (> 2%).
   */
  function sensitivityTo(ds, A) {
    if (A.primary < 0) return null;
    const drop = new Set(A.anomalies.all.filter(a => a.col === A.primary && a.kind !== 'future-date').map(a => a.row));
    if (!drop.size || drop.size > Math.max(3, A.n * 0.02)) return null;
    const pc = ds.columns[A.primary], mean = aggKind(pc) === 'mean', T = A.time;
    const keep = ds.rows.map((_, i) => i).filter(i => !drop.has(i));
    const s0 = A.profiles[A.primary].stats, s1 = stats(keep.map(i => ds.rows[i][A.primary]));
    const v0 = mean ? s0.mean : s0.sum, v1 = mean ? s1.mean : s1.sum;
    const rows = [[mean ? `Average ${pc.name}` : `Total ${pc.name}`, fmtValue(v0, pc), fmtValue(v1, pc)]];
    let material = !!v0 && Math.abs((v0 - v1) / v0) >= 0.05;
    const out = { drop, keep, count: drop.size };
    if (T) {
      const h0 = A.headline, h1 = h0 && !h0.like && headlineGrowth(ds, T.dateIdx, A.primary, T.gran, T.win, keep);
      if (h0 && h1) { rows.push([`Change, ${h0.short}`, fmtPct(h0.change), fmtPct(h1.change)]); out.directionChanged = h0.direction !== h1.direction; out.change = h1.change; }
      const g0 = T.metrics[0].growth, g1 = growth(timeSeries(ds, T.dateIdx, A.primary, T.gran, keep, T.win));
      if (g0 && g1) { rows.push([`Best ${T.gran}`, g0.best.label, g1.best.label]); out.best = g1.best; out.bestChanged = g0.best.label !== g1.best.label; }
    }
    const seg = A.segments[0];
    if (seg) {
      const top0 = seg.groups.find(g => g.key !== '(missing)'), top1 = segment(ds, seg.dim, A.primary, keep).find(g => g.key !== '(missing)');
      if (top0 && top1) { rows.push([`Top ${seg.name}`, top0.key, top1.key]); out.topChanged = top0.key !== top1.key; }
    }
    if (out.directionChanged || out.bestChanged || out.topChanged) material = true;
    return Object.assign(out, { rows, material });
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

  /** A panel: one row per group per date (each city every month). Returns { dim, dateIdx } or null. */
  function panelOf(ds) {
    const dateIdx = ds.columns.findIndex(c => c.type === 'date');
    if (dateIdx < 0) return null;
    const dates = new Set(ds.rows.map(r => r[dateIdx])).size;
    if (dates < 3) return null;
    let best = null;
    ds.columns.forEach((c, i) => {
      if (c.source || (c.type !== 'category' && c.type !== 'text') || c.unique < 5 || (best && c.unique <= ds.columns[best.dim].unique)) return;
      const n = ds.rows.length;
      if (n / c.unique < 3 || n / (c.unique * dates) < 0.3 || n > c.unique * dates * 1.05) return;
      const seen = new Set(ds.rows.map(r => r[i] + '|' + r[dateIdx]));
      if (seen.size >= n * 0.95) best = { dim: i, dateIdx };
    });
    return best;
  }

  /** In a panel, groups that start or stop partway look like growth or decline. Measure it without them. */
  function groupsJoining(ds, A) {
    const p = A.time && A.primary >= 0 ? panelOf(ds) : null;
    if (!p || p.dateIdx !== A.dateIdx) return null;
    const ser = A.time.metrics[0].series.filter(x => x.value != null && !x.partial);
    if (ser.length < 2) return null;
    const first = ser[0], last = ser[ser.length - 1], at = { a: new Set(), b: new Set() };
    ds.rows.forEach(r => {
      if (r[A.dateIdx] == null || r[A.primary] == null || r[p.dim] == null) return;
      const t = periodStart(r[A.dateIdx], A.time.gran);
      if (t === first.t) at.a.add(r[p.dim]); if (t === last.t) at.b.add(r[p.dim]);
    });
    const near = latestLike(ds, A, p, ser);
    const both = new Set([...at.a].filter(k => at.b.has(k)));
    if (both.size < 3 || Math.abs(at.a.size - at.b.size) < 0.05 * Math.max(at.a.size, at.b.size)) return near;
    const keep = ds.rows.map((_, i) => i).filter(i => both.has(ds.rows[i][p.dim]));
    const s = timeSeries(ds, A.dateIdx, A.primary, A.time.gran, keep, A.time.win), v = t => (s.find(x => x.t === t) || {}).value;
    const a = v(first.t), b = v(last.t);
    if (!(a > 0) || b == null || !(first.value > 0)) return near;
    const raw = (last.value - first.value) / first.value, like = (b - a) / a, name = ds.columns[p.dim].name, m = ds.columns[A.primary].name;
    return { raw, like, latest: near, text: `Some groups joined or left partway: "${name}" has ${at.a.size} groups in ${first.label} and ${at.b.size} in ${last.label}. Part of the change in ${m} over that time (${fmtPct(raw)}) comes from that. For the ${both.size} present at both ends, ${m} changed ${fmtPct(like)}.${near ? ' ' + near.text : ''}` };
  }
  /** The same check on the latest full period against the one before it, which is what most people quote. */
  function latestLike(ds, A, p, ser) {
    const now = ser[ser.length - 1], then = ser[ser.length - 2], sets = new Map([[then.t, new Set()], [now.t, new Set()]]);
    ds.rows.forEach(r => {
      if (r[A.dateIdx] == null || r[A.primary] == null || r[p.dim] == null) return;
      const s = sets.get(periodStart(r[A.dateIdx], A.time.gran));
      if (s) s.add(r[p.dim]);
    });
    const x = sets.get(then.t), y = sets.get(now.t), both = new Set([...x].filter(k => y.has(k)));
    if (both.size < 3 || both.size > 0.97 * Math.max(x.size, y.size)) return null;
    const s = timeSeries(ds, A.dateIdx, A.primary, A.time.gran, ds.rows.map((_, i) => i).filter(i => both.has(ds.rows[i][p.dim])), A.time.win);
    const v = t => (s.find(q => q.t === t) || {}).value, a = v(then.t), b = v(now.t);
    if (!(a > 0) || b == null || !(then.value > 0)) return null;
    const raw = (now.value - then.value) / then.value, like = (b - a) / a;
    if (Math.abs(raw - like) < 0.01) return null;
    const name = ds.columns[p.dim].name, m = ds.columns[A.primary].name, self = { raw, like };
    return { raw, like, latest: self, text: `Groups joined or left between ${then.label} and ${now.label}: "${name}" has ${x.size} in the first and ${y.size} in the second. For the ${both.size} in both, ${m} changed ${fmtPct(like)}, not ${fmtPct(raw)}.` };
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
      if (c.type === 'date') { p.min = Infinity; p.max = -Infinity; vals.forEach(v => { if (v != null) { if (v < p.min) p.min = v; if (v > p.max) p.max = v; } }); }
      if (c.type === 'category' || c.type === 'boolean' || c.type === 'text') {
        const f = new Map(); vals.forEach(v => { if (v != null) f.set(v, (f.get(v) || 0) + 1); });
        p.top = [...f.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, cnt]) => ({ key: typeof k === 'boolean' ? (k ? 'Yes' : 'No') : k, count: cnt, share: cnt / Math.max(1, n - c.missing) }));
      }
      return p;
    });

    // Primary metric: keyword match first, then the one with most variation.
    const ranked = [...measures].sort((a, b) => {
      if (!cols[a].once !== !cols[b].once) return cols[a].once ? 1 : -1;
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
      const gran = stampedGranularity(colVals(dateIdx).filter(t => t != null && t >= minT && t <= maxT), autoGranularity(minT, maxT));
      const metricsT = ranked.filter(mi => !cols[mi].once).slice(0, 8).map(mi => {
        const series = timeSeries(ds, dateIdx, mi, gran, null, win);
        const g = growth(series);
        const lr = g ? { slope: g.slope, intercept: g.intercept } : null;
        return { col: mi, name: cols[mi].name, agg: aggKind(cols[mi]), series, growth: g, anomalies: seriesAnomalies(series, lr) };
      });
      const countSeries = timeSeries(ds, dateIdx, -1, gran, null, win);
      time = { dateIdx, dateName: cols[dateIdx].name, unit: cols[dateIdx].unit, minT, maxT, win, gran, metrics: metricsT, count: { series: countSeries, growth: growth(countSeries) } };
    }

    // Segments for primary metric
    const segments = primary >= 0 ? segDims.slice(0, 4).map(di => ({ dim: di, name: cols[di].name, groups: segment(ds, di, primary) })) : [];

    // Correlations
    const corr = [];
    const cm = ranked.slice(0, 12);
    for (let a = 0; a < cm.length; a++) for (let b = a + 1; b < cm.length; b++) {
      const r = pearson(colVals(cm[a]), colVals(cm[b]));
      if (r && Math.abs(r.r) >= 0.5 && Math.abs(r.r) < 0.9999) corr.push({ a: cols[cm[a]].name, b: cols[cm[b]].name, r: r.r, n: r.n, ia: cm[a], ib: cm[b] });
    }
    corr.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));

    const anomalies = rowAnomalies(ds, measures);
    // Does each link survive without the values flagged for checking? A couple of extreme rows can fake a strong one.
    corr.forEach(c => {
      const bad = new Set(anomalies.all.filter(a => a.kind !== 'future-date' && (a.col === c.ia || a.col === c.ib)).map(a => a.row));
      const pick = ci => ds.rows.filter((_, i) => !bad.has(i)).map(r => r[ci]);
      const r = bad.size ? pearson(pick(c.ia), pick(c.ib)) : null;
      c.rClean = bad.size ? (r ? r.r : 0) : c.r;
      delete c.ia; delete c.ib;
    });

    const result = { n, measures: ranked, dims, segDims, dateIdx, primary, profiles, time, segments, correlations: corr, anomalies, validation };
    result.headline = time && primary >= 0 ? headlineGrowth(ds, dateIdx, primary, time.gran, time.win) : null;
    result.polarity = primary >= 0 ? polarity(cols[primary].name) : 0;
    result.sensitivity = sensitivityTo(ds, result);
    result.panel = groupsJoining(ds, result);
    // An average moves when groups come and go, so the headline compares the same groups in both years.
    const same = result.panel && result.panel.latest, H = result.headline;
    if (same && H && H.basis === 'year' && time.gran === 'year' && aggKind(cols[primary]) === 'mean') {
      result.headline = { ...H, change: same.like, direction: same.like > 0.05 ? 'up' : same.like < -0.05 ? 'down' : 'flat', like: true, now: `${H.now}, for the groups present in both,`, short: `${H.short}, same groups` };
      result.sensitivity = sensitivityTo(ds, result);
    }
    if (result.panel) {
      if (validation) validation.warnings.push(result.panel.text);
      ds.warnings = (ds.warnings || []).filter(w => !/roups joined or left/.test(w)).concat(result.panel.text);
    }
    result.insights = buildInsights(ds, result);
    return result;
  }

  function corrWord(r) { const a = Math.abs(r); return a >= 0.8 ? 'very strong' : a >= 0.65 ? 'strong' : 'moderate'; }

  const cutNote = g => (g.partial.length ? ` ${g.partial.map(p => p.label).join(' and ')} ${g.partial.length > 1 ? 'are' : 'is'} only partly covered by the data, so left out of trends and growth.` : '');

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
      add('figure', 'Time coverage', `Data runs from ${V.fmtDate(T.minT, T.unit)} to ${V.fmtDate(T.maxT, T.unit)} and is tracked by ${T.gran}.${T.win.excluded ? ` ${T.win.excluded} record(s) with future or stray dates were left out of the trend lines.` : ''}`);
      T.metrics.slice(0, 3).forEach(m => {
        const g = m.growth;
        if (!g) return;
        const what = m.agg === 'mean' ? `Average ${m.name}` : m.name;
        const h = m === T.metrics[0] ? A.headline : null;
        const dir = h ? h.direction : g.direction;
        const good = polarity(m.name) * (dir === 'up' ? 1 : -1);
        const tone = good > 0 ? 'good' : good < 0 ? 'bad' : 'neutral';
        if (h) add('trend', dir === 'flat' ? `${what} is stable` : `${what} is ${dir === 'up' ? 'up' : 'down'}, ${h.short}`, `${what} ${h.now} was ${dir === 'flat' ? 'about the same as' : `${fmtPct(Math.abs(h.change)).replace('+', '')} ${h.change > 0 ? 'higher' : 'lower'} than`} ${h.then}.${A.sensitivity && A.sensitivity.change != null ? ` Without the ${A.sensitivity.count} flagged record(s): ${fmtPct(A.sensitivity.change)}.` : ''} The trend line implies ${fmtPct(g.trendChange)}${g.r2 < 0.3 ? `, but fits poorly (R² ${g.r2.toFixed(2)}) and should not be quoted on its own` : ` (R² ${g.r2.toFixed(2)})`}.`, dir === 'flat' ? 'neutral' : tone);
        else if (g.direction === 'flat') add('trend', `${what} is stable`, `${what} shows no clear trend over the period (trend-line change ${fmtPct(g.trendChange)}).`);
        else add('trend', `${what} is trending ${g.direction}`, `${what} moved from ${fmtValue(g.first.value, cols[m.col])} (${g.first.label}) to ${fmtValue(g.last.value, cols[m.col])} (${g.last.label}). The trend line implies ${fmtPct(g.trendChange)} over the period; the second half is ${fmtPct(g.halfChange)} vs the first half.${g.r2 < 0.3 ? ' The trend is noisy (R² ' + g.r2.toFixed(2) + ').' : ''}`, tone);
        if (m === T.metrics[0]) {
          add('figure', `Peak ${T.gran}`, `The strongest ${T.gran} for ${m.name} was ${g.best.label} (${fmtValue(g.best.value, cols[m.col])}); the weakest was ${g.worst.label} (${fmtValue(g.worst.value, cols[m.col])}).${A.sensitivity && A.sensitivity.bestChanged ? ` Without the flagged record(s) the strongest would be ${A.sensitivity.best.label}.` : ''}`);
          if (g.streak >= 3) add('trend', `${g.streak}-${T.gran} ${g.streakDir > 0 ? 'growth' : 'decline'} streak`, `${m.name} has ${g.streakDir > 0 ? 'increased' : 'decreased'} for ${g.streak} consecutive ${T.gran}s up to ${g.last.label}.`, polarity(m.name) * g.streakDir > 0 ? 'good' : polarity(m.name) ? 'bad' : 'neutral');
          if (g.lastChange != null) add('trend', `Latest ${T.gran} change`, `${m.name} changed ${fmtPct(g.lastChange)} in ${g.last.label} versus the previous ${T.gran}.${cutNote(g)}`, polarity(m.name) * g.lastChange > 0 ? 'good' : polarity(m.name) * g.lastChange < 0 ? 'bad' : 'neutral');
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

    A.correlations.slice(0, 3).forEach(c => add('relationship', `${c.a} ↔ ${c.b}`, `${c.a} and ${c.b} have a ${corrWord(c.r)} ${c.r > 0 ? 'positive' : 'negative'} relationship (r = ${c.r.toFixed(2)}, ${c.n} rows): when one rises, the other tends to ${c.r > 0 ? 'rise' : 'fall'}. ${Math.abs(c.rClean) < Math.abs(c.r) - 0.15 ? `This rests largely on flagged records: without them r = ${c.rClean.toFixed(2)}. ` : ''}Correlation does not prove cause.`));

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

  DL.analyzer = { analyze, panelOf, stats, timeSeries, trendWindow, segment, segmentTime, growth, seriesAnomalies, autoGranularity, aggKind, periodLabel, headlineGrowth, halves, windowValue, polarity };
  DL.fmt = { num: fmtNum, pct: fmtPct, share: fmtShare, value: fmtValue };
})(window.DL);

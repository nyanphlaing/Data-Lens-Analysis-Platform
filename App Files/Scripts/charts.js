/* Data Lens — dependency-free SVG charts with hover tooltips. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function niceTicks(min, max, count = 5) {
    if (min === max) { const pad = Math.abs(min) || 1; min -= pad; max += pad; }
    const range = max - min;
    const step0 = range / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const norm = step0 / mag;
    const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toPrecision(12));
    return ticks;
  }

  // ---------- tooltip ----------
  let tip;
  function tooltip() {
    if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; tip.setAttribute('role', 'status'); document.body.appendChild(tip); }
    return tip;
  }
  function showTip(evt, html) {
    const t = tooltip();
    t.innerHTML = html; t.style.display = 'block';
    const pad = 14, w = t.offsetWidth, h = t.offsetHeight;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    if (x + w > window.innerWidth - 8) x = evt.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = evt.clientY - h - pad;
    t.style.left = x + 'px'; t.style.top = y + 'px';
  }
  function hideTip() { if (tip) tip.style.display = 'none'; }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function width(container, fallback) { return Math.max(260, container.clientWidth || fallback || 640); }

  /**
   * Line chart. opts: { points:[{label,value}], name, fmt, trend:{slope,intercept}, anomalies:[index], height, area }
   */
  function line(container, opts) {
    container.innerHTML = '';
    const W = width(container), H = opts.height || 280;
    const m = { t: 14, r: 18, b: 30, l: 58 };
    const pts = opts.points;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': opts.name + ' over time', class: 'chart' }, container);
    if (!pts.length) { el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = 'No data for this selection'; return svg; }
    const vals = pts.map(p => p.value).filter(v => v != null);
    const trendVals = opts.trend ? [opts.trend.intercept, opts.trend.intercept + opts.trend.slope * (pts.length - 1)] : [];
    let lo = Math.min(...vals, ...trendVals), hi = Math.max(...vals, ...trendVals);
    if (lo > 0 && lo < hi * 0.5) lo = 0;
    const ticks = niceTicks(lo, hi);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x = i => m.l + (pts.length === 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
    const y = v => m.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
    const fmt = opts.fmt || (v => DL.fmt.num(v));

    ticks.forEach(t => {
      el('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === 0 ? 'grid zero' : 'grid' }, svg);
      el('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = DL.fmt.num(t);
    });
    const every = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor(iw / 90))));
    pts.forEach((p, i) => {
      if (i % every && i !== pts.length - 1) return;
      if (i !== pts.length - 1 && pts.length - 1 - i < every * 0.6) return;
      el('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle', class: 'axis-label' }, svg).textContent = p.label;
    });

    // Line path (breaks on null)
    let d = '', pen = false;
    pts.forEach((p, i) => { if (p.value == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.value).toFixed(1); pen = true; });
    if (opts.area !== false) {
      const first = pts.findIndex(p => p.value != null);
      let a = '';
      pts.forEach((p, i) => { if (p.value != null) a += (a ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.value).toFixed(1); });
      const lastI = pts.length - 1 - [...pts].reverse().findIndex(p => p.value != null);
      a += `L${x(lastI)},${y(Math.max(y0, 0))}L${x(first)},${y(Math.max(y0, 0))}Z`;
      el('path', { d: a, class: 'series-area' }, svg);
    }
    if (opts.trend) el('line', { x1: x(0), y1: y(opts.trend.intercept), x2: x(pts.length - 1), y2: y(opts.trend.intercept + opts.trend.slope * (pts.length - 1)), class: 'trend-line' }, svg);
    el('path', { d, class: 'series-line' }, svg);
    if (pts.length <= 40) pts.forEach((p, i) => { if (p.value != null) el('circle', { cx: x(i), cy: y(p.value), r: 3, class: 'series-dot', ...(p.partial ? { style: 'fill:var(--surface);stroke:var(--series-1)' } : {}) }, svg); });
    (opts.anomalies || []).forEach(i => { if (pts[i] && pts[i].value != null) el('circle', { cx: x(i), cy: y(pts[i].value), r: 6, class: 'anomaly-ring' }, svg); });

    // Crosshair + tooltip
    const cross = el('line', { y1: m.t, y2: m.t + ih, class: 'crosshair', visibility: 'hidden' }, svg);
    const dot = el('circle', { r: 5, class: 'hover-dot', visibility: 'hidden' }, svg);
    const hit = el('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent' }, svg);
    hit.addEventListener('mousemove', e => {
      const box = svg.getBoundingClientRect();
      const px = (e.clientX - box.left) * (W / box.width);
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / iw) * (pts.length - 1))));
      const p = pts[i];
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      if (p.value != null) { dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.value)); dot.setAttribute('visibility', 'visible'); } else dot.setAttribute('visibility', 'hidden');
      const prev = i > 0 ? pts[i - 1].value : null;
      const chg = prev && p.value != null && !p.partial && !pts[i - 1].partial ? (p.value - prev) / Math.abs(prev) : null;
      const isAnom = (opts.anomalies || []).includes(i);
      showTip(e, `<div class="tip-title">${esc(p.label)}</div><div class="tip-row"><span>${esc(opts.name)}</span><b>${p.value == null ? '—' : esc(fmt(p.value))}</b></div>` +
        (chg != null ? `<div class="tip-row"><span>vs previous</span><b>${DL.fmt.pct(chg)}</b></div>` : '') +
        (p.count != null ? `<div class="tip-row"><span>Records</span><b>${p.count}</b></div>` : '') +
        (p.partial ? '<div class="tip-row"><span>Not complete: the data covers only part of it</span></div>' : '') +
        (isAnom ? '<div class="tip-flag">⚠ Unusual period</div>' : ''));
    });
    hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip(); });
    return svg;
  }

  /** Horizontal bar chart. opts: { items:[{label,value,share,count}], name, fmt, max: 10 } */
  function bars(container, opts) {
    container.innerHTML = '';
    let items = opts.items.filter(i => i.value != null);
    const maxN = opts.max || 10;
    if (items.length > maxN) {
      const rest = items.slice(maxN - 1);
      const restVal = opts.mean ? rest.reduce((s, i) => s + i.value * i.count, 0) / rest.reduce((s, i) => s + i.count, 0) : rest.reduce((s, i) => s + i.value, 0);
      items = items.slice(0, maxN - 1).concat([{ label: `Other (${rest.length})`, value: restVal, count: rest.reduce((s, i) => s + i.count, 0), share: opts.mean ? null : rest.reduce((s, i) => s + (i.share || 0), 0), other: true }]);
    }
    const W = width(container), rowH = 30;
    const labelW = Math.min(150, W * 0.32), valW = 96;
    const H = Math.max(60, items.length * rowH + 8);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': opts.name, class: 'chart' }, container);
    if (!items.length) { el('text', { x: W / 2, y: 30, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = 'No data'; return svg; }
    const max = Math.max(...items.map(i => Math.abs(i.value))) || 1;
    const bw = W - labelW - valW - 12;
    const fmt = opts.fmt || (v => DL.fmt.num(v));
    items.forEach((it, k) => {
      const yy = 4 + k * rowH;
      const g = el('g', { class: 'bar-row' }, svg);
      const lab = it.label.length > 22 ? it.label.slice(0, 21) + '…' : it.label;
      el('text', { x: labelW - 8, y: yy + rowH / 2 + 4, 'text-anchor': 'end', class: 'bar-label' }, g).textContent = lab;
      const w = Math.max(2, (Math.abs(it.value) / max) * bw);
      el('path', { d: roundedBar(labelW, yy + 6, w, rowH - 12, 4), class: it.other ? 'bar other' : 'bar' }, g);
      el('text', { x: labelW + w + 6, y: yy + rowH / 2 + 4, class: 'bar-value' }, g).textContent = fmt(it.value) + (it.share != null ? `  ·  ${DL.fmt.share(it.share)}` : '');
      el('rect', { x: 0, y: yy, width: W, height: rowH, fill: 'transparent' }, g);
      g.addEventListener('mousemove', e => showTip(e, `<div class="tip-title">${esc(it.label)}</div><div class="tip-row"><span>${esc(opts.name)}</span><b>${esc(fmt(it.value))}</b></div>` +
        (it.share != null ? `<div class="tip-row"><span>Share</span><b>${DL.fmt.share(it.share)}</b></div>` : '') + `<div class="tip-row"><span>Records</span><b>${it.count}</b></div>`));
      g.addEventListener('mouseleave', hideTip);
    });
    return svg;
  }

  function roundedBar(x, y, w, h, r) {
    r = Math.min(r, w, h / 2);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }
  function roundedCol(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  /** Histogram of a numeric column. */
  function histogram(container, opts) {
    container.innerHTML = '';
    const vals = opts.values.filter(v => v != null);
    const W = width(container), H = opts.height || 220;
    const m = { t: 10, r: 12, b: 30, l: 44 };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': 'Distribution of ' + opts.name, class: 'chart' }, container);
    if (vals.length < 2) return svg;
    // Clip the view to the 1st–99th percentile so a single outlier doesn't flatten everything.
    const sorted = [...vals].sort((a, b) => a - b);
    const q = p => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
    let lo = q(0.01), hi = q(0.99);
    if (lo === hi) { lo = sorted[0]; hi = sorted[sorted.length - 1]; }
    if (lo === hi) hi = lo + 1;
    const nb = Math.min(24, Math.max(6, Math.round(Math.sqrt(vals.length))));
    const step = (hi - lo) / nb;
    const bins = Array.from({ length: nb }, (_, i) => ({ from: lo + i * step, to: lo + (i + 1) * step, n: 0 }));
    let below = 0, above = 0;
    vals.forEach(v => { if (v < lo) { below++; bins[0].n++; } else if (v > hi) { above++; bins[nb - 1].n++; } else bins[Math.min(nb - 1, Math.floor((v - lo) / step))].n++; });
    const maxN = Math.max(...bins.map(b => b.n));
    const iw = W - m.l - m.r, ih = H - m.t - m.b, bw = iw / nb;
    const yt = niceTicks(0, maxN, 4);
    const y = v => m.t + ih - (v / yt[yt.length - 1]) * ih;
    yt.forEach(t => { el('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === 0 ? 'grid zero' : 'grid' }, svg); el('text', { x: m.l - 6, y: y(t) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = DL.fmt.num(t); });
    const fmt = opts.fmt || (v => DL.fmt.num(v));
    bins.forEach((b, i) => {
      const h = ih - (y(b.n) - m.t);
      const g = el('g', {}, svg);
      if (b.n) el('path', { d: roundedCol(m.l + i * bw + 1, y(b.n), Math.max(1, bw - 2), h, 3), class: 'bar' }, g);
      el('rect', { x: m.l + i * bw, y: m.t, width: bw, height: ih, fill: 'transparent' }, g);
      g.addEventListener('mousemove', e => showTip(e, `<div class="tip-title">${esc(fmt(b.from))} – ${esc(fmt(b.to))}</div><div class="tip-row"><span>Records</span><b>${b.n}</b></div>` +
        (i === 0 && below ? `<div class="tip-row"><span>incl. below range</span><b>${below}</b></div>` : '') + (i === nb - 1 && above ? `<div class="tip-row"><span>incl. above range</span><b>${above}</b></div>` : '')));
      g.addEventListener('mouseleave', hideTip);
    });
    [0, Math.floor(nb / 2), nb].forEach((i, k) => el('text', { x: m.l + i * bw, y: H - 8, 'text-anchor': k === 0 ? 'start' : k === 2 ? 'end' : 'middle', class: 'axis-label' }, svg).textContent = (k === 0 && below ? '≤ ' : k === 2 && above ? '≥ ' : '') + fmt(lo + i * step));
    return svg;
  }

  /** Vertical column chart for a few ordered periods. opts: { items:[{label,value,count}], name, fmt, highlight: index } */
  function columns(container, opts) {
    container.innerHTML = '';
    const items = opts.items.filter(i => i.value != null);
    const W = width(container), H = opts.height || 240;
    const m = { t: 22, r: 8, b: 30, l: 8 };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': opts.name, class: 'chart' }, container);
    if (!items.length) return svg;
    const max = Math.max(...items.map(i => i.value), 0) || 1;
    const iw = W - m.l - m.r, ih = H - m.t - m.b, slot = iw / items.length;
    const bw = Math.min(64, slot * 0.62);
    const fmt = opts.fmt || (v => DL.fmt.num(v));
    el('line', { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, class: 'grid zero' }, svg);
    items.forEach((it, i) => {
      const h = Math.max(1, (Math.max(0, it.value) / max) * ih);
      const x = m.l + i * slot + (slot - bw) / 2, y = m.t + ih - h;
      const g = el('g', { class: 'bar-row' }, svg);
      const muted = opts.highlight != null && opts.highlight !== i;
      el('path', { d: roundedCol(x, y, bw, h, 4), class: muted ? 'bar muted' : 'bar' }, g);
      el('text', { x: x + bw / 2, y: y - 6, 'text-anchor': 'middle', class: 'bar-value' }, g).textContent = DL.fmt.num(it.value);
      el('text', { x: x + bw / 2, y: H - 10, 'text-anchor': 'middle', class: 'axis-label' }, g).textContent = it.label;
      el('rect', { x: m.l + i * slot, y: m.t, width: slot, height: ih, fill: 'transparent' }, g);
      g.addEventListener('mousemove', e => showTip(e, `<div class="tip-title">${esc(it.label)}</div><div class="tip-row"><span>${esc(opts.name)}</span><b>${esc(fmt(it.value))}</b></div>` + (it.count != null ? `<div class="tip-row"><span>Records</span><b>${it.count}</b></div>` : '')));
      g.addEventListener('mouseleave', hideTip);
    });
    return svg;
  }

  // ---------- colour helpers ----------
  // Each measure keeps one colour everywhere (dashboard, both reports): its place among the measures picks
  // --cat-1..7. Later measures and the record count are gray rather than a reused hue.
  function metricColor(A, i) {
    const slot = i < 0 ? -1 : A.measures.indexOf(i);
    return slot >= 0 && slot < 7 ? `var(--cat-${slot + 1})` : 'var(--cat-other)';
  }

  /**
   * Heatmap of a measure by group (rows) × period (columns) on the Cividis scale, in 9 steps (--seq-0..8).
   * Cells carry a step class rather than a fixed colour, so they follow the theme and work in exported reports.
   * opts: { rows:[{label, cells:[{value, count}]}], cols:[label], name, fmt, width }
   */
  function heatmap(container, opts) {
    container.innerHTML = '';
    const rows = opts.rows, cols = opts.cols;
    const rowLabels = rows.map(r => (r.label.length > 20 ? r.label.slice(0, 19) + '…' : r.label));
    const labelW = Math.min(170, Math.max(80, ...rowLabels.map(l => textWidth(l, 12) + 16)));
    const avail = (opts.width || width(container)) - labelW - 4;
    const cellW = Math.max(30, Math.min(84, avail / Math.max(1, cols.length)));
    // Period labels: one line if they fit the cell, else split over two lines (e.g. "Wk of" / "2025-01-06"),
    // and if they still don't fit, label every 2nd, 3rd… column so neighbours never touch.
    const GAP = 10;
    const oneLine = Math.max(...cols.map(c => textWidth(c, 11))) + GAP;
    const split = c => { const k = c.lastIndexOf(' '); return k > 0 ? [c.slice(0, k), c.slice(k + 1)] : [c]; };
    const twoLines = cols.map(split);
    const twoW = Math.max(...twoLines.map(ls => Math.max(...ls.map(l => textWidth(l, 11))))) + GAP;
    const useTwo = oneLine > cellW && twoLines.some(ls => ls.length > 1);
    const every = Math.max(1, Math.ceil((useTwo ? twoW : oneLine) / cellW));
    const cellH = 30, top = useTwo ? 38 : 24;
    const W = labelW + cellW * cols.length + 4, H = top + rows.length * cellH + 4;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': opts.name, class: 'chart heatmap' }, container);
    const vals = [];
    rows.forEach(r => r.cells.forEach(c => { if (c.value != null && c.count) vals.push(c.value); }));
    if (!vals.length) { el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = 'No data for this selection'; return svg; }
    // Scale to the 5th–95th percentile so one extreme cell doesn't wash out the rest; extremes take the end steps.
    const sorted = [...vals].sort((a, b) => a - b);
    const q = p => sorted[Math.min(sorted.length - 1, Math.round(p * (sorted.length - 1)))];
    let lo = sorted[0], hi = sorted[sorted.length - 1];
    if (sorted.length >= 20 && q(0.95) > q(0.05)) { lo = q(0.05); hi = q(0.95); }
    const clipLo = sorted[0] < lo, clipHi = sorted[sorted.length - 1] > hi;
    const step = v => (hi === lo ? 4 : Math.max(0, Math.min(8, Math.round(((v - lo) / (hi - lo)) * 8))));
    const fmt = opts.fmt || (v => DL.fmt.num(v));
    const showVals = cellW >= 56;
    cols.forEach((c, j) => {
      if (j % every) return;
      const t = el('text', { x: labelW + j * cellW + cellW / 2, y: useTwo ? 13 : 14, 'text-anchor': 'middle', class: 'axis-label' }, svg);
      const lines = useTwo ? twoLines[j] : [c];
      lines.forEach((l, k) => { const sp = el('tspan', { x: labelW + j * cellW + cellW / 2, dy: k ? 13 : 0 }, t); sp.textContent = l; });
      el('title', {}, t).textContent = c;
    });
    rows.forEach((r, i) => {
      const y = top + i * cellH;
      const g = el('g', { class: 'heat-row' }, svg);
      el('text', { x: labelW - 8, y: y + cellH / 2 + 4, 'text-anchor': 'end', class: 'bar-label' }, g).textContent = rowLabels[i];
      r.cells.forEach((c, j) => {
        const x = labelW + j * cellW, empty = c.value == null || !c.count;
        const s = empty ? null : step(c.value);
        const cell = el('rect', { x, y, width: cellW, height: cellH, rx: 3, class: empty ? 'heat-cell heat-empty' : `heat-cell s${s}` }, g);
        if (empty) el('text', { x: x + cellW / 2, y: y + cellH / 2 + 4, 'text-anchor': 'middle', class: 'heat-none' }, g).textContent = '–';
        else if (showVals) el('text', { x: x + cellW / 2, y: y + cellH / 2 + 4, 'text-anchor': 'middle', class: `heat-val s${s}` }, g).textContent = compactNum(c.value);
        cell.addEventListener('mousemove', e => showTip(e, `<div class="tip-title">${esc(r.label)} · ${esc(cols[j])}</div>` +
          (empty ? '<div class="tip-row"><span>No records</span></div>' : `<div class="tip-row"><span>${esc(opts.name)}</span><b>${esc(fmt(c.value))}</b></div><div class="tip-row"><span>Records</span><b>${c.count}</b></div>`)));
        cell.addEventListener('mouseleave', hideTip);
      });
    });
    const legend = document.createElement('div');
    legend.className = 'heat-legend';
    legend.innerHTML = `<span>${clipLo ? '≤ ' : ''}${esc(fmt(lo))}</span><span class="ramp" aria-hidden="true">${Array.from({ length: 9 }, (_, k) => `<i class="s${k}"></i>`).join('')}</span><span>${clipHi ? '≥ ' : ''}${esc(fmt(hi))}</span><span class="none" aria-hidden="true">–</span><span>no records</span>`;
    container.appendChild(legend);
    return svg;
  }

  let measureCtx;
  function textWidth(str, px) {
    measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
    measureCtx.font = `${px}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
    return measureCtx.measureText(String(str)).width;
  }

  function compactNum(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (a >= 1e4) return Math.round(v / 1e3) + 'k';
    if (a >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return a >= 100 ? String(Math.round(v)) : String(+v.toFixed(1));
  }

  DL.charts = { line, bars, histogram, columns, heatmap, metricColor, hideTip };
})(window.DL);

/* Data Lens — things only the user can settle once the data has been read (asked through confirm.js before analysing):
   codes that stand for "missing" (-999), rows that are totals of other rows ("World" beside countries), and whether an
   unfamiliar measure should be added up or averaged. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';

  const CODE_NEG = /^([1-9]0{2,}|9{2,}(\.9+)?|8{3,}|7{3,})$/, CODE_POS = /^(9{3,}(\.9+)?|8{4,}|7{4,})$/;
  // A word that can only mean "everything together". Other group names ("Europe") count only when one of these is present too.
  const WHOLE_RE = /^(world|global|worldwide|all|all [a-z ]+|total|overall|nationwide|both sexes|all ages)$/i;
  const GROUP_RE = /\b(income|IDA|IBRD|OECD|HIPC|demographic dividend|small states|least developed|heavily indebted|fragile and conflict)\b|^(euro area|european union|eurozone|eu-?2[78]|arab world|africa( (eastern|western) and .*)?|asia|europe|oceania|north america|south america|americas|latin america\b.*|sub-saharan africa.*|east asia\b.*|south asia.*|europe (&|and) central asia.*|central europe.*|middle east\b.*)$/i;
  // Names that clearly add up, so there is nothing to ask. Names that clearly average are known to analyzer.aggKind.
  const FLOW_RE = /\b(revenues?|sales?|sold|turnover|incomes?|profits?|earnings|amounts?|total|subtotal|sum|qty|quantit(y|ies)|units?|counts?|number|no|orders?|costs?|expenses?|spend(ing)?|spent|fees?|tax(es)?|vat|tips?|bill(ed|s)?|paid|payments?|refunds?|donations?|budget|actual|targets?|forecast|plan(ned)?|invoiced?|shipping|freight|hours?|hrs|minutes?|mins?|distance|km|miles|calories|steps|clicks|impressions|views?|visits?|visitors?|sessions|downloads?|sign-?ups?|users?|customers?|members?|passengers|guests|attendees|calls?|tickets?|cases|deaths|births|incidents|accidents|defects?|errors?|returns?|returned|output|production|produced|volume|tonnes?|kwh|consumption|consumed|usage|used|emissions?|rain(fall)?|precipitation|snow(fall)?|goals|wins|losses|points|gross|net|purchases?|purchased|shipped|delivered|received|items?|pieces|stock (in|out)|salary|salaries|wages?|payroll|commission|bonus|value|values|price|debits?|credits?|withdrawals?|deposits?|transactions?|bookings?|rooms|nights|downtime|discount)\b/i;
  const VAGUE_RE = /^(values?|amounts?|figures?|measures?|data)( \(\w+\))?$/i;   // says nothing by itself; the file name may
  const words = n => String(n).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ');
  const nums = (ds, i) => ds.rows.map(r => r[i]).filter(v => v != null);
  const isMeasure = c => c.type === 'number' && c.role === 'measure';

  // ---------- missing-value codes ----------
  /** A value such as -200 or 9999, repeated, at the very edge of a column and far from everything else in it. */
  function findCodes(ds) {
    const hits = [];
    ds.columns.forEach((c, i) => {
      if (!isMeasure(c)) return;
      const freq = new Map();
      nums(ds, i).forEach(v => freq.set(v, (freq.get(v) || 0) + 1));
      if (freq.size < 6) return;
      const vs = [...freq.keys()].sort((a, b) => a - b);
      [[vs[0], vs[1], vs[vs.length - 1], CODE_NEG, true], [vs[vs.length - 1], vs[vs.length - 2], vs[0], CODE_POS, false]].forEach(([v, next, far, re, low]) => {
        if ((low && v >= 0) || freq.get(v) < 3 || !re.test(String(Math.abs(v)))) return;
        const gap = Math.abs(next - v), range = Math.abs(far - next);
        const alone = low && next >= 0;
        hits.push({ v, i, n: freq.get(v), strong: gap > range || (low && alone && /^9/.test(String(-v))), weak: alone || gap > range * 0.1 });
      });
    });
    const sure = new Set(hits.filter(h => h.strong).map(h => h.v));
    const by = new Map();
    hits.filter(h => h.strong || (sure.has(h.v) && h.weak)).forEach(h => { (by.get(h.v) || by.set(h.v, []).get(h.v)).push(h); });
    return [...by.entries()].map(([v, hs]) => ({ kind: 'codes', id: 'codes:' + v, value: v, cols: hs.map(h => ds.columns[h.i].name), idx: hs.map(h => h.i), n: hs.reduce((s, h) => s + h.n, 0) }));
  }

  // ---------- totals listed beside their parts ----------
  function findParts(ds) {
    const mi = ds.columns.findIndex(isMeasure);
    if (mi < 0) return [];
    for (let i = 0; i < ds.columns.length; i++) {
      const c = ds.columns[i];
      if ((c.type !== 'category' && c.type !== 'text') || c.unique < 4) continue;
      const sum = new Map();
      ds.rows.forEach(r => { if (r[i] != null) sum.set(r[i], (sum.get(r[i]) || 0) + Math.abs(r[mi] || 0)); });
      const names = [...sum.keys()], whole = names.filter(k => WHOLE_RE.test(k));
      if (!whole.length) continue;
      const groups = names.filter(k => WHOLE_RE.test(k) || GROUP_RE.test(k)), parts = names.filter(k => !groups.includes(k));
      const top = parts.reduce((m, k) => Math.max(m, sum.get(k)), 0);
      if (parts.length < 2 || !whole.some(k => sum.get(k) > top)) continue;
      return [{ kind: 'parts', id: 'parts:' + c.origName, cols: [c.name], idx: i, values: groups.sort((a, b) => (WHOLE_RE.test(b) - WHOLE_RE.test(a)) || sum.get(b) - sum.get(a)), n: ds.rows.filter(r => groups.includes(r[i])).length }];
    }
    return [];
  }

  // ---------- add up or average ----------
  /** Measures whose name doesn't say whether adding them up makes sense, each with the likelier choice. */
  function findCombine(ds, fileName, codes) {
    const skip = new Map();
    codes.forEach(q => q.idx.forEach(i => (skip.get(i) || skip.set(i, new Set()).get(i)).add(q.value)));
    const unsure = [];
    ds.columns.forEach((c, i) => {
      if (!isMeasure(c) || c.agg || c.percent || c.currency || /^Column \d+$/.test(c.name) || DL.analyzer.aggKind(c) === 'mean') return;
      const name = words(c.name), vague = VAGUE_RE.test(name);
      if (vague ? FLOW_RE.test(words(fileName).replace(/\bvalues?\b/gi, '')) : FLOW_RE.test(name)) return;
      const xs = nums(ds, i).filter(v => !(skip.get(i) || new Set()).has(v));
      if (xs.length < 5) return;
      const s = DL.analyzer.stats(xs), lo = s.min, hi = s.max;
      const scale = lo >= 0 && hi <= 10 && s.zeros < xs.length * 0.5 && xs.every(v => Number.isInteger(v));    // a 1–5 rating
      const mean = scale || s.negatives >= xs.length * 0.05 || (lo >= 0 && hi <= 1) || (s.cv != null && s.cv < 0.5) || steady(ds, i);
      unsure.push({ name: c.name, key: c.origName, guess: mean ? 'mean' : 'sum', sample: xs.slice(0, 3), zeros: s.zeros / xs.length });
    });
    // Columns of one kind usually go together: if most look like readings, so do the rest (unless often zero, like rainfall).
    if (unsure.length >= 4 && unsure.filter(u => u.guess === 'mean').length > unsure.length / 2) unsure.forEach(u => { if (u.zeros < 0.2) u.guess = 'mean'; });
    return unsure;
  }
  /** Does each group's figure barely move from one date to the next (a price, a population)? Then it is a level, not a flow. */
  function steady(ds, mi) {
    const p = DL.analyzer.panelOf(ds);
    if (!p) return false;
    const last = new Map(), moves = [];
    [...ds.rows].sort((a, b) => a[p.dateIdx] - b[p.dateIdx]).forEach(r => {
      const k = r[p.dim], v = r[mi];
      if (v == null) return;
      if (last.get(k)) moves.push(Math.abs(v - last.get(k)) / Math.abs(last.get(k)));
      last.set(k, v);
    });
    moves.sort((a, b) => a - b);
    return moves.length > 20 && moves[Math.floor(moves.length / 2)] < 0.1;
  }

  /** Everything to ask about this data. answers: what was settled earlier ({ id: answer }). */
  function find(ds, fileName, answers) {
    const codes = findCodes(ds), parts = findParts(ds);
    const combine = findCombine(ds, fileName, codes).filter(u => !answers['combine:' + u.key]);
    const out = codes.concat(parts).filter(q => !answers[q.id]);
    if (combine.length) out.push({ kind: 'combine', id: 'combine', cols: combine.map(u => u.name), items: combine });
    return out;
  }

  /** Carry out the answers on the cleaned data. */
  function apply(ds, answers) {
    const { columns, log, warnings } = ds;
    findCodes(ds).forEach(q => {
      const a = answers[q.id];
      if (a !== 'blank' && a !== 'skip') return;
      q.idx.forEach(i => ds.rows.forEach(r => { if (r[i] === q.value) r[i] = null; }));
      log.push({ step: 'Blanked missing-value codes', detail: `${q.value} treated as missing in ${q.cols.join(', ')}`, count: q.n });
      if (a === 'skip') { ds.unsure++; warnings.push(`Not confirmed. ${q.value} appears ${q.n.toLocaleString()} times and looks like a code for “missing”, so those cells were left empty.`); }
    });
    findParts(ds).forEach(q => {
      const a = answers[q.id];
      if (a === 'skip') { ds.unsure++; warnings.push(`Not confirmed. “${q.cols[0]}” seems to hold totals of other rows (such as ${q.values[0]}), which were kept, so figures may be counted more than once.`); }
      if (a !== 'drop') return;
      const gone = new Set(q.values), keep = ds.rows.map((r, i) => i).filter(i => !gone.has(ds.rows[i][q.idx]));
      ['rows', 'sourceRows'].forEach(k => { ds[k] = keep.map(i => ds[k][i]); });
      columns.forEach(c => { if (c.rowCur) c.rowCur = keep.map(i => c.rowCur[i]); });
      log.push({ step: 'Left out totals of other rows', detail: `${q.cols[0]}: ${q.values.join(', ')}`, count: q.n });
    });
    columns.forEach((c, i) => {
      const vs = nums(ds, i);
      c.missing = ds.rows.length - vs.length; c.unique = new Set(vs).size;
      const a = answers['combine:' + c.origName];
      if (isMeasure(c) && !c.agg && a) c.agg = a;
    });
    const chosen = columns.filter(c => answers['combine:' + c.origName] && isMeasure(c));
    if (chosen.length) log.push({ step: 'Combined measures as you chose', detail: chosen.map(c => `${c.name} ${c.agg === 'mean' ? 'averaged' : 'added up'}`).join('; '), count: chosen.length });
  }

  DL.checks = { find, apply };
})(window.DL);

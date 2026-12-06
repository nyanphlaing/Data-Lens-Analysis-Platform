/* Data Lens — currency checks and conversion.
   The cleaner records the currency of every amount ("£12" → GBP). If a column mixes currencies the user is asked
   what to do before anything is analysed; with their approval every amount is converted to the currency they
   choose, at exchange rates they confirm. The same dialog lets them show results in any other currency.
   Rates are typed in, kept from last time, or — only when the user asks — fetched from a free rate service
   (only the currency code is sent). Built-in figures are just a rough starting point. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';
  const esc = DL.util.esc;
  const V = DL.values;

  // Approximate US dollars per unit, used only to pre-fill the rate boxes until the user enters their own.
  const APPROX_USD = {
    USD: 1, EUR: 1.10, GBP: 1.30, JPY: 0.0067, CNY: 0.14, INR: 0.012, AUD: 0.66, CAD: 0.73, NZD: 0.60, SGD: 0.76,
    HKD: 0.128, CHF: 1.15, MMK: 0.00048, THB: 0.029, KRW: 0.00073, RUB: 0.012, TRY: 0.026, VND: 0.000039, MYR: 0.22,
    PHP: 0.017, IDR: 0.000062, ZAR: 0.055, BRL: 0.18, MXN: 0.053, AED: 0.2723, SEK: 0.095, NOK: 0.093, DKK: 0.147
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* not required */ } }
  };
  const round = v => +(+v).toPrecision(6);

  // ---------- live rates (opt-in) ----------
  // ExchangeRate-API's open endpoint: free, no key, allows requests from a page opened from disk, updated daily.
  // Only the base currency code is sent. Its terms ask for the attribution link shown next to the rates.
  const LIVE_URL = 'https://open.er-api.com/v6/latest/USD';
  const LIVE_CREDIT = '<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>';
  const DAY = 24 * 3600 * 1000;
  const liveCache = () => store.get('datalens.liveRates', null);   // { rates: units per 1 USD, updated, fetchedAt }
  async function fetchLive({ force } = {}) {
    const c = liveCache();
    if (!force && c && Date.now() - c.fetchedAt < 6 * 3600 * 1000) return c;   // reuse for a few hours
    if (!navigator.onLine) throw new Error('This computer appears to be offline.');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(LIVE_URL, { signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(`The rate service answered with an error (${res.status}).`);
      const d = await res.json();
      if (d.result !== 'success' || !d.rates || !(d.rates.USD > 0)) throw new Error('The rate service sent an unexpected reply.');
      const out = { rates: d.rates, updated: d.time_last_update_utc ? Date.parse(d.time_last_update_utc) : Date.now(), fetchedAt: Date.now() };
      store.set('datalens.liveRates', out);
      return out;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('The rate service took too long to answer.');
      if (e instanceof TypeError) throw new Error('The rate service could not be reached (no internet connection, or it is blocked).');
      throw e;
    } finally { clearTimeout(timer); }
  }
  const liveRate = (c, from, to) => (c && c.rates[from] > 0 && c.rates[to] > 0 ? round(c.rates[to] / c.rates[from]) : null);
  const fmtDay = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  // Rates the user typed, with when they typed them.
  const savedRate = (from, to) => (store.get('datalens.rates', {}))[`${from}>${to}`];
  const savedAt = (from, to) => (store.get('datalens.ratesAt', {}))[`${from}>${to}`] || 0;
  /** Best starting value for a rate box: the newer of the user's own rate and fetched rates, else an approximation. */
  function suggestRate(from, to) {
    const c = liveCache(), live = liveRate(c, from, to), s = savedRate(from, to);
    if (live != null && (!(s > 0) || c.fetchedAt >= savedAt(from, to))) return { value: live, src: Date.now() - c.fetchedAt < DAY ? 'live' : 'cached' };
    if (s > 0) return { value: s, src: 'saved' };
    if (APPROX_USD[from] && APPROX_USD[to]) return { value: round(APPROX_USD[from] / APPROX_USD[to]), src: 'approx' };
    return { value: '', src: 'none' };
  }
  const label = code => `${V.currencyName(code)} (${code})`;
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

  /** What currencies the dataset holds. */
  function analyse(ds) {
    const srcIdx = ds.columns.findIndex(c => c.source);
    const money = [];
    ds.columns.forEach((c, ci) => {
      if (c.type !== 'number' || c.role === 'id' || c.percent) return;
      money.push({ ci, name: c.name, key: c.origName || c.name, code: c.currencyCode || null, counts: c.currencyCounts || {}, unmarked: c.currencyCode ? c.unmarked : null, unmarkedAs: c.unmarkedAs || null, mixed: !!c.mixedCurrency });
    });
    const totals = {};
    money.forEach(m => Object.entries(m.counts).forEach(([k, n]) => { totals[k] = (totals[k] || 0) + n; }));
    const main = Object.keys(totals).sort((a, b) => totals[b] - totals[a])[0] || money.map(m => m.code).find(Boolean) || null;
    // Merged data: which currency each file's marked amounts are in (used as the default for its unmarked ones).
    const files = [];
    if (srcIdx >= 0) {
      const per = new Map();
      ds.rows.forEach((r, ri) => {
        const f = r[srcIdx];
        if (!per.has(f)) per.set(f, {});
        const o = per.get(f);
        money.forEach(m => { const c = ds.columns[m.ci].rowCur && ds.columns[m.ci].rowCur[ri]; if (c) o[c] = (o[c] || 0) + 1; });
      });
      per.forEach((o, f) => files.push({ label: f, code: Object.keys(o).sort((a, b) => o[b] - o[a])[0] || null, codes: Object.keys(o) }));
    }
    return { money, main, mixed: money.some(m => m.mixed) || files.filter(f => f.code).map(f => f.code).some((c, _, a) => c !== a[0]), srcIdx, files };
  }

  /** Where an amount came from: its own mark, else its file's setting, else its column's setting. */
  function sourceCode(ds, col, ri, s, info) {
    const own = col.rowCur && col.rowCur[ri];
    if (own) return own;
    if (info.srcIdx >= 0 && s.files) { const f = s.files[ds.rows[ri][info.srcIdx]]; if (f) return f; }
    return (s.unmarked && s.unmarked[col.origName || col.name]) || col.unmarkedAs || s.base || s.target;
  }

  /** Convert the chosen columns in place. Returns a summary for the cleaning log. */
  function apply(ds, s) {
    const info = analyse(ds);
    const keys = new Set(s.columns || []);
    const parts = [];
    let changed = 0, missingRate = 0;
    ds.columns.forEach((col, ci) => {
      if (!keys.has(col.origName || col.name) || col.type !== 'number') return;
      const from = {};
      ds.rows.forEach((r, ri) => {
        const v = r[ci];
        if (v == null) return;
        const code = sourceCode(ds, col, ri, s, info);
        const rate = code === s.target ? 1 : +s.rates[code];
        if (!(rate > 0)) { missingRate++; return; }
        from[code] = (from[code] || 0) + 1;
        if (rate !== 1) { r[ci] = v * rate; changed++; }
      });
      col.currencyCode = s.target;
      col.currency = V.currencySymbol(s.target);
      col.mixedCurrency = false;
      col.convertedFrom = from;
      const others = Object.entries(from).filter(([k]) => k !== s.target);
      if (others.length) parts.push(`${col.name}: ${others.map(([k, n]) => `${n} ${k}`).join(', ')} value(s)`);
    });
    const ratesText = Object.entries(s.rates || {}).filter(([k]) => k !== s.target).map(([k, r]) => `1 ${k} = ${(+r).toLocaleString(undefined, { maximumSignificantDigits: 6 })} ${s.target}`).join('; ');
    ds.log.push({ step: `Converted amounts to ${s.target}`, detail: (parts.length ? parts.join('; ') + ' converted' : 'All amounts were already in ' + s.target) + (ratesText ? ` at ${ratesText} (${s.rateSource || 'rates confirmed by you'})` : ''), count: changed });
    if (missingRate) ds.log.push({ step: 'Amounts not converted', detail: 'No exchange rate was given for their currency, so they were left blank', count: missingRate });
    return { changed, missingRate, ratesText, rateSource: s.rateSource || '', liveUsed: !!s.liveUsed };
  }

  /**
   * Ask the user. mode 'mixed': different currencies were found (buttons: keep / convert).
   * mode 'display': the user opened the currency settings (buttons: cancel / show originals / apply).
   * Resolves to settings { convert, target, rates, columns, unmarked, files, base } or null (cancelled).
   */
  function prompt({ ds, mode, current }) {
    const info = analyse(ds);
    const dlg = document.getElementById('currencyDlg');
    const cur = current && current.convert ? current : null;
    const codes = Object.keys(V.CURRENCIES);
    const preferred = store.get('datalens.currency.target', null);
    const target0 = cur ? cur.target : (mode === 'display' && preferred) || info.main || preferred || 'USD';
    const opt = (sel, includeBlank) => (includeBlank ? `<option value="">${includeBlank}</option>` : '') + codes.map(c => `<option value="${c}"${c === sel ? ' selected' : ''}>${esc(label(c))}</option>`).join('');

    const mixedCols = info.money.filter(m => m.mixed);
    const intro = mode === 'mixed'
      ? `<p>Some amounts are in different currencies. Adding them together as they are would give wrong totals and trends.</p>
         <ul class="cur-list">${mixedCols.map(m => `<li><b>${esc(m.name)}</b>: ${Object.entries(m.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${plural(n, 'value')} in ${esc(label(k))}`).join(', ')}${m.unmarked ? `, ${plural(m.unmarked, 'value')} with no currency shown` : ''}</li>`).join('')}
         ${info.files.length > 1 && !mixedCols.length ? `<li>The files use different currencies: ${info.files.filter(f => f.code).map(f => `${esc(f.label)} → ${esc(f.code)}`).join(', ')}</li>` : ''}</ul>
         <p class="muted small">With your approval every amount is converted to one currency. Nothing is changed in your original files.</p>`
      : `<p class="muted small">Show every amount in the currency you choose. Amounts are converted at the rates below; nothing is changed in your original files.</p>`;

    const colRows = info.money.map(m => {
      const checked = cur ? cur.columns.includes(m.key) : !!m.code;
      const un = (cur && cur.unmarked && cur.unmarked[m.key]) || m.unmarkedAs || info.main || target0;
      const found = Object.keys(m.counts).length ? Object.entries(m.counts).map(([k, n]) => `<span class="badge">${esc(k)} × ${n}</span>`).join(' ') : '<span class="muted small">no currency shown</span>';
      return `<tr data-k="${esc(m.key)}"><td><label class="cur-check"><input type="checkbox" class="cur-col"${checked ? ' checked' : ''}> <b>${esc(m.name)}</b></label></td><td>${found}</td>
        <td><select class="cur-un" aria-label="Currency of ${esc(m.name)} amounts with no symbol">${opt(un)}</select></td></tr>`;
    }).join('');

    const fileRows = info.files.length > 1 ? `<h3 class="adj-h">Files</h3><p class="muted small">Amounts without a currency symbol take the currency of their file (if set), otherwise their column's.</p>
      <table class="adj-table"><thead><tr><th>File</th><th>Amounts without a symbol are in</th></tr></thead><tbody>${info.files.map(f => {
        const v = (cur && cur.files && cur.files[f.label]) || f.code || '';
        return `<tr data-f="${esc(f.label)}"><td>${esc(f.label)}</td><td><select class="cur-file" aria-label="Currency of ${esc(f.label)}">${opt(v, 'Same as the column')}</select></td></tr>`;
      }).join('')}</tbody></table>` : '';

    dlg.innerHTML = `<form method="dialog" class="adj">
      <div class="adj-head"><div><h2>${mode === 'mixed' ? 'Different currencies found' : 'Currency'}</h2></div>${mode === 'display' ? '<button class="btn ghost" value="cancel" aria-label="Close">✕</button>' : ''}</div>
      <div class="adj-body">
        ${intro}
        <div class="cur-target"><label for="curTarget"><b>Show all amounts in</b></label><select id="curTarget">${opt(target0)}</select></div>
        <div class="cur-rates-head"><h3 class="adj-h">Exchange rates</h3><button type="button" class="btn" id="curFetch">🌐 Get today's rates</button></div>
        <label class="cur-check muted small"><input type="checkbox" id="curAuto"${store.get('datalens.autoRates', false) ? ' checked' : ''}> Get today's rates automatically whenever this window opens (needs internet; only currency codes are sent)</label>
        <div id="curRates" class="cur-rates"></div>
        <p class="muted small" id="curRateNote"></p>
        <h3 class="adj-h">Columns that hold amounts</h3>
        <table class="adj-table"><thead><tr><th>Column</th><th>Currencies found</th><th>Amounts without a symbol are in</th></tr></thead><tbody>${colRows}</tbody></table>
        ${fileRows}
        <p class="cur-error hidden" id="curError" role="alert"></p>
      </div>
      <div class="adj-foot">
        ${mode === 'mixed' ? '<button type="button" class="btn" id="curKeep">Keep amounts as they are</button>' : (current && current.convert ? '<button type="button" class="btn ghost" id="curOriginal">Show original amounts</button>' : '')}
        <span style="flex:1"></span>
        ${mode === 'display' ? '<button class="btn" value="cancel">Cancel</button>' : ''}
        <button type="button" class="btn primary" id="curApply"></button>
      </div></form>`;

    const $ = sel => dlg.querySelector(sel);
    const typed = {};   // rates the user typed this time, kept when the target changes back and forth
    let useLive = false; // set once today's rates were fetched in this window: they replace what was pre-filled
    const usedCodes = () => {
      const set = new Set();
      dlg.querySelectorAll('tr[data-k]').forEach(tr => {
        if (!tr.querySelector('.cur-col').checked) return;
        const m = info.money.find(x => x.key === tr.dataset.k);
        Object.keys(m.counts).forEach(c => set.add(c));
        if (m.unmarked == null || m.unmarked > 0) set.add(tr.querySelector('.cur-un').value);
      });
      dlg.querySelectorAll('.cur-file').forEach(s => { if (s.value) set.add(s.value); });
      return [...set];
    };
    const renderRates = () => {
      const t = $('#curTarget').value;
      const need = usedCodes().filter(c => c !== t);
      const c = liveCache();
      const srcs = new Set();
      $('#curRates').innerHTML = need.length ? need.map(code => {
        let v = typed[`${code}>${t}`], src = 'typed';
        const live = useLive ? liveRate(c, code, t) : null;
        if (v == null && live != null) { v = live; src = 'live'; }
        else if (v == null && cur && cur.target === t && cur.rates[code] > 0) { v = cur.rates[code]; src = (cur.rateSrc && cur.rateSrc[code]) || 'saved'; }
        else if (v == null) { const sg = suggestRate(code, t); v = sg.value; src = sg.src; }
        srcs.add(src);
        const tag = { live: 'today', cached: 'fetched earlier', saved: 'yours', typed: 'yours', approx: 'approximate', none: '' }[src] || '';
        return `<label class="cur-rate">1 ${esc(code)} = <input type="number" min="0" step="any" inputmode="decimal" data-c="${code}" data-src="${src}" value="${v}" aria-label="${esc(t)} per 1 ${esc(code)}"> ${esc(t)} ${tag ? `<span class="cur-src cur-src-${src}">${tag}</span>` : ''}</label>`;
      }).join('') : `<p class="muted small">Everything selected is already in ${esc(label(t))} — no conversion needed.</p>`;
      const notes = [];
      if (srcs.has('live') || srcs.has('cached')) notes.push(`Rates marked “today” / “fetched earlier”: ${LIVE_CREDIT}, last updated ${esc(fmtDay(c.updated))}. Only currency codes were sent — none of your data.`);
      if (srcs.has('approx')) notes.push('Rates marked “approximate” are rough built-in figures — click <b>Get today\'s rates</b> or type your bank\'s rate for accurate results.');
      if (srcs.has('saved') || srcs.has('typed')) notes.push('Rates you type are remembered on this computer for next time.');
      $('#curRateNote').innerHTML = need.length ? notes.join(' ') : '';
      $('#curRates').querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => { typed[`${inp.dataset.c}>${t}`] = inp.value; inp.dataset.src = 'typed'; const tg = inp.parentElement.querySelector('.cur-src'); if (tg) { tg.textContent = 'yours'; tg.className = 'cur-src cur-src-typed'; } }));
      $('#curApply').textContent = mode === 'mixed' ? `Convert to ${t}` : 'Apply';
    };
    dlg.querySelector('form').addEventListener('change', e => { if (e.target.matches('#curTarget, .cur-col, .cur-un, .cur-file')) renderRates(); });
    renderRates();

    // Today's rates, only when the user asks (button) or has opted in (checkbox).
    const showErr = msg => { $('#curError').innerHTML = msg; $('#curError').classList.toggle('hidden', !msg); };
    async function getLive(force) {
      const btn = $('#curFetch');
      btn.disabled = true; btn.textContent = 'Getting rates…';
      try {
        await fetchLive({ force });
        useLive = true;
        Object.keys(typed).forEach(k => delete typed[k]);
        showErr('');
        renderRates();
        btn.textContent = '✓ Today\'s rates';
      } catch (e) {
        showErr(`Couldn't get today's rates: ${esc(e.message)} The rates below were not changed — you can type them in instead.`);
        btn.textContent = '🌐 Try again';
      } finally { btn.disabled = false; }
    }
    $('#curFetch').addEventListener('click', () => getLive(true));
    $('#curAuto').addEventListener('change', e => { store.set('datalens.autoRates', e.target.checked); if (e.target.checked) getLive(false); });
    if (store.get('datalens.autoRates', false)) getLive(false);

    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; dlg.close(); resolve(v); };
      dlg.oncancel = e => { if (mode === 'mixed') e.preventDefault(); };   // Esc can't skip the decision
      dlg.onclose = () => finish(null);
      const keep = $('#curKeep') || $('#curOriginal');
      if (keep) keep.addEventListener('click', () => finish({ convert: false }));
      $('#curApply').addEventListener('click', () => {
        const t = $('#curTarget').value;
        const rates = {}, rateSrc = {};
        let bad = null;
        $('#curRates').querySelectorAll('input').forEach(inp => {
          const r = parseFloat(inp.value);
          if (!(r > 0) || !isFinite(r)) { bad = bad || inp; inp.classList.add('invalid'); } else { inp.classList.remove('invalid'); rates[inp.dataset.c] = r; rateSrc[inp.dataset.c] = inp.dataset.src; }
        });
        const columns = [...dlg.querySelectorAll('tr[data-k]')].filter(tr => tr.querySelector('.cur-col').checked).map(tr => tr.dataset.k);
        if (bad) { $('#curError').textContent = 'Enter an exchange rate above zero for every currency.'; $('#curError').classList.remove('hidden'); bad.focus(); return; }
        if (!columns.length) { $('#curError').textContent = 'Tick at least one column that holds amounts.'; $('#curError').classList.remove('hidden'); return; }
        const unmarked = {}, files = {};
        dlg.querySelectorAll('tr[data-k]').forEach(tr => { unmarked[tr.dataset.k] = tr.querySelector('.cur-un').value; });
        dlg.querySelectorAll('tr[data-f]').forEach(tr => { const v = tr.querySelector('.cur-file').value; if (v) files[tr.dataset.f] = v; });
        // Remember rates the user typed (not fetched or approximate ones) and the chosen currency.
        const saved = store.get('datalens.rates', {}), at = store.get('datalens.ratesAt', {});
        Object.entries(rates).forEach(([c, r]) => {
          if (rateSrc[c] !== 'typed') return;
          saved[`${c}>${t}`] = r; saved[`${t}>${c}`] = round(1 / r); at[`${c}>${t}`] = at[`${t}>${c}`] = Date.now();
        });
        store.set('datalens.rates', saved); store.set('datalens.ratesAt', at);
        store.set('datalens.currency.target', t);
        // Describe where the rates came from, for the cleaning log and reports.
        const kinds = new Set(Object.values(rateSrc));
        const lc = liveCache();
        const fromLive = [...kinds].every(k => k === 'live' || k === 'cached');
        const rateSource = !Object.keys(rates).length ? '' : fromLive && lc ? `ExchangeRate-API rates, updated ${fmtDay(lc.updated)}`
          : kinds.has('approx') ? 'approximate built-in rates accepted by you' : (kinds.has('live') || kinds.has('cached')) ? 'a mix of fetched rates and rates you entered' : 'rates you entered';
        finish({ convert: true, target: t, rates, rateSrc, rateSource, liveUsed: kinds.has('live') || kinds.has('cached'), columns, unmarked, files, base: info.main || t });
      });
      dlg.showModal();
      $('#curTarget').focus();
    });
  }

  DL.currency = { analyse, apply, prompt, label };
})(window.DL);

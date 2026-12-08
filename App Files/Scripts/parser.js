/* Data Lens — CSV parsing and value-type helpers. No dependencies, works offline. */
window.DL = window.DL || {};

(function (DL) {
  'use strict';

  const NULL_TOKENS = new Set([
    '', 'na', 'n/a', 'n.a.', 'null', 'none', 'nil', 'nan', '-', '--', '?', '#n/a',
    '#value!', '#ref!', '#div/0!', 'undefined', 'missing', 'unknown', '(blank)', 'blank', '.'
  ]);

  function isNullToken(v) {
    return v == null || NULL_TOKENS.has(String(v).trim().toLowerCase());
  }

  /** Most common field count among the sample lines and the share of lines that have it. */
  function modeOf(counts) {
    const freq = {};
    counts.forEach(c => { freq[c] = (freq[c] || 0) + 1; });
    const [mode, modeCount] = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
    return { mode: +mode, share: modeCount / counts.length, modeCount };
  }

  const WS_SHARE = 0.9;

  /**
   * Pick the delimiter that gives the most consistent column count across the first lines.
   * Standard delimiters (, ; tab |) win whenever one of them is consistent. Only when none is
   * (fewer than 90% of lines share a field count) do we try runs of spaces, and accept them only
   * if at least 90% of lines split into the same number (≥2) of fields — so prose and normal CSVs
   * with spaces inside values are never split on spaces. Returns ' ' for space-separated text.
   */
  function detectDelimiter(text) {
    const sample = text.split(/\r\n|\n|\r/).filter(l => l.trim()).slice(0, 30);
    const candidates = [',', ';', '\t', '|'];
    let best = ',', bestScore = -1, bestShare = 0;
    for (const d of candidates) {
      const counts = sample.map(l => splitLineQuick(l, d));
      if (!counts.length) continue;
      const { mode, share, modeCount } = modeOf(counts);
      if (mode < 2) continue;
      const score = modeCount * Math.log2(mode + 1);
      if (score > bestScore) { bestScore = score; best = d; bestShare = share; }
    }
    if (sample.length && bestShare < WS_SHARE) {
      const ws = modeOf(sample.map(countWhitespaceFields));
      if (ws.mode >= 2 && ws.share >= WS_SHARE) return ' ';
    }
    return best;
  }

  /**
   * True when a .txt file reads like documentation (a README, credits, notes) rather than a table:
   * either no separator splits its lines consistently and few words are numbers, or it splits
   * consistently but holds no numbers at all (e.g. a bulleted list of names).
   */
  function looksLikeDocumentation(text, name) {
    if (!/\.txt$/i.test(name || '')) return false;
    const lines = text.split(/\r\n|\n|\r/).filter(l => l.trim()).slice(0, 80);
    if (lines.length < 3) return false;
    const d = detectDelimiter(text);
    const counts = lines.map(l => (d === ' ' ? countWhitespaceFields(l) : splitLineQuick(l, d)));
    const { mode, share } = modeOf(counts);
    const tabular = mode >= 2 && share >= WS_SHARE;
    const tokens = lines.join(' ').split(/[\s,;|]+/).filter(Boolean);
    const numeric = tokens.filter(t => /^[-+(]?[$€£¥]?\d[\d.,:/%]*\)?$/.test(t)).length / Math.max(1, tokens.length);
    return tabular ? numeric < 0.02 : numeric < 0.35;
  }

  /** Field count when runs of spaces/tabs separate fields (quotes respected, ends trimmed). */
  function countWhitespaceFields(line) {
    let n = 0, q = false, inField = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') q = false; continue; }
      if (c === ' ' || c === '\t') { inField = false; continue; }
      if (!inField) { n++; inField = true; if (c === '"') q = true; }
    }
    return n;
  }

  function splitLineQuick(line, d) {
    let n = 1, q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') q = !q;
      else if (c === d && !q) n++;
    }
    return n;
  }

  /**
   * RFC-4180 style parser: quoted fields, escaped quotes, embedded newlines, CRLF.
   * With delimiter ' ' (space-separated text), any run of spaces/tabs is one separator,
   * leading/trailing whitespace on a line is ignored and quoted fields keep their spaces.
   */
  function parseCSV(text, delimiter) {
    const ws = delimiter === ' ';
    const rows = [];
    let row = [], field = '', i = 0, inQuotes = false, quoted = false;
    const len = text.length;
    while (i < len) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"' && field.trim() === '') { inQuotes = true; quoted = true; field = ''; i++; continue; }
      if (ws && (c === ' ' || c === '\t')) {
        while (i < len && (text[i] === ' ' || text[i] === '\t')) i++;
        const atLineEnd = i >= len || text[i] === '\r' || text[i] === '\n';
        const atLineStart = !row.length && field === '' && !quoted;
        if (!atLineStart && !atLineEnd) { row.push(field); field = ''; quoted = false; }
        continue;
      }
      if (c === delimiter) { row.push(field); field = ''; i++; continue; }
      if (c === '\r' || c === '\n') {
        row.push(field); rows.push(row); row = []; field = ''; quoted = false;
        if (c === '\r' && text[i + 1] === '\n') i++;
        i++; continue;
      }
      field += c; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  /** Share of characters that look binary — used to reject non-text uploads. */
  function binaryRatio(text) {
    const n = Math.min(text.length, 20000);
    if (!n) return 0;
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const code = text.charCodeAt(i);
      if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 0xFFFD) bad++;
    }
    return bad / n;
  }

  // ---------- Value parsing ----------

  // ---------- Currencies ----------
  // ISO code → [display prefix, name]. A bare symbol maps to the most common currency using it ($ → USD, ¥ → JPY).
  const CURRENCIES = {
    USD: ['$', 'US dollar'], EUR: ['€', 'Euro'], GBP: ['£', 'British pound'], JPY: ['¥', 'Japanese yen'], CNY: ['CN¥', 'Chinese yuan'],
    INR: ['₹', 'Indian rupee'], AUD: ['A$', 'Australian dollar'], CAD: ['C$', 'Canadian dollar'], NZD: ['NZ$', 'New Zealand dollar'],
    SGD: ['S$', 'Singapore dollar'], HKD: ['HK$', 'Hong Kong dollar'], CHF: ['CHF ', 'Swiss franc'], MMK: ['MMK ', 'Myanmar kyat'],
    THB: ['฿', 'Thai baht'], KRW: ['₩', 'South Korean won'], RUB: ['₽', 'Russian ruble'], TRY: ['₺', 'Turkish lira'],
    VND: ['₫', 'Vietnamese dong'], MYR: ['RM ', 'Malaysian ringgit'], PHP: ['₱', 'Philippine peso'], IDR: ['Rp ', 'Indonesian rupiah'],
    ZAR: ['R ', 'South African rand'], BRL: ['R$', 'Brazilian real'], MXN: ['MX$', 'Mexican peso'], AED: ['AED ', 'UAE dirham'],
    SEK: ['SEK ', 'Swedish krona'], NOK: ['NOK ', 'Norwegian krone'], DKK: ['DKK ', 'Danish krone']
  };
  const CODES = Object.keys(CURRENCIES).concat('RMB').join('|');
  const CODE_RE = new RegExp(`(?:^|[^A-Za-z])(${CODES})(?![A-Za-z])`, 'i');
  // Multi-character symbols first so "HK$" isn't read as "$".
  const SYMBOLS = [['US$', 'USD'], ['AU$', 'AUD'], ['A$', 'AUD'], ['CA$', 'CAD'], ['C$', 'CAD'], ['NZ$', 'NZD'], ['S$', 'SGD'], ['HK$', 'HKD'],
    ['R$', 'BRL'], ['MX$', 'MXN'], ['CN¥', 'CNY'], ['$', 'USD'], ['€', 'EUR'], ['£', 'GBP'], ['¥', 'JPY'], ['₹', 'INR'], ['₩', 'KRW'],
    ['₽', 'RUB'], ['₺', 'TRY'], ['฿', 'THB'], ['₫', 'VND'], ['₱', 'PHP']];

  /** "£12.50" → "GBP", "120 EUR" → "EUR", "Revenue (USD)" → "USD", "12.5" → null. */
  function detectCurrency(raw) {
    if (raw == null) return null;
    const s = String(raw);
    const m = s.match(CODE_RE);
    if (m) { const c = m[1].toUpperCase(); return c === 'RMB' ? 'CNY' : c; }
    if (/^\s*RM\s?[\d.,]/.test(s)) return 'MYR';
    for (const [sym, code] of SYMBOLS) if (s.includes(sym)) return code;
    return null;
  }
  const currencySymbol = code => (CURRENCIES[code] ? CURRENCIES[code][0] : code + ' ');
  const currencyName = code => (CURRENCIES[code] ? CURRENCIES[code][1] : code);

  // Strips any currency marking before a number is parsed.
  const CURRENCY_RE = new RegExp(`US\\$|AU\\$|A\\$|CA\\$|C\\$|NZ\\$|S\\$|HK\\$|R\\$|MX\\$|CN¥|[$€£¥₹₩₽₺฿₫₱]|^RM|\\b(${CODES})\\b`, 'gi');

  /** Parse a messy number: "$1,234.50", "(300)", "12%", "1.2k", "1.234,56". Returns {value, percent} or null. */
  function parseNumber(raw) {
    if (raw == null) return null;
    let s = String(raw).trim();
    if (!s) return null;
    let negative = false, percent = false, mult = 1;
    s = s.replace(CURRENCY_RE, '').trim();          // "USD (300)", "$(300)" and "(£300)" all → -300
    if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1).trim(); }
    s = s.replace(CURRENCY_RE, '').replace(/\s+/g, '');
    if (s.endsWith('%')) { percent = true; s = s.slice(0, -1); }
    const suf = s.match(/^([+-]?[\d.,]+)([kmb])$/i);
    if (suf) { s = suf[1]; mult = { k: 1e3, m: 1e6, b: 1e9 }[suf[2].toLowerCase()]; }
    if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
    else if (s.startsWith('+')) s = s.slice(1);
    if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
    if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
    // Decide which separator is the decimal mark.
    const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,56
      else s = s.replace(/,/g, '');                                         // 1,234.56
    } else if (lastComma > -1) {
      // "1,234" / "12,345,678" = thousands; "3,5" = decimal comma
      if (/^\d{1,3}(,\d{3})+$/.test(s) || /^\d{1,2}(,\d{2})+,\d{3}$/.test(s)) s = s.replace(/,/g, ''); // incl. Indian 1,00,000
      else if (/^\d+,\d+$/.test(s)) s = s.replace(',', '.');
      else return null;
    } else if ((s.match(/\./g) || []).length > 1) {
      if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
      else return null;
    }
    const v = parseFloat(s);
    if (!isFinite(v)) return null;
    return { value: (negative ? -v : v) * mult, percent };
  }

  const MONTHS = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
    jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
    oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
  };

  function mkDate(y, m, d, hh, mm, ss) {
    if (y < 100) y += y < 50 ? 2000 : 1900;
    if (m < 0 || m > 11 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
    const t = Date.UTC(y, m, d, hh || 0, mm || 0, ss || 0);
    const dt = new Date(t);
    if (dt.getUTCDate() !== d) return null; // e.g. 31 Feb
    return t;
  }

  /**
   * Parse a date string to a UTC timestamp. `order` is 'mdy' or 'dmy' for ambiguous numeric dates.
   */
  function parseDate(raw, order) {
    if (raw == null) return null;
    const s = String(raw).trim();
    if (!s || /^[+-]?\d+(\.\d+)?$/.test(s)) return null; // plain numbers are not dates
    let m;
    // ISO: 2024-01-31, 2024/01/31, 2024-01-31T10:00:00
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?.*)?$/)))
      return mkDate(+m[1], +m[2] - 1, +m[3], +m[4] || 0, +m[5] || 0, +m[6] || 0);
    // Year-month: 2024-01
    if ((m = s.match(/^(\d{4})[-/](\d{1,2})$/))) return mkDate(+m[1], +m[2] - 1, 1);
    // Numeric d/m/y or m/d/y
    if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i))) {
      let a = +m[1], b = +m[2], hh = +m[4] || 0;
      if (m[7] && /pm/i.test(m[7]) && hh < 12) hh += 12;
      const dmy = order === 'dmy' || (order !== 'mdy' && a > 12);
      return dmy ? mkDate(+m[3], b - 1, a, hh, +m[5] || 0) : mkDate(+m[3], a - 1, b, hh, +m[5] || 0);
    }
    // "Jan 5, 2024" / "January 5 2024"
    if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2,4})$/)) && MONTHS[m[1].toLowerCase()] != null)
      return mkDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
    // "5 Jan 2024" / "5-Jan-2024"
    if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]([A-Za-z]{3,9})\.?[\s-,]+(\d{2,4})$/)) && MONTHS[m[2].toLowerCase()] != null)
      return mkDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
    // "Jan 2024" / "January-2024"
    if ((m = s.match(/^([A-Za-z]{3,9})[\s-,]+(\d{4})$/)) && MONTHS[m[1].toLowerCase()] != null)
      return mkDate(+m[2], MONTHS[m[1].toLowerCase()], 1);
    return null;
  }

  /** Look at a column's raw strings and decide whether ambiguous dates are day-first. */
  function detectDateOrder(values) {
    let dmy = 0, mdy = 0;
    for (const v of values) {
      const m = String(v).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
      if (!m) continue;
      if (+m[1] > 12) dmy++;
      if (+m[2] > 12) mdy++;
    }
    return dmy > mdy ? 'dmy' : 'mdy';
  }

  const BOOL_TRUE = new Set(['true', 'yes', 'y', 't']);
  const BOOL_FALSE = new Set(['false', 'no', 'n', 'f']);
  function parseBool(raw) {
    const s = String(raw).trim().toLowerCase();
    if (BOOL_TRUE.has(s)) return true;
    if (BOOL_FALSE.has(s)) return false;
    return null;
  }

  function fmtDate(t, gran) {
    if (t == null) return '';
    const d = new Date(t);
    const y = d.getUTCFullYear(), mo = String(d.getUTCMonth() + 1).padStart(2, '0'), da = String(d.getUTCDate()).padStart(2, '0');
    if (gran === 'year') return String(y);
    if (gran === 'quarter') return `${y} Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
    if (gran === 'month') return `${MONTH_NAMES[d.getUTCMonth()]} ${y}`;
    return `${y}-${mo}-${da}`;
  }
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  DL.parser = { detectDelimiter, parseCSV, binaryRatio, isNullToken, looksLikeDocumentation };
  DL.values = { parseNumber, parseDate, detectDateOrder, parseBool, fmtDate, MONTH_NAMES, detectCurrency, currencySymbol, currencyName, CURRENCIES };
})(window.DL);

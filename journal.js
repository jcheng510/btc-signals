// The journal's saved copy: what the file looks like, and how a loaded copy merges
// with what is already on this device. Pure functions, so the tests can check them
// without a browser or a file picker.
//
// A trade is { id, d, pnl } plus any of side / entry / exit / size / note that older
// entries carried. The app keeps them in localStorage, which is one browser on one
// device; the file is how they move.
const JournalFile = (() => {
  const D = /^\d{4}-\d{2}-\d{2}$/;

  // "$1,250", "−$850", "300" and 250 all mean a number. Anything else is null.
  function amount(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v == null) return null;
    let t = String(v).trim().replace(/[\u2212\u2013\u2014]/g, '-').replace(/[$,\s]/g, '');
    const paren = /^\((.*)\)$/.exec(t);
    if (paren) t = '-' + paren[1];
    return t === '' || !isFinite(+t) ? null : +t;
  }

  const pad = n => String(n).padStart(2, '0');

  // The sheet hands a day back as text, as a Sheets date, or as the raw
  // "Date(2026,11,18)" the chart API uses. All three mean the same day.
  function day(v) {
    const s = String(v == null ? '' : v).trim().replace(/^'/, '');
    const make = (y, m, d) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? y + '-' + pad(+m) + '-' + pad(+d) : '');
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return make(m[1], m[2], m[3]);
    m = /^Date\((\d{4}),(\d{1,2}),(\d{1,2})/.exec(s);
    if (m) return make(m[1], +m[2] + 1, m[3]);
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    if (m) return make(m[3], m[1], m[2]);
    return '';
  }

  // The rows of the "App entries" tab: date, P&L, id, added.
  function fromTab(rows) {
    const out = [];
    for (const r of rows || []) {
      const d = day(r && r[0]);
      const pnl = amount(r && r[1]);
      if (!d || pnl == null) continue;
      out.push({ id: String((r && r[2]) || '') || d + '|' + pnl, d, pnl });
    }
    return out;
  }

  function pack(trades, now) {
    return { app: 'btc-signals', v: 1, savedAt: (now || new Date()).toISOString(), trades };
  }

  // Reads a saved copy back. Bad rows are skipped rather than failing the whole
  // file, and the count is returned so the page can say what it left out.
  function parse(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('That file is not a saved journal.'); }
    const rows = Array.isArray(data) ? data : data && Array.isArray(data.trades) ? data.trades : null;
    if (!rows) throw new Error('That file is not a saved journal.');
    const trades = [];
    let skipped = 0;
    for (const r of rows) {
      const d = day(r && r.d);
      const pnl = r ? amount(r.pnl) : null;
      if (!r || !D.test(d || '') || pnl == null) { skipped++; continue; }
      const t = { id: typeof r.id === 'string' && r.id ? r.id : d + '|' + pnl + '|' + trades.length, d, pnl };
      for (const k of ['side', 'entry', 'exit', 'size', 'note']) if (r[k] != null && r[k] !== '') t[k] = r[k];
      trades.push(t);
    }
    return { trades, skipped };
  }

  // Two trades are the same when they land on the same day for the same amount, in
  // the same order. Counting rather than a set keeps a real second trade that
  // happens to match the first.
  function key(t, seen) {
    const k = t.d + '|' + t.pnl;
    seen[k] = (seen[k] || 0) + 1;
    return k + '|' + seen[k];
  }

  function merge(current, incoming) {
    const have = new Set(), seen = {};
    for (const t of current) have.add(key(t, seen));
    const out = current.slice();
    const inc = {};
    let added = 0;
    for (const t of incoming) {
      const k = key(t, inc);
      if (have.has(k)) continue;
      have.add(k);
      out.push(t);
      added++;
    }
    return { trades: out, added };
  }

  // Trades deleted in the app are remembered by day and amount, so pulling the
  // sheet again does not bring them back.
  function without(rows, gone) {
    const left = {};
    for (const g of gone || []) {
      const k = g.d + '|' + g.pnl;
      left[k] = (left[k] || 0) + (g.n || 1);
    }
    const out = [];
    for (const r of rows) {
      const k = r.d + '|' + r.pnl;
      if (left[k] > 0) { left[k]--; continue; }
      out.push(r);
    }
    return out;
  }

  return { amount, day, fromTab, pack, parse, merge, without };
})();
if (typeof module !== 'undefined') module.exports = JournalFile;

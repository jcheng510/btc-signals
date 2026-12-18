// Headlines that move BTC, and what the last two months of them actually did
// to the chart. Writes data/news.json for the page.
//
// Headlines come from Cointelegraph's public article sitemaps: one file per
// month, every story with the time it went out. The words are in the URL, so
// no scraping and no key. Prices are OKX hourly candles, the same venue the
// positioning pipeline falls back to.

const SITEMAP = 'https://cointelegraph.com/sitemap/articles/';
const OKX = 'https://www.okx.com/api/v5/market/history-candles';
const HOURS = 36e5;
const HORIZONS = [1, 4, 24];
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; btc-signals/1.0; headline study)' };

// Words that name a direction. A headline scores bull minus bear; a tie is
// neutral and stays out of the study.
export const BULL = ['record', 'high', 'highs', 'rally', 'rallies', 'surge', 'surges', 'soar', 'soars', 'jump', 'jumps', 'gain', 'gains', 'rise', 'rises', 'climb', 'climbs', 'bullish', 'buy', 'buys', 'bought', 'accumulate', 'accumulation', 'breakout', 'inflow', 'inflows', 'approve', 'approved', 'approval', 'adoption', 'upgrade', 'halving', 'treasury', 'reserve', 'institutional', 'optimistic', 'rebound', 'recovery', 'higher', 'boost', 'boosts', 'win', 'wins', 'support', 'recover', 'recovers', 'milestone', 'demand', 'strong'];
export const BEAR = ['crash', 'crashes', 'plunge', 'plunges', 'tumble', 'tumbles', 'slump', 'slumps', 'drop', 'drops', 'fall', 'falls', 'sink', 'sinks', 'hack', 'hacked', 'exploit', 'breach', 'stolen', 'ban', 'banned', 'lawsuit', 'sues', 'sued', 'charges', 'fraud', 'bankrupt', 'bankruptcy', 'liquidation', 'liquidated', 'selloff', 'bearish', 'outflow', 'outflows', 'dump', 'crackdown', 'warns', 'warning', 'probe', 'investigation', 'delisting', 'seized', 'ponzi', 'scam', 'lower', 'sell', 'sells', 'loss', 'losses', 'fear', 'risk', 'risks', 'weak', 'struggle', 'struggles', 'slide', 'slides'];

export function classify(title) {
  const t = ' ' + String(title || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ') + ' ';
  let score = 0;
  for (const w of BULL) if (t.includes(' ' + w + ' ')) score++;
  for (const w of BEAR) if (t.includes(' ' + w + ' ')) score--;
  return score > 0 ? 'bull' : score < 0 ? 'bear' : 'neutral';
}

// The URL is the headline: fbi-blames-north-korea-for-record-63b-hack.
export function slugWords(url) {
  const path = String(url).split('/news/')[1] || '';
  return decodeURIComponent(path).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

// Percent move from the first close at or after the headline to n hours later.
// Null when the window runs past the last candle we have.
export function reaction(candles, t, hours) {
  let i = -1;
  for (let k = 0; k < candles.length; k++) if (candles[k].t + HOURS > t) { i = k; break; }
  if (i < 0 || i + hours >= candles.length) return null;
  const from = candles[i].c, to = candles[i + hours].c;
  return from ? (to - from) / from * 100 : null;
}

export function summarise(rows) {
  const out = { n: 0, mean: [], median: [], up: [] };
  for (const h of HORIZONS) {
    const v = rows.map(r => r[h]).filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
    out.mean.push(v.length ? +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(3) : null);
    out.median.push(v.length ? +v[Math.floor(v.length / 2)].toFixed(3) : null);
    out.up.push(v.length ? +(v.filter(x => x > 0).length / v.length).toFixed(2) : null);
  }
  out.n = rows.filter(r => HORIZONS.every(h => typeof r[h] === 'number')).length;
  return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function monthSitemap(month, fetchImpl) {
  const r = await fetchImpl(SITEMAP + month + '.xml', { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) return [];
  const xml = await r.text();
  const out = [];
  for (const m of xml.matchAll(/<loc>(.*?)<\/loc>\s*<lastmod>(.*?)<\/lastmod>/g)) {
    if (!m[1].includes('/news/')) continue;
    const t = Date.parse(m[2]);
    if (isFinite(t)) out.push({ t, url: m[1] });
  }
  return out;
}

async function okxCandles(from, to, fetchImpl) {
  const out = [];
  let after = to;
  for (let page = 0; page < 60; page++) {
    const r = await fetchImpl(`${OKX}?instId=BTC-USDT&bar=1H&limit=100&after=${after}`, { signal: AbortSignal.timeout(15000) });
    const rows = ((await r.json()).data) || [];
    if (!rows.length) break;
    for (const x of rows) out.push({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4] });
    after = +rows[rows.length - 1][0];
    if (after <= from) break;
    await sleep(120);
  }
  return out.filter(c => c.t >= from - 48 * HOURS).sort((a, b) => a.t - b.t);
}

export async function collect({ days = 60, fetchImpl = fetch, log = console.log } = {}) {
  const to = Date.now(), from = to - days * 24 * HOURS;
  const months = [];
  for (const d = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1)); d.getTime() <= to; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
  const candles = await okxCandles(from - 48 * HOURS, to, fetchImpl);
  log('candles', candles.length);
  const seen = new Set(), headlines = [];
  for (const m of months) {
    const rows = await monthSitemap(m, fetchImpl);
    log('month', m, rows.length);
    for (const row of rows) {
      if (row.t < from || seen.has(row.url)) continue;
      seen.add(row.url);
      const title = slugWords(row.url);
      if (title) headlines.push({ t: row.t, title, url: row.url, tone: classify(title) });
    }
    await sleep(1000);
  }
  headlines.sort((a, b) => a.t - b.t);
  log('headlines', headlines.length);
  // A sitemap can carry a story stamped a few minutes ahead of this clock.
  const latest = headlines.length ? Math.max(to, headlines[headlines.length - 1].t) : to;
  for (const h of headlines) for (const k of HORIZONS) h[k] = reaction(candles, h.t, k);
  const base = candles.slice(0, -25).map(c => ({ 1: reaction(candles, c.t, 1), 4: reaction(candles, c.t, 4), 24: reaction(candles, c.t, 24) }));
  return {
    asOf: to,
    window: { from, to },
    sources: { headlines: 'https://cointelegraph.com/sitemap.xml', prices: OKX },
    horizons: HORIZONS,
    study: {
      bull: summarise(headlines.filter(h => h.tone === 'bull')),
      bear: summarise(headlines.filter(h => h.tone === 'bear')),
      base: summarise(base)
    },
    now: headlines.filter(h => h.t > latest - 36 * HOURS).slice(-14).reverse().map(h => ({ t: h.t, title: h.title, url: h.url, tone: h.tone }))
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import('node:fs');
  const out = process.argv[2] || 'data/news.json';
  const snap = await collect({ days: Number(process.env.NEWS_DAYS || 60) });
  fs.writeFileSync(out, JSON.stringify(snap, null, 1));
  console.log('wrote', out, 'bull', snap.study.bull.n, 'bear', snap.study.bear.n, 'base', snap.study.base.n);
}

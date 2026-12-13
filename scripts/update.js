// Runs on GitHub every few minutes: gathers data the page can't fetch itself,
// sends phone alerts, and writes site/data.json next to the page.
const fs = require('fs');
const Engine = require('../engine.js');
const TOPIC = 'btcsig-jc-20ccea8869';
const SITE = 'https://jcheng510.github.io/btc-signals/';
const OUT = process.env.OUT || 'site';
const j = async (u, o) => { const r = await fetch(u, o); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
const hl = b => j('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const K = a => a.map(x => ({ t: x.t, o: +x.o, h: +x.h, l: +x.l, c: +x.c, v: +x.v }));
const TF = { '5m': 3e5, '1h': 36e5, '4h': 144e5 };
const candles = tf => { const now = Date.now(); return hl({ type: 'candleSnapshot', req: { coin: 'BTC', interval: tf, startTime: now - 500 * TF[tf], endTime: now } }).then(K); };
const f0 = n => Math.round(n).toLocaleString('en-US');
const usd = n => n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : '$' + f0(n);
const merge = (old, add, key, max) => { const m = new Map((old || []).map(x => [x[key], x])); for (const x of add) m.set(x[key], x); return [...m.values()].sort((a, b) => a[key] - b[key]).slice(-max); };
const okx = (ep, q) => j('https://www.okx.com/api/v5/rubik/stat/' + ep + '?ccy=BTC&' + q).then(r => r.data).catch(() => []);
async function push(title, body, tags) {
  if (process.env.NO_PUSH) return;
  try { await fetch('https://ntfy.sh/' + TOPIC, { method: 'POST', body, headers: { Title: title, Tags: tags, Click: SITE } }); console.log('sent:', title); } catch (e) { console.log('push failed', e.message); }
}
(async () => {
  const prev = await j(SITE + 'data.json?' + Date.now()).catch(() => ({}));
  const [k5, k1h, k4h, mc, bk] = await Promise.all([candles('5m'), candles('1h'), candles('4h'), hl({ type: 'metaAndAssetCtxs' }), hl({ type: 'l2Book', coin: 'BTC', nSigFigs: 4 })]);
  const c = mc[1][mc[0].universe.findIndex(u => u.name === 'BTC')];
  const ctx = { markPx: +c.markPx, funding: +c.funding, openInterest: +c.openInterest, dayNtlVlm: +c.dayNtlVlm };
  const L = a => a.map(x => ({ px: +x.px, sz: +x.sz }));
  // buy/sell and open interest history from OKX, kept growing run after run
  const cv = {}, oi = {};
  for (const p of ['5m', '1H', '1D']) {
    const [tv, oiv] = await Promise.all([okx('taker-volume', 'instType=CONTRACTS&period=' + p), okx('contracts/open-interest-volume', 'period=' + p)]);
    cv[p] = merge(prev.cvd && prev.cvd[p], tv.map(r => ({ t: +r[0], sell: +r[1], buy: +r[2] })), 't', 3000);
    oi[p] = merge(prev.oi && prev.oi[p], oiv.map(r => ({ t: +r[0], oi: +r[1] })), 't', 3000);
  }
  const okxOi = await Promise.all(['BTC-USDT-SWAP', 'BTC-USD-SWAP'].map(id => j('https://www.okx.com/api/v5/public/open-interest?instId=' + id).then(r => +r.data[0].oiUsd).catch(() => 0)));
  const oiTotal = ctx.openInterest * ctx.markPx + okxOi[0] + okxOi[1];
  // big US news this week and next
  let news = [];
  for (const w of ['thisweek', 'nextweek']) {
    const r = await j('https://nfs.faireconomy.media/ff_calendar_' + w + '.json').catch(() => null);
    if (r) news = news.concat(r.filter(e => e.country === 'USD' && e.impact === 'High').map(e => ({ title: e.title, t: Date.parse(e.date), forecast: e.forecast, previous: e.previous })));
  }
  if (!news.length && prev.news) news = prev.news;
  news = news.filter(e => e.t > Date.now() - 864e5).sort((a, b) => a.t - b.t);

  const R = Engine.analyze({ k5, k1h, k4h, ctx, book: { bids: L(bk.levels[0]), asks: L(bk.levels[1]) }, oiTotal, cvd: cv['5m'], oiHist: oi['5m'] });
  const st = Object.assign({ side: 0, sent: {} }, prev.state || {});
  const now = Date.now();
  for (const k in st.sent) if (now - st.sent[k] > 864e5) delete st.sent[k];
  // 1. a new call
  if (R.side && R.side !== st.side && R.plan) {
    const p = R.plan;
    await push((p.side > 0 ? 'LONG' : 'SHORT') + ' BTC at ' + f0(p.entry), 'Stop ' + f0(p.stop) + '. Exit 1 ' + f0(p.t1) + ', exit 2 ' + f0(p.t2) + '. Score ' + R.score + '.', p.side > 0 ? 'green_circle' : 'red_circle');
  }
  st.side = R.side;
  // 2. price close to a big liquidation zone
  for (const [z, kind] of [...R.up.slice(0, 3).map(z => [z, 'short']), ...R.dn.slice(0, 3).map(z => [z, 'long'])]) {
    const key = 'z' + Math.round(z.px / 100);
    if (z.dist < 0.003 && z.usd > 3e6 && !(st.sent[key] > now - 3 * 36e5)) {
      st.sent[key] = now;
      await push('BTC near ' + usd(z.usd) + ' ' + kind + ' liquidations', 'Price ' + f0(R.price) + ' is ' + (z.dist * 100).toFixed(2) + '% from ' + f0(z.px) + '.', 'warning');
    }
  }
  // 3. price close to a big buy or sell wall
  for (const [w, kind] of [[R.walls.bid, 'buy'], [R.walls.ask, 'sell']]) {
    if (!w) continue;
    const key = 'w' + Math.round(w.px / 100);
    if (Math.abs(w.px - R.price) / R.price < 0.003 && w.usd > 5e6 && !(st.sent[key] > now - 3 * 36e5)) {
      st.sent[key] = now;
      await push('BTC at a ' + usd(w.usd) + ' ' + kind + ' wall', 'Price ' + f0(R.price) + ' is ' + (Math.abs(w.px - R.price) / R.price * 100).toFixed(2) + '% from ' + f0(w.px) + '.', 'warning');
    }
  }
  // 4. big news coming up
  for (const e of news) {
    const key = 'n' + e.t + e.title;
    if (e.t > now && e.t - now < 40 * 6e4 && !st.sent[key]) {
      st.sent[key] = now;
      await push(e.title + ' in ' + Math.round((e.t - now) / 6e4) + ' min', 'Big moves likely. Think twice before opening new trades.', 'calendar');
    }
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(OUT + '/data.json', JSON.stringify({ updated: now, cvd: cv, oi: oi, news, state: st, okxOi: okxOi[0] + okxOi[1] }));


  console.log('score', R.score, 'side', R.side, 'cvd5m', cv['5m'].length, 'oi5m', oi['5m'].length, 'news', news.length);
})().catch(e => { console.error(e); process.exit(1); });

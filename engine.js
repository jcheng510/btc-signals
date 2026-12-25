const Engine = (() => {
  const ema = (arr, n) => { const k = 2 / (n + 1); let e = arr[0]; return arr.map((v, i) => (e = i ? v * k + e * (1 - k) : v)); };
  const last = a => a[a.length - 1];
  const clamp = (v, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));

  function rsi(c, n = 14) {
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; d > 0 ? (g += d) : (l -= d); }
    g /= n; l /= n;
    for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
    return l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  function atr(k, n = 14) {
    const tr = k.map((x, i) => i ? Math.max(x.h - x.l, Math.abs(x.h - k[i - 1].c), Math.abs(x.l - k[i - 1].c)) : x.h - x.l);
    return last(ema(tr, n));
  }
  function vwapToday(k, anchor = 'day') {
    const d = new Date(last(k).t);
    const start = anchor === 'month' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) : anchor === 'week' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * 864e5 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    let pv = 0, v = 0;
    for (const x of k) if (x.t >= start) { pv += (x.h + x.l + x.c) / 3 * x.v; v += x.v; }
    return v ? pv / v : last(k).c;
  }

  // Estimated liquidation map. Volume traded at a price stands in for positions opened there.
  // Each chunk is spread across common leverage tiers; levels price already hit are cleared.
  const TIERS = [[10, 0.2], [25, 0.3], [50, 0.3], [100, 0.2]];
  // Every candle leaves estimated liquidation levels behind, one per leverage tier and side.
  // t1 is when price first traded through the level (those positions got wiped).
  function liqItems(k) {
    const n = k.length, items = [];
    const clearAt = (i, px, side) => { for (let j = i + 1; j < n; j++) if (side > 0 ? k[j].l <= px : k[j].h >= px) return k[j].t; return null; };
    for (let i = 0; i < n; i++) {
      const p = (k[i].h + k[i].l + k[i].c) / 3, v = k[i].v;
      for (const [lev, share] of TIERS) {
        const dist = (1 / lev) * 0.9;
        for (const side of [1, -1]) {
          const px = side > 0 ? p * (1 - dist) : p * (1 + dist);
          items.push({ px, w: v * share / 2, t0: k[i].t, t1: clearAt(i, px, side), lev, side, entry: p });
        }
      }
    }
    return items;
  }
  // Turn items into a map as of time `now`, sized so the total matches open interest.
  function liqMap(items, price, oiUsd, now) {
    const bin = price > 20000 ? 50 : price > 2000 ? 5 : price * 0.001;
    const longs = new Map(), shorts = new Map();
    let total = 0;
    for (const it of items) total += it.w;
    const scale = total ? oiUsd / total : 0;
    for (const it of items) {
      it.usd = it.w * scale;
      if (it.t1 != null && (now == null || it.t1 <= now)) continue;
        const m = it.side > 0 ? longs : shorts, b = Math.round(it.px / bin) * bin;
      const o = m.get(b) || { usd: 0, under: 0 };
      // A long is losing when price is under its entry; a short when price is over it.
      const losing = it.side > 0 ? price < it.entry : price > it.entry;
      o.usd += it.usd; if (losing) o.under += it.usd; m.set(b, o);
    }
    const toArr = m => [...m].map(([px, o]) => ({ px, usd: o.usd, under: o.under })).sort((a, b) => a.px - b.px);
    const side = arr => { let all = 0, under = 0; for (const b of arr) { all += b.usd; under += b.under; } return { usd: all, under, pct: all ? under / all : 0 }; };
    const l = toArr(longs), sh = toArr(shorts);
    return { bin, longs: l, shorts: sh, items, under: { long: side(l), short: side(sh) } };
  }
  // Group neighbouring bins into zones, keep the biggest within range of price.
  function zones(levels, price, side, atrV, rangePct = 0.05) {
    const range = price * rangePct, width = Math.max(atrV * 1.5, price * 0.0015);
    const inR = levels.filter(x => side > 0 ? x.px > price && x.px < price + range : x.px < price && x.px > price - range);
    const out = new Map();
    for (const lv of inR) {
      const i = Math.floor(Math.abs(lv.px - price) / width);
      const z = out.get(i) || { usd: 0, sum: 0 };
      z.usd += lv.usd; z.sum += lv.px * lv.usd; out.set(i, z);
    }
    return [...out.values()].map(z => ({ px: z.sum / z.usd, usd: z.usd, dist: Math.abs(z.sum / z.usd - price) / price })).sort((a, b) => b.usd - a.usd);
  }

  // Big resting orders ("walls") in the live order book. A level is a wall when
  // its notional dwarfs the typical level; the nearest one each side marks
  // support and resistance. The book has no history, so walls never enter a backtest.
  function walls(book, price) {
    const levels = (arr, side) => (arr || []).map(x => ({ px: +x.px, usd: +x.px * +x.sz, side })).filter(x => x.px > 0 && x.usd > 0);
    const all = levels(book && book.bids, 1).concat(levels(book && book.asks, -1));
    const none = { bids: [], asks: [], bid: null, ask: null, bias: 0, range: 0, median: 0, floor: 0 };
    if (!all.length) return none;
    const range = price * 0.02;
    const near = all.filter(x => Math.abs(x.px - price) <= range);
    if (near.length < 6) return none;
    const sorted = near.map(x => x.usd).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const floor = median * 2.2;
    const isWall = x => x.usd >= floor;
    const bids = near.filter(x => x.side > 0 && x.px < price && isWall(x)).sort((a, b) => b.px - a.px);
    const asks = near.filter(x => x.side < 0 && x.px > price && isWall(x)).sort((a, b) => a.px - b.px);
    const bid = bids[0] || null, ask = asks[0] || null;
    // A wall just below price supports it; one just above resists. Bigger and
    // closer wins, so divide the notional by distance.
    const pull = w => w ? w.usd / Math.max(Math.abs(w.px - price) / price, 0.001) : 0;
    const bw = pull(bid), aw = pull(ask);
    return { bids, asks, bid, ask, bias: bw + aw ? (bw - aw) / (bw + aw) : 0, range, median, floor };
  }

  // Two levels bracket the price. Under a random walk the chance of touching the
  // nearer one first is far/(near+far), and the payoff of trading toward it is
  // near/far. Those are the same fraction, so the bet is fair before costs.
  // Measured on five years of 5m bars: 0.65-0.90 implied hit 0.70, and the trade
  // lost 0.031R a call at 4 bps a side. Use the levels for stops, not as an edge.
  function zoneOdds(price, up, dn) {
    const u = up && up.px > price ? up.px : null, d = dn && dn.px < price ? dn.px : null;
    if (u == null || d == null) return null;
    const du = u - price, dd = price - d, pUp = dd / (du + dd);
    const near = Math.min(du, dd), far = Math.max(du, dd);
    return { pUp, up: u, dn: d, du, dd, near, far, fairRR: near / far, breakEven: far / (du + dd), nearSide: du < dd ? 1 : -1 };
  }
  // Price reaches the nearest cluster first about 7 times in 10, so a stop
  // sitting just past that cluster is the one that gets tagged. When a cluster
  // sits between price and the stop, put the stop past it, never more than
  // maxMult times the intended risk away.
  function stopBeyond({ side, price, stop, up = [], dn = [], atr = 0, maxMult = 3 }) {
    const risk = Math.abs(price - stop);
    const lv = (side > 0 ? dn : up).map(z => z.px).filter(px => px > 0 && side * (price - px) > 0 && Math.abs(price - px) <= maxMult * risk);
    if (!lv.length) return { stop, moved: false, level: null };
    const far = side > 0 ? Math.min(...lv) : Math.max(...lv);
    const cand = far - side * 0.25 * atr;
    if (side * (cand - stop) <= 0) return { stop, moved: false, level: null };
    return { stop: cand, moved: true, level: far };
  }
  // A stop run: a bar that pokes past the last 12 bars' high or low and closes
  // back inside, giving back most of the poke. The move took stops; it did not
  // start a trend. Returns the side whose breakout failed.
  // How far inside a level the target sits, in swings. Zero would sit on the
  // level; the backtest picks the value.
  const TP_IN = 0.15;
  function sweepAt(k, i, a) {
    if (i < 12 || i >= k.length || !(a > 0)) return null;
    const w = k.slice(i - 12, i);
    const hi = Math.max(...w.map(x => x.h)), lo = Math.min(...w.map(x => x.l));
    const b = k[i], rng = b.h - b.l;
    if (!(rng > 0.4 * a)) return null;
    const up = b.h > hi + 0.1 * a && b.c < hi && (b.h - b.c) > 0.5 * rng;
    const dn = b.l < lo - 0.1 * a && b.c > lo && (b.c - b.l) > 0.5 * rng;
    if (!up && !dn) return null;
    return { side: up ? 1 : -1, level: up ? b.h : b.l, at: b.t };
  }
  // Trading styles: which candles drive entries, trend and the deep map
  const STYLES = {
    day: { tE: '5m', tT: '1h', tD: '4h', stopMult: 4, range: 0.05, anchor: 'day', flowKey: '5m', flowN: 12, flowLabel: 'hour' },
    swing: { tE: '1h', tT: '4h', tD: '1d', stopMult: 1.5, range: 0.12, anchor: 'week', flowKey: '1H', flowN: 24, flowLabel: 'day' },
    long: { tE: '4h', tT: '1d', tD: '1w', stopMult: 3, mode: 'trend', range: 0.25, anchor: 'month', flowKey: '1D', flowN: 7, flowLabel: 'week' },
    trend: { tE: '1h', tT: '4h', tD: '1d', stopMult: 2, mode: 'trend', range: 0.12, anchor: 'week', flowKey: '1H', flowN: 24, flowLabel: 'day' }
  };
  function analyze({ k5, k1h, ctx, book, spot }) {
    const cfg = STYLES[arguments[0].style || 'day'];
    const price = ctx.markPx, c5 = k5.map(x => x.c), c1 = k1h.map(x => x.c);
    const e20 = last(ema(c5, 20)), e50 = last(ema(c5, 50)), h50s = ema(c1, 50), h50 = last(h50s);
    const vw = vwapToday(k5, cfg.anchor), a = atr(k5), r = rsi(c5);
    const oiUsd = arguments[0].oiTotal || ctx.openInterest * price;
    const D = arguments[0];
    let items = D.items;
    if (!items) {
      const k4h = D.k4h || [], t1 = k1h[0].t, t5 = k5[0].t, msT = k1h[1].t - k1h[0].t, msD = k4h.length > 1 ? k4h[1].t - k4h[0].t : 0;
      const from4h = k4h.length ? k4h[0].t : t1;
      const old = (D.kDeep || []).filter(x => x.t + 864e5 <= from4h), oldItems = old.length ? liqItems(old) : [];
      // Positions opened years ago are mostly closed, so age them; without this, 2023 volume drowns today's.
      const now = D.now || Date.now();
      for (const it of oldItems) it.w *= Math.exp(-(now - it.t0) / (90 * 864e5));
      items = oldItems.concat(liqItems(k4h.filter(x => x.t + msD <= t1).concat(k1h.filter(x => x.t + msT <= t5), k5)));
    }
    const map = liqMap(items, price, oiUsd, D.now);
    const up = zones(map.shorts, price, 1, a, cfg.range), dn = zones(map.longs, price, -1, a, cfg.range);
    const pull = z => z.slice(0, 3).reduce((s, x) => s + x.usd / Math.max(x.dist, 0.002), 0);
    const pu = pull(up), pd = pull(dn), pullUp = pu + pd ? pu / (pu + pd) : 0.5;

    const closed = k5.slice(0, -1), avgV = closed.slice(-21, -1).reduce((s, x) => s + x.v, 0) / 20;
    const relV = avgV ? last(closed).v / avgV : 1;
    let flow = 0, flowV = 0;
    for (const x of closed.slice(-12)) { const rg = x.h - x.l || 1; flow += x.v * (x.c - x.o) / rg; flowV += x.v; }
    let flowR = flowV ? flow / flowV : 0, flowSrc = 'candles';
    if (D.cvd && D.cvd.length >= Math.min(6, cfg.flowN)) { const r = D.cvd.slice(-cfg.flowN); const b = r.reduce((s, x) => s + x.buy, 0), s = r.reduce((s2, x) => s2 + x.sell, 0); if (b + s) { flowR = (b - s) / (b + s) * 2; flowSrc = 'trades'; } }
    // open interest change over the last hour vs price change
    let oiChg = null, pxChg = null;
    if (D.oiHist && D.oiHist.length >= cfg.flowN + 1) { const h = D.oiHist, a0 = h[h.length - cfg.flowN - 1], a1 = h[h.length - 1]; oiChg = (a1.oi - a0.oi) / a0.oi; const p0 = k5.find(x => x.t >= a0.t); pxChg = p0 ? (price - p0.c) / p0.c : 0; }
    const band = price * 0.005;
    const bid = book.bids.filter(x => x.px > price - band).reduce((s, x) => s + x.sz, 0);
    const ask = book.asks.filter(x => x.px < price + band).reduce((s, x) => s + x.sz, 0);
    const imb = bid + ask ? (bid - ask) / (bid + ask) : 0;
    const fundYr = ctx.funding * 24 * 365;
    const wl = walls(book, price);

    const f = [];
    const add = (name, weight, v, text) => f.push({ name, weight, v: clamp(v), pts: Math.round(clamp(v) * weight), text });
    const slope = (h50 - h50s[h50s.length - 6]) / h50;
    add(`Big trend (${cfg.tT})`, 20, clamp((price - h50) / (a * 6)) * 0.6 + clamp(slope * 300) * 0.4,
      `Price is ${price > h50 ? 'above' : 'below'} the ${cfg.tT} average (${fmt(h50)}), which is ${slope > 0.0003 ? 'rising' : slope < -0.0003 ? 'falling' : 'flat'}.`);
    add(`Short trend (${cfg.tE})`, 15, clamp((e20 - e50) / a) * 0.5 + clamp((price - vw) / (a * 3)) * 0.5,
      `Fast average is ${e20 > e50 ? 'above' : 'below'} the slow one. Price is ${price > vw ? 'above' : 'below'} this ${cfg.anchor}'s VWAP (${fmt(vw)}).`);
    // Not scored. Built only from bars up to this moment, the pull has no edge:
    // over 10,453 four-hour bars its correlation with the next 12h is 0.00. So the
    // line explains the map and does not vote. The map still sets the take-profit
    // levels in mkPlan.
    f.push({ name: 'Liquidation pull', weight: 0, v: (pullUp - 0.5) * 2.5, pts: 0, ctx: true,
      text: `${Math.round(pullUp * 100)}% of nearby estimated liquidations sit above price, ${Math.round((1 - pullUp) * 100)}% below.` });
    add('Buy vs sell pressure', 15, clamp(flowR * 2.5) * Math.min(1, 0.5 + relV / 2),
      `${flowR > 0.08 ? 'Buyers' : flowR < -0.08 ? 'Sellers' : 'Neither side'} pushed harder in the last ${cfg.flowLabel}${flowSrc === 'trades' ? ' (real trades)' : ''}. Volume is ${relV.toFixed(1)}x normal.`);
    if (oiChg != null) add('Open interest change', 10, oiChg > 0 ? Math.sign(pxChg) * clamp(oiChg / 0.01) : -Math.sign(pxChg) * clamp(-oiChg / 0.01) * 0.5,
      `Open interest ${oiChg >= 0 ? 'rose' : 'fell'} ${(Math.abs(oiChg) * 100).toFixed(2)}% in the last ${cfg.flowLabel} while price ${pxChg >= 0 ? 'rose' : 'fell'}. ${oiChg > 0.002 ? 'New money is backing the move.' : oiChg < -0.002 ? 'Traders are closing out, so the move may fade.' : 'Little change.'}`);
    add('Buy and sell walls', 10, clamp((wl.bid || wl.ask ? wl.bias : imb) * 2.5),
      wl.bid || wl.ask
        ? `${wl.bid ? 'Buy wall ' + usd(wl.bid.usd) + ' at ' + fmt(wl.bid.px) + ' supports price' : 'No big buy wall below'} · ${wl.ask ? 'sell wall ' + usd(wl.ask.usd) + ' at ' + fmt(wl.ask.px) + ' caps it' : 'no big sell wall above'}. ${wl.bias > 0.15 ? 'Support is closer or bigger.' : wl.bias < -0.15 ? 'Resistance is closer or bigger.' : 'The two sides are balanced.'}`
        : `${Math.round((bid / (bid + ask || 1)) * 100)}% of resting orders within 0.5% are bids. No clear walls.`);
    add('Funding', 5, -clamp(fundYr / 0.4),
      `Funding is ${(fundYr * 100).toFixed(1)}% a year. ${fundYr > 0.2 ? 'Longs are crowded.' : fundYr < -0.05 ? 'Shorts are crowded.' : 'No crowding.'}`);
    if (spot) { const basis = (price - spot) / spot; add('Basis', 8, -clamp(basis / 0.0003),
      `Perp is ${basis >= 0 ? 'above' : 'below'} spot by ${(Math.abs(basis) * 100).toFixed(3)}%. ${basis > 0.0002 ? 'Longs pay up.' : basis < -0.0002 ? 'Shorts pay up.' : 'Nothing stretched.'}`); }
    if (D.fundingPrev != null && ctx.funding != null) { const fchg = ctx.funding - D.fundingPrev; add('Funding change', 6, -clamp(fchg / 0.0002),
      `Funding ${fchg >= 0 ? 'rose' : 'fell'} ${(Math.abs(fchg) * 100).toFixed(3)} points in a day. ${fchg > 0.0001 ? 'Longs are crowding in.' : fchg < -0.0001 ? 'Crowding is unwinding.' : 'Little change.'}`); }
    let score = f.reduce((s, x) => s + x.pts, 0);
    let side = score >= 35 ? 1 : score <= -35 ? -1 : 0, trend = null;
    if (cfg.mode === 'trend') {
      // Trend styles: follow the 20/50 average cross on the entry candles. In since the last cross, out on the next one.
      const a20 = ema(c5, 20), a50 = ema(c5, 50), n = c5.length;
      side = a20[n - 1] > a50[n - 1] ? 1 : -1;
      let j = n - 1; while (j > 1 && Math.sign(a20[j - 1] - a50[j - 1]) === side) j--;
      trend = { since: k5[j].t, crossPx: c5[j], flipAt: a50[n - 1], gap: (a20[n - 1] - a50[n - 1]) / a50[n - 1] };
    }
    // Optional filters, off unless switched on. A blocked call shows why.
    const F = D.filters || {}, hr = new Date(D.now || Date.now()).getUTCHours();
    const blocked = why => { f.push({ name: 'Filter', weight: 0, v: 0, pts: 0, text: why }); side = 0; };
    if (side && F.hours && !(hr >= 13 && hr < 21)) blocked('Outside the US session (13:00 to 21:00 UTC).');
    if (side && F.vol && relV < 1) blocked(`Volume is ${relV.toFixed(1)}x normal. The filter wants 1x or more.`);
    if (side && F.trend1h) { const h20 = last(ema(c1, 20)); if (Math.sign(h20 - h50) !== side) blocked(`The ${cfg.tT} trend is ${h20 > h50 ? 'up' : 'down'}, so this ${side > 0 ? 'long' : 'short'} waits.`); }
    if (side && F.chop && !(Math.abs(e20 - e50) >= 0.25 * a && (side > 0 ? price > vw : price < vw))) blocked('The 20 and 50 are too close, or price is on the wrong side of VWAP.');
    if (side && F.wall && (side > 0 ? wl.ask && (wl.ask.px - price) / price <= 0.003 : wl.bid && (price - wl.bid.px) / price <= 0.003)) blocked('A wall sits within 0.3% of the entry.');
    if (side && F.daily && D.k1d && D.k1d.length > 60) { const dc = D.k1d.map(x => x.c), dt = Math.sign(last(ema(dc, 20)) - last(ema(dc, 50))); if (dt && dt !== side) blocked(`The daily trend is ${dt > 0 ? 'up' : 'down'}, so this ${side > 0 ? 'long' : 'short'} waits.`); }
    // A fast wick past the last swing that closes back inside is a stop run, not
    // a breakout. Entering with it is how the crowd's stops get taken, so wait.
    const sw = D.guard === false ? null : (sweepAt(k5, k5.length - 1, a) || sweepAt(k5, k5.length - 2, a));
    if (sw) {
      const who = sw.side > 0 ? 'high' : 'low', stopSide = side === sw.side;
      f.push({ name: 'Stop run', weight: 0, v: 0, pts: 0, ctx: true,
        text: `Price poked past the ${who} at ${fmt(sw.level)} and closed back inside. That is a stop run${stopSide ? `, so the ${side > 0 ? 'long' : 'short'} waits` : ''}.` });
      if (stopSide) side = 0;
    }

    const mkPlan = s => {
      const entry = price;
      const swing = s > 0 ? Math.min(...k5.slice(-12).map(x => x.l)) : Math.max(...k5.slice(-12).map(x => x.h));
      const sm = D.stopMult || cfg.stopMult || 1.5;
      let stop = s > 0 ? Math.min(entry - sm * a, swing - 0.25 * a) : Math.max(entry + sm * a, swing + 0.25 * a);
      if (Math.abs(entry - stop) > 2 * sm * a) stop = entry - s * 2 * sm * a;
      // A stop parked just in front of a cluster is the one that gets taken, so
      // put it past the cluster when one sits between price and the stop.
      const sb = stopBeyond({ side: s, price: entry, stop, up, dn, atr: a });
      if (sb.moved) stop = sb.stop;
      const risk = Math.abs(entry - stop);
      const big = (s > 0 ? up : dn).slice(0, 6).map(z => z.px).sort((x, y) => s * (x - y));
      const zs = big.filter(px => Math.abs(px - entry) >= risk && Math.abs(px - entry) <= 6 * risk);
      // Take profit just before the level, not on it: the cluster is where the
      // reversal happens, so the fill has to be inside it.
      let t1 = zs[0] != null ? zs[0] - s * TP_IN * a : entry + s * 2 * risk, t1FromWall = false;
      // Take profit just before the nearest wall on the way, if it is closer
      // than the liquidation zone. Walls are where resting orders absorb the move.
      const wallT = s > 0 ? wl.ask : wl.bid;
      if (wallT) {
        const cand = wallT.px - s * TP_IN * a;
        if (s * (cand - entry) >= risk && Math.abs(cand - entry) <= 6 * risk && Math.abs(cand - entry) < Math.abs(t1 - entry)) { t1 = cand; t1FromWall = true; }
      }
      const z2 = big.find(px => s * (px - t1) > a && Math.abs(px - entry) <= 10 * risk);
      const t2 = z2 != null ? z2 - s * TP_IN * a : t1 + s * 1.5 * risk;
      const better = e20;
      const ladder = ladderFor({ side: s, entry, risk });
      return { side: s, entry, stop, t1, t2, risk, ladder, rr1: Math.abs(t1 - entry) / risk, rr2: Math.abs(t2 - entry) / risk,
        better: s * (entry - better) > 0.2 * a ? better : null, t1FromZone: zs[0] != null, t1FromWall };
    };
    let plan = side ? mkPlan(side) : null;
    if (trend && side) {
      const sm = D.stopMult || cfg.stopMult, from = trend.crossPx, stop = from - side * sm * a;
      const late = Math.abs(price - from) > sm * a, live = late || side * (price - stop) <= 0 ? price - side * sm * a : stop;
      const sb = stopBeyond({ side, price, stop: live, up, dn, atr: a });
      const risk = Math.abs(price - sb.stop);
      const ladder = ladderFor({ side, entry: price, risk });
      plan = { side, entry: price, stop: sb.stop, t1: null, t2: null, risk, ladder, trend: true, since: trend.since, crossPx: from, flipAt: trend.flipAt, late, stopMoved: sb.level };
    }
    const nearUp = up.slice().sort((x, y) => Math.abs(x.px - price) - Math.abs(y.px - price))[0];
    const nearDn = dn.slice().sort((x, y) => Math.abs(x.px - price) - Math.abs(y.px - price))[0];
    const odds = zoneOdds(price, nearUp, nearDn);
    if (plan && !(plan.risk > 0)) plan = null;
    const planFor = s => mkPlan(s);
    const hedgePct = side > 0 ? 0 : score <= -60 ? 75 : score <= -35 ? 50 : score <= -15 ? 25 : 0;

    return { planFor, price, spot, score, side, plan, factors: f, map, up, dn, pullUp, walls: wl, odds,
      ind: { e20, e50, h50, vw, atr: a, rsi: r, relV, imb, fundYr, fundHr: ctx.funding, oiUsd, dayVol: ctx.dayNtlVlm, oiChg, flowSrc },
      hedge: { pct: hedgePct, liftAbove: h50, fundDay: ctx.funding * 24 } };
  }
  function fmt(n, d = 0) { return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function usd(n) { return n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : '$' + Math.round(n).toLocaleString('en-US'); }

  // Grade a saved call against candles that came after it.
  function grade(call, k5) {
    for (const x of k5) {
      if (x.t <= call.t) continue;
      const hitStop = call.side > 0 ? x.l <= call.stop : x.h >= call.stop;
      const hitT1 = call.side > 0 ? x.h >= call.t1 : x.l <= call.t1;
      if (hitStop) return 'loss';
      if (hitT1) return 'win';
    }
    return 'open';
  }
  function watchFlags({ factors = [], up = [], dn = [], candle, atr, book, lastWalls, price } = {}) {
    const fv = n => (factors.find(f => f.name.startsWith(n)) || {}).v || 0;
    const out = [];
    const trend = fv('Big trend'), flow = fv('Buy vs sell pressure'), oi = fv('Open interest change');
    if (trend > .2 && flow < -.2) out.push('Price up, CVD down — buyers not behind it');
    if (trend < -.2 && flow > .2) out.push('Price down, CVD up — sellers not behind it');
    if (trend > .2 && oi < -.2) out.push('Price up, OI down — short covering');
    if (trend < -.2 && oi > .2) out.push('Price down, OI up — new shorts');
    if (candle && atr) {
      const uw = candle.h - Math.max(candle.o, candle.c), dw = Math.min(candle.o, candle.c) - candle.l;
      if (uw > 1.5 * atr && candle.c < candle.h - .5 * atr) out.push('Upper wick $' + fmt(uw) + ' rejected');
      if (dw > 1.5 * atr && candle.c > candle.l + .5 * atr) out.push('Lower wick $' + fmt(dw) + ' rejected');
    }
    if (lastWalls && book) for (const side of ['bid', 'ask']) {
      const w = lastWalls[side]; if (!w) continue;
      const rows = (side === 'bid' ? book.bids : book.asks) || [];
      const still = rows.filter(x => Math.abs(x.px - w.px) <= .1).reduce((s, x) => s + x.sz * x.px, 0);
      if (w.usd > 1e6 && still < w.usd * .2 && (side === 'bid' ? price > w.px : price < w.px))
        out.push('Wall pulled at ' + fmt(w.px) + ' (' + usd(w.usd) + ')');
    }
    const near = [...up, ...dn].sort((a, b) => a.dist - b.dist)[0];
    if (near) out.push('Nearest cluster ' + usd(near.usd) + ' at ' + fmt(near.px) + ' (' + (near.dist * 100).toFixed(2) + '% away)');
    return out;
  }
  // Where the next pull comes from. A liquidation cluster is fuel: price is
  // drawn toward it, and the side that gets wiped says which way the move runs.
  // Shorts above pull up, longs below pull down. A cluster counts for more the
  // bigger it is (log, so one whale does not own the answer), the closer it sits
  // in ATRs, and the less of it has already been liquidated in the last 15
  // minutes. Prints are the present tense: what is being wiped right now.
  // This is a prior, not a measured edge. There is no stored liquidation
  // history to backtest it, so it is context, never a trade trigger.
  function pull({ price, atr, longs = [], shorts = [], prints = [], now = Date.now(), spendMs = 9e5, sigma = 2.5 }) {
    if (!(price > 0) || !(atr > 0)) return null;
    const live = p => p && p.usd > 0 && p.t <= now && now - p.t <= spendMs;
    const key = px => Math.round(px / (atr / 8));
    const spent = new Map();
    for (const p of prints) if (live(p)) spent.set(key(p.px), (spent.get(key(p.px)) || 0) + p.usd);
    const rows = [];
    for (const [arr, side] of [[shorts, 1], [longs, -1]]) {
      for (const c of arr) {
        if (!(c.usd > 0)) continue;
        const d = Math.abs(c.px - price) / atr;
        if (!(d > 0) || d > 8) continue;
        const eaten = Math.min(0.9, (spent.get(key(c.px)) || 0) / c.usd);
        const w = Math.log1p(c.usd / 1e5) * Math.exp(-((d / sigma) ** 2)) * (1 - eaten);
        if (w > 0) rows.push({ px: c.px, usd: c.usd, side, dist: d, w });
      }
    }
    let net = 0, tot = 0;
    for (const r of rows) { net += r.side * r.w; tot += r.w; }
    net = tot ? net / tot : 0;
    let flow = 0, ftot = 0;
    for (const p of prints) if (live(p)) { flow -= Math.sign(p.side || 0) * p.usd; ftot += p.usd; }
    flow = ftot ? flow / ftot : 0;
    const score = Math.max(-1, Math.min(1, 0.7 * net + 0.3 * flow));
    const dir = Math.abs(score) < 0.12 ? 0 : Math.sign(score);
    const best = rows.filter(r => r.side === dir).sort((a, b) => b.w - a.w)[0] || null;
    return { score, dir, net, flow, magnet: best && { px: best.px, usd: best.usd, side: best.side, dist: best.dist } };
  }

  // A sweep, then a turn: price wicks through a swing, closes back inside, and
  // the crowd that sold the break is the fuel for the move back. Read from the
  // four things that leave a trace: the wick, open interest rising into it,
  // funding paying the trapped side, and flow flipping after it.
  function trap({ k, oi, cvd, funding = 0, up = [], dn = [], price, lookback = 12, win = 6 }) {
    if (!k || k.length < lookback + 3) return null;
    const i = k.length - 1;
    let sw = null;
    for (let j = i; j > Math.max(lookback, i - win); j--) {
      const before = k.slice(j - lookback, j);
      const lo = Math.min(...before.map(c => c.l)), hi = Math.max(...before.map(c => c.h));
      // Wick under the swing low, close back inside: longs were stopped out and
      // the sellers who took the other side are the ones now under water.
      if (k[j].l < lo && k[j].c > lo) { sw = { side: 1, at: k[j].t, px: k[j].l, level: lo, j }; break; }
      if (k[j].h > hi && k[j].c < hi) { sw = { side: -1, at: k[j].t, px: k[j].h, level: hi, j }; break; }
    }
    if (!sw) return null;
    const atr = k.slice(i - 14, i + 1).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(15, i + 1) || 1e-9;
    // How deep the wick went, in ATRs. A poke is not a sweep.
    const depth = Math.abs(sw.px - sw.level) / atr;
    // Open interest over the sweep window: up means new positions were opened
    // into the break, down means old ones were closed by force.
    const near = (arr, t) => { let best = null; for (const x of arr || []) if (!best || Math.abs(x.t - t) < Math.abs(best.t - t)) best = x; return best; };
    const oiNow = near(oi, k[i].t), oiThen = near(oi, k[Math.max(0, sw.j - lookback)].t);
    const oiChg = oiNow && oiThen && oiThen.oi ? (oiNow.oi - oiThen.oi) / oiThen.oi : 0;
    // Flow after the sweep, in the direction of the turn.
    // Flow buckets can be finer than the candles (5m prints under 30m bars), so
    // sum every bucket that falls inside the bar rather than matching timestamps.
    const after = k.slice(sw.j, i + 1), step = i ? k[i].t - k[i - 1].t : 0;
    let buy = 0, sell = 0;
    for (const c of after) for (const b of cvd || []) if (b.t >= c.t && (!step || b.t < c.t + step)) { buy += b.buy || 0; sell += b.sell || 0; }
    const flip = buy + sell > 0 ? (sw.side > 0 ? buy - sell : sell - buy) / (buy + sell) : 0;
    // Funding paid by the trapped side: negative pays shorts, positive pays longs.
    const paid = sw.side > 0 ? Math.max(0, -funding) : Math.max(0, funding);
    const parts = {
      wick: Math.min(1, Math.max(0, (depth - 0.15) / 0.85)),
      oi: Math.min(1, Math.max(0, oiChg / 0.01)),
      flip: Math.min(1, Math.max(0, flip)),
      fund: Math.min(1, paid / 0.0005),
    };
    const score = 0.30 * parts.wick + 0.32 * parts.oi + 0.26 * parts.flip + 0.12 * parts.fund;
    const targets = (sw.side > 0 ? up : dn).filter(z => z.usd >= 2e6 && sw.side * (z.px - price) > 0)
      .sort((a, b) => Math.abs(a.px - price) - Math.abs(b.px - price));
    const target = targets[0] || null;
    return {
      side: sw.side, score: Math.round(score * 100) / 100, sweep: sw, depth, oiChg, flip, funding,
      target: target ? { px: target.px, usd: target.usd } : null,
      why: (sw.side > 0 ? 'A wick under ' + sw.level.toFixed(0) + ' closed back above it' : 'A wick over ' + sw.level.toFixed(0) + ' closed back below it') +
        ', open interest ' + (oiChg >= 0 ? '+' : '') + (oiChg * 100).toFixed(2) + '%, flow after it ' + (flip >= 0 ? '+' : '') + Math.round(flip * 100) + '%.',
    };
  }
  // Score the calls the page has made, at the horizon each call was given. A call
  // is right when the close at that horizon is on its side of the entry by more
  // than the round trip costs, so a flat market does not count as a win.
  function callScore({ calls = [], series = [], horizonMs = 864e5, thresh = 0.001 } = {}) {
    const scored = [];
    for (const c of calls) {
      if (!c || !(c.px > 0) || !(c.side > 0 || c.side < 0)) continue;
      const at = c.t + (c.horizonMs || horizonMs);
      let px = null;
      for (const x of series) if (x.t >= at) { px = x.c; break; }
      if (!(px > 0)) continue;
      const move = (px - c.px) / c.px * c.side;
      scored.push({ ...c, px2: px, move, win: move >= thresh });
    }
    const n = scored.length;
    return { n, wins: scored.filter(x => x.win).length, avg: n ? scored.reduce((a, x) => a + x.move, 0) / n : 0, scored };
  }

  // How much to trust a wall, from what can be measured about it: how big it is
  // against the book's own median, how long it has stood, how many times it has
  // been pulled and re-placed, how much of it has been eaten, and how far away it
  // sits. Every term is a count or a ratio, so the score moves for a reason a
  // person can check on the row it sits on.
  // Three fills instead of one: the full size is only reached if price comes back
  // to you, and the stop stays where it was.
  function ladderFor({ side = 0, entry = 0, risk = 0 } = {}) {
    return risk > 0 ? [entry, entry - side * 0.4 * risk, entry - side * 0.8 * risk] : [entry];
  }

  function wallTrust({ usd = 0, floor = 0, ageMs = 0, flickers = 1, eatenFrac = 0, distPct = 0 } = {}) {
    const ratio = floor > 0 ? usd / floor : 1;
    let s = 50;
    s += Math.max(-10, Math.min(25, (ratio - 2.2) * 8));
    s += Math.max(0, Math.min(15, (ageMs / 18e5) * 15));
    s -= Math.max(0, Math.min(24, (Math.max(1, flickers) - 1) * 12));
    s -= Math.max(0, Math.min(30, eatenFrac * 30));
    s -= Math.max(0, Math.min(10, (distPct - 0.005) * 400));
    const score = Math.max(0, Math.min(100, Math.round(s)));
    const why = eatenFrac >= 0.4 ? 'being eaten' : Math.max(1, flickers) > 1 ? 'pulled and re-placed ' + flickers + ' times' : ageMs >= 18e5 ? 'stood for ' + Math.round(ageMs / 6e4) + ' minutes' : 'new';
    return { score, why, label: score >= 70 ? 'strong' : score >= 40 ? 'watch' : 'weak' };
  }

  // A wall is a liquidation cluster in the top tenth by size, formed in the last
  // day and still standing. Entering into one is how a trade gets stopped by a
  // wick that never reaches the target.
  function wallAhead({ items, price, side, atr, now, barMs = 144e5, share = 0.9, reach = 0.75 }) {
    if (!items || !items.length || !(atr > 0) || !side) return null;
    const ws = items.map(x => x.w).sort((a, b) => a - b);
    const cut = ws[Math.min(ws.length - 1, Math.floor(ws.length * share))];
    let best = null;
    for (const x of items) {
      if (!(x.w >= cut)) continue;
      if (now != null && (x.t0 > now || (x.t1 != null && x.t1 < now))) continue;
      if (now != null && now - x.t0 > 6 * barMs) continue;
      const dist = (x.px - price) * side;
      if (dist > 0 && dist < reach * atr && (!best || dist < best.dist)) best = { px: x.px, usd: x.w, dist };
    }
    return best;
  }

  // Where the positions opened in the last minute would be liquidated. Buys open
  // longs, sells open shorts, and the tier is the middle of the usual range.
  function freshLevels(prints, { tier = 25, winMs = 6e4, now = Date.now() } = {}) {
    const cut = now - winMs, side = buy => {
      let usd = 0, notional = 0;
      for (const x of prints || []) if (x.buy === buy && x.t >= cut && x.px > 0 && x.usd > 0) { usd += x.usd; notional += x.usd; }
      if (!usd) return null;
      let wsum = 0; for (const x of prints) if (x.buy === buy && x.t >= cut && x.px > 0 && x.usd > 0) wsum += x.px * x.usd;
      return { usd, px: wsum / notional };
    };
    const L = side(true), S = side(false);
    return {
      long: L && { ...L, liq: L.px * (1 - 1 / tier) },
      short: S && { ...S, liq: S.px * (1 + 1 / tier) },
      tier, winMs,
    };
  }
  return { analyze, grade, fmt, ema, liqItems, walls, STYLES, watchFlags, zoneOdds, stopBeyond, sweepAt, TP_IN, pull, freshLevels, trap, wallAhead, wallTrust, callScore, ladderFor, planFor: (R, s) => R.planFor(s) };
})();
if (typeof module !== 'undefined') module.exports = Engine;

#!/usr/bin/env node
// Does taker flow or funding improve the 4h rule? Fits on the first 60% of the
// five years and reports the last 40%, which the fit never sees.
//
//   node scripts/fit-4h-flow.js
//
// Reads history/btc-5m-5y.bin.gz, history/btc-flow-5y.bin.gz and
// history/btc-funding-5y.json.gz. Rebuild them with
// scripts/build-5y-history.py and scripts/build-flow-history.py.
const fs = require("fs");
const zlib = require("zlib");

function candles(file) {
  const b = zlib.gunzipSync(fs.readFileSync(file)), n = b.readUInt32LE(4);
  let t = b.readUInt32LE(8), off = 32, prev = b.readInt32LE(24);
  const out = [{ t, o: b.readInt32LE(12) / 100, h: b.readInt32LE(16) / 100, l: b.readInt32LE(20) / 100, c: prev / 100, v: b.readUInt32LE(28) / 100 }];
  for (let i = 1; i < n; i++) {
    t += b.readUInt32LE(off);
    const o = prev + b.readInt32LE(off + 4), h = prev + b.readInt32LE(off + 8), l = prev + b.readInt32LE(off + 12), c = prev + b.readInt32LE(off + 16);
    out.push({ t, o: o / 100, h: h / 100, l: l / 100, c: c / 100, v: b.readUInt32LE(off + 20) / 100 });
    prev = c; off += 24;
  }
  return out;
}

function flow() {
  const b = zlib.gunzipSync(fs.readFileSync("history/btc-flow-5y.bin.gz")), n = b.readUInt32LE(4);
  let t = b.readUInt32LE(8), off = 20;
  const out = [{ t, d: 2 * b.readUInt32LE(12) / 100 - b.readUInt32LE(16) / 100 }];
  for (let i = 1; i < n; i++) {
    t += b.readUInt32LE(off);
    out.push({ t, d: 2 * b.readUInt32LE(off + 4) / 100 - b.readUInt32LE(off + 8) / 100 });
    off += 12;
  }
  return out;
}

const ema = (a, p) => { const al = 2 / (p + 1); let e = a[0]; return a.map((v, i) => (e = i ? v * al + e * (1 - al) : v)); };
const clip = x => Math.max(-1, Math.min(1, x));

function bars() {
  const p = candles("history/btc-5m-5y.bin.gz"), f = flow(), raw = JSON.parse(zlib.gunzipSync(fs.readFileSync("history/btc-funding-5y.json.gz")));
  const fk = raw.map(x => x[0]), fv = raw.map(x => x[1]);
  const fundAt = t => { let lo = 0, hi = fk.length - 1, r = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (fk[m] <= t) { r = fv[m]; lo = m + 1; } else hi = m - 1; } return r; };
  const out = [];
  let cur = null;
  for (let i = 0; i < p.length; i++) {
    const b = p[i].t - (p[i].t % 14400);
    if (!cur || cur.t !== b) { if (cur) out.push(cur); cur = { t: b, o: p[i].o, h: p[i].h, l: p[i].l, c: p[i].c, v: p[i].v, d: f[i].d }; }
    else { cur.h = Math.max(cur.h, p[i].h); cur.l = Math.min(cur.l, p[i].l); cur.c = p[i].c; cur.v += p[i].v; cur.d += f[i].d; }
  }
  if (cur) out.push(cur);
  const fund = out.map(x => { let s = 0, n = 0; for (let h = 0; h < 4; h++) { const v = fundAt(x.t + h * 3600); if (v) { s += v; n++; } } return n ? s / n : 0; });
  return { k: out, fund };
}

function features(k, fund) {
  const c = k.map(x => x.c), n = k.length;
  const e20 = ema(c, 20), e50 = ema(c, 50);
  const tr = k.map((x, i) => (i ? Math.max(x.h - x.l, Math.abs(x.h - k[i - 1].c), Math.abs(x.l - k[i - 1].c)) : x.h - x.l));
  let at = tr[0];
  const atr = tr.map((v, i) => (at = i ? (at * 13 + v) / 14 : v));
  const atr50 = []; { let s = 0; for (let i = 0; i < n; i++) { s += atr[i]; if (i >= 50) s -= atr[i - 50]; atr50.push(s / Math.min(i + 1, 50)); } }
  const volAvg = []; { for (let i = 0; i < n; i++) { const w = k.slice(Math.max(0, i - 19), i + 1); volAvg.push(w.reduce((a, x) => a + x.v, 0) / w.length); } }
  const rsi = new Array(n).fill(50);
  { let g = 0, l = 0; for (let i = 1; i < n; i++) { const d = c[i] - c[i - 1]; if (i <= 14) { g += Math.max(d, 0) / 14; l += Math.max(-d, 0) / 14; } else { g = (g * 13 + Math.max(d, 0)) / 14; l = (l * 13 + Math.max(-d, 0)) / 14; } if (i >= 14) rsi[i] = l ? 100 - 100 / (1 + g / l) : 100; } }
  const ad = ema(k.map(x => Math.abs(x.d)), 42);
  const fz = fund.map((_, i) => { const w = 18; let s = 0, s2 = 0, c2 = 0; for (let j = Math.max(0, i - w); j <= i; j++) { s += fund[j]; s2 += fund[j] * fund[j]; c2++; } const m = s / c2, v = Math.max(1e-14, s2 / c2 - m * m); return clip((fund[i] - m) / Math.sqrt(v) / 2); });
  return k.map((x, i) => {
    if (i < 50) return { trend: 0, mom: 0, rsi: 0, vol: 0, regime: 0, flow: 0, cum: 0, fund: 0 };
    const dir = Math.sign(e20[i] - e50[i]);
    let s = 0;
    for (let j = i - 5; j <= i; j++) s += k[j].d;
    return {
      trend: dir * clip(Math.abs(e20[i] - e50[i]) / (0.5 * atr[i])),
      mom: clip((x.c - e20[i]) / (1.5 * atr[i])),
      rsi: clip((rsi[i] - 50) / 25),
      vol: Math.sign(x.c - x.o) * clip(((volAvg[i] ? x.v / volAvg[i] : 1) - 1) / 1.5),
      regime: clip(atr50[i] ? atr[i] / atr50[i] - 1 : 0) * dir,
      flow: clip(x.d / (2 * ad[i] + 1e-9)),
      cum: clip(s / (2 * ad[i] * Math.sqrt(6) + 1e-9)),
      fund: fz[i],
    };
  }).map((f, i) => ({ ...f, atr: atr[i], day: new Date(k[i].t * 1000).toISOString().slice(0, 10) }));
}

function dayTrend(k) {
  const by = new Map();
  for (const x of k) by.set(new Date(x.t * 1000).toISOString().slice(0, 10), x.c);
  const d = [...by.entries()], e20 = ema(d.map(x => x[1]), 20), e50 = ema(d.map(x => x[1]), 50);
  return new Map(d.map((x, i) => [x[0], Math.sign(e20[i] - e50[i])]));
}

function run(k, feat, dirs, opt, from, to) {
  const w = opt.w, tot = Object.values(w).reduce((a, b) => a + b, 0);
  const FEE = 0.00045;
  let pos = null, eq = 1, peak = 1, dd = 0, n = 0, win = 0, gw = 0, gl = 0;
  for (let i = from; i < to - 1; i++) {
    const f = feat[i];
    const s = 100 * (w.trend * f.trend + w.mom * f.mom + w.rsi * f.rsi + w.vol * f.vol + w.regime * f.regime + w.flow * f.flow + w.cum * f.cum + w.fund * f.fund) / tot;
    if (pos) {
      const hit = pos.side > 0 ? k[i].l <= pos.stop : k[i].h >= pos.stop;
      if (hit || pos.side * s <= 0) {
        const px = hit ? pos.stop : k[i].c, pnl = pos.side * (px - pos.entry) / pos.entry - 2 * FEE;
        eq *= 1 + pnl * 2; n++;
        if (pnl > 0) { win++; gw += pnl; } else gl -= pnl;
        pos = null;
      }
    }
    if (!pos && Math.abs(s) >= opt.th) {
      const side = Math.sign(s);
      if (dirs.get(f.day) && dirs.get(f.day) !== side) continue;
      pos = { side, entry: k[i + 1].o, stop: k[i + 1].o - side * opt.stop * f.atr };
    }
    const mark = pos ? eq * (1 + pos.side * (k[i].c - pos.entry) / pos.entry * 2) : eq;
    peak = Math.max(peak, mark);
    dd = Math.max(dd, 1 - mark / peak);
  }
  return { ret: eq - 1, n, win: win / (n || 1), pf: gl ? gw / gl : 99, dd };
}

module.exports = { bars, features, dayTrend, run };

if (require.main === module) {
  const show = r => `${(r.ret * 100).toFixed(1)}% ${String(r.n).padStart(3)}t ${(r.win * 100).toFixed(0)}%w PF ${r.pf.toFixed(2)} DD ${(r.dd * 100).toFixed(0)}%`;
  const { k, fund } = bars();
  const feat = features(k, fund), dirs = dayTrend(k), cut = Math.floor(k.length * 0.6);
  const P = { trend: 2, mom: 1, rsi: 0.5, vol: 1, regime: 0.5 };
  const sets = {
    "price only (shipped)": { ...P, flow: 0, cum: 0, fund: 0 },
    "price + taker flow": { ...P, flow: 1, cum: 1, fund: 0 },
    "price + funding": { ...P, flow: 0, cum: 0, fund: 1 },
    "price + flow + funding": { ...P, flow: 1, cum: 1, fund: 1 },
    "flow only": { trend: 0, mom: 0, rsi: 0, vol: 0, regime: 0, flow: 1, cum: 1, fund: 0 },
  };
  console.log(`${k.length} four-hour bars, ${new Date(k[0].t * 1000).toISOString().slice(0, 10)} to ${new Date(k.at(-1).t * 1000).toISOString().slice(0, 10)}`);
  console.log("fitted on the first 60%, scored on the last 40%\n");
  console.log("rule".padEnd(26), "train".padEnd(30), "held out");
  for (const [name, w] of Object.entries(sets))
    for (const th of [70, 90])
      for (const stop of [2, 3]) {
        const o = { w, th, stop };
        console.log((`${name} th${th} stop${stop}`).padEnd(26), show(run(k, feat, dirs, o, 60, cut)).padEnd(30), show(run(k, feat, dirs, o, cut, k.length)));
      }
}

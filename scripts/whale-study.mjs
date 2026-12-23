// Does 3 whale trades in one direction move price, and over what window?
//
// This is the study harness, not a result. The repo's own history has no
// individual $1M prints, so there is nothing honest to report until it is
// fed real prints: Binance aggTrades archive (data.binance.vision) or
// prospective logging from the live sockets. Run it like:
//
//   node scripts/whale-study.mjs --prints prints.ndjson --candles candles.csv
//
// prints.ndjson: one JSON print per line, {t, usd, buy, px, venue, id}
//   (aggTrades rows {T,p,q,m,a} are also accepted and converted:
//    usd = p*q, buy = m === false, venue = 'BN-BTCUSDT', id = a)
// candles.csv: header t,o,h,l,c with t in epoch ms (seconds auto-detected)
//
// For each candidate window (1/3/5/10/15/30/60m) it detects clusters with
// whales.js (each print >= $1M, same direction, deduped, cooldown = one
// window, non-overlapping) and measures signed forward returns at
// +5m/+15m/+1h/+4h: hit rate, median, mean, MFE/MAE and reversal rate.
// Controls: a single $1M+ print, the legacy burst, and every candle close
// as a baseline. A time split (first 70% train, last 30% test) is reported
// separately so the window is not picked on the data that judges it.
// No data in, no numbers out: it refuses to invent a backtest.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import WhaleCluster from '../whales.js';

const M = 6e4;
export const WINDOWS_MIN = [1, 3, 5, 10, 15, 30, 60];
export const HORIZONS_MIN = [5, 15, 60, 240];

export function parsePrints(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    const x = JSON.parse(s);
    if (x.T != null && x.p != null && x.q != null) {
      out.push({ t: +x.T, usd: +x.p * +x.q, buy: x.m === false, px: +x.p, venue: x.venue || 'BN-BTCUSDT', id: x.a });
    } else {
      out.push({ t: +x.t, usd: +x.usd, buy: x.buy, side: x.side, px: +x.px, venue: x.venue, id: x.id != null ? x.id : x.tradeId });
    }
  }
  return out.filter(p => p.t > 0 && p.usd > 0).sort((a, b) => a.t - b.t);
}

export function parseCandles(text) {
  const lines = String(text).split(/\r?\n/).filter(s => s.trim());
  const head = lines[0].split(',').map(s => s.trim().toLowerCase());
  const at = name => head.indexOf(name);
  const out = [];
  for (const line of lines.slice(1)) {
    const v = line.split(',').map(Number);
    let t = v[at('t')];
    if (t < 1e12) t *= 1000; // seconds -> ms
    const c = { t, o: v[at('o')], h: v[at('h')], l: v[at('l')], c: v[at('c')] };
    if ([c.t, c.o, c.h, c.l, c.c].every(Number.isFinite)) out.push(c);
  }
  return out.sort((a, b) => a.t - b.t);
}

const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

// Signed outcome of one event: returns are flipped for sell clusters, so
// positive always means "price went the whales' way".
export function outcome(event, candles, horizonMs) {
  const dir = event.buy ? 1 : -1;
  const entryCandle = candles.find(c => c.t >= event.t);
  const entry = event.px > 0 ? event.px : entryCandle && entryCandle.c;
  if (!entry) return null;
  const end = event.t + horizonMs;
  const path = candles.filter(c => c.t > event.t && c.t <= end);
  const exitCandle = candles.find(c => c.t >= end);
  if (!exitCandle || !path.length) return null;
  const ret = dir * (exitCandle.c - entry) / entry;
  const mfe = dir > 0
    ? (Math.max(...path.map(c => c.h)) - entry) / entry
    : (entry - Math.min(...path.map(c => c.l))) / entry;
  const mae = dir > 0
    ? (entry - Math.min(...path.map(c => c.l))) / entry
    : (Math.max(...path.map(c => c.h)) - entry) / entry;
  return { ret, mfe, mae, reversal: mfe >= 0.002 && ret < 0 };
}

export function summarize(events, candles, horizonsMin = HORIZONS_MIN) {
  const horizons = {};
  for (const h of horizonsMin) {
    const rows = events.map(e => outcome(e, candles, h * M)).filter(Boolean);
    horizons[h + 'm'] = {
      n: rows.length,
      hitRate: rows.length ? rows.filter(r => r.ret > 0).length / rows.length : null,
      medianRet: median(rows.map(r => r.ret)),
      meanRet: mean(rows.map(r => r.ret)),
      medianMfe: median(rows.map(r => r.mfe)),
      medianMae: median(rows.map(r => r.mae)),
      reversalRate: rows.length ? rows.filter(r => r.reversal).length / rows.length : null,
    };
  }
  return { events: events.length, horizons };
}

export function evaluate(prints, candles, opts = {}) {
  const thresholdUsd = opts.thresholdUsd || 1e6;
  const windows = {};
  for (const w of WINDOWS_MIN) {
    const triggers = WhaleCluster.detectClusters(prints, {
      thresholdUsd, count: 3, windowMs: w * M, cooldownMs: w * M,
      mode: opts.mode || 'pooled', netOpposite: !!opts.netOpposite,
    });
    windows[w + 'm'] = summarize(triggers, candles);
  }
  const singles = [];
  let coolUntil = 0;
  for (const p of prints) {
    const x = WhaleCluster.normalize(p);
    if (x && x.usd >= thresholdUsd && x.t >= coolUntil) { singles.push(x); coolUntil = x.t + 15 * M; }
  }
  const legacy = WhaleCluster.detectClusters(prints, WhaleCluster.LEGACY);
  const baseline = candles.map(c => ({ t: c.t, buy: true, px: c.c }));
  return {
    windows,
    controls: {
      singleWhale: summarize(singles, candles),
      legacyBurst: summarize(legacy, candles),
      baselineLong: summarize(baseline, candles),
    },
  };
}

export function evaluateSplit(prints, candles, opts = {}) {
  if (!prints.length || !candles.length) return { train: null, test: null, splitAt: null };
  const start = Math.min(prints[0].t, candles[0].t);
  const end = Math.max(prints[prints.length - 1].t, candles[candles.length - 1].t);
  const splitAt = start + (end - start) * 0.7;
  const part = (lo, hi) => evaluate(
    prints.filter(p => p.t >= lo && p.t < hi),
    candles.filter(c => c.t >= lo - 240 * M && c.t < hi + 240 * M), opts);
  return { splitAt, train: part(start, splitAt), test: part(splitAt, end + 1) };
}

async function main(argv) {
  const arg = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : null; };
  const printsPath = arg('prints'), candlesPath = arg('candles');
  if (!printsPath || !candlesPath) {
    console.error('Usage: node scripts/whale-study.mjs --prints prints.ndjson --candles candles.csv [--threshold 1000000] [--mode pooled|per-venue] [--net-opposite]');
    console.error('No prints/candles given, so no study was run and no results are claimed.');
    process.exit(2);
  }
  const prints = parsePrints(await readFile(printsPath, 'utf8'));
  const candles = parseCandles(await readFile(candlesPath, 'utf8'));
  if (!prints.length || !candles.length) {
    console.error('Parsed ' + prints.length + ' prints and ' + candles.length + ' candles; both are needed. No results claimed.');
    process.exit(2);
  }
  const opts = {
    thresholdUsd: +(arg('threshold') || 1e6),
    mode: arg('mode') || 'pooled',
    netOpposite: argv.includes('--net-opposite'),
  };
  console.log(JSON.stringify({
    prints: prints.length, candles: candles.length, opts,
    all: evaluate(prints, candles, opts),
    split: evaluateSplit(prints, candles, opts),
  }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
}

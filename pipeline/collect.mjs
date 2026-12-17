#!/usr/bin/env node
// One run = one snapshot. Streams taker trades for N seconds, then joins them to
// open interest, basis, funding, whale wallets and the weekly CFTC file, and
// names the regime. Writes data/positioning.json.
//
//   node pipeline/collect.mjs --seconds 30
//   node pipeline/collect.mjs --venue binance --seconds 60
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCvd, createCluster } from './lib/tiers.mjs';
import { classify } from './lib/regime.mjs';
import * as binance from './feeds/binance.mjs';
import * as okx from './feeds/okx.mjs';
import * as hl from './feeds/hyperliquid.mjs';
import * as cftc from './feeds/cftc.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith('--')) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
  return a;
}, []));

const seconds = Number(args.seconds || 30);
const out = resolve(args.out || resolve(HERE, '../data/positioning.json'));
const walletsFile = resolve(args.wallets || resolve(HERE, 'wallets.json'));

async function pickVenue() {
  if (args.venue === 'okx') return 'okx';
  if (args.venue === 'binance') return 'binance';
  if (args.venue === 'hyperliquid') return 'hyperliquid';
  return (await binance.reachable()) ? 'binance' : 'hyperliquid';
}

async function readWallets() {
  try {
    const j = JSON.parse(await readFile(walletsFile, 'utf8'));
    const list = Array.isArray(j) ? j : j.addresses || [];
    return list.filter(a => typeof a === 'string' && a.startsWith('0x'));
  } catch { return []; }
}

const venue = await pickVenue();
const cvd = createCvd(), cluster = createCluster();
let last = 0, first = 0, trades = 0, notionalTotal = 0, lastTs = 0;

const onTrade = t => {
  if (!first) first = t.px;
  last = t.px; lastTs = t.ts; trades++; notionalTotal += t.notional;
  cvd.add(t.side, t.notional);
  cluster.add(t.ts, t.side, t.notional);
};

const oiNow = async () => venue === 'binance'
  ? (await binance.openInterest()).oi
  : venue === 'hyperliquid'
    ? (await hl.ctx()).oi
    : (await okx.openInterest()).oi;

let stream, ctVal = 0;
const oiStart = await oiNow().catch(() => null);
const t0 = Date.now();
if (venue === 'binance') {
  stream = binance.streamAggTrades({ onTrade });
} else if (venue === 'hyperliquid') {
  stream = hl.tradeStream({ onTrade });
} else {
  ctVal = (await okx.instrument()).ctVal;
  stream = okx.takerStream({ ctVal, onTrade });
}
await new Promise(r => setTimeout(r, seconds * 1000));
stream.close?.() ?? stream.stop?.();

const hlCtx = venue === 'hyperliquid' ? await hl.ctx().catch(() => null) : null;
const [oiEnd, bas, fund] = await Promise.all([
  oiNow().catch(() => null),
  venue === 'hyperliquid' ? Promise.resolve(hlCtx) : okx.basis().catch(() => null),
  venue === 'hyperliquid' ? Promise.resolve(hlCtx ? { rate: hlCtx.funding } : null) : okx.funding().catch(() => null)
]);

let whales = null;
const addrs = await readWallets();
if (addrs.length) {
  whales = await hl.whaleBook(addrs).catch(() => null);
} else {
  const top = await hl.leaderboard({ limit: Number(args.walletsLimit || 200) }).catch(() => []);
  if (top.length) whales = await hl.whaleBook(top.map(w => w.address)).catch(() => null);
}

const cftcRows = await cftc.weekly({ weeks: 8 }).catch(() => []);

const tiers = cvd.snapshot();
const oiPct = oiStart && oiEnd ? (oiEnd - oiStart) / oiStart : 0;
const pricePct = first ? (last - first) / first * 100 : 0;
const regime = classify({
  blockCvd: tiers.usd.block, retailCvd: tiers.usd.retail, oiPct,
  spotCvd: 0, basisPct: bas ? bas.basisPct : 0,
  fundingPct: fund ? fund.rate : 0, pricePct
});

const snap = {
  asOf: new Date().toISOString(),
  windowSec: Math.round((Date.now() - t0) / 1000),
  venue,
  price: { last, chgPct: +pricePct.toFixed(3) },
  trades,
  notionalUsd: Math.round(notionalTotal),
  tiers: {
    retail: Math.round(tiers.usd.retail), mid: Math.round(tiers.usd.mid), block: Math.round(tiers.usd.block),
    counts: tiers.count
  },
  clusters: cluster.detect(),
  openInterest: { usd: oiEnd ? Math.round(oiEnd * (last || 0)) : null, chgPct: +(oiPct * 100).toFixed(3) },
  basisPct: bas ? +(bas.basisPct * 100).toFixed(4) : null,
  fundingPct: fund ? +(fund.rate * 100).toFixed(4) : null,
  whales,
  cftc: cftc.summarise(cftcRows),
  regime
};

await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(snap, null, 2) + '\n');
console.log(JSON.stringify({ ...snap, whales: whales && { wallets: whales.wallets, netUsd: whales.netUsd, avgLeverage: whales.avgLeverage } }, null, 1));

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandOf, createCvd, createCluster } from './lib/tiers.mjs';
import { classify } from './lib/regime.mjs';
import { parse as parseCftc, summarise as summariseCftc } from './feeds/cftc.mjs';
import { parseLeaderboard, btcPosition } from './feeds/hyperliquid.mjs';
import { topWalls, rowWalls, flicker, study } from './lib/walls.mjs';

test('bands split at 10k and 100k in USD', () => {
  assert.equal(bandOf(9_999), 'retail');
  assert.equal(bandOf(10_000), 'mid');
  assert.equal(bandOf(100_000), 'mid');
  assert.equal(bandOf(100_001), 'block');
  assert.equal(bandOf(0), null);
});

test('cvd counts a sell as negative in its band', () => {
  const c = createCvd();
  c.add(1, 5_000); c.add(-1, 20_000); c.add(1, 250_000);
  const s = c.snapshot();
  assert.deepEqual(s.usd, { retail: 5_000, mid: -20_000, block: 250_000 });
  assert.deepEqual(s.count, { retail: 1, mid: 1, block: 1 });
});

test('cluster sees eight steady clips as one working order', () => {
  const k = createCluster();
  const t = Date.parse('2026-12-16T10:00:00Z');
  for (let i = 0; i < 8; i++) k.add(t + i * 20_000, 1, 10_000 + (i % 2) * 200);
  const hits = k.detect();
  assert.equal(hits.length, 1);
  assert.equal(hits[0].side, 1);
  assert.equal(hits[0].clips, 8);
});

test('cluster ignores two clips, mixed sides and ragged sizes', () => {
  const k = createCluster();
  const t = Date.parse('2026-12-16T10:00:00Z');
  k.add(t, 1, 10_000); k.add(t + 1000, 1, 10_000);
  assert.equal(k.detect().length, 0);
  const r = createCluster();
  for (let i = 0; i < 9; i++) r.add(t + i * 1000, i % 2 ? 1 : -1, 10_000);
  assert.equal(r.detect().length, 0);
  const w = createCluster();
  for (let i = 0; i < 9; i++) w.add(t + i * 1000, 1, 5_000 + i * 2_000);
  assert.equal(w.detect().length, 0);
});

test('cluster forgets clips older than its window', () => {
  const k = createCluster({ windowMs: 60_000 });
  const t = Date.parse('2026-12-16T10:00:00Z');
  for (let i = 0; i < 8; i++) k.add(t + i * 1000, 1, 10_000);
  assert.equal(k.detect().length, 1);
  k.add(t + 120_000, 1, 10_000);
  assert.equal(k.detect().length, 0);
});

test('regime: block buys, retail flat, OI up = whales long', () => {
  const r = classify({ blockCvd: 400_000, retailCvd: -20_000, oiPct: 0.08, spotCvd: 100_000 });
  assert.equal(r.regime, 'whale_longs');
});

test('regime: retail buys into rising OI and funding = FOMO', () => {
  const r = classify({ blockCvd: -50_000, retailCvd: 300_000, oiPct: 0.4, fundingPct: 0.02 });
  assert.equal(r.regime, 'retail_fomo');
});

test('regime: block sells perps with rising OI and basis = carry', () => {
  const r = classify({ blockCvd: -400_000, retailCvd: 10_000, oiPct: 0.1, basisPct: 0.12 });
  assert.equal(r.regime, 'basis_arb');
});

test('regime: everyone buying while OI falls and price spikes = squeeze', () => {
  const r = classify({ blockCvd: 500_000, retailCvd: 200_000, oiPct: -0.2, pricePct: 1.2 });
  assert.equal(r.regime, 'short_squeeze');
});

test('regime: quiet tape is neutral', () => {
  const r = classify({ blockCvd: 1_000, retailCvd: 1_000, oiPct: 0.001 });
  assert.equal(r.regime, 'neutral');
  assert.ok(r.why.length >= 1);
});

test('cftc rows parse to numbers and read the carry footprint', () => {
  const rows = parseCftc([
    { report_date_as_yyyy_mm_dd: '2026-12-14T00:00:00.000', open_interest_all: '18931', asset_mgr_positions_long: '3943', asset_mgr_positions_short: '1719', lev_money_positions_long: '5583', lev_money_positions_short: '8272' },
    { report_date_as_yyyy_mm_dd: '2026-12-07T00:00:00.000', open_interest_all: '18000', asset_mgr_positions_long: '3900', asset_mgr_positions_short: '1700', lev_money_positions_long: '5500', lev_money_positions_short: '8100' }
  ]);
  assert.equal(rows[0].openInterest, 18931);
  const s = summariseCftc(rows);
  assert.equal(s.carry, true);
  assert.equal(s.assetMgrLongChg, 43);
  assert.equal(s.levShortChg, 172);
});

test('leaderboard parses both shapes and drops junk', () => {
  const objs = parseLeaderboard([{ ethAddress: '0x' + 'a'.repeat(40), accountValue: 5e6, pnl: 1e5 }, { ethAddress: 'nope' }]);
  assert.equal(objs.length, 1);
  assert.equal(objs[0].accountValue, 5e6);
  const arrs = parseLeaderboard([['0x' + 'b'.repeat(40), '2500000', '90000']]);
  assert.equal(arrs[0].accountValue, 2_500_000);
});

test('btcPosition keeps the sign and the liquidation price', () => {
  const st = { assetPositions: [{ position: { coin: 'BTC', szi: '-1.5', entryPx: '60000', leverage: { value: 10 }, liquidationPx: '66000', marginUsed: '9000' } }] };
  const p = btcPosition(st);
  assert.equal(p.side, -1);
  assert.equal(p.notional, 90_000);
  assert.equal(p.liquidationPx, 66_000);
  assert.equal(btcPosition({ assetPositions: [] }), null);
});

test('topWalls picks the biggest order within 1% of the mid', () => {
  const book = {
    bids: [{ px: 45_000, sz: 1 }, { px: 45_010, sz: 1 }, { px: 45_020, sz: 1 }, { px: 44_900, sz: 900 }],
    asks: [{ px: 45_040, sz: 1 }, { px: 45_050, sz: 1 }, { px: 45_060, sz: 1 }, { px: 45_070, sz: 300 }]
  };
  const w = topWalls(book, { ctVal: 1 });
  assert.equal(w.mid, 45_020);
  assert.equal(w.bid.px, 44_900);
  assert.equal(Math.round(w.bid.usd), 44_900 * 900);
  assert.equal(w.ask.px, 45_070);
  assert.equal(topWalls({ bids: [], asks: [] }).mid, 0);
  const flat = topWalls({ bids: [{ px: 45_000, sz: 2 }, { px: 44_990, sz: 2 }], asks: [{ px: 45_010, sz: 2 }] });
  assert.equal(flat.bid, null, 'an even book has no wall');
});

test('flicker counts each time a level comes back', () => {
  const row = (t, bp, ap) => ({ t, px: 45_000, bid: bp ? { px: bp, usd: 1e6 } : null, ask: ap ? { px: ap, usd: 1e6 } : null });
  const rows = [row(0, 44_990, 45_010), row(1, 44_990, null), row(2, 44_990, 45_010), row(3, null, 45_010), row(4, 44_990, null)];
  const f = flicker(rows);
  assert.equal(f.get(44_990).n, 2, 'bid pulled once, put back once');
  assert.equal(f.get(45_010).n, 2, 'ask pulled once, put back once');
  assert.equal(f.get(44_990).on, true);
  assert.equal(f.get(45_010).on, false);
});

test('study splits the move after a pull by how often the level came back', () => {
  const row = (t, bp) => ({ t, px: 100, bid: bp ? { px: bp, usd: 1e6 } : null, ask: null });
  // 45_000-ish levels, price walks up 1% an hour.
  const rows = [row(0, 99), row(1, 99), row(2, null), row(3, 99), row(4, null)];
  const candles = [0, 1, 2, 3, 4, 5, 6].map(h => ({ t: h * 36e5, c: 100 * 1.01 ** h }));
  const s = study(rows, candles, { horizons: [1] });
  assert.equal(s[1]['1'].n, 1, 'first pull');
  assert.equal(s[1]['2'].n, 1, 'second pull');
  assert.equal(s[1]['1'].up, 1);
  assert.ok(s[1]['1'].sum > 0);
});

test('headline words name a side, a tie is neutral', async () => {
  const { classify } = await import('./news.mjs');
  assert.equal(classify('bitcoin rallies to a record high as etf inflows surge'), 'bull');
  assert.equal(classify('exchange hacked, users told to move funds'), 'bear');
  assert.equal(classify('bitcoin trades sideways ahead of the fed'), 'neutral');
  assert.equal(classify('sec sues exchange over unregistered securities'), 'bear');
});

test('the url is the headline', async () => {
  const { slugWords } = await import('./news.mjs');
  assert.equal(slugWords('https://cointelegraph.com/news/bitcoin-drops-below-45k'), 'bitcoin drops below 45k');
  assert.equal(slugWords('https://cointelegraph.com/markets/not-a-story'), '');
});

test('reaction reads the first close after the story, not before', async () => {
  const { reaction } = await import('./news.mjs');
  const h = 36e5;
  const c = [{ t: 0, c: 100 }, { t: h, c: 101 }, { t: 2 * h, c: 104 }, { t: 3 * h, c: 102 }];
  assert.equal(reaction(c, 10, 1), 1);
  assert.equal(reaction(c, 10, 2), 4);
  assert.equal(reaction(c, 2.5 * h, 1), (102 - 104) / 104 * 100);
  assert.equal(reaction(c, 10, 9), null);
});

test('summarise counts up moves and keeps n to full rows', async () => {
  const { summarise } = await import('./news.mjs');
  const s = summarise([{ 1: 1, 4: 2, 24: 3 }, { 1: -1, 4: -2, 24: -3 }, { 1: 0.5, 4: 0.5, 24: null }]);
  assert.equal(s.n, 2);
  assert.deepEqual(s.up, [0.67, 0.67, 0.5]);
});

test('topWalls keeps three orders a side, biggest first', () => {
  const bids = [], asks = [];
  for (let i = 0; i < 10; i++) { bids.push({ px: 99.9 - i * 0.1, sz: 0.2 }); asks.push({ px: 100.1 + i * 0.1, sz: 0.2 }); }
  bids[1].sz = 50; bids[4].sz = 40; bids[8].sz = 30; bids[9].sz = 25;
  const w = topWalls({ bids, asks });
  assert.equal(Math.round(w.bid.px * 10), 998);
  assert.deepEqual(w.bids.map(x => Math.round(x.px * 10)), [998, 995, 991]);
  assert.equal(w.asks.length, 0);
  assert.equal(w.bid.usd, w.bids[0].usd);
});

test('rowWalls reads the new rows and the old single wall rows', () => {
  const both = rowWalls({ bids: [{ px: 1, usd: 9 }], asks: [{ px: 2, usd: 9 }], bid: { px: 1, usd: 9 }, ask: { px: 2, usd: 9 } });
  assert.deepEqual(both.map(w => w.px), [1, 2, 1, 2]);
  const old = rowWalls({ bid: { px: 3, usd: 9 }, ask: null });
  assert.deepEqual(old.map(w => w.px), [3]);
});

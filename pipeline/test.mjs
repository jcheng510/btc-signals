import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandOf, createCvd, createCluster } from './lib/tiers.mjs';
import { classify } from './lib/regime.mjs';
import { parse as parseCftc, summarise as summariseCftc } from './feeds/cftc.mjs';
import { parseLeaderboard, btcPosition } from './feeds/hyperliquid.mjs';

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

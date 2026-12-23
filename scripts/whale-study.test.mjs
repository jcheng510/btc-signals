// Study harness math on synthetic data only. These numbers prove the
// plumbing, never the signal: real prints decide that.
import { test } from 'node:test';
import assert from 'node:assert';
import { parsePrints, parseCandles, outcome, evaluate } from './whale-study.mjs';

const M = 6e4, T0 = Date.parse('2026-12-22T20:00:00Z');
const candles = Array.from({ length: 300 }, (_, i) => {
  const c = 100000 + i * 10;
  return { t: T0 + i * M, o: c, h: c + 50, l: c - 50, c };
});

test('aggTrades rows convert to prints with aggressor direction', () => {
  const prints = parsePrints([
    JSON.stringify({ T: T0, p: '100000', q: '15', m: false, a: 1 }),
    JSON.stringify({ T: T0 + M, p: '100000', q: '15', m: true, a: 2 }),
  ].join('\n'));
  assert.equal(prints[0].usd, 1.5e6);
  assert.equal(prints[0].buy, true);
  assert.equal(prints[1].buy, false);
});

test('candles parse from CSV, seconds become ms', () => {
  const rows = parseCandles('t,o,h,l,c\n1766433600,1,2,0.5,1.5\n');
  assert.equal(rows[0].t, 1766433600000);
  assert.equal(rows[0].c, 1.5);
});

test('signed outcome flips for sell clusters', () => {
  const up = outcome({ t: T0, buy: true, px: 100000 }, candles, 15 * M);
  const down = outcome({ t: T0, buy: false, px: 100000 }, candles, 15 * M);
  assert.ok(up.ret > 0);
  assert.equal(down.ret, -up.ret);
  assert.ok(up.mfe >= up.ret && up.mae >= 0);
});

test('evaluate reports every window plus controls, even when empty', () => {
  const prints = [0, 1, 2].map(i => ({ t: T0 + i * M, usd: 1.5e6, buy: true, px: 100000, venue: 'BN-BTCUSDT', id: i }));
  const r = evaluate(prints, candles);
  assert.deepEqual(Object.keys(r.windows), ['1m', '3m', '5m', '10m', '15m', '30m', '60m']);
  assert.equal(r.windows['1m'].events, 0);
  assert.equal(r.windows['15m'].events, 1);
  assert.equal(r.windows['15m'].horizons['15m'].hitRate, 1);
  assert.ok(r.controls.singleWhale.events >= 1);
  assert.ok(r.controls.baselineLong.events > 100);
  const empty = evaluate([], candles);
  assert.equal(empty.windows['15m'].events, 0);
  assert.equal(empty.windows['15m'].horizons['15m'].hitRate, null);
});

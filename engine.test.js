const assert = require('node:assert');
const Engine = require('./engine.js');

const f = (name, v) => ({ name, v });
const has = (flags, s) => assert.ok(flags.some(x => x.includes(s)), `expected "${s}" in ${JSON.stringify(flags)}`);

// Price up but sellers in control: buyers are not behind the move.
has(Engine.watchFlags({ factors: [f('Big trend (1h)', .5), f('Buy vs sell pressure', -.5)] }), 'Price up, CVD down');

// Price up on falling open interest: short covering, not new money.
has(Engine.watchFlags({ factors: [f('Big trend (1h)', .5), f('Open interest change', -.5)] }), 'Price up, OI down');

// A long upper wick that closes back down: liquidity grab above.
has(Engine.watchFlags({ candle: { o: 100, c: 100.5, h: 110, l: 99 }, atr: 3 }), 'Upper wick');

// A wall that vanishes before price reaches it: possible spoof.
has(Engine.watchFlags({
  lastWalls: { bid: { px: 48000, usd: 5e6 } },
  book: { bids: [{ px: 48000, sz: 1 }], asks: [] },
  price: 48500,
}), 'Wall pulled at 48,000');

// Same wall, but price already traded through it: it was real, not pulled.
assert.deepStrictEqual(Engine.watchFlags({
  lastWalls: { bid: { px: 48000, usd: 5e6 } },
  book: { bids: [{ px: 48000, sz: 1 }], asks: [] },
  price: 47999,
}), []);

// Same wall, still sitting there: not pulled.
assert.deepStrictEqual(Engine.watchFlags({
  lastWalls: { bid: { px: 48000, usd: 5e6 } },
  book: { bids: [{ px: 48000, sz: 200 }], asks: [] },
  price: 48500,
}), []);

// Ask-side wall pulled from above.
has(Engine.watchFlags({
  lastWalls: { ask: { px: 49000, usd: 5e6 } },
  book: { bids: [], asks: [{ px: 49000, sz: 1 }] },
  price: 48500,
}), 'Wall pulled at 49,000');

// Nearest liquidation cluster wins over a farther, larger one.
has(Engine.watchFlags({
  up: [{ px: 49000, usd: 2e6, dist: .01 }],
  dn: [{ px: 47000, usd: 9e6, dist: .03 }],
}), 'Nearest cluster $2.0M at 49,000 (1.00% away)');

// Nothing unusual: no warnings.
assert.deepStrictEqual(Engine.watchFlags({ factors: [f('Big trend (1h)', .1)] }), []);

console.log('engine.test.js: all checks passed');

// --- Zone race: the chance and the payoff are the same fraction ---

// Price 47,940 between 48,238 above and 47,313 below, the call that stream made:
// 67.8% up first, and 0.475:1 is the break-even payoff for that chance.
const z = Engine.zoneOdds(47940, { px: 48238 }, { px: 47313 });
assert.ok(Math.abs(z.pUp - 627 / 925) < 1e-9, 'pUp is far/(near+far)');
assert.ok(Math.abs(z.fairRR - 298 / 627) < 1e-9, 'fair payoff is near/far');
assert.ok(Math.abs(z.breakEven - z.pUp) < 1e-9, 'break-even chance equals the chance itself');
assert.strictEqual(z.nearSide, 1, 'the 48,238 level is nearer');

// Mirror image: same two levels, price at the midpoint, chance is 50/50.
const m = Engine.zoneOdds(50000, { px: 51000 }, { px: 49000 });
assert.ok(Math.abs(m.pUp - 0.5) < 1e-9, 'midpoint is a coin flip');
assert.ok(Math.abs(m.fairRR - 1) < 1e-9, 'even levels are an even-money bet');

// One level missing: no call, not a guess.
assert.strictEqual(Engine.zoneOdds(47940, { px: 47313 }, { px: 47313 }), null);
assert.strictEqual(Engine.zoneOdds(47940, null, { px: 47313 }), null);

// --- Stop placement: past the cluster that would tag it ---

// Long, stop at 47,400, clusters at 47,600 and 47,500 in the way: the stop moves
// past the farthest one, a quarter swing beyond it.
const sb = Engine.stopBeyond({ side: 1, price: 47940, stop: 47400, dn: [{ px: 47600 }, { px: 47500 }], atr: 200 });
assert.strictEqual(sb.moved, true);
assert.strictEqual(sb.level, 47500);
assert.ok(Math.abs(sb.stop - 47450) < 1e-9, 'stop sits 0.25 ATR past the cluster');

// Cluster already beyond the stop: leave the stop alone.
assert.deepStrictEqual(Engine.stopBeyond({ side: 1, price: 47940, stop: 47400, dn: [{ px: 47390 }], atr: 200 }), { stop: 47400, moved: false, level: null });

// A cluster 10 swings away is not in the way: never widen the risk past 3x.
assert.deepStrictEqual(Engine.stopBeyond({ side: 1, price: 47940, stop: 47400, dn: [{ px: 45000 }], atr: 200 }), { stop: 47400, moved: false, level: null });

// Short: the cluster above pushes the stop up, never down.
const ss = Engine.stopBeyond({ side: -1, price: 47940, stop: 48400, up: [{ px: 48200 }], atr: 200 });
assert.strictEqual(ss.moved, true);
assert.ok(Math.abs(ss.stop - 48250) < 1e-9);

// No levels at all: the stop is untouched.
assert.deepStrictEqual(Engine.stopBeyond({ side: 1, price: 47940, stop: 47400 }), { stop: 47400, moved: false, level: null });

console.log('engine.test.js: zone checks passed');

// Pull: shorts above drag price up, longs below drag it down.
const up = Engine.pull({ price: 46000, atr: 200, shorts: [{ px: 47000, usd: 3e6 }] });
assert.strictEqual(up.dir, 1); assert.strictEqual(up.magnet.px, 47000);
const dn = Engine.pull({ price: 46000, atr: 200, longs: [{ px: 45000, usd: 3e6 }] });
assert.strictEqual(dn.dir, -1); assert.strictEqual(dn.magnet.px, 45000);

// Equal fuel on both sides is no pull at all.
const even = Engine.pull({ price: 46000, atr: 200, shorts: [{ px: 47000, usd: 1e6 }], longs: [{ px: 45000, usd: 1e6 }] });
assert.strictEqual(even.dir, 0);

// A cluster that has just been liquidated is spent fuel: the other side wins.
const before = Engine.pull({ price: 46000, atr: 200, shorts: [{ px: 47000, usd: 1e6 }], longs: [{ px: 45000, usd: 1e6 }] });
const after = Engine.pull({ price: 46000, atr: 200, shorts: [{ px: 47000, usd: 1e6 }], longs: [{ px: 45000, usd: 1e6 }],
  prints: [{ t: Date.now() - 6e4, px: 47000, usd: 5e6, side: 0 }] });
assert.ok(after.score < before.score, 'spent cluster should stop pulling up');

// Prints are the present tense: shorts being wiped now push up.
const squeeze = Engine.pull({ price: 46000, atr: 200, prints: [{ t: Date.now() - 6e4, px: 46010, usd: 2e6, side: -1 }] });
assert.strictEqual(squeeze.dir, 1);
assert.strictEqual(squeeze.flow, 1);

// No volatility scale, no answer.
assert.strictEqual(Engine.pull({ price: 46000, atr: 0 }), null);

// Far away clusters are out of reach.
assert.strictEqual(Engine.pull({ price: 46000, atr: 100, shorts: [{ px: 60000, usd: 9e6 }] }).magnet, null);

// Fresh levels: the positions opened in the last minute, and where they die.
const now = 1e12, prints = [
  { t: now - 3e4, px: 46000, usd: 2e6, buy: true },
  { t: now - 1e4, px: 46100, usd: 1e6, buy: true },
  { t: now - 2e4, px: 46050, usd: 3e6, buy: false },
  { t: now - 9e5, px: 30000, usd: 9e6, buy: true },   // old: out of the window
];
const F = Engine.freshLevels(prints, { tier: 25, winMs: 6e4, now });
assert.strictEqual(Math.round(F.long.usd), 3e6);
assert.strictEqual(Math.round(F.long.px), Math.round((46000 * 2e6 + 46100 * 1e6) / 3e6));
assert.strictEqual(Math.round(F.long.liq), Math.round(F.long.px * 0.96));
assert.strictEqual(Math.round(F.short.usd), 3e6);
assert.strictEqual(Math.round(F.short.liq), Math.round(46050 * 1.04));
assert.strictEqual(F.tier, 25);

// Nothing in the window is nothing, not zero.
assert.strictEqual(Engine.freshLevels(prints, { winMs: 1e3, now }).long, null);
assert.strictEqual(Engine.freshLevels([], { now }).short, null);

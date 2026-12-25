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

// Trap: a wick through a swing that closes back, with open interest rising into
// it and flow turning after it, is a lure, not a break.
const t0 = 1e12, bar = 3e5;
const flat = Array.from({ length: 20 }, (_, i) => ({ t: t0 + i * bar, o: 101, h: 102, l: 100, c: 101, v: 10 }));
const swept = flat.concat([
  { t: t0 + 20 * bar, o: 101, h: 101.5, l: 97.5, c: 100.8, v: 40 },   // wick to 97.5, close back over 100
  { t: t0 + 21 * bar, o: 100.8, h: 102.5, l: 100.6, c: 102.3, v: 40 },
  { t: t0 + 22 * bar, o: 102.3, h: 103, l: 102, c: 102.9, v: 30 },
]);
const oiUp = swept.map(x => ({ t: x.t, oi: 1000 + (x.t - t0) / bar * 20 }));
const oiDown = swept.map(x => ({ t: x.t, oi: 1000 - (x.t - t0) / bar * 20 }));
const cvdBuy = swept.map((x, i) => ({ t: x.t, buy: i >= 20 ? 5e6 : 1e6, sell: i >= 20 ? 1e6 : 1e6 }));
const ups = [{ px: 105, usd: 5e6 }, { px: 120, usd: 9e6 }];

const T = Engine.trap({ k: swept, oi: oiUp, cvd: cvdBuy, funding: -0.0004, up: ups, dn: [], price: 102.9 });
assert.strictEqual(T.side, 1, 'swept low turns up');
assert.ok(T.score > 0.6, 'lure with OI up and flow turning scores high: ' + T.score);
assert.strictEqual(T.target.px, 105, 'target is the nearest cluster above');
assert.ok(T.why.includes('open interest'), 'says why');

// Same wick, but open interest fell: old longs were liquidated, not a lure.
const T2 = Engine.trap({ k: swept, oi: oiDown, cvd: cvdBuy, funding: 0, up: ups, dn: [], price: 102.9 });
assert.ok(T2.score < T.score - 0.2, 'OI falling is not a lure: ' + T2.score);

// A wick over a swing high turns down, and targets the cluster below.
const sweptHigh = flat.concat([
  { t: t0 + 20 * bar, o: 101, h: 104.5, l: 100.5, c: 101.2, v: 40 },
  { t: t0 + 21 * bar, o: 101.2, h: 101.5, l: 99.5, c: 99.8, v: 40 },
]);
const TH = Engine.trap({ k: sweptHigh, oi: oiUp, cvd: sweptHigh.map(x => ({ t: x.t, buy: 1e6, sell: 2e6 })), funding: 0.0004, up: [], dn: [{ px: 95, usd: 4e6 }], price: 99.8 });
assert.strictEqual(TH.side, -1, 'swept high turns down');
assert.strictEqual(TH.target.px, 95, 'target is the cluster below');

// No sweep, no call.
assert.strictEqual(Engine.trap({ k: flat, oi: oiUp, cvd: cvdBuy, up: ups, dn: [], price: 101 }), null);
assert.strictEqual(Engine.trap({ k: flat.slice(0, 5) }), null);

// The entry ladder: three fills, the last two better, mirrored for a short.
{
  assert.deepStrictEqual(Engine.ladderFor({ side: 1, entry: 100, risk: 10 }), [100, 96, 92]);
  assert.deepStrictEqual(Engine.ladderFor({ side: -1, entry: 100, risk: 10 }), [100, 104, 108]);
  assert.deepStrictEqual(Engine.ladderFor({ side: 1, entry: 100, risk: 0 }), [100]);
}

// Call history: a call is scored at its own horizon against the candle that
// closes there, and a flat move is not a win.
{
  const h = 4 * 36e5;
  const series = [{ t: 0, c: 100 }, { t: h, c: 103 }, { t: 2 * h, c: 99 }, { t: 3 * h, c: 99 }];
  const sc = Engine.callScore({ calls: [
    { t: 0, side: 1, px: 100, horizonMs: h },
    { t: 0, side: -1, px: 100, horizonMs: h },
    { t: 2 * h, side: 1, px: 99, horizonMs: h },
    { t: 9 * h, side: 1, px: 99, horizonMs: h },
  ], series, horizonMs: h });
  assert.strictEqual(sc.n, 3, 'the call with no candle at its horizon is not scored');
  assert.strictEqual(sc.wins, 1, 'only the long into 103 wins');
  assert.ok(sc.avg < 0.02 && sc.avg > -0.03, 'average is the mean of the scored moves');
  assert.ok(!sc.scored[2].win, 'a flat close is not a win');
  assert.strictEqual(Engine.callScore({ calls: [], series }).n, 0);
}

// Wall trust: a big wall that has stood for a while scores higher than a small
// one that keeps coming back and is being eaten.
{
  const strong = Engine.wallTrust({ usd: 6e6, floor: 1e6, ageMs: 2 * 36e5, flickers: 1, eatenFrac: 0, distPct: 0.001 });
  const weak = Engine.wallTrust({ usd: 2.2e6, floor: 1e6, ageMs: 6e4, flickers: 3, eatenFrac: 0.6, distPct: 0.01 });
  assert.ok(strong.score > 70, 'a big steady wall is strong, got ' + strong.score);
  assert.strictEqual(strong.label, 'strong');
  assert.ok(weak.score < 40, 'a small flickering eaten wall is weak, got ' + weak.score);
  assert.strictEqual(weak.why, 'being eaten');
  const mid = Engine.wallTrust({ usd: 3.5e6, floor: 1e6, ageMs: 0, flickers: 1, eatenFrac: 0, distPct: 0 });
  assert.ok(mid.score >= 40 && mid.score < 70, 'a fresh mid-sized wall is watch, got ' + mid.score);
  assert.ok(Engine.wallTrust().score >= 0, 'no data still gives a number');
}

// A wall ahead: the big cluster just beyond the entry is what the filter skips.
{
  const now = 1e12, barMs = 144e5, atr = 100;
  const mk = (px, w, ago = 1) => ({ px, w, t0: now - ago * barMs, t1: null });
  const items = [mk(10010, 1), mk(10020, 1), mk(10030, 1), mk(10040, 1), mk(10050, 1), mk(10060, 50), mk(10070, 1), mk(10080, 1), mk(10090, 1), mk(10100, 1)];
  const w = Engine.wallAhead({ items, price: 10000, side: 1, atr, now, barMs });
  assert.deepStrictEqual([Math.round(w.px), Math.round(w.dist)], [10060, 60], 'the big cluster inside the reach is the wall');
  assert.strictEqual(Engine.wallAhead({ items, price: 10000, side: -1, atr, now, barMs }), null, 'a wall above is not in the way of a short');
  assert.strictEqual(Engine.wallAhead({ items: [mk(10060, 50, 30)], price: 10000, side: 1, atr, now, barMs }), null, 'a wall older than a day is gone');
  assert.strictEqual(Engine.wallAhead({ items: [mk(10130, 50)], price: 10000, side: 1, atr, now, barMs }), null, 'a wall past the reach is not in the way');
}

// One engine, not two. The page used to carry its own copy, and it drifted: the
// copy missed Engine.pull, runStyle threw, and the whole page showed "Can't
// reach the exchange" no matter which venue answered.
const fs = require('node:fs'), path = require('node:path');
const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
assert.ok(/<script src="engine\.js(\?[^"]*)?"><\/script>/.test(page), 'the page must load engine.js');
assert.ok(!/const Engine = \(\(\) => \{/.test(page), 'the page must not keep its own copy of the engine');
for (const m of page.matchAll(/Engine\.([A-Za-z_]+)/g))
  assert.ok(m[1] in Engine, 'index.html calls Engine.' + m[1] + ', which engine.js does not export');
console.log('engine.test.js: the page uses engine.js and every call it makes exists');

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

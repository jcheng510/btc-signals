const assert = require('node:assert');
const T = require('./trade.js');

const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join('');

// keccak256, against the published vectors.
assert.strictEqual(T.keccakHex(new Uint8Array()), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
assert.strictEqual(T.keccakHex(new TextEncoder().encode('abc')), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');

// An order action, encoded byte for byte the way the venue's own SDK encodes it,
// and the hash and EIP-712 digest that come out of it.
const action = {
  type: 'order',
  orders: [{ a: 0, b: true, p: '45000', s: '0.01', r: false, t: { limit: { tif: 'Ioc' } } }],
  grouping: 'na',
};
assert.strictEqual(hex(Uint8Array.from(T.pack(action))),
  '83a474797065a56f72646572a66f72646572739186a16100a162c3a170a53435303030a173a4302e3031a172c2a17481a56c696d697481a3746966a3496f63a867726f7570696e67a26e61');

const HASH = '0x18d134cbf7f89052f56b825fb8412981bb3af76d1cec5409116c3e8b7b18d350';
assert.strictEqual(T.actionHash(action, 1700000000000), HASH);
assert.strictEqual(T.typedDigest(HASH, false), '0x3a7b7f964e9f35afbb1b77179c2653c0db606384a59da0513634920f6e46cfe8');

// Mainnet and testnet sign different structs, or an order meant for one would
// work on the other.
assert.notStrictEqual(T.typedDigest(HASH, true), T.typedDigest(HASH, false));

// The nonce is part of the hash, so two identical orders never collide.
assert.notStrictEqual(T.actionHash(action, 1700000000000), T.actionHash(action, 1700000000001));

// Order shapes the venue expects.
assert.deepStrictEqual(T.limitOrder({ a: 3, buy: false, px: '44000', sz: '0.5' }),
  { a: 3, b: false, p: '44000', s: '0.5', r: false, t: { limit: { tif: 'Ioc' } } });
assert.deepStrictEqual(T.limitOrder({ a: 3, buy: true, px: '44000', sz: '0.5', reduce: true }).r, true);
assert.deepStrictEqual(T.triggerOrder({ a: 3, buy: true, triggerPx: '43000', sz: '0.5', tpsl: 'sl' }),
  { a: 3, b: true, p: '43000', s: '0.5', r: true, t: { trigger: { isMarket: true, triggerPx: '43000', tpsl: 'sl' } } });
assert.deepStrictEqual(T.orderAction([], 'normalTpsl'), { type: 'order', orders: [], grouping: 'normalTpsl' });
assert.deepStrictEqual(T.cancelAction([{ a: 0, o: 12 }]), { type: 'cancel', cancels: [{ a: 0, o: 12 }] });

// Prices: five significant figures, no trailing zeros, and no more decimals than
// the market's size precision allows.
assert.strictEqual(T.fmtPx(45123.456, 0), '45123');
assert.strictEqual(T.fmtPx(4512.3456, 0), '4512.3');
assert.strictEqual(T.fmtPx(44000, 5), '44000');
// A cheap market allows few decimals (6 - szDecimals), so the price rounds there
// first, then to five significant figures.
assert.strictEqual(T.fmtPx(0.12345678, 5), '0.1');
assert.strictEqual(T.fmtPx(0.12345678, 4), '0.12');
assert.throws(() => T.fmtPx(0, 0));
assert.strictEqual(T.fmtSz(0.012345678, 5), '0.01235');
assert.strictEqual(T.fmtSz(1, 5), '1');
assert.throws(() => T.fmtSz(0.0000001, 5));

// Sizing: 1% of a $10,000 account with a $500 stop is 0.2 BTC and $100 at risk.
const s = T.sizeFor({ equity: 10000, riskPct: 1, entry: 45000, stop: 44000 });
assert.ok(Math.abs(s.qty - 0.1) < 1e-9);
assert.ok(Math.abs(s.notional - 4500) < 1e-6);
assert.ok(Math.abs(s.maxLoss - 100) < 1e-9);
assert.throws(() => T.sizeFor({ equity: 10000, riskPct: 1, entry: 45000, stop: 45000 }));

// Caps.
assert.strictEqual(T.capCheck({ notional: 400, spentToday: 0, maxOrder: 500, maxDay: 1500 }).ok, true);
assert.strictEqual(T.capCheck({ notional: 600, spentToday: 0, maxOrder: 500, maxDay: 1500 }).ok, false);
assert.strictEqual(T.capCheck({ notional: 400, spentToday: 1200, maxOrder: 500, maxDay: 1500 }).ok, false);
assert.match(T.capCheck({ notional: 600, spentToday: 0, maxOrder: 500, maxDay: 1500 }).why, /over your \$500 limit/);

// What the panel reads off the venue.
const state = { marginSummary: { accountValue: '12345.6' }, assetPositions: [
  { position: { coin: 'ETH', szi: '1', entryPx: '3000', unrealizedPnl: '5' } },
  { position: { coin: 'BTC', szi: '-0.05', entryPx: '45100', unrealizedPnl: '-12.5' } },
] };
const p = T.btcPosition(state);
assert.strictEqual(p.szi, -0.05);
assert.strictEqual(p.entryPx, 45100);
assert.strictEqual(p.upnl, -12.5);
assert.strictEqual(p.accountValue, 12345.6);
assert.strictEqual(T.btcPosition({ marginSummary: { accountValue: '0' }, assetPositions: [] }).szi, 0);

console.log('trade.js: all checks passed');

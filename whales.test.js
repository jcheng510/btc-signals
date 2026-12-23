// Jade's rule vs the legacy burst, and the ways prints can lie:
// replays, splits, opposite flow, overlapping windows, mixed venues.
const { test } = require('node:test');
const assert = require('node:assert');
const WhaleCluster = require('./whales.js');

const M = 6e4, T0 = Date.parse('2026-12-22T20:00:00Z');
let seq = 0;
const print = (over) => ({ t: T0, usd: 1.2e6, buy: true, px: 100000, venue: 'OKX:BTC-USDT-SWAP', id: 'p' + (++seq), ...(over || {}) });
const feed = (d, list) => list.map(p => d.add(p));

test('3 buys each >= $1M in the window fire once, with provenance', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M });
  const r = feed(d, [print(), print({ t: T0 + 2 * M, usd: 2e6 }), print({ t: T0 + 5 * M, venue: 'BN-BTCUSDT' })]);
  assert.equal(r[0].trigger, null);
  assert.equal(r[1].counter.buy.n, 2);
  const tr = r[2].trigger;
  assert.ok(tr, 'third print fires');
  assert.equal(tr.side, 'buy');
  assert.equal(tr.n, 3);
  assert.equal(tr.usd, 4.4e6);
  assert.equal(tr.spanMs, 5 * M);
  assert.deepEqual(tr.venues.sort(), ['BN-BTCUSDT', 'OKX:BTC-USDT-SWAP']);
  assert.equal(r[2].counter.buy.n, 0, 'counter resets after firing');
});

test('sum >= $1M is not enough: each print must clear $1M', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M });
  const r = feed(d, [print({ usd: 6e5 }), print({ t: T0 + M, usd: 6e5 }), print({ t: T0 + 2 * M, usd: 6e5 })]);
  assert.ok(r.every(x => !x.trigger));
  assert.equal(r[2].counter.buy.n, 0);
  // ...but the legacy variant does fire on exactly that flow.
  const legacy = WhaleCluster.createDetector(WhaleCluster.LEGACY);
  const lr = feed(legacy, [print({ usd: 4e5 }), print({ t: T0 + 1e4, usd: 4e5 }), print({ t: T0 + 2e4, usd: 4e5 })]);
  assert.ok(lr[2].trigger, 'legacy burst: 3x$400k in 60s');
  assert.equal(lr[2].trigger.variant, 'legacy-burst');
});

test('split prints below $1M never assemble into a whale', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M });
  const splits = Array.from({ length: 12 }, (_, i) => print({ t: T0 + i * 1000, usd: 3e5 }));
  assert.ok(feed(d, splits).every(x => !x.trigger));
});

test('replayed prints dedupe by venue+id; same id on another venue counts', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M });
  const a = print({ id: 'same' });
  const r = feed(d, [a, { ...a }, print({ t: T0 + M, id: 'same', venue: 'BN-BTCUSDT' }), print({ t: T0 + 2 * M })]);
  assert.equal(r[1].accepted, false);
  assert.equal(r[1].reason, 'duplicate');
  assert.ok(r[3].trigger, 'OKX + Binance + one more = 3 distinct prints');
});

test('window boundary is inclusive, then prints expire', () => {
  const d = WhaleCluster.createDetector({ windowMs: 5 * M });
  const r = feed(d, [print(), print({ t: T0 + 5 * M }), print({ t: T0 + 5 * M + 1 })]);
  assert.equal(r[1].counter.buy.n, 2, 'print exactly one window old still counts');
  assert.equal(r[2].trigger, null, 'first print expired 1ms later');
  assert.equal(r[2].counter.buy.n, 2);
});

test('opposite direction does not count, and can veto when netting is on', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M });
  const r = feed(d, [print(), print({ t: T0 + M, buy: false }), print({ t: T0 + 2 * M })]);
  assert.ok(r.every(x => !x.trigger));
  assert.equal(r[2].counter.buy.n, 2);
  assert.equal(r[2].counter.sell.n, 1);

  const net = WhaleCluster.createDetector({ windowMs: 15 * M, netOpposite: true });
  const nr = feed(net, [
    print({ usd: 1e6 }), print({ t: T0 + M, buy: false, usd: 2.5e6 }),
    print({ t: T0 + 2 * M, usd: 1e6 }), print({ t: T0 + 3 * M, usd: 1e6 }),
  ]);
  assert.equal(nr[3].trigger, null, 'net flow is only $0.5M: no signal');
  const more = net.add(print({ t: T0 + 4 * M, usd: 3e6 }));
  assert.ok(more.trigger, 'once net flow clears 3x$1M it fires');
  assert.ok(more.trigger.netUsd >= 3e6);
});

test('cooldown stops overlapping re-triggers on the same flow', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M, cooldownMs: 15 * M });
  const flow = Array.from({ length: 6 }, (_, i) => print({ t: T0 + i * M }));
  const r = feed(d, flow);
  assert.equal(r.filter(x => x.trigger).length, 1, 'six prints, one signal');
  const later = feed(d, [0, 1, 2].map(i => print({ t: T0 + 20 * M + i * M })));
  assert.ok(later[2].trigger, 'a fresh cluster after cooldown fires again');
});

test('per-venue mode keeps unlike books apart; pooled mode joins them', () => {
  const prints = [
    print({ venue: 'OKX:BTC-USDT-SWAP' }),
    print({ t: T0 + M, venue: 'OKX:BTC-USD-SWAP' }),
    print({ t: T0 + 2 * M, venue: 'BN-BTCUSDT' }),
  ];
  const perVenue = WhaleCluster.createDetector({ windowMs: 15 * M, mode: 'per-venue' });
  assert.ok(feed(perVenue, prints).every(x => !x.trigger));
  const pooled = WhaleCluster.createDetector({ windowMs: 15 * M, mode: 'pooled' });
  assert.ok(feed(pooled, prints)[2].trigger);
});

test('sells fire symmetrically and batch detection matches streaming', () => {
  const prints = [0, 1, 2].map(i => print({ t: T0 + i * M, buy: false, usd: 1.5e6 }));
  const triggers = WhaleCluster.detectClusters(prints, { windowMs: 15 * M });
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].side, 'sell');
  assert.equal(triggers[0].usd, 4.5e6);
});

test('invalid and id-less prints are handled without double counting', () => {
  const d = WhaleCluster.createDetector({ windowMs: 15 * M });
  assert.equal(d.add(null).accepted, false);
  assert.equal(d.add({ t: T0, usd: 2e6 }).accepted, false, 'no direction, no count');
  const bare = { t: T0, usd: 2e6, buy: true, px: 100000, venue: 'BN-BTCUSDT' };
  assert.equal(d.add(bare).accepted, true);
  assert.equal(d.add({ ...bare }).reason, 'duplicate');
});

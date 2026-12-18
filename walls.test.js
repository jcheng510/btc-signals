// Wall activity is compiled from the page's own source, so the line the panel
// shows cannot drift from what is tested here.
const { test } = require('node:test');
const fs = require('fs');
const assert = require('assert');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');

function grab(name) {
  const at = html.indexOf('function ' + name + '(');
  assert.ok(at > 0, name + ' is missing from index.html');
  let depth = 0;
  const i = html.indexOf(') {', at) + 2;
  for (let j = i; j < html.length; j++) {
    if (html[j] === '{') depth++;
    else if (html[j] === '}' && --depth === 0) return html.slice(at, j + 1);
  }
  throw new Error(name + ' never closes');
}
const load = () => {
  const WEV = [];
  const src = ['const WALL_MIN = 1e6;', grab('wallSummary'), grab('wallRead'), grab('seedWallEvents')].join('\n');
  return { WEV, ...new Function('WEV', src + '\nreturn { wallSummary, wallRead, seedWallEvents };')(WEV) };
};
const M = 6e4;

test('an hour of walls is one summary, and older events drop out', () => {
  const { wallSummary } = load();
  const now = Date.parse('2026-12-18T20:00:00Z');
  const s = wallSummary([
    { t: now - 5 * M, kind: 'placed', px: 100, usd: 6e6, side: 'sell', gap: 0.004 },
    { t: now - 4 * M, kind: 'pulled', px: 100, usd: 6e6, side: 'sell', gap: 0.001 },
    { t: now - 3 * M, kind: 'pulled', px: 90, usd: 8e6, side: 'buy', gap: 0.01 },
    { t: now - 2 * 36e5, kind: 'placed', px: 70, usd: 5e6, side: 'buy', gap: 0.001 }
  ], now);
  assert.equal(s.placed, 1);
  assert.equal(s.pulled, 2);
  assert.equal(s.placedUsd, 6e6);
  assert.equal(s.pulledUsd, 14e6);
  assert.equal(s.eatenSell, 1, 'the wall that went with price on it was eaten');
  assert.equal(s.pulledBuy, 1, 'the one that went from 1% away was pulled');
});

test('an eaten wall leans the read, a tie says so, a pull says nothing tested', () => {
  const { wallRead } = load();
  assert.match(wallRead({ eatenSell: 2, eatenBuy: 0 }), /keeps going up/);
  assert.match(wallRead({ eatenSell: 0, eatenBuy: 1 }), /keeps going down/);
  assert.match(wallRead({ eatenSell: 1, eatenBuy: 1 }), /no lean/);
  assert.match(wallRead({ pulledSell: 3, pulledBuy: 0 }), /nothing above/);
  assert.equal(wallRead({ placed: 4, pulled: 1, pulledBuy: 0, pulledSell: 0 }), '');
});

test('a fresh tab rebuilds the hour from the recorded snapshots', () => {
  const { WEV, seedWallEvents } = load();
  const now = Date.now();
  seedWallEvents([
    { t: now - 36e5, px: 100, bids: [{ px: 90, usd: 7e6 }], asks: [] },
    { t: now - 30e5, px: 100, bids: [{ px: 90, usd: 7e6 }], asks: [{ px: 110, usd: 9e6 }] },
    { t: now - 24e5, px: 100, bids: [], asks: [{ px: 110, usd: 9e6 }] }
  ]);
  assert.deepEqual(WEV.map(e => e.kind + ' ' + e.side), ['placed sell', 'pulled buy']);
  assert.equal(WEV[0].usd, 9e6);
});

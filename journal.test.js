const assert = require('node:assert');
const J = require('./journal.js');

// Amounts as people write them.
assert.strictEqual(J.amount('250'), 250);
assert.strictEqual(J.amount('$1,250'), 1250);
assert.strictEqual(J.amount('\u2212$850'), -850);
assert.strictEqual(J.amount('(850)'), -850);
assert.strictEqual(J.amount(' 300 '), 300);
assert.strictEqual(J.amount(-12.5), -12.5);
assert.strictEqual(J.amount(''), null);
assert.strictEqual(J.amount('abc'), null);
assert.strictEqual(J.amount(null), null);

// A day comes back as text, as a Sheets date, or as the raw chart value.
assert.strictEqual(J.day('2026-12-18'), '2026-12-18');
assert.strictEqual(J.day("'2026-12-18"), '2026-12-18');
assert.strictEqual(J.day('Date(2026,11,18)'), '2026-12-18');
assert.strictEqual(J.day('12/18/2026'), '2026-12-18');
assert.strictEqual(J.day('1/2/2026'), '2026-01-02');
assert.strictEqual(J.day(''), '');
assert.strictEqual(J.day(null), '');

// The "App entries" tab: a header row, real rows, and junk to ignore.
assert.deepStrictEqual(
  J.fromTab([['Date', 'P&L', 'Id', 'Added'], ['2026-12-18', -420, 'abc', 'x'], ['12/19/2026', '$75', '', ''], ['', '', '', '']]),
  [{ id: 'abc', d: '2026-12-18', pnl: -420 }, { id: '2026-12-19|75', d: '2026-12-19', pnl: 75 }]);

// A saved copy reads back, in either shape, and keeps the fields older entries had.
const saved = J.pack([{ id: 'a1', d: '2026-12-18', pnl: 1250, side: 'long', entry: 44000, size: 0.5, note: 'breakout' }], new Date('2026-12-18T09:00:00Z'));
assert.strictEqual(saved.app, 'btc-signals');
assert.strictEqual(saved.v, 1);
assert.strictEqual(saved.savedAt, '2026-12-18T09:00:00.000Z');

const back = J.parse(JSON.stringify(saved));
assert.strictEqual(back.trades.length, 1);
assert.deepStrictEqual(back.trades[0], { id: 'a1', d: '2026-12-18', pnl: 1250, side: 'long', entry: 44000, size: 0.5, note: 'breakout' });
assert.strictEqual(back.skipped, 0);

const bare = J.parse(JSON.stringify([{ d: '2026-12-18', pnl: '$1,250' }]));
assert.strictEqual(bare.trades.length, 1);
assert.strictEqual(bare.trades[0].pnl, 1250);
assert.strictEqual(bare.trades[0].id, '2026-12-18|1250|0');

// Rows that are not trades are left out, not fatal.
const mixed = J.parse(JSON.stringify({ trades: [
  { d: '2026-12-18', pnl: 10 },
  { d: '18/12/2026', pnl: 10 },
  { d: '2026-12-18' },
  null,
] }));
assert.strictEqual(mixed.trades.length, 1);
assert.strictEqual(mixed.skipped, 3);

assert.throws(() => J.parse('not json'), /not a saved journal/);
assert.throws(() => J.parse('{"rows":[]}'), /not a saved journal/);

// Loading the same copy twice adds nothing.
const one = [{ id: 'a', d: '2026-12-18', pnl: 100 }];
const twice = J.merge(one, J.parse(JSON.stringify(one)).trades);
assert.strictEqual(twice.added, 0);
assert.strictEqual(twice.trades.length, 1);

// A copy made on another device has different ids but the same trades.
const other = [{ id: 'z9', d: '2026-12-18', pnl: 100 }];
assert.strictEqual(J.merge(one, other).added, 0);

// A real second trade for the same amount on the same day is still added.
const two = [{ id: 'a', d: '2026-12-18', pnl: 100 }, { id: 'b', d: '2026-12-18', pnl: 100 }];
const grown = J.merge(one, two);
assert.strictEqual(grown.added, 1);
assert.strictEqual(grown.trades.length, 2);

// New days and amounts come in, in the order the file had them.
const fresh = J.merge(one, [{ id: 'n1', d: '2026-12-19', pnl: -40 }, { id: 'n2', d: '2026-12-20', pnl: 75 }]);
assert.strictEqual(fresh.added, 2);
assert.deepStrictEqual(fresh.trades.map(t => t.d), ['2026-12-18', '2026-12-19', '2026-12-20']);

// A trade deleted in the app stays deleted when the sheet is read again.
const sheetRows = [
  { id: 'a', d: '2026-12-18', pnl: 100 },
  { id: 'b', d: '2026-12-18', pnl: 100 },
  { id: 'c', d: '2026-12-19', pnl: -40 },
];
assert.deepStrictEqual(J.without(sheetRows, []).map(t => t.id), ['a', 'b', 'c']);
assert.deepStrictEqual(J.without(sheetRows, [{ d: '2026-12-18', pnl: 100 }]).map(t => t.id), ['b', 'c']);
assert.deepStrictEqual(J.without(sheetRows, [{ d: '2026-12-18', pnl: 100, n: 2 }]).map(t => t.id), ['c']);
assert.deepStrictEqual(J.without(sheetRows, [{ d: '2026-12-18', pnl: 999 }]).map(t => t.id), ['a', 'b', 'c']);

console.log('journal.test.js: all checks passed');

// Tests the stop-run check that ships inside index.html. The function is pulled
// out of the page's own source, so this cannot drift from what runs.
const fs = require('fs');
const assert = require('assert');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');

function grab(name) {
  const at = html.indexOf('function ' + name + '(');
  assert.ok(at > 0, name + ' is missing from index.html');
  let depth = 0, i = html.indexOf('{', at);
  for (let j = i; j < html.length; j++) {
    if (html[j] === '{') depth++;
    else if (html[j] === '}' && --depth === 0) return html.slice(at, j + 1);
  }
  throw new Error(name + ' never closes');
}
const sweepAt = new Function(grab('sweepAt') + '; return sweepAt;')();

const bar = (o, h, l, c, t = 0) => ({ o, h, l, c, t, v: 1 });
const flat = (n, px = 100) => Array.from({ length: n }, (_, i) => bar(px, px + 0.5, px - 0.5, px, i));

// A poke past the high that closes back inside is a failed breakout.
{
  const k = flat(20).concat([bar(100, 102, 99.8, 100.2)]);
  const sw = sweepAt(k, 20, 1);
  assert.deepStrictEqual([sw.side, sw.level], [1, 102]);
}

// The same bar closing near its high is a breakout, not a stop run.
assert.strictEqual(sweepAt(flat(20).concat([bar(100, 102, 99.8, 101.9)]), 20, 1), null);

// A poke smaller than a tenth of a swing is noise.
assert.strictEqual(sweepAt(flat(20).concat([bar(100, 100.6, 99.9, 100.1)]), 20, 1), null);

// A bar smaller than 0.4 swings cannot be a stop run however it closes.
assert.strictEqual(sweepAt(flat(20).concat([bar(100, 100.3, 99.9, 99.95)]), 20, 1), null);

// Downside: a wick under the low that closes back above it.
{
  const k = flat(20).concat([bar(100, 100.2, 98, 99.8)]);
  const sw = sweepAt(k, 20, 1);
  assert.deepStrictEqual([sw.side, sw.level], [-1, 98]);
}

// Not enough history to know the swing, and an index past the end.
assert.strictEqual(sweepAt(flat(10).concat([bar(100, 102, 99, 100)]), 10, 1), null);
assert.strictEqual(sweepAt(flat(20), 20, 1), null);
assert.strictEqual(sweepAt(flat(20), 19, 0), null);

console.log('sweep.test.js: all checks passed');

// Fresh positions are drawn on the chart, not written on it. The geometry is
// compiled from the page's own source, so what is tested here is what draws.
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
const freshMarkGeom = new Function(grab('freshMarkGeom') + '; return freshMarkGeom;')();

// The two positions from 2026-12-26: $74,771 of longs opened at 49,424 and
// $38,656 of shorts at 49,421, both at the 25x tier.
const LONG = { usd: 74771, px: 49424, liq: 49424 * (1 - 1 / 25) };
const SHORT = { usd: 38656, px: 49421, liq: 49421 * (1 + 1 / 25) };
const MAX = Math.max(LONG.usd, SHORT.usd);

test('liquidation prices land where the 25x tier puts them', () => {
  assert.strictEqual(Math.round(LONG.liq), 47447);
  assert.strictEqual(Math.round(SHORT.liq), 51398);
});

test('the bigger position fills its band harder', () => {
  const l = freshMarkGeom(LONG, 25, MAX), s = freshMarkGeom(SHORT, 25, MAX);
  assert.strictEqual(l.f, 1);
  assert.ok(s.f < l.f && s.f > 0.4, 'short share is about half: ' + s.f);
  assert.ok(l.zoneAlpha > s.zoneAlpha, 'long band must be the stronger fill');
  assert.ok(l.zoneAlpha <= 0.14 && s.zoneAlpha >= 0.05, 'alphas stay in the drawn range');
});

test('danger glow scales with the leverage tier', () => {
  assert.strictEqual(freshMarkGeom(LONG, 25, MAX).glow, 12);
  assert.ok(freshMarkGeom(LONG, 50, MAX).glow > freshMarkGeom(LONG, 25, MAX).glow);
  assert.ok(freshMarkGeom(LONG, 10, MAX).glow < freshMarkGeom(LONG, 25, MAX).glow);
});

test('entry to liquidation distance reads off the geometry', () => {
  assert.ok(Math.abs(freshMarkGeom(LONG, 25, MAX).distPct - 4) < 0.01);
  assert.ok(Math.abs(freshMarkGeom(SHORT, 25, MAX).distPct - 4) < 0.01);
});

test('bad positions draw nothing', () => {
  assert.strictEqual(freshMarkGeom(null, 25, MAX), null);
  assert.strictEqual(freshMarkGeom({ usd: 0, px: 1, liq: 1 }, 25, MAX), null);
  assert.strictEqual(freshMarkGeom({ usd: 5, px: 0, liq: 1 }, 25, MAX), null);
});

test('the chart draws the markers and writes no position text on it', () => {
  assert.ok(html.includes('freshMark(FR.long, true)'), 'long marker is drawn');
  assert.ok(html.includes('freshMark(FR.short, false)'), 'short marker is drawn');
  assert.ok(html.includes("setLineDash([5, 4])"), 'liquidation line is dashed');
  assert.ok(!html.includes('New longs in the last minute</b>'), 'the old text line is gone');
  assert.ok(html.includes('class="frtrack"') || html.includes("class=\"frtrack\"") || html.includes('frtrack'), 'visual tracks replace the text line');
  assert.ok(html.includes('New longs liquidate here'), 'numbers live in the hover box');
});

// Positioning, 2026-12-26 snapshot of the liquidation map: longs $70.8M with
// $6.6M under water, shorts $462.0M with $16.6M under. The bars under the
// chart must make "shorts are bigger and winning" readable without words.
const posBarGeom = new Function(grab('posBarGeom') + '; return posBarGeom;')();
const UW = {
  long: { usd: 70800000, under: 6600000, pct: 6600000 / 70800000 },
  short: { usd: 462000000, under: 16600000, pct: 16600000 / 462000000 },
};

test('positioning totals are the two sides as pasted', () => {
  const g = posBarGeom(UW);
  assert.strictEqual(g.long.total, 70800000);
  assert.strictEqual(g.short.total, 462000000);
  assert.strictEqual(g.long.profit, 64200000);
  assert.strictEqual(g.short.profit, 445400000);
});

test('in-profit shares round to the pasted 91 and 96', () => {
  const g = posBarGeom(UW);
  assert.strictEqual(Math.round(g.long.profitPct * 100), 91);
  assert.strictEqual(Math.round(g.short.profitPct * 100), 96);
  assert.strictEqual(Math.round(g.long.underPct * 100), 9);
  assert.strictEqual(Math.round(g.short.underPct * 100), 4);
});

test('the short bar runs about six and a half times the long bar', () => {
  const g = posBarGeom(UW);
  assert.ok(Math.abs(g.ratio - 6.525) < 0.01, 'ratio ' + g.ratio);
  assert.strictEqual(g.short.lenFrac, 1);
  assert.ok(Math.abs(g.long.lenFrac - 1 / 6.525) < 0.001, 'long lenFrac ' + g.long.lenFrac);
  assert.strictEqual(g.dominant, 'short');
});

test('positioning geometry is null-safe', () => {
  assert.strictEqual(posBarGeom(null), null);
  assert.strictEqual(posBarGeom({}), null);
  assert.strictEqual(posBarGeom({ long: { usd: 0, under: 0 }, short: { usd: 0, under: 0 } }), null);
  const one = posBarGeom({ long: { usd: 100, under: 250 } });
  assert.strictEqual(one.long.under, 100, 'under water is clamped to the total');
  assert.strictEqual(one.ratio, null);
  assert.strictEqual(one.dominant, 'long');
});

test('the chart legend draws bars, not the in-profit sentence', () => {
  assert.ok(html.includes("bar(g.long, '▲', '#3ddc97', 'Longs', 'long')"), 'long bar is drawn green');
  assert.ok(html.includes("bar(g.short, '▼', '#ff6b8a', 'Shorts', 'short')"), 'short bar is drawn rose');
  assert.ok(html.includes('class="posbar'), 'bars carry the posbar class');
  assert.ok(!html.includes("' in profit (' + usd(o.usd - o.under)"), 'the old text row is gone');
  assert.ok(html.includes('title='), 'the $ split lives in the title');
});

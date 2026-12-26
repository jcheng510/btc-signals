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

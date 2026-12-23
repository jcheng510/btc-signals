const { test } = require('node:test');
const assert = require('node:assert');
const WhaleSound = require('./whale-sound.js');

function fake() {
  const tones = [];
  class AC {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createOscillator() { const o = { frequency: {}, connect() {}, start(t) { tones.push([o.frequency.value, t]); }, stop() {} }; return o; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  }
  let t = 1e12; const mem = {};
  const s = WhaleSound.create({ AudioContext: AC, now: () => t,
    store: { get: (k, d) => k in mem ? mem[k] : d, set: (k, v) => { mem[k] = v; } } });
  return { s, tones, tick: ms => { t += ms; }, mem };
}

test('buy rises, sell falls, cluster triples', () => {
  const { s, tones, tick } = fake();
  assert.equal(s.play('buy', 2e6), true);
  assert.deepEqual(tones.map(x => x[0]), [880, 1318.5]);
  tick(4000); tones.length = 0;
  assert.equal(s.play('sell', 2e6), true);
  assert.deepEqual(tones.map(x => x[0]), [659.3, 440]);
  tick(4000); tones.length = 0;
  assert.equal(s.play('buy', 5e6, true), true);
  assert.equal(tones.length, 6);
});
test('cooldown, toggle persists, old/seen prints never replay', () => {
  const { s, tick, mem } = fake();
  assert.equal(s.play('buy', 1e6), true);
  assert.equal(s.play('buy', 1e6), false);          // 3s cooldown
  s.seed(['a:1']);
  assert.equal(s.fresh('a:1', Date.now()), false);  // stored print
  assert.equal(s.fresh('a:2', 0), false);           // stale print
  assert.equal(s.fresh('a:3', 1e12), true);
  assert.equal(s.fresh('a:3', 1e12), false);        // duplicate
  s.setEnabled(false); tick(4000);
  assert.equal(s.play('buy', 1e6), false);
  assert.equal(mem[WhaleSound.KEY], false);
});

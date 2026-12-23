// Whale buy/sell chimes (WebAudio, no audio files).
// Buy = rising chime, sell = falling chime, 3-whale cluster = triple chime.
// Browsers block audio until a user gesture, so the first tap/keypress
// anywhere unlocks it. Old/stored prints are seeded as seen and never replay.
const WhaleSound = (() => {
  const KEY = 'btcsig.whaleSound';
  const TONES = { buy: [880, 1318.5], sell: [659.3, 440] };

  function create(opts) {
    const o = opts || {};
    const store = o.store || null;              // {get(k,d),set(k,v)} like index.html
    const now = o.now || (() => Date.now());
    const AC = o.AudioContext || (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext));
    let ctx = null, unlocked = false;
    let enabled = store ? store.get(KEY, true) !== false : true;
    let lastPlay = 0;
    const seen = new Set();

    function unlock() {
      if (!AC) return false;
      if (!ctx) { try { ctx = new AC(); } catch { return false; } }
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      unlocked = ctx.state !== 'suspended' || !!ctx.resume;
      return unlocked;
    }
    function tone(freq, at, dur, vol) {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(at); osc.stop(at + dur + 0.05);
    }
    // usd scales volume: $1M quiet-ish, $10M+ full. Cluster = 3 repeats.
    function play(side, usd, cluster) {
      if (!enabled || !unlock() || !ctx) return false;
      const t = now();
      if (!cluster && t - lastPlay < 3000) return false;   // no chime spam
      lastPlay = t;
      const vol = Math.min(0.5, 0.15 + 0.12 * Math.log10(Math.max(1, (usd || 1e6) / 1e6)));
      const [a, b] = TONES[side === 'sell' ? 'sell' : 'buy'];
      const start = ctx.currentTime + 0.01, reps = cluster ? 3 : 1;
      for (let i = 0; i < reps; i++) {
        tone(a, start + i * 0.36, 0.22, vol);
        tone(b, start + i * 0.36 + 0.16, 0.3, vol);
      }
      return true;
    }
    // Gate for live prints: fresh + unseen only. Seed stored ids at load.
    function fresh(id, ts) {
      if (id != null) { if (seen.has(id)) return false; seen.add(id); }
      return ts == null || now() - ts < 60e3;
    }
    function seed(ids) { for (const id of ids || []) if (id != null) seen.add(id); }
    function setEnabled(v) { enabled = !!v; if (store) store.set(KEY, enabled); if (enabled) unlock(); return enabled; }
    return { play, unlock, fresh, seed, setEnabled,
             get enabled() { return enabled; }, get unlocked() { return unlocked; } };
  }
  return { create, TONES, KEY };
})();

if (typeof module !== 'undefined') module.exports = WhaleSound;

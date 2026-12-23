// Whale-cluster detection, shared by the page, tests and the study script.
//
// Jade's rule: 3 whale trades in the SAME direction, EACH at least $1M,
// inside one rolling window. That is stricter than the legacy burst in
// index.html (>=3 prints of >=$100k summing to >=$1M in 60s), which is kept
// here as a named variant so the two can be compared in the study instead
// of argued about.
//
// This module is pure: prints in, counter/trigger out. It does not fetch,
// store, alert or touch the score. Until the window study is run
// out-of-sample, a cluster is context, not a weighted signal.
//
// A print is { t, usd, buy|side, px, venue, id|tradeId }:
//   t      epoch ms
//   usd    notional in USD (already converted by the caller, per venue)
//   buy    true for aggressor buy, false for aggressor sell
//          (or side: 'buy' | 'sell')
//   px     price at the print
//   venue  e.g. 'OKX:BTC-USDT-SWAP', 'OKX:BTC-USD-SWAP', 'BN-BTCUSDT'
//   id     venue trade id; dedupe is venue+id, so a replayed socket
//          message can never count twice. Prints without an id fall back
//          to venue+t+usd+px+side, which treats an exact re-send as a
//          duplicate and distinct split prints (different ids, or
//          different sizes/times) as distinct.

const WhaleCluster = (() => {
  const DEFAULTS = {
    variant: 'jade-3x1m',
    thresholdUsd: 1e6,   // EACH print must clear this
    count: 3,            // same-direction prints needed
    windowMs: 15 * 6e4,  // provisional; scripts/whale-study.mjs picks this
    mode: 'pooled',      // 'pooled' across venues | 'per-venue'
    cooldownMs: null,    // null = one window; no overlapping re-triggers
    netOpposite: false,  // true: opposite whale flow must not cancel the sum
  };

  const LEGACY = {
    variant: 'legacy-burst',
    thresholdUsd: 1e5,   // each print >= $100k ...
    sumUsd: 1e6,         // ... summing to >= $1M ...
    count: 3,            // ... across >= 3 prints ...
    windowMs: 6e4,       // ... in 60s (the old index.html rule)
    mode: 'pooled',
    cooldownMs: 6e4,
    netOpposite: false,
  };

  function normalize(p) {
    if (!p || !(p.t > 0) || !(p.usd > 0)) return null;
    const buy = typeof p.buy === 'boolean' ? p.buy
      : p.side === 'buy' ? true : p.side === 'sell' ? false : null;
    if (buy === null) return null;
    const venue = String(p.venue || p.instId || 'unknown');
    const rawId = p.id != null ? p.id : p.tradeId;
    const id = rawId != null && rawId !== ''
      ? venue + ':' + rawId
      : [venue, p.t, p.usd, p.px || 0, buy ? 'b' : 's'].join(':');
    return { t: +p.t, usd: +p.usd, buy, px: +p.px || 0, venue, id };
  }

  function createDetector(opts) {
    const cfg = { ...DEFAULTS, ...(opts || {}) };
    if (cfg.cooldownMs == null) cfg.cooldownMs = cfg.windowMs;
    const seen = new Set();       // dedupe keys, venue+id
    let prints = [];              // qualifying prints, time-sorted
    const coolUntil = new Map();  // directionKey -> epoch ms
    let lastT = 0;

    const keyOf = x => (cfg.mode === 'per-venue' ? x.venue : '*') + (x.buy ? ':buy' : ':sell');
    const inWindow = (x, now) => x.t <= now && now - x.t <= cfg.windowMs;

    function counter(now) {
      const at = now == null ? lastT : now;
      const groups = {};
      for (const x of prints) {
        if (!inWindow(x, at)) continue;
        const k = keyOf(x);
        const g = groups[k] || (groups[k] = { buy: x.buy, venue: cfg.mode === 'per-venue' ? x.venue : '*', n: 0, usd: 0 });
        g.n++; g.usd += x.usd;
      }
      const best = buy => Object.values(groups).filter(g => g.buy === buy)
        .sort((a, b) => b.n - a.n || b.usd - a.usd)[0] || { buy, venue: '*', n: 0, usd: 0 };
      return { buy: best(true), sell: best(false), groups, need: cfg.count, windowMs: cfg.windowMs, thresholdUsd: cfg.thresholdUsd };
    }

    function add(raw) {
      const x = normalize(raw);
      if (!x) return { accepted: false, reason: 'invalid', trigger: null, counter: counter() };
      if (seen.has(x.id)) return { accepted: false, reason: 'duplicate', trigger: null, counter: counter(x.t) };
      seen.add(x.id);
      lastT = Math.max(lastT, x.t);
      if (x.usd < cfg.thresholdUsd) return { accepted: false, reason: 'below-threshold', trigger: null, counter: counter(x.t) };

      prints.push(x);
      prints.sort((a, b) => a.t - b.t);
      prints = prints.filter(p => x.t - p.t <= cfg.windowMs);

      const k = keyOf(x);
      const same = prints.filter(p => keyOf(p) === k && inWindow(p, x.t));
      const sum = same.reduce((s, p) => s + p.usd, 0);
      const opposite = prints.filter(p => p.buy !== x.buy && inWindow(p, x.t) &&
        (cfg.mode !== 'per-venue' || p.venue === x.venue));
      const oppositeUsd = opposite.reduce((s, p) => s + p.usd, 0);
      const sumOk = cfg.sumUsd ? sum >= cfg.sumUsd : true;
      const netOk = !cfg.netOpposite || sum - oppositeUsd >= cfg.thresholdUsd * cfg.count;
      let trigger = null;

      if (same.length >= cfg.count && sumOk && netOk && x.t >= (coolUntil.get(k) || 0)) {
        const used = same.slice(-Math.max(cfg.count, same.length));
        trigger = {
          variant: cfg.variant, t: x.t, buy: x.buy, side: x.buy ? 'buy' : 'sell',
          n: used.length, usd: used.reduce((s, p) => s + p.usd, 0),
          netUsd: sum - oppositeUsd, oppositeUsd,
          spanMs: x.t - used[0].t, windowMs: cfg.windowMs, thresholdUsd: cfg.thresholdUsd,
          venues: [...new Set(used.map(p => p.venue))],
          fromPx: used[0].px, px: x.px,
          prints: used.map(p => ({ t: p.t, usd: p.usd, px: p.px, venue: p.venue, id: p.id })),
        };
        // Non-overlapping: the prints that fired are spent, and the same
        // direction/key cannot re-fire until the cooldown passes.
        const spent = new Set(used.map(p => p.id));
        prints = prints.filter(p => !spent.has(p.id));
        coolUntil.set(k, x.t + cfg.cooldownMs);
      }
      return { accepted: true, trigger, counter: counter(x.t) };
    }

    return { add, counter, config: { ...cfg } };
  }

  // Batch form for the study: replay prints in time order, collect triggers.
  function detectClusters(prints, opts) {
    const d = createDetector(opts);
    const out = [];
    for (const p of [...(prints || [])].sort((a, b) => a.t - b.t)) {
      const r = d.add(p);
      if (r.trigger) out.push(r.trigger);
    }
    return out;
  }

  return { createDetector, detectClusters, normalize, DEFAULTS, LEGACY };
})();

if (typeof module !== 'undefined') module.exports = WhaleCluster;

// Walls come and go. A level that is pulled and put back three times is usually
// a spoof, not support, so the study counts appearances and then asks what price
// did next.
export function midPx(bids = [], asks = []) {
  const b = Number(bids[0]?.px), a = Number(asks[0]?.px);
  return b && a ? (b + a) / 2 : b || a || 0;
}

// Biggest order within `within` of the mid, each side, in dollars.
export function topWalls({ bids = [], asks = [] }, { ctVal = 1, within = 0.01 } = {}) {
  const mid = midPx(bids, asks);
  if (!mid) return { mid: 0, bid: null, ask: null };
  // A wall is the biggest order on the side, and only counts if it stands out
  // from the rest of the book. OKX levels are mostly ~0.2 contracts.
  const pick = list => {
    const near = list.filter(x => x.px > 0 && Math.abs(x.px - mid) / mid <= within);
    if (!near.length) return null;
    const sizes = near.map(x => x.sz).sort((a, b) => a - b);
    const med = sizes[sizes.length >> 1] || 0;
    const best = near.reduce((a, b) => (b.sz > a.sz ? b : a));
    if (med > 0 && best.sz < med * 20) return null;
    return { px: best.px, usd: best.px * best.sz * ctVal };
  };
  return { mid, bid: pick(bids), ask: pick(asks) };
}

export const level = px => Math.round(px / 10) * 10;

// rows: [{ t, px, bid: {px, usd}, ask: {px, usd} }] in time order.
// Returns Map(level -> { n: appearances, on: present now, last }).
export function flicker(rows = []) {
  const seen = new Map();
  let prev = new Set();
  for (const r of rows) {
    const now = new Set([r.bid, r.ask].filter(w => w && w.px).map(w => level(w.px)));
    for (const px of now) {
      const f = seen.get(px) || { n: 0, on: false, last: 0 };
      if (!f.on) f.n++;
      f.on = true; f.last = r.t;
      seen.set(px, f);
    }
    for (const px of prev) if (!now.has(px)) { const f = seen.get(px); if (f) f.on = false; }
    prev = now;
  }
  return seen;
}

// For every pull, the move over the next hour, four hours and a day, split by
// how many times that level had already come back (1 = first pull, 3+ = noise).
export function study(rows = [], candles = [], { horizons = [1, 4, 24] } = {}) {
  const out = {};
  const bucket = n => (n >= 3 ? '3+' : String(n));
  for (const h of horizons) out[h] = {};
  const closeAt = new Map(candles.map(c => [c.t, c.c]));
  const times = candles.map(c => c.t);
  const closeAfter = (t, h) => {
    let lo = 0, hi = times.length - 1, best = null;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (times[m] >= t + h * 36e5) { best = times[m]; hi = m - 1; } else lo = m + 1; }
    return best == null ? null : closeAt.get(best);
  };
  const state = new Map();
  let prev = new Set();
  for (const r of rows) {
    const now = new Set([r.bid, r.ask].filter(w => w && w.px).map(w => level(w.px)));
    for (const px of now) {
      const f = state.get(px) || { n: 0, on: false };
      if (!f.on) f.n++;
      f.on = true;
      state.set(px, f);
    }
    for (const px of prev) {
      if (now.has(px)) continue;
      const f = state.get(px);
      if (!f) continue;
      f.on = false;
      const b = bucket(f.n);
      for (const h of horizons) {
        const c = closeAfter(r.t, h);
        if (!c || !r.px) continue;
        const cell = out[h][b] || (out[h][b] = { n: 0, up: 0, sum: 0 });
        cell.n++; cell.sum += (c - r.px) / r.px; if (c > r.px) cell.up++;
      }
    }
    prev = now;
  }
  return out;
}

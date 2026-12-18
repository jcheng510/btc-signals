// Walls come and go. A level that is pulled and put back three times is usually
// a spoof, not support, so the study counts appearances and then asks what price
// did next.
export function midPx(bids = [], asks = []) {
  const b = Number(bids[0]?.px), a = Number(asks[0]?.px);
  return b && a ? (b + a) / 2 : b || a || 0;
}

// Biggest orders within `within` of the mid, each side, in dollars. The nearest
// wall alone is not enough: a wall that stays put stops being the nearest one as
// soon as price moves, which reads as a pull. Keeping the top few shows whether
// the order was really taken out.
export function topWalls({ bids = [], asks = [] }, { ctVal = 1, within = 0.01, keep = 3 } = {}) {
  const mid = midPx(bids, asks);
  if (!mid) return { mid: 0, bid: null, ask: null, bids: [], asks: [] };
  // A wall is a big order on the side, and only counts if it stands out from the
  // rest of the book. OKX levels are mostly ~0.2 contracts.
  const pick = list => {
    const near = list.filter(x => x.px > 0 && Math.abs(x.px - mid) / mid <= within);
    if (!near.length) return [];
    const sizes = near.map(x => x.sz).sort((a, b) => a - b);
    const med = sizes[sizes.length >> 1] || 0;
    return near
      .filter(x => !(med > 0) || x.sz >= med * 20)
      .sort((a, b) => b.sz - a.sz)
      .slice(0, keep)
      .map(x => ({ px: x.px, usd: x.px * x.sz * ctVal }));
  };
  const b = pick(bids), a = pick(asks);
  return { mid, bid: b[0] || null, ask: a[0] || null, bids: b, asks: a };
}

// Every wall a row carries, old rows (one per side) included.
export function rowWalls(r = {}) {
  return [...(r.bids || []), ...(r.asks || []), r.bid, r.ask].filter(w => w && w.px);
}

export const level = px => Math.round(px / 10) * 10;

// A wall that also sits on the other exchange's book is a level two venues agree
// on; one that only shows here is this venue's business. null means the row was
// recorded before the second book was, so it must not count as "only here".
export function onBothBooks(row = {}, w, within = 0.001) {
  if (!row.bn || !w || !w.px) return null;
  const list = (row.px && w.px <= row.px ? row.bn.bids : row.bn.asks) || [];
  return list.some(o => o && o.px > 0 && Math.abs(o.px - w.px) / w.px <= within);
}

// Lifetime and "price went through it" split by whether the wall stood on one
// book or two. candles need t and, for the through test, h and l.
export function crossStudy(rows = [], candles = [], { within = 0.001, hours = 1 } = {}) {
  const out = { both: { n: 0, life: 0, seen: 0, through: 0 }, one: { n: 0, life: 0, seen: 0, through: 0 }, unknown: { n: 0, life: 0, seen: 0, through: 0 } };
  const open = new Map();
  for (const r of rows) {
    const now = new Set();
    for (const w of rowWalls(r)) {
      const px = level(w.px);
      now.add(px);
      const o = open.get(px);
      if (o) o.last = r.t;
      else open.set(px, { px: w.px, first: r.t, last: r.t, both: onBothBooks(r, w, within), side: (r.px && w.px <= r.px) ? 'bid' : 'ask' });
    }
    for (const [px, o] of [...open]) {
      if (now.has(px)) continue;
      open.delete(px);
      const c = out[o.both === null ? 'unknown' : o.both ? 'both' : 'one'];
      c.n++;
      c.life += (o.last - o.first) / 6e4;
      const win = candles.filter(x => x.t >= o.last && x.t <= o.last + hours * 36e5);
      if (!win.length) continue;
      c.seen++;
      const through = o.side === 'bid'
        ? Math.min(...win.map(x => x.l ?? x.c)) <= o.px
        : Math.max(...win.map(x => x.h ?? x.c)) >= o.px;
      if (through) c.through++;
    }
  }
  for (const k of Object.keys(out)) {
    const c = out[k];
    out[k] = { n: c.n, minutes: c.n ? +(c.life / c.n).toFixed(1) : 0, seen: c.seen, through: c.seen ? Math.round((c.through / c.seen) * 100) : null };
  }
  return out;
}

// rows: [{ t, px, bid: {px, usd}, ask: {px, usd} }] in time order.
// Returns Map(level -> { n: appearances, on: present now, last }).
export function flicker(rows = []) {
  const seen = new Map();
  let prev = new Set();
  for (const r of rows) {
    const now = new Set(rowWalls(r).map(w => level(w.px)));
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
    const now = new Set(rowWalls(r).map(w => level(w.px)));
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

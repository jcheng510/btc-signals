// Order-size bands, in USD notional so the thresholds survive a 2x price move.
export const BANDS = { retailMax: 10_000, midMax: 100_000 };

export function bandOf(notional) {
  if (!(notional > 0)) return null;
  return notional < BANDS.retailMax ? 'retail' : notional <= BANDS.midMax ? 'mid' : 'block';
}

// Taker CVD per band. side: +1 buy, -1 sell.
export function createCvd() {
  const usd = { retail: 0, mid: 0, block: 0 }, count = { retail: 0, mid: 0, block: 0 };
  return {
    add(side, notional) {
      const b = bandOf(notional);
      if (!b || !side) return;
      usd[b] += side * notional;
      count[b] += 1;
    },
    snapshot() { return { usd: { ...usd }, count: { ...count } }; }
  };
}

// TWAP and iceberg slicing: institutions fire many similar-size clips, not one
// big print. Same side, steady size, inside the window = a working order.
export function createCluster({
  windowMs = 15 * 60_000, minNotional = 5_000, maxNotional = 25_000, minClips = 8, maxCv = 0.35
} = {}) {
  const buys = [], sells = [];
  const keep = (arr, ts) => { arr.push([ts, 0]); const cut = ts - windowMs; while (arr.length && arr[0][0] < cut) arr.shift(); };
  const stats = arr => {
    const v = arr.map(x => x[1]), n = v.length;
    if (!n) return { n: 0 };
    const mean = v.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
    return { n, mean, cv: mean ? sd / mean : 1 };
  };
  return {
    add(ts, side, notional) {
      if (!(notional >= minNotional && notional <= maxNotional) || !side) return;
      const arr = side > 0 ? buys : sells;
      keep(arr, ts);
      arr[arr.length - 1][1] = notional;
    },
    detect() {
      const hit = (arr, side) => {
        const s = stats(arr);
        return s.n >= minClips && s.cv <= maxCv
          ? { side, clips: s.n, avgNotional: Math.round(s.mean), cv: +s.cv.toFixed(2) }
          : null;
      };
      return [hit(buys, 1), hit(sells, -1)].filter(Boolean);
    }
  };
}

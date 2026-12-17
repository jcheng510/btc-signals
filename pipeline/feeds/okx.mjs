// OKX swap trades. The page already reads OKX, and it is not geo-blocked the way
// Binance is, so this is the fallback venue for the same tier maths.
const API = 'https://www.okx.com/api/v5';

export async function instrument(instId = 'BTC-USDT-SWAP', fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/public/instruments?instType=SWAP&instId=${instId}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('instrument ' + r.status);
  const j = await r.json(), row = (j.data || [])[0];
  if (!row) throw new Error('no instrument');
  return { ctVal: Number(row.ctVal), ctValCcy: row.ctValCcy, instId };
}

export async function book(instId = 'BTC-USDT-SWAP', depth = 50, fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/market/books?instId=${instId}&sz=${depth}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('book ' + r.status);
  const j = await r.json(), row = (j.data || [])[0] || {};
  return {
    t: Number(row.ts) || Date.now(),
    bids: (row.bids || []).map(b => ({ px: Number(b[0]), sz: Number(b[1]) })),
    asks: (row.asks || []).map(a => ({ px: Number(a[0]), sz: Number(a[1]) }))
  };
}

export async function openInterest(instId = 'BTC-USDT-SWAP', fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/public/open-interest?instId=${instId}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('openInterest ' + r.status);
  const j = await r.json(), row = (j.data || [])[0];
  return { oi: Number(row.oiCcy), ts: Number(row.ts) };
}

export async function basis(instId = 'BTC-USDT-SWAP', indexId = 'BTC-USDT', fetchImpl = fetch) {
  const [m, i] = await Promise.all([
    fetchImpl(`${API}/public/mark-price?instId=${instId}`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()),
    fetchImpl(`${API}/market/index-tickers?instId=${indexId}`, { signal: AbortSignal.timeout(8000) }).then(r => r.json())
  ]);
  const mark = Number((m.data || [])[0]?.markPx), index = Number((i.data || [])[0]?.idxPx);
  return { mark, index, basisPct: index ? (mark - index) / index : 0 };
}

export async function funding(instId = 'BTC-USDT-SWAP', fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/public/funding-rate?instId=${instId}`, { signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  return { rate: Number((j.data || [])[0]?.fundingRate) || 0 };
}

// Poll the last trades and hand each new one over once. 1.5s keeps us inside
// OKX's public rate limit while a 100-trade page covers the gap.
export function takerStream({ instId = 'BTC-USDT-SWAP', ctVal = 0.01, onTrade, intervalMs = 1500, fetchImpl = fetch }) {
  const seen = new Set();
  let stop = false;
  const tick = async () => {
    if (stop) return;
    try {
      const r = await fetchImpl(`${API}/market/trades?instId=${instId}&limit=100`, { signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      for (const t of (j.data || []).reverse()) {
        if (seen.has(t.tradeId)) continue;
        seen.add(t.tradeId);
        const px = Number(t.px), qty = Number(t.sz) * ctVal;
        if (!(px > 0 && qty > 0)) continue;
        onTrade({ ts: Number(t.ts), px, notional: px * qty, side: t.side === 'buy' ? 1 : -1, venue: 'okx' });
      }
      if (seen.size > 5000) seen.clear();
    } catch {}
    if (!stop) setTimeout(tick, intervalMs);
  };
  tick();
  return { stop: () => { stop = true; } };
}

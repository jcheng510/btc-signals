// Binance USD-M futures. aggTrade already groups the fills of one taker order at
// one price inside 100ms, so p*q is the order, not a slice of it.
const REST = 'https://fapi.binance.com';
const WS = 'wss://fstream.binance.com/ws';

export async function reachable(fetchImpl = fetch) {
  try {
    const r = await fetchImpl(REST + '/fapi/v1/time', { signal: AbortSignal.timeout(8000) });
    return r.ok;
  } catch { return false; }
}

export async function openInterest(symbol = 'BTCUSDT', fetchImpl = fetch) {
  const r = await fetchImpl(`${REST}/fapi/v1/openInterest?symbol=${symbol}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('openInterest ' + r.status);
  const j = await r.json();
  return { oi: Number(j.openInterest), symbol };
}

// Top 20% margin accounts: position ratio is size, account ratio is head count.
export async function topTraderRatios(symbol = 'BTCUSDT', period = '1h', fetchImpl = fetch) {
  const get = async path => {
    const r = await fetchImpl(`${REST}/futures/data/${path}?symbol=${symbol}&period=${period}&limit=2`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(path + ' ' + r.status);
    return r.json();
  };
  const [pos, acct, global] = await Promise.all([
    get('topLongShortPositionRatio'), get('topLongShortAccountRatio'), get('globalLongShortAccountRatio')
  ]);
  const last = a => a && a.length ? Number(a[a.length - 1].longShortRatio) : null;
  return { position: last(pos), account: last(acct), global: last(global) };
}

// One socket, one callback. Returns a handle with close().
export function streamAggTrades({ symbol = 'btcusdt', onTrade, onStatus = () => {} }) {
  const ws = new WebSocket(`${WS}/${symbol}@aggTrade`);
  ws.onopen = () => onStatus('open');
  ws.onclose = () => onStatus('closed');
  ws.onerror = () => onStatus('error');
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.e !== 'aggTrade') return;
    const px = Number(m.p), qty = Number(m.q);
    if (!(px > 0 && qty > 0)) return;
    onTrade({ ts: Number(m.T) || Date.now(), px, notional: px * qty, side: m.m ? -1 : 1, venue: 'binance' });
  };
  return { close: () => { try { ws.close(); } catch {} } };
}

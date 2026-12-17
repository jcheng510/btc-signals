// Hyperliquid shows what a CEX hides: the wallet, its size, its leverage and the
// price that liquidates it. Public, no key.
const INFO = 'https://api.hyperliquid.xyz/info';
const BOARD = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';

export async function leaderboard({ limit = 300, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(BOARD, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'btc-signals-pipeline' },
    body: JSON.stringify({ type: 'leaderboard' }),
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error('leaderboard ' + r.status);
  return parseLeaderboard(await r.json(), limit);
}

// The board has shipped as objects and as arrays over time, so read both.
export function parseLeaderboard(rows, limit = 300) {
  const list = Array.isArray(rows) ? rows : (rows.leaderboardRows || rows.data || []);
  const out = [];
  for (const row of list) {
    let addr, value, pnl;
    if (Array.isArray(row)) {
      addr = row[0]; value = Number(row[1]); pnl = Number(row[2]);
    } else {
      addr = row.ethAddress || row.address || row.user;
      value = Number(row.accountValue ?? row.value);
      pnl = Number(row.pnl ?? row.windowPerformances?.[0]?.pnl);
    }
    if (typeof addr === 'string' && addr.startsWith('0x') && addr.length === 42) {
      out.push({ address: addr, accountValue: Number.isFinite(value) ? value : null, pnl: Number.isFinite(pnl) ? pnl : null });
    }
    if (out.length >= limit) break;
  }
  return out;
}

export async function clearinghouseState(user, fetchImpl = fetch) {
  const r = await fetchImpl(INFO, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'clearinghouseState', user }),
    signal: AbortSignal.timeout(10000)
  });
  if (!r.ok) throw new Error('clearinghouseState ' + r.status);
  return r.json();
}

// szi is signed in BTC; leverage is the wallet's setting, not its risk.
export function btcPosition(state, coin = 'BTC') {
  const list = state?.assetPositions || [];
  for (const p of list) {
    const pos = p.position || p;
    if (pos.coin !== coin) continue;
    const szi = Number(pos.szi);
    if (!szi) continue;
    const px = Number(pos.entryPx) || 0;
    return {
      side: szi > 0 ? 1 : -1,
      szi,
      notional: Math.abs(szi) * px,
      entryPx: px,
      leverage: Number(pos.leverage?.value) || null,
      marginUsed: Number(pos.marginUsed) || null,
      liquidationPx: Number(pos.liquidationPx) || null,
      unrealizedPnl: Number(pos.unrealizedPnl) || null
    };
  }
  return null;
}

export async function whaleBook(addresses, { fetchImpl = fetch, concurrency = 6, coin = 'BTC' } = {}) {
  const out = [];
  let i = 0;
  const worker = async () => {
    while (i < addresses.length) {
      const addr = addresses[i++];
      try {
        const st = await clearinghouseState(addr, fetchImpl);
        const pos = btcPosition(st, coin);
        if (pos) out.push({ address: addr, ...pos });
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, addresses.length) }, worker));
  const long = out.filter(p => p.side > 0), short = out.filter(p => p.side < 0);
  const sum = a => a.reduce((s, p) => s + p.notional, 0);
  return {
    wallets: out.length,
    longUsd: Math.round(sum(long)),
    shortUsd: Math.round(sum(short)),
    netUsd: Math.round(sum(long) - sum(short)),
    avgLeverage: out.length ? +(out.reduce((s, p) => s + (p.leverage || 0), 0) / out.length).toFixed(1) : null,
    positions: out.sort((a, b) => b.notional - a.notional).slice(0, 20)
  };
}

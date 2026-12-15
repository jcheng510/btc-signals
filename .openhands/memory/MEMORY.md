
## btc-signals: storage trap (found 2026-12-13)
- `store.set` used to swallow quota errors (`catch {}`), and saved backtests carried every trade.
  One long run could fill the 5MB quota, after which *all* writes failed silently — practice trades
  "disappeared" on reload. Fixed: backtests store `n`/`wins`/curve only; `store.set` evicts
  rebuildable keys (compare rows, `btcsig.liqs`, `btcsig.cal`) and retries; `pSave` warns on failure.
- Layout: `.workspace` is a 3-col grid; chart row is `minmax(0,1fr)`, backtest card under it (`grid-row:2`),
  practice col 2 and context col 3 span both rows.
- Backtest card auto-runs the last test (`btcsig.last`) or, on first visit, Trend + 5 years.
- 5y trend 20/50 cross reality check: 822 trades, +4.5%, 21% win, PF 1.01, DD -51%. The +29.4% figure
  was a 6-month window.

## btc-signals: 5y trend variants (measured 2026-12-13, 43,824 1h candles)
Ran the page's own `Backtest.simple` in node against history/btc-5m-5y.bin.gz resampled to 1h.
Decode: `<4sIIIIIII` header, then 24-byte `<IiiiiI` records, prices in cents.
- 20/50 2x (shipped default): -31.3%, 822 trades, 21% win, PF 0.93, DD 50.3%
- 20/50 4x: +24.9%, PF 1.08, DD 23.7%  | 6x: +23.5%, PF 1.12, DD 16.8%
- half at 1R: -35.5% | trail 3x ATR: -76.4% | 200EMA filter: -1.6% | chop filter: -7.2%
- long only 4x: +48.9%, 423 trades, PF 1.27, DD 15.6%  (shipped as rule `trendLong`)
- 50/200 long only 3x: +55.4% but -6.2% in the last 40% (in-sample only, do not ship)
- Split 60/40: 2x loses in both halves; 4x and long-only positive in both.
- Binance 451 / Bybit 403 from many IPs; only Hyperliquid is required for signals.

## btc-signals: the "can't reach the exchange" bug (2026-12-13)
Three exceptions inside `render()` were caught by the tick and shown as a network error:
`k5 is not defined` (render scope), `Engine.watchFlags is not a function` (only engine.js had it,
now ported into the inline engine at ~line 597), and a non-finite canvas double from a wall with
a missing price (K() now filters non-finite candles; `tag()` and wall `band()` guard isFinite).
Debug trick that found them: temporarily set `$('status').textContent = 'ERR ' + e.stack` in tick's catch.

## btc-signals: backtest is now one fixed strategy
`BT = { rule: 'best', stop: 2, filters: { daily: 1 } }` in learn(); STRATS.best = score entry + daily
trend + 2x stop, exit on score flip. Rules picker, filter box and Compare strategies were removed.
5y 1h: +103%, 133 trades, 30% win, +0.59R, PF 1.70, DD 12.6% (first 60% +65%, last 40% +8%).

## btc-signals: live call = backtest rule (2026-12-13)
- `Backtest.bestSignal(k, dailyDir)` (exported) gives {score, side, stop, exit, since, crossPx};
  `runStyle()` overrides `Engine.analyze`'s side/score/plan for all four styles.
  Exit price is solved by bisection on the close (indicators recomputed per candidate) where score = 0.
- Wall veto in `runStyle`: wall >= $5M within 0.15% against the call sets side 0 + a "Wall in the way" factor.
- `LIVE.walls` keeps a 5-minute book snapshot (px, nearest bid/ask px+usd) for 3 days — the only way to
  ever test the "walls are placed and pulled" idea, since no historical order book exists.
- Practice/orders code paths assume `plan.trend === true` uses `flipAt`; `t1` may be null.

## btc-signals: the -98% Day trade backtest (2026-12-13)
`learn()` was using the selected style's timeframe; Day trade = 5m gave 1182 trades,
-98.6%, PF 0.63. The score threshold 90 and 2x stop only work on 1h (133 trades, +103%).
Now `learn()` and `runStyle()` both hard-code '1h' (`const tE = '1h'`, `C['1h']`).
A real 5m variant would need its own threshold/stop measured on 5m.

## btc-signals: layout + practice sync (2026-12-13)
- `main` is edge to edge (`max-width:none`, 8px padding); it used to be capped at 1280px.
- `sync/server.js`: zero-dep Node, `GET/PUT /book/:code`, files in `sync/data/` (git-ignored), 200KB cap,
  code `^[a-z0-9]{6,40}$` is the only secret. `sync/README.md` has deploy steps (Render/Fly/VPS).
- Client: `SYNC` in `btcsig.sync`, `syncPull`/`syncPush`, Sync button in the Practice card, last-write-wins
  on `updatedAt`, pull on load + every 60s. Off by default (no URL = local only).
- Verified by seeding a book with bal 12345 and reloading: the card pulled it.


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

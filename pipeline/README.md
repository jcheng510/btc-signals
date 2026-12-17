# Positioning pipeline

One snapshot every 15 minutes: who is trading BTC, with how much leverage, and
whether it is new positioning. The page reads `data/positioning.json`.

```sh
node pipeline/collect.mjs --seconds 60            # one snapshot
node pipeline/collect.mjs --venue okx --seconds 30
node --test pipeline/test.mjs                     # 13 unit tests
```

## What it reads

| Piece | Source | Why |
|---|---|---|
| Taker CVD by size | Binance `btcusdt@aggTrade`, else Hyperliquid `trades`, else OKX | aggTrade groups the fills of one taker order, so `p*q` is the order, not a slice. Bands: retail < $10k, mid $10k–$100k, block > $100k |
| TWAP slicing | same stream, 15-minute window | 8+ clips of $5k–$25k on one side with steady size is a working order, not a print |
| Open interest | `fapi/v1/openInterest`, else Hyperliquid `metaAndAssetCtxs`, else OKX | a block buy only means new leverage when OI rises with it |
| Basis and funding | OKX `mark-price` vs `index-tickers`, `funding-rate` | carry tells a hedge from a bet |
| Whale wallets | Hyperliquid `clearinghouseState` | exact size, leverage and liquidation price, which a CEX hides |
| Institutions | CFTC TFF futures-only, CME Bitcoin `133741`, weekly | asset managers long + leveraged funds short is the cash-and-carry footprint |

Binance blocks US IPs, so the collector probes it and falls back to Hyperliquid,
then OKX. Same bands, same maths, all in USD notional.

`--venue hyperliquid` reads trades off `wss://api.hyperliquid.xyz/ws`, open
interest, funding and basis from `metaAndAssetCtxs`. 20 seconds on 17 Dec:
188 trades, $880k, retail +$24k, mid +$427k, block +$108k.

## Whale wallets

`pipeline/wallets.json` holds the addresses to poll. Empty means try the
Hyperliquid leaderboard and take its top 200. Polling is 6 at a time, so a few
hundred wallets stays inside the public rate limit.

## Regime

`pipeline/lib/regime.mjs` names the tape from the four signals: whale longs,
retail FOMO, cash-and-carry, short squeeze, or neutral. Every threshold is a
named constant at the top of that file.

## Walls

`pipeline/walllog.mjs` reads the top 400 levels of the OKX swap book every five
minutes and keeps the biggest order on each side, if it is at least 20× the
median level size. `.github/workflows/walls.yml` runs it and commits
`data/walls.json` (one week, 5-minute rows).

`pipeline/wallstudy.mjs` replays those rows against hourly candles and prints
what price did 1, 4 and 24 hours after each pull, split by how many times that
level had already come back. A level pulled three times is noise; the study is
there to check that it behaves like noise.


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

## btc-signals: edge decay findings (2026-12-13)
- Tuned on first 3y, held out last 2y of the 5y file (resampled 5m→1h/4h), fees 0.045%/side:
  1h +89.3% PF1.56 → last 2y +6.8% PF1.10 DD13.7%; 4h +27.5% PF2.18 → last 2y +4.5% PF1.42 DD5.8%.
- Rule now runs on 4h (`learn` tE='4h', `runStyle` C['4h']); backtest card shows `r.split` first/last.
- Rejected on held-out data: 200-EMA slope filter, vol band 0.4–2%, 3-ATR trailing exit, th 70–100,
  stop 1.5–3, exit 40, 12-month rolling refit (walk-forward −31%, params unstable).
- Backtest cannot see funding/OI/CVD history, so live and replay will not match.

## btc-signals: flow/funding history (2026-12-13)
- `scripts/build-flow-history.py` builds `history/btc-flow-5y.bin.gz` (taker buy + total vol per 5m,
  525,888 candles) and `history/btc-funding-5y.json.gz` (43,764 hourly rows, 8h terms).
- Funding sources: Binance fapi → HTTP 451 here; OKX → only ~100 days; **Deribit BTC-PERPETUAL works**
  (`get_funding_rate_history`, needs a User-Agent header, monthly chunks, `interest_8h`).
- Findings held out (last 2y): 5m flow rules PF 0.38–0.47 (fees 0.045%/side kill it); flow decile
  spread over next 1h only 0.017% vs 0.09% round trip; funding veto z>1 helps train (2.52) not test (2.12).
- Funding JSON is a list of `[sec, rate]` pairs (not flat) — map pairs, not stride-2 indices.
- **Shipped (PR #28)**: `SCORE.w` now has `flow:1, cum:1`; `scoreAt` divides by `tot` that only counts flow when
  `I.has[i]` and `I.dAvg[i]` (needs ≥12 flow bars). Replay attaches `.d` from the flow file in `learn`; live attaches
  `.d` in `liveFlowBars(C['4h'])` from `LIVE.cvd` 4h sums. Result: last 2y +4.4% → +13.2%, PF 1.99 → 2.10, 35 → 50 trades.
- `scripts/fit-4h-flow.js` exports `{bars, features, dayTrend, run}` and prints the comparison when run directly.
  Flow weight plateau 0.5–2 all ≥1.9 held-out PF; funding and flow-only variants rejected.
- **Liquidation pull (PR #29)**: was 25/114 points on the why panel, 0 in `scoreAt`. Tested on 5,325 sampled 4h bars:
  corr(pullUp, next 3 bars) = −0.19, monotone deciles (bottom +0.73%, top −0.56%) — it is a fade at extremes, the
  panel's sign was backwards. As a score term it hurts both ways (held-out PF 2.45 → 1.21 at +0.5, 0.89 at −1) and it is
  collinear with trend (filtering to trades that disagree leaves 4 of 22). Now weight 0, `ctx: true` → chip renders "·".
  Hedge % uses this panel score, so it can drop one step. Map still feeds chart/levels and `mkPlan` take-profit levels.
- **The liquidation "edge" was a harness bug (PR #30)**: building `liqItems` once over the whole file and filtering
  `t1 > now` drops every level crossed on the *next* bar, because `k[i+1].t === k[i].t + 14400 === now` exactly. That
  is the next bar's own direction -> fake corr −0.37 and a fake PF 3.7 fade rule. Build items from a window ending at
  the analysis bar (as `analyze` does: `k4h.filter(x => x.t + msD <= t1)`), where uncrossed levels stay `t1 = null`.
  Causal truth: corr(pull, next 4h) −0.004, next 12h +0.015 over 10,453 bars, flat deciles. Lesson: any backtest
  feature must be recomputed per bar from a truncated array, and compared against a truncated-vs-full identity check.
- **The call only showed on the bar it fired (PR #31)**: `bestSignal` reported a side only while `|score| >= 90`, but the rule
  holds until the score crosses zero (`STRATS.best.exit`). Trades that opened for one bar and ran for weeks showed WAIT.
  It now walks back through the current score streak to the entry bar and returns `entry`/`held`/`open`; `orders()` and
  `sizing()` show "already open" instead of a new ticket when `plan.open`.
- **Style chips are per-timeframe (PR #32)**: `runStyle` picks `C['1h']` for `day`, `C['4h']` otherwise; `learn()` uses
  `tE = st === 'day' ? '1h' : '4h'` and resamples the deep file with `TF[tE]` (browser `t` is **ms**, node harness `t` is
  seconds — bucket size must match or you get one bar per 10 days). `btSig()` is at `v3`; bump it when a style's rule changes.
- **Timeframe study (score+daily, 2 ATR, held-out last 40%)**: 15m PF 0.96, 1h 1.25, 2h 1.57, 4h 1.66, 1d too few.
  20/50 cross on 1h: PF 0.99 fit / 0.86 out of sample — a coin flip that pays fees.
- **Day trade is 30m (PR #33), and the card is the only honest number (2026-12-15)**: `runStyle` uses `C['30m']` for `day`,
  `learn()` `tE = st === 'day' ? '30m' : '4h'`, `btSig()` at `v5`. Measured with the page's **own** `Backtest.simple`
  (flow factor `d` + daily filter included), held-out last 2 years: 15m 313t PF 0.92 −15%; **30m 152t PF 1.27 +31% DD12%**;
  1h 82t PF 1.18 +10%; 4h 19t PF 2.32 +13%. Full 5y card: +87.8%, 407t, PF 1.25, +43.0% / +31.4% split.
  A node clone without the flow factor read 30m at PF 1.31 and 1h at 1.38 — **a study that skips `d` is not the page's rule**;
  build studies from `/tmp/card.js` (extract script #1, attach flow, `BT.simple(k,key,mult,{daily:1})`).
- **half-at-1R (`bestHalf`) was tested and removed**: 46% wins but PF 0.89 in the fit years, 1.09 held out. Higher win rate
  does not survive the fit window; don't re-add it without a new study. `STRATS.best.stop` ignores the `stopMult` argument
  (2/2.5/3 give identical results), so `BT.stop` is decorative.
- **Phone alerts now run on GitHub (PR #34)**: `scripts/alert-runner.mjs` reads the Backtest block out of `index.html`
  (no second copy of the rule), pulls 30m/4h from Hyperliquid, and POSTs to the page's ntfy topic on a side change.
  `.github/workflows/alerts.yml` runs every 20 min, commits `.alert-state.json` (day/swing last side) back to main.
  Verified end to end: change detected → ntfy 200 → state commit `c644a68`. `--dry` prints without sending.
- **Take profit box, wall/cluster target and current call dates (2026-12-15)**: the plan row's 4th cell is a real
  take profit now (`planTp`), not the flip price. Order of choice: the level the person typed in `#tp` (persisted as
  `btcsig.tp`), then the nearest liquidation cluster (`R.up`/`R.dn`, >= $2M, >= max(0.3 risk, ATR) away), then the big
  order-book wall on the winning side (`R.walls.bid`/`ask`, >= $5M), then the flip price. Cross plans measure the cap
  from the live price (15%), not from an entry weeks back. The watch box is now a 230px column beside the plan
  (`.topbody`), 2 lines on desktop / 1 on phones, cluster line first, rest behind "+N more".
- **The calls log was the "old recommendations"**: `track()` only recorded a call when `p.t1` existed, and trend plans
  have `t1: null`, so the list kept only rows from older builds and their old dates. It now stores in `btcsig.calls2`
  (old key ignored), records at the bar it first sees the call, updates the open row's target each render, and marks a
  row `closed` when the side flips. Never grade a call from its entry bar with a target chosen later: that is
  hindsight and it books fake wins.
- **Trend tab trades the 20/50 cross (2026-12-15)**: `Backtest.crossSignal(k, 2)` returns the live cross state
  (side, entry at the cross bar, 2x ATR stop, exit price where the averages would meet by bisection). `runStyle`
  uses it for `st === 'trend'` on `C['4h']`, the bar label becomes "Trend <strength>" (spread in ATR x 100), and
  `learn()` runs `rule: 'trend'` on 4h. `btSig()` at `v6`. Five years with the page's own `Backtest.simple(k,'trend',2,null)`:
  **4h 187t 25% win PF 1.43 +68% DD 14.5% (+14.6% last 2y)**; 1h 822t PF 1.01 −23% last 2y; 30m PF 0.79. The cross
  only pays on 4h: do not move it back to 1h. Win amount is the point (avg win ~4x avg loss), so a low win rate is expected.
- **Timing study: 15m confirms entries, faster exits kill the edge (2026-12-15)**: harness `/tmp/timing2.js` (5m history →
  5m/15m/1h/4h, one loop, stop checked on 5m). Five years / last 40%: entry at the 4h cross PF 1.89/1.68; **entry only
  after a 15m close on the right side of its 20 (window 32h) PF 2.01/1.76, DD 13.4→11.8%**; 1h agree 1.81/1.60; 5m agree
  1.91/1.56 (no better). Exits: 1h cross 1.30, **15m cross 0.92, 5m cross 0.37** — the 4h exit is the whole edge, any faster
  exit cuts the winners. A 2x ATR15 stop gives 8% win / PF 1.46 / +139% but DD 34% (return/DD worse than 8.2 vs 4.1).
  Implemented as `crossSignal(k, 2, C['15m'])` → `wait`/`trig`/`need`; the page shows "Waiting for a 15-minute close
  above/below <20 average>" on a fresh cross and falls back to the cross close when the 15m series doesn't cover it.
- **Funding history (`history/btc-funding-5y.json.gz`, hourly HL rates)**: mean 0.0041%/h = 36%/yr gross to shorts, 72% of
  hours positive, cumulative 180% over 5 years; 2022 was negative (−18%/yr), 2024 best (+82%/yr), last 30d 12.4%/yr.
  A 0.09% round trip needs ~22h of average funding. The Levels box now shows "Funding to shorts/longs +x%/h · y% a year".
- **State study: which "will it reverse" indicators actually predict (4h, 24h ahead, signed by trend, 10,850 bars)**: base
  continuation 49%. 20/50 gap < 0.15 ATR → 50% (no edge) **but a cross lands within 24h 46% of the time vs 6% otherwise** —
  the only real reversal gauge. RSI > 70 → 55% continuation (momentum, not overbought); RSI < 30 → 46%. ATR > 1.15× its
  50-avg → 52%; ATR < 0.85 → 48%. Price > 2 ATR from the 20 → 50% (no reversion). Volume > 1.5× → 50%; divergence
  (new high, RSI < 68) → 55% same as RSI alone (no extra). Implemented as `renderState()` → five tiles under the chart,
  always computed on `C['4h']`: gap meter, 5-TF stack, RSI, distance from the 20, ATR vs its 50-bar average.

## btc-signals: whales / journal / day rule (2026-12-18)
- Whales card reads the OKX trades socket the page already opens (no new connection); `Whales.add()` sits
  beside `liveCvdTrade` in `openStreams()`. Bar `btcsig.whaleMin` (default $250k), pushes only >= $500k via
  `sendAlert`, one per 20s, switch `btcsig.whalePush`. Stored list is re-filtered at render.
- Journal: sheet columns are sessions; blank future date columns are skipped; month headings; raw grid kept
  under "The sheet itself".
- Day style no longer applies the daily-trend filter (`st === 'day' ? 0 : dayDir()`); 523 calls vs 274 over
  5y, last 2y PF 1.16 vs 1.00. Lower score bars lose money; the bar stays 90.
- PRs #61-#63 merged and verified on https://jcheng510.github.io/btc-signals/.

## btc-signals (jcheng510/btc-signals)
- Journal lives on the device now: `btcsig.trades` in localStorage; the Google Sheet (`1-CB3rNj7Uh6Jm_JHLzk0SKkPzTheDW_C4tqCK-QvznI`, gid 0) is read once via gviz JSONP and cached raw under `btcsig.journal.<sheet>.<gid>`; the cached table is re-parsed with `grid()` on every read, and the sheet is never read again (PR #65).
- Sheet shape: dates are the header row, trades run down each date's column, and the footer rows are Total / Won / Lost / Win Rate (skip them by label). Numbers arrive with unicode minus, `$`, `,`, `(123)` negatives and `"$198 win"` suffixes.
- Chart walls and liquidation clusters are rail bars at the right edge plus a chip, never full-width lines (PR #66) — full-width lines covered the liquidation heatmap.
- Trend following is already built in: "Trend rule" picks 20/50 cross, 2-swing, 100-bar or 20/100 cross; the 2-swing stop is the widest and has the lowest win rate.
- This repo has no PR CI and no merge bot: `gh` is unauthenticated, use the REST API with `$GITHUB_TOKEN`, and PRs are created as drafts (mark ready via GraphQL `markPullRequestReadyForReview` before merging).
- Chart axis (PR #69): price tags are collected in `labels` and placed top-down in price order (a dearer level can never sit under a cheaper one); wall/cluster bars live in a 20px `gut` between `plotW` and `axisX`, so they never cover the last candles. Wheel-over-axis zoom tests `mx > c.axisX`.
- Story view (PR #70, #71): tab `#vStory` + `<canvas id="stCv">` 1080×1920 drawn by `story()` in the journal IIFE. Months newest first, one line of boxes per month, each box = day + dollars (`+26k`). The global `canvas{position:absolute;inset:0}` rule in this file applies to every canvas — a new canvas needs `position:static` or it lands at the top-left of the page.
- Alerts: `checkAlerts()` runs inside `render()`, fires only when the call side flips while the page is open (`btcsig.lastSide.<style>`), once per call (`btcsig.sent` map). ntfy publish is a JSON POST to `https://ntfy.sh/` with `Content-Type: text/plain` — verified working; browser pop-ups need `btcsig.balerts` + permission. Paper "Signal calls" rows are not alertable events.
- Signal calls log (`track()`): a call is keyed by style+side+entry+since, so one position writes one row; earlier builds re-added a call on every refresh once it had hit its target and kept running (the "six identical rows / Wins 82" bug, PR #73). Duplicates in `btcsig.calls2` collapse on load.
- Chart timeframes are buttons with `data-tf` (1m…1W, plus `1mo` since PR #74); `TF` holds the bar length and `IV()` maps `1mo` to the venue's `1M` (capital M is the month, lowercase `1m` is the minute). Month axis labels read `Feb '20`.
- Page shell: `.cols` grid (1fr + 360px) holds `.colmain` (top card + `.body > .workspace` with chart/backtest) and `.rail` (Your book, whales, headlines). The rail runs full height from the top (PR #75); `setView` hides `.cols`, so Journal/Story drop the whole column.
- Journal add: a box at the top right of the Journal (`#journal .jadd` → `#fPnl` + `#fAdd`, day from the calendar's `picked`). Trades are `{ id, d, pnl }`; old rows may still carry side/entry/exit/size/note and render when present. `pnlNum()` strips `$`, commas and the unicode minus. (PR #76)
- Journal persistence: `localStorage['btcsig.trades']` per browser/origin (localhost:8768 and github.io are separate). Sheet sync (PR #78): the box posts `{op:'add'|'remove', d, pnl, id}` with `mode:'no-cors'` + `text/plain` to a pasted Apps Script Web app (`sync/journal-sheet.gs`, tab `App entries`), then reads `gviz?sheet=App%20entries` back to confirm; every load pulls both tabs and merges. Deletions are remembered in `btcsig.journal.gone` so a pull cannot resurrect them. `?sync=<url>` sets the link on a new device. `journal.js` (`JournalFile.amount/pack/parse/merge`, tested by `journal.test.js`) backs the box's Save a copy / Load; merge dedupes by day+amount counting, not ids, so re-loading and other-device copies don't double. (PR #77)

## btc-signals: wall pulls carry no signal (measured 2026-12-18, 241 instances / 20.4h)
- 1h after a bid pull: mean +0.025%, 46% up. After an ask pull: +0.027%, 46% up. 2h: +0.03% / +0.05%, 43% up.
- corr(size, |1h move|) -0.05, corr(distance, |1h move|) +0.06, corr(distance, lifetime) -0.01.
- $1M+ pulls (n=24): -0.069% at 1h, 42% up. Noise, not an edge.
- Reading: no direction and no volatility information at 1-2h. "Buy and sell walls" (10 pts) is decoration,
  not evidence. The 20h sample and the 5-min cadence cannot see a wall placed and pulled between snapshots.

## btc-signals: shipped 2026-12-18 (#82, #83)
- #82 page: whale bursts (prints >= $100k summed over 60s; $1M + 3 prints shows a burst block with the
  price move since the first print and an absorbed verdict; `Whales.line()` feeds the Watch box); liquidation
  map now keeps a dot on the 12 biggest in view plus a ring that grows and fades over 15s on a print over
  $250k (`FLASHING` + `setTimeout(draw, 120)`); `wallEvent()` pushes when a wall over $5M is placed or
  pulled and counts the day in the Levels panel; `TP_IN` constant.
- #83 pipeline: `topWalls` keeps the 3 biggest orders a side (`bids`/`asks`, `bid`/`ask` still first),
  `rowWalls()` reads old and new rows. GitHub Actions cron minimum is 5 minutes, so 1-min cadence is
  impossible on this host - the cadence stayed at 5 min.
- TP_IN measured: the 20/50 replay gives identical numbers at 0 and 0.15 (+62.3%, 155 trades, PF 1.48)
  because that rule exits on the opposite cross. The target only affects the suggested limit order on the
  day and swing plans. Left at 0.15.

## btc-signals: walls do not hold (measured 2026-12-18 from data/walls.json)
- 126 five-minute snapshots, 20.4 h. 159 nearest-wall instances (>= $200k, 2.2x median, within 2%).
- Only 2 of 159 lasted 30 minutes; median lifetime 1 snapshot. Price reached the recorded level in
  125; the wall was still recorded on arrival in 11 (9%); price was beyond it within 30 min in 115 (92%).
- Caveat: the snapshot keeps only the *nearest* wall per side, so "pulled" cannot be told apart from
  "no longer nearest". The arrival test is the solid one. To fix, record the top 5 walls per side at
  1-minute cadence (writer: .github/workflows/walls.yml -> data/walls.json).
- "Buy and sell walls" still votes 10 points on wall bias. This sample says it should not, but 20 h is
  too little to retune; measure weeks first.

## btc-signals: stop-run guard shipped (#81, 2026-12-13)
- `Engine.sweepAt(k,i,atr)`: wick past the 12-bar extreme, closes back inside, gives back >50% of the
  bar. `analyze` blocks the call when the sweep is on the entry's side; `Backtest.simple(...,guard)`
  does the same for the card. Switch "Stop runs" (default on) writes `btcsig.guard`; `btSig()` has 'v10'.
- 5y 4h 20/50 cross: guard off +68.0% / 187 trades / PF 1.43 / +0.34R; on +62.3% / 155 / PF 1.48 / +0.38R.
- `mkPlan` now runs `stopBeyond` and puts t1/t2 0.15 ATR inside the level; `planTp` uses the same offset.
- `sweep.test.js` extracts the function text out of index.html and evals it, so the test runs shipped code.

## btc-signals page gotchas
- `index.html` has several script blocks; `fmt()` is **Engine-only**. At page scope use `f0()`/`usd()` (defined ~line 1318). A page-scope `fmt()` throws, `tick()` catches it and the header reads "Reconnecting…" with a red dot.
- `trackWalls()` marks every visible wall as newly placed on each load, so a throw in that branch kills the first `render()` — the practice card then shows its static empty text (this is what made the order history look deleted; the data was in `btcsig.paper`).
- `#levels` was shipped `hidden`; `levels.hidden = !levels.childElementCount` shows it. Practice sync (`btcsig.sync` = {url,code} → `/book/<code>`, `sync/server.js` keeps one book per code) now reports in `#psync` and lets the book with more trades win. Journal sync is separate (`btcsig.journal.sync`, Apps Script).
- `fapi.binance.com` is 451 from US hosts; use `data-api.binance.vision` (spot, CORS `*`). Perp prints: `fstream.binance.com/ws/btcusdt@aggTrade`, `m === false` = buy.
- Wall study: no edge at 1h/2h. At 5–15 min, a wall **eaten at the touch** is followed by continuation 65–69% (base 47%); pulled from ≥0.2% away → nothing. Magnitude 0.05–0.09% ≈ one taker round trip.
- Wall pushes are gone: `wallEvent` appends to `WEV` (floor `WALL_MIN = 1e6`) and `wallSummary`/`wallRead` render one line in `#levels`; `seedWallEvents` rebuilds the hour from `data/walls.json`. Tests in `walls.test.js` grab the functions from `index.html`.
- `#info` (the level box) closes on a click outside the canvas and on Escape. Practice sync is configured in the card (`#pSyncUrl`/`#pSyncCode`/Save) or by `?book=<url>|<code>`.
- Test-harness gotcha: a `grab()` that starts at the first `{` truncates any function with a default arg like `s = {}`; start at `') {'`.
- No free relay accepts browser writes (ntfy 403 on any POST with `Origin`, jsonblob Cloudflare-blocked, jsonstorage 404, kvdb 500), so a static page cannot self-sync; the QR code is the transfer. Same reason `sendAlert`'s ntfy push never leaves the browser.
- Practice book also moves by QR (`Send to my phone`): `#trades-` + `pack(PS)` drawn with the vendored `vendor/qrcode.js`; the `#trades-` import modal already existed. No third-party KV works (jsonblob 403s behind Cloudflare, ntfy keeps messages ~12h).
- Practice book sync has two transports: a sync server (`PUT/GET <url>/book/<code>`) or the journal's Apps Script link (`/exec`, no code). Sheet mode reads by JSONP (`?callback=`) and writes with `no-cors` POST `{op:'book'}`; `sync/journal-sheet.gs` keeps it in a `Book` tab. A phone cannot reach `localhost:8787`, which is why the server route never worked there.

"""Does 'which level gets tagged first' pay? Five years of 5m BTC bars say no.

Two levels bracket the price: the nearest cluster above and below. Under a
random walk the chance of touching the nearer one first is far/(near+far), and
the payoff of trading toward it is near/far. Those are the same fraction, so
the bet is fair before costs. This script checks that on real bars, then prices
the trade after fees.

    python3 scripts/zone-race-study.py

Reads history/btc-5m-5y.bin.gz (built by scripts/build-5y-history.py).
"""
import gzip
import struct
import collections
import datetime

LOOK, HOR, STEP = 288, 288, 12   # 24h levels, 24h horizon, one entry an hour
FEE = 0.0004                     # 4 bps a side, Binance futures taker


def load(path):
    raw = gzip.open(path, 'rb').read()
    n, t = struct.unpack_from('<II', raw, 4)
    o, h, l, c, v = struct.unpack_from('<IIIII', raw, 12)
    px = c / 100
    bars = [(t, o / 100, h / 100, l / 100, px, v / 100)]
    off = 32
    for _ in range(1, n):
        dt, do, dh, dl, dc, dv = struct.unpack_from('<IiiiiI', raw, off)
        t += dt
        o, h, l, c = px + do / 100, px + dh / 100, px + dl / 100, px + dc / 100
        bars.append((t, o, h, l, c, dv / 100))
        px = c
        off += 24
    return bars


def main():
    bars = load('history/btc-5m-5y.bin.gz')
    n = len(bars)
    hi = [0.0] * n
    lo = [0.0] * n
    for i in range(LOOK, n):
        hi[i] = max(b[2] for b in bars[i - LOOK:i])
        lo[i] = min(b[3] for b in bars[i - LOOK:i])

    rows = []
    for i in range(LOOK, n - HOR, STEP):
        price = bars[i][4]
        up, dn = hi[i], lo[i]
        du, dd = up - price, price - dn
        if du <= 0 or dd <= 0:
            continue
        rows.append((i, dd / (du + dd), du, dd))
    print('entries %d over five years' % len(rows))

    # Calibration: does the implied chance match what happens?
    buckets = collections.defaultdict(list)
    for i, imp, du, dd in rows:
        res = None
        for j in range(i + 1, i + HOR + 1):
            if bars[j][2] >= bars[i][4] + du:
                res = 1
                break
            if bars[j][3] <= bars[i][4] - dd:
                res = 0
                break
        if res is not None:
            buckets[round(imp * 10) / 10].append(res)
    print('\nimplied -> realized (resolved calls only)')
    for b in sorted(buckets):
        v = buckets[b]
        print('  %.1f  %.3f  (%d)' % (b, sum(v) / len(v), len(v)))

    # The trade: take the favoured side, target the near level, stop the far
    # one, mark to market at the horizon if neither is touched.
    def pnl(a, b, fee=FEE, slip=0.0, year=None):
        tot = 0.0
        count = 0
        for i, imp, du, dd in rows:
            if not a <= imp < b:
                continue
            if year and datetime.datetime.fromtimestamp(bars[i][0], datetime.UTC).year != year:
                continue
            long = imp > 0.5
            tgt, stp = (du, dd) if long else (dd, du)
            entry = bars[i][4]
            r = None
            for j in range(i + 1, i + HOR + 1):
                # stop checked first: a bar that spans both is a loss
                if long:
                    if bars[j][3] <= entry - stp:
                        r = -1.0
                        break
                    if bars[j][2] >= entry + tgt:
                        r = tgt / stp
                        break
                else:
                    if bars[j][2] >= entry + stp:
                        r = -1.0
                        break
                    if bars[j][3] <= entry - tgt:
                        r = tgt / stp
                        break
            if r is None:
                r = ((bars[i + HOR][4] - entry) if long else (entry - bars[i + HOR][4])) / stp
            r -= (2 * fee * entry + slip * entry) / stp
            tot += r
            count += 1
        return count, tot / count if count else 0.0, tot

    print('\ntrade the favoured side, target near, stop far, mark to market')
    for a, b in [(0.5, 0.65), (0.65, 0.8), (0.8, 0.9), (0.9, 1.01)]:
        c, avg, tot = pnl(a, b)
        print('  implied %.2f-%.2f  n=%5d  avgR=%+.4f  totalR=%+8.1f' % (a, b, c, avg, tot))
    print('\nfees, on the 0.65-0.90 calls')
    for fee in [0.0, 0.0002, 0.0004, 0.0006]:
        c, avg, tot = pnl(0.65, 0.9, fee=fee)
        print('  %4.0f bps  avgR=%+.4f  totalR=%+7.1f' % (fee * 1e4, avg, tot))
    c, avg, tot = pnl(0.65, 0.9, slip=0.0005)
    print('  + 5 bps of stop slippage  avgR=%+.4f  totalR=%+7.1f' % (avg, tot))
    print('\nby year, 0.65-0.90 at 4 bps')
    years = sorted({datetime.datetime.fromtimestamp(bars[i][0], datetime.UTC).year for i, _, _, _ in rows})
    for y in years:
        c, avg, tot = pnl(0.65, 0.9, year=y)
        print('  %d  n=%4d  avgR=%+.4f  totalR=%+7.1f' % (y, c, avg, tot))


if __name__ == '__main__':
    main()

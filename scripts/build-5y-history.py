#!/usr/bin/env python3
"""Build a packed five-year 5m file from Binance's public monthly klines.

    python3 scripts/build-5y-history.py BTCUSDT history/btc-5m-5y.bin.gz
    python3 scripts/build-5y-history.py ETHUSDT /tmp/eth-5m-5y.bin.gz

Source: https://data.binance.vision/data/futures/um/monthly/klines/ (retrieved 2026-12-13).
Format, little endian: magic "BTC5" (or "ETH5"), count, first open time in
seconds, then first open, high, low, close in cents and volume in hundredths.
Each record after that is 24 bytes: seconds since the last candle, open, high,
low and close as int32 deltas from the previous close in cents, and volume.
"""
import csv
import gzip
import io
import struct
import sys
import urllib.request
import zipfile
from datetime import datetime, timezone

MONTHS = [(y, m) for y in range(2021, 2027) for m in range(1, 13) if (2021, 12) <= (y, m) <= (2026, 11)]
BASE = "https://data.binance.vision/data/futures/um/monthly/klines/{s}/5m/{s}-5m-{y}-{m:02d}.zip"


def month_rows(symbol, year, month):
    url = BASE.format(s=symbol, y=year, m=month)
    with urllib.request.urlopen(url, timeout=60) as r:
        raw = r.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        with z.open(z.namelist()[0]) as f:
            for row in csv.reader(io.TextIOWrapper(f, "utf-8")):
                if not row or not row[0].lstrip("-").isdigit():
                    continue
                t = int(row[0])
                if t > 10**14:
                    t //= 1000
                yield t, float(row[1]), float(row[2]), float(row[3]), float(row[4]), float(row[5])


def main(symbol, out):
    magic = ("ETH5" if symbol.startswith("ETH") else "BTC5").encode()
    rows = []
    for y, m in MONTHS:
        got = list(month_rows(symbol, y, m))
        rows.extend(got)
        print(f"{y}-{m:02d} {len(got)}", file=sys.stderr)
    rows.sort()
    c = lambda p: int(round(p * 100))
    v = lambda x: int(round(x * 100))
    t0, o0, h0, l0, c0, v0 = rows[0]
    body = bytearray(struct.pack("<4sIIIIIII", magic, len(rows), t0 // 1000, c(o0), c(h0), c(l0), c(c0), v(v0)))
    prev_t, prev_c = t0 // 1000, c(c0)
    for t, o, h, l, cl, vol in rows[1:]:
        ts = t // 1000
        body += struct.pack("<IiiiiI", ts - prev_t, c(o) - prev_c, c(h) - prev_c, c(l) - prev_c, c(cl) - prev_c, v(vol))
        prev_t, prev_c = ts, c(cl)
    with gzip.open(out, "wb", compresslevel=9) as f:
        f.write(body)
    first = datetime.fromtimestamp(rows[0][0] / 1000, timezone.utc).date()
    last = datetime.fromtimestamp(rows[-1][0] / 1000, timezone.utc).date()
    print(f"{out}: {len(rows)} candles {first} to {last}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])

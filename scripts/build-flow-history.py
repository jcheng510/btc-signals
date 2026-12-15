#!/usr/bin/env python3
"""Build a packed five-year flow file: who was buying, and what funding cost.

    python3 scripts/build-flow-history.py

Writes history/btc-flow-5y.bin.gz and history/btc-funding-5y.json.gz.

Sources
  taker buy volume: https://data.binance.vision/data/futures/um/monthly/klines/
  funding rate:     https://www.deribit.com/api/v2/public/get_funding_rate_history (retrieved 2026-12-13)

Flow format, little endian: magic "BTCF", count, first open time in seconds,
then first taker buy and total volume in hundredths of a BTC. Each record
after that is 12 bytes: seconds since the last candle, taker buy, total.
Funding is [[seconds, rate], ...] in JSON.
"""
import csv
import gzip
import io
import json
import os
import struct
import sys
import time
import urllib.request
import zipfile
from datetime import datetime, timezone

MONTHS = [(y, m) for y in range(2021, 2027) for m in range(1, 13) if (2021, 12) <= (y, m) <= (2026, 11)]
BASE = "https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/5m/BTCUSDT-5m-{y}-{m:02d}.zip"
FUND = "https://www.deribit.com/api/v2/public/get_funding_rate_history?instrument_name=BTC-PERPETUAL&count=1000&start_timestamp={a}&end_timestamp={b}"


def month_rows(year, month):
    url = BASE.format(y=year, m=month)
    with urllib.request.urlopen(url, timeout=90) as r:
        raw = r.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        with z.open(z.namelist()[0]) as f:
            for row in csv.reader(io.TextIOWrapper(f, "utf-8")):
                if not row or not row[0].lstrip("-").isdigit() or len(row) < 10:
                    continue
                t = int(row[0])
                if t > 10**14:
                    t //= 1000
                yield t // 1000, float(row[9]), float(row[5])


def funding():
    """Hourly funding, in 8h terms, one calendar month per call."""
    out, y, m = [], 2021, 12
    while (y, m) <= (2026, 11):
        a = int(datetime(y, m, 1, tzinfo=timezone.utc).timestamp() * 1000)
        b = int(datetime(y + (m == 12), 1 if m == 12 else m + 1, 1, tzinfo=timezone.utc).timestamp() * 1000) - 1
        req = urllib.request.Request(FUND.format(a=a, b=b), headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=60) as r:
            rows = json.load(r)["result"]
        out.extend([int(x["timestamp"]) // 1000, float(x["interest_8h"])] for x in rows)
        print(f"funding {y}-{m:02d} {len(rows)}", file=sys.stderr)
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        time.sleep(0.15)
    out.sort()
    return out


def main():
    cache = "/tmp/btc-flow-rows.json.gz"
    if os.path.exists(cache):
        with gzip.open(cache, "rt") as f:
            rows = json.load(f)
    else:
        rows = []
        for y, m in MONTHS:
            got = list(month_rows(y, m))
            rows.extend(got)
            print(f"{y}-{m:02d} {len(got)}", file=sys.stderr)
        rows.sort()
        with gzip.open(cache, "wt") as f:
            json.dump(rows, f, separators=(",", ":"))
    h = lambda x: int(round(x * 100))
    t0, tb0, v0 = rows[0]
    body = bytearray(struct.pack("<4sIIII", b"BTCF", len(rows), t0, h(tb0), h(v0)))
    prev_t = t0
    for t, tb, v in rows[1:]:
        body += struct.pack("<III", t - prev_t, h(tb), h(v))
        prev_t = t
    with gzip.open("history/btc-flow-5y.bin.gz", "wb", compresslevel=9) as f:
        f.write(body)
    fund = funding()
    with gzip.open("history/btc-funding-5y.json.gz", "wt") as f:
        json.dump(fund, f, separators=(",", ":"))
    print(f"flow {len(rows)} candles, funding {len(fund)} rows", file=sys.stderr)


if __name__ == "__main__":
    main()

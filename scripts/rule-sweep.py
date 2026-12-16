"""Which trend rule is worth showing? Test 17 of them and only believe the ones
that survive the second half of the data.

The split: the first 60% of the five years picks the winner, the last 40% judges
it. Then a walk-forward re-picks each year from the year before, which is the
only honest way to ask "could I have found this in real time?".

Run: python3 scripts/rule-sweep.py
Needs: history/btc-5m-5y.bin.gz (the 5-year 5-minute file the page backtests on).
Numbers land in the STRATS notes in index.html; re-run this if the rules change.
"""
import gzip, struct, math, random, sys

def load(p):
    raw = gzip.open(p, 'rb').read()
    n, t = struct.unpack_from('<II', raw, 4)
    o, h, l, c, v = struct.unpack_from('<IIIII', raw, 12)
    px = c / 100
    K = [(t, o/100, h/100, l/100, px, v/100)]; off = 32
    for _ in range(1, n):
        dt, do, dh, dl, dc, dv = struct.unpack_from('<IiiiiI', raw, off); t += dt
        o, h, l, c = px+do/100, px+dh/100, px+dl/100, px+dc/100
        K.append((t, o, h, l, c, dv/100)); px = c; off += 24
    return K

K = load('history/btc-5m-5y.bin.gz')

def rs(K, B):
    out = []
    for i in range(0, len(K) - B, B):
        ch = K[i:i+B]
        out.append((ch[0][0], max(x[2] for x in ch), min(x[3] for x in ch), ch[-1][4]))
    return out

def ema(a, n):
    k = 2/(n+1); e = a[0]; out = []
    for v in a: e = v*k + e*(1-k); out.append(e)
    return out

def sma(a, n):
    out = []; s = 0
    for i, v in enumerate(a):
        s += v
        if i >= n: s -= a[i-n]
        out.append(s/min(i+1, n))
    return out

def rsi(a, n):
    g = l = 0; out = [50.0]*len(a)
    for i in range(1, len(a)):
        d = a[i]-a[i-1]
        g = (g*(n-1) + max(d, 0))/n; l = (l*(n-1) + max(-d, 0))/n
        out[i] = 100 - 100/(1+g/l) if l else 100
    return out

def atr_of(b, n):
    tr = [b[0][1]-b[0][2]]
    for i in range(1, len(b)):
        tr.append(max(b[i][1]-b[i][2], abs(b[i][1]-b[i-1][3]), abs(b[i][2]-b[i-1][3])))
    return ema(tr, n)

def backtest(b, sig, stop_mult, atr, fee=0.0004, start=0):
    pos = 0; entry = 0; stop = 0; R = []
    for i in range(max(start, 60), len(b)):
        if pos:
            hit = (pos > 0 and b[i][2] <= stop) or (pos < 0 and b[i][1] >= stop)
            flip = sig[i] == -pos
            if hit or flip:
                px = stop if hit else b[i][3]
                R.append(pos*(px-entry)/abs(entry-stop) - 2*fee*b[i][3]/abs(entry-stop)); pos = 0
        if not pos and sig[i] and atr[i] > 0:
            pos = sig[i]; entry = b[i][3]; stop = entry - pos*stop_mult*atr[i]
    if pos: R.append(pos*(b[-1][3]-entry)/abs(entry-stop) - 2*fee*b[-1][3]/abs(entry-stop))
    return R

def stats(R):
    if not R: return dict(n=0, wr=0, pf=0, tot=0, cagr=0, dd=0)
    n = len(R); w = sum(1 for r in R if r > 0)
    gw = sum(r for r in R if r > 0); gl = -sum(r for r in R if r <= 0)
    eq = 1; peak = 1; dd = 0
    for r in R:
        eq *= 1 + 0.01*r; peak = max(peak, eq); dd = max(dd, 1-eq/peak)
    return dict(n=n, wr=w/n, pf=(gw/gl if gl else 9.99), tot=sum(R), cagr=100*(eq**(1/5)-1), dd=100*dd)

def build(tf):
    B = {'15m': 3, '1h': 12, '4h': 48, '1d': 288}[tf]
    return rs(K, B)

def strategies(b):
    C = [x[3] for x in b]; Hh = [x[1] for x in b]; Ll = [x[2] for x in b]
    n = len(b); out = []
    E = {p: ema(C, p) for p in (5, 10, 12, 20, 26, 30, 50, 100, 200)}
    for f, s in [(5,20),(10,30),(12,26),(20,50),(50,100),(20,100)]:
        sig = [1 if E[f][i] > E[s][i] else -1 for i in range(n)]
        out.append((f'ema {f}/{s}', sig, 2.0))
    for N in (20, 55, 100):
        hi = [max(Hh[max(0,i-N):i]) if i else Hh[0] for i in range(n)]
        lo = [min(Ll[max(0,i-N):i]) if i else Ll[0] for i in range(n)]
        sig = [0]*n; pos = 0
        for i in range(1, n):
            if pos <= 0 and C[i] > hi[i]: pos = 1
            elif pos >= 0 and C[i] < lo[i]: pos = -1
            sig[i] = pos
        out.append((f'donchian {N}', sig, 2.0))
    for N in (24, 72, 168, 720):
        if N >= n: continue
        sig = [0]*n
        for i in range(N, n):
            sig[i] = 1 if C[i] > C[i-N] else -1
        out.append((f'mom {N}', sig, 2.0))
    R2 = rsi(C, 2); R14 = rsi(C, 14); MA200 = E[200]
    sig = [0]*n; pos = 0
    for i in range(1, n):
        if pos == 0 and C[i] > MA200[i] and R2[i] < 5: pos = 1
        elif pos == 1 and R2[i] > 60: pos = 0
        elif pos == 1 and C[i] < MA200[i]: pos = 0
        sig[i] = pos
    out.append(('rsi2 dip', sig, 2.0))
    mid = sma(C, 20); sd = [0]*n
    for i in range(n):
        m = mid[i]; v = sum((C[j]-m)**2 for j in range(max(0,i-19), i+1))/min(i+1, 20); sd[i] = math.sqrt(v)
    sig = [0]*n; pos = 0
    for i in range(1, n):
        if pos == 0 and C[i] > MA200[i] and C[i] < mid[i]-2*sd[i]: pos = 1
        elif pos == 1 and C[i] >= mid[i]: pos = 0
        elif pos == 1 and C[i] < MA200[i]: pos = 0
        sig[i] = pos
    out.append(('bb fade', sig, 2.0))
    A = atr_of(b, 14)
    for k in (1.0, 2.0):
        sig = [0]*n; pos = 0
        for i in range(1, n):
            if pos == 0 and C[i] > C[i-1] + k*A[i]: pos = 1
            elif pos == 0 and C[i] < C[i-1] - k*A[i]: pos = -1
            elif pos > 0 and C[i] < C[i-1] - k*A[i]: pos = -1
            elif pos < 0 and C[i] > C[i-1] + k*A[i]: pos = 1
            sig[i] = pos
        out.append((f'atr breakout {k}', sig, 2.0))
    random.seed(7)
    out.append(('random control', [random.choice([1,-1]) for _ in range(n)], 2.0))
    return out

def sweep(tf):
    b = build(tf); A = atr_of(b, 14); n = len(b); cut = int(n*0.6)
    rows = []
    for name, sig, sm in strategies(b):
        # in-sample: bars [60, cut); out-of-sample: [cut, n)
        pos = 0; entry = 0; stop = 0; Ris = []; Roos = []
        for i in range(60, n):
            if pos:
                hit = (pos > 0 and b[i][2] <= stop) or (pos < 0 and b[i][1] >= stop)
                flip = sig[i] == -pos
                if hit or flip:
                    px = stop if hit else b[i][3]
                    r = pos*(px-entry)/abs(entry-stop) - 2*0.0004*b[i][3]/abs(entry-stop)
                    (Ris if i < cut else Roos).append(r); pos = 0
            if not pos and sig[i] and A[i] > 0:
                pos = sig[i]; entry = b[i][3]; stop = entry - pos*sm*A[i]
        if pos:
            r = pos*(b[-1][3]-entry)/abs(entry-stop) - 2*0.0004*b[-1][3]/abs(entry-stop)
            Roos.append(r)
        si, so = stats(Ris), stats(Roos)
        rows.append((name, si, so))
    return rows

for tf in ('1h', '4h'):
    rows = sweep(tf)
    print('\n=== %s: in-sample (first 60%%) vs out-of-sample (last 40%%) ===' % tf)
    print('%-18s %5s %5s %5s | %5s %5s %5s %6s %6s' % ('strategy','ISn','ISpf','ISwr','OSn','OSpf','OSwr','OSCAGR','OSdd'))
    for name, si, so in sorted(rows, key=lambda r: -r[1]['pf']):
        print('%-18s %5d %5.2f %5.0f | %5d %5.2f %5.0f %6.1f %6.1f' % (
            name, si['n'], si['pf'], si['wr']*100, so['n'], so['pf'], so['wr']*100, so['cagr'], so['dd']))

# ---- walk forward: pick last year's winner, trade next year ----
print('\n=== 4h walk-forward: trade the previous year\'s best ===')
b = build('4h'); A = atr_of(b, 14); n = len(b)
names = [x[0] for x in strategies(b)]
Rall = {}
for name, sig, sm in strategies(b):
    pos = 0; entry = 0; stop = 0; R = []
    for i in range(60, n):
        if pos:
            hit = (pos > 0 and b[i][2] <= stop) or (pos < 0 and b[i][1] >= stop)
            flip = sig[i] == -pos
            if hit or flip:
                px = stop if hit else b[i][3]
                R.append((i, pos*(px-entry)/abs(entry-stop) - 2*0.0004*b[i][3]/abs(entry-stop))); pos = 0
        if not pos and sig[i] and A[i] > 0:
            pos = sig[i]; entry = b[i][3]; stop = entry - pos*sm*A[i]
    Rall[name] = R
years = {}
for i, r in Rall[names[0]]:
    years.setdefault(__import__('datetime').datetime.fromtimestamp(b[i][0], __import__('datetime').UTC).year, []).append(i)
ys = sorted(years)
def pf(rs):
    gw = sum(r for r in rs if r > 0); gl = -sum(r for r in rs if r <= 0)
    return gw/gl if gl else 0.0
wf = []; picks = []
for k in range(1, len(ys)):
    prev, cur = ys[k-1], ys[k]
    scored = []
    for nm in names:
        rs = [r for i, r in Rall[nm] if b[i][0] and __import__('datetime').datetime.fromtimestamp(b[i][0], __import__('datetime').UTC).year == prev]
        if len(rs) >= 5: scored.append((pf(rs), nm))
    if not scored: continue
    best = max(scored)[1]
    rs = [r for i, r in Rall[best] if __import__('datetime').datetime.fromtimestamp(b[i][0], __import__('datetime').UTC).year == cur]
    wf += rs; picks.append((cur, best, pf(rs), len(rs)))
for y, nm, p, c in picks:
    print('  %d  picked %-18s  PF %.2f  (%d trades)' % (y, nm, p, c))
print('  chained PF %.2f  totalR %+.1f  trades %d' % (pf(wf), sum(wf), len(wf)))
for nm in ('ema 20/50', 'ema 20/100', 'donchian 100', 'atr breakout 2.0'):
    rs = [r for _, r in Rall[nm]]
    print('  always %-18s PF %.2f  totalR %+.1f  trades %d' % (nm, pf(rs), sum(rs), len(rs)))

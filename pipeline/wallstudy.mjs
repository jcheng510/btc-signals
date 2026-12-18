#!/usr/bin/env node
// What happens after a wall is pulled, by how many times it has come back.
// Reads data/walls.json, joins hourly OKX candles, prints one row per bucket.
//
//   node pipeline/wallstudy.mjs
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flicker, study, crossStudy } from './lib/walls.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const API = 'https://www.okx.com/api/v5';

export async function candles(bar = '1H', limit = 300, fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/market/candles?instId=BTC-USDT&bar=${bar}&limit=${limit}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('candles ' + r.status);
  const j = await r.json();
  return (j.data || []).map(c => ({ t: Number(c[0]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]) })).sort((a, b) => a.t - b.t);
}

const pct = x => (x * 100).toFixed(2) + '%';

async function main() {
  const { rows = [] } = JSON.parse(await readFile(resolve(HERE, '../data/walls.json'), 'utf8'));
  if (rows.length < 12) { console.log('need at least an hour of snapshots, have ' + rows.length); return; }
  const cs = await candles();
  const res = study(rows, cs);
  const seen = flicker(rows);
  const noisy = [...seen.entries()].filter(([, f]) => f.n >= 3).sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  console.log('snapshots ' + rows.length + ', hours ' + ((rows.at(-1).t - rows[0].t) / 36e5).toFixed(1));
  if (noisy.length) console.log('levels that came back 3+ times: ' + noisy.map(([px, f]) => px + ' (' + f.n + '×)').join(', '));
  const cross = crossStudy(rows, cs);
  console.log('\nwalls on      n   minutes alive   through in 1h');
  for (const [k, label] of [['both', 'both books'], ['one', 'one book  '], ['unknown', 'no 2nd book']]) {
    const c = cross[k];
    if (!c.n) continue;
    console.log(label.padEnd(12) + String(c.n).padStart(5) + String(c.minutes).padStart(14) + '   ' + (c.through == null ? '—' : c.through + '%'));
  }
  console.log('\npulls    n    1h up   1h move    4h up   4h move   24h up   24h move');
  for (const b of ['1', '2', '3+']) {
    const c1 = res[1][b], c4 = res[4][b], c24 = res[24][b];
    if (!c1) continue;
    const cell = c => c ? pct(c.up / c.n).padStart(6) + ' ' + pct(c.sum / c.n).padStart(8) : '     —        —';
    console.log(b.padEnd(6) + String(c1.n).padStart(5) + ' ' + cell(c1) + '  ' + cell(c4) + '  ' + cell(c24));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });

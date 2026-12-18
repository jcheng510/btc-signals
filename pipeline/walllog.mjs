#!/usr/bin/env node
// One snapshot of the top of the book every five minutes, so a wall that is
// pulled and put back can be counted later. Keeps the three biggest orders a
// side, not just the nearest, so a wall that stays put is not mistaken for a
// pull. Writes data/walls.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as okx from './feeds/okx.mjs';
import * as binance from './feeds/binance.mjs';
import { topWalls } from './lib/walls.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../data/walls.json');
const KEEP = 7 * 24 * 12; // five-minute rows for a week

export async function snapshot(fetchImpl = fetch) {
  const [inst, book, bn] = await Promise.all([
    okx.instrument('BTC-USDT-SWAP', fetchImpl),
    okx.book('BTC-USDT-SWAP', 400, fetchImpl),
    // A missing second book must not cost the row, so it is allowed to fail.
    binance.depth('BTCUSDT', 500, fetchImpl).catch(() => null)
  ]);
  const w = topWalls(book, { ctVal: inst.ctVal });
  const b = bn && topWalls(bn);
  return {
    t: Math.floor(Date.now() / 3e5) * 3e5, px: w.mid, bid: w.bid, ask: w.ask, bids: w.bids, asks: w.asks,
    bn: b ? { src: bn.src, bid: b.bid, ask: b.ask, bids: b.bids, asks: b.asks } : null
  };
}

async function main() {
  const row = await snapshot();
  let rows = [];
  try { rows = JSON.parse(await readFile(OUT, 'utf8')).rows || []; } catch {}
  if (!rows.some(r => r.t === row.t)) rows.push(row);
  rows = rows.slice(-KEEP);
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify({ asOf: new Date(row.t).toISOString(), rows }, null, 0) + '\n');
  console.log('walls', row.t, row.px, row.bid && row.bid.px, row.ask && row.ask.px, 'binance', row.bn ? row.bn.src : 'none');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });

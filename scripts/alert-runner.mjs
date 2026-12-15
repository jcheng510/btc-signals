// Checks the day and swing calls whether or not a browser is open, and pushes
// to the phone when a call changes. Run by .github/workflows/alerts.yml.
//
// The rule is not copied here: it is read out of index.html's own Backtest
// block, so the alert can never drift from what the page shows.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = await readFile(path.join(root, 'index.html'), 'utf8');
const statePath = path.join(root, '.alert-state.json');
const dry = process.argv.includes('--dry');

const script = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(b => b.includes('const Backtest'));
if (!script) throw new Error('Could not find the Backtest block in index.html');
const Backtest = new Function(script + '\nreturn Backtest;')();

const topic = (html.match(/const TOPIC = '([^']+)'/) || [])[1];
if (!topic) throw new Error('Could not find TOPIC in index.html');

const TF = { '30m': 18e5, '4h': 144e5 };
const STYLES = { day: '30m', swing: '4h' };

async function candles(tf, n = 500) {
  const now = Date.now();
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'candleSnapshot', req: { coin: 'BTC', interval: tf, startTime: now - n * TF[tf], endTime: now } }),
  });
  if (!r.ok) throw new Error('Hyperliquid ' + r.status);
  return (await r.json()).map(x => ({ t: x.t, o: +x.o, h: +x.h, l: +x.l, c: +x.c, v: +x.v }))
    .filter(x => [x.o, x.h, x.l, x.c].every(Number.isFinite));
}

const f0 = n => Math.round(n).toLocaleString('en-US');
const say = side => side > 0 ? 'LONG' : 'SHORT';

async function push(title, message, side) {
  if (dry) return console.log('[dry]', title, '|', message);
  const r = await fetch('https://ntfy.sh/', {
    method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ topic, title, message, tags: [side > 0 ? 'green_circle' : 'red_circle'], click: 'https://jcheng510.github.io/btc-signals/' }),
  });
  if (!r.ok) throw new Error('ntfy ' + r.status);
}

let state = {};
try { state = JSON.parse(await readFile(statePath, 'utf8')); } catch {}

let changed = false;
for (const [name, tf] of Object.entries(STYLES)) {
  const sig = Backtest.bestSignal(await candles(tf));
  const before = state[name] ?? null;
  console.log(name, tf, 'side', sig.side, 'score', sig.score, 'was', before);
  if (sig.side && sig.side !== before) {
    const label = name === 'day' ? 'Day trade' : 'Swing';
    await push(
      label + ': ' + say(sig.side) + ' BTC at ' + f0(sig.entry),
      'Stop ' + f0(sig.stop) + '. ' + (sig.exit ? 'Exit when the score flips, about ' + f0(sig.exit) + '. ' : '') + 'Score ' + Math.round(sig.score) + '.'
    );
    state[name] = sig.side;
    changed = true;
  } else if (!sig.side && before !== null) {
    state[name] = null;
    changed = true;
  }
}

if (changed && !dry) await writeFile(statePath, JSON.stringify(state, null, 2) + '\n');
console.log(changed ? 'call changed' : 'no change');

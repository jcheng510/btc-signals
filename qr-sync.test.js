// Phone sharing is a code, not a copied link: the payload the code carries,
// the merge a scanned book goes through, and the absence of the old block.
// Payload helpers are compiled from the page's own source, so what is tested
// here is what the page runs.
const { test } = require('node:test');
const fs = require('fs');
const assert = require('assert');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');

function grab(name) {
  const at = html.indexOf('function ' + name + '(');
  assert.ok(at > 0, name + ' is missing from index.html');
  let depth = 0;
  const i = html.indexOf(') {', at) + 2;
  for (let j = i; j < html.length; j++) {
    if (html[j] === '{') depth++;
    else if (html[j] === '}' && --depth === 0) return html.slice(at, j + 1);
  }
  throw new Error(name + ' never closes');
}

// The payload segment: base64url + deflate pack/unpack, exactly as written.
const segAt = html.indexOf('const b64u');
const segEndMark = 'return JSON.parse(await new Response(s).text()); }';
const segEnd = html.indexOf(segEndMark);
assert.ok(segAt > 0 && segEnd > segAt, 'payload segment is missing');
const { pack, unpack } = new Function(html.slice(segAt, segEnd + segEndMark.length) + '; return { pack, unpack };')();
const mergeBook = new Function(grab('mergeBook') + '; return mergeBook;')();

const BOOK = {
  start: 10000, bal: 10420.5, seq: 4,
  pos: [{ id: 3, side: 1, qty: 0.02, entry: 49424 }],
  hist: [
    { id: 1, side: 1, qty: 0.01, entry: 48000, exit: 49424, pnl: 14.24, tOpen: 1000, tClose: 2000 },
    { id: 2, side: -1, qty: 0.01, entry: 51000, exit: 49421, pnl: 15.79, tOpen: 3000, tClose: 4000 },
  ],
};

test('the code payload round-trips a book whole', async () => {
  const packed = await pack(BOOK);
  assert.match(packed, /^[A-Za-z0-9_-]+$/, 'payload is base64url, safe in a link hash');
  assert.deepStrictEqual(await unpack(packed), BOOK);
});

test('a scanned book merges once, and only once', () => {
  const empty = { hist: [], pos: [] };
  const first = mergeBook(empty, BOOK);
  assert.strictEqual(first.added, 2);
  assert.strictEqual(first.addedPos, 1);
  const second = mergeBook(first, BOOK);
  assert.strictEqual(second.added, 0, 'rescanning adds no closed trades twice');
  assert.strictEqual(second.addedPos, 0, 'rescanning adds no open trades twice');
  assert.strictEqual(second.hist.length, 2);
  assert.strictEqual(second.pos.length, 1);
});

test('a merge keeps local trades the scan does not carry', () => {
  const local = { hist: [{ id: 9, tOpen: 500, tClose: 600 }], pos: [{ id: 8 }] };
  const m = mergeBook(local, BOOK);
  assert.strictEqual(m.added, 2);
  assert.strictEqual(m.hist.length, 3);
  assert.strictEqual(m.hist[0].id, 9, 'older local trade stays, sorted by close');
  assert.strictEqual(m.pos.length, 2);
});

test('the old sync block is gone and the code is what remains', () => {
  for (const gone of ['pSyncUrl', 'pSyncCode', 'pSyncSave', 'Sync address', 'Copy the link',
    'This device keeps the book', 'same on both', 'Add a trade and the code for your phone shows up here',
    'Too much history for one code. Copy the link below instead.', 'id="pSend"', 'id="psync"']) {
    assert.ok(!html.includes(gone), 'still present: ' + gone);
  }
  assert.ok(html.includes('id="pQrCode"'), 'the code has a home in the card');
  assert.ok(html.includes('paintQr()'), 'the code repaints');
  assert.ok(html.includes('vendor/qrcode.js'), 'the vendored code maker is loaded, no CDN');
  assert.ok(html.includes("location.hash.startsWith('#trades-')"), 'a scanned link imports on load');
  assert.ok(html.includes('history.replaceState'), 'the hash is stripped after import');
});

// Real trading on Hyperliquid: message encoding, order building, risk sizing and
// the two calls the page makes. Pure functions only, so the tests can check every
// byte without a browser, a key or a network.
//
// Signing is the venue's own scheme: keccak256(msgpack(action) + nonce + vault
// flag), wrapped in an EIP-712 "Agent" struct and signed by an agent wallet.
// Docs: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing
const HLTrade = (() => {
  const API = { main: 'https://api.hyperliquid.xyz', test: 'https://api.hyperliquid-testnet.xyz' };
  const DOMAIN = { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' };
  const AGENT_TYPES = { Agent: [{ name: 'source', type: 'string' }, { name: 'connectionId', type: 'bytes32' }] };

  // ---- keccak256 (the only hash the venue uses) ----
  const MASK = (1n << 64n) - 1n;
  const RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n];
  const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];

  function permute(A) {
    for (let round = 0; round < 24; round++) {
      const C = new Array(5), D = new Array(5);
      for (let x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
      for (let x = 0; x < 5; x++) {
        const n = C[(x + 1) % 5];
        D[x] = C[(x + 4) % 5] ^ (((n << 1n) | (n >> 63n)) & MASK);
      }
      for (let i = 0; i < 25; i++) A[i] ^= D[i % 5];
      const B = new Array(25);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) {
        const v = A[x + 5 * y], r = ROT[x + 5 * y];
        B[y + 5 * ((2 * x + 3 * y) % 5)] = r === 0 ? v : (((v << BigInt(r)) | (v >> BigInt(64 - r))) & MASK);
      }
      for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
        A[x + 5 * y] = B[x + 5 * y] ^ ((~B[(x + 1) % 5 + 5 * y] & MASK) & B[(x + 2) % 5 + 5 * y]);
      }
      A[0] ^= RC[round];
    }
    return A;
  }

  function keccak(bytes) {
    const rate = 136, A = new Array(25).fill(0n);
    const pad = new Uint8Array((Math.floor(bytes.length / rate) + 1) * rate);
    pad.set(bytes); pad[bytes.length] = 0x01; pad[pad.length - 1] |= 0x80;
    for (let off = 0; off < pad.length; off += rate) {
      for (let i = 0; i < rate / 8; i++) {
        let lane = 0n;
        for (let b = 7; b >= 0; b--) lane = (lane << 8n) | BigInt(pad[off + i * 8 + b]);
        A[i] ^= lane;
      }
      permute(A);
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 4; i++) for (let b = 0; b < 8; b++) out[i * 8 + b] = Number((A[i] >> BigInt(8 * b)) & 0xffn);
    return out;
  }
  const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join('');
  const keccakHex = a => '0x' + hex(keccak(a));

  // ---- msgpack: maps keep insertion order, which is what the venue hashes ----
  function pack(v) {
    if (v === null || v === undefined) return [0xc0];
    if (v === true) return [0xc3];
    if (v === false) return [0xc2];
    if (typeof v === 'number') {
      if (Number.isInteger(v) && v >= 0 && v < 0x80) return [v];
      if (Number.isInteger(v) && v >= -32 && v < 0) return [0x100 + v];
      const b = [];
      if (Number.isInteger(v) && v >= 0) {
        if (v < 0x100) b.push(0xcc); else if (v < 0x10000) b.push(0xcd); else if (v < 0x100000000) b.push(0xce); else b.push(0xcf);
        for (let s = (b[0] === 0xcc ? 8 : b[0] === 0xcd ? 16 : b[0] === 0xce ? 32 : 64) - 8; s >= 0; s -= 8) b.push(Math.floor(v / 2 ** s) & 0xff);
      } else {
        if (v >= -0x80) b.push(0xd0, v & 0xff);
        else if (v >= -0x8000) { b.push(0xd1); for (let s = 8; s >= 0; s -= 8) b.push(Math.floor((v >> s) & 0xff)); }
        else { b.push(0xd2); for (let s = 24; s >= 0; s -= 8) b.push(Math.floor((v >> s) & 0xff)); }
      }
      return b;
    }
    if (typeof v === 'string') {
      const s = Array.from(v, c => c.charCodeAt(0));
      const b = [];
      if (s.length < 32) b.push(0xa0 + s.length);
      else if (s.length < 0x100) b.push(0xd9, s.length);
      else { b.push(0xda, (s.length >> 8) & 0xff, s.length & 0xff); }
      return b.concat(s);
    }
    if (Array.isArray(v)) {
      const b = v.length < 16 ? [0x90 + v.length] : v.length < 0x10000 ? [0xdc, (v.length >> 8) & 0xff, v.length & 0xff] : [0xdd, 0, 0, 0, 0];
      if (v.length >= 0x10000) { b[1] = (v.length >>> 24) & 0xff; b[2] = (v.length >>> 16) & 0xff; b[3] = (v.length >>> 8) & 0xff; b[4] = v.length & 0xff; }
      return v.reduce((acc, x) => acc.concat(pack(x)), b);
    }
    const keys = Object.keys(v);
    const b = keys.length < 16 ? [0x80 + keys.length] : [0xde, (keys.length >> 8) & 0xff, keys.length & 0xff];
    return keys.reduce((acc, k) => acc.concat(pack(k), pack(v[k])), b);
  }

  // ---- numbers the venue accepts: 5 significant figures, no trailing zeros ----
  function trim(s) {
    if (!s.includes('.')) return s;
    const t = s.replace(/\.?0+$/, '');
    return t === '-0' ? '0' : t;
  }
  function fmtPx(px, szDecimals = 0) {
    if (!(px > 0)) throw new Error('Price has to be above zero.');
    const sig = Number(px.toPrecision(5));
    const dp = Math.max(0, 6 - szDecimals);
    return trim(sig.toFixed(dp));
  }
  function fmtSz(sz, szDecimals = 5) {
    const t = trim(Number(sz).toFixed(szDecimals));
    if (!(Number(t) > 0)) throw new Error('Size is too small to send.');
    return t;
  }

  // ---- the action the venue signs ----
  const limitOrder = ({ a, buy, px, sz, reduce = false }) => ({ a, b: buy, p: px, s: sz, r: reduce, t: { limit: { tif: 'Ioc' } } });
  const triggerOrder = ({ a, buy, triggerPx, sz, tpsl }) => ({ a, b: buy, p: triggerPx, s: sz, r: true, t: { trigger: { isMarket: true, triggerPx, tpsl } } });
  const orderAction = (orders, grouping = 'na') => ({ type: 'order', orders, grouping });
  const cancelAction = cancels => ({ type: 'cancel', cancels });
  const leverageAction = ({ a, leverage, cross = true }) => ({ type: 'updateLeverage', asset: a, isCross: cross, leverage });

  function actionHash(action, nonce) {
    const bytes = pack(action);
    const buf = new Uint8Array(bytes.length + 9);
    buf.set(bytes);
    let n = BigInt(nonce);
    for (let i = 7; i >= 0; i--) { buf[bytes.length + i] = Number(n & 0xffn); n >>= 8n; }
    return keccakHex(buf);
  }

  const word = s => keccak(new TextEncoder().encode(s));
  const addressWord = () => new Uint8Array(32);
  function typedDigest(connectionId, testnet) {
    const domType = word('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)');
    const domParts = [domType, word('Exchange'), word('1')];
    const chain = new Uint8Array(32); chain[30] = (1337 >> 8) & 0xff; chain[31] = 1337 & 0xff;
    const dom = keccak(concat(domParts[0], domParts[1], domParts[2], chain, addressWord()));
    const agentType = word('Agent(string source,bytes32 connectionId)');
    const source = word(testnet ? 'b' : 'a');
    const cid = hexToBytes(connectionId);
    const struct = keccak(concat(agentType, source, cid));
    return keccakHex(concat(new Uint8Array([0x19, 0x01]), dom, struct));
  }
  function concat(...arrs) {
    const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0));
    let o = 0;
    for (const a of arrs) { out.set(a, o); o += a.length; }
    return out;
  }
  function hexToBytes(h) {
    const s = h.replace(/^0x/, '');
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  // The payload the venue expects. `sign` is ethers' Wallet.signTypedData.
  async function signAction(sign, action, nonce, testnet) {
    const connectionId = actionHash(action, nonce);
    const sig = await sign(DOMAIN, AGENT_TYPES, { source: testnet ? 'b' : 'a', connectionId });
    return { action, nonce, signature: { r: sig.slice(0, 66), s: '0x' + sig.slice(66, 130), v: parseInt(sig.slice(130, 132), 16) } };
  }

  // ---- sizing ----
  function sizeFor({ equity, riskPct, entry, stop }) {
    const riskUsd = equity * riskPct / 100;
    const perUnit = Math.abs(entry - stop);
    if (!(perUnit > 0)) throw new Error('Stop has to be away from the entry.');
    const qty = riskUsd / perUnit;
    return { qty, notional: qty * entry, riskUsd, maxLoss: riskUsd };
  }
  function capCheck({ notional, spentToday, maxOrder, maxDay }) {
    if (!(notional > 0)) return { ok: false, why: 'Nothing to send.' };
    if (notional > maxOrder) return { ok: false, why: 'This order is $' + Math.round(notional) + ', over your $' + Math.round(maxOrder) + ' limit for one order.' };
    if (spentToday + notional > maxDay) return { ok: false, why: 'This would take today to $' + Math.round(spentToday + notional) + ', over your $' + Math.round(maxDay) + ' daily limit.' };
    return { ok: true };
  }

  // ---- the two calls ----
  async function info(base, body) {
    const r = await fetch(base + '/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('Hyperliquid said ' + r.status);
    return r.json();
  }
  async function send(base, payload) {
    const r = await fetch(base + '/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Hyperliquid said ' + r.status);
    if (j.status === 'err') throw new Error(j.response || 'The venue refused the order.');
    return j;
  }

  // The account behind an agent key, and its BTC position.
  async function accountOf(base, address) {
    const role = await info(base, { type: 'userRole', user: address });
    return role && role.data && role.data.user ? role.data.user : null;
  }
  function btcPosition(state) {
    const out = { szi: 0, entryPx: null, upnl: 0, accountValue: Number(state && state.marginSummary && state.marginSummary.accountValue || 0) };
    for (const ap of (state && state.assetPositions) || []) {
      const p = ap.position || ap;
      if (p.coin !== 'BTC') continue;
      out.szi = Number(p.szi || 0);
      out.entryPx = p.entryPx ? Number(p.entryPx) : null;
      out.upnl = Number(p.unrealizedPnl || 0);
    }
    return out;
  }

  return {
    API, DOMAIN, AGENT_TYPES, keccak, keccakHex, pack, trim, fmtPx, fmtSz,
    limitOrder, triggerOrder, orderAction, cancelAction, leverageAction,
    actionHash, typedDigest, signAction, sizeFor, capCheck, info, send, accountOf, btcPosition,
  };
})();
if (typeof module !== 'undefined') module.exports = HLTrade;

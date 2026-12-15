// Practice-book sync. One small JSON file per sync code, no accounts:
// the code is the secret, so anyone who has it can read and write that book.
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORT = +process.env.PORT || 8787;
const MAX = 200 * 1024;
const CODE = /^[a-z0-9]{6,40}$/;
const ALLOW = process.env.ALLOW_ORIGIN || '*';

fs.mkdirSync(DIR, { recursive: true });
const file = (code) => path.join(DIR, code + '.json');

const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', ALLOW);
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
};

const send = (res, code, body) => {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(s);
};

http.createServer((req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const m = /^\/book\/([^/]+)$/.exec(req.url.split('?')[0]);
  if (!m) return send(res, 404, { error: 'not found' });
  const code = m[1];
  if (!CODE.test(code)) return send(res, 400, { error: 'bad code' });

  if (req.method === 'GET') {
    fs.readFile(file(code), 'utf8', (err, txt) => {
      if (err) return send(res, 404, { error: 'no book' });
      try { send(res, 200, JSON.parse(txt)); } catch { send(res, 500, { error: 'broken book' }); }
    });
    return;
  }

  if (req.method === 'PUT') {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX) { req.destroy(); return send(res, 413, { error: 'too big' }); }
      chunks.push(c);
    });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { error: 'bad json' }); }
      if (!body || typeof body.book !== 'object') return send(res, 400, { error: 'no book' });
      const out = { book: body.book, updatedAt: Date.now() };
      fs.writeFile(file(code), JSON.stringify(out), (err) => {
        if (err) return send(res, 500, { error: 'write failed' });
        send(res, 200, { ok: true, updatedAt: out.updatedAt });
      });
    });
    return;
  }

  send(res, 405, { error: 'method' });
}).listen(PORT, () => console.log('sync on :' + PORT + ', data in ' + DIR));

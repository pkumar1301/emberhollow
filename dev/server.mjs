// Local test server: serves the game and the /api functions the way Vercel does, backed by a local
// redis-server through a small Upstash-style REST bridge. Not deployed (see .vercelignore).
//   redis-server --port 6390 --daemonize yes
//   SESSION_SECRET=dev-secret-1234567890 ADMIN_KEY=dev-admin-key-1 MAIL_DEV_LOG=1 node dev/server.mjs
// With MAIL_DEV_LOG=1, email codes are printed and listed at /__dev/outbox instead of being sent.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +(process.env.PORT || 8790), BRIDGE = PORT + 1, REDIS_PORT = +(process.env.REDIS_PORT || 6390);

// ---- minimal RESP client ----
function redisCall(args) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(REDIS_PORT, '127.0.0.1');
    let buf = Buffer.alloc(0);
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      try { const [v, end] = parse(buf, 0); if (end != null) { sock.end(); resolve(v); } } catch (e) { if (e !== 'more') { sock.end(); reject(e); } }
    });
    sock.on('error', reject);
    sock.write('*' + args.length + '\r\n' + args.map(a => { const s = Buffer.from(String(a)); return '$' + s.length + '\r\n' + s + '\r\n'; }).join(''));
  });
}
function parse(b, i) {
  const nl = b.indexOf('\r\n', i); if (nl < 0) throw 'more';
  const t = String.fromCharCode(b[i]), line = b.slice(i + 1, nl).toString();
  if (t === '+') return [line, nl + 2];
  if (t === '-') return [{ error: line }, nl + 2];
  if (t === ':') return [+line, nl + 2];
  if (t === '$') { const n = +line; if (n < 0) return [null, nl + 2]; if (b.length < nl + 2 + n + 2) throw 'more'; return [b.slice(nl + 2, nl + 2 + n).toString(), nl + 2 + n + 2]; }
  if (t === '*') { const n = +line; if (n < 0) return [null, nl + 2]; const out = []; let j = nl + 2; for (let k = 0; k < n; k++) { const [v, e] = parse(b, j); out.push(v); j = e; } return [out, j]; }
  throw new Error('bad RESP');
}
const wrap = v => v && v.error ? { error: v.error } : { result: v };
http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const cmds = JSON.parse(raw);
  const out = req.url === '/pipeline' ? await Promise.all(cmds.map(c => redisCall(c).then(wrap))) : wrap(await redisCall(cmds));
  res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(out));
}).listen(BRIDGE, '127.0.0.1');

process.env.KV_REST_API_URL = 'http://127.0.0.1:' + BRIDGE;
process.env.KV_REST_API_TOKEN = 'local';

// ---- Vercel-like app server ----
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.py': 'text/plain', '.json': 'application/json', '.hdr': 'application/octet-stream', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__dev/outbox') { // codes "sent" with MAIL_DEV_LOG=1
    const { devOutbox } = await import(pathToFileURL(path.join(ROOT, 'api', '_mail.js')).href);
    res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(devOutbox));
  }
  if (url.pathname.startsWith('/api/')) {
    const file = path.join(ROOT, 'api', url.pathname.slice(5).replace(/[^a-z0-9_-]/gi, '') + '.js');
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('{}'); }
    let raw = ''; for await (const c of req) raw += c;
    req.body = raw ? (() => { try { return JSON.parse(raw); } catch { return raw; } })() : undefined;
    req.query = Object.fromEntries(url.searchParams);
    res.status = c => { res.statusCode = c; return res; };
    res.json = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    const mod = await import(pathToFileURL(file).href);
    return mod.default(req, res);
  }
  let p = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', TYPES[path.extname(p)] || 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('http://127.0.0.1:' + PORT));

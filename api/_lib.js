// Shared server code for the game's API (Vercel functions). Files starting with _ are not routes.
// Storage: Upstash Redis over its REST API (no npm packages needed).
import crypto from 'node:crypto';

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SECRET = process.env.SESSION_SECRET || '';

export const BOARDS = ['victory', 'fast', 'furthest'];
export const APPROACHES = ['all', 'dragon', 'military', 'hybrid'];
export const PERIODS = ['week', 'month', 'year', 'all'];

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// ---------- Redis ----------
async function call(path, body) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new HttpError(503, 'Online features are not set up yet.');
  const r = await fetch(REDIS_URL.replace(/\/$/, '') + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw new Error('Redis error ' + r.status + ': ' + JSON.stringify(data));
  return data;
}
// Every key is stored under this prefix, so Emberhollow can share one Redis database with other games
// (the free Upstash plan allows one database). Every command used here takes its key as the first
// argument, except DEL, which may take several.
export const KEY_PREFIX = process.env.KEY_PREFIX ?? 'eh:';
export function prefixed(cmd) {
  const c = cmd.map(String);
  if (c[0].toUpperCase() === 'DEL') return [c[0], ...c.slice(1).map(k => KEY_PREFIX + k)];
  if (c.length > 1) c[1] = KEY_PREFIX + c[1];
  return c;
}
export async function redis(...cmd) {
  const d = await call('', prefixed(cmd));
  if (d.error) throw new Error('Redis: ' + d.error);
  return d.result;
}
export async function pipeline(cmds) {
  if (!cmds.length) return [];
  const d = await call('/pipeline', cmds.map(prefixed));
  return d.map(x => { if (x.error) throw new Error('Redis: ' + x.error); return x.result; });
}

// ---------- HTTP helpers ----------
export function handler(methods, fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!methods.includes(req.method)) throw new HttpError(405, 'Method not allowed');
      const out = await fn(req, res);
      res.status(200).json(out ?? { ok: true });
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      res.status(status).json({ error: status === 500 ? 'Server error. Try again in a moment.' : err.message, ...(err.savedAt ? { savedAt: err.savedAt } : {}) });
    }
  };
}
export function body(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b !== 'object') throw new HttpError(400, 'Bad request');
  return b;
}
export const clientIp = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';

// Fixed-window rate limit. Throws 429 when `limit` is passed within `seconds`.
export async function rateLimit(key, limit, seconds, message = 'Too many attempts. Wait a little and try again.') {
  const [n] = await pipeline([['INCR', 'rl:' + key], ['EXPIRE', 'rl:' + key, seconds, 'NX']]);
  if (n > limit) throw new HttpError(429, message);
}

// ---------- Accounts ----------
export function cleanName(name) {
  return String(name || '').replace(/[^\p{L}\p{N} _\-.]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 18);
}
export const nameKey = name => cleanName(name).toLowerCase();

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash };
}
export function checkPassword(password, salt, hash) {
  const test = Buffer.from(hashPassword(password, salt).hash, 'hex');
  const real = Buffer.from(String(hash), 'hex');
  return test.length === real.length && crypto.timingSafeEqual(test, real);
}

// Session token: <name key>.<expiry seconds>.<HMAC>. 90 days.
function sign(text) {
  if (SECRET.length < 16) throw new HttpError(503, 'Online features are not set up yet.');
  return crypto.createHmac('sha256', SECRET).update(text).digest('base64url');
}
export const hmac = text => sign(text);
// Tokens are signed for this game only (TOKEN_SCOPE), so a sign-in from another game that happens to use
// the same SESSION_SECRET is never accepted here.
const TOKEN_SCOPE = 'emberhollow:';
export function makeToken(key) {
  const payload = Buffer.from(key).toString('base64url') + '.' + (Math.floor(Date.now() / 1000) + 90 * 86400);
  return payload + '.' + sign(TOKEN_SCOPE + payload);
}
export function auth(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer (.+)$/);
  const parts = m ? m[1].split('.') : [];
  if (parts.length !== 3) throw new HttpError(401, 'Please sign in again.');
  const payload = parts[0] + '.' + parts[1];
  const good = Buffer.from(sign(TOKEN_SCOPE + payload)), given = Buffer.from(parts[2]);
  if (good.length !== given.length || !crypto.timingSafeEqual(good, given) || +parts[1] < Date.now() / 1000) throw new HttpError(401, 'Please sign in again.');
  return Buffer.from(parts[0], 'base64url').toString();
}

export function cleanEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : null;
}
export function maskEmail(e) {
  if (!e) return null;
  const [u, d] = e.split('@');
  return u.slice(0, 2) + '•••@' + d;
}

// ---------- Leaderboard periods (UTC) ----------
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear(), w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return y + '-W' + String(w).padStart(2, '0');
}
export function periodId(period, d = new Date()) {
  if (period === 'week') return isoWeek(d);
  if (period === 'month') return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  if (period === 'year') return String(d.getUTCFullYear());
  return 'all';
}
// How long period boards are kept after they start (seconds). All-time boards never expire.
export const PERIOD_TTL = { week: 120 * 86400, month: 800 * 86400, year: 5 * 365 * 86400 };

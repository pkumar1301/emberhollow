// POST /api/feedback { message, rating?, contact?, context? }
// Stored in the Redis list 'feedback' (newest first, last 5,000 kept). Email delivery can be added later
// by sending the same record through an email service here.
import crypto from 'node:crypto';
import { handler, body, redis, pipeline, auth, rateLimit, clientIp, HttpError } from './_lib.js';

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);

// GET /api/feedback with header x-admin-key: ADMIN_KEY -> the latest 300 entries (used by /admin.html)
async function list(req) {
  const want = process.env.ADMIN_KEY || '', given = String(req.headers['x-admin-key'] || '');
  const a = crypto.createHash('sha256').update(want).digest(), b = crypto.createHash('sha256').update(given).digest();
  if (want.length < 12 || !crypto.timingSafeEqual(a, b)) throw new HttpError(403, 'Wrong admin key');
  const [items, accounts, total] = await pipeline([['LRANGE', 'feedback', 0, 299], ['GET', 'stats:accounts'], ['GET', 'stats:feedback']]);
  return { accounts: +accounts || 0, feedbackTotal: +total || 0, items: (items || []).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean) };
}

export default handler(['POST', 'GET'], async req => {
  if (req.method === 'GET') return list(req);
  const b = body(req);
  const message = clip(b.message, 3000);
  if (message.length < 3) throw new HttpError(400, 'Write a few words first.');
  const rating = Math.floor(+b.rating);
  await rateLimit('feedback:' + clientIp(req), 5, 600, 'Thanks! You have sent a lot of feedback recently. Try again in a few minutes.');
  let player = null;
  try { player = req.headers.authorization ? auth(req) : null; } catch { player = null; }
  const name = player ? await redis('HGET', 'user:' + player, 'name') : null;
  const record = {
    at: new Date().toISOString(), player: name || 'guest', message,
    rating: rating >= 1 && rating <= 5 ? rating : null,
    contact: clip(b.contact, 200) || null, context: clip(b.context, 200) || null,
    browser: clip(req.headers['user-agent'], 300)
  };
  await pipeline([['LPUSH', 'feedback', JSON.stringify(record)], ['LTRIM', 'feedback', 0, 4999], ['INCR', 'stats:feedback']]);
  return { ok: true };
});

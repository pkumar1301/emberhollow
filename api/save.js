// GET /api/save -> { save: { progress, savedAt } | null }
// PUT /api/save { progress, base } -> { ok, savedAt }
// The signed-in player's village (the same progress object a browser profile keeps).
// base is the savedAt this browser last loaded or wrote. If the account was saved later from another
// device, the PUT is refused with 409 so an older session cannot overwrite newer progress.
import { handler, body, redis, auth, rateLimit, HttpError } from './_lib.js';

const MAX_BYTES = 600_000;

export default handler(['GET', 'PUT'], async req => {
  const key = auth(req);
  const raw = await redis('GET', 'save:' + key);
  let current = null;
  try { current = raw ? JSON.parse(raw) : null; } catch { current = null; }
  if (req.method === 'GET') return { save: current };

  const b = body(req);
  const progress = b.progress;
  if (!progress || typeof progress !== 'object' || !progress.village || typeof progress.village !== 'object') throw new HttpError(400, 'Bad save');
  if (current?.savedAt && !b.force && String(b.base || '') !== current.savedAt) {
    const e = new HttpError(409, 'This village was saved later from another device.');
    e.savedAt = current.savedAt;
    throw e;
  }
  await rateLimit('save:' + key, 30, 60);
  const savedAt = new Date().toISOString();
  const text = JSON.stringify({ progress, savedAt });
  if (text.length > MAX_BYTES) throw new HttpError(413, 'This save is too large to store online. Export a backup instead.');
  await redis('SET', 'save:' + key, text);
  return { ok: true, savedAt };
});

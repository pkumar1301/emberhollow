// POST /api/account { action, ... }
//   signup      { name, password?, email? }  password account (email optional, verified by code)
//                                            or, with no password, an email-code account (code sent first)
//   login       { name, password }
//   code-send   { email }                    emails a sign-in code if the email belongs to an avatar
//   code-verify { email, code }              finishes a code sign-in, an email-code sign-up or adding an email
//   email-add   { email }       (signed in)  emails a code to link a recovery email
//   password    { password }    (signed in)  sets or changes the password
//   me          {}              (signed in)  { name, email, hasPassword }
// Sign-ins return { token, key, name, save, email, hasPassword }. save is { progress, savedAt } or null.
import crypto from 'node:crypto';
import { handler, body, redis, pipeline, rateLimit, clientIp, cleanName, nameKey, hashPassword, checkPassword, makeToken, auth, hmac, cleanEmail, maskEmail, HttpError } from './_lib.js';
import { isOffensive } from './_names.js';
import { sendCode } from './_mail.js';

const RESERVED = new Set(['tester', 'guest', 'admin', 'administrator', 'moderator', 'system', 'claude', 'support', 'official', 'emberhollow', 'the last hearth', 'chief']);
const CODE_TTL = 600, CODE_TRIES = 5;

function checkName(name) {
  const display = cleanName(name), key = nameKey(name);
  if (display.length < 3) throw new HttpError(400, 'Avatar names need 3 to 18 letters, numbers or spaces.');
  if (RESERVED.has(key)) throw new HttpError(400, 'That avatar name is reserved. Pick another.');
  if (isOffensive(name) || isOffensive(display)) throw new HttpError(400, 'That avatar name is not allowed. Pick another.');
  return { display, key };
}
function checkPw(pw) {
  if (pw.length < 6 || pw.length > 100) throw new HttpError(400, 'Passwords need at least 6 characters.');
}
async function readUser(key) {
  const flat = await redis('HGETALL', 'user:' + key);
  const u = {};
  for (let i = 0; i < (flat || []).length; i += 2) u[flat[i]] = flat[i + 1];
  return u.name ? u : null;
}
async function session(key, u) {
  const raw = await redis('GET', 'save:' + key);
  let save = null;
  try { save = raw ? JSON.parse(raw) : null; } catch { save = null; }
  return { token: makeToken(key), key, name: u.name, save, email: maskEmail(u.email), hasPassword: !!u.hash };
}
async function createUser(key, display, fields) {
  const created = await redis('HSETNX', 'user:' + key, 'name', display);
  if (!created) throw new HttpError(409, 'That avatar name is taken. Pick another.');
  const flat = Object.entries({ ...fields, created: new Date().toISOString() }).flat();
  await pipeline([['HSET', 'user:' + key, ...flat], ['HSET', 'names', key, display], ['INCR', 'stats:accounts']]);
}
const emailOwner = email => redis('GET', 'email:' + email);

// One live code per email; a new request replaces the old one.
async function issueCode(req, email, record) {
  await rateLimit('code-ip:' + clientIp(req), 20, 3600, 'Too many codes requested from this network. Try again later.');
  await rateLimit('code:' + email, 5, 3600, 'Too many codes sent to this email. Try again in an hour.');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await redis('SET', 'code:' + email, JSON.stringify({ ...record, h: hmac(email + ':' + code), tries: 0 }), 'EX', CODE_TTL);
  await sendCode(email, code, record.purpose, record.name);
}

export default handler(['POST'], async req => {
  const b = body(req);
  const action = b.action, pw = String(b.password || ''), ip = clientIp(req);

  if (action === 'signup') {
    const { display, key } = checkName(b.name);
    const email = b.email ? cleanEmail(b.email) : null;
    if (b.email && !email) throw new HttpError(400, 'That email address does not look right.');
    if (!pw && !email) throw new HttpError(400, 'Choose a password, or give an email to sign in with codes.');
    if (pw) checkPw(pw);
    await rateLimit('signup:' + ip, 10, 3600, 'Too many new accounts from this network. Try again later.');
    if (await redis('EXISTS', 'user:' + key)) throw new HttpError(409, 'That avatar name is taken. Pick another.');
    if (email && await emailOwner(email)) throw new HttpError(409, 'That email is already linked to an avatar. Sign in with an email code instead.');
    if (!pw) { // email-code account: created once the code is confirmed
      await issueCode(req, email, { purpose: 'signup', key, name: display });
      return { codeSent: true, email: maskEmail(email) };
    }
    const { salt, hash } = hashPassword(pw);
    await createUser(key, display, { salt, hash });
    let emailSent = false, emailError = null;
    if (email) {
      try { await issueCode(req, email, { purpose: 'link', key, name: display }); emailSent = true; }
      catch (err) { emailError = err.message; }
    }
    return { ...(await session(key, { name: display, hash })), emailSent, emailError };
  }

  if (action === 'login') {
    const key = nameKey(b.name);
    if (!key || !pw) throw new HttpError(400, 'Enter your avatar name and password.');
    await rateLimit('login-ip:' + ip, 40, 900);
    await rateLimit('login:' + key, 10, 900, 'Too many tries for this avatar. Wait 15 minutes, or sign in with an email code.');
    const u = await readUser(key);
    if (u && !u.hash) throw new HttpError(401, 'This avatar signs in with an email code. Choose "Email me a code".');
    if (!u || !checkPassword(pw, u.salt, u.hash)) throw new HttpError(401, 'Avatar name or password is wrong.');
    await redis('DEL', 'rl:login:' + key);
    return session(key, u);
  }

  if (action === 'code-send') {
    const email = cleanEmail(b.email);
    if (!email) throw new HttpError(400, 'That email address does not look right.');
    const key = await emailOwner(email);
    if (key) {
      const u = await readUser(key);
      await issueCode(req, email, { purpose: 'login', key, name: u?.name });
    } else {
      await rateLimit('code-ip:' + ip, 20, 3600, 'Too many codes requested from this network. Try again later.');
    }
    // Same answer either way, so nobody can test which emails have accounts.
    return { ok: true, message: 'If that email belongs to an avatar, a 6-digit code is on its way. Check spam too.' };
  }

  if (action === 'code-verify') {
    const email = cleanEmail(b.email), code = String(b.code || '').replace(/\D/g, '');
    if (!email || code.length !== 6) throw new HttpError(400, 'Enter the 6-digit code from the email.');
    const raw = await redis('GET', 'code:' + email);
    const rec = raw ? JSON.parse(raw) : null;
    if (!rec) throw new HttpError(400, 'That code has expired. Ask for a new one.');
    const want = Buffer.from(rec.h), got = Buffer.from(hmac(email + ':' + code));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) {
      rec.tries++;
      if (rec.tries >= CODE_TRIES) { await redis('DEL', 'code:' + email); throw new HttpError(400, 'Too many wrong codes. Ask for a new one.'); }
      await redis('SET', 'code:' + email, JSON.stringify(rec), 'KEEPTTL');
      throw new HttpError(400, 'That code is not right. ' + (CODE_TRIES - rec.tries) + (CODE_TRIES - rec.tries === 1 ? ' try' : ' tries') + ' left.');
    }
    if (rec.purpose === 'link') { // check who is signed in before using up the code
      const key = auth(req);
      if (key !== rec.key) throw new HttpError(403, 'Sign in as ' + rec.name + ' to add this email.');
    }
    await redis('DEL', 'code:' + email);

    if (rec.purpose === 'login') {
      if (await emailOwner(email) !== rec.key) throw new HttpError(400, 'That email is no longer linked. Ask for a new code.');
      const u = await readUser(rec.key);
      if (!u) throw new HttpError(400, 'That avatar no longer exists.');
      await redis('DEL', 'rl:login:' + rec.key);
      return session(rec.key, u);
    }
    if (rec.purpose === 'signup') {
      const claimed = await redis('SET', 'email:' + email, rec.key, 'NX');
      if (!claimed) throw new HttpError(409, 'That email is already linked to an avatar.');
      try { await createUser(rec.key, rec.name, { email }); }
      catch (err) { await redis('DEL', 'email:' + email); throw err; }
      return session(rec.key, { name: rec.name, email });
    }
    if (rec.purpose === 'link') {
      const key = rec.key;
      const claimed = await redis('SET', 'email:' + email, key, 'NX');
      if (!claimed && await emailOwner(email) !== key) throw new HttpError(409, 'That email is already linked to another avatar.');
      const old = await redis('HGET', 'user:' + key, 'email');
      if (old && old !== email) await redis('DEL', 'email:' + old);
      await redis('HSET', 'user:' + key, 'email', email);
      return { ok: true, email: maskEmail(email) };
    }
    throw new HttpError(400, 'Unknown code');
  }

  if (action === 'email-add') {
    const key = auth(req), email = cleanEmail(b.email);
    if (!email) throw new HttpError(400, 'That email address does not look right.');
    const owner = await emailOwner(email);
    if (owner && owner !== key) throw new HttpError(409, 'That email is already linked to another avatar.');
    const u = await readUser(key);
    if (!u) throw new HttpError(401, 'Please sign in again.');
    await issueCode(req, email, { purpose: 'link', key, name: u.name });
    return { codeSent: true, email: maskEmail(email) };
  }

  if (action === 'password') {
    const key = auth(req);
    checkPw(pw);
    if (!(await readUser(key))) throw new HttpError(401, 'Please sign in again.');
    const { salt, hash } = hashPassword(pw);
    await redis('HSET', 'user:' + key, 'salt', salt, 'hash', hash);
    return { ok: true };
  }

  if (action === 'me') {
    const key = auth(req), u = await readUser(key);
    if (!u) throw new HttpError(401, 'Please sign in again.');
    return { name: u.name, email: maskEmail(u.email), hasPassword: !!u.hash };
  }

  throw new HttpError(400, 'Unknown action');
});

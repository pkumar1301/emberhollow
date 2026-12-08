// API tests against the local server (dev/server.mjs) and a throwaway redis-server.
// Run: node --test tests/api.test.mjs   (starts both itself; needs redis-server on PATH)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
import { root } from './harness.mjs';
import { approachOf, victoryScore, check } from '../api/result.js';

const PORT = 8890, REDIS_PORT = 6391, BASE = `http://127.0.0.1:${PORT}`;
let server;

before(async () => {
  execSync(`redis-server --port ${REDIS_PORT} --daemonize yes --save "" --appendonly no`);
  execSync(`redis-cli -p ${REDIS_PORT} FLUSHALL`);
  server = spawn('node', [path.join(root, 'dev', 'server.mjs')], {
    env: { ...process.env, PORT: String(PORT), REDIS_PORT: String(REDIS_PORT), SESSION_SECRET: 'test-secret-0123456789', ADMIN_KEY: 'test-admin-key-1', MAIL_DEV_LOG: '1' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  await new Promise(resolve => server.stdout.once('data', resolve));
});
after(() => {
  server?.kill();
  try { execSync(`redis-cli -p ${REDIS_PORT} SHUTDOWN NOSAVE`); } catch { /* already stopped */ }
});

async function call(pathname, { method = 'GET', body, token, headers = {} } = {}) {
  const r = await fetch(BASE + '/api/' + pathname, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }
  });
  return { status: r.status, data: await r.json() };
}
const signup = (name, password = 'secret12') => call('account', { method: 'POST', body: { action: 'signup', name, password } });
const result = (token, r) => call('result', { method: 'POST', token, body: r });
const board = (q, token) => call('leaderboard?' + new URLSearchParams(q), { token });
const win = (day, extra = {}) => ({ seed: 1, status: 'victory', day, level: 4, wave: 3, hallHealth: 80, residents: 30, troops: 12, peakTroops: 16, dragonLevel: 2, guardianFought: true, ...extra });

test('approach and score rules', () => {
  assert.equal(approachOf({ peakTroops: 3, dragonLevel: 4, guardianFought: true }), 'dragon');
  assert.equal(approachOf({ peakTroops: 14, dragonLevel: 1, guardianFought: true }), 'military');
  assert.equal(approachOf({ peakTroops: 14, dragonLevel: 3, guardianFought: false }), 'military');
  assert.equal(approachOf({ peakTroops: 14, dragonLevel: 2, guardianFought: true }), 'hybrid');
  assert.equal(victoryScore({ hallHealth: 100, residents: 20, troops: 10, guardianFought: true, day: 600 }), 10000 + 2000 + 750 + 500 + 500);
  assert.throws(() => check({ ...win(500), wave: 2 }), /Bad result/);
  assert.throws(() => check({ ...win(500), status: 'defeat', wave: 3 }), /Bad result/);
  assert.throws(() => check({ ...win(500), peakTroops: 2 }), /Bad result/);
});

test('sign up, sign in, reserved and offensive names, wrong password', async () => {
  const a = await signup('Ember Tester');
  assert.equal(a.status, 200);
  assert.equal(a.data.key, 'ember tester');
  assert.equal((await signup('ember tester')).status, 409);
  assert.equal((await signup('Emberhollow')).status, 400);
  assert.equal((await signup('xFuckerx')).status, 400);
  assert.equal((await signup('Classic Chief')).status, 200);
  const bad = await call('account', { method: 'POST', body: { action: 'login', name: 'Ember Tester', password: 'nope-nope' } });
  assert.equal(bad.status, 401);
  const ok = await call('account', { method: 'POST', body: { action: 'login', name: 'EMBER TESTER', password: 'secret12' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.name, 'Ember Tester');
});

test('online save: write, read back, and refuse an older device', async () => {
  const { data: a } = await signup('Save Keeper');
  const progress = { village: { day: 80, campaign: { level: 2 } }, visited: [], speed: 1 };
  const first = await call('save', { method: 'PUT', token: a.token, body: { progress, base: null } });
  assert.equal(first.status, 200);
  const read = await call('save', { token: a.token });
  assert.equal(read.data.save.progress.village.day, 80);
  assert.equal(read.data.save.savedAt, first.data.savedAt);
  // Device B continues from the online save.
  const second = await call('save', { method: 'PUT', token: a.token, body: { progress: { ...progress, village: { day: 95 } }, base: first.data.savedAt } });
  assert.equal(second.status, 200);
  // Device A still thinks the latest save is the first one: refused.
  const stale = await call('save', { method: 'PUT', token: a.token, body: { progress, base: first.data.savedAt } });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.savedAt, second.data.savedAt);
  const forced = await call('save', { method: 'PUT', token: a.token, body: { progress, base: first.data.savedAt, force: true } });
  assert.equal(forced.status, 200);
  const signin = await call('account', { method: 'POST', body: { action: 'login', name: 'Save Keeper', password: 'secret12' } });
  assert.equal(signin.data.save.progress.village.day, 80);
  assert.equal((await call('save', { token: 'bad.token.here' })).status, 401);
});

test('results feed the three boards, by approach and period, keeping each player\'s best', async () => {
  const { data: a } = await signup('Hybrid Hero');
  const { data: b } = await signup('Wall Builder');
  const { data: c } = await signup('Lost Village');
  let r = await result(a.token, win(520));
  assert.equal(r.status, 200);
  assert.equal(r.data.board, 'victory');
  assert.equal(r.data.approach, 'hybrid');
  await result(a.token, win(610, { hallHealth: 10 }));   // worse score and slower: bests unchanged
  await result(b.token, win(480, { peakTroops: 20, troops: 18, dragonLevel: 1, guardianFought: false, hallHealth: 40 }));
  r = await result(c.token, { seed: 9, status: 'defeat', day: 455, level: 4, wave: 1, hallHealth: 0, residents: 0, troops: 0, peakTroops: 10, dragonLevel: 2, guardianFought: true });
  assert.equal(r.data.board, 'furthest');
  assert.equal(r.data.value, 5 * 10000 + 455);

  const victory = await board({ board: 'victory', approach: 'all', period: 'week' }, a.token);
  assert.deepEqual(victory.data.top.map(x => x.name), ['Hybrid Hero', 'Wall Builder']);
  assert.equal(victory.data.top[0].value, victoryScore({ ...win(520) }));
  assert.equal(victory.data.me.rank, 1);
  const fast = await board({ board: 'fast', approach: 'all', period: 'all' });
  assert.deepEqual(fast.data.top.map(x => [x.name, x.value]), [['Wall Builder', 480], ['Hybrid Hero', 520]]);
  const military = await board({ board: 'victory', approach: 'military', period: 'month' });
  assert.deepEqual(military.data.top.map(x => x.name), ['Wall Builder']);
  const furthest = await board({ board: 'furthest', approach: 'hybrid', period: 'year' });
  assert.deepEqual(furthest.data.top.map(x => x.name), ['Lost Village']);
  assert.equal((await board({ board: 'level' })).status, 400);
  assert.equal((await result(null, win(500))).status, 401);
  assert.equal((await result(a.token, { ...win(500), level: 3 })).status, 400);
});

test('keys are stored under the eh: prefix, and other games\' tokens are refused', async () => {
  await signup('Prefix Check');
  const keys = execSync(`redis-cli -p ${REDIS_PORT} --scan`).toString().trim().split('\n').filter(Boolean);
  assert.ok(keys.length > 0);
  assert.ok(keys.every(k => k.startsWith('eh:')), keys.filter(k => !k.startsWith('eh:')).join(', '));
  // A token signed the way Jungle Soldier signs them (same secret, no game scope).
  const crypto = await import('node:crypto');
  const payload = Buffer.from('prefix check').toString('base64url') + '.' + (Math.floor(Date.now() / 1000) + 3600);
  const foreign = payload + '.' + crypto.createHmac('sha256', 'test-secret-0123456789').update(payload).digest('base64url');
  assert.equal((await call('save', { token: foreign })).status, 401);
});

test('feedback is stored and readable only with the admin key', async () => {
  const sent = await call('feedback', { method: 'POST', body: { message: 'The frost clip is lovely.', rating: 5, context: 'Level 2 · Day 90' } });
  assert.equal(sent.status, 200);
  assert.equal((await call('feedback', { headers: { 'x-admin-key': 'wrong-key-12345' } })).status, 403);
  const inbox = await call('feedback', { headers: { 'x-admin-key': 'test-admin-key-1' } });
  assert.equal(inbox.status, 200);
  assert.equal(inbox.data.items[0].message, 'The frost clip is lovely.');
  assert.ok(inbox.data.accounts >= 5);
});

test('email-code sign-up and sign-in (dev outbox)', async () => {
  const start = await call('account', { method: 'POST', body: { action: 'signup', name: 'Code Chief', email: 'chief@example.com' } });
  assert.equal(start.data.codeSent, true);
  const outbox = async () => (await (await fetch(BASE + '/__dev/outbox')).json()).at(-1);
  const verify = await call('account', { method: 'POST', body: { action: 'code-verify', email: 'chief@example.com', code: (await outbox()).code } });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.hasPassword, false);
  await call('account', { method: 'POST', body: { action: 'code-send', email: 'chief@example.com' } });
  const login = await call('account', { method: 'POST', body: { action: 'code-verify', email: 'chief@example.com', code: (await outbox()).code } });
  assert.equal(login.data.name, 'Code Chief');
});

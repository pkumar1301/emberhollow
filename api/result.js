// POST /api/result { seed, status, day, level, wave, hallHealth, residents, troops, peakTroops, dragonLevel, guardianFought }
// Sent when a signed-in player's campaign ends (victory or defeat). Updates, for this week, month,
// year and all time, both the player's approach board and the "all" board:
//   lb:victory:<approach>:<period>   victory score (higher is better), victories only
//   lb:fast:<approach>:<period>      village day of the victory (lower is better), victories only
//   lb:furthest:<approach>:<period>  progress of a lost run: stage x 10,000 + day survived (higher is better)
// Each board keeps the player's best. The server works out the score and the approach from the numbers sent.
import { handler, body, pipeline, auth, rateLimit, HttpError, PERIODS, PERIOD_TTL, periodId } from './_lib.js';

const int = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;
const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;

// Approach, from the village the player actually built:
//   dragon   - never fielded 6 or more soldiers
//   military - 6+ soldiers, and the guardian never grew past Level 1 or did not fight at the end
//   hybrid   - 6+ soldiers with a Level 2+ guardian that fought to the end
export function approachOf(r) {
  if (r.peakTroops < 6) return 'dragon';
  return r.dragonLevel >= 2 && r.guardianFought ? 'hybrid' : 'military';
}

// Victory score: 10,000 for the win, + 20 per point of Town Center health (up to 2,000),
// + 25 per resident and soldier still alive (up to 200 people), + 500 if the guardian fought to the end,
// + 5 for every day under day 700.
export function victoryScore(r) {
  return 10000 + Math.round(20 * r.hallHealth) + 25 * Math.min(200, r.residents + r.troops)
    + (r.guardianFought ? 500 : 0) + 5 * Math.max(0, 700 - r.day);
}
// Stage of a lost run: Level 2 = 2, Level 3 = 3, Level 4 = 4, plus one per invasion wave beaten.
export const stageOf = r => r.level + r.wave;

export function check(b) {
  const r = {
    seed: Math.floor(+b.seed), status: String(b.status), day: Math.floor(+b.day), level: Math.floor(+b.level), wave: Math.floor(+b.wave),
    hallHealth: +b.hallHealth, residents: Math.floor(+b.residents), troops: Math.floor(+b.troops), peakTroops: Math.floor(+b.peakTroops),
    dragonLevel: Math.floor(+b.dragonLevel), guardianFought: b.guardianFought === true
  };
  const ok = int(r.seed, 0, 0xffffffff) && ['victory', 'defeat'].includes(r.status) && int(r.day, 40, 9999)
    && int(r.level, 2, 4) && int(r.wave, 0, 3) && num(r.hallHealth, 0, 100) && int(r.residents, 0, 1000)
    && int(r.troops, 0, 500) && int(r.peakTroops, r.troops, 500) && int(r.dragonLevel, 0, 4)
    && (r.status !== 'victory' || (r.level === 4 && r.wave === 3 && r.hallHealth > 0))
    && (r.status !== 'defeat' || r.wave < 3);
  if (!ok) throw new HttpError(400, 'Bad result');
  return r;
}

export default handler(['POST'], async req => {
  const key = auth(req);
  const r = check(body(req));
  await rateLimit('result:' + key, 10, 3600, 'Too many results posted. Try again later.');
  const approach = approachOf(r);
  const pids = PERIODS.map(p => [p, periodId(p)]);
  const cmds = [], ranks = [];
  const add = (board, value, flag) => {
    for (const [period, pid] of pids) for (const a of ['all', approach]) {
      const k = `lb:${board}:${a}:${pid}`;
      cmds.push(['ZADD', k, flag, value, key]);
      if (PERIOD_TTL[period]) cmds.push(['EXPIRE', k, PERIOD_TTL[period], 'NX']);
    }
    ranks.push(board);
  };
  let value, board;
  if (r.status === 'victory') {
    value = victoryScore(r); board = 'victory';
    add('victory', value, 'GT');
    add('fast', r.day, 'LT');
  } else {
    value = stageOf(r) * 10000 + r.day; board = 'furthest';
    add('furthest', value, 'GT');
  }
  const asc = board === 'fast';
  cmds.push(['ZREVRANK', `lb:${board}:all:${periodId('week')}`, key], ['ZREVRANK', `lb:${board}:all:all`, key],
    ['INCR', 'stats:results']);
  const out = await pipeline(cmds);
  const [wk, all] = out.slice(-3, -1);
  return { ok: true, board, approach, value, rank: { week: wk == null ? null : wk + 1, all: all == null ? null : all + 1 } };
});

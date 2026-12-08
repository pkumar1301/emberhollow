// GET /api/leaderboard?board=victory|fast|furthest&approach=all|dragon|military|hybrid&period=week|month|year|all
// -> { board, approach, period, periodId, top: [{ rank, name, value, you }], me: { rank, value } | null }
// Values: victory score; village day of the victory (fast); stage x 10,000 + day for furthest.
import { handler, pipeline, redis, auth, HttpError, BOARDS, APPROACHES, PERIODS, periodId } from './_lib.js';

const SIZE = 25;

export default handler(['GET'], async req => {
  const q = req.query || {};
  const board = String(q.board || 'victory'), approach = String(q.approach || 'all'), period = String(q.period || 'all');
  if (!BOARDS.includes(board) || !APPROACHES.includes(approach) || !PERIODS.includes(period)) throw new HttpError(400, 'Bad board');
  const pid = periodId(period), key = `lb:${board}:${approach}:${pid}`, asc = board === 'fast';
  let me = null;
  try { me = req.headers.authorization ? auth(req) : null; } catch { me = null; }
  const cmds = [asc ? ['ZRANGE', key, 0, SIZE - 1, 'WITHSCORES'] : ['ZRANGE', key, 0, SIZE - 1, 'REV', 'WITHSCORES']];
  if (me) cmds.push([asc ? 'ZRANK' : 'ZREVRANK', key, me], ['ZSCORE', key, me]);
  const [flat, myRank, myScore] = await pipeline(cmds);
  const keys = [], values = [];
  for (let i = 0; i < (flat || []).length; i += 2) { keys.push(flat[i]); values.push(+flat[i + 1]); }
  const names = keys.length ? await redis('HMGET', 'names', ...keys) : [];
  return {
    board, approach, period, periodId: pid,
    top: keys.map((k, i) => ({ rank: i + 1, name: names[i] || k, value: values[i], you: k === me })),
    me: me && myRank != null ? { rank: myRank + 1, value: +myScore } : null
  };
});

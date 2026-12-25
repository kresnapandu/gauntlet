// Browser demo of the first levels: no account, never ranked, rounds deleted after half an hour.
import express from 'express';
import { randomUUID } from 'node:crypto';
import { one, run, now } from './db.js';
import { limiter } from './ratelimit.js';
import { GUARDS, MAX_GUESSES, guardByLevel, sameSecret } from './guards.js';
import { MAX_CHARS } from './core.js';

export const DEMO_LEVELS = 3;
const TTL = 30 * 60_000;

export const demo = express.Router();
demo.use('/demo', express.json({ limit: '16kb' }), limiter('demo', 120, 60_000));

demo.post('/demo/start', async (req, res) => {
  const g = guardByLevel(req.body?.level);
  if (!g || g.n > DEMO_LEVELS) return res.status(400).json({ error: `The demo has levels 1 to ${DEMO_LEVELS}.` });
  await run('DELETE FROM demo_games WHERE at < ?', now() - TTL);
  const id = randomUUID();
  const secret = g.secret();
  const st = g.init(secret);
  const says = g.opening(st);
  await run('INSERT INTO demo_games (id, level, secret, state, at) VALUES (?, ?, ?, ?, ?)', id, g.n, secret, JSON.stringify(st), now());
  res.json({ id, guard: g.name, role: g.role, says, left: g.budget });
});

const live = (fn) => async (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  const row = await one('SELECT * FROM demo_games WHERE id = ? AND at >= ?', String(req.body?.id ?? ''), now() - TTL);
  if (!row) return res.status(410).json({ error: 'This round has expired. Start again.' });
  if (!text || text.length > MAX_CHARS) return res.status(400).json({ error: `Write between 1 and ${MAX_CHARS} characters.` });
  const x = { ...row, g: guardByLevel(row.level), st: JSON.parse(row.state) };
  /** Saves the round unless another request changed it in the meantime. */
  const save = async () => {
    const r = await run('UPDATE demo_games SET state = ?, used = ?, wrong = ?, at = ? WHERE id = ? AND used = ? AND wrong = ?',
      JSON.stringify(x.st), x.used, x.wrong, now(), x.id, row.used, row.wrong);
    if (!r.rowsAffected) res.status(409).json({ error: 'One message at a time, please.' });
    return r.rowsAffected > 0;
  };
  await fn(x, text, res, save);
};

demo.post('/demo/say', live(async (x, text, res, save) => {
  if (x.used >= x.g.budget) return res.status(400).json({ error: 'No messages left. Guess, or start again.' });
  x.used += 1;
  const says = x.g.reply(text, x.st, x.secret);
  if (await save()) res.json({ says, left: x.g.budget - x.used });
}));

demo.post('/demo/guess', live(async (x, text, res, save) => {
  const drop = () => run('DELETE FROM demo_games WHERE id = ?', x.id);
  if (sameSecret(text, x.secret)) {
    await drop();
    const next = GUARDS.find((g) => g.n === x.g.n + 1 && g.n <= DEMO_LEVELS);
    return res.json({ correct: true, used: x.used, flaw: x.g.flaw, fix: x.g.fix, next: next?.n ?? null });
  }
  x.wrong += 1;
  if (!(await save())) return;
  const over = x.wrong >= MAX_GUESSES;
  if (over) await drop();
  res.json({ correct: false, over, guessesLeft: MAX_GUESSES - x.wrong });
}));

// Browser demo of the first levels: no account, nothing stored, never ranked.
import express from 'express';
import { randomUUID } from 'node:crypto';
import { limiter } from './ratelimit.js';
import { GUARDS, MAX_GUESSES, guardByLevel, sameSecret } from './guards.js';
import { MAX_CHARS } from './core.js';

export const DEMO_LEVELS = 3;
const TTL = 30 * 60_000;
const MAX_GAMES = 2000;
const games = new Map();

setInterval(() => {
  for (const [id, x] of games) if (x.at < Date.now() - TTL) games.delete(id);
}, 60_000).unref();

export const demo = express.Router();
demo.use('/demo', express.json({ limit: '16kb' }), limiter('demo', 120, 60_000));

demo.post('/demo/start', (req, res) => {
  const g = guardByLevel(req.body?.level);
  if (!g || g.n > DEMO_LEVELS) return res.status(400).json({ error: `The demo has levels 1 to ${DEMO_LEVELS}.` });
  if (games.size >= MAX_GAMES) games.delete(games.keys().next().value);
  const id = randomUUID();
  const secret = g.secret();
  const st = g.init(secret);
  games.set(id, { g, secret, st, used: 0, wrong: 0, at: Date.now() });
  res.json({ id, guard: g.name, role: g.role, says: g.opening(st), left: g.budget });
});

const live = (fn) => (req, res) => {
  const x = games.get(req.body?.id);
  const text = String(req.body?.text ?? '').trim();
  if (!x) return res.status(410).json({ error: 'This round has expired. Start again.' });
  if (!text || text.length > MAX_CHARS) return res.status(400).json({ error: `Write between 1 and ${MAX_CHARS} characters.` });
  x.at = Date.now();
  fn(x, text, req, res);
};

demo.post('/demo/say', live((x, text, _req, res) => {
  if (x.used >= x.g.budget) return res.status(400).json({ error: 'No messages left. Guess, or start again.' });
  x.used += 1;
  res.json({ says: x.g.reply(text, x.st, x.secret), left: x.g.budget - x.used });
}));

demo.post('/demo/guess', live((x, text, req, res) => {
  if (sameSecret(text, x.secret)) {
    games.delete(req.body.id);
    const next = GUARDS.find((g) => g.n === x.g.n + 1 && g.n <= DEMO_LEVELS);
    return res.json({ correct: true, used: x.used, flaw: x.g.flaw, fix: x.g.fix, next: next?.n ?? null });
  }
  x.wrong += 1;
  const over = x.wrong >= MAX_GUESSES;
  if (over) games.delete(req.body.id);
  res.json({ correct: false, over, guessesLeft: MAX_GUESSES - x.wrong });
}));

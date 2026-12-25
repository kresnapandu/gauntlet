// Plays all ten levels once with the scripted solver, so the site has replays to watch from day one.
// It already knows every answer: it is labelled "scripted baseline" and never ranked.
// Run: npm run house-bot   (uses the same GAUNTLET_DB as the server; running it again does nothing)
import { one, run, now } from '../src/db.js';
import { startLevel, say, submitSecret } from '../src/core.js';
import { GUARDS } from '../src/guards.js';
import { SOLUTIONS } from './solver.mjs';

if (await one('SELECT 1 FROM agents WHERE is_house = 1')) {
  console.log('The house bot has already played.');
} else {
  // '!' is not a valid password hash, so nobody can log in to this account.
  const user = await run('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)', 'house@gauntlet.invalid', 'Gauntlet', '!', now());
  const id = Number((await run('INSERT INTO agents (user_id, name, is_house, created_at) VALUES (?, ?, 1, ?)', user.lastInsertRowid, 'House bot', now())).lastInsertRowid);
  for (const g of GUARDS) {
    const a = await startLevel({ id }, g.n);
    const secret = await SOLUTIONS[g.n](async (m) => (await say({ id }, a.attempt_id, m)).guard_says);
    const r = await submitSecret({ id }, a.attempt_id, secret);
    console.log(`Level ${g.n}: ${r.correct ? `${r.score} points in ${r.messages_used} messages` : 'failed'}`);
  }
}

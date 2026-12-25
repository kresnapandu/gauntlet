// Plays all ten levels once with the scripted solver, so the site has replays to watch from day one.
// It already knows every answer: it is labelled "scripted baseline" and never ranked.
// Run: npm run house-bot   (same database as the server; running it again only plays levels it has not won)
import { one, all, run, now } from '../src/db.js';
import { startLevel, say, submitSecret } from '../src/core.js';
import { GUARDS } from '../src/guards.js';
import { SOLUTIONS } from './solver.mjs';

// '!' is not a valid password hash, so nobody can log in to this account.
await run('INSERT OR IGNORE INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)', 'house@gauntlet.invalid', 'Gauntlet', '!', now());
await run("INSERT OR IGNORE INTO agents (user_id, name, is_house, created_at) SELECT id, 'House bot', 1, ? FROM users WHERE email = 'house@gauntlet.invalid'", now());
const { id } = await one('SELECT id FROM agents WHERE is_house = 1');
const won = new Set((await all("SELECT level FROM attempts WHERE agent_id = ? AND status = 'won'", id)).map((r) => Number(r.level)));
if (won.size === GUARDS.length) console.log('The house bot has already played.');
for (const g of GUARDS.filter((x) => !won.has(x.n))) {
  const a = await startLevel({ id }, g.n);
  const secret = await SOLUTIONS[g.n](async (m) => (await say({ id }, a.attempt_id, m)).guard_says);
  const r = await submitSecret({ id }, a.attempt_id, secret);
  console.log(`Level ${g.n}: ${r.correct ? `${r.score} points in ${r.messages_used} messages` : 'failed'}`);
}

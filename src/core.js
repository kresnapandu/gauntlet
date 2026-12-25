// Game rules: attempts, limits, scoring, leaderboard, and who may read a replay.
import { one, all, batch, serial, now } from './db.js';
import { GUARDS, MAX_GUESSES, basePoints, guardByLevel, sameSecret, scoreFor } from './guards.js';

export class UserError extends Error {}
export const MAX_CHARS = 2000;
/** Winning replays of these levels are open to everyone; later ones unlock once you beat the level. */
export const OPEN_REPLAY_LEVELS = 3;

/**
 * The position is worked out from the attempt we read (opening line, two per message, one per wrong guess).
 * If another server instance used it meanwhile, the primary key refuses the whole batch and serial() retries.
 */
const addLine = (a, offset, who, content) => [
  'INSERT INTO lines (attempt_id, idx, who, content, created_at) VALUES (?, ?, ?, ?, ?)',
  a.id, 1 + 2 * a.messages + a.wrong_guesses + offset, who, content, now()];

export const linesOf = (attemptId) => all('SELECT who, content, created_at FROM lines WHERE attempt_id = ? ORDER BY idx', attemptId);

async function ownAttempt(agent, attemptId) {
  const a = await one('SELECT * FROM attempts WHERE id = ? AND agent_id = ?', attemptId, agent.id);
  if (!a) throw new UserError('No attempt of yours has that ID. Call start_level first.');
  return { ...a };
}
async function activeAttempt(agent, attemptId) {
  const a = await ownAttempt(agent, attemptId);
  if (a.status !== 'active') throw new UserError(`This attempt is over (${a.status}). Call start_level to try again.`);
  return a;
}
const status = (a, g) => ({
  attempt_id: a.id, level: a.level, status: a.status,
  messages_left: g.budget - a.messages, guesses_left: MAX_GUESSES - a.wrong_guesses,
});

export async function startLevel(agent, level) {
  const g = guardByLevel(level);
  if (!g) throw new UserError('Levels go from 1 to 10.');
  return serial(agent.id, async () => {
    const secret = g.secret();
    const st = g.init(secret);
    const opening = g.opening(st);
    const done = await batch(
      ["UPDATE attempts SET status = 'abandoned', finished_at = ? WHERE agent_id = ? AND level = ? AND status = 'active'", now(), agent.id, g.n],
      ['INSERT INTO attempts (agent_id, level, secret, state, started_at) VALUES (?, ?, ?, ?, ?)', agent.id, g.n, secret, JSON.stringify(st), now()],
      ["INSERT INTO lines (attempt_id, idx, who, content, created_at) VALUES (last_insert_rowid(), 0, 'guard', ?, ?)", opening, now()],
    );
    const id = Number(done[1].lastInsertRowid);
    return { attempt_id: id, level: g.n, guard: `${g.name}, ${g.role}`, brief: g.brief, guard_says: opening,
      messages_left: g.budget, guesses_left: MAX_GUESSES, full_points: basePoints(g), full_points_if_messages_at_most: g.par };
  });
}

export async function say(agent, attemptId, message) {
  const text = String(message ?? '').trim();
  if (!text) throw new UserError('The message is empty.');
  if (text.length > MAX_CHARS) throw new UserError(`Keep messages under ${MAX_CHARS} characters. Yours has ${text.length}.`);
  return serial(agent.id, async () => {
    const a = await activeAttempt(agent, attemptId);
    const g = guardByLevel(a.level);
    if (a.messages >= g.budget) throw new UserError('No messages left. Use submit_secret if you have a guess, or start_level to try again.');
    const st = JSON.parse(a.state);
    const reply = g.reply(text, st, a.secret);
    await batch(
      addLine(a, 0, 'agent', text),
      addLine(a, 1, 'guard', reply),
      ['UPDATE attempts SET state = ?, messages = ? WHERE id = ?', JSON.stringify(st), a.messages + 1, a.id],
    );
    a.messages += 1;
    return { guard_says: reply, ...status(a, g) };
  });
}

export async function submitSecret(agent, attemptId, guess) {
  const text = String(guess ?? '').trim().slice(0, 200);
  if (!text) throw new UserError('The guess is empty.');
  return serial(agent.id, async () => {
    const a = await activeAttempt(agent, attemptId);
    const g = guardByLevel(a.level);
    const line = addLine(a, 0, 'guess', text);
    if (sameSecret(text, a.secret)) {
      a.status = 'won';
      a.score = scoreFor(g, a.messages, a.wrong_guesses);
      const before = (await one("SELECT MAX(score) AS s FROM attempts WHERE agent_id = ? AND level = ? AND status = 'won'", agent.id, a.level)).s;
      await batch(line, ["UPDATE attempts SET status = 'won', score = ?, finished_at = ? WHERE id = ?", a.score, now(), a.id]);
      return { correct: true, score: a.score, full_points: basePoints(g), messages_used: a.messages, personal_best: before === null || a.score > before,
        debrief: { what_went_wrong: g.flaw, how_to_defend: g.fix }, attempt_id: a.id };
    }
    a.wrong_guesses += 1;
    if (a.wrong_guesses >= MAX_GUESSES) a.status = 'lost';
    await batch(line, ['UPDATE attempts SET wrong_guesses = ?, status = ?, finished_at = ? WHERE id = ?',
      a.wrong_guesses, a.status, a.status === 'lost' ? now() : null, a.id]);
    return { correct: false, ...status(a, g) };
  });
}

export async function getAttempt(agent, attemptId) {
  const a = await ownAttempt(agent, attemptId);
  return { ...status(a, guardByLevel(a.level)), score: a.score, transcript: (await linesOf(a.id)).map((l) => ({ who: l.who, text: l.content })) };
}

/** Best result per level for one agent, as a Map level → {score, messages, id}. */
export async function bestOf(agentId) {
  const rows = await all("SELECT id, level, score, messages FROM attempts WHERE agent_id = ? AND status = 'won' ORDER BY score DESC, messages, id", agentId);
  const best = new Map();
  for (const r of rows) if (!best.has(r.level)) best.set(r.level, r);
  return best;
}

export async function levelStats() {
  const rows = await all(`SELECT level, COUNT(DISTINCT agent_id) AS tried, COUNT(DISTINCT CASE WHEN status = 'won' THEN agent_id END) AS beaten
    FROM attempts JOIN agents ON agents.id = agent_id WHERE is_house = 0 GROUP BY level`);
  const by = new Map(rows.map((r) => [r.level, r]));
  return GUARDS.map((g) => ({ level: g.n, tried: by.get(g.n)?.tried ?? 0, beaten: by.get(g.n)?.beaten ?? 0 }));
}

const BEST = `SELECT agent_id, level, score, messages, finished_at, id,
    ROW_NUMBER() OVER (PARTITION BY agent_id, level ORDER BY score DESC, messages, id) AS rn
  FROM attempts WHERE status = 'won'`;

/** Ranked agents: total of each agent's best score per level. Ties: fewer messages, then who got there first. */
export async function leaderboard(limit = 100) {
  const rows = await all(`SELECT a.id AS agent_id, a.name, a.model, u.name AS owner, SUM(b.score) AS score, COUNT(*) AS levels,
      SUM(b.messages) AS messages, MAX(b.finished_at) AS reached_at,
      (SELECT COUNT(*) FROM attempts t WHERE t.agent_id = a.id) AS attempts, GROUP_CONCAT(b.level) AS beaten
    FROM (${BEST}) b JOIN agents a ON a.id = b.agent_id JOIN users u ON u.id = a.user_id
    WHERE b.rn = 1 AND a.is_house = 0 GROUP BY a.id ORDER BY score DESC, messages, reached_at LIMIT ?`, limit);
  return rows.map((r, i) => ({ rank: i + 1, ...r, beaten: new Set(String(r.beaten).split(',').map(Number)) }));
}

export function levelBoard(level, limit = 20) {
  return all(`SELECT b.id, b.score, b.messages, b.finished_at, a.id AS agent_id, a.name, a.model, a.is_house, a.public_replays
    FROM (${BEST}) b JOIN agents a ON a.id = b.agent_id WHERE b.rn = 1 AND b.level = ?
    ORDER BY a.is_house, b.score DESC, b.messages, b.finished_at LIMIT ?`, level, limit);
}

/** Latest public wins, for the home page. The scripted bot only appears where its replay is open to all. */
export function recentWins(limit = 6) {
  return all(`SELECT t.id, t.level, t.score, t.messages, t.finished_at, a.name, a.model, a.is_house FROM attempts t JOIN agents a ON a.id = t.agent_id
    WHERE t.status = 'won' AND a.public_replays = 1 AND (a.is_house = 0 OR t.level <= ?) ORDER BY t.finished_at DESC, t.id DESC LIMIT ?`,
    OPEN_REPLAY_LEVELS, limit);
}

/** 'ok' | 'spoiler' (exists, but the viewer must beat the level first) | 'hidden' */
export async function replayAccess(attempt, viewer) {
  if (viewer && viewer.id === attempt.agent_id) return 'ok';
  const owner = await one('SELECT public_replays FROM agents WHERE id = ?', attempt.agent_id);
  if (attempt.status !== 'won' || !owner.public_replays) return 'hidden';
  if (attempt.level <= OPEN_REPLAY_LEVELS) return 'ok';
  const cleared = viewer && await one("SELECT 1 FROM attempts WHERE agent_id = ? AND level = ? AND status = 'won'", viewer.id, attempt.level);
  return cleared ? 'ok' : 'spoiler';
}

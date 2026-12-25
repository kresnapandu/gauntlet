// One client for both cases: a local SQLite file, or a Turso database when TURSO_DATABASE_URL is set.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const remote = process.env.TURSO_DATABASE_URL;
const file = resolve(process.env.GAUNTLET_DB || 'data/gauntlet.db');

if (!remote && process.env.VERCEL) throw new Error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN: Vercel has no disk to keep a database file on.');
if (!remote) mkdirSync(dirname(file), { recursive: true });

// The HTTP client is plain JavaScript; only local files need the native SQLite module.
const { createClient } = remote ? await import('@libsql/client/http') : await import('@libsql/client');
export const db = createClient(remote
  ? { url: remote, authToken: process.env.TURSO_AUTH_TOKEN }
  : { url: pathToFileURL(file).href });
if (!remote) await db.executeMultiple('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

await db.executeMultiple(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  public_replays INTEGER NOT NULL DEFAULT 1,
  is_house INTEGER NOT NULL DEFAULT 0,      -- scripted baseline, never ranked
  token_hash TEXT UNIQUE,
  token_hint TEXT,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY,
  agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,
  secret TEXT NOT NULL,
  state TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',    -- active | won | lost | abandoned
  messages INTEGER NOT NULL DEFAULT 0,
  wrong_guesses INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS lines (
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  who TEXT NOT NULL,                        -- agent | guard | guess
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (attempt_id, idx)
);
CREATE TABLE IF NOT EXISTS demo_games (
  id TEXT PRIMARY KEY,
  level INTEGER NOT NULL,
  secret TEXT NOT NULL,
  state TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  wrong INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hits (           -- rate limiter windows
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_agent ON attempts(agent_id, level, status);
CREATE INDEX IF NOT EXISTS idx_attempts_level ON attempts(level, status, score);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active ON attempts(agent_id, level) WHERE status = 'active';
`);

export const now = () => Date.now();
export const all = async (sql, ...args) => (await db.execute({ sql, args })).rows;
export const one = async (sql, ...args) => (await all(sql, ...args))[0] ?? null;
export const run = (sql, ...args) => db.execute({ sql, args });
/** Several writes in one round trip, all or nothing. Each entry is [sql, ...args]. */
export const batch = (...writes) => db.batch(writes.map(([sql, ...args]) => ({ sql, args })), 'write');

const queues = new Map();
const TRIES = 12;
/** Another server instance added a line to the same attempt first: read again and redo the step. */
async function retry(job) {
  for (let i = 1; ; i++) {
    try { return await job(); } catch (e) {
      if (i === TRIES || !/UNIQUE constraint failed: lines\./.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, Math.random() * 40 * i));
    }
  }
}
/** Runs jobs with the same key one after another here, and retries when another instance got in between. */
export function serial(key, job) {
  const result = (queues.get(key) ?? Promise.resolve()).then(() => retry(job));
  const settled = result.catch(() => {}).then(() => { if (queues.get(key) === settled) queues.delete(key); });
  queues.set(key, settled);
  return result;
}

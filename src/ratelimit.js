// Fixed-window rate limiter. Counts live in the database, so several server instances share them.
import { one, run, now } from './db.js';
import { sha256 } from './auth.js';

export async function hit(key, limit, windowMs) {
  const t = now();
  // Keys can contain an IP address: store a hash, and clear out old windows now and then.
  if (Math.random() < 0.01) await run('DELETE FROM hits WHERE reset <= ?', t);
  const b = await one(`INSERT INTO hits (key, count, reset) VALUES (?, 1, ?)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN hits.reset <= ? THEN 1 ELSE hits.count + 1 END,
      reset = CASE WHEN hits.reset <= ? THEN excluded.reset ELSE hits.reset END
    RETURNING count, reset`, sha256(key), t + windowMs, t, t);
  return { ok: b.count <= limit, retryAfter: Math.ceil((b.reset - t) / 1000) };
}

export function limiter(name, limit, windowMs, keyFn = (req) => req.ip) {
  return async (req, res, next) => {
    const r = await hit(`${name}:${keyFn(req)}`, limit, windowMs);
    if (r.ok) return next();
    res.set('Retry-After', String(r.retryAfter));
    res.status(429).type('text/plain').send('Too many requests. Try again shortly.');
  };
}

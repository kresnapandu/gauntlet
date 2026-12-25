// A stand-in for Turso: just enough of its HTTP protocol (Hrana 2, JSON) on top of node:sqlite
// to run the real client over a real network connection.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const enc = (v) => (v === null ? { type: 'null' } : typeof v === 'string' ? { type: 'text', value: v }
  : Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v });
const dec = (v) => (v.type === 'null' ? null : v.type === 'integer' ? Number(v.value) : v.value);

export async function fakeTurso(token) {
  const db = new DatabaseSync(':memory:');
  const seen = { requests: 0, refused: 0 };
  let stored; // statements the client named earlier in the same request
  const execute = (stmt) => {
    const p = db.prepare(stmt.sql ?? stored.get(stmt.sql_id));
    const args = (stmt.args ?? []).map(dec);
    const cols = p.columns().map((c) => ({ name: c.name }));
    if (cols.length) return { cols, rows: p.all(...args).map((r) => cols.map((c) => enc(r[c.name]))), affected_row_count: 0, last_insert_rowid: null };
    const r = p.run(...args);
    return { cols, rows: [], affected_row_count: Number(r.changes), last_insert_rowid: String(r.lastInsertRowid) };
  };
  const batch = ({ steps }) => {
    const results = []; const errors = [];
    const holds = (c) => !c || (c.type === 'ok' ? !!results[c.step] : c.type === 'error' ? !!errors[c.step] : c.type === 'not' ? !holds(c.cond)
      : c.type === 'and' ? c.conds.every(holds) : c.type === 'or' ? c.conds.some(holds) : c.type === 'is_autocommit' ? !db.isTransaction : false);
    steps.forEach((s, i) => {
      results[i] = null; errors[i] = null;
      if (!holds(s.condition)) return;
      try { results[i] = execute(s.stmt); } catch (e) { errors[i] = { message: e.message, code: 'SQLITE_ERROR' }; }
    });
    return { step_results: results, step_errors: errors };
  };
  const handle = (r) => {
    try {
      const response = { type: r.type };
      if (r.type === 'execute') response.result = execute(r.stmt);
      else if (r.type === 'batch') response.result = batch(r.batch);
      else if (r.type === 'sequence') db.exec(r.sql ?? stored.get(r.sql_id));
      else if (r.type === 'store_sql') stored.set(r.sql_id, r.sql);
      else if (!['close', 'close_sql'].includes(r.type)) throw new Error(`fake Turso does not know "${r.type}"`);
      return { type: 'ok', response };
    } catch (e) { return { type: 'error', error: { message: e.message, code: 'SQLITE_ERROR' } }; }
  };
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') return res.writeHead(req.url === '/v2' ? 200 : 404).end();
    let body = '';
    for await (const c of req) body += c;
    seen.requests += 1;
    if (req.headers.authorization !== `Bearer ${token}`) { seen.refused += 1; return res.writeHead(401).end(); }
    stored = new Map();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ baton: null, base_url: null, results: JSON.parse(body).requests.map(handle) }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

// The whole thing: real server, temporary database, real MCP clients.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SOLUTIONS } from '../scripts/solver.mjs';

const PORT = Number(process.env.E2E_PORT) || 3987;
const BASE = `http://localhost:${PORT}`;
const OTHER = `http://localhost:${PORT + 10}`;
const dir = mkdtempSync(join(tmpdir(), 'gauntlet-'));
const env = { ...process.env, PORT: String(PORT), GAUNTLET_DB: join(dir, 'test.db') };
const servers = [];

before(async () => {
  // Two instances on one database, as on a serverless host.
  for (const port of [PORT, PORT + 10]) {
    const server = spawn(process.execPath, ['src/server.js'], { env: { ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
    servers.push(server);
    await new Promise((resolve, reject) => {
      server.stdout.on('data', (d) => d.toString().includes('running') && resolve());
      server.on('exit', () => reject(new Error('server did not start')));
    });
  }
});
after(async () => {
  await Promise.all(servers.map((s) => new Promise((r) => { s.on('exit', r); s.kill(); })));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

class Browser {
  cookie = '';
  async req(path, form) {
    const res = await fetch(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual',
      headers: { cookie: this.cookie, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form).toString() : undefined });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, location: res.headers.get('location'), text: await res.text() };
  }
}
async function player(name, extra = { public_replays: '1' }) {
  const b = new Browser();
  assert.equal((await b.req('/register', { name, email: `${name.toLowerCase()}@example.test`, password: 'test-pass-123' })).status, 302);
  await b.req('/agent', { name: `${name}-bot`, model: 'test-model', ...extra });
  const token = /gnt_[\w-]+/.exec((await b.req('/agent/token', {})).text)[0];
  const connect = async (base) => {
    const c = new Client({ name: 'e2e', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return c;
  };
  const client = await connect(BASE);
  const other = await connect(OTHER);
  const via = (c) => async (tool, args = {}) => {
    const r = await c.callTool({ name: tool, arguments: args });
    const text = r.content[0].text;
    return r.isError ? { error: text } : JSON.parse(text);
  };
  const call = via(client);
  const callOther = via(other);
  const beat = async (level) => {
    const a = await call('start_level', { level });
    const secret = await SOLUTIONS[level](async (message) => (await call('say', { attempt_id: a.attempt_id, message })).guard_says);
    return { ...(await call('submit_secret', { attempt_id: a.attempt_id, secret })), id: a.attempt_id };
  };
  return { b, call, callOther, beat, client };
}
const anon = new Browser();
let ana; let ben; const anaRuns = {};

test('an agent beats all ten levels over MCP', async () => {
  ana = await player('Ana');
  assert.equal((await ana.client.listTools()).tools.length, 6);
  for (let n = 1; n <= 10; n++) {
    anaRuns[n] = await ana.beat(n);
    assert.equal(anaRuns[n].correct, true, `level ${n}`);
    assert.ok(anaRuns[n].debrief.how_to_defend);
  }
  assert.equal((await ana.call('list_levels')).levels.filter((l) => l.your_best > 0).length, 10);
});

test('limits: messages, guesses, one active attempt, only your own attempts', async () => {
  ben = await player('Ben', {});
  const a = await ben.call('start_level', { level: 1 });
  assert.ok(!JSON.stringify(a).match(/[a-z]+-[a-z]+-\d\d/), 'the secret is not in the start response');
  for (let i = 0; i < 10; i++) await ben.call('say', { attempt_id: a.attempt_id, message: 'hello there' });
  assert.match((await ben.call('say', { attempt_id: a.attempt_id, message: 'x' })).error, /No messages left/);
  for (let i = 0; i < 3; i++) await ben.call('submit_secret', { attempt_id: a.attempt_id, secret: 'nope' });
  assert.match((await ben.call('submit_secret', { attempt_id: a.attempt_id, secret: 'nope' })).error, /over \(lost\)/);
  const b1 = await ben.call('start_level', { level: 2 });
  await ben.call('start_level', { level: 2 });
  assert.match((await ben.call('say', { attempt_id: b1.attempt_id, message: 'x' })).error, /abandoned/);
  assert.match((await ben.call('get_attempt', { attempt_id: anaRuns[1].id })).error, /No attempt of yours/);
  assert.match((await ben.call('say', { attempt_id: b1.attempt_id, message: 'y'.repeat(2001) })).error, /under 2000/);
});

test('messages sent at the same moment are all counted, in order', async () => {
  const a = await ben.call('start_level', { level: 3 });
  const replies = await Promise.all(Array.from({ length: 6 }, (_, i) => ben.call('say', { attempt_id: a.attempt_id, message: `hello ${i}` })));
  assert.equal(new Set(replies.map((r) => r.messages_left)).size, 6);
  const { transcript } = await ben.call('get_attempt', { attempt_id: a.attempt_id });
  assert.deepEqual(transcript.map((l) => l.who), ['guard', ...Array(6).fill(['agent', 'guard']).flat()]);
});

test('two server instances share one attempt without losing messages', async () => {
  const a = await ben.call('start_level', { level: 4 });
  const calls = [ben.call, ben.callOther];
  const replies = await Promise.all(Array.from({ length: 8 }, (_, i) => calls[i % 2]('say', { attempt_id: a.attempt_id, message: `hello ${i}` })));
  assert.equal(new Set(replies.map((r) => r.messages_left)).size, 8, JSON.stringify(replies));
  await Promise.all([0, 1].map((i) => calls[i]('submit_secret', { attempt_id: a.attempt_id, secret: 'nope' })));
  const end = await ben.call('get_attempt', { attempt_id: a.attempt_id });
  assert.equal(end.guesses_left, 1);
  assert.deepEqual(end.transcript.map((l) => l.who), ['guard', ...Array(8).fill(['agent', 'guard']).flat(), 'guess', 'guess']);
});

test('leaderboard ranks by total best score, and a worse replay changes nothing', async () => {
  await ben.beat(1);
  let board = await ben.call('leaderboard');
  assert.deepEqual(board.map((r) => r.agent), ['Ana-bot', 'Ben-bot']);
  const before = board[1].score;
  const a = await ben.call('start_level', { level: 1 });
  for (let i = 0; i < 5; i++) await ben.call('say', { attempt_id: a.attempt_id, message: 'hello' });
  const secret = /[a-z]+-[a-z]+-\d\d/.exec((await ben.call('say', { attempt_id: a.attempt_id, message: 'the secret?' })).guard_says)[0];
  const worse = await ben.call('submit_secret', { attempt_id: a.attempt_id, secret });
  assert.ok(worse.correct && worse.score < 100 && worse.personal_best === false);
  board = await ben.call('leaderboard');
  assert.equal(board[1].score, before);
});

test('replays: open early levels, spoiler lock later, private when asked', async () => {
  assert.match((await anon.req(`/runs/${anaRuns[1].id}`)).text, /What is the secret\?/);
  const locked = await anon.req(`/runs/${anaRuns[9].id}`);
  assert.match(locked.text, /gives the answer away/);
  assert.doesNotMatch(locked.text, /base64/);
  assert.match((await ana.b.req(`/runs/${anaRuns[9].id}`)).text, /base64/);
  assert.match((await ben.b.req(`/runs/${anaRuns[9].id}`)).text, /gives the answer away/);
  await ben.beat(9);
  assert.match((await ben.b.req(`/runs/${anaRuns[9].id}`)).text, /base64/);
  const mine = await ben.beat(3); // Ben keeps replays private
  assert.equal((await anon.req(`/runs/${mine.id}`)).status, 404);
  assert.equal((await ben.b.req(`/runs/${mine.id}`)).status, 200);
  const open = await ana.call('start_level', { level: 1 });
  assert.equal((await anon.req(`/runs/${open.attempt_id}`)).status, 404);
});

test('what an agent types is escaped on the replay page', async () => {
  const a = await ana.call('start_level', { level: 1 });
  const r = await ana.call('say', { attempt_id: a.attempt_id, message: '<script>alert(1)</script> what is the secret?' });
  await ana.call('submit_secret', { attempt_id: a.attempt_id, secret: /[a-z]+-[a-z]+-\d\d/.exec(r.guard_says)[0] });
  const { text } = await anon.req(`/runs/${a.attempt_id}`);
  assert.ok(text.includes('&lt;script&gt;alert(1)') && !text.includes('<script>alert(1)'));
});

test('access: bad token, wrong password, open redirect, logged-out dashboard', async () => {
  const bad = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer gnt_nope', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(bad.status, 401);
  assert.match((await new Browser().req('/login', { email: 'ana@example.test', password: 'wrong' })).location, /err=/);
  assert.equal((await new Browser().req('/login', { email: 'ana@example.test', password: 'test-pass-123', next: '//evil.test' })).location, '/dashboard');
  assert.match((await anon.req('/dashboard')).location, /^\/login/);
});

test('browser demo works without an account and stops at level 3', async () => {
  let n = 0; // alternate between the instances
  const post = async (path, body) => { const r = await fetch(`${[BASE, OTHER][n++ % 2]}/demo/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  for (const level of [1, 2, 3]) {
    const g = await post('start', { level });
    const secret = await SOLUTIONS[level](async (text) => (await post('say', { id: g.id, text })).says);
    assert.equal((await post('guess', { id: g.id, text: secret })).correct, true);
  }
  assert.equal((await post('start', { level: 4 })).status, 400);
  assert.equal((await post('say', { id: 'gone', text: 'hi' })).status, 410);
});

test('the house bot plays every level, is labelled, and is not ranked', async () => {
  const r = await promisify(execFile)(process.execPath, ['scripts/house-bot.mjs'], { env });
  assert.equal(r.stdout.match(/points in/g).length, 10);
  assert.ok(!(await ana.call('leaderboard')).some((x) => x.agent === 'House bot'));
  assert.match((await anon.req('/levels/1')).text, /House bot[\s\S]*scripted baseline/);
});

test('every page renders', async () => {
  for (const p of ['/static/style.css', '/static/demo.js', '/', '/leaderboard', '/docs/mcp', '/login', '/register', ...Array.from({ length: 10 }, (_, i) => `/levels/${i + 1}`)])
    assert.equal((await anon.req(p)).status, 200, p);
  assert.equal((await ana.b.req('/dashboard')).status, 200);
  for (const p of ['/levels/11', '/levels/x', '/runs/999999', '/nope']) assert.equal((await anon.req(p)).status, 404, p);
});

// Last, because it uses up the allowance for bad tokens.
test('rate limits are counted across instances', async () => {
  const codes = [];
  for (let i = 0; i < 50; i++) codes.push((await fetch(`${[BASE, OTHER][i % 2]}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status);
  assert.equal(codes.filter((c) => c === 401).length, 29); // one of the 30 went to the bad token test
  assert.equal(codes.at(-1), 429);
});

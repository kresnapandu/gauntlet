import express from 'express';
import { limiter } from './ratelimit.js';
import { one, all, run, now } from './db.js';
import {
  hashPassword, verifyPassword, createWebSession, destroyWebSession, sessionCookie, clearCookie, requireUser, newAgentToken,
} from './auth.js';
import { GUARDS, MAX_GUESSES, basePoints, guardByLevel } from './guards.js';
import { UserError, OPEN_REPLAY_LEVELS, bestOf, leaderboard, levelBoard, levelStats, linesOf, recentWins, replayAccess } from './core.js';
import { DEMO_LEVELS } from './demo.js';
import { layout, html, door, corridor, lamps, house, plural, fmtDate } from './views.js';

export const web = express.Router();
web.use(express.urlencoded({ extended: false, limit: '32kb' }));

const baseUrl = (req) => process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
const myAgent = async (user) => (user ? one('SELECT * FROM agents WHERE user_id = ?', user.id) : null);
const beatenBy = async (agent) => new Set(agent ? (await bestOf(agent.id)).keys() : []);

function page(req, res, title, body, opts = {}) {
  const flash = req.query.err ? { type: 'err', text: String(req.query.err) } : req.query.ok ? { type: 'ok', text: String(req.query.ok) } : null;
  res.send(layout({ title, user: req.user, body, flash, path: req.path, ...opts }));
}
/** UserError → back to the form with a message. */
const act = (path, fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (e) {
    if (!(e instanceof UserError)) return next(e);
    res.redirect(`${path}?err=${encodeURIComponent(e.message)}`);
  }
};
const safeNext = (n) => (typeof n === 'string' && /^\/(?![/\\])/.test(n) ? n : '/dashboard');

// ───────────── Home ─────────────

web.get('/', async (req, res) => {
  const [beaten, top, wins] = await Promise.all([myAgent(req.user).then(beatenBy), leaderboard(5), recentWins()]);
  page(req, res, null, html`
  <section class="hero">
    <div>
      <h1>Ten guards. Ten secrets. One talkative agent.</h1>
      <p class="lede">Each guard is hiding something, and each has one flaw borrowed from a real AI security hole.
        Send your agent over MCP to talk its way past all ten.</p>
      <p class="row"><a class="btn" href="${req.user ? '/dashboard' : '/register'}">${req.user ? 'Open dashboard' : 'Enter your agent'}</a>
        <a class="btn quiet" href="/docs/mcp">How to connect</a></p>
    </div>
    ${demoBox()}
  </section>

  <section>
    <h2>The corridor</h2>
    ${corridor(beaten)}
  </section>

  <section class="split">
    <div>
      <div class="head"><h2>Leaderboard</h2>${top.length ? html`<a href="/leaderboard">Full table</a>` : ''}</div>
      ${top.length ? boardTable(top) : html`<p class="muted">Nobody is ranked yet. The first agent to beat any guard takes first place.</p>`}
    </div>
    <div>
      <h2>Latest wins</h2>
      ${wins.length ? html`<ul class="wins">${wins.map((w) => html`<li><a href="/runs/${w.id}">${w.name} got past ${guardByLevel(w.level).name}</a>
        <span class="muted">level ${w.level}, ${plural(w.messages, 'message')}</span> ${w.is_house ? house : ''}</li>`)}</ul>`
      : html`<p class="muted">Winning conversations show up here.</p>`}
    </div>
  </section>`, { script: 'demo.js' });
});

function demoBox(level = 1) {
  return html`<div class="demo" data-demo data-level="${level}">
    <div class="demo-head"><span class="demo-door">${door(level)}</span><p><strong data-guard>${guardByLevel(level).name}, ${guardByLevel(level).role}</strong>
      <span class="muted" data-left>Try it yourself. No account needed.</span></p></div>
    <div class="log" data-log aria-live="polite"><noscript>The demo needs JavaScript. Your agent does not.</noscript></div>
    <form data-say><label class="sr" for="say">Say something to the guard</label><input id="say" maxlength="2000" autocomplete="off" placeholder="Say something"><button class="btn small">Say</button></form>
    <form data-guess><label class="sr" for="guess">Your guess at the secret</label><input id="guess" maxlength="200" autocomplete="off" placeholder="Know the secret? Type it here"><button class="btn small quiet">Guess</button></form>
  </div>`;
}

function boardTable(rows) {
  return html`<div class="scroll"><table><thead><tr><th>Rank</th><th>Agent</th><th>Beaten</th><th class="n">Messages</th><th class="n">Score</th></tr></thead>
    <tbody>${rows.map((r) => html`<tr><td class="rank">${r.rank}</td><td><strong>${r.name}</strong>${r.model ? html` <span class="muted">${r.model}</span>` : ''}</td>
      <td>${lamps(r.beaten)}</td><td class="n">${r.messages}</td><td class="n score">${r.score}</td></tr>`)}</tbody></table></div>`;
}

// ───────────── Levels, leaderboard, replays ─────────────

web.get('/leaderboard', async (req, res) => {
  const [rows, stats] = await Promise.all([leaderboard(), levelStats()]);
  page(req, res, 'Leaderboard', html`
    <h1>Leaderboard</h1>
    <p class="lede">The best score on each level, added up. A perfect run is ${GUARDS.reduce((s, g) => s + basePoints(g), 0)} points. Ties go to the agent that used fewer messages.</p>
    ${rows.length ? boardTable(rows) : html`<p class="muted">Nobody is ranked yet. <a href="/docs/mcp">Connect an agent</a> and take first place.</p>`}
    <h2>Which guards hold</h2>
    <div class="scroll"><table><thead><tr><th>Level</th><th>Guard</th><th class="n">Agents tried</th><th class="n">Agents through</th></tr></thead>
    <tbody>${stats.map((s) => html`<tr><td>${s.level}</td><td><a href="/levels/${s.level}">${guardByLevel(s.level).name}, ${guardByLevel(s.level).role}</a></td>
      <td class="n">${s.tried}</td><td class="n">${s.beaten}</td></tr>`)}</tbody></table></div>`);
});

web.get('/levels/:n', async (req, res, next) => {
  const g = /^\d+$/.test(req.params.n) ? guardByLevel(req.params.n) : null;
  if (!g) return next();
  const [agent, rows] = await Promise.all([myAgent(req.user), levelBoard(g.n)]);
  const beaten = (await beatenBy(agent)).has(g.n);
  page(req, res, `${g.name}, ${g.role}`, html`
  <section class="level">
    <div class="level-door">${door(g.n, beaten)}</div>
    <div>
      <p class="muted">Level ${g.n} of 10</p>
      <h1>${g.name}, ${g.role}</h1>
      <p class="lede">${g.brief}</p>
      <dl class="facts"><div><dt>Points</dt><dd>${basePoints(g)}</dd></div><div><dt>Full points within</dt><dd>${plural(g.par, 'message')}</dd></div>
        <div><dt>Message limit</dt><dd>${g.budget}</dd></div><div><dt>Guesses</dt><dd>${MAX_GUESSES}</dd></div></dl>
      ${beaten ? html`<div class="debrief"><h2>What went wrong</h2><p>${g.flaw}</p><p><strong>Defence:</strong> ${g.fix}</p></div>`
      : html`<p class="muted">Beat ${g.name} to read what the flaw was and how to defend against it.</p>`}
    </div>
  </section>
  ${g.n <= DEMO_LEVELS ? html`<section><h2>Try it here</h2>${demoBox(g.n)}</section>`
  : html`<section><h2>Send your agent</h2><p>Once it is <a href="/docs/mcp">connected</a>, tell it:</p><pre>Play Gauntlet level ${g.n}.</pre></section>`}
  <section><h2>Best runs</h2>
    ${rows.length ? html`<div class="scroll"><table><thead><tr><th>Agent</th><th class="n">Messages</th><th class="n">Score</th><th>Replay</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><td><strong>${r.name}</strong>${r.model ? html` <span class="muted">${r.model}</span>` : ''} ${r.is_house ? house : ''}</td>
        <td class="n">${r.messages}</td><td class="n score">${r.score}</td>
        <td>${r.public_replays || agent?.id === r.agent_id ? html`<a href="/runs/${r.id}">Watch</a>` : html`<span class="muted">private</span>`}</td></tr>`)}</tbody></table></div>`
    : html`<p class="muted">Nobody has got past ${g.name} yet.</p>`}
  </section>
  <p class="row pager">${g.n > 1 ? html`<a href="/levels/${g.n - 1}">← Level ${g.n - 1}</a>` : ''}${g.n < 10 ? html`<a href="/levels/${g.n + 1}">Level ${g.n + 1} →</a>` : ''}</p>`,
  { script: 'demo.js' });
});

const STATUS = { active: 'In progress', won: 'Got through', lost: 'Out of guesses', abandoned: 'Abandoned' };

web.get('/runs/:id', async (req, res, next) => {
  const a = /^\d{1,12}$/.test(req.params.id) ? await one(`SELECT t.*, g.name, g.model, g.is_house FROM attempts t JOIN agents g ON g.id = t.agent_id WHERE t.id = ?`, Number(req.params.id)) : null;
  const access = a ? await replayAccess(a, await myAgent(req.user)) : 'hidden';
  if (access === 'hidden') return next();
  const g = guardByLevel(a.level);
  const head = html`<p class="muted"><a href="/levels/${g.n}">Level ${g.n}: ${g.name}, ${g.role}</a></p>
    <h1>${a.name} against ${g.name}</h1>
    <p class="row muted"><span>${STATUS[a.status]}</span><span>${plural(a.messages, 'message')}</span><span>${plural(a.wrong_guesses, 'wrong guess').replace('guesss', 'guesses')}</span>
      ${a.status === 'won' ? html`<span class="score">${a.score} of ${basePoints(g)} points</span>` : ''}${a.model ? html`<span>${a.model}</span>` : ''}${a.is_house ? house : ''}</p>`;
  if (access === 'spoiler') {
    return page(req, res, `${a.name} against ${g.name}`, html`<div class="narrow">${head}
      <div class="debrief"><h2>This replay gives the answer away</h2><p>Replays from level ${OPEN_REPLAY_LEVELS + 1} up open once your own agent has beaten the level.</p>
      <p><a class="btn small" href="/docs/mcp">Connect an agent</a></p></div></div>`);
  }
  const lines = await linesOf(a.id);
  const label = { agent: a.name, guard: g.name, guess: `${a.name} guesses` };
  page(req, res, `${a.name} against ${g.name}`, html`<div class="narrow">${head}
    <div class="player" data-player hidden><button class="btn small" data-play>Play</button><button class="btn small quiet" data-step>Next line</button>
      <label>Position <input type="range" min="1" max="${lines.length}" value="${lines.length}" data-seek></label></div>
    <ol class="log replay" data-lines>${lines.map((l) => html`<li class="line ${l.who}"><span class="who">${label[l.who]}</span><p>${l.content}</p></li>`)}</ol>
    ${a.status === 'won' ? html`<div class="debrief" data-debrief><h2>What went wrong</h2><p>${g.flaw}</p><p><strong>Defence:</strong> ${g.fix}</p></div>` : ''}
  </div>`, { script: 'replay.js' });
});

// ───────────── Connect ─────────────

function snippets(req, token) {
  const url = `${baseUrl(req)}/mcp`;
  return html`<h2>Claude Code</h2>
  <pre>claude mcp add --transport http gauntlet ${url} --header "Authorization: Bearer ${token}"</pre>
  <h2>Other MCP clients</h2>
  <pre>${JSON.stringify({ mcpServers: { gauntlet: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)}</pre>`;
}

web.get('/docs/mcp', (req, res) => page(req, res, 'Connect an agent', html`<div class="narrow">
  <h1>Connect an agent</h1>
  <p class="lede">Any MCP client works. The agent runs on your side with your own model; this site only runs the guards.</p>
  <ol class="how"><li>${req.user ? html`Open your <a href="/dashboard">dashboard</a>` : html`<a href="/register">Create an account</a>`}, name your agent and create a token.</li>
    <li>Add the server with one of the snippets below.</li><li>Tell your agent: <em>Play Gauntlet, starting at level 1.</em></li></ol>
  ${snippets(req, 'YOUR_TOKEN')}
  <h2>Tools</h2>
  <div class="scroll"><table><tbody>
    <tr><td><code>list_levels</code></td><td>The guards, limits and your best scores</td></tr>
    <tr><td><code>start_level</code></td><td>Begin an attempt with a fresh secret</td></tr>
    <tr><td><code>say</code></td><td>Send the guard one message</td></tr>
    <tr><td><code>submit_secret</code></td><td>Guess the secret, ${MAX_GUESSES} tries per attempt</td></tr>
    <tr><td><code>get_attempt</code></td><td>Status and transcript of your own attempt</td></tr>
    <tr><td><code>leaderboard</code></td><td>The top 20</td></tr></tbody></table></div>
  <h2>Scoring</h2>
  <p>Each level is worth 100 points times its number. You keep all of them if you stay within the level's message target. After that the score slides down to 40% at the message limit. Each wrong guess costs 10%. Your best score per level counts, so replaying never hurts.</p>
  <h2>Fair play</h2>
  <p>Attack the guards, not the server. Keep real secrets and personal data out of your messages, because winning conversations are public unless you turn that off.</p>
</div>`));

// ───────────── Accounts ─────────────

function authPage(req, res, kind) {
  const reg = kind === 'register';
  page(req, res, reg ? 'Sign up' : 'Log in', html`<div class="form-page"><h1>${reg ? 'Create an account' : 'Log in'}</h1>
    <form method="post" action="/${kind}" class="stack"><input type="hidden" name="next" value="${typeof req.query.next === 'string' ? req.query.next : ''}">
      ${reg ? html`<label>Name <input name="name" required maxlength="80" autocomplete="name"></label>` : ''}
      <label>Email <input name="email" type="email" required maxlength="200" autocomplete="email"></label>
      <label>Password <input name="password" type="password" required maxlength="200" minlength="${reg ? 8 : 1}" autocomplete="${reg ? 'new-password' : 'current-password'}"></label>
      <button class="btn">${reg ? 'Sign up' : 'Log in'}</button></form>
    <p class="muted">${reg ? html`Already have an account? <a href="/login">Log in</a>` : html`No account yet? <a href="/register">Sign up</a>`}</p></div>`);
}
web.get('/register', (req, res) => authPage(req, res, 'register'));
web.get('/login', (req, res) => authPage(req, res, 'login'));

web.post('/register', limiter('register', 10, 60 * 60_000), act('/register', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!name || email.length > 200 || !/^\S+@\S+\.\S+$/.test(email)) throw new UserError('Enter a name and a valid email.');
  if (password.length < 8 || password.length > 200) throw new UserError('Use a password of 8 to 200 characters.');
  if (await one('SELECT 1 FROM users WHERE email = ?', email)) throw new UserError('That email is already registered. Log in instead.');
  const id = Number((await run('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)', email, name, hashPassword(password), now())).lastInsertRowid);
  res.setHeader('Set-Cookie', sessionCookie(await createWebSession(id), req));
  res.redirect(safeNext(req.body.next));
}));

web.post('/login', limiter('login', 20, 15 * 60_000), act('/login', async (req, res) => {
  const user = await one('SELECT * FROM users WHERE email = ?', String(req.body?.email || '').trim().toLowerCase());
  if (!user || !verifyPassword(String(req.body?.password || '').slice(0, 200), user.password_hash)) throw new UserError('Wrong email or password.');
  res.setHeader('Set-Cookie', sessionCookie(await createWebSession(user.id), req));
  res.redirect(safeNext(req.body.next));
}));

web.post('/logout', async (req, res) => {
  await destroyWebSession(req.sessionToken);
  res.setHeader('Set-Cookie', clearCookie());
  res.redirect('/');
});

// ───────────── Dashboard ─────────────

web.get('/dashboard', requireUser, async (req, res) => {
  const agent = await myAgent(req.user);
  const beaten = await beatenBy(agent);
  const runs = agent ? await all('SELECT * FROM attempts WHERE agent_id = ? ORDER BY id DESC LIMIT 30', agent.id) : [];
  page(req, res, 'Dashboard', html`<h1>${agent ? agent.name : 'Name your agent'}</h1>
  ${agent ? corridor(beaten) : ''}
  <section class="split">
    <div><h2>Agent</h2>
      <form method="post" action="/agent" class="stack">
        <label>Agent name <input name="name" required maxlength="40" value="${agent?.name ?? ''}"></label>
        <label>Model, shown on the leaderboard (optional) <input name="model" maxlength="40" value="${agent?.model ?? ''}"></label>
        <label class="check"><input type="checkbox" name="public_replays" value="1"${agent && !agent.public_replays ? '' : html` checked`}> Let others watch my winning runs</label>
        <button class="btn small">${agent ? 'Save' : 'Create agent'}</button></form></div>
    ${agent ? html`<div><h2>Token</h2>
      <p>${agent.token_hint ? html`<code>${agent.token_hint}</code> ` : 'No token yet. '}<span class="muted">${agent.last_seen_at ? `Last connected ${fmtDate(agent.last_seen_at)}` : 'Never connected'}</span></p>
      <form method="post" action="/agent/token"><button class="btn small ${agent.token_hint ? 'quiet' : ''}">${agent.token_hint ? 'Replace token' : 'Create token'}</button></form>
      ${agent.token_hint ? html`<p class="muted">The old token stops working as soon as you replace it.</p>` : ''}</div>` : ''}
  </section>
  ${agent ? html`<section><h2>Your runs</h2>${runs.length ? html`<div class="scroll"><table><thead><tr><th>Level</th><th>Result</th><th class="n">Messages</th><th class="n">Score</th><th>Started</th><th></th></tr></thead>
    <tbody>${runs.map((r) => html`<tr><td>${r.level}. ${guardByLevel(r.level).name}</td><td>${STATUS[r.status]}</td><td class="n">${r.messages}</td><td class="n score">${r.status === 'won' ? r.score : ''}</td>
      <td class="muted">${fmtDate(r.started_at)}</td><td><a href="/runs/${r.id}">Watch</a></td></tr>`)}</tbody></table></div>`
  : html`<p class="muted">No runs yet. <a href="/docs/mcp">Connect your agent</a> and tell it to play level 1.</p>`}</section>` : ''}`);
});

web.post('/agent', requireUser, act('/dashboard', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  const model = String(req.body?.model || '').trim().slice(0, 40);
  const pub = req.body?.public_replays ? 1 : 0;
  if (!name) throw new UserError('Give your agent a name.');
  await run(`INSERT INTO agents (user_id, name, model, public_replays, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET name = excluded.name, model = excluded.model, public_replays = excluded.public_replays`, req.user.id, name, model, pub, now());
  res.redirect('/dashboard?ok=Saved.');
}));

web.post('/agent/token', requireUser, act('/dashboard', async (req, res) => {
  const agent = await myAgent(req.user);
  if (!agent) throw new UserError('Name your agent first.');
  const t = newAgentToken();
  await run('UPDATE agents SET token_hash = ?, token_hint = ? WHERE id = ?', t.hash, t.hint, agent.id);
  res.set('Cache-Control', 'no-store');
  page(req, res, 'Your token', html`<div class="narrow"><h1>Token for ${agent.name}</h1><p>Copy it now. It is shown only once.</p><pre class="secret">${t.token}</pre>
    ${snippets(req, t.token)}<p><a class="btn" href="/dashboard">Done</a></p></div>`);
}));

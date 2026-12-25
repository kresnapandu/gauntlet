import express from 'express';
import { fileURLToPath } from 'node:url';
import { loadUser } from './auth.js';
import { web } from './web.js';
import { mcp } from './mcp.js';
import { demo } from './demo.js';
import { db } from './db.js';
import { layout, html } from './views.js';

const app = express();
app.disable('x-powered-by');
// Behind a hosting proxy set TRUST_PROXY=1 so req.ip and https are read correctly.
app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : 'loopback');

app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  next();
});

app.get('/healthz', (_req, res) => res.type('text/plain').send('ok'));
// Vercel serves public/ itself and ignores this line; everywhere else it does the work.
app.use('/static', express.static(fileURLToPath(new URL('../public/static', import.meta.url)), { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use(mcp);
app.use(demo);
app.use(loadUser, web);

app.use((req, res) => res.status(404).send(layout({ title: 'Not found', user: req.user, body: html`<h1>Nothing behind this door</h1><p><a href="/">Back to the corridor</a></p>` })));
app.use((err, req, res, _next) => {
  const code = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (code === 500) console.error(err);
  if (req.path.startsWith('/demo') || req.path === '/mcp') return res.status(code).json({ error: code === 500 ? 'Something went wrong.' : 'Bad request.' });
  res.status(code).send(layout({ title: 'Error', user: req.user, body: html`<h1>Something went wrong</h1><p>Try again in a moment.</p>` }));
});

// Optional: fill an empty site with the scripted bot's replays. Does nothing once the bot has played.
// On Vercel this runs in the build step instead (see vercel.json).
if (process.env.HOUSE_BOT === '1') await import('../scripts/house-bot.mjs');

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => console.log(`Gauntlet running at http://localhost:${port} (MCP: /mcp)`));
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => { db.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

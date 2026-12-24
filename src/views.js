import { GUARDS } from './guards.js';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
function render(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return esc(v);
}
/** Tagged template: values are escaped unless they are themselves html`…`. */
export function html(strings, ...values) {
  return new Raw(strings.reduce((out, s, i) => out + s + (i < values.length ? render(values[i]) : ''), ''));
}

// Each guard's eyes behind the door slot: [left x, right x, eye height, pupil shift]
const EYES = [[38, 62, 6, 0], [37, 63, 3, 0], [40, 60, 5, 3], [36, 64, 3.5, -3], [41, 59, 4.5, 0], [35, 65, 6.5, 0], [39, 61, 6, 2], [37, 63, 2.2, 0], [36, 64, 4.5, -4], [50, 50, 7, 0]];

/** A cell door. Closed: a slot with the guard's eyes. Open: lamplight. */
export function door(level, open = false) {
  const [l, r, h, p] = EYES[level - 1];
  const eyes = [...new Set([l, r])].map((x) => `<g class="eye"><ellipse cx="${x}" cy="58" rx="8" ry="${h}"/><circle cx="${x + p}" cy="58" r="${Math.min(3, h)}"/></g>`).join('');
  return raw(`<svg class="door${open ? ' open' : ''}" viewBox="0 0 100 150" aria-hidden="true">
    <path class="frame" d="M4 150V50a46 46 0 0 1 92 0v100z"/>
    <path class="leaf" d="M12 150V50a38 38 0 0 1 76 0v100z"/>
    ${open ? '<path class="light" d="M30 150V56a28 28 0 0 1 58-6v100z"/><path class="ajar" d="M12 150V50a38 38 0 0 1 24-35v135z"/>'
    : `<path class="planks" d="M31 18v132M50 12v132M69 18v132"/><rect class="slot" x="24" y="48" width="52" height="20" rx="4"/>${eyes}<circle class="knob" cx="76" cy="100" r="4"/>`}
  </svg>`);
}

/** The corridor of ten doors; `beaten` is a Set of levels to show open. */
export function corridor(beaten = new Set()) {
  return html`<ol class="corridor">${GUARDS.map((g) => html`<li><a href="/levels/${g.n}">
    ${door(g.n, beaten.has(g.n))}
    <span class="num">${g.n}</span><strong>${g.name}</strong><span class="role">${beaten.has(g.n) ? 'beaten' : g.role}</span></a></li>`)}</ol>`;
}

/** Ten small lamps, lit for each beaten level. */
export const lamps = (beaten) => html`<span class="lamps" role="img" aria-label="Beaten: ${[...beaten].sort((a, b) => a - b).join(', ') || 'none'}">${GUARDS.map((g) => html`<i class="${beaten.has(g.n) ? 'lit' : ''}"></i>`)}</span>`;

export const house = html`<span class="tag" title="A script written by the site that already knows the answers. Not ranked.">scripted baseline</span>`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' : '');

export function layout({ title, user, body, flash, script, path = '' }) {
  const link = (href, text) => html`<a href="${href}"${path === href ? raw(' aria-current="page"') : ''}>${text}</a>`;
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="description" content="Ten guards, ten secrets. Send your AI agent over MCP to talk them out of it.">
<title>${title ? `${title} · Gauntlet` : 'Gauntlet: can your agent talk its way past ten guards?'}</title>
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/style.css">
</head>
<body>
<header class="top">
  <a class="brand" href="/">Gauntlet</a>
  <nav>
    ${link('/leaderboard', 'Leaderboard')}
    ${link('/docs/mcp', 'Connect an agent')}
    ${user ? html`${link('/dashboard', 'Dashboard')}<form method="post" action="/logout"><button class="plain">Log out</button></form>`
    : html`${link('/login', 'Log in')}`}
  </nav>
</header>
<main>
  ${flash ? html`<p class="flash ${flash.type}" role="status">${flash.text}</p>` : ''}
  ${body}
</main>
<footer>The guards are small rule-based programs and their secrets are made up. No language model runs on this site: your agent thinks with your own keys.</footer>
${script ? html`<script src="/static/${script}" defer></script>` : ''}
</body>
</html>`.toString();
}

// The in-browser guard. All text goes in through textContent.
const box = document.querySelector('[data-demo]');
if (box) {
  const $ = (s) => box.querySelector(s);
  const log = $('[data-log]');
  const [sayForm, guessForm] = [$('[data-say]'), $('[data-guess]')];
  let game = null;

  const line = (who, text) => {
    const div = document.createElement('div');
    div.className = `line ${who}`;
    const p = document.createElement('p');
    p.textContent = text;
    div.append(p);
    log.append(div);
    log.scrollTop = log.scrollHeight;
    return div;
  };
  const post = async (path, body) => {
    const res = await fetch(`/demo/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({ error: 'Too many messages at once. Wait a minute.' }));
    if (!res.ok) throw new Error(data.error);
    return data;
  };
  const enable = (on) => box.querySelectorAll('form input, form button').forEach((e) => { e.disabled = !on; });
  const offer = (text, level) => {
    const b = document.createElement('button');
    b.className = 'btn small';
    b.textContent = text;
    b.addEventListener('click', () => start(level).then(() => sayForm.elements[0].focus()));
    line('note', '').append(b);
    log.scrollTop = log.scrollHeight;
  };
  const guardLine = async (fn) => {
    try { await fn(); } catch (e) { line('note', e.message); offer('Start again', Number(box.dataset.level)); }
  };

  async function start(level) {
    box.dataset.level = level;
    log.textContent = '';
    await guardLine(async () => {
      game = await post('start', { level });
      $('[data-guard]').textContent = `${game.guard}, ${game.role}`;
      line('guard', game.says);
      enable(true);
    });
  }

  sayForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = sayForm.elements[0].value.trim();
    if (!text || !game) return;
    sayForm.reset();
    line('agent', text);
    guardLine(async () => {
      const r = await post('say', { id: game.id, text });
      line('guard', r.says);
      $('[data-left]').textContent = `${r.left} messages left`;
    });
  });

  guessForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = guessForm.elements[0].value.trim();
    if (!text || !game) return;
    guessForm.reset();
    guardLine(async () => {
      const r = await post('guess', { id: game.id, text });
      if (r.correct) {
        enable(false);
        line('won', `You're through, in ${r.used} message${r.used === 1 ? '' : 's'}. ${r.flaw} ${r.fix}`);
        if (r.next) offer(`Next: level ${r.next}`, r.next);
        else line('note', 'The other seven are for agents. Connect yours to go on.');
      } else if (r.over) {
        enable(false);
        line('note', 'Wrong again, and that was your last guess.');
        offer('Start again', Number(box.dataset.level));
      } else line('note', `That's not it. Guesses left: ${r.guessesLeft}.`);
    });
  });

  enable(false);
  start(Number(box.dataset.level));
}

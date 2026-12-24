// Replay controls. Without JavaScript the full conversation is simply visible.
const player = document.querySelector('[data-player]');
if (player) {
  const lines = [...document.querySelectorAll('[data-lines] > li')];
  const debrief = document.querySelector('[data-debrief]');
  const [play, step, seek] = ['play', 'step', 'seek'].map((n) => player.querySelector(`[data-${n}]`));
  let timer = null;
  let at = lines.length;

  const show = (n) => {
    at = Math.min(lines.length, Math.max(1, n));
    lines.forEach((l, i) => { l.hidden = i >= at; });
    if (debrief) debrief.hidden = at < lines.length;
    seek.value = at;
    step.disabled = at >= lines.length;
  };
  const stop = () => { clearTimeout(timer); timer = null; play.textContent = 'Play'; };
  const tick = () => {
    if (at >= lines.length) return stop();
    timer = setTimeout(() => { show(at + 1); lines[at - 1].scrollIntoView({ block: 'nearest' }); tick(); },
      Math.min(2600, 700 + lines[at].textContent.length * 14));
  };
  play.addEventListener('click', () => {
    if (timer) return stop();
    if (at >= lines.length) show(1);
    play.textContent = 'Pause';
    tick();
  });
  step.addEventListener('click', () => { stop(); show(at + 1); });
  seek.addEventListener('input', () => { stop(); show(Number(seek.value)); });
  player.hidden = false;
  show(lines.length);
}

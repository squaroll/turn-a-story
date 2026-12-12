export const settle = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function springCard(card, face) {
  const pose = [0, 0, 0];
  const velocity = [0, 0, 0];
  const target = [0, 0, 0];
  let frame = 0;
  let last = 0;
  let pressed = false;

  function step(now) {
    frame = 0;
    if (!card.isConnected) return;
    const dt = Math.min(0.032, last ? (now - last) / 1000 : 1 / 60) / 4;
    last = now;
    let moving = false;
    for (let i = 0; i < pose.length; i++) {
      for (let sub = 0; sub < 4; sub++) {
        velocity[i] += ((target[i] - pose[i]) * 560 - velocity[i] * 24) * dt;
        pose[i] += velocity[i] * dt;
      }
      if (Math.abs(target[i] - pose[i]) + Math.abs(velocity[i]) > 0.004) moving = true;
      else { pose[i] = target[i]; velocity[i] = 0; }
    }
    const [x, y, pressure] = pose;
    face.style.transform = `perspective(1000px) translate3d(${x * 7}px,${y * 7 - 4 * Math.hypot(x,y)}px,0) rotateX(${-y * 10}deg) rotateY(${x * 10}deg) scale(${1 - pressure * .026})`;
    face.style.setProperty('--light-x', x.toFixed(3));
    face.style.setProperty('--light-y', y.toFixed(3));
    if (moving) frame = requestAnimationFrame(step);
    else last = 0;
  }
  function wake() { if (!frame) frame = requestAnimationFrame(step); }
  function measureDescription() {
    const text = face.querySelector('.project-description p');
    if (!text) return;
    const extra = Math.max(0, text.offsetHeight - 3 * Number.parseFloat(getComputedStyle(text).lineHeight));
    face.style.setProperty('--description-extra', extra + 'px');
    text.closest('.project-description').classList.toggle('is-clipped', extra > 0);
  }
  card.addEventListener('pointerenter', measureDescription);
  card.addEventListener('focusin', measureDescription);
  new ResizeObserver(measureDescription).observe(card);
  function release() { pressed = false; target[2] = 0; wake(); }
  card.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const rect = card.getBoundingClientRect();
    const axis = (value, start, size) => Math.max(-1, Math.min(1, 2 * (value - start) / size - 1));
    target[0] = axis(event.clientX, rect.left, rect.width);
    target[1] = axis(event.clientY, rect.top, rect.height);
    if (pressed && !event.buttons) release();
    wake();
  });
  card.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    pressed = true;
    target[2] = 1;
    wake();
  });
  card.addEventListener('pointerup', release);
  card.addEventListener('pointercancel', release);
  card.addEventListener('pointerleave', () => { target.fill(0); release(); });
}

const folds = new WeakMap();
export function fold(element, open) {
  const start = element.getBoundingClientRect().height;
  folds.get(element)?.cancel();
  element.hidden = false;
  element.inert = !open;
  const end = open ? element.getBoundingClientRect().height : 0;
  const animation = element.animate(
    [{ height: `${start}px`, opacity: start ? 1 : 0 }, { height: `${end}px`, opacity: open ? 1 : 0 }],
    { duration: 210, easing: settle });
  element.classList.add('folding');
  folds.set(element, animation);
  animation.onfinish = () => {
    element.classList.remove('folding');
    element.hidden = !open;
    folds.delete(element);
  };
}

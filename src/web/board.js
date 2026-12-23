// The map as a board: drag to move, wheel or pinch to zoom, search to jump to a feature.
// Without this script the drawing scrolls and every circle is a plain link.
const canvas = document.querySelector('.canvas');

function setupMap(canvas) {
  const DRAG_PX = 4;
  const GO_MS = 380;
  const NEAR = 1.3;
  /** Kept free at the top for the buttons that float there. */
  const TOP_PX = 60;
  const [MIN, MAX] = [0.2, 3];
  /** Below this, names are too small to read, so the first view starts closer. */
  const READABLE = 0.75;

  const svg = canvas.querySelector('.map');
  const tools = canvas.querySelector('.map-tools');
  const level = tools.querySelector('[data-zoom=reset]');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const whole = { w: svg.width.baseVal.value, h: svg.height.baseVal.value };
  // The middle of the view, in the units of the drawing, and how close it is.
  let view = { x: whole.w / 2, y: whole.h / 2, k: 1 };
  let size = null;
  let moving = 0;

  const within = (n, min, max) => Math.min(max, Math.max(min, n));

  function look({ x, y, k }) {
    // The middle never leaves the drawing, so nobody gets lost in empty space.
    view = { x: within(x, 0, whole.w), y: within(y, 0, whole.h), k: within(k, MIN, MAX) };
    const [w, h] = [size.w / view.k, size.h / view.k];
    svg.setAttribute('viewBox', `${view.x - w / 2} ${view.y - h / 2} ${w} ${h}`);
    level.textContent = `${Math.round(view.k * 100)}%`;
    const dots = 24 * view.k;
    canvas.style.backgroundSize = `${dots}px ${dots}px`;
    canvas.style.backgroundPosition = `${size.w / 2 - view.x * view.k}px ${size.h / 2 - view.y * view.k}px`;
  }

  /** Follows the hand at once; any travel in progress stops. */
  function now(next) {
    cancelAnimationFrame(moving);
    look(next);
  }

  function travel(to) {
    cancelAnimationFrame(moving);
    if (still.matches) return look(to);
    const from = view;
    const start = performance.now();
    const step = (time) => {
      const t = within((time - start) / GO_MS, 0, 1);
      const e = 1 - (1 - t) ** 3;
      const mix = (key) => from[key] + (to[key] - from[key]) * e;
      look({ x: mix('x'), y: mix('y'), k: mix('k') });
      if (t < 1) moving = requestAnimationFrame(step);
    };
    moving = requestAnimationFrame(step);
  }

  const fitting = () =>
    within(Math.min(size.w / whole.w, (size.h - TOP_PX) / whole.h) * 0.96, MIN, 1);
  const all = () => {
    const k = fitting();
    return { x: whole.w / 2, y: (whole.h - TOP_PX / k) / 2, k };
  };

  function first() {
    if (fitting() >= READABLE) return all();
    // Too big to read whole: start at its corner.
    const k = READABLE;
    const x = whole.w * k > size.w ? (size.w / 2 - 16) / k : whole.w / 2;
    return { x, y: (size.h / 2 - TOP_PX) / k, k };
  }

  /** Zooms and keeps what is under this point of the screen where it is. */
  function zoomed(k, at) {
    const next = within(k, MIN, MAX);
    const keep = (middle, offset) => middle + offset / view.k - offset / next;
    return { x: keep(view.x, at.x), y: keep(view.y, at.y), k: next };
  }
  const CENTER = { x: 0, y: 0 };
  function fromCenter({ clientX, clientY }) {
    const box = canvas.getBoundingClientRect();
    return { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 };
  }
  const shifted = (dx, dy) => ({ ...view, x: view.x - dx / view.k, y: view.y - dy / view.k });

  // One finger or the mouse moves the board; two fingers also zoom.
  const hands = new Map();
  let dragged = false;
  let pressed = null;
  const middleOf = (points) => ({
    clientX: points.reduce((sum, p) => sum + p.clientX, 0) / points.length,
    clientY: points.reduce((sum, p) => sum + p.clientY, 0) / points.length,
  });
  const spread = ([a, b]) => (b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0);

  svg.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (hands.size === 0) {
      dragged = false;
      pressed = event;
    }
    hands.set(event.pointerId, event);
  });
  svg.addEventListener('pointermove', (event) => {
    if (!hands.has(event.pointerId)) return;
    const before = [...hands.values()];
    hands.set(event.pointerId, event);
    const after = [...hands.values()];
    if (!dragged) {
      if (after.length === 1 && spread([pressed, event]) < DRAG_PX) return;
      dragged = true;
      canvas.classList.add('dragging');
    }
    // Keeps the drag when the pointer leaves the board. Earlier it would swallow a click.
    svg.setPointerCapture(event.pointerId);
    const [a, b] = [middleOf(before), middleOf(after)];
    now(shifted(b.clientX - a.clientX, b.clientY - a.clientY));
    if (after.length > 1 && spread(before) > 0) {
      now(zoomed(view.k * (spread(after) / spread(before)), fromCenter(b)));
    }
  });
  const release = (event) => {
    hands.delete(event.pointerId);
    if (hands.size === 0) canvas.classList.remove('dragging');
  };
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, release);
  // Letting go over a circle after dragging must not open it.
  svg.addEventListener(
    'click',
    (event) => {
      if (!dragged || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  svg.addEventListener('dragstart', (event) => event.preventDefault());

  svg.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const pull = within(event.deltaY * unit, -60, 60);
        now(zoomed(view.k * Math.exp(-pull * 0.006), fromCenter(event)));
      } else if (event.shiftKey && !event.deltaX) now(shifted(-event.deltaY * unit, 0));
      else now(shifted(-event.deltaX * unit, -event.deltaY * unit));
    },
    { passive: false },
  );

  const zooms = {
    out: () => zoomed(view.k / 1.25, CENTER),
    in: () => zoomed(view.k * 1.25, CENTER),
    reset: () => zoomed(1, CENTER),
    fit: all,
  };
  tools.addEventListener('click', (event) => {
    const zoom = event.target.closest('[data-zoom]')?.dataset.zoom;
    if (zoom) travel(zooms[zoom]());
  });

  const STEP = 80;
  const keys = {
    ArrowLeft: () => shifted(STEP, 0),
    ArrowRight: () => shifted(-STEP, 0),
    ArrowUp: () => shifted(0, STEP),
    ArrowDown: () => shifted(0, -STEP),
    '+': zooms.in,
    '=': zooms.in,
    '-': zooms.out,
    0: zooms.fit,
  };
  canvas.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !Object.hasOwn(keys, event.key)) return;
    if (event.target !== canvas && !event.target.closest('.node')) return;
    event.preventDefault();
    now(keys[event.key]());
  });

  const placeOf = (node) => {
    const circle = node.querySelector('circle');
    return { x: circle.cx.baseVal.value, y: circle.cy.baseVal.value };
  };
  // Tab reaches circles out of sight: bring them in.
  canvas.addEventListener('focusin', ({ target }) => {
    const node = target.closest('.node');
    if (!node?.matches(':focus-visible')) return;
    const at = placeOf(node);
    const hidden = (key, room) => Math.abs(at[key] - view[key]) * view.k > room / 2 - 60;
    if (hidden('x', size.w) || hidden('y', size.h)) travel({ ...at, k: view.k });
  });
  canvas.addEventListener('goto', ({ detail }) => {
    const node = svg.querySelector(`[data-pop="node-${detail}"]`);
    svg.querySelector('.found')?.classList.remove('found');
    node.classList.add('found');
    node.focus({ preventScroll: true });
    travel({ ...placeOf(node), k: Math.max(view.k, NEAR) });
  });

  canvas.classList.add('live');
  tools.hidden = false;
  new ResizeObserver(() => {
    const fresh = !size;
    size = { w: canvas.clientWidth, h: canvas.clientHeight };
    look(fresh ? first() : view);
  }).observe(canvas);
}

if (canvas) setupMap(canvas);

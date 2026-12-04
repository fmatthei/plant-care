// Swipe a list row sideways to act on it (the Caring tab's task rows). Right
// and left each reveal a colored action under the row; past COMMIT_FRACTION of
// the row's width, or with a quick flick, the action is chosen, otherwise the
// row springs back. Vertical scrolling is untouched: a gesture is claimed only
// once it is clearly sideways. Touch only (phones and touch screens), pure DOM.
// Listeners are delegated from `root`, so rows redrawn by innerHTML need no
// re-wiring.
//
// The colored layer is a sibling placed under the row, so the row's parent
// must be position: relative (see .swipe-row in style.css).

const SLOP = 10;              // px before a touch counts as a direction
const COMMIT_FRACTION = 0.4;  // of the row's width
const FLICK_SPEED = 0.5;      // px per ms
const FLICK_MIN = 40;         // px a flick must still travel
const RESIST = 0.25;          // drag factor toward a blocked side
const SLIDE_MS = 200;
const SPRING_MS = 250;

let active = null;            // the gesture in progress
let suppressClickUntil = 0;
const afterGesture = new Set(); // waiting for the finger to lift

// True while a finger is on a row. A redraw then would replace the row under
// the finger and the gesture would silently die, so redraws wait (whenIdle).
export function isSwiping() {
  return !!active;
}

// Runs fn once no finger is on a row (now, if none is).
export function whenIdle(fn) {
  if (!active) fn();
  else afterGesture.add(fn);
}

function setActive(g) {
  active = g;
  if (g) return;
  const waiting = [...afterGesture];
  afterGesture.clear();
  for (const fn of waiting) fn();
}

// actionsFor(row) → { right, left }: each null or
//   { html, className, blocked? } — a blocked side resists and springs back.
// onSwipe(row, 'right' | 'left') is called once a side is chosen; it must
// finish with slideOff(row, side) or springBack(row).
// onBlocked(row, action) is called when a real swipe toward a blocked side ends
// (to explain why nothing happened).
export function attachSwipeRows(root, { rowSelector, actionsFor, onSwipe, onBlocked }) {
  root.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { cancel(); return; }
    if (active) setActive(null);
    const row = e.target.closest?.(rowSelector);
    if (!row || row.classList.contains('swipe-busy')) return;
    const t = e.touches[0];
    active = { row, mode: 'pending', x0: t.clientX, y0: t.clientY, dx: 0,
               lastX: t.clientX, lastT: e.timeStamp, vx: 0, actions: null, side: null };
  }, { passive: true });

  root.addEventListener('touchmove', (e) => {
    if (!active) return;
    if (e.touches.length !== 1) { cancel(); return; }
    const t = e.touches[0];
    const dx = t.clientX - active.x0;
    const dy = t.clientY - active.y0;
    if (active.mode === 'pending') {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      if (Math.abs(dx) <= Math.abs(dy)) { setActive(null); return; } // a scroll
      active.mode = 'swipe';
      active.actions = actionsFor(active.row) ?? {};
      active.row.style.transition = 'none';
      active.row.parentElement.style.overflowX = 'clip';
    }
    e.preventDefault();
    const dt = e.timeStamp - active.lastT;
    if (dt > 0) active.vx = (t.clientX - active.lastX) / dt;
    active.lastX = t.clientX;
    active.lastT = e.timeStamp;

    const side = dx > 0 ? 'right' : 'left';
    const action = active.actions[side];
    const shown = !action || action.blocked ? dx * RESIST : dx;
    active.dx = dx;
    active.row.style.transform = `translateX(${shown}px)`;
    if (side !== active.side) {
      active.side = side;
      setUnder(active.row, action ? side : null, action);
    }
  }, { passive: false });

  const end = (e) => {
    if (!active) return;
    const g = active;
    if (g.mode !== 'swipe') { setActive(null); return; }
    suppressClickUntil = Date.now() + 400;
    const side = g.dx > 0 ? 'right' : 'left';
    const action = g.actions[side];
    const width = g.row.offsetWidth || 1;
    const far = Math.abs(g.dx) > width * COMMIT_FRACTION;
    const flick = Math.abs(g.vx) > FLICK_SPEED && Math.abs(g.dx) > FLICK_MIN &&
                  Math.sign(g.vx) === Math.sign(g.dx);
    const commit = e.type === 'touchend' && action && !action.blocked && (far || flick);
    if (commit) g.row.classList.add('swipe-busy');
    else springBack(g.row);
    setActive(null);
    if (commit) onSwipe(g.row, side);
    else if (e.type === 'touchend' && action?.blocked && Math.abs(g.dx) > FLICK_MIN) onBlocked?.(g.row, action);
  };
  root.addEventListener('touchend', end);
  root.addEventListener('touchcancel', end);

  // A swipe that ends over a button or a tappable row must not also tap it.
  root.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  function cancel() {
    if (active?.mode === 'swipe') springBack(active.row);
    setActive(null);
  }
}

// Slides the row off on `side`; resolves when it's gone. The colored layer
// then fades as the list closes the gap.
export function slideOff(row, side) {
  return new Promise(resolve => {
    row.style.transition = `transform ${SLIDE_MS}ms ease-out`;
    row.style.transform = `translateX(${side === 'right' ? '' : '-'}${row.offsetWidth + 24}px)`;
    setTimeout(() => {
      row.style.transition = '';
      const under = row.previousElementSibling;
      if (under?.classList.contains('swipe-under')) {
        under.style.opacity = '0';
        setTimeout(() => under.remove(), 300);
      }
      resolve();
    }, SLIDE_MS);
  });
}

// Puts the row back where it was and removes the colored layer.
export function springBack(row) {
  row.style.transition = `transform ${SPRING_MS}ms ease`;
  row.style.transform = '';
  setTimeout(() => {
    row.style.transition = '';
    row.classList.remove('swipe-busy');
    removeUnder(row);
  }, SPRING_MS);
}

// One-time hint: nudges the row right (and left, when that side is open) just
// far enough to show each action's label, then settles back.
export function nudgeRow(row, actions) {
  if (!row?.isConnected || active) return;
  const steps = [['right', 1]];
  if (actions.left && !actions.left.blocked) steps.push(['left', -1]);
  row.classList.add('swipe-busy');
  row.parentElement.style.overflowX = 'clip';
  let delay = 0;
  for (const [side, px] of steps) {
    setTimeout(() => {
      const under = setUnder(row, side, actions[side]);
      const range = document.createRange();
      range.selectNodeContents(under);
      const reveal = Math.min(range.getBoundingClientRect().width + 44, row.offsetWidth * 0.6);
      row.style.transition = 'transform 350ms ease';
      row.style.transform = `translateX(${px * reveal}px)`;
    }, delay);
    setTimeout(() => { row.style.transform = ''; }, delay + 750);
    delay += 1150;
  }
  setTimeout(() => {
    row.style.transition = '';
    row.classList.remove('swipe-busy');
    removeUnder(row);
  }, delay);
}

function setUnder(row, side, action) {
  let under = row.previousElementSibling;
  if (!under?.classList.contains('swipe-under')) {
    if (!side) return null;
    under = document.createElement('div');
    under.setAttribute('aria-hidden', 'true');
    row.before(under);
  }
  if (!side) { under.remove(); return null; }
  under.className = `swipe-under swipe-under--${side} ${action.className ?? ''}`;
  under.innerHTML = action.html;
  under.style.top = `${row.offsetTop}px`;
  under.style.left = `${row.offsetLeft}px`;
  under.style.width = `${row.offsetWidth}px`;
  under.style.height = `${row.offsetHeight}px`;
  under.style.borderRadius = getComputedStyle(row).borderRadius;
  return under;
}

function removeUnder(row) {
  const under = row.previousElementSibling;
  if (under?.classList.contains('swipe-under')) under.remove();
  if (row.parentElement) row.parentElement.style.overflowX = '';
}

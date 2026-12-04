// Touch gestures for a photo: pinch to zoom, drag to pan while zoomed,
// double-tap to zoom, swipe sideways to change photo, swipe down to close.
// Pure DOM, no app state. The image must fill its layout box with
// `object-fit: contain`; the zoom is a CSS transform on the image, so the
// box (and whatever clips it) stays put.

const SWIPE_DISTANCE = 60;      // px a sideways swipe must travel to count
const SWIPE_DOWN_DISTANCE = 110;
const FLICK_SPEED = 0.5;        // px/ms: a shorter but fast swipe also counts
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SCALE = 2.5;
const MOVE_SLOP = 8;            // px before a one-finger drag picks a direction

export function attachPhotoGestures(img, {
  surface = img.parentElement,  // element that receives the touches
  springBack = false,           // true: zoom resets as soon as the fingers lift
  doubleTap = false,
  maxScale = 4,
  ignoreSelector = 'button',    // touches starting here are left alone
  onSwipe = null,               // (dir: 1 next, -1 previous) => true if it moved
  onSwipeDown = null,           // () => void
} = {}) {
  let s = 1, tx = 0, ty = 0;
  let mode = null;              // pending | pinch | pan | swipeX | swipeDown | scroll
  let start = null;
  let lastTap = null;

  img.style.transformOrigin = '0 0';
  img.style.willChange = 'transform';
  img.style.userSelect = 'none';
  img.style.webkitUserSelect = 'none';
  img.draggable = false;

  const apply = (animate = false) => {
    img.style.transition = animate ? 'transform 0.25s ease, opacity 0.25s ease' : 'none';
    img.style.transform = (s === 1 && tx === 0 && ty === 0) ? '' : `translate(${tx}px, ${ty}px) scale(${s})`;
  };

  // Untransformed box of the image, in viewport coordinates.
  const box = () => {
    const r = img.getBoundingClientRect();
    return { left: r.left - tx, top: r.top - ty, w: img.clientWidth, h: img.clientHeight };
  };

  // Where the picture itself sits inside the box (object-fit: contain).
  const content = (b) => {
    const nw = img.naturalWidth || b.w, nh = img.naturalHeight || b.h;
    const r = Math.min(b.w / nw, b.h / nh);
    const cw = nw * r, ch = nh * r;
    return { cx: (b.w - cw) / 2, cy: (b.h - ch) / 2, cw, ch };
  };

  // Keep the picture covering the box where it can, centred where it can't.
  const clamp = () => {
    const b = box(), c = content(b);
    if (s * c.cw <= b.w) tx = (b.w - s * c.cw) / 2 - s * c.cx;
    else tx = Math.min(-s * c.cx, Math.max(b.w - s * (c.cx + c.cw), tx));
    if (s * c.ch <= b.h) ty = (b.h - s * c.ch) / 2 - s * c.cy;
    else ty = Math.min(-s * c.cy, Math.max(b.h - s * (c.cy + c.ch), ty));
  };

  const reset = (animate = false) => {
    s = 1; tx = 0; ty = 0;
    img.style.opacity = '';
    apply(animate);
  };

  const settle = () => {
    if (springBack || s <= 1) { reset(true); return; }
    clamp();
    apply(true);
  };

  const mid = (t, b) => ({
    x: (t[0].clientX + t[1].clientX) / 2 - b.left,
    y: (t[0].clientY + t[1].clientY) / 2 - b.top,
  });
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  const beginPinch = (touches) => {
    const b = box();
    mode = 'pinch';
    start = { d: dist(touches) || 1, m: mid(touches, b), s, tx, ty };
  };
  const beginOneFinger = (touch, nextMode) => {
    mode = nextMode;
    start = { x: touch.clientX, y: touch.clientY, tx, ty, t: performance.now() };
  };

  const onStart = (e) => {
    if (e.touches.length === 1 && e.target.closest?.(ignoreSelector)) { mode = null; return; }
    if (e.touches.length >= 2) {
      e.preventDefault();
      beginPinch(e.touches);
    } else if (e.touches.length === 1) {
      beginOneFinger(e.touches[0], 'pending');
    }
  };

  const onMove = (e) => {
    if (!mode || mode === 'scroll') return;
    if (mode === 'pinch') {
      if (e.touches.length < 2) return;
      e.preventDefault();
      const b = box();
      const m = mid(e.touches, b);
      const ns = Math.min(maxScale, Math.max(0.6, start.s * dist(e.touches) / start.d));
      // Keep the point that was under the fingers under the fingers.
      const px = (start.m.x - start.tx) / start.s;
      const py = (start.m.y - start.ty) / start.s;
      s = ns; tx = m.x - px * ns; ty = m.y - py * ns;
      apply();
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x, dy = touch.clientY - start.y;
    if (mode === 'pending') {
      if (Math.hypot(dx, dy) < MOVE_SLOP) return;
      if (s > 1.01) mode = 'pan';
      else if (onSwipe && Math.abs(dx) > Math.abs(dy)) mode = 'swipeX';
      else if (onSwipeDown && dy > 0 && Math.abs(dy) > Math.abs(dx)) mode = 'swipeDown';
      else { mode = 'scroll'; return; }   // let the page scroll
    }
    e.preventDefault();
    if (mode === 'pan') {
      tx = start.tx + dx; ty = start.ty + dy;
      clamp();
      apply();
    } else if (mode === 'swipeX') {
      tx = dx;
      apply();
    } else if (mode === 'swipeDown') {
      ty = Math.max(0, dy);
      img.style.opacity = String(Math.max(0.4, 1 - ty / 400));
      apply();
    }
  };

  const onEnd = (e) => {
    if (!mode) return;
    if (e.touches.length >= 2) { beginPinch(e.touches); return; }
    if (e.touches.length === 1) {
      // One finger left after a pinch: carry on moving the photo with it.
      // (Always 'pan', so the last finger lifting still settles the zoom.)
      if (mode === 'pinch') beginOneFinger(e.touches[0], 'pan');
      return;
    }

    const touch = e.changedTouches[0];
    const dx = touch ? touch.clientX - start.x : 0;
    const dy = touch ? touch.clientY - start.y : 0;
    const speed = start?.t ? Math.hypot(dx, dy) / Math.max(1, performance.now() - start.t) : 0;
    const ended = mode;
    mode = null;

    if (ended === 'pinch' || ended === 'pan') { settle(); return; }

    if (ended === 'swipeX') {
      const far = Math.abs(dx) > SWIPE_DISTANCE || (Math.abs(dx) > 25 && speed > FLICK_SPEED);
      if (far && onSwipe(dx < 0 ? 1 : -1)) reset(false);
      else reset(true);
      return;
    }

    if (ended === 'swipeDown') {
      if (dy > SWIPE_DOWN_DISTANCE || (dy > 30 && speed > FLICK_SPEED)) onSwipeDown();
      else reset(true);
      return;
    }

    if (ended === 'pending' && doubleTap && touch) {
      const now = performance.now();
      if (lastTap && now - lastTap.t < DOUBLE_TAP_MS
          && Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) < 30) {
        e.preventDefault();
        lastTap = null;
        if (s > 1.01) { reset(true); return; }
        const b = box();
        const px = touch.clientX - b.left, py = touch.clientY - b.top;
        s = Math.min(maxScale, DOUBLE_TAP_SCALE);
        tx = px - px * s; ty = py - py * s;
        clamp();
        apply(true);
      } else {
        lastTap = { t: now, x: touch.clientX, y: touch.clientY };
      }
    }
  };

  const onCancel = () => {
    if (!mode) return;
    mode = null;
    settle();
  };

  // iOS Safari zooms the whole page on a pinch even with user-scalable=no.
  const stopPageZoom = (e) => e.preventDefault();

  surface.addEventListener('touchstart', onStart, { passive: false });
  surface.addEventListener('touchmove', onMove, { passive: false });
  surface.addEventListener('touchend', onEnd, { passive: false });
  surface.addEventListener('touchcancel', onCancel);
  surface.addEventListener('gesturestart', stopPageZoom);
  img.addEventListener('load', () => reset(false));

  return {
    reset,
    isZoomed: () => s > 1.01,
  };
}

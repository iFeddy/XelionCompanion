// Unified touch + mouse + keyboard input for Android WebView and desktop browsers.
// - Short tap / left-click on canvas: click-to-move
// - 1-finger drag (touch) or right-drag (mouse): orbit camera (dragDX / dragDY)
// - 2-finger pinch (touch) or wheel (mouse): zoom camera (wheel)
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouse = { x: 0, y: 0, nx: 0, ny: 0, overCanvas: false };
    this.buttons = new Set();
    this.clicks = [];
    this.dragDX = 0;
    this.dragDY = 0;
    this.wheel = 0;
    this.leftHeld = false;
    this.rightDragging = false;

    this._pointers = new Map(); // pointerId -> { x, y, startX, startY, button, pointerType, moved }
    this._pinchDist = null;
    this._lastClick = { t: 0, x: 0, y: 0 };

    this._onKeyDown = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      const k = normKey(e);
      if (!this.keys.has(k)) this.pressed.add(k);
      this.keys.add(k);
      if (['Space', 'Home', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown'].includes(k)) e.preventDefault();
    };
    this._onKeyUp = (e) => {
      this.keys.delete(normKey(e));
      if (e.code && e.code.startsWith('Key')) this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
      this.buttons.clear();
      this._pointers.clear();
      this._pinchDist = null;
      this.rightDragging = false;
      this.leftHeld = false;
    };
    this._onContext = (e) => e.preventDefault();

    this._onPointerDown = (e) => {
      if (e.target !== canvas) return;
      this.buttons.add(e.button);
      if (e.button === 0) this.leftHeld = true;
      this._pointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        button: e.button,
        pointerType: e.pointerType,
        moved: 0,
      });
      if (this._pointers.size === 2) {
        this._pinchDist = this._currentPinchDist();
      }
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    };

    this._onPointerMove = (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.nx = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouse.ny = -(e.clientY / window.innerHeight) * 2 + 1;
      this.mouse.overCanvas = e.target === canvas;

      const p = this._pointers.get(e.pointerId);
      if (!p) return;

      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      p.moved += Math.abs(dx) + Math.abs(dy);

      if (this._pointers.size === 2) {
        // 2-finger pinch zoom
        const dist = this._currentPinchDist();
        if (this._pinchDist !== null && dist > 0) {
          const delta = this._pinchDist - dist;
          this.wheel += delta * 0.015;
        }
        this._pinchDist = dist;
        return;
      }

      // 1-finger touch drag OR right-mouse drag orbits camera
      const isTouchDrag = p.pointerType === 'touch' && p.moved > 8;
      const isRightDrag = p.pointerType !== 'touch' && p.button === 2 && p.moved > 3;
      if (isTouchDrag || isRightDrag) {
        this.rightDragging = true;
        this.dragDX += dx;
        this.dragDY += dy;
      }
    };

    this._onPointerUp = (e) => {
      const p = this._pointers.get(e.pointerId);
      this._pointers.delete(e.pointerId);
      if (this._pointers.size < 2) this._pinchDist = null;
      this.buttons.delete(e.button);
      if (e.button === 0) this.leftHeld = false;

      if (p) {
        const tapLimit = p.pointerType === 'touch' ? 12 : 6;
        if (p.moved < tapLimit && (p.button === 0 || p.pointerType === 'touch')) {
          const now = performance.now();
          const lc = this._lastClick;
          const dbl = now - lc.t < 320 && Math.hypot(e.clientX - lc.x, e.clientY - lc.y) < 16;
          this.clicks.push({ x: e.clientX, y: e.clientY, button: 0, double: dbl });
          this._lastClick = dbl ? { t: 0, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
        }
      }
      if (this._pointers.size === 0) this.rightDragging = false;
    };

    this._onWheel = (e) => {
      this.wheel += Math.sign(e.deltaY);
      e.preventDefault();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    canvas.addEventListener('contextmenu', this._onContext);
    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
  }

  _currentPinchDist() {
    const pts = [...this._pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  down(k) { return this.keys.has(k); }
  wasPressed(k) { return this.pressed.has(k); }
  consumeClicks() { const c = this.clicks; this.clicks = []; return c; }
  endFrame() { this.pressed.clear(); this.dragDX = 0; this.dragDY = 0; this.wheel = 0; }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.canvas.removeEventListener('contextmenu', this._onContext);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this.canvas.removeEventListener('wheel', this._onWheel);
  }
}

function normKey(e) {
  if (e.code === 'Space') return 'Space';
  if (e.key && e.key.length === 1 && /[a-z]/i.test(e.key)) return 'Key' + e.key.toUpperCase();
  return e.code || e.key;
}

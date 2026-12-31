export type Action =
  | 'swing'
  | 'dodge'
  | 'flare'
  | 'interact'
  | 'sprint'
  | 'pause'
  | 'skip';

const KEY_MAP: Record<string, Action> = {
  Mouse0: 'swing',
  KeyJ: 'swing',
  Space: 'dodge',
  KeyF: 'flare',
  KeyE: 'interact',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
  Escape: 'pause',
  KeyP: 'pause',
  Enter: 'skip',
};

export class Input {
  keys = new Set<string>();
  private pressed = new Set<string>();
  private down = new Set<Action>();
  moveX = 0;
  moveY = 0;
  lookX = 0;
  lookY = 0;
  isTouch = false;
  pointerLocked = false;
  sensitivity = 1;
  private lookPointer: number | null = null;
  private lastLook = { x: 0, y: 0 };
  private stickPointer: number | null = null;
  private stickCenter = { x: 0, y: 0 };
  private stickEl: HTMLElement | null;
  private stickKnob: HTMLElement | null;
  private canvas: HTMLElement;
  onPointerLockChange?: (locked: boolean) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.stickEl = document.getElementById('stick');
    this.stickKnob = this.stickEl?.querySelector('i') ?? null;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      this.pressed.add(e.code);
      const action = KEY_MAP[e.code];
      if (action) this.down.add(action);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const action = KEY_MAP[e.code];
      if (action) this.down.delete(action);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.down.clear();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvas;
      this.onPointerLockChange?.(this.pointerLocked);
    });

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.pointerLocked) {
        this.down.add('swing');
        this.pressed.add('Mouse0');
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.down.delete('swing');
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      this.lookX += e.movementX * 0.0022 * this.sensitivity;
      this.lookY += e.movementY * 0.0022 * this.sensitivity;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      if (this.lookPointer !== null) return;
      this.lookPointer = e.pointerId;
      this.lastLook.x = e.clientX;
      this.lastLook.y = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointer) return;
      const dx = e.clientX - this.lastLook.x;
      const dy = e.clientY - this.lastLook.y;
      this.lastLook.x = e.clientX;
      this.lastLook.y = e.clientY;
      this.lookX += dx * 0.0042 * this.sensitivity;
      this.lookY += dy * 0.0042 * this.sensitivity;
    });
    const releaseLook = (e: PointerEvent) => {
      if (e.pointerId === this.lookPointer) this.lookPointer = null;
    };
    window.addEventListener('pointerup', releaseLook);
    window.addEventListener('pointercancel', releaseLook);

    if (this.stickEl) {
      const el = this.stickEl;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        this.stickCenter.x = r.left + r.width / 2;
        this.stickCenter.y = r.top + r.height / 2;
        this.stickPointer = e.pointerId;
        el.setPointerCapture(e.pointerId);
        this.updateStick(e.clientX, e.clientY, r.width / 2);
      });
      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.stickPointer) return;
        const r = el.getBoundingClientRect();
        this.updateStick(e.clientX, e.clientY, r.width / 2);
      });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== this.stickPointer) return;
        this.stickPointer = null;
        this.moveX = 0;
        this.moveY = 0;
        this.down.delete('sprint');
        if (this.stickKnob) this.stickKnob.style.transform = 'translate(0px, 0px)';
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }

    const bind = (id: string, action: Action) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.down.add(action);
        this.pressed.add('btn:' + action);
      });
      const up = () => this.down.delete(action);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    };
    bind('btn-swing', 'swing');
    bind('btn-use', 'interact');
    bind('btn-dodge', 'dodge');
    bind('btn-flare', 'flare');
  }

  private updateStick(x: number, y: number, radius: number) {
    const dx = x - this.stickCenter.x;
    const dy = y - this.stickCenter.y;
    const len = Math.hypot(dx, dy);
    const max = radius * 0.86;
    const k = len > max ? max / len : 1;
    const px = dx * k;
    const py = dy * k;
    this.moveX = px / max;
    this.moveY = py / max;
    if (this.stickKnob) {
      this.stickKnob.style.transform = `translate(${px * 0.55}px, ${py * 0.55}px)`;
    }
    if (Math.hypot(this.moveX, this.moveY) > 0.92) this.down.add('sprint');
    else this.down.delete('sprint');
  }

  requestLock() {
    if (this.isTouch) return;
    if (document.pointerLockElement !== this.canvas) {
      const p = this.canvas.requestPointerLock?.() as unknown;
      if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
    }
  }

  exitLock() {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  isDown(a: Action) {
    return this.down.has(a);
  }

  wasPressed(a: Action) {
    if (this.pressed.has('btn:' + a)) return true;
    for (const code of this.pressed) if (KEY_MAP[code] === a) return true;
    return false;
  }

  keyPressed(code: string) {
    return this.pressed.has(code);
  }

  axis() {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    x += this.moveX;
    y += this.moveY;
    const l2 = Math.hypot(x, y);
    if (l2 > 1) {
      x /= l2;
      y /= l2;
    }
    return { x, y };
  }

  endFrame() {
    this.pressed.clear();
    this.lookX = 0;
    this.lookY = 0;
  }
}

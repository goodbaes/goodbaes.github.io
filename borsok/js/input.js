// Ввод survivor-like: движение с клавиатуры (ПК) или виртуального стика
// (телефон). Стрельба автоматическая — отдельной кнопки огня нет.
// Клики/касания работают только через Pointer Events.

export class Input {
  constructor({ canvas, joyZone, joyKnob, onPause, onRestart, onGesture, onMusic }) {
    this.canvas = canvas;
    this.joyZone = joyZone;
    this.joyKnob = joyKnob;
    this.keys = new Set();
    this.joy = { x: 0, y: 0 };
    this.joyPointerId = null;
    this.touchMode = false;
    this._gestured = false;

    const gesture = () => {
      if (!this._gestured) {
        this._gestured = true;
        if (onGesture) onGesture();
      }
    };

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      gesture();
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      if (k === 'p' || k === 'escape') { onPause(); return; }
      if (k === 'r') { onRestart(); return; }
      if (k === 'm' || k === 'ь') { if (onMusic) onMusic(); return; }
      this.keys.add(k);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());

    // Тап по сцене — просто жест для запуска звука; огня по канвасу больше нет.
    canvas.addEventListener('pointerdown', (e) => {
      gesture();
      if (e.pointerType === 'touch') this.setTouchMode(true);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Виртуальный стик: фиксированная база, палец ведёт грибок.
    joyZone.addEventListener('pointerdown', (e) => {
      gesture();
      this.setTouchMode(true);
      this.joyPointerId = e.pointerId;
      joyZone.setPointerCapture(e.pointerId);
      this.updateJoy(e);
      e.preventDefault();
    });
    joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.joyPointerId) this.updateJoy(e);
    });
    const joyEnd = (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joy.x = 0;
      this.joy.y = 0;
      joyKnob.style.transform = 'translate(-50%, -50%)';
    };
    joyZone.addEventListener('pointerup', joyEnd);
    joyZone.addEventListener('pointercancel', joyEnd);

    // Гибридные ноутбуки с тачскрином остаются в клавиатурном режиме,
    // пока палец реально не коснётся стика.
    if (window.matchMedia('(pointer: coarse)').matches) {
      this.setTouchMode(true);
    }
  }

  setTouchMode(on) {
    if (on === this.touchMode) return;
    this.touchMode = on;
    document.body.classList.toggle('touch', on);
  }

  // Сброс зажатых клавиш/стика при старте новой попытки.
  reset() {
    this.keys.clear();
    this.joy.x = 0;
    this.joy.y = 0;
    this.joyPointerId = null;
    this.joyKnob.style.transform = 'translate(-50%, -50%)';
  }

  updateJoy(e) {
    const r = this.joyZone.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const max = r.width * 0.32;
    const d = Math.hypot(dx, dy);
    if (d > max) {
      dx = (dx / d) * max;
      dy = (dy / d) * max;
    }
    this.joy.x = dx / max;
    this.joy.y = dy / max;
    this.joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  // Движение относительно камеры (камера смотрит вдоль -Z).
  moveVec() {
    let x = this.joy.x;
    let z = this.joy.y;
    if (this.keys.has('w') || this.keys.has('arrowup') || this.keys.has('ц')) z -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown') || this.keys.has('ы')) z += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft') || this.keys.has('ф')) x -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright') || this.keys.has('в')) x += 1;
    const d = Math.hypot(x, z);
    if (d > 1) { x /= d; z /= d; }
    return { x, z };
  }
}

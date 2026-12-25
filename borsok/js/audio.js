// Крошечный WebAudio-синтез без внешних файлов.
// Контекст создаётся только после жеста пользователя.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.16;
    this.master.connect(this.ctx.destination);
  }

  tone(freq, dur, type = 'triangle', slide = 0, vol = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noise(dur, vol = 0.5, hp = 800) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hp;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
  }

  shoot() { this.noise(0.12, 0.5, 1800); this.tone(340, 0.1, 'triangle', -180, 0.4); }
  hit() { this.tone(180, 0.12, 'square', -60, 0.5); this.noise(0.06, 0.3, 500); }
  wolfDie() { this.tone(220, 0.35, 'sawtooth', -140, 0.35); }
  bite() { this.tone(110, 0.18, 'square', -40, 0.5); }
  wave() { this.tone(196, 0.5, 'triangle', 0, 0.5); this.tone(294, 0.5, 'triangle', 0, 0.35); }
  levelUp() { [392, 494, 659].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'triangle', 0, 0.42), i * 90)); }
  upgrade() { this.tone(523, 0.22, 'triangle', 0, 0.4); this.tone(784, 0.3, 'triangle', 0, 0.22); }
  win() { [262, 330, 392, 523].forEach((f, i) => setTimeout(() => this.tone(f, 0.4, 'triangle', 0, 0.5), i * 140)); }
  lose() { [220, 185, 147].forEach((f, i) => setTimeout(() => this.tone(f, 0.5, 'sawtooth', -30, 0.3), i * 200)); }
}

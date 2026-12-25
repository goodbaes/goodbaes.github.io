// Фоновая музыка игры — «Мурас» Мирбека Атабекова (art/audio/muras-mirbek-atabekov.mp3).
//
// Потоковый HTMLAudioElement идёт через MediaElementSource → GainNode общего
// AudioContext: так громкостью можно управлять и на iOS, где audio.volume не
// действует. Запуск — только из жеста пользователя (ensure вызывается из
// обработчиков кликов/клавиш в main.js), иначе браузер блокирует автозапуск.
// Трек зациклен и плавно приглушается в паузе и на финальных экранах.

export const MUSIC_SRC = 'art/audio/muras-mirbek-atabekov.mp3';

// Трек нормализован до −18 LUFS; 0.34 даёт фон примерно −27 LUFS — тише эффектов.
const MASTER_GAIN = 0.34;
const MODE_GAIN = { title: 1, playing: 1, paused: 0.22, levelup: 0.45, victory: 0.45, defeat: 0.45 };
const TAU = { enter: 1.1, leave: 0.8, duck: 0.25, toggle: 0.15 };

export class AmbientMusic {
  constructor(src = MUSIC_SRC) {
    this.src = src;
    this.ctx = null;
    this.audio = null;
    this.gain = null;
    this.mode = 'title';
    this.enabled = true;
    this.error = null;
  }

  // Вызывается из жеста пользователя после sfx.ensure(): AudioContext уже есть.
  ensure(ctx) {
    if (!ctx) return;
    if (!this.audio) this.attach(ctx);
    if (!this.audio) return;
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && p.catch) p.catch((err) => { this.error = err.name || String(err); });
    }
    this._schedule(TAU.enter);
    this._play();
  }

  attach(ctx) {
    try {
      const audio = new Audio(this.src);
      audio.loop = true;
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      audio.addEventListener('error', () => {
        this.error = audio.error ? `media error ${audio.error.code}` : 'media error';
      });
      const source = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(ctx.destination);
      this.ctx = ctx;
      this.audio = audio;
      this.gain = gain;
    } catch (err) {
      this.error = err && err.message ? err.message : String(err);
    }
  }

  _target() {
    if (!this.enabled) return 0;
    return MASTER_GAIN * (MODE_GAIN[this.mode] ?? 1);
  }

  // setTargetAtTime стартует от текущего значения — без щелчков и разрывов.
  _schedule(tau) {
    if (!this.gain || !this.ctx) return;
    this.gain.gain.setTargetAtTime(this._target(), this.ctx.currentTime, tau);
  }

  _play() {
    if (!this.audio || !this.enabled) return;
    const p = this.audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        if (err && err.name !== 'AbortError') this.error = err.name || String(err);
      });
    }
  }

  setMode(mode) {
    if (mode === this.mode) return;
    const wasPaused = this.mode === 'paused';
    this.mode = mode;
    this._schedule(mode === 'paused' ? TAU.duck : wasPaused ? TAU.leave : TAU.enter);
  }

  setEnabled(on) {
    on = !!on;
    if (on === this.enabled) return this.enabled;
    this.enabled = on;
    this._schedule(TAU.toggle);
    if (on) this._play();
    return this.enabled;
  }

  toggle() {
    return this.setEnabled(!this.enabled);
  }

  // Срез для отладочного API и автотестов.
  snapshot() {
    const a = this.audio;
    return {
      src: this.src,
      attached: !!a,
      enabled: this.enabled,
      mode: this.mode,
      playing: !!(a && !a.paused),
      currentTime: a ? +a.currentTime.toFixed(2) : 0,
      duration: a && Number.isFinite(a.duration) ? +a.duration.toFixed(2) : 0,
      readyState: a ? a.readyState : 0,
      contextState: this.ctx ? this.ctx.state : 'none',
      loop: !!(a && a.loop),
      gain: this.gain ? +(this.gain.gain.value).toFixed(4) : 0,
      error: this.error,
    };
  }
}

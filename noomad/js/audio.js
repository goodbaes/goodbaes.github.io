// WebAudio-синтез эффектов + локальные сэмплы: повышение уровня
// (art/audio/levelup-18-19.mp3, 18–19 с из ролика AKIpress news) и вой
// волков для интро (art/audio/wolf-howl.mp3). Контекст создаётся только
// после жеста пользователя; сэмплы (21 и 79 КБ) начинают грузиться сразу
// и декодируются, как только появился AudioContext.

export const LEVELUP_SRC = 'art/audio/levelup-18-19.mp3';
// Сэмпл нормализован до −14,67 LUFS; 1.8 × master 0.16 ≈ −25,5 LUFS — заметно
// над приглушённой на level-up фоновой музыкой (≈ −34,7 LUFS), без клиппинга.
export const LEVELUP_VOLUME = 1.8;
// Вой волков для интро: сжатый MP3 6.5 с, −18.44 LUFS. 2.8 × master 0.16
// ≈ −25.4 LUFS; в этот момент прежняя музыка стоит на паузе, поэтому вой
// звучит на чистом фоне без клиппинга.
export const WOLF_HOWL_SRC = 'art/audio/wolf-howl.mp3';
export const WOLF_HOWL_GAIN = 2.8;

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.levelUpBuffer = null;
    this.levelUpData = null;
    this.levelUpError = null;
    this.levelUpPlays = 0;
    this.levelUpFallbacks = 0;
    this.howlBuffer = null;
    this.howlData = null;
    this.howlError = null;
    this.howlPlays = 0;
    // Стартуем fetch сразу (до жеста), декодируем после создания ctx.
    this.levelUpLoading = this._fetchLevelUp();
    this.howlLoading = this._fetchHowl();
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this._decodeLevelUp();
      this._decodeHowl();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.16;
    this.master.connect(this.ctx.destination);
    this._decodeLevelUp();
    this._decodeHowl();
  }

  async _fetchLevelUp() {
    try {
      const res = await fetch(LEVELUP_SRC);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.levelUpData = await res.arrayBuffer();
      this._decodeLevelUp();
    } catch (err) {
      this.levelUpError = err && err.name ? err.name : String(err);
    }
  }

  _decodeLevelUp() {
    if (!this.ctx || !this.levelUpData || this.levelUpBuffer) return;
    const data = this.levelUpData;
    this.levelUpData = null;
    try {
      const p = this.ctx.decodeAudioData(
        data,
        (buf) => { this.levelUpBuffer = buf; },
        (err) => { this.levelUpError = (err && err.name) || 'decodeAudioData'; }
      );
      if (p && typeof p.catch === 'function') {
        p.catch((err) => { this.levelUpError = (err && err.name) || String(err); });
      }
    } catch (err) {
      this.levelUpError = (err && err.name) || String(err);
    }
  }

  async _fetchHowl() {
    try {
      const res = await fetch(WOLF_HOWL_SRC);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.howlData = await res.arrayBuffer();
      this._decodeHowl();
    } catch (err) {
      this.howlError = err && err.name ? err.name : String(err);
    }
  }

  _decodeHowl() {
    if (!this.ctx || !this.howlData || this.howlBuffer) return;
    const data = this.howlData;
    this.howlData = null;
    try {
      const p = this.ctx.decodeAudioData(
        data,
        (buf) => { this.howlBuffer = buf; },
        (err) => { this.howlError = (err && err.name) || 'decodeAudioData'; }
      );
      if (p && typeof p.catch === 'function') {
        p.catch((err) => { this.howlError = (err && err.name) || String(err); });
      }
    } catch (err) {
      this.howlError = (err && err.name) || String(err);
    }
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
  // Смог: низкий гул появления, раскат каста/удара и рёв ярости.
  bossAppear() { this.tone(62, 1.8, 'sawtooth', -16, 0.62); this.tone(96, 1.4, 'triangle', -28, 0.34); this.noise(1.2, 0.28, 120); }
  bossRoar() { this.tone(56, 1.0, 'sawtooth', 22, 0.58); this.tone(86, 1.2, 'triangle', 26, 0.34); this.noise(0.7, 0.22, 170); }
  bossCast() { this.tone(132, 0.42, 'sine', -46, 0.36); this.noise(0.26, 0.18, 300); }
  bossBurst() { this.noise(0.36, 0.46, 120); this.tone(64, 0.36, 'sawtooth', -24, 0.48); }
  bossEnrage() { this.tone(58, 1.0, 'sawtooth', 38, 0.62); this.tone(90, 0.8, 'square', 24, 0.28); this.noise(0.9, 0.32, 140); }
  bossDie() { this.noise(1.3, 0.36, 80); this.tone(92, 1.2, 'sawtooth', -58, 0.52); this.tone(140, 0.8, 'triangle', -82, 0.28); }
  // Вой волков для интро-сцены. Возвращает true, только если реально запущен.
  playWolfHowl() {
    if (!this.ctx || !this.howlBuffer) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = this.howlBuffer;
    const g = this.ctx.createGain();
    g.gain.value = WOLF_HOWL_GAIN;
    src.connect(g);
    g.connect(this.master);
    src.start();
    this.howlPlays += 1;
    return true;
  }
  // Звук повышения уровня — сэмпл 18–19 с (1 секунда). Пока он не декодирован (или при
  // ошибке загрузки), играет прежний синтезированный аккорд как fallback.
  levelUp() {
    if (this.ctx && this.levelUpBuffer) {
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.levelUpBuffer;
      const g = this.ctx.createGain();
      g.gain.value = LEVELUP_VOLUME;
      src.connect(g);
      g.connect(this.master);
      src.start(t);
      this.levelUpPlays += 1;
      return true;
    }
    this.levelUpFallbacks += 1;
    this._levelUpChime();
    return false;
  }

  // Прежний трёхнотный аккорд: остался для появления бабушки с шоро.
  _levelUpChime() { [392, 494, 659].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'triangle', 0, 0.42), i * 90)); }
  shoroAppear() { this._levelUpChime(); }
  upgrade() { this.tone(523, 0.22, 'triangle', 0, 0.4); this.tone(784, 0.3, 'triangle', 0, 0.22); }
  win() { [262, 330, 392, 523].forEach((f, i) => setTimeout(() => this.tone(f, 0.4, 'triangle', 0, 0.5), i * 140)); }
  lose() { [220, 185, 147].forEach((f, i) => setTimeout(() => this.tone(f, 0.5, 'sawtooth', -30, 0.3), i * 200)); }

  // Срез для отладочного API/автотестов.
  snapshot() {
    return {
      contextState: this.ctx ? this.ctx.state : 'none',
      masterGain: this.master ? +this.master.gain.value.toFixed(4) : 0,
      levelUp: {
        src: LEVELUP_SRC,
        loaded: !!this.levelUpBuffer,
        duration: this.levelUpBuffer ? +this.levelUpBuffer.duration.toFixed(3) : 0,
        plays: this.levelUpPlays,
        fallbacks: this.levelUpFallbacks,
        error: this.levelUpError,
      },
      howl: {
        src: WOLF_HOWL_SRC,
        loaded: !!this.howlBuffer,
        duration: this.howlBuffer ? +this.howlBuffer.duration.toFixed(3) : 0,
        plays: this.howlPlays,
        error: this.howlError,
      },
    };
  }
}

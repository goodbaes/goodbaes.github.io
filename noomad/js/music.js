// Музыка игры — прежний трек «Улуу Тоолор (оң кол)» (art/audio/uluu-toolor-ong-kol.mp3),
// фрагмент 10–240 с из ролика канала AigineCRC (источник — art/audio/CREDITS.md).
//
// Это единственная музыка в игре: под неё Жолчу играет на комузе в интро и в
// финале. Никакого отдельного синтезированного комуз-лупа нет.
// Сценарий: старт с начала в интро → на 2,6 с (вой волков) трек встаёт на
// паузу (hold) и герой перестаёт перебирать струны → с первого попадания в
// волка трек продолжается с того же места (release) → на смерти/победе снова
// hold → в новом интро или финальной сцене restartFromStart() с начала.
//
// Потоковый HTMLAudioElement идёт через MediaElementSource → GainNode общего
// AudioContext: так громкостью можно управлять и на iOS, где audio.volume не
// действует. Запуск — только из жеста пользователя (ensure вызывается из
// обработчиков кликов/клавиш в main.js), иначе браузер блокирует автозапуск.

export const MUSIC_SRC = 'art/audio/uluu-toolor-ong-kol.mp3';

// Трек нормализован до −18 LUFS; 0.34 даёт полный уровень примерно −27 LUFS.
// intro/playing/victory/paused — полный уровень: под эту музыку герой играет
// на комузе, и в паузе-«меню» она продолжает звучать без приглушения.
const MASTER_GAIN = 0.34;
const MODE_GAIN = { title: 1, intro: 1, playing: 1, paused: 1, levelup: 0.5, victory: 1, defeat: 0.55 };
const TAU = { enter: 1.1, leave: 0.8, duck: 0.25, toggle: 0.15 };

export class AmbientMusic {
  constructor(src = MUSIC_SRC) {
    this.src = src;
    this.ctx = null;
    this.audio = null;
    this.gain = null;
    this.mode = 'title';
    this.enabled = true;
    // held = сценарийная пауза (вой/смерть/финальный переход): гейн в 0,
    // элемент ставится на паузу, позиция сохраняется для release().
    this.held = false;
    this._holdTimer = null;
    // Браузер отклонил автозапуск из «меню» (до первого жеста) — музыка
    // включится с первого клика/касания/клавиши.
    this.autoplayBlocked = false;
    this.error = null;
  }

  // Вызывается из жеста пользователя после sfx.ensure(): AudioContext уже есть.
  ensure(ctx) {
    if (!ctx) return;
    const alreadyAttached = !!this.audio;
    if (!this.audio) this.attach(ctx);
    if (!this.audio) return;
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && p.catch) p.catch((err) => { this.error = err.name || String(err); });
    }
    // Повторное пробуждение уже играющего трека (touchend/pointerup на
    // мобильном) не должно заново растягивать вход на 1,1 с.
    this._schedule(alreadyAttached ? 0.1 : TAU.enter);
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
    if (!this.enabled || this.held) return 0;
    return MASTER_GAIN * (MODE_GAIN[this.mode] ?? 1);
  }

  // setTargetAtTime стартует от текущего значения — без щелчков и разрывов.
  _schedule(tau) {
    if (!this.gain || !this.ctx) return;
    this.gain.gain.setTargetAtTime(this._target(), this.ctx.currentTime, tau);
  }

  _play() {
    if (!this.audio || !this.enabled || this.held) return;
    if (!this.audio.paused) return;
    const p = this.audio.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        this.autoplayBlocked = false;
        if (this.error === 'NotAllowedError') this.error = null;
      }).catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          // Это не ошибка приложения: Chrome ждёт первый жест пользователя.
          this.autoplayBlocked = true;
        } else if (err && err.name !== 'AbortError') {
          this.error = err.name || String(err);
        }
      });
    }
  }

  // Сценарийная пауза: плавно уводим громкость в 0 и останавливаем элемент.
  // Позиция currentTime сохраняется — release() продолжит с того же места.
  hold(fade = 0.24) {
    this.held = true;
    if (this._holdTimer) { clearTimeout(this._holdTimer); this._holdTimer = null; }
    this._schedule(Math.max(0.03, fade / 3));
    const ms = Math.max(40, Math.round(fade * 1000) + 25);
    this._holdTimer = setTimeout(() => {
      this._holdTimer = null;
      if (this.held && this.audio) {
        try { this.audio.pause(); } catch {}
      }
    }, ms);
    return true;
  }

  // Продолжить после сценарной паузы (первое попадание в волка).
  release(fade = 0.32) {
    if (!this.held) { this._play(); return false; }
    this.held = false;
    if (this._holdTimer) { clearTimeout(this._holdTimer); this._holdTimer = null; }
    this._schedule(Math.max(0.03, fade / 3));
    this._play();
    return true;
  }

  // Начать трек с начала (новое интро после смерти, старт интро, финал).
  restartFromStart(fade = 0.12) {
    if (!this.ctx) return false;
    if (!this.audio) this.attach(this.ctx);
    if (!this.audio) return false;
    this.held = false;
    if (this._holdTimer) { clearTimeout(this._holdTimer); this._holdTimer = null; }
    try { this.audio.currentTime = 0; } catch {}
    this._schedule(Math.max(0.03, fade / 3));
    this._play();
    return true;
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
      held: this.held,
      playing: !!(a && !a.paused),
      currentTime: a ? +a.currentTime.toFixed(2) : 0,
      duration: a && Number.isFinite(a.duration) ? +a.duration.toFixed(2) : 0,
      readyState: a ? a.readyState : 0,
      contextState: this.ctx ? this.ctx.state : 'none',
      loop: !!(a && a.loop),
      gain: this.gain ? +(this.gain.gain.value).toFixed(4) : 0,
      autoplayBlocked: this.autoplayBlocked,
      error: this.error,
    };
  }
}

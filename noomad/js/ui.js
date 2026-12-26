// DOM-интерфейс survivor-like: титул, HUD с уровнем и опытом, баннеры волн,
// экран выбора трёх усилений, пауза, финальные экраны.

export function formatTime(seconds) {
  const total = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class UI {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.title = $('title');
    this.hud = $('hud');
    this.waveLabel = $('wave-label');
    this.timeLeft = $('time-left');
    this.levelLabel = $('level-label');
    this.healthFill = $('health-fill');
    this.xpFill = $('xp-fill');
    this.banner = $('banner');
    this.pauseScreen = $('pause-screen');
    this.endScreen = $('end-screen');
    this.endTitle = $('end-title');
    this.endDesc = $('end-desc');
    this.debug = $('debug');
    this.touchControls = $('touch-controls');
    this.musicBtn = $('btn-music');
    this.levelupScreen = $('levelup-screen');
    this.levelupKicker = $('levelup-kicker');
    this.cardsEl = $('upgrade-cards');
    this.shoroHud = $('shoro-hud');
    this.shoroTitle = $('shoro-title');
    this.shoroSub = $('shoro-sub');
    this.bossHud = $('boss-hud');
    this.bossFill = $('boss-fill');
    this.bossState = $('boss-state');
    this.bossHint = $('boss-hint');
    this._shoroKey = '';
    this._bossKey = '';
    this._bannerTimer = null;
    this._onPick = null;
    this.cardsEl.addEventListener('click', (e) => {
      const card = e.target.closest('.upgrade-card');
      if (!card || this.levelupScreen.classList.contains('hidden')) return;
      if (this._onPick) this._onPick(card.dataset.id);
    });
  }

  bind(handlers) {
    // blur после клика: иначе Space/Enter повторно активирует кнопку.
    const wrap = (fn) => (e) => {
      e.currentTarget.blur();
      fn();
    };
    document.getElementById('btn-start').addEventListener('click', wrap(handlers.start));
    document.getElementById('btn-pause').addEventListener('click', wrap(handlers.pause));
    document.getElementById('btn-resume').addEventListener('click', wrap(handlers.resume));
    document.getElementById('btn-restart-pause').addEventListener('click', wrap(handlers.restart));
    document.getElementById('btn-again').addEventListener('click', wrap(handlers.restart));
    this.musicBtn.addEventListener('click', wrap(handlers.music));
    this._onPick = handlers.pick || null;
  }

  showTitle(on) {
    this.title.classList.toggle('hidden', !on);
  }

  showHUD(on) {
    this.hud.classList.toggle('hidden', !on);
    this.touchControls.classList.toggle('hidden', !on);
    if (!on) this.setBoss(null);
  }

  setWave(n, total) {
    this.waveLabel.textContent = `Волна ${n} / ${total}`;
  }

  setTimer(seconds) {
    this.timeLeft.textContent = formatTime(seconds);
  }

  setWaveLabel(text) {
    this.waveLabel.textContent = text;
  }

  setTimerLabel(text) {
    this.timeLeft.textContent = text;
  }

  setLevel(level) {
    this.levelLabel.textContent = `Ур. ${level}`;
  }

  setXp(frac) {
    this.xpFill.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  }

  setHealth(frac) {
    this.healthFill.style.width = `${Math.max(0, frac * 100)}%`;
    this.healthFill.classList.toggle('low', frac < 0.35);
  }

  showBanner(text, ms = 2200) {
    this.banner.textContent = text;
    this.banner.classList.add('show');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.banner.classList.remove('show'), ms);
  }

  // Подсказка о бабушке с шоро. view: null | { phase, seconds, inRange, buffLabel }.
  // Ключ кэширования не даёт дёргать DOM каждый кадр, пока текст не изменился.
  setShoro(view) {
    if (!view) { this.hideShoro(); return; }
    const key = `${view.phase}|${view.seconds ?? ''}|${!!view.inRange}`;
    if (key === this._shoroKey) return;
    this._shoroKey = key;
    const buff = view.buffLabel || 'стрельба быстрее';
    let title = 'Бабушка с шоро';
    let sub = '';
    if (view.phase === 'entering') {
      title = 'Бабушка с шоро пришла!';
      sub = 'Раскладывает стол — иди к золотому кругу';
    } else if (view.phase === 'active') {
      title = `Шоро у бабушки · ${view.seconds} с`;
      sub = view.inRange
        ? `Ты в круге: ${buff}`
        : `Войди в золотой круг: ${buff}`;
    } else if (view.phase === 'leaving') {
      title = 'Бабушка собирает шоро…';
      sub = 'Шоро закончился — бафф снят';
    }
    this.shoroTitle.textContent = title;
    this.shoroSub.textContent = sub;
    this.shoroHud.classList.remove('hidden');
    this.shoroHud.classList.toggle('in-range', !!view.inRange);
    this.shoroHud.classList.toggle('leaving', view.phase === 'leaving');
  }

  hideShoro() {
    this._shoroKey = '';
    this.shoroHud.classList.add('hidden');
    this.shoroHud.classList.remove('in-range', 'leaving');
  }

  // Финал: полоса HP Смога. view: null | { phase, hpFrac, enraged }.
  // Также включает/выключает тёмную финальную виньетку на body.
  setBoss(view) {
    if (!view) {
      this._bossKey = '';
      this.bossHud.classList.add('hidden');
      this.bossHud.classList.remove('enraged', 'dying');
      document.body.classList.remove('boss-phase');
      return;
    }
    document.body.classList.add('boss-phase');
    const key = `${view.phase}|${Math.round((view.hpFrac || 0) * 200)}|${view.enraged ? 1 : 0}`;
    if (key === this._bossKey) return;
    this._bossKey = key;
    this.bossHud.classList.remove('hidden');
    this.bossHud.classList.toggle('enraged', !!view.enraged && view.phase === 'fight');
    this.bossHud.classList.toggle('dying', view.phase === 'dying');
    this.bossFill.style.width = `${Math.max(0, Math.min(1, view.hpFrac || 0)) * 100}%`;
    let state = 'Туман сгущается…';
    let hint = 'Смог собирается из тьмы…';
    if (view.phase === 'fight') {
      state = view.enraged ? 'Смог в ярости!' : 'Смог пробудился';
      hint = view.enraged
        ? 'Круги стали чаще и шире — двигайся без остановки'
        : 'Стреляй по Смогу и уходи из тёмных кругов';
    } else if (view.phase === 'dying') {
      state = 'Смог рассеивается…';
      hint = 'Ещё немного — и рассвет встречен';
    }
    this.bossState.textContent = state;
    this.bossHint.textContent = hint;
  }

  showPause(on) {
    this.pauseScreen.classList.toggle('hidden', !on);
  }

  // Карточки собираются из статичных данных UPGRADES (не из пользовательского
  // ввода), поэтому innerHTML здесь безопасен.
  showLevelUp(level, choices, ranks) {
    this.levelupKicker.textContent = `Уровень ${level}`;
    this.cardsEl.replaceChildren();
    choices.forEach((u, i) => {
      const cur = ranks[u.id] || 0;
      const endless = u.max === Infinity;
      const rankLine = endless
        ? (cur > 0 ? `Дар степи ×${cur + 1}` : 'Дар степи')
        : cur > 0 ? `Ранг ${cur + 1} из ${u.max}` : 'Новое усиление';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-card';
      btn.dataset.id = u.id;
      btn.setAttribute('aria-label', `${u.name}: ${u.desc}. ${rankLine}. Выбрать`);
      btn.innerHTML = `
        <span class="upgrade-key" aria-hidden="true">${i + 1}</span>
        <span class="upgrade-icon" aria-hidden="true">${u.icon}</span>
        <span class="upgrade-body">
          <span class="upgrade-name">${u.name}</span>
          <span class="upgrade-tagline">${u.tagline}</span>
          <span class="upgrade-desc">${u.desc}</span>
          <span class="upgrade-rank">${rankLine}</span>
        </span>`;
      this.cardsEl.appendChild(btn);
    });
    this.levelupScreen.classList.remove('hidden');
  }

  hideLevelUp() {
    this.levelupScreen.classList.add('hidden');
    this.cardsEl.replaceChildren();
  }

  // info: { level, kills, time, muras, boss }
  showEnd(win, info = {}) {
    const level = info.level ?? 1;
    const kills = info.kills ?? 0;
    const muras = info.muras ?? 0;
    const boss = !!info.boss;
    if (win) {
      this.endTitle.textContent = 'Рассвет встречен';
      this.endDesc.textContent = boss
        ? `Смог рассеян! Уровень ${level}, волков рассеяно: ${kills}, мураса собрано: ${muras}.`
        : `Стая отступила. Уровень ${level}, волков рассеяно: ${kills}, мураса собрано: ${muras}.`;
    } else {
      this.endTitle.textContent = boss ? 'Смог одолел Жолчу' : 'Стая одолела Жолчу';
      this.endDesc.textContent = boss
        ? `Ты пал в бою со Смогом. Уровень ${level}, волков повержено: ${kills}, мураса собрано: ${muras}.`
        : `Ты продержался ${formatTime(info.time ?? 0)}. Уровень ${level}, волков повержено: ${kills}, мураса собрано: ${muras}.`;
    }
    this.endScreen.classList.toggle('hidden', false);
    this.endScreen.classList.toggle('win', win);
  }

  hideEnd() {
    this.endScreen.classList.add('hidden');
  }

  setDebug(text) {
    this.debug.textContent = text;
  }

  showDebug(on) {
    this.debug.classList.toggle('hidden', !on);
  }

  setMusicEnabled(on) {
    this.musicBtn.textContent = on ? 'Музыка: вкл' : 'Музыка: выкл';
    this.musicBtn.setAttribute('aria-pressed', String(on));
  }
}

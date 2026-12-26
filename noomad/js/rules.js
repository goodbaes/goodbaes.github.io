// Чистая игровая логика survivor-like «НООМАТ: Волчья облава».
// Баланс, таймер облавы, опыт «Мурас», уровни и усиления.
// Без Three.js и DOM — проверяется обычным Node.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const RULES = Object.freeze({
  // Сколько нужно продержаться до рассвета.
  runDuration: 150,

  arenaRadius: 46,
  // Волки появляются вокруг Жолчу на этом расстоянии (метры).
  spawnRadiusMin: 21,
  spawnRadiusMax: 27,

  // Волны идут по таймеру; cap — сколько волков одновременно держать в стае.
  // Скорости подобраны для первого забега: волк медленнее Жолчу (6.2) на
  // 1.3–2.7 м/с, чтобы новичок успевал отходить стиком и выбирать усиления.
  waves: [
    { from: 0, name: 'Разведка', interval: 1.2, cap: 8, batch: 1, initial: 7, hp: 2, speed: 3.8, strongEvery: 0 },
    { from: 30, name: 'Стая', interval: 0.85, cap: 16, batch: 1, initial: 0, hp: 3, speed: 4.0, strongEvery: 12 },
    { from: 60, name: 'Облава', interval: 0.6, cap: 26, batch: 2, initial: 0, hp: 4, speed: 4.2, strongEvery: 10 },
    { from: 90, name: 'Натиск', interval: 0.45, cap: 34, batch: 2, initial: 0, hp: 5, speed: 4.4, strongEvery: 8 },
    { from: 120, name: 'Последний вой', interval: 0.34, cap: 44, batch: 3, initial: 0, hp: 6, speed: 4.5, strongEvery: 7 },
  ],

  // Сильный волк: матёрый, крупный, тёмный. Каждый strongEvery-й появившийся
  // в волне волк (начиная со 2-й) становится сильным; с него падает курут.
  strongWolf: { hpMult: 3, speedMult: 0.9, scale: 1.35, biteMult: 1.25 },
  kurutXp: 3,
  wolfSpeedJitter: 0.3,
  wolfBiteHero: 8,
  wolfBiteCooldown: 1.0,
  wolfBiteRange: 2.1,
  wolfSeparation: 1.25,
  hurtInvulnerability: 0.65,
  arrowLife: 2.4,

  // Стартовые характеристики Жолчу. Усиления меняют копию этого объекта.
  hero: {
    maxHealth: 100,
    speed: 6.2,
    damage: 1,
    cooldown: 0.5,
    range: 16,
    arrowSpeed: 30,
    pierce: 0,
    damageTaken: 1,
    regen: 0,
    // Кинематографичный режим без HUD: «мурас» стягивается с большого радиуса,
    // чтобы опыт не приходилось собирать по одному на бегу (было 3.2 м).
    pickupRadius: 9.0,
    xpMult: 1,
  },

  // Опыт для перехода с уровня n на n+1: 5, 8, 11, 14, …
  xpBase: 5,
  xpGrowth: 3,

  // Бабушка с шоро: один случайный визит за забег.
  // Клип «GrandmaShoroSetup» длится 8 с; его играем вперёд на входе,
  // держим финальную позу 20 с (действует бафф), затем тот же клип назад.
  shoro: {
    setupTime: 8,
    wave5SetupTime: 4.75, // вход/уход визита 5-й волны: 4.75 + 20 + 4.75 = 29.5 с (0.5 с запаса)
    duration: 20,
    radius: 8,
    fireRateMult: 1.5,
    firstDelayMin: 12,
    firstDelayMax: 38,
  },

  // Финальный босс «Смог» приходит после всех 5 волн (на 150-й секунде).
  // Сначала 2.6 с собирается из тумана (неуязвим), затем бой: кружит вокруг
  // ближайшего героя, размечает тёмные круги (задержка 1.15 с, урон 18) и
  // злится ниже 50% HP. HP масштабируется на кооп (до 3 игроков).
  boss: {
    name: 'Смог',
    hp: 150,
    hpPerExtraPlayer: 0.6,
    enterTime: 2.6,
    dieTime: 2.4,
    aimHeight: 3.0,
    hitRadius: 3.0,
    hitBelow: 3.1,
    hitAbove: 3.1,
    orbitRadius: 10.5,
    moveSpeed: 2.8,
    enrageSpeed: 3.7,
    enrageAt: 0.5,
    firstAttackDelay: 1.8,
    attackInterval: 2.8,
    enrageAttackInterval: 1.9,
    zoneRadius: 2.7,
    zoneDelay: 1.15,
    zoneBurst: 0.5,
    zoneDamage: 18,
  },
});

export const xpForLevel = (level, rules = RULES) =>
  rules.xpBase + (Math.max(1, level) - 1) * rules.xpGrowth;

// Усиления — дары кыргызской культуры. Каждое можно брать несколько раз
// (до max); apply() меняет объект характеристик героя.
export const UPGRADES = [
  {
    id: 'jorgo', name: 'Жорго', icon: '🐎', tagline: 'Быстрота жорго',
    desc: 'Скорость бега +10%', max: 5,
    apply: (s) => { s.speed *= 1.10; },
  },
  {
    id: 'manas', name: 'Манас', icon: '💪', tagline: 'Сила Манаса',
    desc: 'Урон стрел +1', max: 5,
    apply: (s) => { s.damage += 1; },
  },
  {
    id: 'komuz', name: 'Комуз', icon: '🎶', tagline: 'Ритм комуза',
    desc: 'Стрельба чаще на 16%', max: 5,
    apply: (s) => { s.cooldown *= 0.86; },
  },
  {
    id: 'kokpar', name: 'Көкпар', icon: '🏹', tagline: 'Натиск көкпара',
    desc: 'Стрела пробивает ещё одного волка', max: 3,
    apply: (s) => { s.pierce += 1; },
  },
  {
    id: 'berkut', name: 'Беркут', icon: '🦅', tagline: 'Зоркость беркута',
    desc: 'Дальность +3,5 м, скорость стрелы +8%', max: 4,
    apply: (s) => { s.range += 3.5; s.arrowSpeed *= 1.08; },
  },
  {
    id: 'kalpak', name: 'Ак калпак', icon: '🏔️', tagline: 'Стойкость белого калпака',
    desc: '+20 к здоровью и сразу +20 лечения', max: 4, heal: 20,
    apply: (s) => { s.maxHealth += 20; },
  },
  {
    id: 'shyrdak', name: 'Шырдак', icon: '🧿', tagline: 'Оберег шырдака',
    desc: 'Входящий урон −12%', max: 4,
    apply: (s) => { s.damageTaken *= 0.88; },
  },
  {
    id: 'tunduk', name: 'Түндүк', icon: '☀️', tagline: 'Свет түндюка',
    desc: 'Радиус сбора мураса +35%, опыт +15%', max: 4,
    apply: (s) => { s.pickupRadius *= 1.35; s.xpMult *= 1.15; },
  },
  {
    id: 'dem', name: 'Дем алуу', icon: '🌿', tagline: 'Дыхание гор',
    desc: 'Здоровье восстанавливается на 0,6 в секунду', max: 4,
    apply: (s) => { s.regen += 0.6; },
  },
  // Запасные «дары степи»: бесконечные, нужны, когда обычные усиления
  // уже прокачаны до максимума. В обычный случайный выбор не попадают.
  {
    id: 'dar-health', name: 'Дар гор', icon: '❤️', tagline: 'Благословение предков',
    desc: '+10 к здоровью и +10 лечения', max: Infinity, heal: 10, fallback: true,
    apply: (s) => { s.maxHealth += 10; },
  },
  {
    id: 'dar-speed', name: 'Дар ветра', icon: '🌀', tagline: 'Благословение предков',
    desc: 'Скорость бега +4%', max: Infinity, fallback: true,
    apply: (s) => { s.speed *= 1.04; },
  },
  {
    id: 'dar-arrow', name: 'Дар охотника', icon: '🎯', tagline: 'Благословение предков',
    desc: 'Урон стрел +0,5', max: Infinity, fallback: true,
    apply: (s) => { s.damage += 0.5; },
  },
];

export const upgradeById = (id) => UPGRADES.find((u) => u.id === id) || null;

// Опыт, уровень, ранги усилений и итоговые характеристики.
export class Progression {
  constructor(rules = RULES) {
    this.rules = rules;
    this.reset();
  }

  reset() {
    this.level = 1;
    this.xp = 0;
    this.xpToNext = xpForLevel(1, this.rules);
    this.pendingLevels = [];
    this.ranks = {};
    this.stats = { ...this.rules.hero };
  }

  get pending() {
    return this.pendingLevels.length;
  }

  get xpFrac() {
    return clamp(this.xp / this.xpToNext, 0, 1);
  }

  rankOf(id) {
    return this.ranks[id] || 0;
  }

  // Возвращает число новых уровней. Уровень растёт сразу, а выбор усиления
  // (pendingLevels) игра показывает по одному.
  addXp(raw) {
    if (!(raw > 0)) return 0;
    this.xp += raw * this.stats.xpMult;
    let gained = 0;
    while (this.xp >= this.xpToNext) {
      this.xp -= this.xpToNext;
      this.level += 1;
      this.pendingLevels.push(this.level);
      this.xpToNext = xpForLevel(this.level, this.rules);
      gained += 1;
    }
    return gained;
  }

  // Три разных усиления, ещё не достигших максимума. Если обычных осталось
  // меньше трёх — добираем бесконечными «дарами степи» (они всегда разные).
  rollChoices(rng = Math.random) {
    const pool = UPGRADES.filter((u) => !u.fallback && this.rankOf(u.id) < u.max);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picks = pool.slice(0, 3);
    if (picks.length < 3) {
      const fallback = UPGRADES.filter((u) => u.fallback);
      for (let i = fallback.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [fallback[i], fallback[j]] = [fallback[j], fallback[i]];
      }
      for (const f of fallback) {
        if (picks.length >= 3) break;
        picks.push(f);
      }
    }
    return picks;
  }

  // Применяет выбранное усиление. Возвращает { def, reachedLevel, heal }.
  choose(id) {
    if (!this.pendingLevels.length) return null;
    const def = upgradeById(id);
    if (!def) return null;
    const cur = this.rankOf(id);
    if (cur >= def.max) return null;
    this.ranks[id] = cur + 1;
    def.apply(this.stats);
    const reachedLevel = this.pendingLevels.shift();
    return { def, reachedLevel, heal: def.heal || 0 };
  }

  // Тихий авто-выбор для режима без HUD и карточек: пока есть нераспределённые
  // уровни, берём случайное из предложенных усилений (включая «Дары степи»).
  // Возвращает список применённых усилений: [{ def, reachedLevel, heal }].
  autoChoose(rng = Math.random) {
    const picked = [];
    let guard = 0;
    while (this.pendingLevels.length && guard++ < 2000) {
      const choices = this.rollChoices(rng);
      if (!choices.length) break;
      const r = Math.max(0, Math.min(0.999999, Number(rng()) || 0));
      const pick = choices[Math.floor(r * choices.length)];
      const res = this.choose(pick.id);
      if (!res) break;
      picked.push(res);
    }
    return picked;
  }
}

// Таймер облавы и расписание появления стаи.
// begin()/update() возвращают события:
//   {type:'wave', index, n, name}
//   {type:'spawn', count}
//   {type:'boss'} — после 5-й волны (150 с) приходит Смог
//   {type:'victory'} — только после finishBoss(), когда Смог рассеян
export class SurvivalFlow {
  constructor(rules = RULES) {
    this.rules = rules;
    this.reset();
  }

  reset() {
    this.phase = 'idle';
    this.time = 0;
    this.waveIndex = 0;
    this.spawnTimer = 0;
  }

  get waveNumber() {
    return this.waveIndex + 1;
  }

  get wave() {
    return this.rules.waves[this.waveIndex];
  }

  get timeLeft() {
    return Math.max(0, this.rules.runDuration - this.time);
  }

  get progressFrac() {
    return clamp(this.time / this.rules.runDuration, 0, 1);
  }

  get finished() {
    return this.phase === 'victory';
  }

  begin() {
    this.reset();
    this.phase = 'active';
    this.waveIndex = 0;
    this.spawnTimer = this.rules.waves[0].interval;
    const events = [{ type: 'wave', index: 0, n: 1, name: this.rules.waves[0].name }];
    if (this.rules.waves[0].initial > 0) {
      events.push({ type: 'spawn', count: this.rules.waves[0].initial });
    }
    return events;
  }

  update(dt, aliveCount = 0) {
    const events = [];
    if (this.phase !== 'active') return events;

    this.time += dt;

    while (this.waveIndex + 1 < this.rules.waves.length &&
           this.time >= this.rules.waves[this.waveIndex + 1].from) {
      this.waveIndex += 1;
      this.spawnTimer = Math.min(this.spawnTimer, 0.35);
      events.push({ type: 'wave', index: this.waveIndex, n: this.waveIndex + 1, name: this.wave.name });
    }

    if (this.time >= this.rules.runDuration) {
      this.time = this.rules.runDuration;
      this.phase = 'boss';
      events.push({ type: 'boss' });
      return events;
    }

    const w = this.wave;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      if (aliveCount < w.cap) {
        const count = Math.min(w.batch, w.cap - aliveCount);
        events.push({ type: 'spawn', count });
        this.spawnTimer = w.interval;
      } else {
        this.spawnTimer = 0.12; // стая заполнена — ждём свободный слот
      }
    }
    return events;
  }

  // Босс повержен (после своей dying-анимации): закрываем забег победой.
  finishBoss() {
    if (this.phase !== 'boss') return [];
    this.phase = 'victory';
    return [{ type: 'victory' }];
  }
}

// Автомат визитов бабушки с шоро. Время идёт только в updatePlaying, так что
// пауза и выбор усиления замораживают визит вместе с игрой.
//   waiting → entering (8 с, appear) → active (20 с, open) →
//   leaving (8 с, leave) → done (gone)
// За забег два визита: один ранний случайный (firstDelayMin…firstDelayMax) и
// гарантированный в начале 5-й волны (triggerWave5). У пятого визита вход и
// обратный клип по 4.75 с (kind='wave5'), чтобы цикл 4.75+20+4.75 уместился в
// последние 30 с до рассвета с полусекундным запасом.
export class ShoroVisit {
  constructor(rules = RULES, rng = Math.random) {
    this.rules = rules;
    this.rng = rng;
    this.reset();
  }

  reset() {
    const s = this.rules.shoro;
    this.state = 'waiting';
    this.kind = 'random';
    // Случайный момент выхода в пределах firstDelayMin…firstDelayMax.
    this.timer = s.firstDelayMin + this.rng() * (s.firstDelayMax - s.firstDelayMin);
    this.visitNumber = 0;
    this.wave5Triggered = false;
    this.wave5Pending = false;
  }

  get remaining() {
    return Math.max(0, this.timer);
  }

  get open() {
    return this.state === 'active';
  }

  get visible() {
    return this.state === 'entering' || this.state === 'active' || this.state === 'leaving';
  }

  // Длительность входа/ухода текущего визита: 8 с у случайного, 4.75 с у 5-й волны.
  get setupSpan() {
    return this.kind === 'wave5' ? this.rules.shoro.wave5SetupTime : this.rules.shoro.setupTime;
  }

  // Вызывается в начале 5-й волны (flow.waveNumber === 5). Возвращает события
  // в том же формате, что update(). Если случайный визит ещё идёт — ставит
  // визит 5-й волны в очередь сразу после его ухода.
  triggerWave5() {
    const events = [];
    if (this.wave5Triggered) return events;
    this.wave5Triggered = true;
    if (this.state === 'waiting' || this.state === 'done') {
      this.kind = 'wave5';
      this.state = 'entering';
      this.timer = this.setupSpan;
      this.visitNumber += 1;
      events.push('appear');
    } else {
      this.wave5Pending = true;
    }
    return events;
  }

  update(dt) {
    const events = [];
    if (!(dt > 0)) return events;
    this.timer -= dt;
    if (this.timer > 0) return events;

    if (this.state === 'waiting') {
      this.state = 'entering';
      this.timer = this.setupSpan;
      this.visitNumber += 1;
      events.push('appear');
    } else if (this.state === 'entering') {
      this.state = 'active';
      this.timer = this.rules.shoro.duration;
      events.push('open');
    } else if (this.state === 'active') {
      this.state = 'leaving';
      this.timer = this.setupSpan;
      events.push('leave');
    } else if (this.state === 'leaving') {
      if (this.wave5Pending) {
        this.wave5Pending = false;
        this.kind = 'wave5';
        this.state = 'entering';
        this.timer = this.setupSpan;
        this.visitNumber += 1;
        events.push('appear');
      } else {
        this.state = 'done';
        this.timer = 0;
        events.push('gone');
      }
    }
    return events;
  }
}

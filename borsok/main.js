import * as THREE from './vendor/three.module.js';
import { RULES, SurvivalFlow, Progression, ShoroVisit } from './js/rules.js';
import { createWorld, riverX } from './js/world.js';
import { createHero } from './js/hero.js';
import { Wolf } from './js/wolf.js';
import { ArrowSystem } from './js/arrows.js';
import { XpOrbs } from './js/orbs.js';
import { loadBorsokGeometry } from './js/borsok.js';
import { createKurutGeometry } from './js/kurut.js';
import { createGrandmaShoro, createShoroAura, GRANDMA_FOCUS } from './js/grandma.js';
import { Input } from './js/input.js';
import { UI } from './js/ui.js';
import { Sfx } from './js/audio.js';
import { AmbientMusic } from './js/music.js';

const params = new URLSearchParams(location.search);
const AUTOSTART = params.get('autostart') === '1';
const DEBUG = params.get('debug') === '1';

const canvas = document.getElementById('game');
const ui = new UI();
const sfx = new Sfx();
const music = new AmbientMusic();

// Звук включается только после жеста пользователя (политика автозапуска браузеров):
// синтез эффектов и фоновая музыка стартуют вместе от первого клика/касания/клавиши.
function ensureAudio() {
  sfx.ensure();
  if (sfx.ctx) music.ensure(sfx.ctx);
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (err) {
  document.querySelector('.tagline').textContent =
    'WebGL недоступен в этом браузере. Попробуйте другой браузер или устройство.';
  throw err;
}
const coarse = window.matchMedia('(pointer: coarse)').matches;
// Качество рендера: не раздувать кадр до 2× на HiDPI и уметь снижать внутреннее
// разрешение, если машина не держит 60 fps (см. adaptQuality внизу).
const MAX_PIXEL_RATIO = coarse ? 1.25 : 1.5;
const MIN_RENDER_SCALE = 0.7;
let renderScale = 1;
function applyPixelRatio() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO) * renderScale);
}
applyPixelRatio();
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 420);
const world = createWorld(scene, renderer);
const heightAt = world.heightAt;
// Борсоки грузим параллельно сборке мира; при ошибке XpOrbs откатится на старую геометрию.
const borsokPromise = loadBorsokGeometry().catch((err) => {
  console.warn('borsok: не загрузился, использую запасную геометрию', err);
  return null;
});

const hero = createHero();
scene.add(hero.root);
const arrows = new ArrowSystem(scene);
const orbs = new XpOrbs(scene, await borsokPromise, createKurutGeometry());
const flow = new SurvivalFlow();
const progress = new Progression();
const shoro = new ShoroVisit();
const grandma = createGrandmaShoro(scene);
const shoroAura = createShoroAura(scene, heightAt, RULES.shoro.radius);
const shoroCenter = { x: 0, z: 0 };
const SHORO_BUFF_LABEL = `стрельба +${Math.round((RULES.shoro.fireRateMult - 1) * 100)}%`;
let shoroObstacle = null;

// Кольцо под волком, в которого сейчас целится Жолчу.
const aimMarker = new THREE.Mesh(
  new THREE.TorusGeometry(0.62, 0.05, 6, 24),
  new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.8 })
);
aimMarker.rotation.x = -Math.PI / 2;
aimMarker.visible = false;
scene.add(aimMarker);

const state = {
  mode: 'title', // title | playing | levelup | paused | victory | defeat
  health: RULES.hero.maxHealth,
  fireTimer: 0,
  invuln: 0,
  kills: 0,
  muras: 0,
  strongKills: 0,
  waveSpawned: 0,
  shots: 0,
  hits: 0,
  wolves: [],
  choices: [],
  target: null,
  shoroInRange: false,
};

const camOffset = new THREE.Vector3();
function layoutCamera() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  applyPixelRatio(); // DPR мог смениться при переносе окна на другой монитор
  renderer.setSize(w, h);
  camera.aspect = w / h;
  const portrait = camera.aspect < 0.8;
  camera.fov = portrait ? 63 : 57;
  const s = portrait ? 1.28 : 1;
  camOffset.set(0, 13.0 * s, 22.0 * s);
  camera.updateProjectionMatrix();
}
layoutCamera();
window.addEventListener('resize', layoutCamera);
window.addEventListener('orientationchange', () => setTimeout(layoutCamera, 120));

const tmpV = new THREE.Vector3();
const tmpAim = new THREE.Vector3();

function heroPos() {
  return hero.root.position;
}

function aliveCount() {
  let n = 0;
  for (const w of state.wolves) if (w.alive) n += 1;
  return n;
}

// Точка появления стаи вокруг Жолчу: внутри арены и не в юрте.
function pickSpawn(angle = Math.random() * Math.PI * 2) {
  const hp = heroPos();
  const maxR = RULES.arenaRadius - 2;
  for (let attempt = 0; attempt < 16; attempt++) {
    const a = attempt === 0 ? angle : Math.random() * Math.PI * 2;
    const r = RULES.spawnRadiusMin + Math.random() * (RULES.spawnRadiusMax - RULES.spawnRadiusMin);
    const x = hp.x + Math.cos(a) * r;
    const z = hp.z + Math.sin(a) * r;
    if (Math.hypot(x, z) > maxR) continue;
    let blocked = false;
    for (const o of world.obstacles) {
      if (Math.hypot(x - o.x, z - o.z) < o.r + 1.2) { blocked = true; break; }
    }
    if (!blocked) return { x, z };
  }
  // Запасной вариант: шаг в сторону центра арены.
  const d = Math.hypot(hp.x, hp.z) || 1;
  const r = Math.min(RULES.spawnRadiusMin, maxR);
  return { x: hp.x - (hp.x / d) * r, z: hp.z - (hp.z / d) * r };
}

function addWolfAt(x, z, strong = false) {
  const wave = flow.wave;
  const wolf = new Wolf(scene, x, z, heightAt, { hp: wave.hp, speed: wave.speed, strong });
  state.wolves.push(wolf);
  return wolf;
}

function spawnPack(count) {
  // Первую стаю распределяем по кругу, чтобы Жолчу сразу был окружён.
  const surround = state.wolves.length === 0;
  for (let i = 0; i < count; i++) {
    const angle = surround
      ? (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4
      : Math.random() * Math.PI * 2;
    const p = pickSpawn(angle);
    state.waveSpawned += 1;
    const strong = flow.wave.strongEvery > 0 && state.waveSpawned % flow.wave.strongEvery === 0;
    addWolfAt(p.x, p.z, strong);
  }
}

// --- Бабушка с шоро: случайная точка рядом с героем, лавка-препятствие, бафф ---
function removeShoroObstacle() {
  if (!shoroObstacle) return;
  const i = world.obstacles.indexOf(shoroObstacle);
  if (i >= 0) world.obstacles.splice(i, 1);
  shoroObstacle = null;
}

function isShoroSpotFree(x, z) {
  if (Math.hypot(x, z) > RULES.arenaRadius - 5) return false;
  if (Math.hypot(x, z) < 4) return false; // костёр и центр стойбища
  if (Math.abs(x - riverX(z)) < 7) return false;
  for (const o of world.obstacles) {
    if (o === shoroObstacle) continue;
    if (Math.hypot(x - o.x, z - o.z) < o.r + 3.2) return false;
  }
  return true;
}

// Бабушка выходит недалеко от Жолчу (7.5–11 м), но в свободном от юрт и реки месте.
function pickShoroSpot() {
  const hp = heroPos();
  for (let i = 0; i < 60; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 7.5 + Math.random() * 3.5;
    const x = hp.x + Math.cos(a) * r;
    const z = hp.z + Math.sin(a) * r;
    if (isShoroSpotFree(x, z)) return { x, z };
  }
  for (const [x, z] of [[-4, 13], [4, 14], [-15, -2], [-1, 18]]) {
    if (isShoroSpotFree(x, z)) return { x, z };
  }
  return { x: 0, z: 17 };
}

function placeShoro() {
  const p = pickShoroSpot();
  // Радиус баффа считается от самой бабушки (в её финальной позе z = −0.65).
  shoroCenter.x = p.x + GRANDMA_FOCUS.x;
  shoroCenter.z = p.z + GRANDMA_FOCUS.z;
  grandma.root.position.set(p.x, heightAt(p.x, p.z), p.z);
  grandma.root.rotation.set(0, 0, 0);
  grandma.root.visible = true;
  grandma.setTime(0);
  shoroAura.place(shoroCenter.x, shoroCenter.z);
  shoroAura.hide();
  state.shoroInRange = false;
  removeShoroObstacle();
  shoroObstacle = { x: p.x + 0.1, z: p.z - 0.15, r: 1.5 };
  world.obstacles.push(shoroObstacle);
  sfx.levelUp();
}

function clearShoroVisuals() {
  removeShoroObstacle();
  grandma.root.visible = false;
  shoroAura.hide();
  state.shoroInRange = false;
  ui.hideShoro();
}

function handleShoroEvent(ev) {
  if (ev === 'appear') placeShoro();
  else if (ev === 'open') sfx.upgrade();
  else if (ev === 'leave') removeShoroObstacle();
  else if (ev === 'gone') {
    grandma.root.visible = false;
    shoroAura.hide();
  }
}

// Каждый кадр playing: таймер визита, перемотка клипа и бафф в радиусе.
function updateShoro(dt) {
  // В начале 5-й волны (120 с) бабушка приходит гарантированно — даже если
  // случайный ранний визит уже был. Её пятый визит укладывается в 30 с:
  // 4.75 с вход + 20 с торговля + 4.75 с обратный клип (0.5 с запаса).
  if (flow.waveNumber >= RULES.waves.length) {
    for (const ev of shoro.triggerWave5()) handleShoroEvent(ev);
  }
  for (const ev of shoro.update(dt)) handleShoroEvent(ev);

  if (shoro.state === 'entering') {
    // Клип вперёд: бабушка выбегает и ставит стол, бочку, зонт. У случайного
    // визита span=8 с, у пятой волны span=5 с (тот же 8-секундный клип быстрее).
    const span = shoro.setupSpan;
    grandma.setTime(RULES.shoro.setupTime * (1 - shoro.remaining / span));
    shoroAura.hide();
    state.shoroInRange = false;
    ui.setShoro({ phase: 'entering', buffLabel: SHORO_BUFF_LABEL });
  } else if (shoro.state === 'active') {
    // Финальная поза: бабушка сидит за прилавком, бафф живёт 20 секунд.
    grandma.setTime(RULES.shoro.setupTime);
    const dx = heroPos().x - shoroCenter.x;
    const dz = heroPos().z - shoroCenter.z;
    const inside = dx * dx + dz * dz <= RULES.shoro.radius * RULES.shoro.radius;
    state.shoroInRange = inside;
    shoroAura.update(flow.time, inside);
    ui.setShoro({
      phase: 'active',
      seconds: Math.max(1, Math.ceil(shoro.remaining)),
      inRange: inside,
      buffLabel: SHORO_BUFF_LABEL,
    });
  } else if (shoro.state === 'leaving') {
    // Тот же клип задом наперёд: встала, собрала зонт/стол и убежала.
    const span = shoro.setupSpan;
    grandma.setTime(RULES.shoro.setupTime * (shoro.remaining / span));
    shoroAura.hide();
    state.shoroInRange = false;
    ui.setShoro({ phase: 'leaving', buffLabel: SHORO_BUFF_LABEL });
  } else {
    state.shoroInRange = false;
    ui.hideShoro();
  }
  return state.shoroInRange;
}

const hurtEl = document.getElementById('hurt');
let hurtTimer = null;
function hurtFlash() {
  hurtEl.classList.add('on');
  clearTimeout(hurtTimer);
  hurtTimer = setTimeout(() => hurtEl.classList.remove('on'), 90);
}

arrows.onHit = (wolf, killed) => {
  sfx.hit();
  state.hits += 1;
  if (killed) {
    sfx.wolfDie();
    state.kills += 1;
    const ox = wolf.position.x + (Math.random() - 0.5) * 0.5;
    const oz = wolf.position.z + (Math.random() - 0.5) * 0.5;
    if (wolf.isStrong) {
      state.strongKills += 1;
      orbs.spawnKurut(ox, oz, RULES.kurutXp); // курут с сильных волков: больше опыта
    } else {
      orbs.spawn(ox, oz, 1);
    }
  }
};

function syncHud() {
  ui.setHealth(state.health / progress.stats.maxHealth);
  ui.setLevel(progress.level);
  ui.setXp(progress.xpFrac);
  ui.setTimer(flow.timeLeft);
}

function collectMuras(value) {
  state.muras += value;
  const before = progress.level;
  progress.addXp(value);
  if (progress.level > before) sfx.levelUp();
}

function openLevelUp() {
  state.mode = 'levelup';
  state.choices = progress.rollChoices();
  state.target = null;
  aimMarker.visible = false;
  ui.showLevelUp(progress.pendingLevels[0] ?? progress.level, state.choices, progress.ranks);
}

function chooseUpgrade(id) {
  if (state.mode !== 'levelup') return;
  const res = progress.choose(id);
  if (!res) return;
  if (res.heal > 0) {
    state.health = Math.min(progress.stats.maxHealth, state.health + res.heal);
  }
  sfx.upgrade();
  state.choices = [];
  if (progress.pending > 0) {
    state.choices = progress.rollChoices();
    ui.showLevelUp(progress.pendingLevels[0], state.choices, progress.ranks);
  } else {
    ui.hideLevelUp();
    state.mode = 'playing';
    state.invuln = Math.max(state.invuln, 0.35);
    state.fireTimer = Math.min(state.fireTimer, 0.15);
  }
  syncHud();
}

function start() {
  for (const w of state.wolves) w.dispose(scene);
  state.wolves.length = 0;
  arrows.clear();
  orbs.clear();
  input.reset();
  progress.reset();
  clearShoroVisuals();
  shoro.reset();
  state.choices = [];
  state.target = null;
  state.health = progress.stats.maxHealth;
  state.fireTimer = 0.15;
  state.invuln = 0;
  state.kills = 0;
  state.muras = 0;
  state.strongKills = 0;
  state.waveSpawned = 0;
  state.shots = 0;
  state.hits = 0;
  hero.root.position.set(0, heightAt(0, 7), 7);
  hero.setAim(Math.PI);
  state.mode = 'playing';
  ui.showTitle(false);
  ui.hideEnd();
  ui.hideLevelUp();
  ui.showPause(false);
  ui.showHUD(true);
  ui.setWave(1, RULES.waves.length);
  camera.position.copy(heroPos()).add(camOffset);
  for (const ev of flow.begin()) handleFlowEvent(ev);
  syncHud();
}

function handleFlowEvent(ev) {
  if (ev.type === 'wave') {
    state.waveSpawned = 0;
    ui.setWave(ev.n, RULES.waves.length);
    ui.showBanner(ev.name, 1800);
    sfx.wave();
  } else if (ev.type === 'spawn') {
    spawnPack(ev.count);
  } else if (ev.type === 'victory') {
    endGame(true);
  }
}

function endGame(win) {
  state.mode = win ? 'victory' : 'defeat';
  state.target = null;
  state.choices = [];
  aimMarker.visible = false;
  clearShoroVisuals();
  ui.hideLevelUp();
  ui.showHUD(false);
  ui.showEnd(win, {
    level: progress.level,
    kills: state.kills,
    time: flow.time,
    muras: state.muras,
  });
  if (win) sfx.win(); else sfx.lose();
}

function togglePause() {
  if (state.mode === 'playing') {
    state.mode = 'paused';
    ui.showPause(true);
  } else if (state.mode === 'paused') {
    state.mode = 'playing';
    ui.showPause(false);
  }
}

const input = new Input({
  canvas,
  joyZone: document.getElementById('joy-zone'),
  joyKnob: document.getElementById('joy-knob'),
  onPause: togglePause,
  onRestart: () => {
    if (state.mode === 'victory' || state.mode === 'defeat' || state.mode === 'paused') start();
  },
  onGesture: ensureAudio,
  onMusic: () => {
    ensureAudio();
    ui.setMusicEnabled(music.toggle());
  },
});

ui.bind({
  start: () => { ensureAudio(); start(); },
  pause: togglePause,
  resume: togglePause,
  restart: () => { ensureAudio(); start(); },
  music: () => {
    ensureAudio();
    ui.setMusicEnabled(music.toggle());
  },
  pick: chooseUpgrade,
});

// Клавиши 1–3 выбирают усиление на экране прокачки.
window.addEventListener('keydown', (e) => {
  if (state.mode !== 'levelup' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const idx = '123'.indexOf(e.key);
  if (idx >= 0 && state.choices[idx]) {
    e.preventDefault();
    chooseUpgrade(state.choices[idx].id);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.mode === 'playing') togglePause();
});

function updatePlaying(dt) {
  const hp = heroPos();
  const stats = progress.stats;
  state.invuln = Math.max(0, state.invuln - dt);

  // Здоровье восстанавливается от усиления «Дем алуу».
  if (stats.regen > 0 && state.health < stats.maxHealth) {
    state.health = Math.min(stats.maxHealth, state.health + stats.regen * dt);
  }

  // Движение Жолчу: WASD/стрелки или виртуальный стик.
  const mv = input.moveVec();
  const moving = Math.hypot(mv.x, mv.z) > 0.08;
  if (moving) {
    hp.x += mv.x * stats.speed * dt;
    hp.z += mv.z * stats.speed * dt;
    const dc = Math.hypot(hp.x, hp.z);
    if (dc > RULES.arenaRadius - 2) {
      hp.x *= (RULES.arenaRadius - 2) / dc;
      hp.z *= (RULES.arenaRadius - 2) / dc;
    }
    for (const o of world.obstacles) {
      const ox = hp.x - o.x;
      const oz = hp.z - o.z;
      const od = Math.hypot(ox, oz);
      if (od < o.r && od > 0.001) {
        hp.x = o.x + (ox / od) * o.r;
        hp.z = o.z + (oz / od) * o.r;
      }
    }
  }
  hp.y = heightAt(hp.x, hp.z);
  updateShoro(dt);

  // Автоцель: ближайший живой волк в радиусе стрельбы.
  let target = null;
  let bestD2 = stats.range * stats.range;
  for (const w of state.wolves) {
    if (!w.alive) continue;
    const dx = w.position.x - hp.x;
    const dz = w.position.z - hp.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; target = w; }
  }
  state.target = target;

  if (target) {
    // Упреждение: волк бежит, стрела летит t секунд.
    const wp = target.position;
    const t = Math.sqrt(bestD2) / Math.max(1, stats.arrowSpeed);
    const px = wp.x + target.vel.x * t * 0.9;
    const pz = wp.z + target.vel.z * t * 0.9;
    tmpAim.set(px, heightAt(px, pz) + 0.72, pz);
    hero.setAim(Math.atan2(px - hp.x, pz - hp.z));
    aimMarker.visible = true;
    aimMarker.position.set(wp.x, heightAt(wp.x, wp.z) + 0.08, wp.z);
    aimMarker.scale.setScalar(1 + Math.sin(flow.time * 7) * 0.08);
  } else {
    aimMarker.visible = false;
    if (moving) hero.setAim(Math.atan2(mv.x, mv.z));
  }

  hero.update(dt, moving, Math.atan2(mv.x, mv.z));

  // Автоматическая стрельба по ближайшему волку — кнопка огня не нужна.
  // В круге бабушки с шоро таймер стрельбы идёт в 1.5 раза быстрее.
  state.fireTimer -= dt * (state.shoroInRange ? RULES.shoro.fireRateMult : 1);
  if (target && state.fireTimer <= 0) {
    state.fireTimer = stats.cooldown;
    hero.bowTip.getWorldPosition(tmpV);
    tmpV.y = Math.max(tmpV.y, heightAt(tmpV.x, tmpV.z) + 0.4);
    arrows.spawn(tmpV, tmpAim, {
      speed: stats.arrowSpeed,
      damage: stats.damage,
      pierce: stats.pierce,
    });
    state.shots += 1;
    hero.fire();
    sfx.shoot();
  }

  // Волки всегда преследуют Жолчу. Урон ограничен общим кадром неуязвимости.
  const ctx = {
    heroPos: hp,
    heightAt,
    obstacles: world.obstacles,
    wolves: state.wolves,
  };
  for (let i = state.wolves.length - 1; i >= 0; i--) {
    const w = state.wolves[i];
    const ev = w.update(dt, ctx);
    if (ev === 'hero' && state.invuln <= 0) {
      state.health = Math.max(0, state.health - w.bitePower * stats.damageTaken);
      state.invuln = RULES.hurtInvulnerability;
      hurtFlash();
      sfx.bite();
    }
    if (w.state === 'dead') {
      w.dispose(scene);
      state.wolves.splice(i, 1);
    }
  }

  arrows.update(dt, state.wolves, heightAt);

  if (state.health <= 0) {
    syncHud();
    endGame(false);
    return;
  }

  // Таймер облавы, новые волны и победа на рассвете.
  for (const ev of flow.update(dt, aliveCount())) {
    handleFlowEvent(ev);
    if (state.mode !== 'playing') { syncHud(); return; }
  }

  // Сбор «Мураса» и проверка нового уровня.
  orbs.update(dt, hp, heightAt, stats.pickupRadius, collectMuras);
  syncHud();
  if (progress.pending > 0) openLevelUp();

  // Камера плавно следует, не проваливается под землю.
  tmpV.copy(hp).add(camOffset);
  const k = 1 - Math.exp(-5 * dt);
  camera.position.lerp(tmpV, k);
  const minY = heightAt(camera.position.x, camera.position.z) + 3;
  if (camera.position.y < minY) camera.position.y = minY;
  camera.lookAt(hp.x, hp.y + 3.1, hp.z);
}

let titleT = 0;
function updateTitleCamera(dt) {
  titleT += dt;
  camera.position.set(13 + Math.sin(titleT * 0.12) * 3, 25, 31);
  camera.lookAt(0, 2, 0);
}

// Отладочный API для headless-проверок.
window.__NOOMAT__ = {
  getState: () => ({
    mode: state.mode,
    wave: flow.waveNumber,
    waveName: flow.wave.name,
    timeLeft: +flow.timeLeft.toFixed(1),
    level: progress.level,
    xp: +progress.xp.toFixed(1),
    xpToNext: progress.xpToNext,
    pendingLevelUps: progress.pending,
    kills: state.kills,
    muras: state.muras,
    strongKills: state.strongKills,
    strongWolvesAlive: state.wolves.reduce((n, w) => n + (w.alive && w.isStrong ? 1 : 0), 0),
    waveSpawned: state.waveSpawned,
    shots: state.shots,
    hits: state.hits,
    targetDistance: state.target
      ? +Math.hypot(state.target.position.x - heroPos().x, state.target.position.z - heroPos().z).toFixed(1)
      : null,
    fireTimer: +state.fireTimer.toFixed(2),
    heroX: +heroPos().x.toFixed(2),
    heroZ: +heroPos().z.toFixed(2),
    shoroState: shoro.state,
    shoroRemaining: +shoro.remaining.toFixed(1),
    shoroInRange: state.shoroInRange,
    shoroX: +shoroCenter.x.toFixed(2),
    shoroZ: +shoroCenter.z.toFixed(2),
    shoroRadius: RULES.shoro.radius,
    shoroVisit: shoro.visitNumber,
    shoroKind: shoro.kind,
    shoroSetupSpan: shoro.setupSpan,
    shoroWave5: shoro.wave5Triggered,
    shoroVisible: grandma.root.visible,
    shoroAuraVisible: shoroAura.mesh.visible,
    wolvesAlive: aliveCount(),
    playerHealth: +state.health.toFixed(1),
    maxHealth: progress.stats.maxHealth,
    arrows: arrows.count,
    orbs: orbs.count,
    kurutOrbs: orbs.kurutCount,
    borsok: orbs.isBorsok,
    upgrades: { ...progress.ranks },
    stats: { ...progress.stats },
  }),
  start: () => start(),
  spawnWolf: (strong = false, x = null, z = null) => {
    if (state.mode === 'title' || state.mode === 'victory' || state.mode === 'defeat') start();
    if (state.mode !== 'playing') return null;
    const p = Number.isFinite(x) && Number.isFinite(z) ? { x, z } : pickSpawn();
    return addWolfAt(p.x, p.z, !!strong).id;
  },
  // Отладка/автотесты: живые волки, их сила, HP и экранная проекция.
  getWolves: () => state.wolves.filter((w) => w.alive).map((w) => {
    const v = new THREE.Vector3(w.position.x, w.position.y + 0.5, w.position.z).project(camera);
    return {
      id: w.id, strong: w.isStrong, hp: w.hp, maxHp: w.maxHp,
      x: +w.position.x.toFixed(2), z: +w.position.z.toFixed(2),
      sx: Math.round((v.x * 0.5 + 0.5) * window.innerWidth),
      sy: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight),
    };
  }),
  reset: () => start(),
  // Тест/отладка: не ждать случайного момента, а вызвать бабушку сейчас.
  shoroNow: () => {
    if (state.mode !== 'playing' || shoro.state !== 'waiting') return false;
    shoro.timer = 0;
    return true;
  },
  addXp: (n) => {
    if (state.mode !== 'playing') return progress.pending;
    progress.addXp(Number(n) || 0);
    if (progress.pending > 0) openLevelUp();
    return progress.pending;
  },
  // Отладочные часы/урон для автотестов: перемотка волны или победы.
  setTime: (seconds) => {
    if (state.mode === 'playing') {
      flow.time = Math.max(0, Math.min(RULES.runDuration - 0.05, Number(seconds) || 0));
    }
    return flow.timeLeft;
  },
  damage: (amount) => {
    if (state.mode === 'playing') state.health = Math.max(0, state.health - (Number(amount) || 0));
    return state.health;
  },
  getMusic: () => music.snapshot(),
  // Отладка/автотесты: где сейчас лежат борсоки и куда они проецируются на экран.
  getOrbs: () => orbs.list.map((o) => {
    const v = new THREE.Vector3(o.x, heightAt(o.x, o.z) + 0.2, o.z).project(camera);
    return {
      x: +o.x.toFixed(2), z: +o.z.toFixed(2),
      kind: o.kind, value: o.value,
      sx: Math.round((v.x * 0.5 + 0.5) * window.innerWidth),
      sy: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight),
    };
  }),
  getPerf: () => ({
    fps: +fps.toFixed(1),
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    wolves: state.wolves.length,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    pixelRatio: renderer.getPixelRatio(),
    canvas: [canvas.width, canvas.height],
    renderScale,
  }),
};

ui.showDebug(DEBUG);
ui.setMusicEnabled(music.enabled);
let fps = 60;
let debugT = 0;

// Симуляция идёт фиксированным шагом 1/60; на мониторах 120–165 Гц лишние
// requestAnimationFrame пропускаются, поэтому рендер и нагрев не растут втрое.
const STEP = 1 / 60;
let stepAcc = 0;
let lastFrameTime = performance.now();
let lastRenderAt = 0;

function simulate(dt) {

  world.update(dt);
  music.setMode(state.mode);
  if (state.mode === 'playing') {
    updatePlaying(dt);
  } else if (state.mode === 'title') {
    updateTitleCamera(dt);
    hero.update(dt, false, 0);
  } else if (state.mode === 'paused' || state.mode === 'levelup') {
    camera.lookAt(heroPos().x, heroPos().y + 1.2, heroPos().z);
  }

  if (DEBUG) {
    debugT += dt;
    if (debugT > 0.25) {
      debugT = 0;
      ui.setDebug(
        `fps ${fps.toFixed(0)}\nmode ${state.mode}\nwave ${flow.waveNumber} (${flow.wave.name})\nlvl ${progress.level}  xp ${progress.xp.toFixed(1)}/${progress.xpToNext}\nwolves ${aliveCount()}\narrows ${arrows.count}  orbs ${orbs.count}`
      );
    }
  }
}

// Если машина стабильно не держит ~43 fps — уменьшаем внутреннее разрешение
// (до 0.7 от базового). Если снова держит >52 fps — постепенно возвращаем.
let qualityTime = 0;
let qualityFrames = 0;
let goodWindows = 0;
function adaptQuality(frameMs) {
  if (frameMs > 1000 || frameMs <= 0) return; // пауза/вкладка/первый кадр
  fps = fps * 0.95 + (1000 / frameMs) * 0.05;
  // Среднее по окну ~2 с: редкий одиночный рывок не мешает ни снижению, ни возврату.
  qualityTime += Math.min(frameMs, 120);
  qualityFrames += 1;
  if (qualityTime < 2000) return;
  const avg = qualityTime / qualityFrames;
  qualityTime = 0;
  qualityFrames = 0;
  if (avg > 23 && renderScale > MIN_RENDER_SCALE + 0.001) {
    renderScale = Math.max(MIN_RENDER_SCALE, Math.round((renderScale - 0.1) * 100) / 100);
    applyPixelRatio();
    goodWindows = 0;
  } else if (avg < 19 && renderScale < 1) {
    goodWindows += 1;
    if (goodWindows >= 3) { // ~6 с стабильно высокой частоты — пробуем шаг вверх
      renderScale = Math.min(1, Math.round((renderScale + 0.05) * 100) / 100);
      applyPixelRatio();
      goodWindows = 0;
    }
  } else {
    goodWindows = 0;
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  let elapsed = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  if (!(elapsed > 0)) elapsed = 0;
  // после вкладки/сильного лага не догоняем всё разом: максимум 3 шага за кадр
  if (elapsed > 0.1) elapsed = 0.1;
  stepAcc += elapsed;
  let steps = 0;
  while (stepAcc >= STEP * 0.98 && steps < 3) {
    simulate(STEP);
    stepAcc -= STEP;
    steps += 1;
  }
  if (steps === 0) return;
  if (steps === 3 && stepAcc > STEP) stepAcc = 0; // не копим долг на медленной машине
  const renderNow = performance.now();
  if (lastRenderAt) adaptQuality(renderNow - lastRenderAt);
  lastRenderAt = renderNow;
  renderer.render(scene, camera);
}

hero.root.position.set(0, heightAt(0, 7), 7);
hero.setAim(Math.PI);
if (AUTOSTART) start();
requestAnimationFrame(frame);

import * as THREE from './vendor/three.module.js';
import { RULES, SurvivalFlow, Progression, ShoroVisit, upgradeById } from './js/rules.js';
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
import { CoopNet } from './js/coop-net.js';

const params = new URLSearchParams(location.search);
const AUTOSTART = params.get('autostart') === '1';
const DEBUG = params.get('debug') === '1';
// Кооп включается сам при открытии страницы; ?coop=0 оставляет чистое соло.
const COOP_DISABLED = params.get('coop') === '0';
// Статический ID оригинального хоста. Он же комната 0 и «ресепшн»: ведёт
// таблицу динамических комнат, выдаёт новым хостам UUID и перенаправляет
// игроков. Если оригинал не отвечает, новый посетитель пытается занять этот
// ID и стать новым оригиналом (гонку выигрывает тот, кто успел первым).
const COOP_ORIGIN = 'goodbaes-borsok-coop-v2' + (params.get('room')
  ? '-' + params.get('room').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
  : '');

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
  choosing: false, // локальный герой сейчас выбирает усиление (в коопе без паузы)
  // Кооп-тест: сколько мураса собрал каждый слот (0 — хост/локальный игрок).
  collected: [0, 0, 0],
};

// ---------- КООП-ТЕСТ: общий забег на 3 тела ----------
// Хост считает весь мир (волны, волков, стрелы, опыт, прокачку). Клиент
// только шлёт вектор движения и рисует снапшоты. Если хост исчез, клиент
// отделяется и продолжает уже как самостоятельный локальный хост.
let coop = null;
let localSlot = 0; // 0 — хост/соло; 1..2 — слот клиента, пока он смотрит мир хоста
const remoteActors = new Map(); // slot -> { slot, api, input, fireTimer, target, moving, moveAngle }
const clientWolfMap = new Map(); // host wolf id -> локальный Wolf-объект для отрисовки
let coopSnapAcc = 0;
let coopSnapSeq = 0;
let coopSnapBytes = 0;
let coopLastHostMsg = 0;
let coopLastSnapSeq = -1;
let coopLastWaveIndex = 0;
let coopInputAcc = 0;
let coopInputSeq = 0;
// Снапшоты приходят ~12 Гц. Клиент рисует их чуть в прошлом (100 мс) и
// интерполирует позиции между двумя последними снимками по времени их
// получения (performance.now, а не игровым часам) — тогда шаг не зависит от
// того, сколько fixed-шагов симуляции успел сделать клиент за кадр.
const COOP_INTERP_DELAY_MS = 100;
let coopSnapPrev = null;
let coopSnapLatest = null;
let coopRenderX = 0;
let coopRenderZ = 0;
let coopPickPending = false;
let coopClientChoiceKey = '';
let coopNotice = '';
let coopTimersStarted = false;

function isClientView() {
  return !!(coop && coop.role === 'client');
}

function isNetHost() {
  return !!(coop && (coop.role === 'host' || coop.role === 'origin'));
}

function spawnPointForSlot(slot) {
  if (slot === 0) return { x: 0, z: 7 };
  // Две копии Жолчу появляются рядом с хостом, но не в одной точке.
  const side = slot % 2 === 1 ? -1 : 1;
  const row = Math.floor((slot - 1) / 2);
  return { x: side * (1.7 + row * 1.1), z: 8.8 + row * 0.9 };
}

function resetRemoteActor(actor) {
  const p = spawnPointForSlot(actor.slot);
  actor.api.root.position.set(p.x, heightAt(p.x, p.z), p.z);
  actor.api.root.rotation.set(0, 0, 0);
  actor.api.setAim(Math.PI);
  actor.input.x = 0;
  actor.input.z = 0;
  actor.fireTimer = 0.15;
  actor.target = null;
  actor.moving = false;
  actor.moveAngle = 0;
  actor.lastInputSeq = -1;
  actor.progress.reset();
  actor.health = actor.progress.stats.maxHealth;
  actor.invuln = 0;
  actor.choosing = false;
  actor.choices = [];
}

function ensureRemoteActor(slot, fresh = false) {
  let actor = remoteActors.get(slot);
  if (!actor) {
    const api = createHero();
    scene.add(api.root);
    actor = {
      slot,
      api,
      input: { x: 0, z: 0 },
      fireTimer: 0.15,
      target: null,
      moving: false,
      moveAngle: 0,
      lastInputSeq: -1,
      progress: new Progression(),
      health: RULES.hero.maxHealth,
      invuln: 0,
      choosing: false,
      choices: [],
    };
    remoteActors.set(slot, actor);
    resetRemoteActor(actor);
  } else if (fresh) {
    resetRemoteActor(actor);
  }
  return actor;
}

function removeRemoteActor(slot) {
  const actor = remoteActors.get(slot);
  if (!actor) return;
  scene.remove(actor.api.root);
  remoteActors.delete(slot);
}

function clearRemoteActors() {
  for (const slot of [...remoteActors.keys()]) removeRemoteActor(slot);
}

function isShoroInRangeAt(pos) {
  if (shoro.state !== 'active') return false;
  const dx = pos.x - shoroCenter.x;
  const dz = pos.z - shoroCenter.z;
  return dx * dx + dz * dz <= RULES.shoro.radius * RULES.shoro.radius;
}

// Локальный герой всегда представлен объектом `hero` (он же слот 0 у хоста).
// Геттеры/сеттеры сохраняют старые поля state.fireTimer/state.target, чтобы
// отладочный API и одиночная игра работали без изменений.
const localActor = {
  slot: 0,
  local: true,
  get api() { return hero; },
  get input() { return state.choosing ? { x: 0, z: 0 } : input.moveVec(); },
  get progress() { return progress; },
  get health() { return state.health; },
  set health(v) { state.health = v; },
  get invuln() { return state.invuln; },
  set invuln(v) { state.invuln = v; },
  get choosing() { return state.choosing; },
  set choosing(v) { state.choosing = v; },
  get choices() { return state.choices; },
  set choices(v) { state.choices = v; },
  get fireTimer() { return state.fireTimer; },
  set fireTimer(v) { state.fireTimer = v; },
  get target() { return state.target; },
  set target(v) { state.target = v; },
  moving: false,
  moveAngle: Math.PI,
};

function actorList() {
  return [localActor, ...remoteActors.values()];
}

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

function actorBySlot(slot) {
  if (slot === 0) return localActor;
  return remoteActors.get(slot) || null;
}

function collectMuras(value, slot) {
  const owner = Number.isInteger(slot) ? slot : 0;
  state.muras += value;
  if (!Array.isArray(state.collected)) state.collected = [0, 0, 0];
  state.collected[owner] = (state.collected[owner] || 0) + value;
  const actor = actorBySlot(owner);
  if (!actor) return;
  // У каждого героя своя Progression: опыт и усиления больше не общие.
  const prog = actor.progress;
  const before = prog.level;
  prog.addXp(value);
  if (prog.level > before) sfx.levelUp();
}

// В соло (и у хоста без подключённых клиентов) выбор усиления по-прежнему
// ставит всю игру на паузу. В активном коопе мир продолжается: выбравший
// герой стоит на месте, не получает урона, а после выбора получает 3 с
// неуязвимости. У каждого слота своя Progression и свои три карточки.
function isCoopRunActive() {
  if (!coop) return false;
  if (coop.role === 'host' || coop.role === 'origin') return coop.conns.size > 0;
  return coop.role === 'client';
}

function beginLocalChoose() {
  if (state.choosing) return;
  state.choosing = true;
  state.choices = progress.rollChoices();
  if (isCoopRunActive()) {
    state.mode = 'playing';
  } else {
    state.mode = 'levelup';
    state.target = null;
    aimMarker.visible = false;
  }
  ui.showLevelUp(progress.pendingLevels[0] ?? progress.level, state.choices, progress.ranks);
}

function beginRemoteChoose(actor) {
  if (actor.choosing) return;
  actor.choosing = true;
  actor.choices = actor.progress.rollChoices();
}

// Применяет выбор к герою (локальному или удалённому) и обновляет UI/таймеры.
// Возвращает true, если выбор принят.
function applyActorChoice(actor, id) {
  if (!actor || !actor.choosing) return false;
  const choices = actor.choices;
  if (!choices || !choices.some((c) => c.id === id)) return false;
  const prog = actor.progress;
  const res = prog.choose(id);
  if (!res) return false;
  if (res.heal > 0) actor.health = Math.min(prog.stats.maxHealth, actor.health + res.heal);
  if (actor.local) sfx.upgrade();
  const coopActive = isCoopRunActive();
  if (prog.pending > 0) {
    const next = prog.rollChoices();
    actor.choices = next;
    if (actor.local) ui.showLevelUp(prog.pendingLevels[0], next, prog.ranks);
  } else {
    actor.choices = [];
    actor.choosing = false;
    if (actor.local) {
      ui.hideLevelUp();
      if (state.mode === 'levelup') state.mode = 'playing';
      state.fireTimer = Math.min(state.fireTimer, 0.15);
      state.invuln = Math.max(state.invuln, coopActive ? 3 : 0.35);
    } else {
      actor.invuln = Math.max(actor.invuln || 0, 3);
    }
  }
  if (actor.local) syncHud();
  return true;
}

function chooseUpgrade(id) {
  if (isClientView()) {
    // Клиент не считает прогресс сам: он лишь отправляет хосту id выбранной
    // карточки. После ответа хоста снапшот обновит pending/выборы/неуязвимость.
    if (!state.choosing || !state.choices.some((c) => c.id === id)) return;
    if (coopPickPending) return;
    coopPickPending = true;
    if (coop) coop.send({ t: 'pick', id });
    ui.hideLevelUp();
    return;
  }
  if (!state.choosing) return;
  if (applyActorChoice(localActor, id)) state.choices = localActor.choices;
}

function start() {
  if (isClientView()) return;
  for (const w of state.wolves) w.dispose(scene);
  state.wolves.length = 0;
  arrows.clear();
  orbs.clear();
  input.reset();
  progress.reset();
  clearShoroVisuals();
  shoro.reset();
  state.choices = [];
  state.choosing = false;
  coopPickPending = false;
  coopClientChoiceKey = '';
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
  state.collected = [0, 0, 0];
  hero.root.position.set(0, heightAt(0, 7), 7);
  hero.setAim(Math.PI);
  for (const actor of remoteActors.values()) resetRemoteActor(actor);
  state.mode = 'playing';
  ui.showTitle(false);
  ui.hideEnd();
  ui.hideLevelUp();
  ui.showPause(false);
  ui.showHUD(true);
  ui.setWave(1, RULES.waves.length);
  camera.position.copy(heroPos()).add(camOffset);
  for (const ev of flow.begin()) handleFlowEvent(ev);
  coopSnapAcc = 999; // хост отправит снапшот нового забега сразу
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
  if (isClientView()) return;
  if (state.choosing) return;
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
    if (isClientView()) return;
    if (state.mode === 'victory' || state.mode === 'defeat' || state.mode === 'paused') start();
  },
  onGesture: ensureAudio,
  onMusic: () => {
    ensureAudio();
    ui.setMusicEnabled(music.toggle());
  },
});

ui.bind({
  start: () => { ensureAudio(); if (isClientView()) return; start(); },
  pause: togglePause,
  resume: togglePause,
  restart: () => { ensureAudio(); if (isClientView()) return; start(); },
  music: () => {
    ensureAudio();
    ui.setMusicEnabled(music.toggle());
  },
  pick: chooseUpgrade,
});

// Клавиши 1–3 выбирают усиление на экране прокачки.
window.addEventListener('keydown', (e) => {
  if ((state.mode !== 'levelup' && !state.choosing) || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const idx = '123'.indexOf(e.key);
  if (idx >= 0 && state.choices[idx]) {
    e.preventDefault();
    chooseUpgrade(state.choices[idx].id);
  }
});

document.addEventListener('visibilitychange', () => {
  // В кооп-тесте хост не ставит общую игру на паузу при переключении вкладки;
  // клиент вообще не управляет паузой. Фоновая вкладка просто не рисует кадры.
  if (document.hidden && state.mode === 'playing' && !coop) togglePause();
});

function updatePlaying(dt) {
  updateShoro(dt);

  const actors = actorList();
  const heroPositions = [];

  for (const a of actors) {
    const prog = a.progress;
    const stats = prog.stats;
    const hp = a.api.root.position;

    // Неуязвимость, регенерация и здоровье — теперь у каждого героя свои.
    a.invuln = Math.max(0, (a.invuln || 0) - dt);
    if (stats.regen > 0 && a.health < stats.maxHealth) {
      a.health = Math.min(stats.maxHealth, a.health + stats.regen * dt);
    }

    // Выбирающий усиление герой стоит на месте (но мир и автострельба идут).
    let mv = a.input;
    if (a.choosing) mv = { x: 0, z: 0 };
    const moving = Math.hypot(mv.x, mv.z) > 0.08;
    const moveAngle = moving ? Math.atan2(mv.x, mv.z) : 0;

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

    // Автоцель у каждого героя своя: ближайший живой волк в радиусе его stats.range.
    let target = null;
    let bestD2 = stats.range * stats.range;
    for (const w of state.wolves) {
      if (!w.alive) continue;
      const dx = w.position.x - hp.x;
      const dz = w.position.z - hp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; target = w; }
    }
    a.target = target;

    if (target) {
      const wp = target.position;
      const t = Math.sqrt(bestD2) / Math.max(1, stats.arrowSpeed);
      const px = wp.x + target.vel.x * t * 0.9;
      const pz = wp.z + target.vel.z * t * 0.9;
      tmpAim.set(px, heightAt(px, pz) + 0.72, pz);
      a.api.setAim(Math.atan2(px - hp.x, pz - hp.z));
      if (a.local) {
        aimMarker.visible = true;
        aimMarker.position.set(wp.x, heightAt(wp.x, wp.z) + 0.08, wp.z);
        aimMarker.scale.setScalar(1 + Math.sin(flow.time * 7) * 0.08);
      }
    } else {
      if (a.local) aimMarker.visible = false;
      if (moving) a.api.setAim(moveAngle);
    }

    a.api.update(dt, moving, moveAngle);
    a.moving = moving;
    a.moveAngle = moveAngle;

    // Автострельба: у каждого героя свой таймер и свои характеристики
    // (урон, скорость стрелы, пробитие, кулдаун). Бафф шоро — по позиции копии.
    const inShoro = isShoroInRangeAt(hp);
    let fireTimer = a.fireTimer - dt * (inShoro ? RULES.shoro.fireRateMult : 1);
    if (target && fireTimer <= 0) {
      fireTimer = stats.cooldown;
      a.api.bowTip.getWorldPosition(tmpV);
      tmpV.y = Math.max(tmpV.y, heightAt(tmpV.x, tmpV.z) + 0.4);
      const origin = tmpV.clone();
      const targetPoint = tmpAim.clone();
      arrows.spawn(origin, targetPoint, {
        speed: stats.arrowSpeed,
        damage: stats.damage,
        pierce: stats.pierce,
      });
      state.shots += 1;
      a.api.fire();
      if (a.local) sfx.shoot();
      if (isNetHost() && coop.conns.size > 0) {
        coop.broadcast({ t: 'arrow',
          o: [+origin.x.toFixed(2), +origin.y.toFixed(2), +origin.z.toFixed(2)],
          p: [+targetPoint.x.toFixed(2), +targetPoint.y.toFixed(2), +targetPoint.z.toFixed(2)],
          sp: stats.arrowSpeed, dm: stats.damage, pr: stats.pierce });
      }
    }
    a.fireTimer = fireTimer;
    heroPositions.push({ x: hp.x, z: hp.z, slot: a.local ? 0 : a.slot, r: stats.pickupRadius });
  }

  // Волки охотятся на ближайшего героя и кусают именно его (lastBiteSlot).
  // Урон списывается с личного здоровья цели, если она не выбирает усиление
  // и у неё не идёт окно неуязвимости.
  const hp = heroPos();
  const ctx = {
    heroPos: hp,
    heroes: heroPositions,
    heightAt,
    obstacles: world.obstacles,
    wolves: state.wolves,
  };
  for (let i = state.wolves.length - 1; i >= 0; i--) {
    const w = state.wolves[i];
    const ev = w.update(dt, ctx);
    if (ev === 'hero') {
      const slot = Number.isInteger(w.lastBiteSlot) ? w.lastBiteSlot : 0;
      const victim = actorBySlot(slot);
      if (victim && !victim.choosing && victim.invuln <= 0) {
        victim.health = Math.max(0, victim.health - w.bitePower * victim.progress.stats.damageTaken);
        victim.invuln = RULES.hurtInvulnerability;
        if (victim.local) { hurtFlash(); sfx.bite(); }
      }
    }
    if (w.state === 'dead') {
      w.dispose(scene);
      state.wolves.splice(i, 1);
    }
  }

  arrows.update(dt, state.wolves, heightAt);

  // Если пал любой из героев — забег окончен для всех (простая тестовая логика).
  const fallen = actors.find((a) => a.health <= 0);
  if (fallen) {
    syncHud();
    endGame(false);
    return;
  }

  // Таймер облавы, новые волны и победа на рассвете — один на всю комнату.
  for (const ev of flow.update(dt, aliveCount())) {
    handleFlowEvent(ev);
    if (state.mode !== 'playing') { syncHud(); return; }
  }

  // Борсок летит к ближайшему герою и засчитывается его слоту. Радиус подбора
  // у каждого свой (r в heroPositions).
  orbs.update(dt, heroPositions, heightAt, progress.stats.pickupRadius, collectMuras);

  // У каждого героя своя очередь усилений. В соло это пауза (mode='levelup'),
  // в активном коопе — mode остаётся 'playing', а герой получает choosing=true.
  for (const a of actors) {
    if (a.progress.pending > 0 && !a.choosing) {
      if (a.local) beginLocalChoose();
      else beginRemoteChoose(a);
    }
  }

  syncHud();

  // Камера хоста/соло-игрока следует за локальным Жолчу.
  tmpV.copy(hp).add(camOffset);
  const k = 1 - Math.exp(-5 * dt);
  camera.position.lerp(tmpV, k);
  const minY = heightAt(camera.position.x, camera.position.z) + 3;
  if (camera.position.y < minY) camera.position.y = minY;
  camera.lookAt(hp.x, hp.y + 3.1, hp.z);
}

// ---------- КООП-ТЕСТ: снапшоты хоста и клиентский рендер ----------
// Формат намеренно компактный (массивы вместо повторяющихся ключей): 44 волка
// и до 180 борсоков летят при 12 Гц. Это тестовый срез, не продакшн-протокол.

function snapWolfRow(w) {
  const p = w.mesh.position;
  const r = w.mesh.rotation;
  return [
    w.id, w.isStrong ? 1 : 0,
    +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2),
    +r.x.toFixed(3), +r.y.toFixed(3), +r.z.toFixed(3),
    +w.material.opacity.toFixed(2),
    +w.hp.toFixed(1), w.maxHp, w.state, +w.dieT.toFixed(2),
    +w.flash.toFixed(2), +w.lunge.toFixed(2), +w.trotT.toFixed(2),
    +w.speed.toFixed(2), +w.bitePower.toFixed(2), +w.biteRange.toFixed(2),
    +w.hitRadius.toFixed(2), +w.scaleFactor.toFixed(2),
    +w.vel.x.toFixed(2), +w.vel.z.toFixed(2), +w.biteTimer.toFixed(2),
  ];
}

function captureCoopSnapshot() {
  coopSnapSeq += 1;
  const hp = heroPos();
  const heroes = [];
  const progs = [null, null, null];
  for (const a of actorList()) {
    const slot = a.local ? 0 : a.slot;
    const p = a.api.root.position;
    const prog = a.progress;
    const choices = a.choices || [];
    heroes.push([slot,
      +p.x.toFixed(3), +p.z.toFixed(3), +a.api.aimAngle.toFixed(3),
      a.moving ? 1 : 0, +a.moveAngle.toFixed(3),
      +a.health.toFixed(1), +(a.invuln || 0).toFixed(2), a.choosing ? 1 : 0, +a.fireTimer.toFixed(3)]);
    progs[slot] = [prog.level, prog.xp, prog.xpToNext, prog.pendingLevels.slice(),
      { ...prog.ranks }, { ...prog.stats }, choices.map((c) => c.id)];
  }
  const span = shoro.setupSpan;
  let shoroTime = 0;
  let shoroAuraVisible = false;
  if (shoro.state === 'entering') shoroTime = RULES.shoro.setupTime * (1 - shoro.remaining / span);
  else if (shoro.state === 'active') {
    shoroTime = RULES.shoro.setupTime;
    shoroAuraVisible = true;
  } else if (shoro.state === 'leaving') shoroTime = RULES.shoro.setupTime * (shoro.remaining / span);
  return {
    v: 2, seq: coopSnapSeq, mode: state.mode,
    flow: [flow.phase, flow.time, flow.waveIndex, flow.spawnTimer],
    pr: progs,
    st: {
      k: state.kills, m: state.muras, sk: state.strongKills,
      ws: state.waveSpawned, sh: state.shots, hi: state.hits,
      col: state.collected.slice(),
    },
    h: heroes,
    sh: [
      shoro.state, shoro.kind, shoro.timer, shoro.visitNumber,
      shoro.wave5Triggered ? 1 : 0, shoro.wave5Pending ? 1 : 0,
      shoroCenter.x, shoroCenter.z,
      grandma.root.position.x, grandma.root.position.z, shoroTime,
      shoroAuraVisible ? 1 : 0, isShoroInRangeAt(hp) ? 1 : 0,
      shoroObstacle ? [shoroObstacle.x, shoroObstacle.z, shoroObstacle.r] : null,
    ],
    w: state.wolves.map(snapWolfRow),
    o: [orbs.time, orbs.list.map((o) => [
      +o.x.toFixed(2), +o.z.toFixed(2), o.value, o.kind === 'kurut' ? 1 : 0,
      o.pull ? 1 : 0, +o.age.toFixed(2), +o.speed.toFixed(2), +o.seed.toFixed(2),
    ])],
  };
}

function coopSimTick(dt) {
  if (!isNetHost() || !coop || coop.conns.size === 0 || state.mode === 'title') return;
  coopSnapAcc += dt;
  if (coopSnapAcc < 1 / 12) return;
  coopSnapAcc = 0;
  try {
    const snap = captureCoopSnapshot();
    coopSnapBytes = JSON.stringify(snap).length;
    coop.broadcast({ t: 'snap', d: snap });
  } catch (err) {
    console.error('[coop] snapshot failed', err);
  }
}

function syncClientWolves(rows, prevRows) {
  const prevMap = new Map((prevRows || []).map((r) => [r[0], r]));
  const seen = new Set();
  for (const r of rows) {
    const [id, strong, x, y, z, rx, ry, rz, op, hp, mh, st, dieT, fl, lu, tt, sp, bp, br, hr, sf, vx, vz, bt] = r;
    seen.add(id);
    let w = clientWolfMap.get(id);
    if (!w) {
      w = new Wolf(scene, x, z, heightAt, { strong: !!strong, hp: mh, speed: sp });
      clientWolfMap.set(id, w);
      state.wolves.push(w);
    }
    w.isStrong = !!strong;
    w.scaleFactor = sf;
    w.mesh.scale.setScalar(sf);
    w.maxHp = mh;
    w.hp = hp;
    w.speed = sp;
    w.bitePower = bp;
    w.biteRange = br;
    w.hitRadius = hr;
    w.state = st;
    w.dieT = dieT;
    w.flash = fl;
    w.lunge = lu;
    w.trotT = tt;
    w.biteTimer = bt;
    w.vel.set(vx, 0, vz);
    w.netPrev = prevMap.get(id) || null;
    w.netNext = r;
    w.mesh.position.set(x, y, z);
    w.mesh.rotation.set(rx, ry, rz);
    w.material.opacity = op;
    const e = fl * 0.95;
    w.material.emissive.setRGB(e, e * 0.5, e * 0.28);
  }
  for (const [id, w] of [...clientWolfMap]) {
    if (seen.has(id)) continue;
    clientWolfMap.delete(id);
    const idx = state.wolves.indexOf(w);
    if (idx >= 0) state.wolves.splice(idx, 1);
    w.dispose(scene);
  }
}

function syncClientShoro(sh) {
  shoro.state = sh[0];
  shoro.kind = sh[1];
  shoro.timer = sh[2];
  shoro.visitNumber = sh[3];
  shoro.wave5Triggered = !!sh[4];
  shoro.wave5Pending = !!sh[5];
  shoroCenter.x = sh[6];
  shoroCenter.z = sh[7];
  const gx = sh[8];
  const gz = sh[9];
  const gt = sh[10];
  const aura = !!sh[11];
  const inside = !!sh[12];
  const obstacle = sh[13];
  if (shoro.visible) {
    grandma.root.position.set(gx, heightAt(gx, gz), gz);
    grandma.root.visible = true;
    grandma.setTime(gt);
  } else {
    grandma.root.visible = false;
  }
  if (aura) {
    shoroAura.place(shoroCenter.x, shoroCenter.z);
    shoroAura.update(flow.time, inside);
  } else {
    shoroAura.hide();
  }
  if (obstacle) {
    if (!shoroObstacle) {
      shoroObstacle = { x: obstacle[0], z: obstacle[1], r: obstacle[2] };
      world.obstacles.push(shoroObstacle);
    } else {
      shoroObstacle.x = obstacle[0];
      shoroObstacle.z = obstacle[1];
      shoroObstacle.r = obstacle[2];
    }
  } else if (shoroObstacle) {
    removeShoroObstacle();
  }
}

function applyCoopMode(prevMode, s) {
  const m = s.mode;
  if (m === 'playing') {
    if (prevMode !== 'playing') {
      ui.showTitle(false);
      ui.hideEnd();
      ui.hideLevelUp();
      ui.showPause(false);
      ui.showHUD(true);
    }
  } else if (m === 'title') {
    ui.showTitle(true);
    ui.showHUD(false);
    ui.hideEnd();
    ui.hideLevelUp();
    ui.showPause(false);
  } else if (m === 'levelup') {
    if (prevMode !== 'levelup') ui.showBanner('Хост выбирает усиление…', 1400);
  } else if (m === 'victory' || m === 'defeat') {
    if (prevMode !== 'victory' && prevMode !== 'defeat') {
      ui.showHUD(false);
      ui.hideLevelUp();
      ui.showPause(false);
      ui.showEnd(m === 'victory', {
        level: progress.level,
        kills: state.kills,
        time: flow.time,
        muras: state.muras,
      });
    }
  }
}

function applyCoopSnapshot(s) {
  if (!isClientView() || !s || s.v !== 2) return;
  if (s.seq <= coopLastSnapSeq) return;
  coopLastSnapSeq = s.seq;
  coopLastHostMsg = performance.now();
  const prevMode = state.mode;
  const recvNow = performance.now();
  const prevSnap = coopSnapLatest;
  coopSnapPrev = prevSnap || s;
  coopSnapLatest = s;
  s.recvTime = recvNow;
  // Новый забег хоста (мировое время ушло назад): не интерполируем через
  // границу двух разных забегов, начинаем буфер заново.
  if (prevSnap && s.flow[1] < prevSnap.flow[1] - 0.5) coopSnapPrev = s;

  state.mode = s.mode;
  flow.phase = s.flow[0];
  flow.time = s.flow[1];
  flow.waveIndex = s.flow[2];
  flow.spawnTimer = s.flow[3];

  // Клиент хранит только свою Progression (свой слот) — у остальных героев
  // свои билды, они считаются на хосте и в клиентский HUD не попадают.
  const meRow = s.h.find((r) => r[0] === localSlot) || null;
  if (meRow) {
    state.health = meRow[6];
    state.invuln = meRow[7];
    state.choosing = !!meRow[8];
    state.fireTimer = meRow[9] ?? state.fireTimer;
  }
  const meProg = s.pr[localSlot] || null;
  if (meProg) {
    progress.level = meProg[0];
    progress.xp = meProg[1];
    progress.xpToNext = meProg[2];
    progress.pendingLevels = meProg[3].slice();
    progress.ranks = { ...meProg[4] };
    progress.stats = { ...meProg[5] };
    state.choices = (meProg[6] || []).map((id) => upgradeById(id)).filter(Boolean);
  } else {
    state.choices = [];
  }

  state.kills = s.st.k;
  state.muras = s.st.m;
  state.strongKills = s.st.sk;
  state.waveSpawned = s.st.ws;
  state.shots = s.st.sh;
  state.hits = s.st.hi;
  state.collected = s.st.col.slice();
  state.target = null;

  // Герои: локальный — это наш `hero`, остальные — отдельные модели.
  const seen = new Set();
  for (const row of s.h) {
    const [slot, x, z, aim, moving, moveAngle] = row;
    seen.add(slot);
    const y = heightAt(x, z);
    if (slot === localSlot) {
      hero.root.position.set(x, y, z);
      hero.setAim(aim);
      hero.update(1 / 45, !!moving, moveAngle);
    } else {
      const a = ensureRemoteActor(slot);
      a.api.root.position.set(x, y, z);
      a.api.setAim(aim);
      a.api.update(1 / 45, !!moving, moveAngle);
      a.moving = !!moving;
      a.moveAngle = moveAngle;
    }
  }
  for (const [slot, a] of [...remoteActors]) {
    if (seen.has(slot)) continue;
    scene.remove(a.api.root);
    remoteActors.delete(slot);
  }
  state.shoroInRange = isShoroInRangeAt(heroPos());
  state.shoroInRange = state.shoroInRange && shoro.state === 'active';

  syncClientWolves(s.w, coopSnapPrev ? coopSnapPrev.w : null);
  orbs.time = s.o[0];
  orbs.list = s.o[1].map((o) => ({
    x: o[0], z: o[1], value: o[2], kind: o[3] ? 'kurut' : 'borsok',
    pull: !!o[4], age: o[5], speed: o[6], seed: o[7],
  }));
  orbs.render(heightAt);
  syncClientShoro(s.sh);

  syncHud();
  ui.setWave(flow.waveNumber, RULES.waves.length);
  if (s.flow[2] !== coopLastWaveIndex) {
    if (coopLastWaveIndex >= 0) ui.showBanner(RULES.waves[s.flow[2]].name, 1800);
    coopLastWaveIndex = s.flow[2];
  }
  applyCoopMode(prevMode, s);
  syncClientChoiceUI();
}

// Клиент показывает те же три карточки, что хост свернул для его слота.
// Пока ждём подтверждения выбора (coopPickPending), не открываем старые
// карточки повторно; после ответа хоста key изменится или choosing станет 0.
function syncClientChoiceUI() {
  if (!isClientView()) return;
  const choosing = !!(state.choosing && state.choices.length);
  if (choosing) {
    const key = (progress.pendingLevels[0] ?? progress.level) + '|' + state.choices.map((c) => c.id).join(',');
    if (coopPickPending) {
      if (key === coopClientChoiceKey) return;
      coopPickPending = false;
    }
    if (key !== coopClientChoiceKey) {
      coopClientChoiceKey = key;
      ui.showLevelUp(progress.pendingLevels[0] ?? progress.level, state.choices, progress.ranks);
    }
  } else if (coopClientChoiceKey || coopPickPending) {
    coopPickPending = false;
    coopClientChoiceKey = '';
    ui.hideLevelUp();
  }
}

function lerpNum(a, b, t) { return a + (b - a) * t; }

// Позиции героев и волков между двумя последними снапшотами. Вызывается
// каждый кадр из updateClientFrame; камера и модели получают плавные 60 fps
// вместо ступенек 12 Гц. Сами данные мира (опыт, здоровье, волны) уже взяты
// из последнего снапшота — интерполируется только отрисовка.
function applyClientInterpolation(w) {
  const a = coopSnapPrev;
  const b = coopSnapLatest;
  if (!a || !b) return;
  for (const rowB of b.h) {
    const rowA = a.h.find((r) => r[0] === rowB[0]) || rowB;
    const x = lerpNum(rowA[1], rowB[1], w);
    const z = lerpNum(rowA[2], rowB[2], w);
    const y = heightAt(x, z);
    if (rowB[0] === localSlot) {
      hero.root.position.set(x, y, z);
    } else {
      const actor = remoteActors.get(rowB[0]);
      if (actor) actor.api.root.position.set(x, y, z);
    }
  }
  for (const wolf of clientWolfMap.values()) {
    const rb = wolf.netNext;
    if (!rb) continue;
    const ra = wolf.netPrev || rb;
    wolf.mesh.position.set(lerpNum(ra[2], rb[2], w), lerpNum(ra[3], rb[3], w), lerpNum(ra[4], rb[4], w));
    wolf.mesh.rotation.set(lerpNum(ra[5], rb[5], w), lerpNum(ra[6], rb[6], w), lerpNum(ra[7], rb[7], w));
    wolf.material.opacity = lerpNum(ra[8], rb[8], w);
  }
}

function updateClientFrame(dt) {
  // Вектор движения — хосту 20 раз в секунду. Стрельба и прокачка остаются у хоста.
  coopInputAcc += dt;
  if (coopInputAcc >= 1 / 20) {
    coopInputAcc = 0;
    const mv = input.moveVec();
    if (coop) coop.send({ t: 'in', x: +mv.x.toFixed(3), z: +mv.z.toFixed(3), seq: ++coopInputSeq });
  }
  // Стрелы — только визуал: коллизии считает хост, здесь пустой список волков.
  arrows.update(dt, [], heightAt);
  if (coopSnapPrev && coopSnapLatest) {
    const tPrev = coopSnapPrev.recvTime || 0;
    const tLatest = coopSnapLatest.recvTime || 0;
    const renderAt = performance.now() - COOP_INTERP_DELAY_MS;
    let w = tLatest > tPrev ? (renderAt - tPrev) / (tLatest - tPrev) : 1;
    w = Math.max(0, Math.min(1, w));
    applyClientInterpolation(w);
    // Анимации (шаг, лук, лицо) обновляем на каждом кадре по последнему снапшоту.
    for (const row of coopSnapLatest.h) {
      const slot = row[0];
      const api = slot === localSlot ? hero : (remoteActors.get(slot) || {}).api;
      if (!api) continue;
      api.setAim(row[3]);
      api.update(dt, !!row[4], row[5]);
      if (slot !== localSlot) {
        const actor = remoteActors.get(slot);
        if (actor) { actor.moving = !!row[4]; actor.moveAngle = row[5]; }
      }
    }
    coopRenderX = hero.root.position.x;
    coopRenderZ = hero.root.position.z;
  }
  syncHud();

  // Камера клиента следует за его собственной копией Жолчу.
  const hp = hero.root.position;
  tmpV.copy(hp).add(camOffset);
  const k = 1 - Math.exp(-5 * dt);
  camera.position.lerp(tmpV, k);
  const minY = heightAt(camera.position.x, camera.position.z) + 3;
  if (camera.position.y < minY) camera.position.y = minY;
  camera.lookAt(hp.x, hp.y + 3.1, hp.z);

  if (coop && performance.now() - coopLastHostMsg > 6500) coop.loseHost();
}

let titleT = 0;
function updateTitleCamera(dt) {
  titleT += dt;
  camera.position.set(13 + Math.sin(titleT * 0.12) * 3, 25, 31);
  camera.lookAt(0, 2, 0);
}

// ---------- КООП-ТЕСТ: сеть, события и интерфейс ----------
function updateCoopUI() {
  const statusEl = document.getElementById('coop-status');
  const startBtn = document.getElementById('btn-start');
  const roster = document.getElementById('coop-roster');
  if (statusEl) {
    let status = '';
    if (coop) {
      switch (coop.role) {
        case 'boot': status = 'Кооп: подключаемся…'; break;
        case 'origin': status = `Кооп: ты оригинальный хост · ${coop.connectedCount}/3 · ${state.mode === 'playing' ? 'рейд идёт' : 'можно начинать'}`; break;
        case 'host': status = `Кооп: ты хост комнаты · ${coop.connectedCount}/3 · ${state.mode === 'playing' ? 'рейд идёт' : 'можно начинать'}`; break;
        case 'client': status = `Кооп: ты клиент, слот ${coop.slot} · ${state.mode === 'playing' ? 'в рейде' : 'ждём старта хоста'}`; break;
        case 'offline': status = 'Кооп: сеть недоступна — можно играть соло.'; break;
        case 'solo': status = coopNotice || 'Соло-режим'; break;
        default: break;
      }
    }
    if (statusEl.textContent !== status) statusEl.textContent = status;
  }
  if (startBtn) {
    const disabled = isClientView();
    if (startBtn.disabled !== disabled) startBtn.disabled = disabled;
  }
  if (roster) {
    const c = state.collected || [0, 0, 0];
    let show = false;
    let text = '';
    if (coop && (state.mode === 'playing' || state.mode === 'levelup' || state.mode === 'paused')) {
      if (coop.role === 'origin') {
        show = true;
        text = `КООП · оригинальный хост, слот 0 · ${coop.connectedCount}/3 · мурас: 0:${c[0] || 0} 1:${c[1] || 0} 2:${c[2] || 0}`;
      } else if (coop.role === 'host') {
        show = true;
        text = `КООП · хост, слот 0 · ${coop.connectedCount}/3 · мурас: 0:${c[0] || 0} 1:${c[1] || 0} 2:${c[2] || 0}`;
      } else if (coop.role === 'client') {
        show = true;
        text = `КООП · ты слот ${coop.slot} · мурас: 0:${c[0] || 0} 1:${c[1] || 0} 2:${c[2] || 0}`;
      } else if (coop.role === 'solo') {
        show = true;
        text = `СОЛО · отдельный забег · мурас: 0:${c[0] || 0}`;
      }
    }
    roster.classList.toggle('hidden', !show);
    if (show && roster.textContent !== text) roster.textContent = text;
  }
}

function startCoopTimers() {
  if (coopTimersStarted) return;
  coopTimersStarted = true;
  // Heartbeat идёт по таймеру, а не по requestAnimationFrame: фоновая вкладка
  // хоста не должна считаться мёртвой, пока жива. Мир в фоне просто замирает.
  setInterval(() => {
    if (coop && (coop.role === 'host' || coop.role === 'origin')) coop.broadcast({ t: 'hb' });
  }, 500);
  setInterval(() => {
    if (coop && coop.role === 'client' && performance.now() - coopLastHostMsg > 6500) coop.loseHost();
    updateCoopUI();
  }, 500);
}

function becomeLocalAfterHostLost() {
  if (!coop) return;
  // Клиент больше не смотрит чужой мир: удаляем чужих героев и визуальные
  // стрелы. Волки, борсоки, прогресс, таймеры уже лежат в локальных объектах
  // (их каждый снапшот обновлял applyCoopSnapshot), поэтому симуляция просто
  // продолжается в updatePlaying уже без хоста.
  // Личный счётчик «кто собрал» переносим из старого слота в локальный слот 0:
  // после отделения бывший клиент — уже самостоятельный хост.
  if (coopSnapPrev && coopSnapLatest) applyClientInterpolation(1);
  if (localSlot > 0) {
    const mine = state.collected[localSlot] || 0;
    state.collected = [mine, 0, 0];
  }
  localSlot = 0;
  clearRemoteActors();
  clientWolfMap.clear();
  arrows.clear();
  const wasChoosing = !!(state.choosing && state.choices.length);
  coopPickPending = false;
  coopClientChoiceKey = '';
  if (wasChoosing) {
    // Клиент выбирал усиление, когда пропал хост: теперь он Solo-хост, и
    // выбор снова становится локальной паузой с уже выданными карточками.
    state.mode = 'levelup';
    ui.showLevelUp(progress.pendingLevels[0] ?? progress.level, state.choices, progress.ranks);
  } else if (state.mode === 'levelup' || state.mode === 'paused') {
    state.mode = 'playing';
  }
  if (state.mode === 'playing') {
    ui.showTitle(false);
    ui.hideEnd();
    ui.hideLevelUp();
    ui.showPause(false);
    ui.showHUD(true);
  }
  state.target = null;
  aimMarker.visible = false;
  input.reset();
  coopNotice = 'Хост отключился — продолжаешь один';
  coopLastSnapSeq = -1;
  coopSnapPrev = null;
  coopSnapLatest = null;
  coopRenderX = 0;
  coopRenderZ = 0;
  ui.showBanner(coopNotice, 2400);
  syncHud();
  updateCoopUI();
  if (state.mode === 'title') start(); // хост исчез до старта — сразу соло
}

function onCoopEvent(ev) {
  switch (ev.type) {
    case 'role': {
      if (ev.role === 'client') {
        localSlot = ev.slot;
        coopLastHostMsg = performance.now();
        coopLastSnapSeq = -1;
        coopLastWaveIndex = 0;
        coopSnapPrev = null;
        coopSnapLatest = null;
        coopRenderX = 0;
        coopRenderZ = 0;
        coopPickPending = false;
        coopClientChoiceKey = '';
        coopNotice = '';
      } else if (ev.role === 'origin' || ev.role === 'host') {
        localSlot = 0;
        coopLastSnapSeq = -1;
        coopNotice = '';
        // Хост не ждёт кнопки и не собирает пати: сразу в бой. Оригинальный
        // хост вдобавок ведёт таблицу комнат; новый хост получил UUID от него.
        if (state.mode === 'title') start();
      } else if (ev.role === 'solo') {
        // Проиграл гонку за статический ID (или остался без комнаты) — сразу соло.
        coopNotice = 'Соло-режим';
        if (state.mode === 'title') start();
      } else if (ev.role === 'offline') {
        // Сеть недоступна: не держим игрока на титуле, запускаем соло.
        if (state.mode === 'title') start();
      }
      updateCoopUI();
      break;
    }
    case 'peer-join': {
      if (isNetHost()) {
        ensureRemoteActor(ev.slot, true);
        coopSnapAcc = 999;
      }
      updateCoopUI();
      break;
    }
    case 'peer-leave': {
      removeRemoteActor(ev.slot);
      updateCoopUI();
      break;
    }
    case 'message': {
      const m = ev.msg;
      if (!m || typeof m !== 'object') return;
      if (isNetHost()) {
        if (m.t === 'pick') {
          const a = remoteActors.get(ev.slot);
          if (a) {
            applyActorChoice(a, String(m.id));
            updateCoopUI();
          }
          return;
        }
        if (m.t === 'in') {
          const a = remoteActors.get(ev.slot);
          if (!a) return;
          const x = Number(m.x);
          const z = Number(m.z);
          const seq = Number(m.seq);
          if (Number.isFinite(seq)) {
            if (seq <= a.lastInputSeq) return;
            a.lastInputSeq = seq;
          }
          if (Number.isFinite(x) && Number.isFinite(z)) {
            a.input.x = Math.max(-1, Math.min(1, x));
            a.input.z = Math.max(-1, Math.min(1, z));
          }
        }
        return;
      }
      if (isClientView()) {
        coopLastHostMsg = performance.now();
        if (m.t === 'hb') return;
        if (m.t === 'snap') { applyCoopSnapshot(m.d); return; }
        if (m.t === 'arrow') {
          try {
            arrows.spawn(
              new THREE.Vector3(m.o[0], m.o[1], m.o[2]),
              new THREE.Vector3(m.p[0], m.p[1], m.p[2]),
              { speed: Number(m.sp) || RULES.hero.arrowSpeed, damage: Number(m.dm) || 1, pierce: Number(m.pr) || 0 }
            );
          } catch (err) {}
        }
      }
      break;
    }
    case 'host-lost': {
      becomeLocalAfterHostLost();
      break;
    }
  }
}

function startCoop() {
  if (!coop) {
    coop = new CoopNet({ originId: COOP_ORIGIN, maxPlayers: 3, onEvent: onCoopEvent });
  }
  if (coop.role === 'origin' || coop.role === 'host' || coop.role === 'client' || coop.role === 'boot') return;
  coopNotice = '';
  localSlot = 0;
  coopLastSnapSeq = -1;
  coopLastWaveIndex = 0;
  coopInputSeq = 0;
  coopPickPending = false;
  coopClientChoiceKey = '';
  coopSnapPrev = null;
  coopSnapLatest = null;
  startCoopTimers();
  coop.start();
  updateCoopUI();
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
    coopRole: coop ? coop.role : null,
    coopSlot: localSlot,
    coopSlots: coop ? coop.remoteSlots : [],
    collected: state.collected.slice(),
    coopSnapSeq,
    coopSnapBytes,
    coopRoom: coop ? coop.roomId : null,
    choosing: !!state.choosing,
    renderHeroX: +coopRenderX.toFixed(3),
    renderHeroZ: +coopRenderZ.toFixed(3),
  }),
  start: () => start(),
  startCoop: () => startCoop(),
  getActors: () => actorList().map((a) => ({
    slot: a.local ? 0 : a.slot,
    x: +a.api.root.position.x.toFixed(2),
    z: +a.api.root.position.z.toFixed(2),
    aim: +a.api.aimAngle.toFixed(2),
  })),
  getPlayers: () => actorList().map((a) => ({
    slot: a.local ? 0 : a.slot,
    level: a.progress.level,
    xp: +a.progress.xp.toFixed(1),
    upgrades: { ...a.progress.ranks },
    health: +a.health.toFixed(1),
    invuln: +(a.invuln || 0).toFixed(2),
    choosing: !!a.choosing,
    choices: (a.choices || []).map((c) => c.id),
    pending: a.progress.pending,
  })),
  spawnOrb: (x, z, value = 1, kind = 'borsok') => (
    orbs.spawn(Number(x), Number(z), Number(value) || 1, kind === 'kurut' ? 'kurut' : 'borsok')
  ),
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
    if (progress.pending > 0 && !state.choosing) beginLocalChoose();
    return progress.pending;
  },
  // Отладка: начислить опыт конкретному слоту (независимые билды).
  addXpTo: (slot, n) => {
    if (state.mode !== 'playing' && state.mode !== 'levelup') return 0;
    const a = actorBySlot(Number(slot) || 0);
    if (!a) return 0;
    a.progress.addXp(Number(n) || 0);
    if (a.progress.pending > 0 && !a.choosing) {
      if (a.local) beginLocalChoose();
      else beginRemoteChoose(a);
    }
    return a.progress.pending;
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
  if (state.mode === 'title') {
    updateTitleCamera(dt);
    hero.update(dt, false, 0);
  } else if (isClientView()) {
    // Клиент не считает волков и волны — он рисует снапшоты хоста.
    updateClientFrame(dt);
  } else if (state.mode === 'playing') {
    updatePlaying(dt);
  } else if (state.mode === 'paused' || state.mode === 'levelup') {
    camera.lookAt(heroPos().x, heroPos().y + 1.2, heroPos().z);
  }
  if (isNetHost()) coopSimTick(dt);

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

startCoopTimers();
updateCoopUI();

hero.root.position.set(0, heightAt(0, 7), 7);
hero.setAim(Math.PI);
if (AUTOSTART) start();
if (COOP_DISABLED) {
  if (state.mode === 'title') start();
} else {
  startCoop();
}
requestAnimationFrame(frame);

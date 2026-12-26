import * as THREE from '../vendor/three.module.js';
import { RULES, clamp } from './rules.js';

// ─────────────────────────────────────────────────────────────────────────────
// СМОГ — финальный босс после 5-й волны.
//
// Здесь две части:
//   • SmogFight — чистая логика (без DOM): фазы entering → fight → dying →
//     defeated, HP, орбита вокруг ближайшего героя, телеграфируемые круги
//     (зоны) и их удары. Проверяется Node-тестами.
//   • createSmogVisual(scene, heightAt) — визуал по мотивам присланного
//     «Дымового монстра»: 26 low-poly клубов дыма в хвосте, 10 щупалец,
//     горящие янтарные глаза, искры/пепел и контактная тень. Всё на
//     InstancedMesh/Points, без шейдерного режима и OrbitControls.
// ─────────────────────────────────────────────────────────────────────────────

export const SMOG_PHASES = Object.freeze(['idle', 'entering', 'fight', 'dying', 'defeated']);

export class SmogFight {
  constructor(rules = RULES, rng = Math.random) {
    this.rules = rules;
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.active = false;
    this.phase = 'idle';
    this.time = 0;
    this.phaseTime = 0;
    this.hp = 0;
    this.maxHp = 0;
    this.x = 0;
    this.z = 0;
    this.vx = 0;
    this.vz = 0;
    this.orbitDir = 1;
    this.orbitRadius = this.rules.boss.orbitRadius;
    this.players = 1;
    this.attackTimer = 0;
    this.attackIndex = 0;
    this.enraged = false;
    this.hitFlash = 0;
    this.nextZoneId = 1;
    this.zones = [];
    return this;
  }

  begin({ players = 1, heroX = 0, heroZ = 0 } = {}) {
    const b = this.rules.boss;
    this.reset();
    this.active = true;
    this.phase = 'entering';
    this.players = clamp(Math.round(Number(players) || 1), 1, 3);
    this.maxHp = Math.round(b.hp * (1 + b.hpPerExtraPlayer * (this.players - 1)));
    this.hp = this.maxHp;
    const maxR = this.rules.arenaRadius - 4;
    // Смог собирается в 16 м от героя (обычно с севера, за лагерем).
    let sx = heroX;
    let sz = heroZ - 16;
    if (Math.hypot(sx, sz) > maxR) {
      const hd = Math.hypot(heroX, heroZ) || 1;
      sx = heroX - (heroX / hd) * 16;
      sz = heroZ - (heroZ / hd) * 16;
      const sd = Math.hypot(sx, sz);
      if (sd > maxR) { sx *= maxR / sd; sz *= maxR / sd; }
    }
    this.x = sx;
    this.z = sz;
    this.orbitDir = this.rng() < 0.5 ? 1 : -1;
    this.orbitRadius = b.orbitRadius + (this.rng() - 0.5) * 1.2;
    this.attackTimer = b.firstAttackDelay;
    return this;
  }

  get targetable() {
    return this.active && this.phase === 'fight';
  }

  get hpFrac() {
    return this.maxHp > 0 ? this.hp / this.maxHp : 0;
  }

  get finished() {
    return this.phase === 'defeated';
  }

  // Возвращает события: ready | enrage | cast | strike | defeated.
  update(dt, heroes = []) {
    const events = [];
    if (!this.active || !(dt > 0)) return events;
    const b = this.rules.boss;
    this.time += dt;
    this.phaseTime += dt;
    this.hitFlash = Math.max(0, this.hitFlash - dt * 8);

    if (this.phase === 'entering') {
      this._move(dt, heroes, 0.6);
      if (this.phaseTime >= b.enterTime) {
        this.phase = 'fight';
        this.phaseTime = 0;
        this.attackTimer = b.firstAttackDelay;
        events.push({ type: 'ready' });
      }
      return events;
    }

    if (this.phase === 'fight') {
      this._move(dt, heroes, 1);
      if (!this.enraged && this.hp <= this.maxHp * b.enrageAt) {
        this.enraged = true;
        this.attackTimer = Math.min(this.attackTimer, 0.65);
        events.push({ type: 'enrage' });
      }
      this._updateZones(dt, events);
      this.attackTimer -= dt;
      if (this.attackTimer <= 0) {
        this._cast(heroes, events);
        this.attackTimer = this.enraged ? b.enrageAttackInterval : b.attackInterval;
      }
      return events;
    }

    if (this.phase === 'dying') {
      this.vx = 0;
      this.vz = 0;
      this._updateZones(dt, events);
      if (this.phaseTime >= b.dieTime) {
        this.phase = 'defeated';
        this.phaseTime = 0;
        this.active = false;
        this.zones.length = 0;
        events.push({ type: 'defeated' });
      }
      return events;
    }
    return events;
  }

  // Урон только в активной фазе боя. Возвращает true, когда босс «убит»
  // (перешёл в dying; окончательная победа — после dying-анимации).
  damage(amount) {
    if (!this.targetable) return false;
    const dmg = Number(amount);
    if (!(dmg > 0)) return false;
    this.hp = Math.max(0, this.hp - dmg);
    this.hitFlash = 1;
    if (this.hp <= 0) {
      this.phase = 'dying';
      this.phaseTime = 0;
      this.vx = 0;
      this.vz = 0;
      this.zones.length = 0;
      return true;
    }
    return false;
  }

  _move(dt, heroes, speedMult = 1) {
    const b = this.rules.boss;
    let target = null;
    let best = Infinity;
    for (const h of heroes || []) {
      const dx = h.x - this.x;
      const dz = h.z - this.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) { best = d2; target = h; }
    }
    if (!target) { this.vx = 0; this.vz = 0; return; }

    let dx = target.x - this.x;
    let dz = target.z - this.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    let fx = 0;
    let fz = 0;
    if (d > this.orbitRadius + 1.0) { fx += dx; fz += dz; }
    else if (d < this.orbitRadius - 1.6) { fx -= dx; fz -= dz; }
    // Тангенциальная составляющая — Смог медленно кружит вокруг героя.
    fx += -dz * this.orbitDir;
    fz += dx * this.orbitDir;
    const len = Math.hypot(fx, fz) || 1;
    const speed = (this.enraged ? b.enrageSpeed : b.moveSpeed) * speedMult;
    const vx = (fx / len) * speed;
    const vz = (fz / len) * speed;
    this.vx = vx;
    this.vz = vz;
    let nx = this.x + vx * dt;
    let nz = this.z + vz * dt;
    const maxR = this.rules.arenaRadius - 4;
    const nd = Math.hypot(nx, nz);
    if (nd > maxR) { nx *= maxR / nd; nz *= maxR / nd; }
    this.x = nx;
    this.z = nz;
  }

  _cast(heroes, events) {
    const b = this.rules.boss;
    const list = heroes && heroes.length ? heroes : [{ x: this.x, z: this.z }];
    let count = 0;
    for (const h of list) {
      this._addZone(h.x, h.z);
      count += 1;
      if (this.enraged) {
        // В ярости Смог бросает второй круг рядом с каждым героем.
        const a = this.rng() * Math.PI * 2;
        const r = 1.8 + this.rng() * 1.4;
        this._addZone(h.x + Math.cos(a) * r, h.z + Math.sin(a) * r);
        count += 1;
      }
    }
    this.attackIndex += 1;
    events.push({ type: 'cast', count });
  }

  _addZone(x, z) {
    const b = this.rules.boss;
    const maxR = this.rules.arenaRadius - 1.5;
    const d = Math.hypot(x, z);
    if (d > maxR) { x *= maxR / d; z *= maxR / d; }
    this.zones.push({
      id: this.nextZoneId++,
      x, z,
      r: b.zoneRadius * (this.enraged ? 1.12 : 1),
      delay: b.zoneDelay,
      age: 0,
      struck: false,
      life: 0,
    });
  }

  _updateZones(dt, events) {
    const b = this.rules.boss;
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.age += dt;
      if (!z.struck && z.age >= z.delay) {
        z.struck = true;
        z.life = b.zoneBurst;
        events.push({ type: 'strike', id: z.id, x: z.x, z: z.z, radius: z.r });
      } else if (z.struck) {
        z.life -= dt;
        if (z.life <= 0) this.zones.splice(i, 1);
      }
    }
  }

  serialize() {
    return {
      p: this.phase,
      a: this.active ? 1 : 0,
      t: +this.time.toFixed(3),
      pt: +this.phaseTime.toFixed(3),
      hp: +this.hp.toFixed(2),
      mh: this.maxHp,
      x: +this.x.toFixed(3),
      z: +this.z.toFixed(3),
      vx: +this.vx.toFixed(3),
      vz: +this.vz.toFixed(3),
      od: this.orbitDir,
      or: +this.orbitRadius.toFixed(2),
      en: this.enraged ? 1 : 0,
      at: +this.attackTimer.toFixed(3),
      ai: this.attackIndex,
      pl: this.players,
      nz: this.nextZoneId,
      hf: +this.hitFlash.toFixed(2),
      zs: this.zones.map((z) => [z.id, +z.x.toFixed(2), +z.z.toFixed(2), +z.r.toFixed(2),
        +z.delay.toFixed(2), +z.age.toFixed(3), z.struck ? 1 : 0, +z.life.toFixed(3)]),
    };
  }

  applySnapshot(s) {
    if (!s || !s.a || s.p === 'idle' || s.p === 'defeated') {
      this.reset();
      return;
    }
    this.active = true;
    this.phase = s.p;
    this.time = s.t || 0;
    this.phaseTime = s.pt || 0;
    this.hp = s.hp || 0;
    this.maxHp = s.mh || 0;
    this.x = s.x || 0;
    this.z = s.z || 0;
    this.vx = s.vx || 0;
    this.vz = s.vz || 0;
    this.orbitDir = s.od || 1;
    this.orbitRadius = s.or || this.rules.boss.orbitRadius;
    this.enraged = !!s.en;
    this.attackTimer = s.at || 0;
    this.attackIndex = s.ai || 0;
    this.players = s.pl || 1;
    this.nextZoneId = s.nz || 1;
    this.hitFlash = s.hf || 0;
    this.zones = (s.zs || []).map((a) => ({
      id: a[0], x: a[1], z: a[2], r: a[3], delay: a[4], age: a[5],
      struck: !!a[6], life: a[7],
    }));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Визуал Смога.
// ─────────────────────────────────────────────────────────────────────────────

const BODY_N = 26;
const TENDRIL_N = 10;
const EMBER_N = 140;
const HIST_STEP = 10;       // каждый 10-й кадр истории = ~0.5 м при 3 м/с
const HIST_MAX = 300;
const SMOKE_SCALE = 1.35;

function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

function makeGlowTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 32; c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,240,200,0.95)');
  g.addColorStop(0.7, 'rgba(255,160,80,0.35)');
  g.addColorStop(1, 'rgba(255,120,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

function makeShadowTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(9, 12, 18, 0.72)');
  g.addColorStop(0.55, 'rgba(9, 12, 18, 0.30)');
  g.addColorStop(1, 'rgba(9, 12, 18, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function createSmogVisual(scene, heightAt) {
  const group = new THREE.Group();
  group.name = 'SmogBoss';
  group.visible = false;
  scene.add(group);

  const dummy = new THREE.Object3D();
  const history = [];
  let lastX = null;
  let lastZ = null;
  let time = 0;
  let hoverY = 3.2;

  // ── Тело: 26 низкополигональных клубов дыма в хвосте (один InstancedMesh) ──
  const bodyGeo = new THREE.IcosahedronGeometry(1, 0);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.94, metalness: 0.05, flatShading: true,
    transparent: true, opacity: 0.86, depthWrite: false,
    emissive: 0x000000, emissiveIntensity: 0,
  });
  const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, BODY_N);
  bodyMesh.name = 'SmogBody';
  bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bodyMesh.frustumCulled = false;
  bodyMesh.renderOrder = 2;
  {
    const cHead = new THREE.Color(0x1a202e);
    const cMid = new THREE.Color(0x343e57);
    const cTail = new THREE.Color(0x69738f);
    const tmp = new THREE.Color();
    for (let i = 0; i < BODY_N; i++) {
      const t = i / (BODY_N - 1);
      tmp.copy(cHead).lerp(cMid, Math.min(1, t * 1.5)).lerp(cTail, t * t * 0.62);
      bodyMesh.setColorAt(i, tmp);
    }
    if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  }
  group.add(bodyMesh);

  // ── Щупальца дыма: 10 додекаэдров, кружат у хвоста ──
  const tendrilGeo = new THREE.DodecahedronGeometry(0.36, 0);
  const tendrilMat = new THREE.MeshStandardMaterial({
    color: 0x1b2233, roughness: 0.97, metalness: 0.02, flatShading: true,
    transparent: true, opacity: 0.8, depthWrite: false,
  });
  const tendrilMesh = new THREE.InstancedMesh(tendrilGeo, tendrilMat, TENDRIL_N);
  tendrilMesh.name = 'SmogTendrils';
  tendrilMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  tendrilMesh.frustumCulled = false;
  tendrilMesh.renderOrder = 2;
  group.add(tendrilMesh);

  // ── Глаза: два янтарных октаэдра, светлые ядра и тёплый PointLight ──
  const eyes = new THREE.Group();
  eyes.scale.setScalar(SMOKE_SCALE);
  const eyeGeo = new THREE.OctahedronGeometry(0.18, 1);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, toneMapped: false, fog: false });
  const coreGeo = new THREE.SphereGeometry(0.09, 8, 8);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, toneMapped: false, fog: false });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(s * 0.34, 0.15, 0.96);
    eye.scale.set(1.25, 0.72, 0.85);
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(s * 0.34, 0.15, 1.05);
    eyes.add(eye, core);
  }
  const eyeLight = new THREE.PointLight(0xff5a18, 18, 15, 2);
  eyeLight.position.set(0, 0.15, 1.3);
  eyes.add(eyeLight);
  group.add(eyes);

  // ── Искры и пепел: 140 точек, additive ──
  const emberPos = new Float32Array(EMBER_N * 3);
  const emberVel = new Float32Array(EMBER_N * 3);
  const emberLife = new Float32Array(EMBER_N);
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
  const glowTex = makeGlowTexture();
  const emberMat = new THREE.PointsMaterial({
    color: 0xff8a3a, size: 0.25, map: glowTex || null,
    transparent: true, opacity: 0.95, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false,
  });
  const embers = new THREE.Points(emberGeo, emberMat);
  embers.name = 'SmogEmbers';
  embers.frustumCulled = false;
  embers.renderOrder = 4;
  group.add(embers);

  // ── Контактная тень под хвостом ──
  const shadowTex = makeShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex || null, color: shadowTex ? 0xffffff : 0x000000,
    transparent: true, opacity: 0.38, depthWrite: false, fog: false,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 11.2), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1;
  group.add(shadow);

  // ── Круги-телеграфы атак (пул на создание/удаление по id зоны) ──
  const ringGeo = new THREE.RingGeometry(0.84, 1, 40);
  const discGeo = new THREE.CircleGeometry(1, 36);
  const burstGeo = new THREE.IcosahedronGeometry(1, 1);
  const zoneViews = new Map();

  function removeZoneView(id) {
    const v = zoneViews.get(id);
    if (!v) return;
    group.remove(v.group);
    v.ringMat.dispose();
    v.discMat.dispose();
    v.burstMat.dispose();
    zoneViews.delete(id);
  }

  function clearZoneViews() {
    for (const id of [...zoneViews.keys()]) removeZoneView(id);
  }

  function createZoneView(z) {
    const g = new THREE.Group();
    g.position.set(z.x, heightAt(z.x, z.z) + 0.07, z.z);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffa24d, transparent: true, opacity: 0.8, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false, fog: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 3;
    const discMat = new THREE.MeshBasicMaterial({
      color: 0xff6a2a, transparent: true, opacity: 0.14, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false, fog: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.005;
    disc.renderOrder = 2;
    const burstMat = new THREE.MeshStandardMaterial({
      color: 0x4b4058, roughness: 1, metalness: 0, flatShading: true,
      transparent: true, opacity: 0, depthWrite: false,
    });
    const burst = new THREE.Mesh(burstGeo, burstMat);
    burst.visible = false;
    burst.renderOrder = 4;
    g.add(disc, ring, burst);
    group.add(g);
    return { group: g, ring, disc, burst, ringMat, discMat, burstMat };
  }

  function resetTrail(x, z, dirX, dirZ) {
    history.length = 0;
    const dl = Math.hypot(dirX, dirZ);
    if (dl > 0.001) { dirX /= dl; dirZ /= dl; } else { dirX = 0; dirZ = 1; }
    // Начальный хвост тянется назад по направлению движения, пока не
    // накопилась история реальных позиций.
    for (let i = 0; i < HIST_MAX; i++) {
      const back = i * 0.5;
      history.push({
        x: x - dirX * back + Math.sin(i * 0.39) * 0.12,
        z: z - dirZ * back + Math.cos(i * 0.31) * 0.12,
      });
    }
    lastX = x;
    lastZ = z;
  }

  function resetEmber(i) {
    const useHistory = history.length > 0;
    const idx = useHistory ? Math.floor(Math.random() * Math.min(60, history.length)) : 0;
    const base = useHistory ? history[idx] : { x: lastX || 0, z: lastZ || 0 };
    const baseY = heightAt(base.x, base.z) + hoverY;
    emberPos[i * 3] = base.x + (Math.random() - 0.5) * 2.8;
    emberPos[i * 3 + 1] = baseY + (Math.random() - 0.5) * 2.0;
    emberPos[i * 3 + 2] = base.z + (Math.random() - 0.5) * 2.8;
    emberVel[i * 3] = (Math.random() - 0.5) * 1.0;
    emberVel[i * 3 + 1] = 0.75 + Math.random() * 1.5;
    emberVel[i * 3 + 2] = (Math.random() - 0.5) * 1.0;
    emberLife[i] = 0.8 + Math.random() * 0.9;
  }

  function hide() {
    group.visible = false;
    clearZoneViews();
    history.length = 0;
    lastX = null;
    lastZ = null;
    bodyMat.opacity = 0.86;
    tendrilMat.opacity = 0.8;
    emberMat.opacity = 0.95;
  }

  function update(dt, fight, cameraPos) {
    if (!fight || fight.phase === 'idle' || fight.phase === 'defeated') {
      if (group.visible) hide();
      return;
    }
    time += dt;
    if (!group.visible) group.visible = true;
    if (history.length === 0) resetTrail(fight.x, fight.z, fight.vx, fight.vz);

    // ── Фаза/масштаб ──
    let scaleMul = 1;
    let eyeScale = 1;
    let eyeVisible = true;
    let shadowMul = 1;
    const b = RULES.boss;
    if (fight.phase === 'entering') {
      const p = clamp((fight.phaseTime || 0) / b.enterTime, 0, 1);
      const e = easeOutCubic(p);
      scaleMul = 0.24 + 0.76 * e;
      eyeScale = clamp((p - 0.38) / 0.62, 0, 1);
      eyeVisible = eyeScale > 0.02;
      shadowMul = 0.3 + 0.7 * e;
    } else if (fight.phase === 'dying') {
      const p = clamp((fight.phaseTime || 0) / b.dieTime, 0, 1);
      const e = easeOutCubic(p);
      scaleMul = Math.max(0.05, 1 - e);
      eyeScale = clamp(1 - p * 3.2, 0, 1);
      eyeVisible = eyeScale > 0.02;
      shadowMul = Math.max(0, 1 - p * 1.4);
    } else {
      scaleMul = 1 + Math.sin(time * 3.2) * 0.018;
    }

    // ── История хвоста ──
    if (lastX === null || Math.hypot(fight.x - lastX, fight.z - lastZ) > 0.02) {
      history.unshift({ x: fight.x, z: fight.z });
      if (history.length > HIST_MAX) history.pop();
      lastX = fight.x;
      lastZ = fight.z;
    }

    // Высота головы над землёй: входит из тумана, затем парит.
    const groundHead = heightAt(fight.x, fight.z);
    let hover = 3.25 + Math.sin(time * 1.7) * 0.38;
    if (fight.phase === 'entering') {
      const p = clamp((fight.phaseTime || 0) / b.enterTime, 0, 1);
      hover = 0.7 + 2.55 * easeOutCubic(p);
    }
    hoverY = hover;
    const headY = groundHead + hover;

    // ── 26 клубов дыма ──
    const spin = fight.phase === 'dying' ? time * 2.2 : 0;
    for (let i = 0; i < BODY_N; i++) {
      const t = i / (BODY_N - 1);
      const idx = Math.min(history.length - 1, i * HIST_STEP);
      const hp = history[idx] || history[history.length - 1];
      const phase = i * 0.62;
      const jitter = (0.10 + t * 0.42) * scaleMul;
      const baseR = (1 - t * 0.72) * (1.15 + Math.sin(t * Math.PI) * 0.25) * SMOKE_SCALE;
      const px = hp.x + Math.sin(time * 2.1 + phase) * jitter;
      const py = heightAt(hp.x, hp.z) + hover - t * 0.22 + Math.sin(time * 2.6 + phase * 1.3) * jitter * 0.7;
      const pz = hp.z + Math.cos(time * 1.9 + phase * 0.8) * jitter;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(time * 0.27 + phase, time * 0.34 + phase * 0.7, spin + time * 0.16 + phase * 0.4);
      const pulse = 1 + Math.sin(time * 4.2 + phase) * 0.065;
      dummy.scale.setScalar(Math.max(0.03, baseR * scaleMul * pulse));
      dummy.updateMatrix();
      bodyMesh.setMatrixAt(i, dummy.matrix);
    }
    bodyMesh.instanceMatrix.needsUpdate = true;
    bodyMat.opacity = 0.86 * (fight.phase === 'dying'
      ? Math.max(0.1, 1 - clamp((fight.phaseTime || 0) / b.dieTime, 0, 1) * 0.82)
      : 1);
    const hf = fight.hitFlash || 0;
    // Короткая тёплая вспышка от стрелы; намеренно слабая, чтобы силуэт
    // дымового облака не выцветал в бежевый при частых попаданиях.
    bodyMat.emissive.setRGB(hf * 0.06, hf * 0.025, hf * 0.012);
    bodyMat.emissiveIntensity = 1;

    // ── 10 щупалец ──
    for (let i = 0; i < TENDRIL_N; i++) {
      const idx = Math.min(history.length - 1, 4 + i * 8);
      const h = history[idx] || history[history.length - 1];
      const angle = time * (1.05 + (i % 3) * 0.18) + i * 2.2;
      const radius = (1.45 + (i % 4) * 0.34) * scaleMul;
      const px = h.x + Math.cos(angle) * radius;
      const pz = h.z + Math.sin(angle) * radius;
      const py = heightAt(h.x, h.z) + hover - 0.15 + Math.sin(time * 2.0 + i * 1.3) * 0.42;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(time * 1.3 + i, time * 0.9 + i * 0.7, time * 0.6);
      dummy.scale.setScalar(Math.max(0.02, scaleMul * (0.9 + (i % 3) * 0.22)));
      dummy.updateMatrix();
      tendrilMesh.setMatrixAt(i, dummy.matrix);
    }
    tendrilMesh.instanceMatrix.needsUpdate = true;
    tendrilMat.opacity = 0.8 * (fight.phase === 'dying'
      ? Math.max(0.05, 1 - clamp((fight.phaseTime || 0) / b.dieTime, 0, 1) * 0.9)
      : 1);

    // ── Глаза смотрят на камеру: так они читаются с любой стороны ──
    eyes.visible = eyeVisible;
    if (eyeVisible) {
      eyes.position.set(fight.x, headY + 0.18, fight.z);
      if (cameraPos) eyes.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
      eyes.scale.setScalar(SMOKE_SCALE * eyeScale);
      const en = fight.enraged && fight.phase === 'fight';
      eyeMat.color.setHex(en ? 0xff3b0a : 0xff6a1a);
      coreMat.color.setHex(en ? 0xffe0a0 : 0xfff3c4);
      eyeLight.color.setHex(en ? 0xff3b0a : 0xff5a18);
      eyeLight.intensity = (en ? 26 : 18) * eyeScale * (0.88 + Math.sin(time * 8.3) * 0.12);
    }

    // ── Искры/пепел ──
    const dying = fight.phase === 'dying';
    for (let i = 0; i < EMBER_N; i++) {
      emberLife[i] -= dt;
      if (emberLife[i] <= 0) {
        resetEmber(i);
        if (dying) emberLife[i] *= 0.55;
      } else {
        emberPos[i * 3] += emberVel[i * 3] * dt;
        emberPos[i * 3 + 1] += emberVel[i * 3 + 1] * dt * (dying ? 1.7 : 1);
        emberPos[i * 3 + 2] += emberVel[i * 3 + 2] * dt;
      }
    }
    emberGeo.attributes.position.needsUpdate = true;
    emberMat.opacity = (fight.phase === 'entering' ? 0.62 : 0.95) * (dying ? Math.max(0.15, 1 - clamp((fight.phaseTime || 0) / b.dieTime, 0, 1)) : 1);

    // ── Тень под серединой хвоста ──
    const mid = history[Math.min(history.length - 1, 55)] || history[0];
    shadow.position.set(mid.x, heightAt(mid.x, mid.z) + 0.055, mid.z);
    shadowMat.opacity = 0.38 * shadowMul * (0.7 + 0.3 * scaleMul);
    shadow.visible = shadowMul > 0.02;

    // ── Круги атак ──
    const seen = new Set();
    for (const z of fight.zones || []) {
      seen.add(z.id);
      let v = zoneViews.get(z.id);
      if (!v) { v = createZoneView(z); zoneViews.set(z.id, v); }
      v.group.position.set(z.x, heightAt(z.x, z.z) + 0.07, z.z);
      if (!z.struck) {
        const p = clamp(z.age / z.delay, 0, 1);
        v.ring.visible = true;
        v.disc.visible = true;
        v.burst.visible = false;
        v.ring.scale.setScalar(z.r * (0.9 + 0.1 * p));
        v.disc.scale.setScalar(z.r * (0.86 + 0.14 * p));
        v.ringMat.color.setHex(0xffa24d);
        v.ringMat.opacity = 0.52 + 0.35 * p + Math.sin(time * 9 + z.id) * 0.08;
        v.discMat.color.setHex(0xff6a2a);
        v.discMat.opacity = 0.10 + 0.15 * p;
      } else {
        const p = 1 - clamp((z.life || 0) / b.zoneBurst, 0, 1);
        v.ring.visible = p < 0.98;
        v.disc.visible = p < 0.98;
        v.ring.scale.setScalar(z.r * (1 + 0.18 * p));
        v.disc.scale.setScalar(z.r * (1 + 0.10 * p));
        v.ringMat.color.setHex(0xffd7a0);
        v.ringMat.opacity = Math.max(0, 1 - p) * 0.95;
        v.discMat.color.setHex(0xff7a2c);
        v.discMat.opacity = Math.max(0, 1 - p) * 0.42;
        v.burst.visible = p < 0.98;
        v.burst.position.y = 0.45 + p * 1.5;
        v.burst.rotation.set(time * 0.6 + z.id, time * 0.9 + z.id * 0.4, p * 1.4);
        v.burst.scale.setScalar(Math.max(0.05, z.r * (0.38 + 0.82 * p)));
        v.burstMat.opacity = Math.max(0, 1 - p) * 0.62;
      }
    }
    for (const id of [...zoneViews.keys()]) {
      if (!seen.has(id)) removeZoneView(id);
    }
  }

  return { group, update, hide, history };
}

import * as THREE from '../vendor/three.module.js';
import { RULES } from './rules.js';
import { lerpAngle } from './hero.js';

// Низкополигональный волк для большой стаи: вся фигура — один меш с
// vertex-цветами и общей геометрией на окрас. На 40+ волков это один
// draw call на волка вместо двух десятков, как было у составной модели.
const TINTS = [
  { body: 0x6e6a66, belly: 0x8d867c, dark: 0x4a4642 },
  { body: 0x77685a, belly: 0x97887a, dark: 0x51463c },
  { body: 0x5f626e, belly: 0x828592, dark: 0x40434e },
  // Сильный волк: крупнее, темнее и злее; с него падает курут.
  { body: 0x4a3b33, belly: 0x6e5947, dark: 0x2b221e },
];
const EYE = 0xd8a03c;

const geometryCache = [];

function buildWolfGeometry(tint) {
  const parts = [];
  const add = (geo, color, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const g = geo.toNonIndexed();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1)
    );
    g.applyMatrix4(m);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
    geo.dispose();
  };

  // Корпус, грудь, круп.
  add(new THREE.BoxGeometry(0.5, 0.46, 1.15), tint.body, 0, 0.72, 0);
  add(new THREE.BoxGeometry(0.44, 0.4, 0.4), tint.belly, 0, 0.66, 0.45);
  add(new THREE.BoxGeometry(0.42, 0.36, 0.35), tint.dark, 0, 0.76, -0.5);

  // Голова: череп, морда, нос, уши, янтарные глаза.
  add(new THREE.BoxGeometry(0.34, 0.3, 0.36), tint.body, 0, 0.92, 0.68);
  add(new THREE.BoxGeometry(0.2, 0.17, 0.3), tint.belly, 0, 0.86, 0.98);
  add(new THREE.BoxGeometry(0.09, 0.08, 0.07), tint.dark, 0, 0.88, 1.14);
  for (const s of [-1, 1]) {
    add(new THREE.ConeGeometry(0.07, 0.17, 4), tint.dark, s * 0.12, 1.14, 0.64, 0, 0, -s * 0.15);
    add(new THREE.BoxGeometry(0.035, 0.035, 0.02), EYE, s * 0.09, 0.95, 0.865);
    // Лапы и тёмные лапы-ступни.
    add(new THREE.BoxGeometry(0.12, 0.5, 0.14), tint.body, s * 0.18, 0.37, 0.42);
    add(new THREE.BoxGeometry(0.12, 0.5, 0.14), tint.body, s * 0.18, 0.37, -0.45);
    add(new THREE.BoxGeometry(0.13, 0.1, 0.18), tint.dark, s * 0.18, 0.07, 0.45);
    add(new THREE.BoxGeometry(0.13, 0.1, 0.18), tint.dark, s * 0.18, 0.07, -0.42);
  }

  // Хвост трубой.
  add(new THREE.ConeGeometry(0.1, 0.6, 5), tint.dark, 0, 0.82, -0.78, Math.PI / 2 + 0.5, 0, 0);

  let total = 0;
  for (const p of parts) total += p.attributes.position.count;
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  let offset = 0;
  for (const p of parts) {
    positions.set(p.attributes.position.array, offset * 3);
    normals.set(p.attributes.normal.array, offset * 3);
    colors.set(p.attributes.color.array, offset * 3);
    offset += p.attributes.position.count;
    p.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function getWolfGeometry(tintIndex) {
  if (!geometryCache[tintIndex]) geometryCache[tintIndex] = buildWolfGeometry(TINTS[tintIndex]);
  return geometryCache[tintIndex];
}

let wolfId = 0;

export class Wolf {
  constructor(scene, x, z, heightAt, opts = {}) {
    this.id = wolfId++;
    this.isStrong = !!opts.strong;
    const strong = RULES.strongWolf;
    this.scaleFactor = this.isStrong ? strong.scale : 1;
    this.maxHp = Math.ceil((opts.hp ?? 2) * (this.isStrong ? strong.hpMult : 1));
    this.hp = this.maxHp;
    let baseSpeed = opts.speed ?? RULES.waves[0].speed;
    if (this.isStrong) baseSpeed *= strong.speedMult;
    this.speed = baseSpeed + (Math.random() * 2 - 1) * RULES.wolfSpeedJitter;
    // Сильный кусает больнее и достаёт чуть дальше; стрелы по нему попадают
    // в увеличенный радиус, чтобы попадание совпадало с большой моделью.
    this.bitePower = RULES.wolfBiteHero * (this.isStrong ? strong.biteMult : 1);
    this.biteRange = RULES.wolfBiteRange * (this.isStrong ? 1.12 : 1);
    this.hitRadius = 0.85 * this.scaleFactor;
    this.state = 'run';
    // Разный начальный таймер, чтобы стая не кусала строго одновременно.
    this.biteTimer = Math.random() * 0.45;
    this.flash = 0;
    this.dieT = 0;
    this.trotT = Math.random() * 10;
    this.vel = new THREE.Vector3();
    this.lunge = 0;

    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 1, transparent: true,
    });
    const tint = this.isStrong ? TINTS.length - 1 : this.id % (TINTS.length - 1);
    this.mesh = new THREE.Mesh(getWolfGeometry(tint), this.material);
    this.mesh.scale.setScalar(this.scaleFactor);
    this.mesh.rotation.order = 'YXZ';
    this.mesh.position.set(x, heightAt(x, z), z);
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  get alive() {
    return this.state !== 'dying' && this.state !== 'dead';
  }

  get position() {
    return this.mesh.position;
  }

  hit(damage) {
    if (!this.alive) return false;
    this.hp -= damage;
    this.flash = 1;
    if (this.hp <= 0) {
      this.state = 'dying';
      this.dieT = 0;
      return true;
    }
    return false;
  }

  // Волк охотится на ближайшего героя. В одиночной игре ctx.heroPos —
  // единственная позиция; в кооп-тесте ctx.heroes — массив {x,z} всех тел.
  // Возвращает 'hero' в момент укуса.
  update(dt, ctx) {
    const { heightAt, obstacles, wolves } = ctx;
    const p = this.mesh.position;

    if (this.state === 'dying') {
      this.dieT += dt;
      const t = Math.min(1, this.dieT / 0.75);
      this.mesh.rotation.z = (Math.PI / 2) * t * t;
      p.y = heightAt(p.x, p.z) - t * 0.5;
      this.material.opacity = 1 - t;
      if (t >= 1) this.state = 'dead';
      return null;
    }
    if (this.state === 'dead') return null;

    let target = ctx.heroPos;
    if (Array.isArray(ctx.heroes) && ctx.heroes.length) {
      let best = Infinity;
      for (const h of ctx.heroes) {
        if (!h) continue;
        const tx = h.x - p.x;
        const tz = h.z - p.z;
        const d2 = tx * tx + tz * tz;
        if (d2 < best) { best = d2; target = h; }
      }
    }
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const dist = Math.hypot(dx, dz);

    this.biteTimer = Math.max(0, this.biteTimer - dt);
    this.lunge = Math.max(0, this.lunge - dt * 4);
    let event = null;

    if (dist > this.biteRange) {
      let vx = (dx / dist) * this.speed;
      let vz = (dz / dist) * this.speed;
      // Обход юрт: выталкивание от центра препятствия.
      for (const o of obstacles) {
        const ox = p.x - o.x;
        const oz = p.z - o.z;
        const od = Math.hypot(ox, oz);
        if (od < o.r + 0.8 && od > 0.001) {
          const push = (o.r + 0.8 - od) * 6;
          vx += (ox / od) * push;
          vz += (oz / od) * push;
        }
      }
      // Расталкивание стаи, чтобы не слипалась в одну точку.
      for (const w of wolves) {
        if (w === this || !w.alive) continue;
        const sx = p.x - w.position.x;
        const sz = p.z - w.position.z;
        const sd2 = sx * sx + sz * sz;
        if (sd2 < RULES.wolfSeparation * RULES.wolfSeparation && sd2 > 0.0001) {
          const sd = Math.sqrt(sd2);
          const push = (RULES.wolfSeparation - sd) * 4;
          vx += (sx / sd) * push;
          vz += (sz / sd) * push;
        }
      }
      this.vel.set(vx, 0, vz);
      p.x += vx * dt;
      p.z += vz * dt;
      this.trotT += dt * 10;
    } else {
      this.vel.set(0, 0, 0);
      if (this.biteTimer <= 0) {
        this.biteTimer = RULES.wolfBiteCooldown;
        this.lunge = 1;
        event = 'hero';
        // Какой именно слот укушен: хост применяет урон к здоровью этого героя.
        this.lastBiteSlot = Number.isInteger(target && target.slot) ? target.slot : 0;
      }
    }

    // Бег: лёгкий подскок и покачивание всего корпуса (модель — один меш).
    const moving = this.vel.lengthSq() > 0.1;
    const lift = (moving ? Math.abs(Math.sin(this.trotT)) * 0.07 : 0) + this.lunge * 0.2;
    p.y = heightAt(p.x, p.z) + lift;
    this.mesh.rotation.x = (moving ? Math.sin(this.trotT) * 0.035 : 0) + this.lunge * 0.16;
    this.mesh.rotation.z = 0;

    const face = Math.atan2(dx, dz);
    this.mesh.rotation.y = lerpAngle(this.mesh.rotation.y, face, 1 - Math.exp(-8 * dt));

    // Вспышка попадания.
    this.flash = Math.max(0, this.flash - dt * 5);
    const e = this.flash * 0.95;
    this.material.emissive.setRGB(e, e * 0.5, e * 0.28);

    return event;
  }

  dispose(scene) {
    scene.remove(this.mesh);
    this.material.dispose(); // геометрия общая на всех волков этого окраса
  }
}

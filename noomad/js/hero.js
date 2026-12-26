import * as THREE from '../vendor/three.module.js';
import { createKomuz } from './komuz.js';

// Жолчу: белый калпак с чёрной оторочкой, охристый чепкен с терракотовой
// оторочкой, бирюзовый кушак, тёмные штаны, кожаные сапоги. В руках — лук и
// колчан (режим archer) или комуз (режим komuz, интро-сцена).
//
// Ноги собраны из бедра (hip) и колена (knee) — это позволяет плавно
// перейти из посадки по-турецки (sitBlend=0) в стойку лучника (sitBlend=1)
// без скачка конечностей. В обычном геймплее sitBlend=1 и анимация ходьбы
// остаётся прежней.
const C = {
  skin: 0xe8b48c,
  hair: 0x2a2320,
  coat: 0xc9973f,
  coatDark: 0xb2823a,
  trim: 0xa8442a,
  sash: 0x2fb3a8,
  pants: 0x2e3444,
  boots: 0x6b4a2f,
  felt: 0xf2ead9,
  hatBand: 0x241f1c,
  bow: 0x5a3d26,
  string: 0xe8e0d0,
};

const mat = (color, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.9, ...extra });

function box(w, h, d, m) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.castShadow = true;
  return mesh;
}

export function createHero() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const mSkin = mat(C.skin);
  const mCoat = mat(C.coat);
  const mTrim = mat(C.trim);
  const mPants = mat(C.pants);
  const mBoots = mat(C.boots);

  // Ноги: бедро (hip) → колено (knee) → голень и сапог. В стойке hip
  // качается на шаге; в сидячей позе hip/knee складываются по-турецки.
  const legs = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.13, 0.82, 0);
    const thigh = box(0.15, 0.36, 0.17, mPants);
    thigh.position.y = -0.18;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.36;
    const shin = box(0.15, 0.26, 0.17, mPants);
    shin.position.y = -0.13;
    knee.add(shin);
    // Носок сапога смотрит вперёд (+Z) — как в исходной модели.
    const boot = box(0.17, 0.22, 0.28, mBoots);
    boot.position.set(0, -0.30, 0.04);
    knee.add(boot);

    hip.add(knee);
    body.add(hip);
    legs.push({ hip, knee });
  }

  // Чепкен: юбка-клёш + торс, терракотовая оторочка по борту и подолу.
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 0.52, 8), mCoat);
  skirt.position.y = 0.98;
  skirt.castShadow = true;
  body.add(skirt);
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.425, 0.435, 0.07, 8), mTrim);
  hem.position.y = 0.74;
  body.add(hem);
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.31, 0.5, 8), mCoat);
  torso.position.y = 1.45;
  torso.castShadow = true;
  body.add(torso);
  const lapelL = box(0.06, 0.62, 0.03, mTrim);
  lapelL.position.set(-0.09, 1.32, 0.28);
  lapelL.rotation.z = 0.12;
  body.add(lapelL);
  const lapelR = box(0.06, 0.62, 0.03, mTrim);
  lapelR.position.set(0.09, 1.32, 0.28);
  lapelR.rotation.z = -0.12;
  body.add(lapelR);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.1, 8), mTrim);
  collar.position.y = 1.72;
  body.add(collar);

  // Бирюзовый кушак с кистями.
  const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.325, 0.335, 0.16, 8), mat(C.sash));
  sash.position.y = 1.18;
  body.add(sash);
  const fringe = box(0.1, 0.26, 0.04, mat(C.sash));
  fringe.position.set(0.16, 1.0, 0.3);
  body.add(fringe);

  // Голова, волосы, калпак. Группа с шарниром у шеи: в интро голова
  // слегка покачивается в такт комузу.
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.78, 0);
  body.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), mSkin);
  head.scale.set(1, 1.05, 0.95);
  head.position.y = 0.14;
  head.castShadow = true;
  headGroup.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.185, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(C.hair));
  hair.position.set(0, 0.16, -0.02);
  headGroup.add(hair);
  const mEye = mat(0x241f1c);
  for (const side of [-1, 1]) {
    const eye = box(0.028, 0.035, 0.02, mEye);
    eye.position.set(side * 0.065, 0.15, 0.165);
    headGroup.add(eye);
  }
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.215, 0.09, 8), mat(C.hatBand));
  brim.position.y = 0.28;
  headGroup.add(brim);
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.185, 0.28, 4), mat(C.felt));
  crown.position.y = 0.44;
  crown.rotation.y = Math.PI / 4;
  crown.castShadow = true;
  headGroup.add(crown);

  // Руки. В archer левая держит лук, правая тянет тетиву; в komuz —
  // левая на грифе, правая перебирает струны.
  const arms = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.31, 1.62, 0);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.42, 6), mCoat);
    arm.position.y = -0.21;
    arm.castShadow = true;
    pivot.add(arm);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.09, 6), mTrim);
    cuff.position.y = -0.4;
    pivot.add(cuff);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 5), mSkin);
    hand.position.y = -0.48;
    pivot.add(hand);
    body.add(pivot);
    arms.push(pivot);
  }
  const [armL, armR] = arms;

  // Лук в левой руке: дуга + тетива.
  const bowGroup = new THREE.Group();
  const arc = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.03, 5, 12, Math.PI), mat(C.bow));
  arc.rotation.z = -Math.PI / 2;
  bowGroup.add(arc);
  const string = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.72, 4), mat(C.string));
  bowGroup.add(string);
  bowGroup.position.set(0, -0.5, 0.06);
  // В пространстве руки: хорда вдоль Z, дуга к -Y — в мире после подъёма
  // руки хорда вертикальна, дуга смотрит вперёд по прицелу.
  bowGroup.rotation.set(Math.PI / 2, -Math.PI / 2, 0);
  armL.add(bowGroup);
  const bowTip = new THREE.Object3D();
  bowTip.position.set(0, -0.55, 0.2);
  armL.add(bowTip);

  // Колчан за спиной (виден в бою; в интро его сменяет комуз).
  const quiver = new THREE.Group();
  const quiverBody = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.52, 6), mat(C.boots));
  quiver.add(quiverBody);
  for (let i = 0; i < 3; i++) {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 4), mat(C.bow));
    shaft.position.set((i - 1) * 0.04, 0.36, 0);
    quiver.add(shaft);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.08, 4), mat(C.trim));
    fl.position.set((i - 1) * 0.04, 0.5, 0);
    quiver.add(fl);
  }
  quiver.position.set(0.18, 1.42, -0.3);
  quiver.rotation.set(0.25, 0, -0.3);
  body.add(quiver);

  // Комуз из присланной модели (js/komuz.js) — на груди/коленях, как в
  // классической посадке комузчи. Виден только в режиме komuz.
  const komuz = createKomuz();
  // Держим комуз чуть выше — на уровне груди/перебирающей руки.
  komuz.position.set(0.08, 1.4, 0.25);
  komuz.rotation.set(0.15, 0.2, 0.92);
  komuz.visible = false;
  body.add(komuz);

  // Состояние анимации.
  let mode = 'archer'; // 'archer' | 'komuz'
  let sitBlend = 1;   // 0 = сидит по-турецки, 1 = стоит
  let playT = 0;
  let playPaused = false; // пауза игры на комузе (на вое/остановке музыки)
  let walkT = 0;
  let recoil = 0;
  let aimAngle = 0;
  let faceAngle = 0;

  const lerp = (a, b, k) => a + (b - a) * k;
  const sitY = () => -0.56 + Math.sin(playT * 0.5) * 0.015;

  function applySitRoot(dt) {
    faceAngle = lerpAngle(faceAngle, aimAngle, 1 - Math.exp(-6 * dt));
    root.rotation.y = faceAngle;
  }

  const api = {
    root,
    body,
    headGroup,
    legs,
    armL,
    armR,
    komuz,
    quiver,
    bowGroup,
    bowTip,
    fire() { recoil = 1; },
    get aimAngle() { return aimAngle; },
    get mode() { return mode; },
    get sitBlend() { return sitBlend; },
    get playPaused() { return playPaused; },
    setAim(angle) { aimAngle = angle; },
    setPlayPaused(on) {
      playPaused = !!on;
    },
    setMode(nextMode) {
      const wasKomuz = mode === 'komuz';
      mode = nextMode === 'komuz' ? 'komuz' : 'archer';
      const isKomuz = mode === 'komuz';
      komuz.visible = isKomuz;
      bowGroup.visible = !isKomuz;
      quiver.visible = !isKomuz;
      if (isKomuz) {
        if (!wasKomuz) { playT = 0; playPaused = false; }
        sitBlend = 0;
        // При входе в сидячую сцену (интро/финал/рестарт) сразу разворачиваем
        // героя к камере: внутренний faceAngle мог остаться от боя.
        faceAngle = aimAngle;
        root.rotation.y = faceAngle;
      } else {
        playPaused = false;
      }
    },
    setSitBlend(t) {
      const v = Number(t);
      if (Number.isFinite(v)) sitBlend = Math.max(0, Math.min(1, v));
    },
    update(dt, moving, moveAngle) {
      if (!(dt > 0)) dt = 0;
      // Затухание отдачи вынесено из ветки archer, чтобы не зависеть от режима.
      recoil = Math.max(0, recoil - dt * 5);

      if (mode === 'komuz') {
        // На вое (когда музыка встаёт на паузу) перебор струн замирает:
        // playT не растёт, руки/корпус/голова держат последнюю позу.
        if (!playPaused) playT += dt * 7.5;
        applySitRoot(dt);
        body.position.y = sitY() * (1 - sitBlend);
        body.rotation.y = 0;
        body.rotation.x = (0.06 + Math.sin(playT * 0.5) * 0.025) * (1 - sitBlend);
        headGroup.rotation.z = Math.sin(playT * 0.5) * 0.06 * (1 - sitBlend);

        legs[0].hip.rotation.set(
          lerp(-1.25, 0, sitBlend),
          lerp(0.45, 0, sitBlend),
          lerp(0.85, 0, sitBlend),
        );
        legs[0].knee.rotation.set(
          lerp(0.2, 0, sitBlend),
          lerp(-1.3, 0, sitBlend),
          0,
        );
        legs[1].hip.rotation.set(
          lerp(-1.15, 0, sitBlend),
          lerp(-0.55, 0, sitBlend),
          lerp(-0.95, 0, sitBlend),
        );
        legs[1].knee.rotation.set(
          lerp(0.25, 0, sitBlend),
          lerp(1.35, 0, sitBlend),
          0,
        );

        armL.rotation.set(
          lerp(-0.95, -Math.PI / 2 + 0.12, sitBlend),
          lerp(0.25, 0, sitBlend),
          lerp(0.55, 0.15, sitBlend),
        );
        armR.rotation.set(
          lerp(-0.78 + Math.sin(playT * 2.2) * 0.14 * (1 - sitBlend), -Math.PI / 2 + 0.35, sitBlend),
          // Перебирающая рука чуть дальше от корпуса: меньше заводим локоть
          // внутрь (y) и меньше поджимаем кисть к телу (z).
          lerp(-0.08, 0, sitBlend),
          lerp(-0.18 + Math.cos(playT * 2.2) * 0.08 * (1 - sitBlend), -0.35, sitBlend),
        );
        return;
      }

      // ── Стойка лучника. При sitBlend<1 плавно примешиваем сидячую позу
      // (тот же набор углов, что в komuz), поэтому переключение mode на
      // середине подъёма не даёт скачка колен, рук или корпуса.
      const s = sitBlend;
      const k = 1 - s;
      if (moving) {
        faceAngle = lerpAngle(faceAngle, moveAngle, 1 - Math.exp(-12 * dt));
        walkT += dt * 10.5;
      } else {
        faceAngle = lerpAngle(faceAngle, aimAngle, 1 - Math.exp(-6 * dt));
        walkT *= 1 - Math.min(1, dt * 8);
      }
      root.rotation.y = faceAngle;

      const swing = moving ? Math.sin(walkT) * 0.55 : 0;
      const standY = moving ? Math.abs(Math.sin(walkT)) * 0.05 : 0;
      body.position.y = sitY() * k + standY * s;

      body.rotation.x = (0.06 + Math.sin(playT * 0.5) * 0.025) * k - recoil * 0.08 * s;
      body.rotation.y = lerpAngle(body.rotation.y, (aimAngle - faceAngle) * s, 1 - Math.exp(-14 * dt));
      headGroup.rotation.z = Math.sin(playT * 0.5) * 0.06 * k;

      legs[0].hip.rotation.set(lerp(-1.25, swing, s), lerp(0.45, 0, s), lerp(0.85, 0, s));
      legs[0].knee.rotation.set(lerp(0.2, 0, s), lerp(-1.3, 0, s), 0);
      legs[1].hip.rotation.set(lerp(-1.15, -swing, s), lerp(-0.55, 0, s), lerp(-0.95, 0, s));
      legs[1].knee.rotation.set(lerp(0.25, 0, s), lerp(1.35, 0, s), 0);

      const draw = recoil > 0.55 ? (recoil - 0.55) / 0.45 : 0;
      armL.rotation.set(
        lerp(-0.95, -Math.PI / 2 + 0.12 + recoil * 0.1, s),
        lerp(0.25, 0, s),
        lerp(0.55, 0.15, s),
      );
      armR.rotation.set(
        lerp(-0.78 + Math.sin(playT * 2.2) * 0.14 * k, -Math.PI / 2 + 0.35 - draw * 0.5, s),
        lerp(-0.08, 0, s),
        lerp(-0.18 + Math.cos(playT * 2.2) * 0.08 * k, -0.35 + draw * 0.3, s),
      );
    },
  };
  return api;
}

export function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

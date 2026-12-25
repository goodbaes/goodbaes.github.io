import * as THREE from '../vendor/three.module.js';

// Жолчу: белый калпак с чёрной оторочкой, охристый чепкен с терракотовой
// оторочкой, бирюзовый кушак, тёмные штаны, кожаные сапоги, лук и колчан.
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

  // Ноги:.pivot в бедре, чтобы шаг не уводил ступни в землю.
  const legs = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.13, 0.82, 0);
    const leg = box(0.15, 0.52, 0.17, mPants);
    leg.position.y = -0.26;
    pivot.add(leg);
    const boot = box(0.17, 0.24, 0.28, mBoots);
    boot.position.set(0, -0.62, 0.04);
    pivot.add(boot);
    body.add(pivot);
    legs.push(pivot);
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

  // Голова, волосы, калпак.
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), mSkin);
  head.scale.set(1, 1.05, 0.95);
  head.position.y = 1.92;
  head.castShadow = true;
  body.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.185, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(C.hair));
  hair.position.set(0, 1.94, -0.02);
  body.add(hair);
  const mEye = mat(0x241f1c);
  for (const side of [-1, 1]) {
    const eye = box(0.028, 0.035, 0.02, mEye);
    eye.position.set(side * 0.065, 1.93, 0.165);
    body.add(eye);
  }
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.215, 0.09, 8), mat(C.hatBand));
  brim.position.y = 2.06;
  body.add(brim);
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.185, 0.28, 4), mat(C.felt));
  crown.position.y = 2.22;
  crown.rotation.y = Math.PI / 4;
  crown.castShadow = true;
  body.add(crown);

  // Руки. Левая держит лук, правая тянет тетиву.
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

  // Колчан за спиной.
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

  // Состояние анимации.
  let walkT = 0;
  let recoil = 0;
  let aimAngle = 0;
  let faceAngle = 0;

  const api = {
    root,
    bowTip,
    fire() { recoil = 1; },
    get aimAngle() { return aimAngle; },
    setAim(angle) { aimAngle = angle; },
    update(dt, moving, moveAngle) {
      if (moving) {
        faceAngle = lerpAngle(faceAngle, moveAngle, 1 - Math.exp(-12 * dt));
        walkT += dt * 10.5;
      } else {
        faceAngle = lerpAngle(faceAngle, aimAngle, 1 - Math.exp(-6 * dt));
        walkT *= 1 - Math.min(1, dt * 8);
      }
      root.rotation.y = faceAngle;
      const swing = moving ? Math.sin(walkT) * 0.55 : 0;
      legs[0].rotation.x = swing;
      legs[1].rotation.x = -swing;
      body.position.y = moving ? Math.abs(Math.sin(walkT)) * 0.05 : 0;

      // Корпус доворачивается к прицелу, рука с луком поднята.
      body.rotation.y = lerpAngle(body.rotation.y, aimAngle - faceAngle, 1 - Math.exp(-14 * dt));
      recoil = Math.max(0, recoil - dt * 5);
      const draw = recoil > 0.55 ? (recoil - 0.55) / 0.45 : 0;
      armL.rotation.x = -Math.PI / 2 + 0.12 + recoil * 0.1;
      armL.rotation.z = 0.15;
      armR.rotation.x = -Math.PI / 2 + 0.35 - draw * 0.5;
      armR.rotation.z = -0.35 + draw * 0.3;
      body.rotation.x = -recoil * 0.08;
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
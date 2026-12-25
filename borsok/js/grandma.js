import * as THREE from '../vendor/three.module.js';

// Бабушка с шоро — персонаж и складная лавка из присланного экспорта
// grandma_shoro_export.html, перенесённые на локальный Three.js r160.
// Внутри: бабушка, стол с красной скатертью, бочка «Максым», стаканчики,
// складной стул и красный зонт. Клип «GrandmaShoroSetup» (8 с):
//   0–2 с  выбегает к месту, 2–6 с ставит стол/бочку/зонт, 6–8 с садится.
// Он же, проигранный назад, — уход и сборы.

export const GRANDMA_CLIP_DURATION = 8;
// Локальная точка, где сидит сама бабушка (в кадре клипа z = −0.65).
// От неё считается радиус «шоро-баффа». root не вращаем.
export const GRANDMA_FOCUS = Object.freeze({ x: 0, z: -0.65 });

export function createGrandmaShoro(scene) {
  const root = new THREE.Group();
  root.name = 'GrandmaShoroVisit';
  root.visible = false;

  // Один материал на цвет/режим — меньше состояния и шейдерных программ.
  const matCache = new Map();
  const mat = (color, opts = {}) => {
    const roughness = opts.roughness ?? 0.85;
    const metalness = opts.metalness ?? 0.05;
    const side = opts.side ?? THREE.FrontSide;
    const key = `${color}|${roughness}|${metalness}|${side}`;
    if (matCache.has(key)) return matCache.get(key);
    const m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness, metalness, side });
    matCache.set(key, m);
    return m;
  };

  // === 1. БАБУШКА ===
  const grandma = new THREE.Group();
  grandma.name = 'Grandma';
  root.add(grandma);

  const skinMat = mat(0xf1c29b);
  const sweaterMat = mat(0x7a4e32);
  const apronMat = mat(0xd92626);
  const skirtMat = mat(0x5b6b4c);
  const scarfMat = mat(0xeadbc8);
  const capMat = mat(0xe02424);
  const shoeMat = mat(0x3a2e28);
  const pantsMat = mat(0x3f424a);

  // Таз / корпус.
  const torso = new THREE.Group();
  torso.name = 'Torso';
  torso.position.set(0, 0.85, 0);
  grandma.add(torso);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.26), sweaterMat);
  chest.position.y = 0.24;
  chest.castShadow = true;
  torso.add(chest);

  const apronBody = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.46, 0.03), apronMat);
  apronBody.position.set(0, 0.21, 0.14);
  torso.add(apronBody);

  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.30, 0.42, 7), skirtMat);
  skirt.position.set(0, -0.05, 0);
  skirt.castShadow = true;
  torso.add(skirt);

  const apronSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.03), apronMat);
  apronSkirt.position.set(0, -0.02, 0.17);
  torso.add(apronSkirt);

  // Голова.
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.56, 0);
  torso.add(head);

  const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 0), skinMat);
  skull.castShadow = true;
  head.add(skull);

  // Платок.
  const scarf = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.22, 6), scarfMat);
  scarf.position.set(0, 0.02, -0.03);
  head.add(scarf);

  // Красный козырёк «Шоро».
  const visorBand = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.07, 6), capMat);
  visorBand.position.set(0, 0.09, 0.0);
  head.add(visorBand);

  const visorBrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.025, 0.16), capMat);
  visorBrim.position.set(0, 0.07, 0.18);
  visorBrim.rotation.x = 0.15;
  head.add(visorBrim);

  // Глаза.
  const eyeMat = mat(0x1f1f1f);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.02), eyeMat);
  eyeL.position.set(-0.06, 0.01, 0.155);
  head.add(eyeL);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.06;
  head.add(eyeR);

  // Руки.
  const makeArm = (side, name) => {
    const arm = new THREE.Group();
    arm.name = name;
    arm.position.set(side * 0.26, 0.42, 0);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.36, 0.11), sweaterMat);
    upper.position.y = -0.15;
    upper.castShadow = true;
    arm.add(upper);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), skinMat);
    hand.position.y = -0.35;
    arm.add(hand);
    torso.add(arm);
    return arm;
  };
  makeArm(-1, 'Arm_L');
  makeArm(1, 'Arm_R');

  // Ноги.
  const makeLeg = (side, name) => {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(side * 0.11, 0.62, 0);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.56, 0.13), pantsMat);
    thigh.position.y = -0.28;
    thigh.castShadow = true;
    leg.add(thigh);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.22), shoeMat);
    shoe.position.set(0, -0.58, 0.04);
    leg.add(shoe);
    grandma.add(leg);
    return leg;
  };
  makeLeg(-1, 'Leg_L');
  makeLeg(1, 'Leg_R');

  // === 2. ЛИЧНЫЕ ПРОПСЫ ===
  const table = new THREE.Group();
  table.name = 'Shoro_Table';
  root.add(table);

  const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.65), apronMat);
  tableTop.position.y = 0.72;
  tableTop.castShadow = true;
  table.add(tableTop);

  const cloth = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.42, 0.67), mat(0xd12222));
  cloth.position.y = 0.50;
  cloth.castShadow = true;
  table.add(cloth);

  const legGeo = new THREE.BoxGeometry(0.05, 0.72, 0.05);
  const metalMat = mat(0xb8bec8, { metalness: 0.4, roughness: 0.4 });
  for (const [lx, lz] of [[-0.48, -0.26], [0.48, -0.26], [-0.48, 0.26], [0.48, 0.26]]) {
    const tl = new THREE.Mesh(legGeo, metalMat);
    tl.position.set(lx, 0.36, lz);
    table.add(tl);
  }

  // Бочка «Максым» — красная с белой полосой.
  const barrel = new THREE.Group();
  barrel.name = 'Shoro_Barrel_Maksym';
  root.add(barrel);

  const bBody = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.56, 8), mat(0xda2424));
  bBody.position.y = 0.28;
  bBody.castShadow = true;
  barrel.add(bBody);

  const bBand = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.20, 8), mat(0xf8f9fa));
  bBand.position.y = 0.30;
  barrel.add(bBand);

  const bLid = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 0.05, 8), mat(0xaa1a1a));
  bLid.position.y = 0.58;
  barrel.add(bLid);

  const tap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.10), metalMat);
  tap.position.set(0, 0.11, 0.23);
  barrel.add(tap);

  // Стопка стаканчиков.
  const cups = new THREE.Group();
  cups.name = 'Cups_Stack';
  root.add(cups);
  const cupMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.04, 0.26, 6), mat(0xffffff));
  cupMesh.position.y = 0.13;
  cups.add(cupMesh);

  // Складной стул.
  const stool = new THREE.Group();
  stool.name = 'Folding_Stool';
  root.add(stool);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.36), mat(0x8d6e63));
  seat.position.y = 0.44;
  stool.add(seat);
  const sLeg1 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.54, 0.04), metalMat);
  sLeg1.position.set(-0.14, 0.22, 0);
  sLeg1.rotation.x = 0.35;
  stool.add(sLeg1);
  const sLeg2 = sLeg1.clone();
  sLeg2.position.x = 0.14;
  stool.add(sLeg2);
  const sLeg3 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.54, 0.04), metalMat);
  sLeg3.position.set(-0.14, 0.22, 0);
  sLeg3.rotation.x = -0.35;
  stool.add(sLeg3);
  const sLeg4 = sLeg3.clone();
  sLeg4.position.x = 0.14;
  stool.add(sLeg4);

  // Красный зонт «Шоро».
  const umbrella = new THREE.Group();
  umbrella.name = 'Shoro_Umbrella';
  root.add(umbrella);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 2.25, 6), metalMat);
  pole.position.y = 1.125;
  pole.castShadow = true;
  umbrella.add(pole);

  const canopy = new THREE.Group();
  canopy.name = 'Umbrella_Canopy';
  canopy.position.y = 2.22;
  umbrella.add(canopy);

  const dome = new THREE.Mesh(
    new THREE.ConeGeometry(1.18, 0.42, 8),
    mat(0xe02424, { side: THREE.DoubleSide })
  );
  dome.position.y = -0.1;
  dome.castShadow = true;
  canopy.add(dome);

  const trim = new THREE.Mesh(
    new THREE.CylinderGeometry(1.18, 1.18, 0.07, 8, 1, true),
    mat(0xffffff, { side: THREE.DoubleSide })
  );
  trim.position.y = -0.31;
  canopy.add(trim);

  root.traverse((o) => { if (o.isMesh) o.matrixAutoUpdate = true; });
  scene.add(root);

  // === 3. КЛИП ИЗ ПРИСЛАННОГО ЭКСПОРТА ===
  const DURATION = GRANDMA_CLIP_DURATION;
  const FPS = 10;
  const times = [];
  for (let i = 0; i <= DURATION * FPS; i++) times.push(i / FPS);

  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const smooth = (t, a, b) => {
    const x = clamp01((t - a) / (b - a));
    return x * x * (3 - 2 * x);
  };

  const tracksData = {
    grandmaPos: [], grandmaRot: [],
    torsoPos: [], torsoRot: [],
    armLRot: [], armRRot: [],
    legLRot: [], legRRot: [],
    tablePos: [], tableScale: [],
    barrelPos: [], barrelScale: [],
    cupsPos: [], cupsScale: [],
    stoolPos: [], stoolScale: [],
    umbrellaPos: [], umbrellaScale: [],
    canopyScale: [],
  };

  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pushQ = (arr, x, y, z) => {
    e.set(x, y, z);
    q.setFromEuler(e);
    arr.push(q.x, q.y, q.z, q.w);
  };

  for (const t of times) {
    const run = smooth(t, 0, 2.0);
    const isRunning = t < 2.0;
    const runCycle = Math.sin(t * 14);
    const bob = isRunning ? Math.abs(Math.sin(t * 14)) * 0.08 : 0;

    let gx = THREE.MathUtils.lerp(-2.8, 0, run);
    const gz = -0.65;
    const gy = bob;
    let gRotY = isRunning ? Math.PI / 2 : 0;

    const pTable = smooth(t, 2.0, 2.8);
    const pBarrel = smooth(t, 3.2, 4.1);
    const pUmbrella = smooth(t, 4.6, 5.2);
    const pCanopy = smooth(t, 5.2, 6.0);
    const pStool = smooth(t, 5.8, 6.3);
    const pSit = smooth(t, 6.2, 7.2);

    if (t >= 2.0 && t < 2.4) {
      gRotY = THREE.MathUtils.lerp(Math.PI / 2, 0, smooth(t, 2.0, 2.4));
    }

    const torsoY = 0.85 - pSit * 0.30;
    let torsoRotX = 0;
    if (t > 2.0 && t < 3.0) torsoRotX = 0.35 * Math.sin(smooth(t, 2.0, 3.0) * Math.PI);
    if (t > 3.2 && t < 4.2) torsoRotX = 0.28 * Math.sin(smooth(t, 3.2, 4.2) * Math.PI);

    let armLX = isRunning ? -runCycle * 0.65 : 0;
    let armRX = isRunning ? runCycle * 0.65 : 0;
    if (t >= 2.0 && t < 4.4) {
      const carry = Math.sin(smooth(t, 2.0, 4.4) * Math.PI);
      armLX = -0.9 * carry;
      armRX = -0.9 * carry;
    } else if (t >= 4.6 && t < 6.0) {
      const up = Math.sin(smooth(t, 4.6, 6.0) * Math.PI);
      armLX = -1.65 * up;
      armRX = -1.85 * up;
    } else if (t >= 6.2) {
      armLX = THREE.MathUtils.lerp(0, -0.55, pSit);
      armRX = THREE.MathUtils.lerp(0, -0.55, pSit);
    }

    let legLX = isRunning ? runCycle * 0.7 : 0;
    let legRX = isRunning ? -runCycle * 0.7 : 0;
    if (t >= 6.2) {
      legLX = THREE.MathUtils.lerp(0, -1.25, pSit);
      legRX = THREE.MathUtils.lerp(0, -1.25, pSit);
    }

    tracksData.grandmaPos.push(gx, gy, gz);
    pushQ(tracksData.grandmaRot, 0, gRotY, 0);
    tracksData.torsoPos.push(0, torsoY, 0);
    pushQ(tracksData.torsoRot, torsoRotX, 0, 0);
    pushQ(tracksData.armLRot, armLX, 0, 0);
    pushQ(tracksData.armRRot, armRX, 0, 0);
    pushQ(tracksData.legLRot, legLX, 0, 0);
    pushQ(tracksData.legRRot, legRX, 0, 0);

    const ts = pTable > 0.01 ? pTable : 0.0001;
    tracksData.tablePos.push(0, THREE.MathUtils.lerp(0.6, 0, pTable), 0.15);
    tracksData.tableScale.push(ts, ts, ts);

    const bs = pBarrel > 0.01 ? pBarrel : 0.0001;
    tracksData.barrelPos.push(-0.18, THREE.MathUtils.lerp(1.3, 0.75, pBarrel), 0.15);
    tracksData.barrelScale.push(bs, bs, bs);

    const cs = pBarrel > 0.01 ? pBarrel : 0.0001;
    tracksData.cupsPos.push(0.24, 0.75, 0.18);
    tracksData.cupsScale.push(cs, cs, cs);

    const sts = pStool > 0.01 ? pStool : 0.0001;
    tracksData.stoolPos.push(0, 0, -0.68);
    tracksData.stoolScale.push(sts, sts, sts);

    const us = pUmbrella > 0.01 ? pUmbrella : 0.0001;
    // В исходном экспорте зонт стоит ровно над бабушкой; при нашей верхней
    // камере купол её полностью закрывал. Сдвигаем парасоль на +x (вправо
    // по экрану), чтобы бабушка за прилавком всегда была видна.
    tracksData.umbrellaPos.push(1.55, 0, -0.25);
    tracksData.umbrellaScale.push(us, us, us);

    const cns = pCanopy > 0.01 ? pCanopy : 0.0001;
    tracksData.canopyScale.push(cns, Math.max(0.2, cns), cns);
  }

  const clip = new THREE.AnimationClip('GrandmaShoroSetup', DURATION, [
    new THREE.VectorKeyframeTrack('Grandma.position', times, tracksData.grandmaPos),
    new THREE.QuaternionKeyframeTrack('Grandma.quaternion', times, tracksData.grandmaRot),
    new THREE.VectorKeyframeTrack('Torso.position', times, tracksData.torsoPos),
    new THREE.QuaternionKeyframeTrack('Torso.quaternion', times, tracksData.torsoRot),
    new THREE.QuaternionKeyframeTrack('Arm_L.quaternion', times, tracksData.armLRot),
    new THREE.QuaternionKeyframeTrack('Arm_R.quaternion', times, tracksData.armRRot),
    new THREE.QuaternionKeyframeTrack('Leg_L.quaternion', times, tracksData.legLRot),
    new THREE.QuaternionKeyframeTrack('Leg_R.quaternion', times, tracksData.legRRot),
    new THREE.VectorKeyframeTrack('Shoro_Table.position', times, tracksData.tablePos),
    new THREE.VectorKeyframeTrack('Shoro_Table.scale', times, tracksData.tableScale),
    new THREE.VectorKeyframeTrack('Shoro_Barrel_Maksym.position', times, tracksData.barrelPos),
    new THREE.VectorKeyframeTrack('Shoro_Barrel_Maksym.scale', times, tracksData.barrelScale),
    new THREE.VectorKeyframeTrack('Cups_Stack.position', times, tracksData.cupsPos),
    new THREE.VectorKeyframeTrack('Cups_Stack.scale', times, tracksData.cupsScale),
    new THREE.VectorKeyframeTrack('Folding_Stool.position', times, tracksData.stoolPos),
    new THREE.VectorKeyframeTrack('Folding_Stool.scale', times, tracksData.stoolScale),
    new THREE.VectorKeyframeTrack('Shoro_Umbrella.position', times, tracksData.umbrellaPos),
    new THREE.VectorKeyframeTrack('Shoro_Umbrella.scale', times, tracksData.umbrellaScale),
    new THREE.VectorKeyframeTrack('Umbrella_Canopy.scale', times, tracksData.canopyScale),
  ]);

  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.play();

  // Детерминированная перемотка клипа: t=0 — бабушка только выбегает,
  // t=8 — стол/бочка/зонт разложены, она сидит. Для ухода ведём t от 8 к 0.
  let appliedTime = -1;
  function setTime(t) {
    const ct = Math.max(0, Math.min(DURATION - 0.001, t));
    if (ct === appliedTime) return;
    appliedTime = ct;
    action.time = ct;
    mixer.update(0);
  }
  setTime(0);

  return { root, mixer, action, setTime, clipDuration: DURATION };
}

// Золотое пунктирное кольцо радиуса шоро-баффа. Точки ставятся по высоте
// рельефа, поэтому кольцо не проваливается в холмы. Один InstancedMesh.
export function createShoroAura(scene, heightAt, radius) {
  const COUNT = 56;
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffd166, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false,
  });
  const mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.26, 0), mat, COUNT);
  mesh.name = 'ShoroAuraRing';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 2;
  scene.add(mesh);
  const dummy = new THREE.Object3D();

  function place(cx, cz) {
    for (let i = 0; i < COUNT; i++) {
      const a = (i / COUNT) * Math.PI * 2;
      const x = cx + Math.cos(a) * radius;
      const z = cz + Math.sin(a) * radius;
      dummy.position.set(x, heightAt(x, z) + 0.42, z);
      dummy.rotation.set(0, a, 0);
      dummy.scale.setScalar(0.9);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  function hide() {
    mesh.visible = false;
  }

  // t — игровое время для пульсации; inRange подсвечивает кольцо бирюзой.
  function update(t, inRange) {
    mesh.visible = true;
    mat.color.setHex(inRange ? 0x7dffdf : 0xffd166);
    mat.opacity = 0.72 + Math.sin(t * 5) * 0.16;
  }

  return { mesh, place, hide, update };
}

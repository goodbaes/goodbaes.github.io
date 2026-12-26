import * as THREE from '../vendor/three.module.js';

// Низкополигональный кыргызский комуз для интро-сцены (и режима komuz).
// Присланная модель: грушевидный корпус (LatheGeometry, 8 граней), светлая
// дека с розеткой, сужающийся гриф с накладкой, головка с 3 колками (2+1),
// подставка тээк, струнодержатель и 3 струны. Без текстур, flatShading.

const C = {
  body: 0x8c5630,     // основной корпус (урюк/орех)
  bodyDark: 0x5c371d, // гриф, колки, порожек
  top: 0xd9a86c,      // светлая еловая дека
  inlay: 0x3b2414,    // розетка / накладка
  string: 0xf0e8d8,   // струны
};

const mat = (color, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.8, ...extra });

export function createKomuz() {
  const group = new THREE.Group();
  group.name = 'Komuz';

  const mBody = mat(C.body, { roughness: 0.68 });
  const mDark = mat(C.bodyDark, { roughness: 0.72 });
  const mTop = mat(C.top, { roughness: 0.75 });
  const mInlay = mat(C.inlay, { roughness: 0.85 });
  const mStr = mat(C.string, { roughness: 0.35, metalness: 0.1 });

  // 1. Корпус-груша через LatheGeometry (8 граней для low-poly стиля)
  const profile = [
    new THREE.Vector2(0.001, -0.22),
    new THREE.Vector2(0.09, -0.20),
    new THREE.Vector2(0.145, -0.11),
    new THREE.Vector2(0.15, -0.02),
    new THREE.Vector2(0.125, 0.08),
    new THREE.Vector2(0.075, 0.18),
    new THREE.Vector2(0.032, 0.25),
    new THREE.Vector2(0.026, 0.28),
  ];
  const bodyGeo = new THREE.LatheGeometry(profile, 8);
  bodyGeo.scale(0.95, 1, 0.52); // сплющиваем спинку
  const body = new THREE.Mesh(bodyGeo, mBody);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 2. Светлая верхняя дека (слегка утоплена в переднюю грань)
  const topGeo = new THREE.CylinderGeometry(0.032, 0.138, 0.44, 6);
  topGeo.scale(0.95, 1, 0.12);
  const topBoard = new THREE.Mesh(topGeo, mTop);
  topBoard.position.set(0, 0.02, 0.068);
  topBoard.receiveShadow = true;
  group.add(topBoard);

  // Декоративное отверстие (розетка)
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 6), mInlay);
  hole.rotation.x = Math.PI / 2;
  hole.position.set(0, 0.06, 0.085);
  group.add(hole);

  // 3. Гриф (сужается к головке)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.026, 0.58, 5), mDark);
  neck.scale.set(1.15, 1, 0.65);
  neck.position.set(0, 0.54, 0.048);
  neck.castShadow = true;
  group.add(neck);

  // Накладка грифа (без ладов, как у настоящего комуза)
  const fingerboard = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.58, 0.012), mInlay);
  fingerboard.position.set(0, 0.54, 0.072);
  group.add(fingerboard);

  // 4. Головка грифа (слегка загнута назад)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.83, 0.052);
  headPivot.rotation.x = -0.18;
  group.add(headPivot);

  const pegbox = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.14, 0.032), mDark);
  pegbox.position.y = 0.06;
  pegbox.castShadow = true;
  headPivot.add(pegbox);

  // 3 колка (2 слева, 1 справа)
  const pegs = [
    { side: -1, y: 0.035 },
    { side: -1, y: 0.095 },
    { side: 1, y: 0.065 },
  ];
  for (const p of pegs) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.07, 5), mBody);
    stem.rotation.z = Math.PI / 2;
    stem.position.set(p.side * 0.038, p.y, 0);
    headPivot.add(stem);

    const knob = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.032, 0.012), mBody);
    knob.position.set(p.side * 0.072, p.y, 0);
    headPivot.add(knob);
  }

  // 5. Подставка (тээк) и струнодержатель
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.016, 0.022), mDark);
  bridge.position.set(0, -0.09, 0.088);
  group.add(bridge);

  const tailpiece = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.024, 0.018), mDark);
  tailpiece.position.set(0, -0.20, 0.066);
  group.add(tailpiece);

  // 6. Три струны
  for (const x of [-0.012, 0, 0.012]) {
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 1.08, 3), mStr);
    str.position.set(x, 0.34, 0.095);
    group.add(str);
  }

  return group;
}

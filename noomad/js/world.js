import * as THREE from '../vendor/three.module.js';

// Палитра по концептам: золотой час, сине-фиолетовая тень, бирюза, терракота.
export const PALETTE = {
  grassGold: 0xc9a45c,
  grassDry: 0xd6b56e,
  grassOlive: 0xa8934e,
  sand: 0xbfa878,
  riverBed: 0x3f7f86,
  water: 0x49cfc6,
  rock: 0x767b92,
  mountain: 0x5d6290,
  mountainDark: 0x4c5178,
  snow: 0xf6ecdd,
  felt: 0xf2ead9,
  feltShade: 0xe4d9c4,
  terracotta: 0xb5502e,
  wood: 0x5a3d26,
  woodDark: 0x3c2a1c,
  glow: 0xffb45e,
  turquoise: 0x2fb3a8,
  indigoShadow: 0x2b2e4e,
  bush: 0x77683a,
  spruce: 0x46584a,
};

const WHITE = new THREE.Color(0xffffff);

// Фототекстуры лежат локально (art/textures/, лицензии — CREDITS.md), сети в рантайме нет.
const texLoader = new THREE.TextureLoader();
const texCache = new Map();
function photoTex(file, rx = 1, ry = 1, srgb = true) {
  // Один и тот же файл+repeat — один THREE.Texture и одна загрузка в GPU.
  // Раньше войлок/пояс юрт и камень пересоздавались по несколько раз.
  const key = `${file}|${rx}|${ry}|${srgb}`;
  const cached = texCache.get(key);
  if (cached) return cached;
  const t = texLoader.load('art/textures/' + file);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

// Зелёная трава + сухой ковыль в одной тайловой текстуре — джейлоо золотого часа.
function steppeGrassTexture(rx, ry) {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 4;
  let loaded = 0;
  const imgs = [];
  ['withered_grass_diff.webp', 'leafy_grass_diff.webp'].forEach((file, i) => {
    texLoader.load('art/textures/' + file, (t) => {
      imgs[i] = t.image;
      if (++loaded === 2) {
        g.drawImage(imgs[0], 0, 0, 1024, 1024);
        g.globalAlpha = 0.72;
        g.drawImage(imgs[1], 0, 0, 1024, 1024);
        tex.needsUpdate = true;
      }
    });
  });
  return tex;
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Детерминированный псевдошум — рельеф одинаков при каждом запуске.
function noise2(x, z) {
  return (
    Math.sin(x * 0.14) * Math.cos(z * 0.11) * 0.6 +
    Math.sin(x * 0.31 + 1.7) * Math.cos(z * 0.27 + 0.6) * 0.35 +
    Math.sin(x * 0.05 - 2.0) * Math.sin(z * 0.07 + 1.0) * 1.1
  );
}

export const riverX = (z) => 20 + Math.sin(z * 0.06) * 7 + Math.sin(z * 0.15 + 2.0) * 2.5;
export const WATER_Y = -0.5;

export function heightAt(x, z) {
  const d = Math.hypot(x, z);
  const amp = 0.2 + 0.85 * smoothstep(12, 30, d);
  let h = 0.7 + noise2(x, z) * amp + smoothstep(38, 62, d) * 8;
  h = Math.max(0.15, h);
  const riverDist = Math.abs(x - riverX(z));
  const k = 1 - smoothstep(0, 4.6, riverDist);
  return h * (1 - k) + -1.1 * k;
}

// Пояс юрты: фото настоящего шырдака, узор «кочкор мүйүз» (бараньи рога).
function ornamentTexture() {
  const tex = photoTex('shyrdak_band.webp', 5, 1);
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Шырдак у костра: фото настоящего кыргызского ковра.
function shyrdakTexture() {
  const tex = photoTex('shyrdak_floor.webp');
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function buildTerrain(scene) {
  const geo = new THREE.PlaneGeometry(150, 150, 96, 96).toNonIndexed();
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  }
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color(PALETTE.grassGold);
  const cDry = new THREE.Color(PALETTE.grassDry);
  const cOlive = new THREE.Color(PALETTE.grassOlive);
  const cSand = new THREE.Color(PALETTE.sand);
  const cBed = new THREE.Color(PALETTE.riverBed);
  const cRock = new THREE.Color(PALETTE.rock);
  const tmp = new THREE.Color();
  for (let f = 0; f < pos.count; f += 3) {
    const cx = (pos.getX(f) + pos.getX(f + 1) + pos.getX(f + 2)) / 3;
    const cz = (pos.getZ(f) + pos.getZ(f + 1) + pos.getZ(f + 2)) / 3;
    const cy = (pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2)) / 3;
    const n = noise2(cx * 2.3 + 9, cz * 2.1 - 4) * 0.5 + 0.5;
    tmp.copy(cGrass).lerp(n > 0.55 ? cDry : cOlive, Math.abs(n - 0.5) * 1.6);
    const riverDist = Math.abs(cx - riverX(cz));
    if (riverDist < 5.6) tmp.lerp(cSand, 1 - smoothstep(2.5, 5.6, riverDist));
    if (cy < WATER_Y + 0.25) tmp.copy(cBed);
    if (cy > 5) tmp.lerp(cRock, smoothstep(5, 9, cy));
    // Цвета зон — светлый tint поверх фототекстуры ковыля.
    tmp.lerp(WHITE, 0.68);
    for (let k = 0; k < 3; k++) {
      colors[(f + k) * 3] = tmp.r;
      colors[(f + k) * 3 + 1] = tmp.g;
      colors[(f + k) * 3 + 2] = tmp.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 1,
    map: steppeGrassTexture(26, 26),
    normalMap: photoTex('withered_grass_nor_gl.webp', 26, 26, false),
    normalScale: new THREE.Vector2(0.55, 0.55),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(150, 150),
    new THREE.MeshStandardMaterial({
      color: PALETTE.water, transparent: true, opacity: 0.82,
      roughness: 0.35, metalness: 0.1,
      emissive: 0x1a6b66, emissiveIntensity: 0.35,
    })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  scene.add(water);
  return { terrain: mesh, water };
}

function buildMountains(scene) {
  const group = new THREE.Group();
  const rockA = new THREE.Color(PALETTE.mountain);
  const rockB = new THREE.Color(PALETTE.mountainDark);
  const rng = mulberry(7);
  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 1,
    map: photoTex('rock_face_03_diff.webp', 5, 3),
    normalMap: photoTex('rock_face_03_nor_gl.webp', 5, 3, false),
    normalScale: new THREE.Vector2(0.7, 0.7),
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: PALETTE.snow, flatShading: true, roughness: 0.9,
    map: photoTex('snow_02_diff.webp', 3, 1.5),
  });
  const make = (angle, radius, r, h) => {
    const seg = 5 + Math.floor(rng() * 2);
    const geo = new THREE.ConeGeometry(r, h, seg, 3).toNonIndexed();
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const tmp = new THREE.Color();
    for (let f = 0; f < pos.count; f += 3) {
      tmp.copy(rockA).lerp(rockB, rng() * 0.7).lerp(WHITE, 0.55);
      for (let k = 0; k < 3; k++) {
        colors[(f + k) * 3] = tmp.r;
        colors[(f + k) * 3 + 1] = tmp.g;
        colors[(f + k) * 3 + 2] = tmp.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, rockMat);
    // Снежная шапка: отдельный конус с фото снега, чуть шире скалы, чтобы не мерцала.
    const t0 = 0.62;
    const capH = h * (1 - t0) * 1.02;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(r * (1 - t0) * 1.045, capH, seg, 1), snowMat);
    cap.position.y = -h / 2 + t0 * h + capH / 2;
    m.add(cap);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    m.position.set(x, heightAt(x, z) + h / 2 - 3, z);
    m.rotation.y = rng() * Math.PI;
    group.add(m);
  };
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rng() * 0.25;
    make(a, 66 + rng() * 14, 11 + rng() * 8, 17 + rng() * 16);
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.4 + rng() * 0.3;
    make(a, 96 + rng() * 18, 18 + rng() * 10, 32 + rng() * 18);
  }
  scene.add(group);
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildYurt(bandTex, scale, doorAngle) {
  const g = new THREE.Group();
  const r = 2.6;
  const wallH = 1.7;
  // Фото серой шерсти (бойз үй); цвет >1 осветляет войлок до тёплого кремового.
  const feltMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(1.55, 1.5, 1.38),
    flatShading: true, roughness: 0.95,
    map: photoTex('poly_wool_herringbone_diff.webp', 6, 2),
    normalMap: photoTex('poly_wool_herringbone_nor_gl.webp', 6, 2, false),
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  const profile = [
    new THREE.Vector2(r, 0),
    new THREE.Vector2(r, wallH),
    new THREE.Vector2(r * 0.94, wallH + 0.42),
    new THREE.Vector2(r * 0.72, wallH + 0.95),
    new THREE.Vector2(r * 0.4, wallH + 1.32),
    new THREE.Vector2(r * 0.16, wallH + 1.5),
  ];
  const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 14), feltMat);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(r + 0.03, r + 0.03, 0.5, 14, 1, true),
    new THREE.MeshStandardMaterial({ map: bandTex, roughness: 0.9, side: THREE.DoubleSide })
  );
  band.position.y = wallH - 0.35;
  g.add(band);

  const skirt = new THREE.Mesh(
    new THREE.CylinderGeometry(r + 0.04, r + 0.06, 0.22, 14, 1, true),
    new THREE.MeshStandardMaterial({ color: PALETTE.terracotta, roughness: 1, side: THREE.DoubleSide })
  );
  skirt.position.y = 0.11;
  g.add(skirt);

  // Тёмная деревянная дверь с тёплым свечением внутри.
  const doorGroup = new THREE.Group();
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(1.05, 1.45, 0.16),
    new THREE.MeshStandardMaterial({ color: PALETTE.wood, roughness: 0.9, flatShading: true })
  );
  frame.position.y = 0.72;
  frame.castShadow = true;
  doorGroup.add(frame);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.78, 1.18),
    new THREE.MeshBasicMaterial({ color: PALETTE.glow })
  );
  glow.position.set(0, 0.7, 0.09);
  doorGroup.add(glow);
  const lintel = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 0.14, 0.2),
    new THREE.MeshStandardMaterial({ color: PALETTE.woodDark, roughness: 1 })
  );
  lintel.position.y = 1.5;
  doorGroup.add(lintel);
  doorGroup.position.set(Math.sin(doorAngle) * (r - 0.02), 0, Math.cos(doorAngle) * (r - 0.02));
  doorGroup.rotation.y = doorAngle;
  g.add(doorGroup);

  // Дымник (түндүк) сверху.
  const tunduk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.46, 0.52, 0.16, 10),
    new THREE.MeshStandardMaterial({ color: PALETTE.woodDark, roughness: 1, flatShading: true })
  );
  tunduk.position.y = wallH + 1.55;
  g.add(tunduk);
  const ember = new THREE.Mesh(
    new THREE.CircleGeometry(0.36, 10),
    new THREE.MeshBasicMaterial({ color: 0xff9a4a })
  );
  ember.rotation.x = -Math.PI / 2;
  ember.position.y = wallH + 1.64;
  g.add(ember);

  g.scale.setScalar(scale);
  // Свет в юрте: тёплое окно-вход и угли в дымнике. Гаснут вместе с костром,
  // когда приходит Смог.
  g.userData.lights = [glow, ember];
  return g;
}

function buildCamp(scene, bandTex) {
  const obstacles = [];
  const campTargets = [];
  const yurtLights = [];
  const yurtDefs = [
    { x: -7.5, z: -5.5, s: 1.15, rot: 0.6 },
    { x: 6.5, z: -7.0, s: 1.0, rot: -0.5 },
    { x: -9.0, z: 4.5, s: 0.88, rot: 1.8 },
    { x: 8.0, z: 5.0, s: 0.95, rot: 2.6 },
  ];
  for (const d of yurtDefs) {
    const y = buildYurt(bandTex, d.s, d.rot);
    for (const lightMesh of y.userData.lights || []) {
      yurtLights.push({ mesh: lightMesh, base: lightMesh.material.color.clone() });
    }
    const gy = heightAt(d.x, d.z);
    y.position.set(d.x, gy, d.z);
    scene.add(y);
    obstacles.push({ x: d.x, z: d.z, r: 2.6 * d.s + 0.55 });
    campTargets.push({ x: d.x + Math.sin(d.rot) * 2.6 * d.s, z: d.z + Math.cos(d.rot) * 2.6 * d.s });
  }

  // Костёр: кольцо камней, поленья, низкополигональное пламя.
  const fire = new THREE.Group();
  const fy = heightAt(0, 0);
  fire.position.set(0, fy, 0);
  const stoneMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(PALETTE.rock).lerp(WHITE, 0.6),
    flatShading: true, roughness: 1,
    map: photoTex('mossy_rock_diff.webp'),
  });
  const rng = mulberry(21);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24 + rng() * 0.1, 0), stoneMat);
    st.position.set(Math.cos(a) * 0.95, 0.12, Math.sin(a) * 0.95);
    st.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    st.castShadow = true;
    fire.add(st);
  }
  const logMat = new THREE.MeshStandardMaterial({ color: PALETTE.woodDark, roughness: 1, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.0, 5), logMat);
    log.rotation.z = Math.PI / 2 - 0.35;
    log.rotation.y = (i / 3) * Math.PI * 2;
    log.position.y = 0.22;
    fire.add(log);
  }
  const flames = [];
  const flameCols = [0xff7a26, 0xffa63e, 0xffd766];
  for (let i = 0; i < 3; i++) {
    const fl = new THREE.Mesh(
      new THREE.ConeGeometry(0.3 - i * 0.07, 0.85 - i * 0.2, 5),
      new THREE.MeshBasicMaterial({ color: flameCols[i], transparent: true, opacity: 0.92 })
    );
    fl.position.set((rng() - 0.5) * 0.2, 0.55 + i * 0.1, (rng() - 0.5) * 0.2);
    fire.add(fl);
    flames.push(fl);
  }
  const fireLight = new THREE.PointLight(0xff8c3a, 26, 24, 2);
  fireLight.position.set(0, 1.3, 0);
  fire.add(fireLight);
  scene.add(fire);
  campTargets.push({ x: 0, z: 0 });

  // Шырдак рядом с огнём.
  const rug = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 2.9),
    new THREE.MeshStandardMaterial({ map: shyrdakTexture(), roughness: 1 })
  );
  rug.rotation.x = -Math.PI / 2;
  rug.rotation.z = 0.35;
  rug.position.set(2.4, heightAt(2.4, 2.2) + 0.04, 2.2);
  rug.receiveShadow = true;
  scene.add(rug);

  return { obstacles, campTargets, fire, fireLight, flames, rug, yurtLights };
}

function buildFlora(scene) {
  const rng = mulberry(99);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  const bladeGeo = new THREE.ConeGeometry(0.07, 0.62, 4);
  bladeGeo.translate(0, 0.31, 0);
  const grass = new THREE.InstancedMesh(
    bladeGeo,
    new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1 }),
    620
  );
  let placed = 0;
  while (placed < 620) {
    const x = (rng() - 0.5) * 108;
    const z = (rng() - 0.5) * 108;
    const d = Math.hypot(x, z);
    if (d > 52 || Math.abs(x - riverX(z)) < 5) continue;
    if (d < 4) continue;
    // Не даём траве прорастать сквозь шырдак, на котором Жолчу сидит в интро.
    if (Math.abs(x) < 2.8 && Math.abs(z - 7) < 2.2) continue;
    const y = heightAt(x, z);
    dummy.position.set(x, y, z);
    dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI, (rng() - 0.5) * 0.35);
    const s = 0.7 + rng() * 1.3;
    dummy.scale.set(s, s * (0.8 + rng() * 0.9), s);
    dummy.updateMatrix();
    grass.setMatrixAt(placed, dummy.matrix);
    col.setHex(rng() > 0.4 ? PALETTE.grassDry : PALETTE.grassGold).offsetHSL(0, 0, (rng() - 0.5) * 0.08);
    grass.setColorAt(placed, col);
    placed++;
  }
  grass.instanceMatrix.needsUpdate = true;
  scene.add(grass);

  const rocks = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(0.55, 0),
    new THREE.MeshStandardMaterial({
      flatShading: true, roughness: 1,
      map: photoTex('mossy_rock_diff.webp'),
    }),
    70
  );
  for (let i = 0; i < 70; i++) {
    const a = rng() * Math.PI * 2;
    const d = 12 + rng() * 40;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    dummy.position.set(x, heightAt(x, z) + 0.1, z);
    dummy.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    const s = 0.4 + rng() * 1.4;
    dummy.scale.set(s, s * (0.6 + rng() * 0.5), s);
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
    col.setHex(PALETTE.rock).offsetHSL(0, 0, (rng() - 0.5) * 0.1).lerp(WHITE, 0.6);
    rocks.setColorAt(i, col);
  }
  rocks.castShadow = true;
  rocks.instanceMatrix.needsUpdate = true;
  scene.add(rocks);

  const bushes = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.5, 0),
    new THREE.MeshStandardMaterial({
      flatShading: true, roughness: 1,
      map: photoTex('leafy_grass_diff.webp', 2, 2),
    }),
    46
  );
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2;
    const d = 14 + rng() * 36;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (Math.abs(x - riverX(z)) < 5.5) { dummy.scale.setScalar(0.001); }
    else dummy.scale.set(0.7 + rng(), 0.5 + rng() * 0.6, 0.7 + rng());
    dummy.position.set(x, heightAt(x, z) + 0.25, z);
    dummy.rotation.set(0, rng() * 3, 0);
    dummy.updateMatrix();
    bushes.setMatrixAt(i, dummy.matrix);
    col.setHex(rng() > 0.5 ? PALETTE.bush : 0x8a5a30).offsetHSL(0, 0, (rng() - 0.5) * 0.08).lerp(WHITE, 0.55);
    bushes.setColorAt(i, col);
  }
  bushes.instanceMatrix.needsUpdate = true;
  scene.add(bushes);

  // Редкие тянь-шаньские ели.
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0xcfc4b4, flatShading: true, roughness: 1,
    map: photoTex('bark_brown_02_diff.webp', 1.5, 1),
    normalMap: photoTex('bark_brown_02_nor_gl.webp', 1.5, 1, false),
    normalScale: new THREE.Vector2(0.8, 0.8),
  });
  const crownMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(PALETTE.spruce).lerp(WHITE, 0.45),
    flatShading: true, roughness: 1,
    map: photoTex('leafy_grass_diff.webp', 3, 2),
  });
  for (let i = 0; i < 7; i++) {
    const a = rng() * Math.PI * 2;
    const d = 26 + rng() * 20;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (Math.abs(x - riverX(z)) < 6) continue;
    const y = heightAt(x, z);
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 1.4, 5), trunkMat);
    trunk.position.y = 0.7;
    tree.add(trunk);
    const h = 2.6 + rng() * 1.6;
    for (let k = 0; k < 3; k++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.0 - k * 0.28, h * 0.5, 6), crownMat);
      cone.position.y = 1.3 + k * h * 0.28;
      cone.castShadow = true;
      tree.add(cone);
    }
    tree.position.set(x, y, z);
    tree.rotation.y = rng() * 3;
    scene.add(tree);
  }
}

function buildSky(scene) {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#5d7fc4');
  grad.addColorStop(0.42, '#93a8d8');
  grad.addColorStop(0.66, '#d8c2a4');
  grad.addColorStop(0.82, '#f2cf9a');
  grad.addColorStop(1, '#f6d8a8');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(240, 16, 12),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false })
  );
  scene.add(sky);
}

export function createWorld(scene, renderer) {
  scene.fog = new THREE.Fog(0xd9c3a6, 85, 235);
  buildSky(scene);

  const sun = new THREE.DirectionalLight(0xffd2a0, 2.7);
  sun.position.set(-48, 42, 26);
  sun.castShadow = true;
  // 1024² вместо 2048²: вчетверо меньше памяти/фила под карту теней,
  // для стилизованной низкополигональной сцены разницы почти не видно.
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -60;
  sun.shadow.camera.right = 60;
  sun.shadow.camera.top = 60;
  sun.shadow.camera.bottom = -60;
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 160;
  sun.shadow.bias = -0.0015;
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0x93a8d8, 0x6b5a3f, 0.95));
  scene.add(new THREE.AmbientLight(0x404868, 0.55));

  buildTerrain(scene);
  buildMountains(scene);
  const bandTex = ornamentTexture();
  const camp = buildCamp(scene, bandTex);
  buildFlora(scene);

  let t = 0;
  // Погасший лагерь: 0 — всё горит, 1 — костёр и свет в юртах погашены.
  // Плавно ведём при появлении Смога; после победы оставляем погасшим.
  let dark = 0;
  let darkTarget = 0;
  const DARK_LIGHT = new THREE.Color(0x171513);
  const setLightsOut = (on) => { darkTarget = on ? 1 : 0; };
  const update = (dt) => {
    t += dt;
    dark += (darkTarget - dark) * (1 - Math.exp(-1.55 * dt));
    if (darkTarget === 0 && dark < 0.002) dark = 0;
    if (darkTarget === 1 && dark > 0.998) dark = 1;
    const lit = 1 - dark;
    const flick = 0.82 + Math.sin(t * 11) * 0.1 + Math.sin(t * 23 + 1.3) * 0.08;
    camp.fireLight.intensity = 26 * flick * lit;
    camp.flames.forEach((fl, i) => {
      fl.visible = lit > 0.008;
      fl.scale.y = (0.85 + Math.sin(t * (9 + i * 3) + i * 2) * 0.18) * lit;
      fl.scale.x = fl.scale.z = (0.9 + Math.sin(t * (7 + i * 2) + i) * 0.12) * lit;
      fl.material.opacity = 0.92 * lit;
      fl.rotation.y += dt * (1.5 + i);
    });
    for (const l of camp.yurtLights) {
      l.mesh.material.color.copy(l.base).lerp(DARK_LIGHT, dark);
    }
  };

  return {
    heightAt,
    obstacles: camp.obstacles,
    campTargets: camp.campTargets,
    rug: camp.rug,
    setLightsOut,
    update,
  };
}

import * as THREE from '../vendor/three.module.js';

// «Мурас»-опыт — два вида еды:
//   • борсок (borsok_lowpoly.glb) — падает с обычных волков, ценность 1 XP;
//   • курут (белые шарики, js/kurut.js) — падает только с сильных волков,
//     ценность 3 XP (см. RULES.kurutXp).
// Каждый вид рисует свой InstancedMesh (складывать разные геометрии в один
// нельзя), но логика притяжения/сбора общая. В радиусе притяжения пикап летит
// к Жолчу и собирается сам.

const MAX_ORBS = 180;
const dummy = new THREE.Object3D();

export class XpOrbs {
  constructor(scene, borsokGeometry = null, kurutGeometry = null) {
    this.list = [];
    this.time = 0;
    this.isBorsok = !!borsokGeometry;
    this.hasKurut = !!kurutGeometry;

    const borsokGeo = borsokGeometry || new THREE.OctahedronGeometry(0.24, 0);
    const borsokMat = borsokGeometry
      ? new THREE.MeshStandardMaterial({
          vertexColors: true, roughness: 0.68, metalness: 0,
          flatShading: true, emissive: 0x5c2b00, emissiveIntensity: 0.32,
        })
      : new THREE.MeshBasicMaterial({ color: 0xffd166 });
    this.borsokMesh = new THREE.InstancedMesh(borsokGeo, borsokMat, MAX_ORBS);
    this.borsokMesh.name = 'MurasBorsoks';
    this.borsokMesh.count = 0;
    this.borsokMesh.frustumCulled = false;
    scene.add(this.borsokMesh);
    this.mesh = this.borsokMesh; // прежнее имя для тестов/отладки

    if (kurutGeometry) {
      const kurutMat = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.84, metalness: 0,
        flatShading: true, emissive: 0x4a3b22, emissiveIntensity: 0.14,
      });
      this.kurutMesh = new THREE.InstancedMesh(kurutGeometry, kurutMat, MAX_ORBS);
      this.kurutMesh.name = 'MurasKuruts';
      this.kurutMesh.count = 0;
      this.kurutMesh.frustumCulled = false;
      scene.add(this.kurutMesh);
    } else {
      this.kurutMesh = null;
    }
  }

  get count() {
    return this.list.length;
  }

  get kurutCount() {
    let n = 0;
    for (const o of this.list) if (o.kind === 'kurut') n += 1;
    return n;
  }

  // kind: 'borsok' (по умолчанию) | 'kurut'.
  spawn(x, z, value = 1, kind = 'borsok') {
    if (this.list.length >= MAX_ORBS) return false;
    if (kind === 'kurut' && !this.kurutMesh) kind = 'borsok';
    this.list.push({
      x, z, value, kind, pull: false, age: 0, speed: 0,
      seed: Math.random() * Math.PI * 2,
    });
    return true;
  }

  // Курут с сильного волка: та же физика притяжения, но больше опыта.
  spawnKurut(x, z, value) {
    return this.spawn(x, z, value, 'kurut');
  }

  clear() {
    this.list.length = 0;
    this.borsokMesh.count = 0;
    this.borsokMesh.instanceMatrix.needsUpdate = true;
    if (this.kurutMesh) {
      this.kurutMesh.count = 0;
      this.kurutMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // heroPos: одна позиция {x,z} (обычная одиночная игра) или массив
  // {x,z,slot} для кооперативного теста. В коопе каждый борсок летит к
  // ближайшему герою и при сборе сообщает onCollect(value, slot) — так
  // можно вести личный счётчик «кто собрал». Старые вызовы с одной
  // позицией работают как раньше (slot === undefined).
  update(dt, heroPos, heightAt, magnetRadius, onCollect) {
    this.time += dt;
    const list = this.list;
    const many = Array.isArray(heroPos);
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      o.age += dt;
      let hx;
      let hz;
      let owner;
      let pullRadius = magnetRadius;
      if (many) {
        let best = Infinity;
        for (const h of heroPos) {
          if (!h) continue;
          const d2 = (h.x - o.x) * (h.x - o.x) + (h.z - o.z) * (h.z - o.z);
          const r = h.r ?? magnetRadius;
          // У каждого героя свой радиус подбора (усиление). Уже летящий
          // борсок догоняет ближайшего героя, даже если тот вне радиуса.
          if (d2 < best && (o.pull || d2 <= r * r)) {
            best = d2; hx = h.x; hz = h.z; owner = h.slot; pullRadius = r;
          }
        }
        if (hx === undefined) continue;
      } else {
        hx = heroPos.x;
        hz = heroPos.z;
      }
      let dx = hx - o.x;
      let dz = hz - o.z;
      const d = Math.hypot(dx, dz);
      if (o.pull || d <= pullRadius) {
        o.pull = true;
        o.speed = Math.min(26, o.speed + 34 * dt);
        const step = Math.min(d, Math.max(5, o.speed) * dt);
        if (d > 0.0001) {
          o.x += (dx / d) * step;
          o.z += (dz / d) * step;
        }
        dx = hx - o.x;
        dz = hz - o.z;
        if (Math.hypot(dx, dz) <= 0.55) {
          list.splice(i, 1);
          onCollect(o.value, owner);
        }
      }
    }
    this.render(heightAt);
  }

  // Только отрисовка текущего списка (без физики притяжения). Нужна
  // клиенту коопа: он получает список борсоков в снапшоте хоста.
  render(heightAt) {
    const list = this.list;
    let nb = 0;
    let nk = 0;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      const isKurut = o.kind === 'kurut' && !!this.kurutMesh;
      const bob = Math.sin(this.time * 3 + o.seed) * (this.isBorsok ? 0.045 : 0.12);
      const y = heightAt(o.x, o.z) + (this.isBorsok ? (isKurut ? 0.15 : 0.16) : 0.72) + bob;
      dummy.position.set(o.x, y, o.z);
      if (isKurut) {
        // Белые шарики курута чуть медленнее вращаются и покачиваются.
        dummy.rotation.set(Math.sin(this.time * 2.4 + o.seed) * 0.16, this.time * 1.35 + o.seed, 0);
        dummy.scale.setScalar((o.pull ? 1.08 : 1.0) + Math.sin(this.time * 4 + o.seed) * 0.05);
        dummy.updateMatrix();
        this.kurutMesh.setMatrixAt(nk, dummy.matrix);
        nk += 1;
      } else if (this.isBorsok) {
        // Борсок: лёгкое покачивание и вращение вокруг вертикали.
        dummy.rotation.set(Math.sin(this.time * 2.1 + o.seed) * 0.14, this.time * 1.7 + o.seed, 0);
        dummy.scale.setScalar((o.pull ? 1.1 : 1.0) + Math.sin(this.time * 4 + o.seed) * 0.05);
        dummy.updateMatrix();
        this.borsokMesh.setMatrixAt(nb, dummy.matrix);
        nb += 1;
      } else {
        // Запасной октаэдр, если GLB борсока не загрузился.
        dummy.rotation.set(0, this.time * 2 + o.seed, 0);
        dummy.scale.setScalar((o.pull ? 1.1 : 0.92) + Math.sin(this.time * 4 + o.seed) * 0.08);
        dummy.updateMatrix();
        this.borsokMesh.setMatrixAt(nb, dummy.matrix);
        nb += 1;
      }
    }
    this.borsokMesh.count = nb;
    this.borsokMesh.instanceMatrix.needsUpdate = true;
    if (this.kurutMesh) {
      this.kurutMesh.count = nk;
      this.kurutMesh.instanceMatrix.needsUpdate = true;
    }
  }
}

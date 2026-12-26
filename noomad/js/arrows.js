import * as THREE from '../vendor/three.module.js';
import { RULES } from './rules.js';

const UP = new THREE.Vector3(0, 1, 0);
const GRAVITY = 4.5;

function buildArrowMesh() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.72, 5),
    new THREE.MeshStandardMaterial({ color: 0x8a6a42, flatShading: true, roughness: 1 })
  );
  g.add(shaft);
  const tip = new THREE.Mesh(
    new THREE.ConeGeometry(0.045, 0.14, 4),
    new THREE.MeshStandardMaterial({ color: 0x9aa0b0, flatShading: true, roughness: 0.6, metalness: 0.4 })
  );
  tip.position.y = 0.42;
  g.add(tip);
  const flMat = new THREE.MeshStandardMaterial({ color: 0xe8e0d0, flatShading: true, roughness: 1, side: THREE.DoubleSide });
  for (const rot of [0, Math.PI / 2]) {
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.16), flMat);
    fl.position.y = -0.3;
    fl.rotation.y = rot;
    g.add(fl);
  }
  const fl2 = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.09, 4),
    new THREE.MeshStandardMaterial({ color: 0xb5502e, flatShading: true, roughness: 1 }));
  fl2.position.y = -0.36;
  fl2.rotation.x = Math.PI;
  g.add(fl2);
  return g;
}

export class ArrowSystem {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
    this.onHit = null;
    this.onGround = null;
  }

  get count() {
    return this.list.filter((a) => a.state === 'fly').length;
  }

  // Баллистическая поправка: стрела приходит примерно в точку прицела.
  // opts: { speed, damage, pierce, life } — характеристики из прокачки героя.
  spawn(origin, targetPoint, opts = {}) {
    const mesh = buildArrowMesh();
    mesh.position.copy(origin);
    const speed = opts.speed ?? RULES.hero.arrowSpeed;
    const flat = Math.hypot(targetPoint.x - origin.x, targetPoint.z - origin.z);
    const t = Math.max(0.1, flat / speed);
    const aim = targetPoint.clone();
    aim.y += 0.5 * GRAVITY * t * t;
    const dir = aim.sub(origin).normalize();
    mesh.quaternion.setFromUnitVectors(UP, dir);
    this.scene.add(mesh);
    this.list.push({
      mesh,
      vel: dir.multiplyScalar(speed),
      life: opts.life ?? RULES.arrowLife,
      state: 'fly',
      stickT: 0,
      damage: opts.damage ?? 1,
      pierce: opts.pierce ?? 0,
      hitIds: new Set(),
    });
  }

  update(dt, wolves, heightAt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const a = this.list[i];
      const p = a.mesh.position;
      if (a.state === 'fly') {
        a.life -= dt;
        a.vel.y -= GRAVITY * dt;
        p.addScaledVector(a.vel, dt);
        a.mesh.quaternion.setFromUnitVectors(UP, a.vel.clone().normalize());

        let consumed = false;
        for (const w of wolves) {
          if (!w.alive || a.hitIds.has(w.id)) continue;
          const wp = w.position;
          const dxz = Math.hypot(p.x - wp.x, p.z - wp.z);
          const hitRadius = w.hitRadius ?? 0.85;
          const hitBottom = wp.y - (w.hitBelow ?? 0.2);
          const hitTop = wp.y + (w.hitAbove ?? 1.5 * (w.scaleFactor || 1));
          if (dxz < hitRadius && p.y > hitBottom && p.y < hitTop) {
            a.hitIds.add(w.id);
            const killed = w.hit(a.damage);
            if (this.onHit) this.onHit(w, killed);
            if (a.pierce > 0) {
              a.pierce -= 1;
              continue; // стрела летит сквозь волка к следующей цели
            }
            this.remove(i);
            consumed = true;
            break;
          }
        }
        if (consumed) continue;

        const ground = heightAt(p.x, p.z);
        if (p.y <= ground + 0.05) {
          p.y = ground + 0.05;
          a.state = 'stick';
          a.stickT = 0.7;
          if (this.onGround) this.onGround(p);
        } else if (a.life <= 0) {
          this.remove(i);
        }
      } else {
        a.stickT -= dt;
        if (a.stickT <= 0) this.remove(i);
      }
    }
  }

  remove(i) {
    const a = this.list[i];
    this.scene.remove(a.mesh);
    a.mesh.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.list.splice(i, 1);
  }

  clear() {
    for (let i = this.list.length - 1; i >= 0; i--) this.remove(i);
  }
}

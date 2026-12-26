import * as THREE from '../vendor/three.module.js';

// Курут — кыргызские сушёные солёные шарики из творога/айрана. Отдельной
// GLB-модели не было (присланный borsok_lowpoly.glb — это борсок), поэтому
// кластер из четырёх белых low-poly шариков собран здесь из IcosahedronGeometry.
// Одна геометрия на все экземпляры, рисуется своим InstancedMesh в XpOrbs.

export function createKurutGeometry() {
  // Четыре шарика пирамидкой: три внизу, один сверху. Цвета — тёплый белый
  // творог; геометрия неиндексированная, поэтому нормали получаются плоскими.
  const balls = [
    { x: -0.13, y: 0.15, z: 0.03, r: 0.155, sx: 1.05, sy: 0.88, sz: 1.00, rx: 0.20, ry: 0.40, rz: 0.00, color: 0xfff8e8 },
    { x: 0.125, y: 0.13, z: -0.06, r: 0.140, sx: 1.00, sy: 0.95, sz: 1.04, rx: 0.10, ry: 1.10, rz: 0.20, color: 0xf3e6c9 },
    { x: 0.04, y: 0.125, z: 0.135, r: 0.125, sx: 0.98, sy: 0.96, sz: 1.00, rx: -0.15, ry: 0.90, rz: 0.30, color: 0xfff4dd },
    { x: -0.015, y: 0.31, z: 0.02, r: 0.125, sx: 1.02, sy: 0.92, sz: 1.00, rx: 0.25, ry: 1.70, rz: 0.10, color: 0xeadbbd },
  ];
  const positions = [];
  const colors = [];
  const color = new THREE.Color();
  for (const b of balls) {
    let g = new THREE.IcosahedronGeometry(b.r, 1); // 80 треугольников на шарик
    g.scale(b.sx, b.sy, b.sz);
    g.rotateX(b.rx);
    g.rotateY(b.ry);
    g.rotateZ(b.rz);
    g.translate(b.x, b.y, b.z);
    if (g.index) { const non = g.toNonIndexed(); g.dispose(); g = non; }
    const p = g.attributes.position;
    color.setHex(b.color);
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      colors.push(color.r, color.g, color.b);
    }
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.name = 'KurutCluster';
  return geo;
}

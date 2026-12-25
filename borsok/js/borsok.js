import * as THREE from '../vendor/three.module.js';

// Борсок — кыргызская жареная булочка. Это опыт-пикап, выпадающий из волков.
// Модель borsok_lowpoly.glb (576 вершин, 192 треугольника, vertex-цвета)
// из присланного экспорта. GLB разбирается здесь без GLTFLoader и CDN:
// у ассета один примитив POSITION + COLOR_0 + indices, без материалов и текстур.
// Геометрия одна на всех, рисуется одним InstancedMesh в XpOrbs.

export const BORSOK_URL = 'art/models/borsok_lowpoly.glb';
export const BORSOK_SIZE = 0.54; // ширина борсока в метрах (исходник — 1.0)

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

export function parseBorsokGLB(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('borsok: не GLB');
  if (dv.getUint32(4, true) !== 2) throw new Error('borsok: нужен glTF 2.0');
  let offset = 12;
  let gltf = null;
  let binStart = -1;
  let binLength = 0;
  while (offset + 8 <= dv.byteLength) {
    const len = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    if (type === JSON_CHUNK) {
      gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, offset + 8, len)));
    } else if (type === BIN_CHUNK) {
      binStart = offset + 8;
      binLength = len;
    }
    offset += 8 + len;
  }
  if (!gltf || binStart < 0) throw new Error('borsok: в GLB нет JSON/BIN');
  const prim = gltf.meshes?.[0]?.primitives?.[0];
  if (!prim) throw new Error('borsok: нет примитива');
  if (prim.attributes.POSITION === undefined) throw new Error('borsok: нет POSITION');

  const viewOf = (accIndex) => {
    const acc = gltf.accessors[accIndex];
    const view = gltf.bufferViews[acc.bufferView];
    return { acc, view, base: binStart + (view.byteOffset || 0) + (acc.byteOffset || 0) };
  };

  // POSITION (float32 x 3).
  const pv = viewOf(prim.attributes.POSITION);
  if (pv.acc.componentType !== 5126 || pv.acc.type !== 'VEC3') throw new Error('borsok: POSITION не float VEC3');
  const positions = new Float32Array(pv.acc.count * 3);
  const pStride = pv.view.byteStride || 12;
  for (let i = 0; i < pv.acc.count; i++) {
    const b = pv.base + i * pStride;
    positions[i * 3] = dv.getFloat32(b, true);
    positions[i * 3 + 1] = dv.getFloat32(b + 4, true);
    positions[i * 3 + 2] = dv.getFloat32(b + 8, true);
  }
  if (pv.base + pv.acc.count * pStride > binStart + binLength + 3) throw new Error('borsok: POSITION вне BIN');

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  // COLOR_0 — нормализованные uint8 RGB(A), переводим в float RGB для vertexColors.
  if (prim.attributes.COLOR_0 !== undefined) {
    const cv = viewOf(prim.attributes.COLOR_0);
    const comps = cv.acc.type === 'VEC4' ? 4 : cv.acc.type === 'VEC3' ? 3 : 0;
    if (!comps) throw new Error('borsok: COLOR_0 не VEC3/VEC4');
    const colors = new Float32Array(cv.acc.count * 3);
    const cStride = cv.view.byteStride || comps;
    for (let i = 0; i < cv.acc.count; i++) {
      const b = cv.base + i * cStride;
      for (let k = 0; k < 3; k++) {
        colors[i * 3 + k] = cv.acc.componentType === 5121
          ? dv.getUint8(b + k) / 255
          : cv.acc.componentType === 5123
            ? dv.getUint16(b + k * 2, true) / 65535
            : dv.getFloat32(b + k * 4, true);
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  if (prim.indices !== undefined) {
    const iv = viewOf(prim.indices);
    const out = iv.acc.componentType === 5125 ? new Uint32Array(iv.acc.count)
      : iv.acc.componentType === 5123 ? new Uint16Array(iv.acc.count)
        : new Uint8Array(iv.acc.count);
    const iStride = iv.view.byteStride || (iv.acc.componentType === 5125 ? 4 : iv.acc.componentType === 5123 ? 2 : 1);
    for (let i = 0; i < iv.acc.count; i++) {
      const b = iv.base + i * iStride;
      out[i] = iv.acc.componentType === 5125 ? dv.getUint32(b, true)
        : iv.acc.componentType === 5123 ? dv.getUint16(b, true) : dv.getUint8(b);
    }
    geo.setIndex(new THREE.BufferAttribute(out, 1));
  }

  // В GLB нет NORMAL: вершины не общие между треугольниками — получаем
  // честные плоские нормали для низкополигонального борсока.
  geo.computeVertexNormals();

  // Ставим основание на y=0, центр по XZ — в ноль, и масштабируем в размер пикапа.
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.scale(BORSOK_SIZE, BORSOK_SIZE, BORSOK_SIZE);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.name = 'BorsokExperience';
  return geo;
}

export async function loadBorsokGeometry(url = BORSOK_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`borsok: ${res.status} ${url}`);
  return parseBorsokGLB(await res.arrayBuffer());
}

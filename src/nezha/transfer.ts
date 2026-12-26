import * as T from 'three';
import { clamp, texture } from './sculpt';

// The interactive shaders shade in HDR. glTF requires color factors and
// COLOR_0 in [0,1]. Move excess vertex gain into the shared diffuse map
// in linear light, leaving the original live geometry and material intact.
function albedo(source: T.Texture, scale: number) {
  const { width, height } = source.image;
  const table = Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    const v = new T.Color().setRGB(i / 255, 0, 0, T.SRGBColorSpace);
    return 255 * v.multiplyScalar(scale).convertLinearToSRGB().r;
  });
  const map = texture(width, height, (c) => {
    c.drawImage(source.image, 0, 0);
    const image = c.getImageData(0, 0, width, height);
    const p = image.data;
    for (let i = 0; i < p.length; i += 4) {
      p[i] = table[p[i]];
      p[i + 1] = table[p[i + 1]];
      p[i + 2] = table[p[i + 2]];
    }
    c.putImageData(image, 0, 0);
  });
  map.wrapS = source.wrapS;
  map.wrapT = source.wrapT;
  map.repeat.copy(source.repeat);
  return map;
}

// Convert the height maps used by Three.js to portable tangent-space normal
// maps. Use periodic derivatives for surfaces with tiled UVs.
function normalField(source: T.Texture, strength: number) {
  const { width: w, height: h } = source.image;
  const map = texture(w, h, (c) => {
    c.drawImage(source.image, 0, 0);
    const field = c.getImageData(0, 0, w, h).data;
    const result = c.createImageData(w, h);
    const out = result.data;
    const s = strength / 255;
    for (let y = 0; y < h; y++) {
      const prev = ((y - 1 + h) % h) * w,
        next = ((y + 1) % h) * w;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = s * (field[4 * (y * w + ((x + w - 1) % w))] - field[4 * (y * w + ((x + 1) % w))]);
        const b = s * (field[4 * (next + x)] - field[4 * (prev + x)]);
        const n = 127.5 / Math.sqrt(a * a + b * b + 1);
        out[i] = 127.5 + n * a;
        out[i + 1] = 127.5 + n * b;
        out[i + 2] = 127.5 + n;
        out[i + 3] = 255;
      }
    }
    c.putImageData(result, 0, 0);
  });
  map.colorSpace = T.NoColorSpace;
  map.wrapS = source.wrapS;
  map.wrapT = source.wrapT;
  map.repeat.copy(source.repeat);
  return map;
}

function frames(geo: T.BufferGeometry, tangents: boolean) {
  const { normal } = geo.attributes;
  const v = new T.Vector3(),
    axis = new T.Vector3();
  // Poles and closed lips can contain zero-area triangles.
  for (let i = 0; i < normal.count; i++) {
    v.fromBufferAttribute(normal, i);
    if (v.lengthSq() < 1e-13) v.set(0, 0, 1);
    v.normalize();
    normal.setXYZ(i, v.x, v.y, v.z);
  }
  if (!tangents) return;
  geo.computeTangents();
  const t = geo.getAttribute('tangent');
  for (let i = 0; i < t.count; i++) {
    v.fromBufferAttribute(normal, i);
    axis.fromBufferAttribute(t, i);
    axis.addScaledVector(v, -v.dot(axis));
    if (!(axis.lengthSq() > 0.000001)) {
      if (Math.abs(v.y) < 0.85) axis.set(0, 1, 0);
      else axis.set(1, 0, 0);
      axis.cross(v);
    }
    axis.normalize();
    t.setXYZW(i, axis.x, axis.y, axis.z, t.getW(i) < 0 ? -1 : 1);
  }
}

export function captureModel(actor: T.Group) {
  const copy = actor.clone();
  if (typeof actor.userData.metersPerUnit === 'number') {
    const ratio = actor.userData.metersPerUnit / actor.scale.x;
    copy.position.multiplyScalar(ratio);
    copy.scale.setScalar(actor.userData.metersPerUnit);
  }
  type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  const batches = new Map<T.MeshStandardMaterial, Surface[]>();
  const maps = new Map<T.Texture, T.Texture>();
  copy.traverse((child) => {
    if (child.userData.accessory) child.visible = true;
    if (child.userData.effect) {
      child.visible = false;
      return;
    }
    if (!(child instanceof T.Mesh) || !(child.material instanceof T.MeshStandardMaterial)) return;
    const mesh = child as Surface;
    mesh.geometry = mesh.geometry.clone();
    mesh.geometry.deleteAttribute('strand');
    if (child.userData.fullGroom) mesh.geometry.setDrawRange(0, Infinity);
    if (!batches.has(mesh.material)) batches.set(mesh.material, []);
    batches.get(mesh.material)!.push(mesh);
  });
  for (const [source, items] of batches) {
    const material = source.clone();
    // Standard glTF BLEND materials disable depth writes in most viewers.
    // Export opaque silk so the front pleat hides the one behind it.
    if (source.userData.solidWeave) {
      material.transparent = false;
      material.opacity = 1;
    }
    const glow = Math.max(1, ...material.emissive.toArray());
    material.emissive.multiplyScalar(1 / glow);
    material.emissiveIntensity *= glow;
    const tint = material.color.clone();
    if (material.vertexColors) material.color.setScalar(1);
    else material.color.multiplyScalar(1 / Math.max(1, ...tint.toArray()));
    let peak = 1;
    for (const { geometry } of items) {
      const color = geometry.attributes.color;
      if (!color) continue;
      for (let i = 0; i < color.count; i++) {
        const r = color.getX(i) * tint.r,
          g = color.getY(i) * tint.g,
          b = color.getZ(i) * tint.b;
        color.setXYZ(i, r, g, b);
        peak = Math.max(peak, r, g, b);
      }
    }
    if (peak > 1 && material.map) material.map = albedo(material.map, peak);
    if (material.bumpMap) {
      const height = material.bumpMap;
      if (!maps.has(height))
        maps.set(height, normalField(height, clamp(material.bumpScale * 212, 0.081, 0.48)));
      material.normalMap = maps.get(height)!;
      material.bumpMap = null;
      material.bumpScale = 1;
    }
    for (const mesh of items) {
      mesh.material = material;
      const color = mesh.geometry.attributes.color;
      if (color) {
        for (let i = 0; i < color.count; i++) {
          color.setXYZ(
            i,
            clamp(color.getX(i) / peak, 0, 1),
            clamp(color.getY(i) / peak, 0, 1),
            clamp(color.getZ(i) / peak, 0, 1),
          );
        }
      }
      frames(mesh.geometry, !!material.normalMap);
    }
  }
  copy.updateMatrixWorld(true);
  return copy;
}

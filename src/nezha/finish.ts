import * as T from 'three';
import { TAU, sin, clamp, texture, m } from './sculpt';

// Surface detail is made once, in UV space. The same maps travel with the GLB.
export function randomSource(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function field(size: number, height: (x: number, y: number) => number, repeat: number) {
  const t = texture(size, size, (c) => {
    const data = c.createImageData(size, size);
    for (let y = 0, i = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n = clamp(height(x, y), 0, 255);
        data.data[i++] = n;
        data.data[i++] = n;
        data.data[i++] = n;
        data.data[i++] = 255;
      }
    }
    c.putImageData(data, 0, 0);
  });
  t.colorSpace = T.NoColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  return t;
}
const random = randomSource(712);
const pores = field(256, () => 76 + random() * 136, 4);
const weave = field(
  512,
  (x, y) => {
    const u = (x * TAU) / 4,
      v = (y * TAU) / 4;
    return 126 + 42 * sin(u) + 39 * sin(v) + 28 * sin(0.5 * (u + v)) + 49 * (random() - 0.5);
  },
  3,
);
const brush = field(
  512,
  (x, y) => 176 + 49 * random() + 16 * sin(y * 2.2 + sin(x * 0.02)) + 11 * sin(0.06 * x + 0.11 * y),
  2,
);
const fiber = Array.from({ length: 1024 }, () => 41 + 159 * random());
const hairMap = field(
  1024,
  (x, y) => {
    const j = x + 2.2 * sin((y * TAU) / 1024 + x * 0.025) + 0.32 * sin(y * 0.021 + x * 0.04);
    const i = Math.floor(j);
    return (
      T.MathUtils.lerp(fiber[i & 1023], fiber[(i + 1) & 1023], j - i) + 14 * sin(0.04 * x) + random() * 17
    );
  },
  1,
);

export function complexionMaterial(mat: T.MeshStandardMaterial) {
  mat.roughness = 0.64;
  mat.bumpMap = pores;
  mat.bumpScale = 0.00068;
  // Diffuse wrap is deliberately wavelength-dependent. Keep the regular
  // specular response and occlusion so the silhouette retains its modelling.
  mat.onBeforeCompile = (shader) => {
    const lighting = T.ShaderChunk.lights_physical_pars_fragment.replace(
      'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
      `vec3 scatter = vec3(0.46, 0.22, 0.14);
       vec3 wrap = max(vec3(0.), (dot(geometryNormal, directLight.direction) + scatter) / (1.0 + scatter));
       reflectedLight.directDiffuse += directLight.color * wrap * BRDF_Lambert(material.diffuseColor);`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_pars_fragment>',
      lighting,
    );
  };
  return mat;
}

export function cloth(mat: T.MeshStandardMaterial) {
  mat.roughness = 0.68;
  mat.metalness = 0.015;
  mat.bumpMap = weave;
  mat.bumpScale = 0.0013;
  return mat;
}
export function finish() {
  [m.ear, m.skin, m.lip].forEach(complexionMaterial);
  [m.red, m.coral, m.silk, m.wine, m.ivory, m.blue].forEach(cloth);
  for (const metal of [m.gold, m.bronze, m.edge, m.steel, m.dark, m.teal]) {
    metal.bumpMap = brush;
    metal.bumpScale = 0.00145;
    metal.roughnessMap = brush;
    metal.roughness += 0.148;
    metal.metalness = Math.max(0.73, metal.metalness);
  }
  for (const mat of [m.hair, m.glint, m.night]) {
    mat.map = hairMap;
    mat.bumpMap = hairMap;
    mat.bumpScale = 0.0017;
    mat.metalness = 0.04;
    mat.roughness = mat === m.hair ? 0.565 : 0.74;
  }
  m.hair.color.setHex(0x231d2a);
  m.night.color.setHex(0x100e18);
  m.gold.color.setHex(0xe4983c);
  m.edge.color.setHex(0xffd58a);
  m.silk.color.setHex(0xca0c1b);
  m.ink.roughness = 0.83;
  m.skin.color.setHex(0xe99a72);
}

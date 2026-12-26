import * as T from 'three';
import { sin, cos, TAU, texture, paint, clamp } from '../sculpt';
import { randomSource } from '../finish';

// The albedo, metal wear and textile relief are in surface UV space, so all
// details remain attached in a turntable view and when exported as glTF.
function field(n: number, fn: (x: number, y: number) => number, frequency: number, metallic = false) {
  const t = texture(n, n, (c) => {
    const a = c.createImageData(n, n);
    for (let y = 0, i = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const v = clamp(fn(x, y), 0, 255);
        a.data[i++] = v;
        a.data[i++] = v;
        a.data[i++] = metallic ? 255 : v;
        a.data[i++] = 255;
      }
    c.putImageData(a, 0, 0);
  });
  t.colorSpace = T.NoColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(frequency, frequency);
  return t;
}
const rand = randomSource(4511);
const pore = field(256, () => 55 + rand() * 140, 5);
const thread = field(
  512,
  (x, y) =>
    135 +
    39 * cos((TAU * x) / 4) +
    46 * sin((TAU * y) / 4) +
    31 * sin((TAU * (x - y)) / 8) +
    77 * (rand() - 0.5),
  4,
);
const metal = field(
  512,
  (x, y) => 175 + 52 * rand() + 15 * sin(y * 1.1 + x * 0.031) + 19 * sin(y * 0.32 + sin(x * 0.1)),
  2,
  true,
);

export function flesh(name: string, color = 0xffffff, tinted = true) {
  const mat = paint(name, color, 0.677);
  mat.vertexColors = tinted;
  mat.bumpMap = pore;
  mat.bumpScale = 0.00112;
  // Approximate the broader red diffusion lobe of skin, leaving the
  // specular lobe, geometric shadows and occlusion untouched.
  mat.onBeforeCompile = (shader) => {
    const lighting = T.ShaderChunk.lights_physical_pars_fragment.replace(
      'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
      `vec3 scatter = vec3(0.254, 0.16, 0.108);
       vec3 wrap = max(vec3(0.), (dot(geometryNormal, directLight.direction)+scatter) / (1.0+scatter));
       float rim = pow(1.-saturate(dot(geometryNormal,geometryViewDir)),3.);
       float grazing = smoothstep(.27,.72,-dot(geometryViewDir,directLight.direction));
       vec3 edge = (rim*grazing)*vec3(.154,.074,.037);
       reflectedLight.directDiffuse += directLight.color * wrap * (BRDF_Lambert(material.diffuseColor)+edge);`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', lighting)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = .437;');
  };
  return mat;
}

export function fabric(name: string, color: number, rough = 0.76) {
  const mat = paint(name, color, rough);
  mat.bumpMap = thread;
  mat.bumpScale = 0.0022;
  return mat;
}
export function alloy(name: string, color: number, rough = 0.46) {
  const mat = paint(name, color, rough, 0.84);
  mat.roughnessMap = mat.metalnessMap = metal;
  mat.bumpMap = metal;
  mat.bumpScale = 0.0019;
  return mat;
}

export const brass = alloy('古金', 0xb8782b, 0.498);
export const lightGold = alloy('掐丝金', 0xf4c465, 0.385);
export const copper = alloy('乌铜', 0x5a2e18, 0.588);
export const steel = alloy('精钢', 0xedd8ac, 0.351);
export const onyx = alloy('乌金', 0x38241c, 0.571);
export const scarlet = fabric('绛绡', 0x8d1110);
export const vermilion = fabric('朱绫', 0xc02516, 0.658);
export const burgundy = fabric('暗绯', 0x420905);
export const goldSilk = fabric('绣金', 0xc47826, 0.574);
export const nail = flesh('甲片', 0xdf9d7a, false);
export const skin = flesh('肤色');
export const plainSkin = flesh('暖肤', 0xe4a57a, false);
export const footSkin = flesh('足部');
// A baked, tileable mix of mottling, freckles and fine pigment variation.
// Keep this in the skin material so the details survive a glTF export.
function pigment() {
  const seed = randomSource(2047);
  const size = 768;
  const layers = [8, 24, 61, 141, 311].map((n) => ({
    n,
    noise: Float32Array.from({ length: n * n }, () => seed() - 0.5),
  }));
  function fbm(u: number, v: number) {
    let f = 0;
    for (const { noise, n } of layers) {
      const x = Math.floor(n * u),
        y = Math.floor(n * v),
        x1 = (x + 1) % n,
        y1 = (y + 1) % n;
      const a = n * u - x,
        b = n * v - y;
      const lo = noise[y * n + x] * (1 - a) + noise[y * n + x1] * a;
      const hi = noise[y1 * n + x] * (1 - a) + noise[y1 * n + x1] * a;
      f += lo * (1 - b) + hi * b;
    }
    return f;
  }
  const tint = texture(size, size, (c) => {
    const image = c.createImageData(size, size);
    for (let y = 0, i = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const n = fbm(x / size, y / size);
        const speckle = seed() - 0.5;
        const grain = 241 + 10 * n + 23 * speckle;
        image.data[i++] = grain + 0.8;
        image.data[i++] = grain + n * 4 - 1;
        image.data[i++] = grain + n * 7 - 2;
        image.data[i++] = 255;
      }
    c.putImageData(image, 0, 0);
    for (let j = 0; j < 2387; j++) {
      const radius = 0.33 + 2.97 * seed() ** 4,
        x = seed() * size,
        y = seed() * size;
      c.beginPath();
      c.ellipse(x, y, radius, radius * 0.69, TAU * seed(), 0, TAU);
      c.fillStyle = 'rgba(114,52,31,' + (0.047 + 0.27 * seed() ** 2) + ')';
      c.fill();
    }
  });
  tint.wrapS = tint.wrapT = T.RepeatWrapping;
  return tint;
}
const skinColor = pigment();
skin.map = footSkin.map = skinColor;
skin.color.setScalar(1.085);
footSkin.color.copy(skin.color);

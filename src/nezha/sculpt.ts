// Local coordinates use +Y up and +Z towards the viewer. Profiles are in model units.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Point = [number, number, number];
export type Parent = T.Object3D;
export type Finish = T.Material;
export type Animator = (time: number) => void;
export const { PI, sin, cos, abs, sqrt, pow, exp } = Math;
export const TAU = PI * 2;
export const { clamp, lerp, smoothstep } = T.MathUtils;
export const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const tuple = (v: T.Vector3): Point => [v.x, v.y, v.z];
export const curve = (pts: Point[]) => new T.CatmullRomCurve3(pts.map((p) => vec(...p)));
export const bell = (x: number, d: number) => exp(-((x / d) ** 2));

export function paint(name: string, color: number, roughness = 0.48, metalness = 0) {
  return new T.MeshStandardMaterial({ name, color, roughness, metalness, side: T.DoubleSide });
}
export const m = {
  skin: paint('暖玉', 0xffb389, 0.6),
  ear: paint('耳廓', 0xe87d61, 0.57),
  lip: paint('胭脂', 0xbb4142),
  line: paint('唇线', 0x5c1820),
  hair: paint('青丝', 0x151326, 0.36, 0.16),
  night: paint('墨发', 0x0b0814, 0.42, 0.1),
  glint: paint('发丝', 0x30283d, 0.35, 0.23),
  ink: paint('墨', 0x110713, 0.64),
  silk: paint('朱砂', 0xe31425, 0.39, 0.11),
  red: paint('绛纱', 0xa6061b, 0.44, 0.1),
  coral: paint('丹霞', 0xff4933, 0.36, 0.14),
  wine: paint('紫檀', 0x510b23, 0.43),
  gold: paint('鎏金', 0xffad37, 0.27, 0.8),
  edge: paint('金丝', 0xffdb7b, 0.23, 0.74),
  bronze: paint('赤金', 0xb64c16, 0.32, 0.7),
  dark: paint('玄铁', 0x211b30, 0.34, 0.47),
  blue: paint('靛青', 0x142940, 0.45, 0.14),
  teal: paint('石青', 0x00606a, 0.37, 0.34),
  jade: paint('碧玉', 0x0fd0b3, 0.19, 0.41),
  ruby: paint('红玛瑙', 0xd40019, 0.18, 0.57),
  ivory: paint('云锦', 0xffeacd, 0.56, 0.04),
  steel: paint('寒铁', 0xddecff, 0.21, 0.83),
};

export function group(parent: Parent, name: string, at: Point = [0, 0, 0]) {
  const g = new T.Group();
  g.name = name;
  g.position.set(...at);
  parent.add(g);
  return g;
}
export function mesh(parent: Parent, mat: Finish, geo: T.BufferGeometry, at: Point = [0, 0, 0]) {
  const obj = new T.Mesh(geo, mat);
  obj.position.set(...at);
  obj.name = mat.name;
  obj.castShadow = obj.receiveShadow = true;
  parent.add(obj);
  return obj;
}
export function oval(parent: Parent, mat: Finish, at: Point, scale: Point, seg = 24) {
  const obj = mesh(parent, mat, new T.SphereGeometry(1, seg, Math.ceil(seg * 0.7)), at);
  obj.scale.set(...scale);
  return obj;
}
export function ring(
  parent: Parent,
  mat: Finish,
  at: Point,
  r: number,
  tube: number,
  flat = false,
  segments = 64,
) {
  const obj = mesh(parent, mat, new T.TorusGeometry(r, tube, 10, segments), at);
  if (flat) obj.rotation.x = PI / 2;
  return obj;
}
export function axis(parent: Parent, name: string, a: Point, b: Point) {
  const g = group(parent, name, a);
  const d = vec(...b).sub(g.position);
  const len = d.length();
  g.quaternion.setFromUnitVectors(vec(0, 1, 0), d.normalize());
  return { g, len };
}

// Cubic interpolation through a row of samples with endpoint tangent extension.
export function sample(values: number[], t: number) {
  const f = clamp(t, 0, 1) * (values.length - 1);
  const i = Math.min(Math.floor(f), values.length - 2);
  const b = values[i],
    c = values[i + 1],
    u = f - i;
  const m0 = 0.5 * (c - (values[i - 1] ?? 2 * b - c));
  const m1 = 0.5 * ((values[i + 2] ?? 2 * c - b) - b);
  return b + u * (m0 + u * (3 * (c - b) - 2 * m0 - m1 + u * (2 * (b - c) + m0 + m1)));
}

type Surface = (u: number, v: number) => T.Vector3;
type Tint = (u: number, v: number, p: T.Vector3) => T.Color;
export function grid(cols: number, rows: number, point: Surface, tint?: Tint, flip = false) {
  const geo = new T.BufferGeometry(),
    index = [],
    pos = [],
    uv = [],
    colors = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols,
        v = j / rows,
        p = point(u, v);
      pos.push(p.x, p.y, p.z);
      uv.push(u, v);
      if (tint) {
        const color = tint(u, v, p);
        colors.push(color.r, color.g, color.b);
      }
      if (i === 0 || j === 0) continue;
      const d = j * (cols + 1) + i,
        c = d - 1,
        b = d - cols - 1,
        a = b - 1;
      if (flip) index.push(a, c, b, c, d, b);
      else index.push(a, b, c, c, b, d);
    }
  }
  geo.setIndex(index);
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  if (tint) geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

// Sweep an ellipse along a spline. ref is the preferred surface normal at the front.
export function strand(
  parent: Parent,
  mat: Finish,
  pts: Point[],
  width: number[] | number,
  depth = 1,
  ref: Point = [0, 0, 1],
  rows = 24,
  cols = 10,
  twist = 0,
) {
  const path = curve(pts);
  const normal = vec(...ref);
  const frames = Array.from({ length: rows + 1 }, (_, i) => {
    const v = i / rows,
      t = path.getTangent(v);
    let x = vec().crossVectors(t, normal);
    if (x.lengthSq() < 1e-7) x = vec().crossVectors(t, vec(1, 0, 0));
    x.normalize().applyAxisAngle(t, v * twist);
    const r = typeof width === 'number' ? width : Math.max(0.0001, sample(width, v));
    return { p: path.getPoint(v), x: x.multiplyScalar(r), z: vec().crossVectors(x, t).multiplyScalar(depth) };
  });
  return mesh(
    parent,
    mat,
    grid(cols, rows, (u, v) => {
      const { p, x, z } = frames[Math.round(v * rows)];
      return p
        .clone()
        .addScaledVector(x, sin(u * TAU))
        .addScaledVector(z, cos(u * TAU));
    }),
  );
}

// Profile: [height, half width, half depth, front offset, lateral offset].
export type Section = [number, number, number?, number?, number?];
export function loft(
  parent: Parent,
  mat: Finish,
  profile: Section[],
  cols = 48,
  rows = 32,
  sculpt?: (p: T.Vector3, angle: number, v: number) => void,
) {
  const h = profile.map((p) => p[0]),
    w = profile.map((p) => p[1]),
    d = profile.map((p) => p[2] ?? p[1]);
  const z = profile.map((p) => p[3] ?? 0),
    x = profile.map((p) => p[4] ?? 0);
  return mesh(
    parent,
    mat,
    grid(cols, rows, (u, v) => {
      const a = TAU * (u - 0.5);
      const p = vec(sample(x, v) + sin(a) * sample(w, v), sample(h, v), sample(z, v) + cos(a) * sample(d, v));
      sculpt?.(p, a, v);
      return p;
    }),
  );
}

export function band(parent: Parent, mat: Finish, y: number, r: number, h: number, bevel = 0.012) {
  const b = Math.min(bevel, h * 0.35);
  return loft(
    parent,
    mat,
    [
      [y - h / 2, r - b * 2],
      [y - h / 2, r - b * 0.5],
      [y - h / 2 + b, r],
      [y + h / 2 - b, r],
      [y + h / 2, r - b * 0.5],
      [y + h / 2, r - b * 2],
    ],
    32,
    12,
  );
}

// Bake static assemblies by finish. Keep animated groups separate.
export function bake(root: T.Group) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert(),
    buckets = new Map<Finish, T.BufferGeometry[]>();
  root.traverse((child) => {
    if (!(child instanceof T.Mesh)) return;
    const mat = child.material;
    if (!buckets.has(mat)) buckets.set(mat, []);
    const geo = child.geometry.applyMatrix4(inverse.clone().multiply(child.matrixWorld));
    buckets.get(mat)!.push(geo);
  });
  root.clear();
  for (const [mat, items] of buckets) {
    const geo = items.length === 1 ? items[0] : mergeGeometries(items)!;
    mesh(root, mat, geo);
    if (items.length > 1) items.forEach((g) => g.dispose());
  }
}

export function texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

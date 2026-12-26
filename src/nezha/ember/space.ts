// Landmarks are authored on the 1122 × 1402 approved design, with +Z towards
// the camera. Y becomes up here. All three axes have the same scale.
import * as T from 'three';
import {
  cos,
  sin,
  vec,
  tuple,
  sample,
  type Point,
  type Parent,
  group,
  mesh,
  grid,
  curve,
  TAU,
} from '../sculpt';

export const at = (x: number, y: number, z = 0): Point => [x - 561, 1250 - y, z];
export const spot = (x: number, y: number, z = 0) => vec(...at(x, y, z));
export const points = (...p: Point[]) => p.map(([x, y, z]) => at(x, y, z));
export const metersPerUnit = 1.8 / 1035;

export function around(parent: Parent, name: string, origin: Point) {
  const pivot = group(parent, name, origin);
  const model = group(pivot, name + ' · 形', tuple(vec(...origin).negate()));
  return { pivot, model };
}

// Smooth periodic UV seams on a closed section without welding its UVs.
export function seal(geo: T.BufferGeometry, cols: number) {
  const n = geo.getAttribute('normal');
  const a = vec(),
    b = vec();
  for (let i = 0; i < n.count; i += cols + 1) {
    a.fromBufferAttribute(n, i)
      .add(b.fromBufferAttribute(n, i + cols))
      .normalize();
    n.setXYZ(i, a.x, a.y, a.z);
    n.setXYZ(i + cols, a.x, a.y, a.z);
  }
  return geo;
}

export function sweep(
  parent: Parent,
  mat: T.Material,
  path: Point[],
  span: number[],
  depth: number[],
  options: {
    rows?: number;
    cols?: number;
    roll?: number[];
    ref?: Point;
    relief?: (v: number, a: number) => number;
    color?: (v: number, a: number) => T.Color;
  } = {},
) {
  const { rows = 42, cols = 24, roll, ref = [0, 0, 1], relief, color } = options;
  const spline = curve(path);
  const frames = Array.from({ length: rows + 1 }, (_, i) => {
    const v = i / rows,
      t = spline.getTangent(v);
    const x = vec().crossVectors(t, vec(...ref));
    if (x.lengthSq() < 0.00001) x.crossVectors(t, vec(1, 0, 0));
    x.normalize();
    if (roll) x.applyAxisAngle(t, sample(roll, v));
    return {
      center: spline.getPoint(v),
      width: x.clone().multiplyScalar(Math.max(0.01, sample(span, v))),
      depth: vec()
        .crossVectors(x, t)
        .multiplyScalar(Math.max(0.01, sample(depth, v))),
    };
  });
  const shape = grid(
    cols,
    rows,
    (u, v) => {
      const { center, width, depth } = frames[Math.round(v * rows)];
      const a = u * TAU,
        r = 1 + (relief?.(v, a) ?? 0);
      return center
        .clone()
        .addScaledVector(width, sin(a) * r)
        .addScaledVector(depth, cos(a) * r);
    },
    color ? (u, v) => color(v, u * TAU) : undefined,
  );
  return mesh(parent, mat, seal(shape, cols));
}

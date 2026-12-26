import * as T from 'three';
import { arms } from './anatomy';
import { vec } from '../sculpt';

// Join the fine finger lattice to the coarser arm lattice. Cutting both
// closed surfaces gives us two rings with different edge counts. A zipper
// triangulation and a few constrained relaxation passes make one skin
// with shared vertices, at the same cost as animating two separate skins.
export function joinWrist(arm: T.BufferGeometry, grip: T.BufferGeometry, frame: T.Matrix4) {
  const { wrist, elbow } = arms[1];
  const axis = elbow.clone().sub(wrist).normalize();
  const right = vec()
    .crossVectors(axis, vec(0, 0, 1))
    .normalize();
  const up = vec().crossVectors(axis, right);
  const points: T.Vector3[] = [],
    tones: T.Vector3[] = [],
    faces: number[] = [];
  const n = vec();
  function cut(geo: T.BufferGeometry, height: number, proximal: boolean) {
    const { position, color } = geo.attributes;
    const indices = geo.index!.array;
    const vertex = new Int32Array(position.count).fill(-1);
    const near: boolean[] = [];
    for (let i = 0; i < position.count; i++) {
      n.fromBufferAttribute(position, i).sub(wrist);
      const h = n.dot(axis) - height;
      const local = n.lengthSq() < 55 ** 2;
      if (proximal ? local && h < 0 : h > 0) continue;
      near[points.length] = local && Math.abs(h) < 4.8;
      vertex[i] = points.length;
      points.push(vec().fromBufferAttribute(position, i));
      tones.push(vec().fromBufferAttribute(color, i));
    }
    const edges = new Map<number, [number, number]>();
    function side(a: number, b: number) {
      if (!near[a] || !near[b]) return;
      if (!edges.delete(b * 1000000 + a)) edges.set(a * 1000000 + b, [a, b]);
    }
    for (let i = 0; i < indices.length; i += 3) {
      const a = vertex[indices[i]],
        b = vertex[indices[i + 1]],
        c = vertex[indices[i + 2]];
      if (a < 0 || b < 0 || c < 0) continue;
      faces.push(a, b, c);
      side(a, b);
      side(b, c);
      side(c, a);
    }
    const next = new Map<number, number>(edges.values());
    const ring = [...next.keys()];
    if (ring.length < 16 || ring.length !== edges.size) throw Error('Open wrist section');
    const loop = [ring[0]];
    for (let i = 1; i < ring.length; i++) loop.push(next.get(loop[i - 1])!);
    if (new Set(loop).size !== ring.length || next.get(loop[loop.length - 1]) !== loop[0])
      throw Error('Broken wrist loop');
    if (!proximal) loop.reverse();
    return loop;
  }
  const upper = cut(arm, 16, true);
  const gripStart = points.length;
  const lower = cut(grip.applyMatrix4(frame), 6, false);
  const angle = (i: number) => {
    n.copy(points[i]).sub(wrist);
    return Math.atan2(n.dot(up), n.dot(right));
  };
  // Align starting vertices by angle and use perimeter distance to
  // match rings, even when the voxel boundary doubles back a little.
  const start = angle(upper[0]);
  let closest = 0;
  for (let j = 1; j < lower.length; j++) {
    if (Math.cos(angle(lower[j]) - start) > Math.cos(angle(lower[closest]) - start)) closest = j;
  }
  lower.push(...lower.splice(0, closest));
  function fractions(loop: number[]) {
    const f = [0];
    for (let i = 0; i < loop.length; i++) {
      f.push(f[i] + points[loop[i]].distanceTo(points[loop[(i + 1) % loop.length]]));
    }
    return f.map((x) => x / f[loop.length]);
  }
  function segment(loop: number[], f: number[], v: number) {
    let i = 0;
    while (f[i + 1] < v) i++;
    return points[loop[i]].clone().lerp(points[loop[(i + 1) % loop.length]], (v - f[i]) / (f[i + 1] - f[i]));
  }
  const fa = fractions(upper),
    fb = fractions(lower);
  const active = [...upper, ...lower];
  function bridge(a: number[], b: number[]) {
    const af = fractions(a),
      bf = fractions(b);
    let i = 0,
      j = 0;
    while (i < a.length || j < b.length) {
      const x = a[i % a.length],
        y = b[j % b.length];
      if (j === b.length || (i < a.length && af[i + 1] < bf[j + 1])) faces.push(x, y, a[++i % a.length]);
      else faces.push(x, y, b[++j % b.length]);
    }
  }
  let prev = upper;
  for (let k = 1; k < 6; k++) {
    const ring: number[] = [];
    const count = Math.round(T.MathUtils.lerp(upper.length, lower.length, k / 6));
    for (let j = 0; j < count; j++) {
      const v = j / count;
      const p = segment(upper, fa, v).lerp(segment(lower, fb, v), k / 6);
      ring.push(points.length);
      active.push(points.length);
      points.push(p);
      tones.push(
        tones[upper[Math.floor(v * upper.length)]]
          .clone()
          .lerp(tones[lower[Math.floor(v * lower.length)]], k / 6),
      );
    }
    bridge(prev, ring);
    prev = ring;
  }
  bridge(prev, lower);
  const adjacent = new Map<number, Set<number>>(active.map((i) => [i, new Set()]));
  for (let i = 0; i < faces.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const neighbours = adjacent.get(faces[i + j]);
      if (neighbours) neighbours.add(faces[i + ((j + 1) % 3)]).add(faces[i + ((j + 2) % 3)]);
    }
  }
  const sums = active.map(() => vec());
  for (let pass = 0; pass < 7; pass++) {
    active.forEach((i, j) => {
      const neighbours = adjacent.get(i)!;
      const p = sums[j].set(0, 0, 0);
      for (const k of neighbours) p.add(points[k]);
      p.divideScalar(neighbours.size);
    });
    active.forEach((i, j) => points[i].lerp(sums[j], 0.49));
  }
  // Omit any grid samples left isolated by a cut through a corner.
  const map = new Int32Array(points.length);
  for (const i of faces) map[i] = 1;
  let count = 0,
    firstGrip = 0;
  for (let i = 0; i < map.length; i++) {
    if (i === gripStart) firstGrip = count;
    if (map[i]) map[i] = ++count;
  }
  const pos = new Float32Array(count * 3);
  const rgb = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < points.length; i++) {
    const index = map[i] - 1;
    if (index < 0) continue;
    const p = points[i];
    p.toArray(pos, 3 * index);
    tones[i].toArray(rgb, 3 * index);
    uv[2 * index] = p.x;
    uv[2 * index + 1] = p.y + 0.33 * p.z;
  }
  const joined = new T.BufferGeometry();
  joined.setIndex(faces.map((i) => map[i] - 1));
  joined.setAttribute('position', new T.BufferAttribute(pos, 3));
  joined.setAttribute('color', new T.BufferAttribute(rgb, 3));
  joined.setAttribute('uv', new T.BufferAttribute(uv, 2));
  joined.computeVertexNormals();
  return { joined, gripStart: firstGrip };
}

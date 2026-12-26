import * as T from 'three';
import { type Point, clamp, vec } from './sculpt';

export type Joint = [number, number, number, number];
type Tone = (x: number, y: number, z: number) => T.Color;

// Sample only the bounds of each anatomical feature, then build a single
// continuous skin using surface nets, one vertex per intersected cell.
export function volume(origin: Point, size: Point, step: number, tone: Tone) {
  const [nx, ny, nz] = size.map((t) => 1 + Math.ceil(t / step));
  const field = new Float32Array(nx * ny * nz).fill(1e4);
  const row = nx,
    slab = nx * ny;
  function segment(a: Joint, b: Joint, k: number) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const inv = 1 / Math.max(ux * ux + uy * uy + uz * uz, 1e-9);
    const pad = Math.max(a[3], b[3]) + k + step * 2;
    const lo = origin.map((o, i) => Math.max(0, Math.floor((Math.min(a[i], b[i]) - pad - o) / step)));
    const hi = origin.map((o, i) =>
      Math.min([nx, ny, nz][i], Math.ceil((Math.max(a[i], b[i]) + pad - o) / step)),
    );
    for (let z = lo[2]; z < hi[2]; z++)
      for (let y = lo[1]; y < hi[1]; y++)
        for (let x = lo[0]; x < hi[0]; x++) {
          const i = z * slab + y * row + x;
          const px = x * step + origin[0] - a[0],
            py = y * step + origin[1] - a[1],
            pz = z * step + origin[2] - a[2];
          const t = clamp((px * ux + py * uy + pz * uz) * inv, 0, 1);
          const d =
            Math.sqrt((px - t * ux) ** 2 + (py - t * uy) ** 2 + (pz - t * uz) ** 2) -
            a[3] -
            t * (b[3] - a[3]);
          const f = field[i],
            h = Math.max(0, k - Math.abs(d - f));
          field[i] = Math.min(d, f) - (0.25 * h * h) / k;
        }
  }
  function stroke(k: number, ...p: Joint[]) {
    for (let j = 1; j < p.length; j++) segment(p[j - 1], p[j], k);
  }
  function carve(min: Point, max: Point, k: number, distance: (x: number, y: number, z: number) => number) {
    const lo = origin.map((o, i) => Math.max(0, Math.floor((min[i] - o) / step)));
    const hi = origin.map((o, i) => Math.min([nx, ny, nz][i], Math.ceil((max[i] - o) / step)));
    for (let z = lo[2]; z < hi[2]; z++)
      for (let y = lo[1]; y < hi[1]; y++)
        for (let x = lo[0]; x < hi[0]; x++) {
          const i = z * slab + y * row + x;
          const d = distance(x * step + origin[0], y * step + origin[1], z * step + origin[2]);
          const f = field[i],
            h = Math.max(0, k - Math.abs(d - f));
          field[i] = Math.min(d, f) - (0.25 * h * h) / k;
        }
  }
  // With one surface-net vertex per cell, a face whose four samples
  // alternate signs would join four triangles along a single edge.
  // Resolve these sparse saddles before extraction. Each change grows
  // the interior by one sample, so the local repair always terminates.
  function separateEdges() {
    const todo: number[] = [];
    const check = (i: number, a: number, b: number) => {
      if (field[i + a] < 0 || field[i + b] < 0 || field[i + a + b] >= 0) return;
      const fill = field[i + a] < field[i + b] ? i + a : i + b;
      field[fill] = -0.16 * step;
      todo.push(fill);
    };
    function visit(i: number) {
      if (field[i + 1] >= 0) {
        check(i, 1, row);
        check(i, 1, -row);
        check(i, 1, slab);
        check(i, 1, -slab);
      }
      if (field[i - 1] >= 0) {
        check(i, -1, row);
        check(i, -1, -row);
        check(i, -1, slab);
        check(i, -1, -slab);
      }
      if (field[i + row] >= 0) {
        check(i, row, slab);
        check(i, row, -slab);
      }
      if (field[i - row] >= 0) {
        check(i, -row, slab);
        check(i, -row, -slab);
      }
    }
    for (let i = slab + row + 1; i < field.length - slab - row - 1; i++) if (field[i] < 0) visit(i);
    while (todo.length) visit(todo.pop()!);
  }
  function surface(smoothing = 0, resolveSaddles = false) {
    if (resolveSaddles) separateEdges();
    // Each cell which crosses zero contributes one vertex at the mean of
    // the edge crossings. Adjacent cells form a quad around each cut edge.
    const stride = [1, row, slab],
      corners = [0, 1, row, row + 1, slab, slab + 1, slab + row, slab + row + 1];
    const ids = new Int32Array(field.length);
    // With opposite corners on their own, the cell contains two disjoint
    // patches. Keep an extra vertex and direct each incident edge to the
    // corresponding patch, including quads completed by later cells.
    const diagonal = new Map<number, number>();
    const split = [129, 66, 36, 24];
    function pointFor(cell: number, a: number, b: number) {
      const extra = diagonal.get(cell);
      return ids[cell] + Number(extra === a || extra === b);
    }
    const xyz: number[] = [],
      uv: number[] = [],
      color: number[] = [],
      indices: number[] = [];

    for (let z = 0; z < nz - 1; z++)
      for (let y = 0; y < ny - 1; y++)
        for (let x = 0; x < nx - 1; x++) {
          const i = z * slab + y * row + x;
          let pattern = 0;
          for (let j = 0; j < 8; j++) if (field[i + corners[j]] < 0) pattern |= 1 << j;
          if (pattern === 0 || pattern === 255) continue;
          let dx = 0,
            dy = 0,
            dz = 0,
            count = 0;
          for (let j = 0; j < 8; j++)
            for (let axis = 0; axis < 3; axis++) {
              const bit = 1 << axis;
              if ((j & bit) !== 0) continue;
              const a = field[i + corners[j]],
                b = field[i + corners[j] + stride[axis]];
              if (a < 0 === b < 0) continue;
              const t = a / (a - b);
              dx += (j & 1) + (axis === 0 ? t : 0);
              dy += ((j >> 1) & 1) + (axis === 1 ? t : 0);
              dz += ((j >> 2) & 1) + (axis === 2 ? t : 0);
              count++;
            }
          const id = (ids[i] = xyz.length / 3);
          const px = origin[0] + (x + dx / count) * step,
            py = origin[1] + (y + dy / count) * step,
            pz = origin[2] + (z + dz / count) * step;
          xyz.push(px, py, pz);
          uv.push(px, py + pz * 0.33);
          const c = tone(px, py, pz);
          color.push(c.r, c.g, c.b);
          if (resolveSaddles) {
            const corner = split.indexOf(pattern);
            const chosen = corner === -1 ? split.indexOf(255 - pattern) : corner;
            if (chosen !== -1) {
              const sample = i + corners[chosen],
                v = field[sample];
              const second = [0, 0, 0];
              for (let k = 0; k < 3; k++) {
                const bit = 1 << k,
                  sign = (chosen & bit) !== 0 ? -1 : 1;
                const t = v / (v - field[sample + sign * stride[k]]);
                second[k] = origin[k] + ([x, y, z][k] + (sign < 0 ? 1 : 0) + (sign * t) / 3) * step;
              }
              const [sx, sy, sz] = second;
              xyz[3 * id] = 2 * px - sx;
              xyz[3 * id + 1] = 2 * py - sy;
              xyz[3 * id + 2] = 2 * pz - sz;
              uv[2 * id] = 2 * px - sx;
              uv[2 * id + 1] = 2 * py - sy + 0.33 * (2 * pz - sz);
              xyz.push(sx, sy, sz);
              uv.push(sx, sy + sz * 0.33);
              color.push(c.r, c.g, c.b);
              diagonal.set(i, sample);
            }
          }
          for (let axis = 0; axis < 3; axis++) {
            if (field[i] < 0 === field[i + stride[axis]] < 0) continue;
            const j = stride[(axis + 1) % 3],
              k = stride[(axis + 2) % 3];
            const end = i + stride[axis];
            const a = diagonal.size ? pointFor(i, i, end) : id,
              b = diagonal.size ? pointFor(i - j, i, end) : ids[i - j],
              c = diagonal.size ? pointFor(i - j - k, i, end) : ids[i - j - k],
              d = diagonal.size ? pointFor(i - k, i, end) : ids[i - k];
            if (field[i] < 0) indices.push(a, b, c, a, c, d);
            else indices.push(a, d, c, a, c, b);
          }
        }
    const geo = new T.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new T.Float32BufferAttribute(color, 3));
    if (smoothing) {
      const p = geo.getAttribute('position');
      const sums = Array.from({ length: p.count }, () => vec());
      const counts = new Uint16Array(p.count);
      const v = vec();
      for (let k = 0; k < smoothing; k++) {
        const index = geo.index!;
        for (let i = 0; i < index.count; i += 3) {
          for (let j = 0; j < 3; j++) {
            const a = index.getX(i + j),
              b = index.getX(i + ((j + 1) % 3));
            sums[a].add(v.fromBufferAttribute(p, b));
            counts[a]++;
          }
        }
        sums.forEach((s, i) => {
          if (counts[i]) {
            v.fromBufferAttribute(p, i).lerp(s.divideScalar(counts[i]), 0.52);
            p.setXYZ(i, v.x, v.y, v.z);
            s.set(0, 0, 0);
            counts[i] = 0;
          }
        });
      }
    }
    geo.computeVertexNormals();
    return geo;
  }
  return { stroke, surface, carve };
}

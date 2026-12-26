import type * as T from 'three';

// Area-weighted normals for the dense, indexed float grids that move each
// frame. Preserve face order and Float32 accumulation so the result matches
// BufferGeometry.computeVertexNormals, including degenerate eyelid triangles.
export function refreshNormals(geometry: T.BufferGeometry) {
  const { position, normal } = geometry.attributes;
  const index = geometry.index;
  if (
    !index ||
    !normal ||
    'isInterleavedBufferAttribute' in position ||
    'isInterleavedBufferAttribute' in normal ||
    position.itemSize !== 3 ||
    normal.itemSize !== 3 ||
    !(position.array instanceof Float32Array) ||
    !(normal.array instanceof Float32Array)
  ) {
    geometry.computeVertexNormals();
    return;
  }
  const indices = index.array,
    p = position.array,
    n = normal.array;
  n.fill(0);
  for (let j = 0; j < indices.length; j += 3) {
    const a = 3 * indices[j],
      b = 3 * indices[j + 1],
      c = 3 * indices[j + 2];
    const x = p[c] - p[b],
      y = p[c + 1] - p[b + 1],
      z = p[c + 2] - p[b + 2];
    const u = p[a] - p[b],
      v = p[a + 1] - p[b + 1],
      w = p[a + 2] - p[b + 2];
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u;
    n[a] += nx;
    n[a + 1] += ny;
    n[a + 2] += nz;
    n[b] += nx;
    n[b + 1] += ny;
    n[b + 2] += nz;
    n[c] += nx;
    n[c + 1] += ny;
    n[c + 2] += nz;
  }
  for (let j = 0; j < n.length; j += 3) {
    const x = n[j],
      y = n[j + 1],
      z = n[j + 2];
    const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[j] = x * scale;
    n[j + 1] = y * scale;
    n[j + 2] = z * scale;
  }
  normal.needsUpdate = true;
}

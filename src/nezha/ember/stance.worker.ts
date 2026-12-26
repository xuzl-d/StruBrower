import { neutral } from './anatomy';
import { physique } from './physique';
import { tailored } from './tailor';
import type { BufferGeometry } from 'three';

// Build the second pose away from the main animation loop. Transfer the
// original arrays, not JSON or a second copy of the many skin samples.
function pack(g: BufferGeometry) {
  const { position, normal, color, uv } = g.attributes;
  return {
    position: position.array,
    normal: normal.array,
    color: color.array,
    uv: uv.array,
    index: g.index!.array,
  };
}
export type Shape = ReturnType<typeof pack>;
self.onmessage = () => {
  const data = [pack(physique(neutral)), pack(tailored(neutral))];
  self.postMessage(data, {
    transfer: data.flatMap((entry) => Object.values(entry).map((x) => x.buffer as ArrayBuffer)),
  });
};

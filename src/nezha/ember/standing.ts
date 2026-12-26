/// <reference types="vite/client" />
import * as T from 'three';
import StanceWorker from './stance.worker.ts?worker&inline';
import type { Shape } from './stance.worker';

function restore(s: Shape) {
  const geo = new T.BufferGeometry();
  for (const tag of ['position', 'normal', 'color', 'uv'] as const) {
    geo.setAttribute(tag, new T.BufferAttribute(s[tag], tag === 'uv' ? 2 : 3));
  }
  geo.setIndex(new T.BufferAttribute(s.index, 1));
  return geo;
}

export type StanceMeshes = { skin: T.BufferGeometry; cloth: T.BufferGeometry };
export function prepareStanding(): Promise<StanceMeshes | undefined> {
  return new Promise((resolve) => {
    try {
      const worker = new StanceWorker();
      worker.onmessage = ({ data: [skin, cloth] }: MessageEvent<Shape[]>) => {
        worker.terminate();
        resolve({ skin: restore(skin), cloth: restore(cloth) });
      };
      worker.onerror = (e) => {
        // Sandboxed file viewers may deny Worker construction. In that
        // case build the mesh on demand when the pose is actually shown.
        e.preventDefault();
        worker.terminate();
        resolve(undefined);
      };
      worker.postMessage(0);
    } catch {
      resolve(undefined);
    }
  });
}

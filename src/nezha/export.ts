import { captureModel } from './transfer';
import type * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// Snapshot the current pose. Camera-facing particles and custom fire shaders
// remain exclusive to the live scene. The wheels and emissive rims are meshes.
export async function snapshot(actor: T.Group) {
  const copy = captureModel(actor);
  const bytes = await new GLTFExporter().parseAsync(copy, { binary: true, onlyVisible: true });
  return new Blob([bytes as ArrayBuffer], { type: 'model/gltf-binary' });
}

export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

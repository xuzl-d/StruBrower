import { baseElevation, topElevation } from '../bim/document';
import type { BimElement, ProjectDocument } from '../bim/types';

// 仅跟踪 buildElementModel 的输入。大网格数组按不可变引用比较，避免每帧序列化。
export function geometryInputs(project: ProjectDocument, element: BimElement): unknown[] {
  const base = baseElevation(project, element);
  if (element.category === 'mesh') {
    return ['mesh', base, element.parametric ?? element.primitive, element.positions, element.indices,
      element.vertexColors, element.flip, element.scale, element.rotation, ...(element.offset ?? [])];
  }
  const type = project.types.find((item) => item.id === element.typeId);
  return [element.category, base, topElevation(project, element), JSON.stringify(type),
    JSON.stringify(element, (key, value) => ['name', 'layerId', 'materialId', 'visible', 'pinned'].includes(key) ? undefined : value)];
}

export function sameInputs(a: unknown[], b: unknown[]) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

import { runDocumentQueries } from './query';
import { Vector3 } from 'three';
import { buildElementModel } from '../../src/bim/geometry';
import type { BimElement, ProjectDocument } from '../../src/bim/types';
import type { AiInspectView } from '../../src/data';
import { renderModels, type RasterView } from './mini-render';

const angles: Record<string, [number, number]> = {
  front: [270, 0], back: [90, 0], left: [180, 0], right: [0, 0],
  top: [270, 88], bottom: [270, -88], iso: [315, 27],
};

function modelOf(document: ProjectDocument, element: BimElement) {
  const model = buildElementModel(document, element);
  if (!model) return null;
  const base = { color: 'color' in element && typeof element.color === 'string' ? element.color : '#c5cdd3' };
  model.materials = model.materials.length ? model.materials.map((material) => material ?? base) : [base];
  return model;
}

export function evaluateDraftGeometry(document: ProjectDocument, ids: string[]) {
  return ids.map((id) => {
    const element = document.elements.find((item) => item.id === id);
    if (!element) return { id, status: 'deleted' };
    const model = modelOf(document, element);
    if (!model) throw new Error(`构件「${element.name}」没有可求值的几何`);
    const { geometry } = model;
    try {
      const positions = geometry.getAttribute('position');
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      if (!positions?.count || !box || box.isEmpty() || !positions.array.every(Number.isFinite)) {
        throw new Error(`构件「${element.name}」生成了空几何或无效坐标`);
      }
      const size = box.getSize(new Vector3());
      if (size.x <= 0 || size.y <= 0 || size.z <= 0) {
        // 贴花等平面模型允许有一轴厚度为零。
        if (size.toArray().filter((value) => value > 0).length < 2) throw new Error(`构件「${element.name}」几何退化`);
      }
      let joints;
      if (element.category === 'mesh' && element.assemblyJoints?.length) {
        const requests = element.assemblyJoints.map(({ parent, child }) => ({
          type: 'gap' as const, target: id, a: parent, b: child,
        }));
        const { results } = runDocumentQueries(document, requests) as { results: Array<Record<string, unknown>> };
        for (const [i, result] of results.entries()) {
          if (!result.ok || result.relation === 'gap') {
            throw new Error(`装配断开 ${requests[i].a} → ${requests[i].b}，${result.error ?? '间隙 ' + result.distance + ' m'}`);
          }
        }
        joints = results.map(({ a, b, relation, distance }) => ({ a, b, relation, distance }));
      }
      return {
        ...(joints ? { joints } : {}),
        id, name: element.name, status: 'evaluated',
        worldSize: size.toArray().map((value) => Number(value.toFixed(6))),
        triangles: Math.floor((geometry.index?.count ?? positions.count) / 3),
      };
    } finally {
      geometry.dispose();
    }
  });
}

export function captureDraftGeometry(document: ProjectDocument, ids: string[], views: AiInspectView[]): Array<{ label: string; dataUrl: string }> {
  // 按视角先筛选构件，避免局部截图仍为整个场景生成网格。
  if (views.length > 1 && views.some((view) => view.focus)) {
    return views.flatMap((view) => captureDraftGeometry(document, ids, [view]));
  }
  const focus = views[0]?.focus;
  const targets = document.elements.filter((item) => item.visible !== false &&
    (focus ? item.id === focus || item.name === focus : ids.includes(item.id)));
  if (focus && targets.length !== 1) throw new Error('聚焦目标不存在或重名，请指定唯一构件 ID');
  const models = targets.flatMap((element) => {
    const model = modelOf(document, element);
    return model ? [{ ...model, element }] : [];
  });
  try {
    const triangles = models.reduce((total, { geometry }) => total + (geometry.index?.count ?? geometry.getAttribute('position').count) / 3, 0);
    if (triangles > 350_000) throw new Error('草稿几何过大，请聚焦较小的构件后再截图');
    const rasterViews: RasterView[] = views.map(({ label, view, azimuth, elevation, focus, zoom }) => {
      const preset = angles[view ?? ''] ?? angles.iso;
      const target = focus ? models.find(({ element }) => element.id === focus || element.name === focus) : undefined;
      target?.geometry.computeBoundingBox();
      const box = target?.geometry.boundingBox;
      return {
        name: label, azimuth: azimuth ?? preset[0], elevation: elevation ?? preset[1], zoom,
        ...(box ? { focus: box.getCenter(new Vector3()).toArray(), radius: box.getSize(new Vector3()).length() / 2 } : {}),
      };
    });
    return renderModels(models, rasterViews).map((png, index) => ({
      label: rasterViews[index].name, dataUrl: `data:image/png;base64,${png.toString('base64')}`,
    }));
  } finally {
    models.forEach(({ geometry }) => geometry.dispose());
  }
}

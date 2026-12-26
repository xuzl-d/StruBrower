/**
 * 样例模型通过应用指令导入，使用实际几何核对尺寸、开口及关键部件。
 * 可选输出目录为参数 1，输出每个模型的等轴、正视和侧视图。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyOps } from '../server/ai/ops.js';
import { AI_SCENE_IDS, LIBRARY_MODELS, modelDocument } from '../shared/library.js';
import { createProject } from '../src/bim/template';
import { runMeasure } from '../src/ai/measure';
import { buildSolidParts } from '../src/bim/solid';
import type { ProjectDocument, SolidFeature } from '../src/bim/types';
import { captureDraftGeometry, evaluateDraftGeometry } from './lib/draft-geometry';
import { runDocumentQueries, type QueryRequest } from './lib/query';

type Vector = [number, number, number];
type Scene = { axis: number; length: number; tolerance: number; minParts: number };
const specs: Record<string, Scene> = {
  'stone-arch-bridge': { axis: 0, length: 7.42, tolerance: 0.01, minParts: 25 },
  'pavilion-oct': { axis: 2, length: 6.08, tolerance: 0.02, minParts: 19 },
  'football': { axis: 2, length: 0.24, tolerance: 0.008, minParts: 1 },
  'blue-white-vase': { axis: 2, length: 0.32, tolerance: 0.012, minParts: 7 },
  'four-hole-mounting-plate': { axis: 0, length: 0.16, tolerance: 0.0001, minParts: 5 },
  'flanged-pipe-elbow': { axis: 1, length: 0.298, tolerance: 0.003, minParts: 3 },
  'caged-desk-fan': { axis: 2, length: 0.61, tolerance: 0.012, minParts: 18 },
  'garden-greenhouse': { axis: 0, length: 4.5, tolerance: 0.005, minParts: 18 },
  'articulated-desk-lamp': { axis: 2, length: 0.44, tolerance: 0.04, minParts: 10 },
  'slatted-park-bench': { axis: 0, length: 1.65, tolerance: 0.002, minParts: 10 },
};

const ray = (origin: Vector, direction: Vector): QueryRequest => ({ type: 'ray', origin, direction, maxHits: 1 });
const plateHoles = (xs: number[]) => xs.flatMap((x) => [-0.032, 0.032].map(
  (y) => ray([x, y, 0.025], [0, 0, -1]),
));

function distances(document: ProjectDocument, requests: QueryRequest[]): number[] {
  const { results } = runDocumentQueries(document, requests) as { results: Array<{ ok: boolean; hits?: Array<{ distance: number }> }> };
  return results.map((result) => {
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.hits?.[0]?.distance ?? Infinity;
  });
}

function checkScene(id: string, document: ProjectDocument, features: SolidFeature[]) {
  switch (id) {
    case 'stone-arch-bridge': {
      const [opening, deck, pier] = distances(document, [
        ray([0, -2, 2.6], [0, 1, 0]), ray([0, -2, 4.02], [0, 1, 0]), ray([3, -2, 0.5], [0, 1, 0]),
      ]);
      assert.equal(opening, Infinity, '石拱开口沿桥宽贯通');
      assert.ok(deck < 0.7 && pier < 0.7, '桥面与桥台均有实体');
      break;
    }
    case 'pavilion-oct':
      assert.equal(features.find((feature) => feature.id === 'pv-column')?.pattern?.count, 8);
      assert.ok(features.some((feature) => feature.shape.shape === 'tiles' && feature.shape.sides === 8));
      break;
    case 'football': {
      const shape = features[0].shape;
      assert.ok(shape.shape === 'ballPanels' && shape.layout === 'classic' && shape.seam! > 0);
      break;
    }
    case 'blue-white-vase': {
      const [interior] = distances(document, [ray([0, 0, 0.55], [0, 0, -1])]);
      assert.ok(interior > 0.47 && interior < 0.56, '瓶口开放，中心射线直到瓶底才命中');
      break;
    }
    case 'four-hole-mounting-plate': {
      const [first, second, third, fourth, middle] = distances(document, [
        ...plateHoles([-0.06, 0.06]), ray([0, 0.032, 0.025], [0, 0, -1]),
      ]);
      assert.deepEqual([first, second, third, fourth], [Infinity, Infinity, Infinity, Infinity], '四孔均为贯通孔');
      assert.ok(middle < 0.025, '加孔前中间位置有实体');
      const target = document.elements[0].id;
      const edit = applyOps(document, [{ op: 'detachParams', target }, ...[-0.032, 0.032].map((y, index) => ({
        op: 'addFeature', target,
        feature: { id: `extra-hole-${index}`, mode: 'cut', translate: [0, y, 0.004], shape: { shape: 'cylinder', radius: 0.0045, height: 0.02 } },
      }))]).document as ProjectDocument;
      assert.equal(edit.elements[0].id, target, '续改保留构件 ID');
      assert.deepEqual(distances(edit, plateHoles([-0.06, 0, 0.06])), Array(6).fill(Infinity));
      break;
    }
    case 'flanged-pipe-elbow': {
      const [entry, exit] = distances(document, [ray([-0.08, 0, 0.09], [1, 0, 0]), ray([0.35, 0, 0.52], [0, 0, -1])]);
      assert.ok(entry > 0.14 && entry < 0.6 && exit > 0.14 && exit < 0.6, '弯管两端开口，中心射线到弯曲段才碰到管壁');
      break;
    }
    case 'caged-desk-fan': {
      const docking = runMeasure(document, [{ type: 'docking', base: 'rear-cage', compare: 'front-cage' }]);
      assert.match(docking, /已对扣成笼/);
      const chain = ['base', 'stand', 'neck', 'tilt-joint', 'motor', 'motor-collar', 'shaft', 'rotor'];
      const queries = chain.slice(1).map((b, index) => ({ type: 'gap' as const, a: chain[index], b }));
      const { results } = runDocumentQueries(document, queries) as { results: Array<{ ok: boolean; distance: number; relation: string }> };
      for (const [index, result] of results.entries()) {
        assert.ok(result.ok && (result.relation === 'intersect' || result.distance <= 0.002),
          `台扇连接断开：${queries[index].a} → ${queries[index].b} ${JSON.stringify(result)}`);
      }
      const rotor = features.find((feature) => feature.id === 'rotor');
      assert.ok(rotor?.shape.shape === 'group');
      const blade = rotor.shape.features.find((feature) => feature.id === 'blade');
      assert.equal(blade?.pattern?.count, 3, '参考图的叶轮为三叶');
      assert.ok(blade?.shape.shape === 'loft' && blade.shape.sections.some(
        (section) => section.airfoil && section.airfoil.chord >= 0.09,
      ), '叶片有接近 100 mm 的宽弦截面');
      const front = features.find((feature) => feature.id === 'front-cage');
      const rear = features.find((feature) => feature.id === 'rear-cage');
      assert.ok(front?.shape.shape === 'grille' && front.shape.spokes! >= 80 && front.shape.wire! <= 0.0012,
        '前罩为细密的径向金属丝');
      assert.ok(rear?.shape.shape === 'grille' && front.translate && rear.translate);
      const [cx, cy, cz] = front.translate;
      const { radius, depth: frontDepth, wire = 0.001 } = front.shape;
      const { depth: rearDepth } = rear.shape;
      const rotorParts = buildSolidParts([rotor]);
      let clearance = Infinity;
      try {
        assert.ok(rotorParts.length > 0);
        for (const { geometry } of rotorParts) {
          const vertices = geometry.getAttribute('position');
          for (let index = 0; index < vertices.count; index += 1) {
            const r = Math.hypot(vertices.getX(index) - cx, vertices.getZ(index) - cz);
            const y = vertices.getY(index) - cy;
            const dome = 1 - (r / radius) ** 2;
            clearance = Math.min(clearance, radius - r, y + frontDepth * dome, -rearDepth * dome - y);
          }
        }
      } finally {
        rotorParts.forEach(({ geometry }) => geometry.dispose());
      }
      assert.ok(clearance > wire, `叶轮必须完整位于前后罩内，当前净距 ${(clearance * 1000).toFixed(2)} mm`);
      assert.equal(features.find((feature) => feature.id === 'speed-switches')?.pattern?.count, 4, '底座上有四档按键');
      break;
    }
    case 'garden-greenhouse': {
      const [entry] = distances(document, [ray([2.42, 0, 0.9], [-1, 0, 0])]);
      assert.ok(entry > 4.4 && entry < 4.8, '入口通畅，射线先命中温室后墙');
      break;
    }
    case 'articulated-desk-lamp': {
      const head = features.find((feature) => feature.id === 'head')?.shape;
      assert.ok(head?.shape === 'group' && head.features.some((feature) => feature.shape.shape === 'revolve'));
      assert.equal(features.filter((feature) => feature.id.startsWith('pivot-')).length, 3);
      break;
    }
    case 'slatted-park-bench': {
      const [board, slot] = distances(document, [ray([0, -0.166, 0.53], [0, 0, -1]), ray([0, -0.1245, 0.53], [0, 0, -1])]);
      assert.ok(board < 0.07);
      assert.equal(slot, Infinity, '座板之间有实际留缝');
      break;
    }
    default:
      assert.fail(`缺少场景专用校验：${id}`);
  }
}

const output = process.argv[2];
if (output) fs.mkdirSync(output, { recursive: true });
assert.deepEqual(new Set(AI_SCENE_IDS), new Set(Object.keys(specs)));
assert.equal(new Set(LIBRARY_MODELS.map(({ id }) => id)).size, LIBRARY_MODELS.length);
for (const [alias, canonical] of [['garden-pavilion-oct', 'pavilion-oct'], ['training-football', 'football'], ['blue-white-lotus-vase', 'blue-white-vase']]) {
  assert.equal(modelDocument(alias), modelDocument(canonical));
  assert.ok(!LIBRARY_MODELS.some(({ id }) => id === alias));
}
for (const id of AI_SCENE_IDS) {
  const spec = specs[id];
  const template = modelDocument(id)!;
  const start = performance.now();
  const project = createProject({ name: template.name });
  const { document } = applyOps(project, [{ op: 'addSolid', library: id, name: template.name }]) as { document: ProjectDocument };
  const element = document.elements[0];
  assert.ok(element.category === 'mesh' && element.primitive?.kind === 'solid');
  assert.ok(element.primitive.features.length >= spec.minParts);
  const [geometry] = evaluateDraftGeometry(document, [element.id]);
  assert.ok(geometry.worldSize && geometry.triangles && geometry.triangles > 100);
  assert.ok(Math.abs(geometry.worldSize[spec.axis] - spec.length) <= spec.tolerance,
    `${id} 尺寸超出基线 ${geometry.worldSize.join(' × ')}`);
  checkScene(id, document, element.primitive.features);
  if (output) {
    const labels = ['等轴', '前视', '右视'];
    const shots = captureDraftGeometry(document, [element.id], (['iso', 'front', 'right'] as const).map(
      (view, index) => ({ view, label: labels[index] }),
    ));
    assert.equal(shots.length, 3);
    for (const [index, shot] of shots.entries()) {
      fs.writeFileSync(path.join(output, `${id}-${index + 1}.png`), Buffer.from(shot.dataUrl.split(',')[1], 'base64'));
    }
  }
  console.log(`✓ ${template.name} · ${geometry.worldSize.join(' × ')} m · ${geometry.triangles} 三角面 · ${Math.round(performance.now() - start)} ms`);
}

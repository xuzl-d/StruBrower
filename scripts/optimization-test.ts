import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { applyOps } from '../server/ai/ops.js';
import { AI_SCENE_IDS, LIBRARY_MODELS, modelParamSpecs } from '../shared/library.js';
import { createProject } from '../src/bim/template';
import { diffDocuments } from '../src/collab/diff';
import { reconcilePatch, reconnectAction } from '../src/collab/pending';
import { geometryInputs, sameInputs } from '../src/view/geometryCache';
import { captureDraftGeometry, evaluateDraftGeometry } from './lib/draft-geometry';

const empty = createProject();
const box = (id: string) => ({ id, shape: 'box', width: 1, depth: 1, height: 1 });
const connect = (parent: string, child: string) => ({ parent, child, to: [0, 0, 0.5], from: [0, 0, -0.5] });
const joints = [connect('post', 'top'), connect('base', 'post')];
const op = { op: 'addSolid', name: '支架', features: [box('base'), box('top'), box('post')], joints };
const { document: built } = applyOps(empty, [op]);
const target = built.elements[0].id;
assert.equal(built.elements[0].primitive.features[1].translate[2], 2);
assert.equal(evaluateDraftGeometry(built, [target])[0].joints?.length, 2);
const edited = applyOps(built, [{ op: 'editFeature', target, feature: 'base', patch: { translate: [2, 0, 1] } }]).document;
assert.deepEqual(edited.elements[0].primitive.features[1].translate, [2, 0, 3]);
assert.deepEqual(built.elements[0].primitive.features[1].translate, [0, 0, 2]);
const transformed = applyOps(empty, [{ ...op, features: [
  { ...box('base'), scale: 2, rotate: [90, 0, 0] }, box('top'), box('post'),
] }]).document;
assert.ok(Math.abs(transformed.elements[0].primitive.features[2].translate[1] + 1) < 1e-8);
assert.throws(() => applyOps(empty, [{ ...op, joints: [...joints, connect('top', 'base')] }]), /循环/);
assert.throws(() => applyOps(empty, [{ ...op, joints: [...joints, connect('base', 'top')] }]), /多个/);
assert.throws(() => applyOps(empty, [{ ...op, joints: [connect('missing', 'top')] }]), /唯一/);
const gap = applyOps(built, [{ op: 'setJoints', target, joints: [{ ...joints[0], offset: [0, 0, 0.03] }] }]).document;
assert.throws(() => evaluateDraftGeometry(gap, [target]), /装配断开/);
console.log('✓ 连接链、旋转、缩放、续改、错误基准及接缝拒绝');

const local = { ...built, name: '下一步' };
const remote = { name: '远端重命名' };
const first = diffDocuments(empty, built)!;
const simultaneous = reconcilePatch(empty, built, built, remote, false);
assert.equal(simultaneous.confirmed.elements.length, 0);
assert.equal(simultaneous.current.elements.length, 1);
assert.equal(simultaneous.current.name, remote.name);
const confirmed = reconcilePatch(simultaneous.confirmed, simultaneous.current, simultaneous.outstanding, first, true);
assert.equal(confirmed.current, confirmed.confirmed);
assert.equal(confirmed.current.name, remote.name);
const next = reconcilePatch(empty, local, built, first, true);
assert.notEqual(next.current, next.confirmed);
assert.deepEqual(diffDocuments(next.confirmed, next.current), { name: '下一步' });
assert.equal(reconnectAction(empty, local, empty), 'resend');
assert.equal(reconnectAction(empty, local, structuredClone(local)), 'adopt');
assert.equal(reconnectAction(empty, local, built), 'conflict');
const undone = reconcilePatch(empty, empty, built, first, true);
assert.equal(undone.current.elements.length, 0);
assert.equal(undone.confirmed.elements.length, 1);
console.log('✓ 确认前继续编辑、撤销、并发修改、断线重发和冲突');

const original = geometryInputs(built, built.elements[0]);
assert.ok(sameInputs(original, geometryInputs(local, { ...built.elements[0], color: '#112233' })));
assert.ok(!sameInputs(original, geometryInputs(edited, edited.elements[0])));
const raised = { ...built, levels: built.levels.map((l) => ({ ...l, elevation: l.elevation + 1 })) };
assert.ok(!sameInputs(original, geometryInputs(raised, raised.elements[0])));
const seven = applyOps(empty, Array.from({length: 7}, (_, i) => ({ op: 'addSolid', name: '亭' + i, library: 'pavilion-oct' }))).document;
const ids = seven.elements.map((e) => e.id);
const shots = captureDraftGeometry(seven, ids, [{ view: 'iso', label: '聚焦', focus: ids[0] }]);
assert.equal(shots.length, 1);
assert.throws(() => captureDraftGeometry(seven, ids, [{ view: 'iso', label: '聚焦', focus: '错误目标' }]), /聚焦目标/);
console.log('✓ 视口缓存失效条件及超过 35 万面的局部取景');

for (const { id } of LIBRARY_MODELS) assert.ok(existsSync(`public/library/${id}.png`));
for (const id of AI_SCENE_IDS) {
  const params = modelParamSpecs(id);
  assert.ok(params.length);
  const base = applyOps(empty, [{ op: 'addSolid', library: id }]).document;
  const target = base.elements[0].id;
  const extents = ['min', 'max'].map((limit) => {
    const values = Object.fromEntries(params.map((p) => [p.key, p[limit]]));
    const changed = applyOps(base, [{ op: 'setParams', target, params: values }]).document;
    assert.deepEqual(changed.elements[0].parametric.params, values);
    if (id === 'caged-desk-fan') {
      const features = changed.elements[0].primitive.features;
      assert.equal(features[13].shape.features[1].pattern.count, values.blades);
      assert.equal(features[14].shape.spokes, values.spokes);
    }
    return evaluateDraftGeometry(changed, [target])[0].worldSize!;
  });
  assert.ok(extents[1].some((value, i) => value > extents[0][i] * 1.1), id);
}
console.log('✓ 所有缩略图存在，10 个场景的参数上下限均可生成有效几何');

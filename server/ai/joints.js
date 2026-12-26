import { Vector3 } from 'three';
import { OpsError } from './errors.js';

function point(value) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new OpsError('装配连接点必须为三个有限坐标 [x,y,z]');
  }
  return value;
}

// 与 solid.applyTransform 的顺序一致。连接点定义在阵列原件的局部空间。
function transformed(at, feature) {
  const vector = new Vector3(...at);
  const scale = feature.scale ?? 1;
  if (Array.isArray(scale)) vector.multiply(new Vector3(...scale.map((n) => Math.max(1e-4, Math.abs(n)))));
  else vector.multiplyScalar(scale);
  const radians = Math.PI / 180;
  const [x, y, z] = feature.rotate ?? [0, 0, 0];
  return vector.applyAxisAngle(new Vector3(1, 0, 0), x * radians)
    .applyAxisAngle(new Vector3(0, 1, 0), y * radians)
    .applyAxisAngle(new Vector3(0, 0, 1), z * radians);
}

/** 一个从件只能有一个定位基准。先解父件再解子件，保留旋转、比例和阵列。 */
export function solveJoints(features, raw) {
  if (!Array.isArray(raw) || raw.length > 24) throw new OpsError('joints 必须是最多 24 项的数组');
  const byId = new Map(features.map((f) => [f.id, f]));
  const links = new Map();
  for (const item of raw) {
    const { child, parent, from, to, offset = [0, 0, 0] } = item ?? {};
    for (const id of [child, parent]) {
      if (!id || !byId.has(id) || byId.get(id).mode !== 'add' || features.filter((f) => f.id === id).length !== 1) {
        throw new OpsError(`装配需要唯一的顶层 add 特征 ID，无法定位「${id}」`);
      }
    }
    if (links.has(child)) throw new OpsError(`零件「${child}」有多个装配基准`);
    links.set(child, { child, parent, from: point(from), to: point(to), offset: point(offset) });
  }
  const visiting = new Set();
  const solved = new Set();
  function solve(id) {
    const link = links.get(id);
    if (!link || solved.has(id)) return byId.get(id);
    if (visiting.has(id)) throw new OpsError(`装配关系存在循环引用「${id}」`);
    visiting.add(id);
    const parent = solve(link.parent);
    const feature = byId.get(id);
    const translate = transformed(link.to, parent).add(new Vector3(...(parent.translate ?? [0, 0, 0])))
      .add(new Vector3(...link.offset)).sub(transformed(link.from, feature)).toArray();
    if (translate.some((n) => !Number.isFinite(n) || Math.abs(n) > 20000)) throw new OpsError('装配位置超出范围');
    byId.set(id, { ...feature, translate });
    visiting.delete(id);
    solved.add(id);
    return byId.get(id);
  }
  return { features: features.map((f) => solve(f.id)), joints: [...links.values()] };
}

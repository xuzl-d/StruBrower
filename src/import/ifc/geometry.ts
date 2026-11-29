/**
 * IFC 几何求值：把 IfcRepresentation / IfcRepresentationItem 变成三角形。
 *
 * 设计原则：本文件只做纯数学，输出「已烘焙 placement 的三角汤」，
 * 不依赖 three / DOM，也不做单位换算（单位由导入管线统一处理）。
 * 因此浏览器导入、Node 脚本、服务端 AI 的上下文摘要都能直接复用。
 *
 * 支持的几何表达：
 * - IFCPOLYGONALFACESET / IFCTRIANGULATEDFACESET（IFC4 镶嵌）
 * - IFCFACETEDBREP / IFCADVANCEDBREP / IFCMANIFOLDSOLIDBREP / IFCSHELLBASEDSURFACEMODEL
 *   → IFCCLOSEDSHELL → IFCFACE → IFCFACEBOUND → IFCPOLYLOOP
 * - IFCFACEBASEDSURFACEMODEL / IFCCONNECTEDFACESET（IFC2X3 表面模型，YJK / Revit 常见）
 *   → IFCFACE → IFCFACEOUTERBOUND → IFCPOLYLOOP
 * - IFCEXTRUDEDAREASOLID + 矩形/圆/任意闭合轮廓（含凹多边形耳切三角化）
 * - IFCMAPPEDITEM（IFCREPRESENTATIONMAP + 变换算子，构件类型复用）
 * - IFCGEOMETRICSET、IFCBOOLEANRESULT（降级取第一操作数）
 * 不支持的实体不会让整份文件失败：记到 skipped 里由上层提示用户。
 */
import { asNumber, asText, StepIndex } from './step';
import type { StepEntity, StepValue } from './step';

export type Vec3 = [number, number, number];
/** 列主序 4x4（与 three.Matrix4.elements 同序）。 */
export type Mat4 = number[];

export const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[column * 4 + k]!;
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

export function transformPoint(matrix: Mat4, point: Vec3): Vec3 {
  const [x, y, z] = point;
  return [
    matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!,
    matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!,
    matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!,
  ];
}

function transformDirection(matrix: Mat4, vector: Vec3): Vec3 {
  const [x, y, z] = vector;
  return [
    matrix[0]! * x + matrix[4]! * y + matrix[8]! * z,
    matrix[1]! * x + matrix[5]! * y + matrix[9]! * z,
    matrix[2]! * x + matrix[6]! * y + matrix[10]! * z,
  ];
}

/** 仿射矩阵求逆（mapped item 的 MappingOrigin 需要）。退化时返回单位阵。 */
export function invertAffine(m: Mat4): Mat4 {
  const a00 = m[0]!, a01 = m[4]!, a02 = m[8]!;
  const a10 = m[1]!, a11 = m[5]!, a12 = m[9]!;
  const a20 = m[2]!, a21 = m[6]!, a22 = m[10]!;
  const det = a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return IDENTITY.slice();
  const b00 = (a11 * a22 - a12 * a21) / det;
  const b01 = (a02 * a21 - a01 * a22) / det;
  const b02 = (a01 * a12 - a02 * a11) / det;
  const b10 = (a12 * a20 - a10 * a22) / det;
  const b11 = (a00 * a22 - a02 * a20) / det;
  const b12 = (a02 * a10 - a00 * a12) / det;
  const b20 = (a10 * a21 - a11 * a20) / det;
  const b21 = (a01 * a20 - a00 * a21) / det;
  const b22 = (a00 * a11 - a01 * a10) / det;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  return [
    b00, b10, b20, 0,
    b01, b11, b21, 0,
    b02, b12, b22, 0,
    -(b00 * tx + b01 * ty + b02 * tz),
    -(b10 * tx + b11 * ty + b12 * tz),
    -(b20 * tx + b21 * ty + b22 * tz),
    1,
  ];
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function normalize(vector: Vec3 | null, fallback: Vec3): Vec3 {
  if (!vector) return fallback;
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length < 1e-12) return fallback;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function basisMatrix(x: Vec3, y: Vec3, z: Vec3, origin: Vec3): Mat4 {
  return [
    x[0], x[1], x[2], 0,
    y[0], y[1], y[2], 0,
    z[0], z[1], z[2], 0,
    origin[0], origin[1], origin[2], 1,
  ];
}

/* ------------------------------ 基础取值 ------------------------------ */

function numericTriple(value: StepValue | undefined): Vec3 | null {
  if (!value) return null;
  const items = value.kind === 'list'
    ? value.items
    : value.kind === 'typed' && value.args[0]?.kind === 'list'
      ? value.args[0].items
      : [];
  if (items.length < 2) return null;
  const first = asNumber(items[0]);
  const second = asNumber(items[1]);
  if (first === null || second === null) return null;
  return [first, second, asNumber(items[2]) ?? 0];
}

function numbersOf(value: StepValue | StepEntity | undefined): number[] {
  if (!value) return [];
  if (!('kind' in value)) return numbersOf(value.args[0]);
  const items = value.kind === 'list'
    ? value.items
    : value.kind === 'typed' && value.args[0]?.kind === 'list'
      ? value.args[0].items
      : [value];
  return items.map(asNumber).filter((item): item is number => item !== null);
}

function pointOf(index: StepIndex, value: StepValue | StepEntity | undefined): Vec3 | null {
  const entity = index.entity(value);
  if (!entity) return null;
  if (index.is(entity, 'IFCCARTESIANPOINT', 'IFCDIRECTION')) return numericTriple(entity.args[0]);
  return null;
}

function pointListOf(index: StepIndex, value: StepValue | StepEntity | undefined): Vec3[] {
  const entity = index.entity(value);
  if (!entity || !index.is(entity, 'IFCCARTESIANPOINTLIST3D', 'IFCCARTESIANPOINTLIST2D')) return [];
  const coordinates = entity.args[0];
  if (!coordinates || coordinates.kind !== 'list') return [];
  const points: Vec3[] = [];
  for (const item of coordinates.items) {
    const point = numericTriple(item);
    if (point) points.push(point);
  }
  return points;
}

/* ------------------------------ placement / 变换 ------------------------------ */

/** IFCAXIS2PLACEMENT2D / 3D → 局部到父坐标系的矩阵。 */
export function axisPlacement(index: StepIndex, value: StepValue | StepEntity | undefined): Mat4 {
  const entity = index.entity(value);
  if (!entity) return IDENTITY.slice();
  const origin = pointOf(index, entity.args[0]) ?? [0, 0, 0];
  if (index.is(entity, 'IFCAXIS2PLACEMENT2D')) {
    const x = normalize(pointOf(index, entity.args[1]), [1, 0, 0]);
    const y: Vec3 = [-x[1], x[0], 0];
    return basisMatrix(x, y, [0, 0, 1], origin);
  }
  const z = normalize(pointOf(index, entity.args[1]), [0, 0, 1]);
  const rawX = pointOf(index, entity.args[2]) ?? (Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  const projected: Vec3 = [
    rawX[0] - dot(rawX, z) * z[0],
    rawX[1] - dot(rawX, z) * z[1],
    rawX[2] - dot(rawX, z) * z[2],
  ];
  const x = normalize(projected, [1, 0, 0]);
  const y = normalize(cross(z, x), [0, 1, 0]);
  return basisMatrix(x, y, z, origin);
}

/** IFCLOCALPLACEMENT 链：product 的 ObjectPlacement 递归累乘到世界坐标。 */
export function localPlacement(index: StepIndex, value: StepValue | StepEntity | undefined, depth = 0): Mat4 {
  const entity = index.entity(value);
  if (!entity || depth > 32) return IDENTITY.slice();
  if (!index.is(entity, 'IFCLOCALPLACEMENT')) return axisPlacement(index, entity);
  const parent = localPlacement(index, entity.args[0], depth + 1);
  return multiply(parent, axisPlacement(index, entity.args[1]));
}

/** IFCCARTESIANTRANSFORMATIONOPERATOR2D/3D（含 NONUNIFORM 的 Scale2/3）。 */
function transformationOperator(index: StepIndex, value: StepValue | StepEntity | undefined): Mat4 {
  const entity = index.entity(value);
  if (!entity || !/^IFCCARTESIANTRANSFORMATIONOPERATOR/.test(entity.name)) return IDENTITY.slice();
  const origin = pointOf(index, entity.args[2]) ?? [0, 0, 0];
  const hasNonUniform = entity.name.includes('NONUNIFORM');
  const scale = asNumber(entity.args[3]) ?? 1;
  const scale2 = hasNonUniform ? (asNumber(entity.args[4]) ?? scale) : scale;
  const scale3 = hasNonUniform && entity.name.includes('3D') ? (asNumber(entity.args[5]) ?? scale) : scale;
  const x = normalize(pointOf(index, entity.args[0]), [1, 0, 0]);
  const rawY = pointOf(index, entity.args[1]) ?? [0, 1, 0];
  const explicitZ = !hasNonUniform && entity.name.includes('3D') ? pointOf(index, entity.args[4]) : null;
  const y = normalize([
    rawY[0] - dot(rawY, x) * x[0],
    rawY[1] - dot(rawY, x) * x[1],
    rawY[2] - dot(rawY, x) * x[2],
  ], [0, 1, 0]);
  const z = explicitZ ? normalize(explicitZ, [0, 0, 1]) : normalize(cross(x, y), [0, 0, 1]);
  return basisMatrix(
    [x[0] * scale, x[1] * scale, x[2] * scale],
    [y[0] * scale2, y[1] * scale2, y[2] * scale2],
    [z[0] * scale3, z[1] * scale3, z[2] * scale3],
    origin,
  );
}

/* ------------------------------ 多边形三角化 ------------------------------ */

/** 任意平面多边形耳切：返回原数组的索引三元组；退化时退化为扇形。 */
export function triangulatePolygon(points: Vec3[]): Array<[number, number, number]> {
  const unique = points.slice();
  if (unique.length > 3) {
    const first = unique[0]!;
    const last = unique[unique.length - 1]!;
    if (Math.hypot(last[0] - first[0], last[1] - first[1], last[2] - first[2]) < 1e-9) unique.pop();
  }
  if (unique.length < 3) return [];

  // Newell 法向 → 选投影后面积最大的轴，避免竖直面退化成一条线
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < unique.length; i += 1) {
    const a = unique[i]!;
    const b = unique[(i + 1) % unique.length]!;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const axis = Math.abs(nx) > Math.abs(ny) && Math.abs(nx) > Math.abs(nz)
    ? 0
    : Math.abs(ny) > Math.abs(nz) ? 1 : 2;
  const flat: Array<[number, number]> = unique.map((point) => (
    axis === 0 ? [point[1], point[2]] : axis === 1 ? [point[2], point[0]] : [point[0], point[1]]
  ));

  let area = 0;
  for (let i = 0; i < flat.length; i += 1) {
    const a = flat[i]!;
    const b = flat[(i + 1) % flat.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ring = flat.map((_, position) => position);
  if (area < 0) ring.reverse();

  const sign = (a: [number, number], b: [number, number], c: [number, number]): number =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: [number, number], a: [number, number], b: [number, number], c: [number, number]): boolean =>
    sign(a, b, p) >= -1e-12 && sign(b, c, p) >= -1e-12 && sign(c, a, p) >= -1e-12;

  const faces: Array<[number, number, number]> = [];
  let guard = ring.length * ring.length + 16;
  while (ring.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < ring.length; i += 1) {
      const previous = ring[(i - 1 + ring.length) % ring.length]!;
      const current = ring[i]!;
      const next = ring[(i + 1) % ring.length]!;
      const a = flat[previous]!, b = flat[current]!, c = flat[next]!;
      if (sign(a, b, c) <= 1e-12) continue;
      let blocked = false;
      for (const candidate of ring) {
        if (candidate === previous || candidate === current || candidate === next) continue;
        if (inside(flat[candidate]!, a, b, c)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      faces.push([previous, current, next]);
      ring.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (ring.length === 3) faces.push([ring[0]!, ring[1]!, ring[2]!]);
  else if (ring.length > 3) {
    // 自交 / 数值退化：保底扇形，至少不让构件消失
    for (let i = 1; i + 1 < ring.length; i += 1) faces.push([ring[0]!, ring[i]!, ring[i + 1]!]);
  }
  return faces;
}

/* ------------------------------ 求值上下文 ------------------------------ */

export interface GeometryOptions {
  /** 单个 IFC 文件的三角面上限，超出后截断并提示，避免打爆内存 */
  maxTriangles?: number;
}

export interface GeometryContext {
  index: StepIndex;
  skipped: Set<string>;
  /** 当前构件的三角汤；上层每处理完一个构件就 splice(0) 取走 */
  positions: number[];
  /** 整份文件累计的三角面数，用于上限判断 */
  totalTriangles: number;
  maxTriangles: number;
  truncated: boolean;
}

export function createGeometryContext(index: StepIndex, options: GeometryOptions = {}): GeometryContext {
  return {
    index,
    skipped: new Set<string>(),
    positions: [],
    totalTriangles: 0,
    maxTriangles: options.maxTriangles ?? 3_000_000,
    truncated: false,
  };
}

function emitTriangle(context: GeometryContext, a: Vec3, b: Vec3, c: Vec3, matrix: Mat4): void {
  if (context.totalTriangles >= context.maxTriangles) {
    context.truncated = true;
    return;
  }
  context.totalTriangles += 1;
  context.positions.push(...transformPoint(matrix, a), ...transformPoint(matrix, b), ...transformPoint(matrix, c));
}

function emitPolygon(context: GeometryContext, points: Vec3[], matrix: Mat4, reverse = false): void {
  for (const [a, b, c] of triangulatePolygon(points)) {
    const first = points[a]!;
    const second = points[b]!;
    const third = points[c]!;
    emitTriangle(context, first, reverse ? third : second, reverse ? second : third, matrix);
  }
}

function skip(context: GeometryContext, entity: StepEntity | undefined): void {
  if (entity) context.skipped.add(entity.name);
}

/* ------------------------------ 轮廓（profile） ------------------------------ */

interface Profile {
  outer: Vec3[];
  holes: Vec3[][];
}

function curvePoints(index: StepIndex, value: StepValue | StepEntity | undefined, depth = 0): Vec3[] {
  const entity = index.entity(value);
  if (!entity || depth > 8) return [];
  if (index.is(entity, 'IFCPOLYLINE')) {
    return index.list(entity, 0)
      .map((item) => pointOf(index, item))
      .filter((point): point is Vec3 => point !== null)
      .map((point) => [point[0], point[1], 0] as Vec3);
  }
  if (index.is(entity, 'IFCINDEXEDPOLYCURVE')) {
    const points = pointListOf(index, entity.args[0]);
    const segments = index.list(entity, 1);
    if (!segments.length) return points.map((point) => [point[0], point[1], 0] as Vec3);
    const result: Vec3[] = [];
    for (const segment of segments) {
      for (const id of numbersOf(index.entity(segment) ?? segment)) {
        const point = points[id - 1];
        if (point) result.push([point[0], point[1], 0]);
      }
    }
    return result;
  }
  if (index.is(entity, 'IFCCOMPOSITECURVE')) {
    const result: Vec3[] = [];
    for (const segment of index.list(entity, 0)) {
      const segmentEntity = index.entity(segment);
      for (const point of curvePoints(index, segmentEntity?.args[0], depth + 1)) {
        const last = result[result.length - 1];
        if (!last || Math.hypot(last[0] - point[0], last[1] - point[1]) > 1e-9) result.push(point);
      }
    }
    return result;
  }
  return [];
}

/** IFC 参数化截面（有 Position）与任意轮廓（无 Position）的参数位置不同，别混用。 */
function profileOf(index: StepIndex, value: StepValue | StepEntity | undefined, context: GeometryContext): Profile | null {
  const entity = index.entity(value);
  if (!entity) return null;
  const arbitrary = index.is(entity, 'IFCARBITRARYCLOSEDPROFILEDEF', 'IFCARBITRARYOPENPROFILEDEF', 'IFCARBITRARYPROFILEDEFWITHVOIDS');
  const placement = arbitrary ? IDENTITY : axisPlacement(index, entity.args[2]);
  const apply = (points: Vec3[]): Vec3[] => points.map((point) => transformPoint(placement, point));

  if (index.is(entity, 'IFCRECTANGLEPROFILEDEF', 'IFCRECTANGLEHOLLOWPROFILEDEF')) {
    const width = asNumber(entity.args[3]) ?? 0;
    const height = asNumber(entity.args[4]) ?? 0;
    if (width <= 0 || height <= 0) return null;
    if (index.is(entity, 'IFCRECTANGLEHOLLOWPROFILEDEF')) context.skipped.add('带洞截面（按实心近似）');
    return {
      outer: apply([
        [-width / 2, -height / 2, 0], [width / 2, -height / 2, 0],
        [width / 2, height / 2, 0], [-width / 2, height / 2, 0],
      ]),
      holes: [],
    };
  }
  if (index.is(entity, 'IFCCIRCLEPROFILEDEF', 'IFCCIRCLEHOLLOWPROFILEDEF')) {
    const radius = asNumber(entity.args[3]) ?? 0;
    if (radius <= 0) return null;
    const outer: Vec3[] = [];
    for (let i = 0; i < 32; i += 1) {
      const angle = (i / 32) * Math.PI * 2;
      outer.push([Math.cos(angle) * radius, Math.sin(angle) * radius, 0]);
    }
    const profile: Profile = { outer: apply(outer), holes: [] };
    if (index.is(entity, 'IFCCIRCLEHOLLOWPROFILEDEF')) {
      const thickness = asNumber(entity.args[4]);
      if (thickness && thickness > 0 && thickness < radius) {
        const inner: Vec3[] = [];
        for (let i = 0; i < 32; i += 1) {
          const angle = (i / 32) * Math.PI * 2;
          inner.push([Math.cos(angle) * (radius - thickness), Math.sin(angle) * (radius - thickness), 0]);
        }
        profile.holes.push(apply(inner));
      }
    }
    return profile;
  }
  if (arbitrary) {
    const outer = apply(curvePoints(index, entity.args[2]));
    if (outer.length < 3) {
      skip(context, entity);
      return null;
    }
    const holes: Vec3[][] = [];
    if (index.is(entity, 'IFCARBITRARYPROFILEDEFWITHVOIDS')) {
      for (const inner of index.list(entity, 3)) {
        const ring = apply(curvePoints(index, inner));
        if (ring.length >= 3) holes.push(ring);
      }
    }
    return { outer, holes };
  }
  // 型钢等参数化截面：用 OverallWidth × OverallDepth 的包络矩形近似
  if (index.is(entity, 'IFCISHAPEPROFILEDEF')) {
    const width = asNumber(entity.args[3]) ?? 0;
    const depth = asNumber(entity.args[4]) ?? 0;
    if (width > 0 && depth > 0) {
      context.skipped.add('IFCISHAPEPROFILEDEF（按包络矩形近似）');
      return {
        outer: apply([
          [-width / 2, -depth / 2, 0], [width / 2, -depth / 2, 0],
          [width / 2, depth / 2, 0], [-width / 2, depth / 2, 0],
        ]),
        holes: [],
      };
    }
  }
  skip(context, entity);
  return null;
}

/* ------------------------------ 几何实体求值 ------------------------------ */

function polygonalFaceSet(entity: StepEntity, context: GeometryContext, matrix: Mat4): void {
  const points = pointListOf(context.index, entity.args[0]);
  for (const face of context.index.list(entity, 2)) {
    const ids = numbersOf(context.index.entity(face) ?? face);
    const ring = ids.map((id) => points[id - 1]).filter((point): point is Vec3 => point !== undefined);
    if (ring.length >= 3) emitPolygon(context, ring, matrix);
  }
}

function triangulatedFaceSet(entity: StepEntity, context: GeometryContext, matrix: Mat4): void {
  const points = pointListOf(context.index, entity.args[0]);
  const coordIndex = context.index.list(entity, 3);
  if (!coordIndex.length) {
    for (let i = 0; i + 2 < points.length; i += 3) {
      emitTriangle(context, points[i]!, points[i + 1]!, points[i + 2]!, matrix);
    }
    return;
  }
  for (const face of coordIndex) {
    const ids = numbersOf(context.index.entity(face) ?? face);
    const a = points[ids[0]! - 1];
    const b = points[ids[1]! - 1];
    const c = points[ids[2]! - 1];
    if (a && b && c) emitTriangle(context, a, b, c, matrix);
  }
}

function shell(entity: StepEntity, context: GeometryContext, matrix: Mat4): void {
  const index = context.index;
  // IFCCLOSEDSHELL(CfsFaces) → IFCFACE(Bounds) → IFCFACEOUTERBOUND(Bound) → IFCPOLYLOOP
  for (const faceValue of index.list(entity, 0)) {
    const face = index.entity(faceValue);
    if (!face || !index.is(face, 'IFCFACE')) continue;
    for (const [boundIndex, boundValue] of index.list(face, 0).entries()) {
      const bound = index.entity(boundValue);
      if (!bound) continue;
      const loop = index.ref(bound, 0);
      if (!loop || !index.is(loop, 'IFCPOLYLOOP')) continue;
      const points = index.list(loop, 0)
        .map((item) => pointOf(index, item))
        .filter((point): point is Vec3 => point !== null);
      if (points.length < 3) continue;
      // 第一个有效边界是外环；后续是内环洞口（暂按实心近似）
      if (boundIndex > 0 && !index.is(bound, 'IFCFACEOUTERBOUND')) {
        context.skipped.add('IFCFACEBOUND(内环洞口)');
        continue;
      }
      emitPolygon(context, points, matrix);
    }
  }
}

function extrudedAreaSolid(entity: StepEntity, context: GeometryContext, matrix: Mat4): void {
  const profile = profileOf(context.index, entity.args[0], context);
  const depth = asNumber(entity.args[3]) ?? 0;
  if (!profile || depth <= 0) return;
  if (profile.holes.length) context.skipped.add('带洞截面（按实心近似）');
  const position = axisPlacement(context.index, entity.args[1]);
  const localDirection = normalize(pointOf(context.index, entity.args[2]), [0, 0, 1]);
  const direction = normalize(transformDirection(position, localDirection), [0, 0, 1]);
  const bottom = profile.outer.map((point) => transformPoint(position, point));
  const offset: Vec3 = [direction[0] * depth, direction[1] * depth, direction[2] * depth];
  const top = bottom.map((point): Vec3 => [point[0] + offset[0], point[1] + offset[1], point[2] + offset[2]]);

  emitPolygon(context, bottom, matrix, true);
  emitPolygon(context, top, matrix, false);
  for (let i = 0; i < bottom.length; i += 1) {
    const next = (i + 1) % bottom.length;
    const a = bottom[i]!, b = bottom[next]!, c = top[next]!, d = top[i]!;
    emitTriangle(context, a, b, c, matrix);
    emitTriangle(context, a, c, d, matrix);
  }
}

function dispatch(context: GeometryContext, entity: StepEntity, matrix: Mat4, stack: Set<number>, depth: number): void {
  const index = context.index;
  const name = entity.name;

  if (index.is(entity, 'IFCPRODUCTDEFINITIONSHAPE')) {
    for (const item of index.list(entity, 2)) evaluateItem(context, item, matrix, stack, depth + 1);
  } else if (index.is(entity, 'IFCSHAPEREPRESENTATION', 'IFCGEOMETRICSET')) {
    const itemIndex = index.is(entity, 'IFCSHAPEREPRESENTATION') ? 3 : 0;
    for (const item of index.list(entity, itemIndex)) evaluateItem(context, item, matrix, stack, depth + 1);
  } else if (index.is(entity, 'IFCPOLYGONALFACESET')) {
    polygonalFaceSet(entity, context, matrix);
  } else if (index.is(entity, 'IFCTRIANGULATEDFACESET')) {
    triangulatedFaceSet(entity, context, matrix);
  } else if (index.is(entity, 'IFCFACETEDBREP', 'IFCADVANCEDBREP', 'IFCMANIFOLDSOLIDBREP', 'IFCBREPWITHOVOIDS')) {
    evaluateItem(context, entity.args[0], matrix, stack, depth + 1);
  } else if (index.is(entity, 'IFCSHELLBASEDSURFACEMODEL', 'IFCFACEBASEDSURFACEMODEL')) {
    for (const item of index.list(entity, 0)) evaluateItem(context, item, matrix, stack, depth + 1);
  } else if (index.is(entity, 'IFCCONNECTEDFACESET')) {
    // IFC2X3：IfcConnectedFaceSet.CfsFaces 就是面列表，与 IfcClosedShell 同构
    shell(entity, context, matrix);
  } else if (index.is(entity, 'IFCCLOSEDSHELL', 'IFCOPENSHELL')) {
    shell(entity, context, matrix);
  } else if (index.is(entity, 'IFCEXTRUDEDAREASOLID')) {
    extrudedAreaSolid(entity, context, matrix);
  } else if (index.is(entity, 'IFCMAPPEDITEM')) {
    const source = index.ref(entity, 0);
    const representation = source ? index.entity(source.args[1]) : undefined;
    if (!representation) {
      skip(context, entity);
      return;
    }
    // IFC 规范：几何定义在 MappingOrigin 坐标系里；MappingTarget 把它变换到
    // 产品坐标系。故先把点从 origin 坐标系取回（inverse），再依次施加 target / product。
    const origin = source ? axisPlacement(index, source.args[0]) : IDENTITY;
    const target = transformationOperator(index, entity.args[1]);
    const composed = multiply(matrix, multiply(target, invertAffine(origin)));
    evaluateItem(context, representation, composed, stack, depth + 1);
  } else if (index.is(entity, 'IFCBOOLEANRESULT', 'IFCBOOLEANCLIPPINGRESULT')) {
    context.skipped.add('IFCBOOLEANRESULT（布尔未求值，取第一操作数）');
    evaluateItem(context, entity.args[1], matrix, stack, depth + 1);
  } else if (/IFCPOLYLINE|IFCCIRCLE|IFCELLIPSE|IFCPLANE|IFCBSPLINE|IFCTRIMMEDCURVE|IFCCOMPOSITECURVE|IFCSTYLEDITEM|IFCAXIS2PLACEMENT|IFCCARTESIANPOINT/.test(name)) {
    // 线框 / 曲面定义 / 样式项：不是实体表面，静默跳过
  } else {
    skip(context, entity);
  }
}

/**
 * 递归求值一个几何项 / 形状表示。
 * stack 是「当前递归栈」而非全局 visited：同一个 mapped representation 被
 * 多个构件复用时仍会各自生成几何，只有真正的自引用成环才会被挡住。
 */
export function evaluateItem(
  context: GeometryContext,
  value: StepValue | StepEntity | undefined,
  matrix: Mat4,
  stack: Set<number> = new Set(),
  depth = 0,
): void {
  const entity = context.index.entity(value);
  if (!entity || depth > 32 || stack.has(entity.id)) return;
  stack.add(entity.id);
  try {
    dispatch(context, entity, matrix, stack, depth);
  } finally {
    stack.delete(entity.id);
  }
}

/** 供语义层使用：把某个表示实体（或参数值）求值成三角汤。 */
export function evaluateRepresentation(
  index: StepIndex,
  value: StepValue | StepEntity | undefined,
  matrix: Mat4,
  options: GeometryOptions = {},
): GeometryContext {
  const context = createGeometryContext(index, options);
  evaluateItem(context, value, matrix);
  return context;
}

/** 把 0..1 的 IFCCOLOURRGB 转成导入契约里的 '#rrggbb'。 */
export function colorHex(index: StepIndex, value: StepValue | StepEntity | undefined): string | null {
  const entity = index.entity(value);
  if (!entity || !index.is(entity, 'IFCCOLOURRGB')) return null;
  const channels = [1, 2, 3].map((position) => asNumber(entity.args[position]) ?? 0);
  return `#${channels
    .map((channel) => Math.round(Math.max(0, Math.min(1, channel)) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** 属性值的可读文本（IFCLABEL / IFCREAL / .T. / 引用到简单值等）。 */
export function valueText(index: StepIndex, value: StepValue | undefined): string | null {
  const direct = asText(value);
  const resolved = direct === null && value?.kind === 'ref'
    ? asText(index.byId(value.id)?.args[0])
    : null;
  const text = direct ?? resolved;
  return text === null || text === '' ? null : text;
}

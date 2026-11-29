/**
 * IFC 导入的可复用入口。
 *
 * 分三层，调用方按需选一层，不必重复解析：
 *   1. parseStepText()                 通用 STEP P21 文本 → 实体表（也能读普通 STEP）
 *   2. parseIfcDocument(text)         IFC 语义 → 构件 / 几何 / 材质 / 属性 / 单位（纯数据，服务端可用）
 *   3. parseIfc(buffer, context)      统一导入契约 → ImportedModel（UI / 拖拽 / 批量导入都走这个）
 * 另有 partsFromIfcDocument() / summarizeIfcDocument() 供明细表、AI 摘要等复用。
 *
 * 只有本文件依赖 three；step.ts / geometry.ts / document.ts 是纯 TS，
 * esbuild 可以直接打进 Node 脚本或服务端 AI 链路。
 */
import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { parseIfcDocument } from './document';
import { looksLikeHtml } from './github';
import type { IfcDocumentModel, IfcParseOptions } from './document';
import type { ImportContext, ImportedModel, ImportedPart } from '../types';
import { DEFAULT_IMPORT_COLOR } from '../types';

export * from './step';
export * from './geometry';
export { parseIfcDocument, categoryLabel, isIfcProductEntity } from './document';
export type {
  IfcDocumentModel, IfcParseOptions, IfcProduct, IfcStorey,
} from './document';

/** 与 parseStepText 的文本上限一致；在生成等大 JS 字符串之前就拦下来。 */
const MAX_IFC_BYTES = 100_000_000;

/** IFC 是文本格式；同时兼容 BOM 与个别导出器写出的 NUL 填充。 */
export function decodeIfcText(data: ArrayBuffer): string {
  if (data.byteLength > MAX_IFC_BYTES) {
    throw new Error(
      `IFC 文件有 ${(data.byteLength / 1_000_000).toFixed(0)} MB，超过浏览器单次导入的 100 MB 上限。`
      + '请先运行 npm run ifc:split -- <文件> 离线分片，再导入分片文件。',
    );
  }
  const bytes = new Uint8Array(data);
  const offset = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const text = new TextDecoder('utf-8').decode(bytes.subarray(offset));
  if (looksLikeHtml(text)) {
    throw new Error(
      '这个文件是网页（很可能是从 GitHub 代码页另存的 HTML），不是 IFC 文件。'
      + '请运行 npm run ifc:unpack -- <文件> 还原出原始 IFC，或在 GitHub 页面点 Raw / Download 后重新下载。',
    );
  }
  return text;
}

/** 语义模型 → 带颜色的三角网格部件；只有第 3 层需要 three。 */
export function partsFromIfcDocument(model: IfcDocumentModel): ImportedPart[] {
  const parts: ImportedPart[] = [];
  for (const product of model.products) {
    if (!product.triangles) continue;
    const color = product.color ?? DEFAULT_IMPORT_COLOR;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(product.positions, 3));
    const tint = new Color(color);
    const colors = new Float32Array(product.positions.length);
    for (let index = 0; index < product.positions.length; index += 3) {
      colors[index] = tint.r;
      colors[index + 1] = tint.g;
      colors[index + 2] = tint.b;
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    parts.push({ name: product.name, geometry, color });
  }
  return parts;
}

/** 语义模型 → 标准 ImportedModel（轴向 / 单位仍交给统一管线归一）。 */
export function ifcImportedModel(model: IfcDocumentModel): ImportedModel {
  const parts = partsFromIfcDocument(model);
  const base: ImportedModel = {
    format: 'ifc',
    formatLabel: model.schema ? `IFC（${model.schema}）` : 'IFC',
    parts,
    upAxis: model.upAxis,
    unitMeters: model.unitMeters,
    notices: model.notices,
    details: model.details,
    detailsLabel: 'IFC 构件清单',
  };
  if (!parts.length) {
    base.blocked = {
      reason: '这份 IFC 里没有能识别的实体几何（可能只有线框、IFC 类型定义或未支持的扫掠/布尔表达）。',
      steps: [
        '在 Revit / Archicad / BlenderBIM 里把模型导出为 IFC4 三角网格（Tessellation）后重试。',
        '或用 IfcConvert / BlenderBIM 转成 glTF、OBJ、STEP 再导入；STEP 走 OCCT 链路可保留面颜色。',
        '下方清单列出了读到的构件与属性，可用来确认文件本身是否正确。',
      ],
    };
  }
  return base;
}

/** 统一导入管线的解析器入口；扩展名分派见 ../catalog.ts 与 ../index.ts。 */
export function parseIfc(
  data: ArrayBuffer,
  _context: ImportContext,
  options: IfcParseOptions = {},
): ImportedModel {
  return ifcImportedModel(parseIfcDocument(decodeIfcText(data), options));
}

/** 给 AI 上下文 / 日志用的紧凑摘要，避免把整份 IFC 塞进上下文。 */
export function summarizeIfcDocument(model: IfcDocumentModel): string {
  const categories = new Map<string, number>();
  for (const product of model.products) {
    categories.set(product.category, (categories.get(product.category) ?? 0) + 1);
  }
  const breakdown = [...categories.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([category, count]) => `${category}×${count}`)
    .join('、');
  const lines = [
    `${model.schema ?? 'IFC'}：${model.stats.products} 个构件 / ${model.stats.withGeometry} 个带几何 / ${model.stats.triangles} 三角面`,
    `单位：${model.unitMeters} 米/单位；向上轴：Z`,
    breakdown ? `类别：${breakdown}` : null,
    model.storeys.length ? `标高：${model.storeys.map((storey) => storey.name).join('、')}` : null,
    model.materials.length ? `材质：${model.materials.map((material) => material.name).join('、')}` : null,
    model.stats.skipped.length ? `未完整求值：${model.stats.skipped.slice(0, 5).join('、')}` : null,
  ];
  return lines.filter((line): line is string => line !== null).join('\n');
}

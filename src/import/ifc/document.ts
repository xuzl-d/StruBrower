/**
 * IFC 文档语义层：把实体表解释成「构件 + 几何 + 材质 + 属性 + 楼层 + 单位」。
 *
 * 这是可复用的中间层：除了给导入管线用，AI 上下文、明细表、属性面板或
 * 服务端脚本都可以直接调用 parseIfcDocument() 拿到完整语义，不必各自解析
 * 一遍 IFC 文本。本文件不依赖 three / DOM，能被 esbuild 直接打进 Node。
 *
 * 坐标：IFC 标准 Z-up；几何已烘焙 IfcLocalPlacement 链，但**没有**做单位缩放，
 * 单位以 unitMeters 返回，交给统一导入管线换算（导入对话框可覆盖）。
 */
import { asList, asNumber, asRefId, asText, parseStepText, StepIndex } from './step';
import type { StepEntity, StepValue } from './step';
import { colorHex, createGeometryContext, evaluateItem, localPlacement, valueText } from './geometry';
import type { GeometryOptions } from './geometry';

export interface IfcParseOptions extends GeometryOptions {
  /** 是否解析 Pset / 数量字段（大文件可关掉省时间） */
  includeProperties?: boolean;
  /** 诊断清单最多列多少个构件 */
  maxDetails?: number;
}

export interface IfcProduct {
  entityId: number;
  globalId: string | null;
  name: string;
  description: string | null;
  objectType: string | null;
  /** IFC 实体名，如 IFCWALL */
  entityName: string;
  /** 可读类别，如「墙」 */
  category: string;
  storey: string | null;
  materialName: string | null;
  /** '#rrggbb'，无样式时为 null */
  color: string | null;
  properties: Record<string, string>;
  /** 非索引三角汤（每 9 个数字一个三角形） */
  positions: number[];
  triangles: number;
}

export interface IfcStorey {
  entityId: number;
  name: string;
  elevation: number | null;
}

export interface IfcDocumentModel {
  schema: string | null;
  unitMeters: number;
  upAxis: 'z';
  products: IfcProduct[];
  storeys: IfcStorey[];
  materials: Array<{ name: string; color: string | null }>;
  /** 给用户看的提示（版本、单位、降级、跳过的实体） */
  notices: string[];
  /** 导入对话框折叠区里的构件清单 */
  details: string[];
  stats: {
    entities: number;
    products: number;
    withGeometry: number;
    triangles: number;
    skipped: string[];
    truncated: boolean;
    propertySets: number;
  };
  /** 原始实体索引，供高级调用方继续查询，避免重复解析 */
  step: StepIndex;
}

/** 常见 IfcProduct 子类；新增类型只需往这里加一行。 */
const PRODUCT_ENTITIES = new Set([
  'IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCPLATE',
  'IFCMEMBER', 'IFCSTRUT', 'IFCFOOTING', 'IFCPILE', 'IFCROOF', 'IFCSTAIR', 'IFCSTAIRFLIGHT',
  'IFCRAMP', 'IFCRAMPFLIGHT', 'IFCRAILING', 'IFCCURTAINWALL', 'IFCDOOR', 'IFCWINDOW',
  'IFCCOVERING', 'IFCBUILDINGELEMENTPROXY', 'IFCBUILDINGELEMENTPART', 'IFCELEMENTASSEMBLY',
  'IFCFURNISHINGELEMENT', 'IFCFURNITURE', 'IFCSPACE', 'IFCZONE', 'IFCTRANSPORTELEMENT',
  'IFCREINFORCINGBAR', 'IFCREINFORCINGMESH', 'IFCTENDON', 'IFCTENDONANCHOR',
  'IFCFLOWSEGMENT', 'IFCFLOWFITTING', 'IFCFLOWTERMINAL', 'IFCDUCTSEGMENT', 'IFCDUCTFITTING',
  'IFCPIPESEGMENT', 'IFCPIPEFITTING', 'IFCCABLESEGMENT', 'IFCCABLEFITTING',
  'IFCELECTRICALAPPLIANCE', 'IFCLIGHTFIXTURE', 'IFCMECHANICALFASTENER', 'IFCDISCRETEACCESSORY',
  'IFCVOIDINGFEATURE', 'IFCSURFACEFEATURE', 'IFCBRIDGEPART', 'IFCBRIDGE', 'IFCSIGNAL',
  'IFCGENERICIFCPRODUCT', 'IFCPROXY', 'IFCGEOGRAPHICELEMENT', 'IFCALIGNMENT',
]);

const CATEGORY_LABELS: Record<string, string> = {
  IFCWALL: '墙', IFCWALLSTANDARDCASE: '墙', IFCCOLUMN: '柱', IFCBEAM: '梁',
  IFCSLAB: '楼板', IFCPLATE: '板', IFCMEMBER: '桁架构件', IFCSTRUT: '支撑',
  IFCFOOTING: '基础', IFCPILE: '桩', IFCROOF: '屋顶', IFCSTAIR: '楼梯',
  IFCSTAIRFLIGHT: '梯段', IFCRAMP: '坡道', IFCRAILING: '栏杆', IFCCURTAINWALL: '幕墙',
  IFCDOOR: '门', IFCWINDOW: '窗', IFCCOVERING: '面层', IFCSPACE: '空间',
  IFCFURNITURE: '家具', IFCBUILDINGELEMENTPROXY: '构件代理',
  IFCFLOWSEGMENT: '管线', IFCDUCTSEGMENT: '风管', IFCPIPESEGMENT: '水管',
  IFCREINFORCINGBAR: '钢筋', IFCTENDON: '预应力筋', IFCPROXY: '代理',
};

export function categoryLabel(entityName: string): string {
  return CATEGORY_LABELS[entityName] ?? entityName.replace(/^IFC/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function isIfcProductEntity(entity: StepEntity): boolean {
  return PRODUCT_ENTITIES.has(entity.name);
}

/* ------------------------------ 单位 ------------------------------ */

const SI_PREFIX: Record<string, number> = {
  EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3,
  HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3,
  MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12, FEMTO: 1e-15, ATTO: 1e-18,
};

interface UnitScale {
  meters: number;
  description: string;
}

function siUnitMeters(index: StepIndex, unit: StepEntity | undefined): UnitScale | null {
  if (!unit) return null;
  let meters: number | null = null;
  let description = '';
  if (index.is(unit, 'IFCSIUNIT')) {
    const type = asText(unit.args[1]) ?? asText(unit.args[2]) ?? '';
    if (type !== 'LENGTHUNIT') return null;
    const rawPrefix = asText(unit.args[2]);
    const rawName = asText(unit.args[3]) ?? rawPrefix;
    description = `${rawPrefix && SI_PREFIX[rawPrefix] !== undefined ? `.${rawPrefix}.` : ''}.${rawName}.`;
    if (rawName === 'METRE' || rawName === 'METER') {
      meters = rawPrefix && SI_PREFIX[rawPrefix] !== undefined ? SI_PREFIX[rawPrefix]! : 1;
    } else if (rawName === 'FOOT') {
      meters = 0.3048;
    } else if (rawName === 'INCH') {
      meters = 0.0254;
    }
  } else if (index.is(unit, 'IFCCONVERSIONBASEDUNIT')) {
    const type = asText(unit.args[1]) ?? '';
    if (type !== 'LENGTHUNIT') return null;
    const factor = index.ref(unit, 3);
    const value = asNumber(factor?.args[0]);
    const base = siUnitMeters(index, index.entity(factor?.args[1]));
    if (value !== null && base && !Number.isNaN(base.meters)) {
      meters = value * base.meters;
      description = `${asText(unit.args[2]) ?? '换算单位'} → ${value} × ${base.meters} m`;
    }
  }
  return meters === null ? null : { meters, description };
}

function lengthUnitMeters(index: StepIndex): UnitScale {
  for (const assignment of index.ofType('IFCUNITASSIGNMENT')) {
    for (const unitValue of index.list(assignment, 0)) {
      const scale = siUnitMeters(index, index.entity(unitValue));
      if (scale && scale.meters > 0) return scale;
    }
  }
  // 有些导出器不写 IFCUNITASSIGNMENT，直接散落 IFCSIUNIT
  for (const unit of index.ofType('IFCSIUNIT')) {
    const scale = siUnitMeters(index, unit);
    if (scale && scale.meters > 0) return scale;
  }
  return { meters: 1, description: '米（文件未声明长度单位，按 IFC 默认）' };
}

/* ------------------------------ 遍历参数树找颜色 / 材质 / 属性 ------------------------------ */

function walkValue(index: StepIndex, value: StepValue | undefined, visit: (entity: StepEntity) => boolean): boolean {
  if (!value) return false;
  switch (value.kind) {
    case 'ref': {
      const entity = index.byId(value.id);
      return entity ? visit(entity) : false;
    }
    case 'list':
      return value.items.some((item) => walkValue(index, item, visit));
    case 'typed':
      return value.args.some((item) => walkValue(index, item, visit));
    default:
      return false;
  }
}

/** 样式链里不会藏着坐标表；遇到这些实体直接剪枝，避免大文件里做无用的深搜。 */
const COLOR_WALK_SKIP = /^(IFCCARTESIANPOINT|IFCDIRECTION|IFCPOLYLOOP|IFCPOLYGONALFACESET|IFCTRIANGULATEDFACESET|IFCINDEXED|IFCCLOSEDSHELL|IFCOPENSHELL|IFCCONNECTEDFACESET|IFCFACE|IFCPOLYLINE|IFCLOCALPLACEMENT|IFCAXIS2PLACEMENT)/;

/** 从样式链里找第一个 IFCCOLOURRGB；对 IFC2X3 / IFC4 的不同挂载方式都有效。 */
function findColor(index: StepIndex, root: StepEntity | undefined): string | null {
  if (!root) return null;
  const seen = new Set<number>();
  let found: string | null = null;
  function visit(entity: StepEntity, depth: number): boolean {
    if (depth > 8 || seen.has(entity.id) || COLOR_WALK_SKIP.test(entity.name)) return false;
    seen.add(entity.id);
    const direct = colorHex(index, entity);
    if (direct) {
      found = direct;
      return true;
    }
    for (const argument of entity.args) {
      if (walkValue(index, argument, (candidate) => visit(candidate, depth + 1))) return true;
    }
    return false;
  }
  visit(root, 0);
  return found;
}

/**
 * IFC2X3 的样式是「反向挂载」：IFCSTYLEDITEM(Item, Styles, Name) 引用几何项，
 * 而不是挂在几何项里。仅从 Styles 出发找颜色，别沿 Item 走进几百万个面。
 */
function styledItemColors(index: StepIndex): Map<number, string> {
  const colors = new Map<number, string>();
  for (const styled of index.ofType('IFCSTYLEDITEM')) {
    const itemId = asRefId(styled.args[0]);
    if (!itemId || colors.has(itemId)) continue;
    for (const style of asList(styled.args[1])) {
      const color = findColor(index, index.entity(style));
      if (color) {
        colors.set(itemId, color);
        break;
      }
    }
  }
  return colors;
}

/** 优先用 IFCSTYLEDITEM 的反向样式，再兼容 IFC4 里正向挂在表示上的样式。 */
function representationColor(index: StepIndex, representation: StepEntity, itemColors: Map<number, string>): string | null {
  const itemIndex = index.is(representation, 'IFCSHAPEREPRESENTATION') ? 3 : 0;
  for (const item of index.list(representation, itemIndex)) {
    const itemId = asRefId(item);
    const color = itemId === null ? null : itemColors.get(itemId);
    if (color) return color;
  }
  return findColor(index, representation);
}

function firstMaterial(index: StepIndex, value: StepValue | StepEntity | undefined, depth = 0): StepEntity | null {
  const entity = index.entity(value);
  if (!entity || depth > 6) return null;
  if (index.is(entity, 'IFCMATERIAL')) return entity;
  for (const argument of entity.args) {
    let result: StepEntity | null = null;
    walkValue(index, argument, (candidate) => {
      if (index.is(candidate, 'IFCMATERIAL')) {
        result = candidate;
        return true;
      }
      const nested = firstMaterial(index, candidate, depth + 1);
      if (nested) {
        result = nested;
        return true;
      }
      return false;
    });
    if (result) return result;
  }
  return null;
}

function propertyValue(index: StepIndex, property: StepEntity): string | null {
  // Name / Description 之后第一个可读的数值或文本（跳过单位引用）
  for (let position = 2; position < property.args.length; position += 1) {
    const value = property.args[position];
    const text = valueText(index, value);
    if (text && text !== asText(property.args[0]) && text !== asText(property.args[1])) return text;
  }
  return valueText(index, property.args[1]);
}

/* ------------------------------ 表示（representation）选择 ------------------------------ */

const REP_PRIORITY: Record<string, number> = { BODY: 0, TESSELLATION: 1, SURFACE: 2, MESH: 2, BOX: 3 };
const REP_SKIP = new Set(['AXIS', 'FOOTPRINT', 'ANNOTATION', 'PROFILE', 'CLEARANCE', 'LIGHTING']);

function pickRepresentation(index: StepIndex, shape: StepEntity | undefined): StepEntity | undefined {
  if (!shape) return undefined;
  if (index.is(shape, 'IFCSHAPEREPRESENTATION', 'IFCGEOMETRICSET')) return shape;
  const representations = index.refs(shape, 2);
  const usable = representations.filter((entity) => {
    const identifier = (index.text(entity, 1) ?? '').toUpperCase();
    return !REP_SKIP.has(identifier);
  });
  usable.sort((a, b) => {
    const score = (entity: StepEntity): number => {
      const identifier = (index.text(entity, 1) ?? '').toUpperCase();
      return REP_PRIORITY[identifier] ?? 4;
    };
    return score(a) - score(b);
  });
  return usable[0] ?? representations[0];
}

/* ------------------------------ 主入口 ------------------------------ */

export function parseIfcDocument(text: string, options: IfcParseOptions = {}): IfcDocumentModel {
  const document = parseStepText(text);
  const index = new StepIndex(document);
  if (!document.entities.size) {
    throw new Error('不是有效的 IFC/STEP 文件：没有读到任何实体。');
  }
  const hasIfcEntity = [...document.entities.values()].some(
    (entity) => entity.name.startsWith('IFC') || index.schema?.toUpperCase().startsWith('IFC'),
  );
  if (!hasIfcEntity) {
    throw new Error('这是一份普通 STEP 几何文件，不是 IFC 模型；请改用 STEP 导入。');
  }

  const notices: string[] = [];
  const schema = index.schema;
  if (schema) notices.push(`IFC 版本：${schema}。`);
  const unit = lengthUnitMeters(index);
  const unitMeters = unit.meters;
  if (unitMeters !== 1) {
    notices.push(`长度单位按 ${unit.description} 换算为 ${unitMeters} 米/单位。`);
  }

  /* ---- 关系表：材质 / 属性 / 楼层 ---- */
  const productMaterial = new Map<number, { name: string; color: string | null }>();
  const materialColors = new Map<number, string | null>();
  for (const definition of index.ofType('IFCMATERIALDEFINITIONREPRESENTATION')) {
    const material = index.ref(definition, 3);
    if (material) materialColors.set(material.id, findColor(index, definition));
  }
  for (const relation of index.ofType('IFCRELASSOCIATESMATERIAL')) {
    const related = index.refs(relation, 4);
    const material = firstMaterial(index, relation.args[5]);
    if (!material) continue;
    const entry = {
      name: index.text(material, 0) ?? 'IFC 材质',
      color: materialColors.get(material.id) ?? findColor(index, material),
    };
    for (const product of related) productMaterial.set(product.id, entry);
  }

  const productProperties = new Map<number, Record<string, string>>();
  let propertySets = 0;
  if (options.includeProperties !== false) {
    const addSet = (set: StepEntity | undefined, ids: number[]): void => {
      if (!set || !index.is(set, 'IFCPROPERTYSET')) return;
      propertySets += 1;
      const setName = index.text(set, 2) ?? 'Pset';
      for (const item of index.refs(set, 4)) {
        const key = index.text(item, 0);
        const value = propertyValue(index, item);
        if (!key || value === null) continue;
        for (const id of ids) {
          const bucket = productProperties.get(id) ?? {};
          bucket[`${setName}.${key}`] = value;
          productProperties.set(id, bucket);
        }
      }
    };
    for (const relation of index.ofType('IFCRELDEFINESBYPROPERTIES')) {
      addSet(index.ref(relation, 5), index.refs(relation, 4).map((entity) => entity.id));
    }
    for (const relation of index.ofType('IFCRELDEFINESBYTYPE')) {
      const type = index.ref(relation, 5);
      const ids = index.refs(relation, 4).map((entity) => entity.id);
      if (!type) continue;
      for (const argument of type.args) {
        walkValue(index, argument, (candidate) => {
          if (index.is(candidate, 'IFCPROPERTYSET')) addSet(candidate, ids);
          return false;
        });
      }
    }
  }

  const storeys: IfcStorey[] = index.ofType('IFCBUILDINGSTOREY').map((entity) => ({
    entityId: entity.id,
    name: index.text(entity, 2) ?? `标高 ${entity.id}`,
    elevation: asNumber(entity.args[9]) ?? null,
  }));
  const productStorey = new Map<number, string>();
  for (const relation of index.ofType('IFCRELCONTAINEDINSPATIALSTRUCTURE')) {
    const structure = index.ref(relation, 5);
    if (!structure) continue;
    const name = index.text(structure, 2) ?? `标高 ${structure.id}`;
    for (const product of index.refs(relation, 4)) productStorey.set(product.id, name);
  }

  /* ---- 产品 → 几何 ---- */
  const context = createGeometryContext(index, options);
  const representationColors = new Map<number, string | null>();
  const itemColors = styledItemColors(index);
  const products: IfcProduct[] = [];
  const entities = [...document.entities.values()].filter(
    (entity) => isIfcProductEntity(entity) || entity.extra.some((part) => PRODUCT_ENTITIES.has(part.name)),
  );
  entities.sort((a, b) => a.id - b.id);
  if (!entities.length) {
    throw new Error('文件里没有可导入的 IFC 构件（只有类型定义、关系或几何定义）。');
  }

  for (const entity of entities) {
    const globalId = index.text(entity, 0);
    const rawName = index.text(entity, 2);
    const entityName = entity.name;
    const category = categoryLabel(entityName);
    const name = rawName?.trim() || `${category} ${globalId?.slice(0, 8) ?? entity.id}`;
    const representation = pickRepresentation(index, index.ref(entity, 6));
    const placement = localPlacement(index, entity.args[5]);
    context.positions.length = 0;
    if (representation) evaluateItem(context, representation, placement);
    const positions = context.positions.splice(0);
    const material = productMaterial.get(entity.id);
    let color = material?.color ?? null;
    if (!color && representation) {
      if (!representationColors.has(representation.id)) {
        representationColors.set(representation.id, representationColor(index, representation, itemColors));
      }
      color = representationColors.get(representation.id) ?? null;
    }
    products.push({
      entityId: entity.id,
      globalId,
      name,
      description: index.text(entity, 3),
      objectType: index.text(entity, 4),
      entityName,
      category,
      storey: productStorey.get(entity.id) ?? null,
      materialName: material?.name ?? null,
      color,
      properties: productProperties.get(entity.id) ?? {},
      positions,
      triangles: positions.length / 9,
    });
  }

  const withGeometry = products.filter((product) => product.triangles > 0).length;
  const skipped = [...context.skipped].sort();
  if (skipped.length) {
    notices.push(`未完整求值的表达：${skipped.slice(0, 8).join('、')}${skipped.length > 8 ? ` 等 ${skipped.length} 种` : ''}。`);
  }
  if (context.truncated) notices.push('三角面数量达到上限，几何已截断。');
  if (propertySets) notices.push(`已读取 ${propertySets} 个属性集（语义信息不写入构件，见下方清单）。`);
  if (withGeometry < products.length) {
    notices.push(`${products.length - withGeometry} 个构件没有可识别的实体几何（可能只有线框或空表示）。`);
  }
  notices.push('IFC 是 Z-up；导入后为整体网格构件，不参与类型/标高联动。');

  const maxDetails = options.maxDetails ?? 200;
  const details = products.slice(0, maxDetails).map((product) => {
    const segments = [
      `${product.category}｜${product.name}`,
      product.globalId ? `GUID ${product.globalId}` : null,
      product.storey ? `楼层 ${product.storey}` : null,
      product.materialName ? `材质 ${product.materialName}` : null,
      product.triangles ? `${product.triangles} 面` : '无几何',
      Object.keys(product.properties).length ? `属性 ${Object.keys(product.properties).length} 项` : null,
    ].filter((segment): segment is string => segment !== null);
    return segments.join(' · ');
  });
  if (products.length > maxDetails) details.push(`… 其余 ${products.length - maxDetails} 个构件未列出`);

  const materials = [...new Map(
    [...productMaterial.values()].map((entry) => [entry.name, entry]),
  ).values()].map((entry) => ({ name: entry.name, color: entry.color }));

  return {
    schema,
    unitMeters,
    upAxis: 'z',
    products,
    storeys,
    materials,
    notices,
    details,
    stats: {
      entities: document.entities.size,
      products: products.length,
      withGeometry,
      triangles: context.totalTriangles,
      skipped,
      truncated: context.truncated,
      propertySets,
    },
    step: index,
  };
}

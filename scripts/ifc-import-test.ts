/**
 * IFC 导入模块回归测试（esbuild 打包成 .mjs 后用 node 执行）。
 *
 * 覆盖三层可复用 API：parseStepText（P21）、parseIfcDocument（语义）、
 * parseModelBuffer（统一导入管线）；以及导出→导入往返、单位、placement、
 * 挤出 / B-rep / 镶嵌 / mapped item、材质颜色、属性集、楼层与错误输入。
 *
 * 单独运行：npx esbuild scripts/ifc-import-test.ts --bundle --platform=node \
 *   --format=esm --outfile=.tmp/ifc-import-test.mjs --log-level=warning && node .tmp/ifc-import-test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildImportGeometry, countImportTriangles, formatForFile, guessUnitMeters,
  IMPORT_ACCEPT, IMPORT_LABELS, measureImport, parseModelBuffer,
} from '../src/import';
import {
  asText, decodeIfcText, ifcImportedModel, invertAffine, multiply, parseIfcDocument,
  parseStepText, partsFromIfcDocument, StepIndex, summarizeIfcDocument,
  transformPoint, triangulatePolygon,
} from '../src/import/ifc/index';
import {
  assignShards, createIndexCollector, IfcRecordScanner,
  recordEntityId, SHARD_FOOTER, shardHeader,
} from '../src/import/ifc/stream';
import {
  extractRawLines, findRawBlobUrl, looksLikeHtml, recoverIfcFromHtml, toRawDownloadUrl,
} from '../src/import/ifc/github';
import { exportIfc } from '../src/bim/ifc';
import { createDemoProject } from '../src/bim/template';

let failed = 0;
async function check(name: string, run: () => void | Promise<void>): Promise<void> {
  try {
    await run();
    console.log('  ✓', name);
  } catch (error) {
    failed += 1;
    console.error('  ✗', name, error instanceof Error ? error.message : error);
  }
}

const encoder = new TextEncoder();
const bufferOf = (text: string): ArrayBuffer => encoder.encode(text).buffer as ArrayBuffer;
const countOf = (text: string, needle: string): number => text.split(needle).length - 1;

function makeIfc(entities: string[], schema = 'IFC4'): string {
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0]'),'2;1');",
    "FILE_NAME('fixture.ifc','2026-01-01T00:00:00',('test'),(''),'fixture','fixture','');",
    `FILE_SCHEMA(('${schema}'));`,
    'ENDSEC;',
    'DATA;',
    ...entities,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}

const CONTEXT = [
  "#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-4,#11,$);",
  '#11=IFCAXIS2PLACEMENT3D(#12,$,$);',
  '#12=IFCCARTESIANPOINT((0.,0.,0.));',
];
const METRE_UNITS = [
  '#20=IFCUNITASSIGNMENT((#21));',
  '#21=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);',
];
const GUID = '2ABCDEFGHIJKLMNOPQRSTU';

/* ------------------------------------------------------------------ */
console.log('\n[1] P21 通用解析层');
/* ------------------------------------------------------------------ */

const p21 = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
/* 注释里的 ; 与 ' 不应干扰解析 */
#1=IFCTEST('a''b',$,IFCLABEL('\\X2\\4E2D6587\\X0\\'),(1.,-2.5E-3,3),.T.,*,IFCREAL(7.));
#2=(IFCA(1.)IFCB(2.));
#3=IFCCARTESIANPOINT((0.,0.,0.));
ENDSEC;
END-ISO-10303-21;`;

await check('HEADER 的 FILE_SCHEMA 被读出', () => {
  assert.equal(parseStepText(p21).schema, 'IFC4');
});

await check('引号转义 / \\X2\\ 中文 / 指数 / 枚举 / 空值 / typed 值', () => {
  const parsed = parseStepText(p21);
  const entity = parsed.entities.get(1)!;
  assert.equal(entity.name, 'IFCTEST');
  assert.equal(asText(entity.args[0]), "a'b");
  assert.equal(asText(entity.args[2]), '中文');
  assert.equal(asText(entity.args[3]), '1, -0.0025, 3');
  assert.equal(asText(entity.args[4]), 'T');
  assert.equal(entity.args[5]?.kind, 'null');
  assert.equal(asText(entity.args[6]), '7');
});

await check('复杂实体 #2=(A()B()) 保留附加部分', () => {
  const entity = parseStepText(p21).entities.get(2)!;
  assert.equal(entity.name, 'IFCA');
  assert.equal(entity.extra[0]?.name, 'IFCB');
});

await check('StepIndex 的按类型索引与引用解引用', () => {
  const index = new StepIndex(parseStepText(p21));
  assert.equal(index.ofType('IFCCARTESIANPOINT').length, 1);
  assert.equal(index.byId(1)?.name, 'IFCTEST');
  assert.equal(index.is(index.byId(1), 'IFCTEST'), true);
  assert.equal(index.entity({ kind: 'ref', id: 3 })?.name, 'IFCCARTESIANPOINT');
});

await check('跨行注释、BOM、NUL 不破坏实体表', () => {
  const parsed = parseStepText(`\uFEFF${p21.replace('#3=', '\0#3=')}`);
  assert.equal(parsed.entities.size, 3);
});

await check('矩阵乘 / 求逆 / 点变换', () => {
  const translation: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];
  assert.deepEqual(transformPoint(translation, [1, 2, 3]), [6, 8, 10]);
  const roundTrip = multiply(translation, invertAffine(translation));
  assert.ok(Math.abs(roundTrip[12]!) < 1e-9 && Math.abs(roundTrip[0]! - 1) < 1e-9);
});

await check('凹多边形耳切不丢面（L 形 6 点 → 4 三角）', () => {
  const ring: Array<[number, number, number]> = [
    [0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0],
  ];
  assert.equal(triangulatePolygon(ring).length, 4);
});

/* ------------------------------------------------------------------ */
console.log('\n[2] 统一导入管线：格式目录与往返');
/* ------------------------------------------------------------------ */

await check('.ifc 已注册到格式目录，文件选择器 / 拖拽分派自动生效', () => {
  assert.equal(formatForFile('model.IFC')?.id, 'ifc');
  assert.ok(IMPORT_ACCEPT.includes('.ifc'));
  assert.ok(IMPORT_LABELS.some((label) => label.includes('IFC')));
});

const demo = createDemoProject();
const exported = exportIfc(demo);
const visible = demo.elements.filter((element) => element.visible);

await check('自家 exportIfc 的输出可被 parseModelBuffer 读回', async () => {
  const model = await parseModelBuffer('demo.ifc', bufferOf(exported));
  assert.equal(model.format, 'ifc');
  assert.ok(model.formatLabel.includes('IFC4'));
  assert.equal(model.upAxis, 'z');
  assert.equal(model.unitMeters, 1);
  assert.equal(model.parts.length, visible.length);
});

await check('往返三角面数与导出文本一致', async () => {
  const model = await parseModelBuffer('demo.ifc', bufferOf(exported));
  const faces = countOf(exported, 'IFCINDEXEDPOLYGONALFACE(');
  assert.equal(model.parts.length, visible.length);
  assert.equal(countImportTriangles(model), faces);
  assert.ok(faces > 0);
});

await check('往返几何可合并、带颜色、坐标有限', async () => {
  const model = await parseModelBuffer('demo.ifc', bufferOf(exported));
  const geometry = buildImportGeometry(model, { upAxis: 'z', unitMeters: 1 });
  const position = geometry.getAttribute('position');
  assert.equal(position.count, countImportTriangles(model) * 3);
  assert.ok(geometry.getAttribute('color'));
  for (let i = 0; i < position.count; i += 1) {
    assert.ok(Number.isFinite(position.getX(i)) && Number.isFinite(position.getY(i)) && Number.isFinite(position.getZ(i)));
  }
  const size = measureImport(model, { upAxis: 'z', unitMeters: 1 });
  assert.ok(size.x > 0 && size.y > 0 && size.z > 0);
  geometry.dispose();
  model.parts.forEach((part) => part.geometry.dispose());
});

await check('语义 API 复用：构件 GUID / 类别 / 楼层 / 材质 / 清单', () => {
  const semantic = parseIfcDocument(exported);
  assert.equal(semantic.products.length, visible.length);
  assert.equal(semantic.stats.withGeometry, visible.length);
  assert.ok(semantic.products.every((product) => product.globalId && exported.includes(product.globalId)));
  assert.ok(semantic.products.every((product) => product.category.length > 0));
  assert.ok(semantic.storeys.length >= 1);
  assert.ok(semantic.materials.length >= 1);
  assert.equal(semantic.details.length, visible.length);
  assert.ok(semantic.notices.some((notice) => notice.includes('IFC4')));
  assert.ok(summarizeIfcDocument(semantic).includes('IFC4'));
});

await check('语义 → parts / ImportedModel 三个入口结果一致', () => {
  const semantic = parseIfcDocument(exported);
  const parts = partsFromIfcDocument(semantic);
  const model = ifcImportedModel(semantic);
  assert.equal(parts.length, model.parts.length);
  assert.equal(parts.length, semantic.stats.withGeometry);
  assert.equal(countImportTriangles(model), semantic.stats.triangles);
  parts.forEach((part) => part.geometry.dispose());
  model.parts.forEach((part) => part.geometry.dispose());
});

/* ------------------------------------------------------------------ */
console.log('\n[3] 手写 IFC：单位 / placement / 挤出 / 材质 / 属性');
/* ------------------------------------------------------------------ */

const wallIfc = makeIfc([
  ...CONTEXT,
  '#20=IFCUNITASSIGNMENT((#21));',
  '#21=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
  `#1=IFCPROJECT('${GUID}',$,'项目',$,$,$,$,(#10),#20);`,
  `#100=IFCWALL('${GUID}',$,'测试墙',$,'W-01',#110,#120,$);`,
  '#110=IFCLOCALPLACEMENT($,#111);',
  '#111=IFCAXIS2PLACEMENT3D(#112,$,$);',
  '#112=IFCCARTESIANPOINT((1000.,2000.,0.));',
  '#120=IFCPRODUCTDEFINITIONSHAPE($,$,(#130));',
  "#130=IFCSHAPEREPRESENTATION(#10,'Body','SweptSolid',(#140));",
  '#140=IFCEXTRUDEDAREASOLID(#150,#145,#160,4000.);',
  '#145=IFCAXIS2PLACEMENT3D(#146,$,$);',
  '#146=IFCCARTESIANPOINT((0.,0.,0.));',
  '#150=IFCRECTANGLEPROFILEDEF(.AREA.,$,#145,2000.,3000.);',
  '#160=IFCDIRECTION((0.,0.,1.));',
  "#200=IFCMATERIAL('混凝土',$,$);",
  `#201=IFCRELASSOCIATESMATERIAL('${GUID}',$,$,$,(#100),#200);`,
  '#210=IFCCOLOURRGB($,0.8,0.2,0.1);',
  '#211=IFCSURFACESTYLERENDERING(#210,$,$,$,$,$,$,$,$,.NOTDEFINED.);',
  '#212=IFCSURFACESTYLE($,.BOTH.,(#211));',
  '#213=IFCPRESENTATIONSTYLEASSIGNMENT((#212));',
  '#214=IFCSTYLEDITEM($,(#213),$);',
  "#215=IFCSTYLEDREPRESENTATION(#10,$,$,(#214));",
  '#216=IFCMATERIALDEFINITIONREPRESENTATION($,$,(#215),#200);',
  "#300=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('2H'),$);",
  "#301=IFCPROPERTYSINGLEVALUE('Length',$,IFCREAL(12.5),$);",
  `#302=IFCPROPERTYSET('${GUID}',$,'Pset_WallCommon',$,(#300,#301));`,
  `#303=IFCRELDEFINESBYPROPERTIES('${GUID}',$,$,$,(#100),#302);`,
  `#400=IFCBUILDINGSTOREY('${GUID}',$,'一层',$,$,#110,$,$,.ELEMENT.,0.);`,
  `#401=IFCRELCONTAINEDINSPATIALSTRUCTURE('${GUID}',$,$,$,(#100),#400);`,
]);

await check('.MILLI..METRE. 长度单位换算成 0.001 米/单位', async () => {
  const model = await parseModelBuffer('wall.ifc', bufferOf(wallIfc));
  assert.equal(model.unitMeters, 0.001);
  assert.equal(guessUnitMeters(model), 0.001);
  assert.ok(model.notices.some((notice) => notice.includes('0.001')));
  model.parts.forEach((part) => part.geometry.dispose());
});

await check('IFCLOCALPLACEMENT + 矩形挤出：12 个三角面、包围盒 2×3×4 米', async () => {
  const model = await parseModelBuffer('wall.ifc', bufferOf(wallIfc));
  assert.equal(countImportTriangles(model), 12);
  const size = measureImport(model, { upAxis: 'z', unitMeters: 0.001 });
  assert.ok(Math.abs(size.x - 2) < 1e-6, `x=${size.x}`);
  assert.ok(Math.abs(size.y - 3) < 1e-6, `y=${size.y}`);
  assert.ok(Math.abs(size.z - 4) < 1e-6, `z=${size.z}`);
  const geometry = buildImportGeometry(model, { upAxis: 'z', unitMeters: 0.001 });
  const position = geometry.getAttribute('position');
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < position.count; i += 1) {
    minX = Math.min(minX, position.getX(i));
    maxX = Math.max(maxX, position.getX(i));
  }
  assert.ok(Math.abs(minX - 0) < 1e-6, `minX=${minX}`);
  assert.ok(Math.abs(maxX - 2) < 1e-6, `maxX=${maxX}`);
  geometry.dispose();
  model.parts.forEach((part) => part.geometry.dispose());
});

await check('材质名称 / IFCCOLOURRGB / 属性集 / 楼层语义被读出', async () => {
  const semantic = parseIfcDocument(wallIfc);
  const product = semantic.products[0]!;
  assert.equal(product.name, '测试墙');
  assert.equal(product.category, '墙');
  assert.equal(product.entityName, 'IFCWALL');
  assert.equal(product.globalId, GUID);
  assert.equal(product.storey, '一层');
  assert.equal(product.materialName, '混凝土');
  assert.equal(product.color, '#cc331a');
  assert.equal(product.properties['Pset_WallCommon.FireRating'], '2H');
  assert.equal(product.properties['Pset_WallCommon.Length'], '12.5');
  assert.equal(product.objectType, 'W-01');
  assert.equal(semantic.storeys[0]?.name, '一层');
  assert.equal(semantic.materials[0]?.color, '#cc331a');
  assert.ok(semantic.details[0]?.includes('一层'));
});

await check('部件颜色落到网格顶点色', async () => {
  const model = await parseModelBuffer('wall.ifc', bufferOf(wallIfc));
  assert.equal(model.parts[0]?.color, '#cc331a');
  assert.ok(model.parts[0]?.geometry.getAttribute('color'));
  model.parts.forEach((part) => part.geometry.dispose());
});

/* ------------------------------------------------------------------ */
console.log('\n[4] 其它 IFC 几何表达');
/* ------------------------------------------------------------------ */

const brep = makeIfc([
  ...CONTEXT, ...METRE_UNITS,
  `#900=IFCBUILDINGELEMENTPROXY('${GUID}',$,'面片',$,$,$,#901,$);`,
  '#901=IFCPRODUCTDEFINITIONSHAPE($,$,(#902));',
  "#902=IFCSHAPEREPRESENTATION(#10,'Body','Brep',(#903));",
  '#903=IFCFACETEDBREP(#904);',
  '#904=IFCCLOSEDSHELL((#905));',
  '#905=IFCFACE((#906));',
  '#906=IFCFACEOUTERBOUND(#907,.T.);',
  '#907=IFCPOLYLOOP((#908,#909,#910,#911));',
  '#908=IFCCARTESIANPOINT((0.,0.,0.));',
  '#909=IFCCARTESIANPOINT((2.,0.,0.));',
  '#910=IFCCARTESIANPOINT((2.,1.,0.));',
  '#911=IFCCARTESIANPOINT((0.,1.,0.));',
]);

await check('IFCFACETEDBREP / CLOSEDSHELL / FACE / POLYLOOP → 2 个三角面', async () => {
  const model = await parseModelBuffer('brep.ifc', bufferOf(brep));
  assert.equal(countImportTriangles(model), 2);
  const size = measureImport(model, { upAxis: 'z', unitMeters: 1 });
  assert.ok(Math.abs(size.x - 2) < 1e-6);
  model.parts.forEach((part) => part.geometry.dispose());
});

const tessellation = makeIfc([
  ...CONTEXT, ...METRE_UNITS,
  `#920=IFCWALL('${GUID}',$,'三角网格',$,$,$,#921,$);`,
  '#921=IFCPRODUCTDEFINITIONSHAPE($,$,(#922));',
  "#922=IFCSHAPEREPRESENTATION(#10,'Body','Tessellation',(#923));",
  '#923=IFCTRIANGULATEDFACESET(#924,$,.T.,((1,2,3)),$);',
  '#924=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,0.,0.),(0.,1.,0.)));',
]);

await check('IFCTRIANGULATEDFACESET 的 CoordIndex → 1 个三角面', async () => {
  const model = await parseModelBuffer('tri.ifc', bufferOf(tessellation));
  assert.equal(countImportTriangles(model), 1);
  model.parts.forEach((part) => part.geometry.dispose());
});

const mapped = makeIfc([
  ...CONTEXT, ...METRE_UNITS,
  `#930=IFCWALL('${GUID}',$,'映射构件',$,$,$,#931,$);`,
  '#931=IFCPRODUCTDEFINITIONSHAPE($,$,(#932));',
  "#932=IFCSHAPEREPRESENTATION(#10,'Body','MappedRepresentation',(#933));",
  '#933=IFCMAPPEDITEM(#934,#935);',
  '#934=IFCREPRESENTATIONMAP(#936,#937);',
  '#936=IFCAXIS2PLACEMENT3D(#938,$,$);',
  '#938=IFCCARTESIANPOINT((0.,0.,0.));',
  "#937=IFCSHAPEREPRESENTATION(#10,'Body','Tessellation',(#939));",
  '#939=IFCPOLYGONALFACESET(#940,$,(#941),$);',
  '#940=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,0.,0.),(0.,1.,0.)));',
  '#941=IFCINDEXEDPOLYGONALFACE((1,2,3));',
  '#935=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#942,1.,$);',
  '#942=IFCCARTESIANPOINT((5.,0.,0.));',
]);

await check('IFCMAPPEDITEM 复用表示并施加 MappingTarget 平移', async () => {
  const model = await parseModelBuffer('mapped.ifc', bufferOf(mapped));
  assert.equal(countImportTriangles(model), 1);
  const geometry = buildImportGeometry(model, { upAxis: 'z', unitMeters: 1 });
  const position = geometry.getAttribute('position');
  assert.ok(Math.abs(position.getX(0) - 5) < 1e-6, `x=${position.getX(0)}`);
  geometry.dispose();
  model.parts.forEach((part) => part.geometry.dispose());
});

const concave = makeIfc([
  ...CONTEXT, ...METRE_UNITS,
  `#950=IFCWALL('${GUID}',$,'L形墙',$,$,$,#951,$);`,
  '#951=IFCPRODUCTDEFINITIONSHAPE($,$,(#952));',
  "#952=IFCSHAPEREPRESENTATION(#10,'Body','SweptSolid',(#953));",
  '#953=IFCEXTRUDEDAREASOLID(#954,$,#955,1.);',
  '#954=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#956);',
  '#956=IFCPOLYLINE((#957,#958,#959,#960,#961,#962));',
  '#957=IFCCARTESIANPOINT((0.,0.,0.));',
  '#958=IFCCARTESIANPOINT((2.,0.,0.));',
  '#959=IFCCARTESIANPOINT((2.,1.,0.));',
  '#960=IFCCARTESIANPOINT((1.,1.,0.));',
  '#961=IFCCARTESIANPOINT((1.,2.,0.));',
  '#962=IFCCARTESIANPOINT((0.,2.,0.));',
  '#955=IFCDIRECTION((0.,0.,1.));',
]);

await check('任意闭合轮廓（凹 L 形）挤出 → 20 个三角面且坐标有限', async () => {
  const model = await parseModelBuffer('concave.ifc', bufferOf(concave));
  assert.equal(countImportTriangles(model), 20);
  const geometry = buildImportGeometry(model, { upAxis: 'z', unitMeters: 1 });
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i += 1) {
    assert.ok(Number.isFinite(position.getZ(i)));
  }
  geometry.dispose();
  model.parts.forEach((part) => part.geometry.dispose());
});

const inchIfc = makeIfc([
  ...CONTEXT,
  '#20=IFCUNITASSIGNMENT((#21));',
  "#21=IFCCONVERSIONBASEDUNIT(#22,.LENGTHUNIT.,'INCH',#23);",
  '#22=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);',
  '#23=IFCMEASUREWITHUNIT(IFCREAL(25.4),#24);',
  '#24=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
  `#1=IFCWALL('${GUID}',$,'英寸构件',$,$,$,#901,$);`,
  '#901=IFCPRODUCTDEFINITIONSHAPE($,$,(#902));',
  "#902=IFCSHAPEREPRESENTATION(#10,'Body','Tessellation',(#903));",
  '#903=IFCTRIANGULATEDFACESET(#904,$,.T.,((1,2,3)),$);',
  '#904=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,0.,0.),(0.,1.,0.)));',
], 'IFC2X3');

await check('IFC2X3 + IFC CONVERSIONBASEDUNIT（英寸）→ 0.0254 米/单位', () => {
  const semantic = parseIfcDocument(inchIfc);
  assert.equal(semantic.schema, 'IFC2X3');
  assert.ok(Math.abs(semantic.unitMeters - 0.0254) < 1e-12, `${semantic.unitMeters}`);
  assert.equal(semantic.products[0]?.triangles, 1);
});

/* ------------------------------------------------------------------ */
console.log('\n[5] 降级与错误输入');
/* ------------------------------------------------------------------ */

await check('不支持的几何表达返回 blocked（含原因与下一步），并列出构件清单', async () => {
  const text = makeIfc([
    ...CONTEXT, ...METRE_UNITS,
    `#1=IFCWALL('${GUID}',$,'空几何墙',$,$,$,#901,$);`,
    '#901=IFCPRODUCTDEFINITIONSHAPE($,$,(#902));',
    "#902=IFCSHAPEREPRESENTATION(#10,'Body','SweptSolid',(#903));",
    '#903=IFCREVOLVEDAREASOLID(#904,$,#905,1.,0.);',
    '#904=IFCPROFILEDEF(.AREA.,$,$);',
    '#905=IFCAXIS2PLACEMENT3D(#12,$,$);',
  ]);
  const model = await parseModelBuffer('blocked.ifc', bufferOf(text));
  assert.equal(model.parts.length, 0);
  assert.ok(model.blocked);
  assert.ok(model.blocked!.steps.length >= 2);
  assert.equal(model.detailsLabel, 'IFC 构件清单');
  assert.equal(model.details?.length, 1);
  assert.ok(model.notices.some((notice) => notice.includes('IFCREVOLVEDAREASOLID')));
});

await check('空文件 / 普通 STEP / 只有类型定义都给出明确错误', async () => {
  await assert.rejects(
    () => parseModelBuffer('empty.ifc', bufferOf('')),
    /文件是空的/,
  );
  assert.throws(
    () => parseIfcDocument('ISO-10303-21;HEADER;ENDSEC;DATA;ENDSEC;END-ISO-10303-21;'),
    /没有读到任何实体/,
  );
  const plainStep = makeIfc([
    "#1=CARTESIAN_POINT('',(0.,0.,0.));",
    "#2=DIRECTION('',(1.,0.,0.));",
  ], 'AP214');
  await assert.rejects(
    () => parseModelBuffer('ap214.ifc', bufferOf(plainStep)),
    /普通 STEP 几何文件/,
  );
  const noProducts = makeIfc([...CONTEXT, ...METRE_UNITS, `#1=IFCPROJECT('${GUID}',$,'项目',$,$,$,$,(#10),#20);`]);
  await assert.rejects(
    () => parseModelBuffer('noproduct.ifc', bufferOf(noProducts)),
    /没有可导入的 IFC 构件/,
  );
});

await check('布尔结果降级取第一操作数并提示', async () => {
  const text = makeIfc([
    ...CONTEXT, ...METRE_UNITS,
    `#1=IFCWALL('${GUID}',$,'布尔构件',$,$,$,#901,$);`,
    '#901=IFCPRODUCTDEFINITIONSHAPE($,$,(#902));',
    "#902=IFCSHAPEREPRESENTATION(#10,'Body','CSG',(#903));",
    '#903=IFCBOOLEANRESULT(.DIFFERENCE.,#904,#905);',
    '#904=IFCTRIANGULATEDFACESET(#906,$,.T.,((1,2,3)),$);',
    '#905=IFCTRIANGULATEDFACESET(#906,$,.T.,((1,2,3)),$);',
    '#906=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,0.,0.),(0.,1.,0.)));',
  ]);
  const model = await parseModelBuffer('boolean.ifc', bufferOf(text));
  assert.equal(countImportTriangles(model), 1);
  assert.ok(model.notices.some((notice) => notice.includes('IFCBOOLEANRESULT')));
  model.parts.forEach((part) => part.geometry.dispose());
});

await check('decodeIfcText 去掉 BOM，且与 parseIfcDocument 组合可用', () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...encoder.encode(wallIfc)]);
  const text = decodeIfcText(bytes.buffer as ArrayBuffer);
  assert.ok(text.startsWith('ISO-10303-21;'));
  assert.equal(parseIfcDocument(text).products.length, 1);
  // 只测 byteLength 判定，避免测试里真的分配 100 MB
  assert.throws(
    () => decodeIfcText({ byteLength: 100_000_001 } as ArrayBuffer),
    /离线分片/,
  );
});

/* ------------------------------------------------------------------ */
console.log('\n[6] IFC2X3 面模型（IFCFACEBASEDSURFACEMODEL / IFCSTYLEDITEM 反向样式）');
/* ------------------------------------------------------------------ */

/** 生成一个带四边形面 + 反向挂载颜色的 IFC2X3 构件（base 为 id 段起点）。 */
function faceProduct(base: number, name: string): string[] {
  const id = (offset: number): string => `#${base + offset}`;
  return [
    `${id(0)}=IFCBUILDINGELEMENTPROXY('${GUID}',$,'${name}',$,$,${id(10)},${id(20)},$);`,
    `${id(10)}=IFCLOCALPLACEMENT($,${id(11)});`,
    `${id(11)}=IFCAXIS2PLACEMENT3D(${id(12)},$,$);`,
    `${id(12)}=IFCCARTESIANPOINT((0.,0.,0.));`,
    `${id(20)}=IFCPRODUCTDEFINITIONSHAPE($,$,(${id(30)}));`,
    `${id(30)}=IFCSHAPEREPRESENTATION(#10,'Body','SurfaceModel',(${id(40)}));`,
    `${id(40)}=IFCFACEBASEDSURFACEMODEL((${id(50)}));`,
    `${id(50)}=IFCCONNECTEDFACESET((${id(51)}));`,
    `${id(51)}=IFCFACE((${id(52)}));`,
    `${id(52)}=IFCFACEOUTERBOUND(${id(53)},.T.);`,
    `${id(53)}=IFCPOLYLOOP((${id(60)},${id(61)},${id(62)},${id(63)}));`,
    `${id(60)}=IFCCARTESIANPOINT((0.,0.,0.));`,
    `${id(61)}=IFCCARTESIANPOINT((2.,0.,0.));`,
    `${id(62)}=IFCCARTESIANPOINT((2.,3.,0.));`,
    `${id(63)}=IFCCARTESIANPOINT((0.,3.,0.));`,
    `${id(70)}=IFCCOLOURRGB($,0.2,0.6,0.9);`,
    `${id(71)}=IFCSURFACESTYLERENDERING(${id(70)},0.,$,$,$,$,$,$,.NOTDEFINED.);`,
    `${id(72)}=IFCSURFACESTYLE($,.BOTH.,(${id(71)}));`,
    `${id(73)}=IFCPRESENTATIONSTYLEASSIGNMENT((${id(72)}));`,
    `${id(74)}=IFCSTYLEDITEM(${id(40)},(${id(73)}),$);`,
  ];
}

const faceModelIfc = makeIfc([
  ...CONTEXT, ...METRE_UNITS,
  `#1=IFCPROJECT('${GUID}',$,'项目',$,$,$,$,(#10),#20);`,
  ...faceProduct(100, '面模型 A'),
  ...faceProduct(300, '面模型 B'),
  `#400=IFCBUILDINGSTOREY('${GUID}',$,'一层',$,$,$,$,$,.ELEMENT.,0.);`,
  `#401=IFCRELCONTAINEDINSPATIALSTRUCTURE('${GUID}',$,$,$,(#100),#400);`,
  `#402=IFCRELCONTAINEDINSPATIALSTRUCTURE('${GUID}',$,$,$,(#300),#400);`,
], 'IFC2X3');

await check('IFC2X3 面模型求值：2 个构件 / 4 个三角面 / IFC2X3 schema', async () => {
  const model = await parseModelBuffer('face.ifc', bufferOf(faceModelIfc));
  assert.ok(model.formatLabel.includes('IFC2X3'));
  assert.equal(model.parts.length, 2);
  assert.equal(countImportTriangles(model), 4);
  const size = measureImport(model, { upAxis: 'z', unitMeters: 1 });
  assert.ok(Math.abs(size.x - 2) < 1e-6 && Math.abs(size.y - 3) < 1e-6);
  model.parts.forEach((part) => part.geometry.dispose());
});

await check('IFCSTYLEDITEM 反向挂载的颜色被读到（不是默认灰）', () => {
  const semantic = parseIfcDocument(faceModelIfc);
  assert.equal(semantic.products.length, 2);
  assert.ok(semantic.products.every((product) => product.color === '#3399e6'));
  assert.ok(semantic.products.every((product) => product.triangles === 2));
  assert.ok(semantic.products.every((product) => product.storey === '一层'));
  assert.ok(!semantic.notices.some((notice) => notice.includes('IFCFACEBASEDSURFACEMODEL')));
});

/* ------------------------------------------------------------------ */
console.log('\n[7] 超大 IFC 流式预处理：索引 / 引用闭包 / 分片自洽');
/* ------------------------------------------------------------------ */

const streamChunks = [
  faceModelIfc.slice(0, 41),
  faceModelIfc.slice(41, 197),
  faceModelIfc.slice(197),
];

await check('分块扫描不被字符串里的 ; 误切，索引与 HEADER 正确', () => {
  const collector = createIndexCollector([
    'IFCRELCONTAINEDINSPATIALSTRUCTURE', 'IFCBUILDINGSTOREY', 'IFCSTYLEDITEM',
    'IFCUNITASSIGNMENT', 'IFCSIUNIT', 'IFCPROJECT',
  ]);
  const scanner = new IfcRecordScanner(collector.onRecord);
  streamChunks.forEach((chunk) => scanner.push(chunk));
  scanner.finish();
  const index = collector.result();
  assert.equal(index.schema, 'IFC2X3');
  assert.equal(index.types[100] !== 0 && index.types[300] !== 0, true);
  assert.ok(index.header.some((record) => record.includes("'2;1'")));
  assert.equal(index.records.get('IFCSTYLEDITEM')?.size, 2);
  assert.equal(index.records.get('IFCRELCONTAINEDINSPATIALSTRUCTURE')?.size, 2);
});

await check('按引用闭包切出的两个分片都能独立导入，几何/单位/楼层/颜色不丢', () => {
  const collector = createIndexCollector([
    'IFCRELCONTAINEDINSPATIALSTRUCTURE', 'IFCBUILDINGSTOREY', 'IFCSTYLEDITEM',
    'IFCUNITASSIGNMENT', 'IFCSIUNIT', 'IFCPROJECT',
  ]);
  const scanner = new IfcRecordScanner(collector.onRecord);
  streamChunks.forEach((chunk) => scanner.push(chunk));
  scanner.finish();
  const index = collector.result();
  const globalRoots = [1, 10, 11, 12, 20, 21, 400];
  const groups = [
    { name: 'A', roots: [...globalRoots, 100, 401] },
    { name: 'B', roots: [...globalRoots, 300, 402] },
  ];
  const backRefs = new Map<number, number[]>([[140, [174]], [340, [374]]]);
  const masks = assignShards(index, groups, backRefs);
  assert.equal(masks[100]! & 1, 1);
  assert.equal(masks[300]! & 2, 2);
  // 共享上下文每片都有一份，专用几何互不串片
  assert.equal(masks[1]! & 3, 3);
  assert.equal(masks[340]! & 1, 0);

  const shards: string[][] = [[], []];
  const writer = new IfcRecordScanner((record) => {
    const id = recordEntityId(record);
    if (id === null || id > index.maxId || !masks[id]) return;
    for (let bit = 0; bit < 2; bit += 1) {
      if (masks[id]! & (1 << bit)) shards[bit]!.push(record);
    }
  });
  streamChunks.forEach((chunk) => writer.push(chunk));
  writer.finish();

  const names = ['面模型 A', '面模型 B'];
  shards.forEach((records, bit) => {
    const text = shardHeader(index) + records.join('') + SHARD_FOOTER;
    const model = parseIfcDocument(text);
    assert.equal(model.products.length, 1, `分片 ${bit} 构件数`);
    assert.equal(model.products[0]!.name, names[bit]);
    assert.equal(model.products[0]!.triangles, 2, `分片 ${bit} 三角面`);
    assert.equal(model.products[0]!.color, '#3399e6', `分片 ${bit} 颜色`);
    assert.equal(model.unitMeters, 1, `分片 ${bit} 单位`);
    assert.equal(model.storeys[0]?.name, '一层', `分片 ${bit} 楼层`);
    assert.equal(model.schema, 'IFC2X3', `分片 ${bit} schema`);
  });
});

console.log('\n[8] GitHub 网页还原（误存为 .ifc 的 HTML）');

await check('looksLikeHtml 区分 GitHub 页面与真实 IFC 文本', () => {
  assert.equal(looksLikeHtml('<!DOCTYPE html><html lang="en"><head></head></html>'), true);
  assert.equal(looksLikeHtml('\uFEFF\n<html><body>错误页</body></html>'), true);
  assert.equal(looksLikeHtml(wallIfc), false);
});

await check('extractRawLines 不被行内 ] 与转义引号截断', () => {
  const line = 'FILE_NAME(\'a]b.ifc\',\'2026-06-23\');';
  const page = `<!DOCTYPE html><html><script>{"codeViewBlobLayoutRoute":{"rawLines":["ISO-10303-21;",${JSON.stringify(line)},"END-ISO-10303-21;"]},"next":1}</script></html>`;
  assert.deepEqual(extractRawLines(page), ['ISO-10303-21;', line, 'END-ISO-10303-21;']);
  assert.equal(extractRawLines('<html>无内容</html>'), null);
});

await check('recoverIfcFromHtml 优先用内嵌 rawLines，否则给 rawBlobUrl', () => {
  const withLines = '<html>{"rawLines":["ISO-10303-21;","DATA;","END-ISO-10303-21;"]}</html>';
  const recovered = recoverIfcFromHtml(withLines);
  assert.equal(recovered?.kind, 'text');
  if (recovered?.kind === 'text') assert.ok(recovered.text.includes('ISO-10303-21;'));

  const url = 'https://github.com/buildingSMART/Certification-datasets/raw/refs/heads/main/A%20B/Infra-Bridge.ifc';
  const withUrl = `<html>{"rawBlobUrl":"${url}"}</html>`;
  assert.equal(findRawBlobUrl(withUrl), url);
  assert.deepEqual(recoverIfcFromHtml(withUrl), { kind: 'url', url });
  assert.equal(recoverIfcFromHtml('<html>什么都没有</html>'), null);
  assert.equal(
    toRawDownloadUrl('https://github.com/o/r/raw/refs/heads/main/A%20B/Infra-Bridge.ifc'),
    'https://raw.githubusercontent.com/o/r/refs/heads/main/A%20B/Infra-Bridge.ifc',
  );
  assert.equal(
    toRawDownloadUrl('https://raw.githubusercontent.com/o/r/main/A.ifc'),
    'https://raw.githubusercontent.com/o/r/main/A.ifc',
  );
});

await check('decodeIfcText 遇到网页给出可照抄的 ifc:unpack 提示', () => {
  assert.throws(
    () => decodeIfcText(bufferOf('<!DOCTYPE html><html>not ifc</html>')),
    /ifc:unpack/,
  );
  assert.equal(decodeIfcText(bufferOf(wallIfc)).startsWith('ISO-10303-21;'), true);
});

const sampleIfcFiles = [
  'Building-Structural.ifc', 'Infra-Bridge.ifc',
  'Infra-Landscaping.ifc', 'Infra-Road.ifc',
];
await check('model/ 下四份 buildingSMART 认证样例都能导入且带几何', async () => {
  for (const name of sampleIfcFiles) {
    const file = `model/${name}`;
    if (!fs.existsSync(file)) continue; // 样例文件不在仓库里时跳过，不影响 CI
    const data = fs.readFileSync(file);
    const model = await parseModelBuffer(name, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
    assert.equal(model.blocked, undefined, `${name} 不应被 blocked`);
    assert.ok(model.parts.length > 0, `${name} 应有构件`);
    assert.ok(countImportTriangles(model) > 0, `${name} 应有三角面`);
    assert.equal(model.unitMeters, 0.001, `${name} 应为毫米单位`);
    model.parts.forEach((part) => part.geometry.dispose());
  }
});

console.log(`\nIFC 导入测试：${failed === 0 ? '全部通过 ✅' : `${failed} 项失败 ❌`}`);
if (failed) process.exit(1);

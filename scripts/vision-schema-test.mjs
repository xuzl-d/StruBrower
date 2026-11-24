/**
 * 看图拆解规格测试：视觉读图提示词必须要求分层拆解 + 置信度/连接字段，
 * 且 formatAnalysis 要把这些字段拼进给建模模型的文本。
 * 这条链路是「照图建模」的入口，规格拆得准不准直接决定后面特征树的成败。
 */
import { readFileSync } from 'node:fs';
import { formatAnalysis } from '../server/ai/vision.js';

// VISION_SYSTEM 是模块内常量，直接从源码读取校验（避免为测试改生产导出）
const VISION_SYSTEM = readFileSync(
  new URL('../server/ai/vision.js', import.meta.url),
  'utf8',
);

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log('  ✓', name);
  } else {
    failed += 1;
    console.log('  ✗', name, detail ?? '');
  }
}

// ── 读图提示词契约 ──────────────────────────────────────────
check('提示词要求三层拆解顺序', /三层顺序拆解|宏观.*中观.*微观/.test(VISION_SYSTEM));
check('提示词要求 3D 对象空间描述', VISION_SYSTEM.includes('3D 对象空间'));
check('提示词定义了 visible/estimated/hidden 置信度',
  VISION_SYSTEM.includes('visible') && VISION_SYSTEM.includes('estimated') && VISION_SYSTEM.includes('hidden'));
check('规格 schema 含 confidence 字段', /"confidence"/.test(VISION_SYSTEM));
check('规格 schema 含 attach 字段', /"attach"/.test(VISION_SYSTEM));

// ── formatAnalysis 输出 ─────────────────────────────────────
const spec = {
  object: '双轮手推车',
  orientation: '车体长轴沿 X',
  viewpoint: '前侧三分之四视角',
  bbox_mm: { length: 620, width: 480, height: 950 },
  parts: [
    { name: '左轮', shape: 'torus', size_mm: { radius: 160, tube: 45 }, position: 'x=-250,z=160',
      confidence: 'visible', attach: '轮轴穿入轴承座', material: 'rubber' },
    { name: '推手', shape: 'tube', position: '车斗后端上倾', confidence: 'hidden' },
  ],
  details: ['两轮关于 X=0 镜像'],
  silhouette: ['车斗上缘从前向后隆起'],
  comparison: ['当前模型轮距偏小'],
  uncertain: ['推手被挡住，倾角按比例估'],
};
const text = formatAnalysis(spec, { model: 'vision-test', images: 2 });

check('拼出零件名与形状', text.includes('左轮') && text.includes('形状 torus'), text);
check('拼出置信度字段', text.includes('置信度 visible') && text.includes('置信度 hidden'), text);
check('拼出连接关系字段', text.includes('连接 轮轴穿入轴承座'), text);
check('保留原有字段（尺寸/材质/细节）',
  text.includes('radius 160') && text.includes('材质 rubber') && text.includes('两轮关于 X=0 镜像'), text);
check('保留轮廓/差异/不确定项',
  text.includes('车斗上缘从前向后隆起') && text.includes('轮距偏小') && text.includes('倾角按比例估'), text);
check('标注读取模型与图数', text.includes('vision-test') && text.includes('2 张图'), text);

// 旧规格（无新字段）不能崩、不能出现 undefined
const legacy = formatAnalysis({ object: '旧规格', parts: [{ name: 'a', shape: 'box' }] });
check('旧规格无新字段时正常', legacy.includes('a｜形状 box') && !/undefined|置信度 |连接 $/.test(legacy), legacy);

console.log(`\n看图规格测试：${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);

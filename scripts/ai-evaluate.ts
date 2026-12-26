import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { FIRST_LOOK_VIEWS, runAgentLoop } from '../src/ai/agentLoop';
import { runMeasure } from '../src/ai/measure';
import { createProject } from '../src/bim/template';
import { evaluationServer } from './lib/evaluation-server.mjs';
import type { AiDraft } from '../src/data';

const scenes: Array<[string, string, number, number, number]> = [
  ['stone-arch-bridge', '单孔石拱桥，桥洞贯通，两侧有护栏', 0, 7.42, 8.5],
  ['pavilion-oct', '八角攒尖凉亭，八根柱子，八面瓦顶', 2, 6.078, 7],
  ['football', '经典黑白缝制足球，12 块五边形和 20 块六边形', 2, 0.24, 0.28],
  ['blue-white-vase', '青花瓷瓶，瓶口开放，白瓷上有蓝色花纹', 2, 0.32, 0.4],
  ['four-hole-mounting-plate', '四孔安装板，板宽 100 mm、厚 8 mm、四个贯通孔直径 9 mm，沿 X、Y 对称排布，孔心分别距左右边 20 mm、前后边 18 mm', 0, 0.16, 0.2],
  ['flanged-pipe-elbow', '双法兰 90 度弯管，两端开口、内部贯通', 0, 0.5125, 0.65],
  ['caged-desk-fan', '三叶银灰台扇，绿色叶轮在前后网罩内，支柱上下均连接', 2, 0.6103, 0.72],
  ['garden-greenhouse', '双坡花园温室，透明围护、入口通畅', 0, 4.5, 6],
  ['articulated-desk-lamp', '双节台灯，两段灯臂通过三个转轴连接底座和灯头', 2, 0.439, 0.52],
  ['slatted-park-bench', '木条长椅，五根座板、三根靠背木条、两侧扶手', 0, 1.65, 1.95],
];
const { values } = parseArgs({ options: {
  assemble: { type: 'boolean' }, live: { type: 'boolean' }, smoke: { type: 'boolean' }, scene: { type: 'string' },
  group: { type: 'string' }, refs: { type: 'string' }, out: { type: 'string' }, steps: { type: 'string', default: '8' },
} });
const live = Boolean(values.live);
const maxSteps = Number(values.steps);
if (!Number.isInteger(maxSteps) || maxSteps < 2 || maxSteps > 12) throw new Error('--steps 范围为 2～12');
if (values.assemble && values.smoke) throw new Error('分零件选项仅适用于真实评测');
if (live && values.smoke) throw new Error('请选择一种评测模式');
const tasks = scenes.flatMap(([id, description, axis, size, resized]) =>
  ['text', 'image', 'edit'].map((group) => ({ id, description, axis, size, resized, group })))
  .filter(({ id, group }) => (!values.scene || values.scene === id) && (!values.group || values.group === group));
if (!tasks.length) throw new Error('场景或分组不存在');
if (!live && !values.smoke) {
  console.table(tasks);
  console.log('仅列出任务。--smoke 本地协议测试，--live 调用真实模型。');
  process.exit(0);
}
if (live && !process.env.STRU_AI_API_KEY && !process.env.OPENAI_API_KEY) throw new Error('请通过环境变量配置 STRU_AI_API_KEY 和模型地址');
const suite = live ? tasks : tasks.filter(({ id }) => id === 'football');
if (!suite.length) throw new Error('--smoke 仅覆盖足球的三种输入');
const output = values.out ?? join('.tmp', 'ai-evaluation', (live ? 'live-' : 'smoke-') + Date.now());
mkdirSync(output, { recursive: true });
const { api, close } = await evaluationServer(live);
const rows: Record<string, unknown>[] = [];
try {
  const status = await api('/api/ai/status');
  if (!status.ready || status.mock) throw new Error('评测需要可用的模型服务');
  for (const { id, description, axis, size, resized, group } of suite) {
    const start = performance.now();
    const key = id + '-' + group;
    const row: Record<string, unknown> = { id, group, ok: false };
    const phases: Record<string, unknown>[] = [];
    row.phases = phases;
    try {
      const refs: string[] = [];
      if (group === 'image') {
        if (!status.canSeeImages) throw new Error('当前模型无法看图');
        const file = ['png', 'jpeg', 'jpg', 'webp'].map((ext) => join(values.refs ?? 'public/library', id + '.' + ext)).find(existsSync);
        if (!file) throw new Error('参考图缺失');
        row.reference = values.refs ? 'provided' : 'rendered';
        refs.push('data:image/' + file.split('.').at(-1)!.replace('jpg', 'jpeg') + ';base64,' + readFileSync(file).toString('base64'));
      }
      const document = createProject({ name: '建模评测' });
      const { project } = await api('/api/projects', { id: document.id, name: document.name, document });
      const root = '/api/projects/' + project.id + '/ai/';
      const { conversation } = await api(root + 'conversations', {});
      let rev = project.rev;
      let originalId = '';
      const instructions: string[] = [];
      for (const target of group === 'edit' ? [size, resized] : [size]) {
        const edit = target !== size;
        const goal = (edit ? '修改已有模型，保持构件 ID、零件数量和原有外观。' : '请从零创建单个可编辑造型，不允许调用 library 或 template 成品。')
          + (refs.length ? '按参考图制作，轮廓和各部件必须与参考图一致。' : '') + description
          + `。世界坐标 ${'XYZ'[axis]} 方向外包总尺寸 ${target} m，误差不超过 2%。`;
        instructions.push(goal);
        let draft: AiDraft | undefined;
        let tokens = 0;
        let calls = 0;
        const phase: Record<string, unknown> = { goal };
        phases.push(phase);
        const ref = () => draft ? { draftId: draft.id, draftVersion: draft.version } : {};
        const query = async (requests: unknown[]) => {
          const result = await api(root + 'tool', { name: 'geometry_query', args: { requests }, ...ref() });
          if (!result.ok) throw new Error(result.text);
          const report = JSON.parse(result.text);
          if (report.results.some((r: { ok: boolean }) => !r.ok)) throw new Error('无法获取评测几何');
          return report.results;
        };
        const run = await runAgentLoop({ text: goal, images: refs, thumbs: [], files: [], shots: 0 }, {
          goal, instructions, referenceImages: refs, maxSteps, stopped: () => false, includeShotsInPlan: status.canSeeImages,
          plan: async (round) => {
            const endpoint = values.assemble && !edit && !calls ? 'assemble' : 'plan';
            const response = await api(root + endpoint, { message: round.text, images: round.images,
              drafting: true, conversationId: conversation.id, internal: calls++ > 0, ...ref() });
            tokens += response.context?.tokens ?? 0;
            if (response.mock) throw new Error('拒绝模拟结果');
            return response;
          },
          apply: async (ops) => {
            if (ops.some((op) => op.op === 'addSolid' && (op.library || op.template))) throw new Error('评测禁止直接载入成品，请用 features');
            draft = await api(root + 'draft', { baseRev: rev, ops, conversationId: conversation.id, ...ref() });
            return { note: JSON.stringify(draft!.geometry) };
          },
          inspect: async (views) => {
            if (!draft) return [];
            const { shots } = await api(root + 'draft/inspect', { views, ...ref() });
            return shots.map((s: { label: string; dataUrl: string }) => ({ ...s, thumb: s.dataUrl }));
          },
          measure: async (requests) => runMeasure(draft?.document ?? document, requests),
          callTool: async (name, args) => (await api(root + 'tool', { name, args, ...ref() })).text,
          verify: async ({ criteria, measureText }) => {
            const failures: string[] = [];
            const item = draft?.document.elements[0];
            if (!draft || draft.document.elements.length !== 1 || item?.category !== 'mesh' || item.primitive?.kind !== 'solid') {
              return { pass: false, failures: ['需要单个可编辑特征树造型'] };
            }
            const world = draft.geometry.find((g) => g.id === item.id)?.worldSize;
            const measured = world?.[axis];
            const error = measured == null ? Infinity : Math.abs(measured - target) / target;
            Object.assign(phase, { measured, error, joints: item.assemblyJoints?.length ?? 0 });
            if (error > 0.02) failures.push(`外包尺寸 ${measured} m 超差，目标 ${target} m`);
            if (id === 'football' && world?.some((n) => Math.abs(n / target - 1) > 0.02)) failures.push('足球三个方向直径均需达标');
            if (id === 'blue-white-vase' || id === 'four-hole-mounting-plate' || id === 'stone-arch-bridge') {
              const [bounds] = await query([{ type: 'bounds' }]);
              const [x, y] = bounds.center;
              const z = bounds.max[2] + 0.01;
              const down = (dx: number, dy: number) => ({ type: 'ray', origin: [x + dx, y + dy, z], direction: [0, 0, -1] });
              if (id === 'blue-white-vase') {
                const [middle] = await query([down(0, 0)]);
                const depth = middle.hits[0]?.distance;
                if (!(depth > target * 0.7 && depth <= target + 0.011)) failures.push('中心射线应穿过瓶口后命中瓶底');
              } else if (id === 'four-hole-mounting-plate') {
                const holes = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => down(sx * (target / 2 - 0.02), sy * 0.032)));
                const [center, ...hits] = await query([down(0, 0), ...holes]);
                if (!center.hits.length || hits.some((r: { hits: unknown[] }) => r.hits.length)) failures.push('板心应有实体且四孔必须贯通');
                if (Math.abs(bounds.size[1] - 0.1) > 0.002 || Math.abs(bounds.size[2] - 0.008) > 0.00016) failures.push('板宽或板厚超差');
              } else {
                const [opening, deck] = await query([{ type: 'ray', origin: [x, bounds.min[1] - 1, bounds.min[2] + bounds.size[2] * 0.3], direction: [0, 1, 0] }, down(0, 0)]);
                if (opening.hits.length || !deck.hits.length) failures.push('桥中央应有贯通的桥洞和实体桥面');
              }
            }
            if (edit && item.id !== originalId) failures.push('修改丢失原始构件 ID');
            const { shots } = await api(root + 'draft/inspect', { views: FIRST_LOOK_VIEWS, ...ref() });
            for (const [index, shot] of shots.entries()) writeFileSync(join(output, key + '-' + phases.length + '-' + index + '.png'), Buffer.from(shot.dataUrl.split(',')[1], 'base64'));
            if (failures.length) return { pass: false, failures };
            const verdict = await api(root + 'verify', { goal, criteria, measureText, referenceImages: refs, visual: status.canSeeImages, ...ref() });
            phase.checks = verdict.checks;
            return verdict;
          },
        });
        Object.assign(phase, { steps: run.steps, reason: run.reason, failures: run.failures, errorMessage: run.error, estimatedPlanInputTokens: tokens });
        if (run.reason !== 'done' || !draft) throw new Error(run.reason);
        const committed = await api(root + 'draft/commit', ref());
        rev = committed.rev;
        originalId = committed.document.elements[0].id;
        writeFileSync(join(output, key + '-' + phases.length + '.json'), JSON.stringify(committed.document));
      }
      row.ok = true;
    } catch (error) {
      row.failure = error instanceof Error ? error.message : String(error);
    }
    row.ms = Math.round(performance.now() - start);
    rows.push(row);
    const passed = rows.filter((entry) => entry.ok).length;
    const report = { mode: live ? 'live' : 'fixture', assemble: Boolean(values.assemble), model: status.model, planned: suite.length,
      completed: rows.length, successRate: live ? passed / rows.length : null, rows };
    writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(key, row.ok ? '通过' : row.failure, row.ms + ' ms');
  }
  console.log('评测报告', join(output, 'report.json'));
  if (rows.some((row) => !row.ok)) process.exitCode = 1;
} finally {
  await close();
}

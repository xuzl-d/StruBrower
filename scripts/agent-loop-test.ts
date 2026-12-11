/**
 * 自检闭环（agent loop）测试：AI 能不能自己「改 → 落地 → 转视角看 → 再判断」，
 * 以及什么时候必须停下来（用户中止 / 步数上限 / 打转 / 没动作）。
 * 纯逻辑，不需要浏览器也没有 WebGL：模型、应用、截图全是假的。
 */
import { clipGoal, MAX_AGENT_STEPS, MAX_TALK_ONLY, runAgentLoop, stepPrompt, viewSignature } from '../src/ai/agentLoop';
import type { AgentDecision, AgentRound, AgentShot } from '../src/ai/agentLoop';

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) console.log('  ✓', name);
  else { failed += 1; console.log('  ✗', name, detail ?? ''); }
}

const front = { view: 'front' as const, label: '前视' };
const right = { view: 'right' as const, label: '右视' };
const iso = { view: 'iso' as const, label: '等轴测' };

const first: AgentRound = { text: '做一个螺丝刀，转一圈确认没问题', images: [], thumbs: [], files: [], shots: 0 };

function shot(label: string): AgentShot {
  return { label, dataUrl: `data:image/jpeg;base64,${label}`, thumb: `thumb:${label}` };
}

/** 按脚本依次返回决策，并记录每轮收到了什么 */
function scripted(decisions: AgentDecision[]) {
  const calls: AgentRound[] = [];
  const plan = async (round: AgentRound) => {
    calls.push({ ...round, images: [...round.images], thumbs: [...round.thumbs] });
    const next = decisions[Math.min(calls.length - 1, decisions.length - 1)];
    if (!next) throw new Error('脚本用完了');
    return next;
  };
  return { plan, calls };
}

// ── 1. 一步收工 ───────────────────────────────────────────────
{
  const { plan, calls } = scripted([{ reply: '已经满足', done: true }]);
  let appliedCount = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => { appliedCount += 1; return { note: '' }; },
    inspect: async () => [],
    stopped: () => false,
  });
  check('done 立即收工', run.reason === 'done' && run.steps === 1, run);
  check('done 那轮不调 apply', appliedCount === 0);
  check('只请求了一次模型', calls.length === 1);
}

// ── 2. 关掉首轮自检：改了但没说要再看，停下来交给用户，不硬循环 ─────
{
  const { plan, calls } = scripted([{ reply: '已生成', ops: [{ op: 'addSolid' }] }]);
  const run = await runAgentLoop(first, {
    goal: first.text,
    ensureFirstLook: false,
    plan,
    apply: async () => ({ note: '已应用 1 条指令，新 rev 7' }),
    inspect: async () => [shot('前视')],
    stopped: () => false,
  });
  check('关掉首轮自检后 no-action', run.reason === 'no-action' && run.applied === 1, run);
  check('no-action 只跑一轮', calls.length === 1 && run.steps === 1);
  check('统计到一次落地', run.applied === 1);
}

// ── 2b. 第一轮纯文字需求建完就停 → 必须补拍默认视角自检（履带画不好的病根）──
{
  const { plan, calls } = scripted([
    { reply: '建好了', ops: [{ op: 'addSolid' }] },
    { reply: '三个视角都核对了', done: true },
  ]);
  let inspected: string[] = [];
  const run = await runAgentLoop({ ...first, images: [], thumbs: [] }, {
    goal: '做一个履带式坦克',
    plan,
    apply: async () => ({ note: '已应用 1 条指令，新 rev 9' }),
    inspect: async (views) => { inspected = views.map(v => v.label); return views.map(v => shot(v.label)); },
    stopped: () => false,
  });
  check('首轮自检触发，闭环跑到 done', run.reason === 'done' && run.steps === 2, run);
  check('补拍了前视/右视/等轴测', inspected.join('/') === '前视/右视/等轴测', inspected);
  check('第二轮把自检视角图回传', calls[1]?.images.length === 3, calls[1]?.images.length);
  check('统计到 3 张截图', run.shots === 3, run.shots);
}

// ── 2c. 第二轮又改了但没要求看 → 仍要补拍复核（旧逻辑只在首轮补拍，漏掉这次修改）──
{
  const { plan, calls } = scripted([
    { reply: '初稿', ops: [{ op: 'addSolid' }] },
    { reply: '修一处', ops: [{ op: 'editFeature' }] }, // 第2轮又改，但没 inspect 也没 finish
    { reply: '这次看清楚了', done: true },
  ]);
  let inspectCount = 0;
  const run = await runAgentLoop(first, {
    goal: '做一个带网罩的电风扇',
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => { inspectCount += 1; return views.map((v) => shot(v.label)); },
    stopped: () => false,
  });
  check('第2轮修改后继续闭环而非 no-action', run.reason === 'done' && run.steps === 3, run);
  check('每轮 apply 后各补拍一次（共2次）', inspectCount === 2, inspectCount);
  check('第2轮也收到自检图', calls[1]?.images.length === 3, calls[1]?.images.length);
  check('补拍回执引导用 anomalies 体检', calls[1]?.text.includes('anomalies'), calls[1]?.text?.slice(-200));
  check('共落地2次、截图6张', run.applied === 2 && run.shots === 6, run);
}

// ── 3. 完整闭环：改 → 看 → 改 → 看 → 确认 ─────────────────────
{
  const { plan, calls } = scripted([
    { reply: '先出初稿，然后自己看一眼', ops: [{ op: 'addSolid' }], inspect: [front, right] },
    { reply: '侧面看握把角度不对，改一下再看', ops: [{ op: 'editFeature' }], inspect: [iso] },
    { reply: '三个视角都核对了，比例与朝向正确', done: true },
  ]);
  const order: string[] = [];
  const run = await runAgentLoop(first, {
    goal: '做一个螺丝刀',
    plan: async (round) => { order.push(`plan:${round.images.length}`); return plan(round); },
    apply: async () => { order.push('apply'); return { note: '已应用 1 条指令，新 rev 8' }; },
    inspect: async (views) => { order.push(`inspect:${views.length}`); return views.map((view) => shot(view.label)); },
    stopped: () => false,
  });
  check('闭环跑到 done', run.reason === 'done', run);
  check('一共 3 轮、落地 2 次、截图 3 张', run.steps === 3 && run.applied === 2 && run.shots === 3, run);
  check('先落地再截图（第一轮 apply 在 inspect 之前）',
    order.slice(0, 3).join('>') === 'plan:0>apply>inspect:2', order);
  check('第二轮把两张图发回给模型', order[3] === 'plan:2', order);
  check('第三轮带着右视那张图', order[6] === 'plan:1', order);
  check('回传给模型的正文带视角顺序',
    calls[1]?.text.includes('1. 前视') && calls[1]?.text.includes('2. 右视'), calls[1]?.text);
  check('回传正文复述用户需求', Boolean(calls[1]?.text.includes('做一个螺丝刀')), calls[1]?.text);
  check('回传正文说明修改已落地', Boolean(calls[1]?.text.includes('已经应用到模型')), calls[1]?.text);
  check('跟进轮不再带附件', (calls[1]?.files ?? []).length === 0);
}

// ── 4. 用户随时终止：停止检查在每轮开始与截图之后 ────────────────
{
  const references = ['reference-1', 'reference-2', 'reference-3', 'reference-4'];
  const { plan, calls } = scripted([
    { ops: [{ op: 'addSolid' }], inspect: [front, right] },
    { done: true },
  ]);
  await runAgentLoop(first, {
    goal: '照图建模',
    referenceImages: references,
    referenceThumbs: references.map((reference) => `thumb:${reference}`),
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async () => [shot('前视'), shot('右视')],
    stopped: () => false,
  });
  check('自检保留参考图并给截图留出位置', calls[1]?.images.join('|') === 'reference-1|reference-2|reference-3|data:image/jpeg;base64,前视', calls[1]);
  check('自检区分参考图与截图并标明顺序', calls[1]?.text.includes('前 3 张是用户原始参考图') && calls[1]?.text.includes('4. 前视'), calls[1]?.text);
  check('自检缩略图与截图数量一致', calls[1]?.thumbs.length === 4 && calls[1]?.shots === 1, calls[1]);
}

// ── 4. 用户随时终止：停止检查在每轮开始与截图之后 ────────────────
{
  let stopped = false;
  const { plan, calls } = scripted([
    { reply: '改一下', ops: [{ op: 'addSolid' }], inspect: [front] },
    { reply: '再改', ops: [{ op: 'editFeature' }], inspect: [right] },
    { reply: '还要继续', ops: [] },
  ]);
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => ({ note: 'ok' }),
    inspect: async () => { stopped = true; return [shot('前视')]; },
    stopped: () => stopped,
  });
  check('截图后立刻停（不再进下一轮）', run.reason === 'stopped' && run.steps === 1, run);
  check('停止后没有再请求模型', calls.length === 1, calls.length);
  check('停止时保留已落地的统计', run.applied === 1, run);

  // 一开始就是停止状态：一次模型都不该调
  let planCalls = 0;
  const idleRun = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => { planCalls += 1; return { done: true }; },
    apply: async () => ({ note: '' }),
    inspect: async () => [],
    stopped: () => true,
  });
  check('已停止时一次都不发请求', idleRun.reason === 'stopped' && planCalls === 0, { idleRun, planCalls });
}

// 默认上限要足够复杂造型收敛（护网/曲面罩常要 6~10 步），不能被卡在 5 步
check('默认步数上限足够收敛', MAX_AGENT_STEPS >= 8, MAX_AGENT_STEPS);

// ── 5. 步数上限：一直想看也不放过 ──────────────────────────────
{
  const parade = [front, right, iso, { view: 'top' as const, label: '俯视' }, { view: 'bottom' as const, label: '仰视' }];
  let step = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => {
      step += 1;
      return { reply: `第 ${step} 步`, inspect: [parade[Math.min(step - 1, parade.length - 1)]] };
    },
    apply: async () => ({ note: '' }),
    inspect: async () => [shot('视图')],
    stopped: () => false,
    // 这组测试只排了 5 个不同视角，固定 5 步测「跑满即停」，不受默认上限调大的影响
    maxSteps: 5,
  });
  check('跑满步数上限就停', run.reason === 'max-steps' && run.steps === 5, run);
  check('模型调用次数等于上限', step === 5, step);
}

// ── 6. 打转：反复要同样的视角却什么都不改 ───────────────────────
{
  let step = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => { step += 1; return { reply: '我再看一眼', inspect: [front, right] }; },
    apply: async () => ({ note: '' }),
    inspect: async () => [shot('前视'), shot('右视')],
    stopped: () => false,
  });
  check('两次重复视角判定为打转', run.reason === 'repeated', run);
  // 第 1 轮是正常请求，第 2 轮同样视角算第一次可疑，第 3 轮还是同样视角才停
  check('打转在第 3 轮停手', step === 3, step);

  // 换成不同视角就不算打转
  const views = [[front], [right], [iso], [front], [right]];
  let index = 0;
  const varied = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '换角度看', inspect: views[Math.min(index++, views.length - 1)] }),
    apply: async () => ({ note: '' }),
    inspect: async () => [shot('视图')],
    stopped: () => false,
    // 同样固定 5 步：5 个视角各看一次就到顶，用来验证「视角在变不算打转」
    maxSteps: 5,
  });
  check('视角在变就不算打转', varied.reason === 'max-steps', varied);
}

// ── 7. 应用被拒绝：错误回灌给模型自己改 ───────────────────────
{
  const { plan, calls } = scripted([
    { reply: '改参数', ops: [{ op: 'editFeature' }] },
    { reply: '改好了', ops: [{ op: 'editFeature' }], done: true },
  ]);
  let attempt = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('radius 超出允许范围（最大 0.02）');
      return { note: '已应用 1 条指令' };
    },
    inspect: async () => [],
    stopped: () => false,
  });
  check('应用失败后继续（不是直接失败）', run.reason === 'done' && run.applied === 1, run);
  check('失败那轮不计入落地', run.steps === 2);
  check('把校验错误写进回灌正文', calls[1]?.text.includes('radius 超出允许范围'), calls[1]?.text);
  check('回灌时要求它自己修、不要问用户', Boolean(calls[1]?.text.includes('不要再重复同样的问题')), calls[1]?.text);
}

// ── 8. 一直改不动：不无限重试 ─────────────────────────────────
{
  const { plan } = scripted([
    { ops: [{ op: 'addSolid' }] },
    { reply: '完成', done: true },
  ]);
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => { throw new Error('参数无效'); },
    inspect: async () => [],
    stopped: () => false,
  });
  check('失败后未修复直接宣称完成不能算成功', run.reason === 'apply-failed' && run.applied === 0 && run.error === '参数无效', run);
}

// ── 8. 一直改不动：不无限重试 ─────────────────────────────────
{
  const { plan, calls } = scripted([
    { ops: [{ op: 'addSolid' }], done: true },
    { ops: [{ op: 'addSolid' }], done: true },
  ]);
  let attempts = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('参数无效');
      return { note: '已应用' };
    },
    inspect: async () => [],
    stopped: () => false,
  });
  check('应用失败时不能因 done 提前结束', run.reason === 'done' && attempts === 2 && calls[1]?.text.includes('参数无效'), run);
}

{
  const { plan, calls } = scripted([
    { ops: [{ op: 'addSolid' }] },
    { done: true },
  ]);
  const run = await runAgentLoop(first, {
    goal: '照图建模',
    referenceImages: ['reference'],
    referenceThumbs: ['thumb:reference'],
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async () => [shot('前视')],
    stopped: () => false,
  });
  check('看图建模未主动检查时自动复核', run.reason === 'done' && calls[1]?.images.join('|') === 'reference|data:image/jpeg;base64,前视', run);
  const noLook = await runAgentLoop(first, {
    goal: '照图建模',
    referenceImages: ['reference'],
    ensureFirstLook: false,
    plan: async () => ({ ops: [{ op: 'addSolid' }] }),
    apply: async () => ({ note: '已应用' }),
    inspect: async () => [],
    stopped: () => false,
  });
  check('关闭自动复核时不误报完成', noLook.reason === 'no-action', noLook);
}

// ── 8. 一直改不动：不无限重试 ─────────────────────────────────
{
  let step = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => { step += 1; return { reply: '再试', ops: [{ op: 'editFeature' }] }; },
    apply: async () => { throw new Error('参数还是不对'); },
    inspect: async () => [],
    stopped: () => false,
  });
  check('改不动就判定为打转', run.reason === 'repeated', run);
  check('不会无限重试', step === 2, step);
}

// ── 9. 想看图却一张也没截到 ───────────────────────────────────
{
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '看一眼', inspect: [front] }),
    apply: async () => ({ note: '' }),
    inspect: async () => [],
    stopped: () => false,
  });
  check('截不到图就停（不空转烧 token）', run.reason === 'inspect-failed' && run.steps === 1, run);
}

// ── 10. done 与 inspect 同轮：先看完再收工 ─────────────────────
{
  const { plan, calls } = scripted([
    { reply: '改完顺便确认一下', ops: [{ op: 'addSolid' }], inspect: [iso], done: true },
    { reply: '确认无误', done: true },
  ]);
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async () => [shot('等轴测')],
    stopped: () => false,
  });
  check('done 与 inspect 同轮时先看图', run.reason === 'done' && run.steps === 2, run);
  check('确实看了那一轮', calls.length === 2 && calls[1].images.length === 1, calls.length);
}

// ── 11. 阶段回调：前端进度文案靠它 ────────────────────────────
{
  const { plan, calls } = scripted([
    { ops: [{ op: 'addSolid' }], inspect: [front] },
    { ops: [{ op: 'editFeature' }], done: true },
    { done: true },
  ]);
  const run = await runAgentLoop(first, {
    goal: '照图建模',
    referenceImages: ['reference'],
    referenceThumbs: ['thumb:reference'],
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async () => [shot('前视')],
    stopped: () => false,
  });
  check('已有截图后又修改并宣称完成，仍需复核最后一次修改', run.reason === 'done' && calls.length === 3 && calls[2]?.images[0] === 'reference', run);
}

{
  let inspected = 0;
  const run = await runAgentLoop(first, {
    goal: '照图建模',
    plan: async () => ({ ops: [{ op: 'addSolid' }], done: true }),
    apply: async () => ({ note: '已应用' }),
    inspect: async () => { inspected += 1; return [shot('前视')]; },
    stopped: () => false,
    maxSteps: 1,
  });
  check('最后一步修改仍补拍复核但不超步数', run.reason === 'max-steps'
    && inspected === 1 && run.steps === 1, { run, inspected });
}

// ── 11. 阶段回调：前端进度文案靠它 ────────────────────────────
{
  const stages: string[] = [];
  await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '改', ops: [{ op: 'addSolid' }], inspect: [front] }),
    apply: async () => ({ note: 'ok' }),
    inspect: async () => [shot('前视')],
    stopped: () => false,
    maxSteps: 1,
    onStage: (stage) => stages.push(stage.type),
  });
  check('阶段顺序：plan → applied → inspect', stages.join('>') === 'plan>applied>inspect', stages);
}

// ── 12. 提示词文本 ───────────────────────────────────────────
{
  const text = stepPrompt({ step: 3, maxSteps: 5, goal: '做一个 20cm 的螺丝刀', applyNote: '已应用 2 条指令', shots: [front, right] });
  check('带上第几步 / 共几步', text.includes('第 3/5 步'), text);
  check('列出视角序号与名字', text.includes('1. 前视') && text.includes('2. 右视'));
  check('复述原始需求', text.includes('做一个 20cm 的螺丝刀'));
  check('只在缺少决定性信息时提问', text.includes('只在缺少决定性信息时'));
  check('优先处理轮廓、比例与连接', text.includes('整体轮廓、比例与位置、连接与间隙'));
  check('没有测量结果不得声称测量', text.includes('不要声称已经测量'));
  const withMeasure = stepPrompt({ step: 2, maxSteps: 5, goal: 'x', shots: [], measureText: '[几何测量结果] 示例' });
  check('测量结果文字被带进提示', withMeasure.includes('[几何测量结果] 示例'), withMeasure);
  // 简单续改保留任务，明确的变更更新冲突的旧要求。
  const followUp = stepPrompt({
    step: 4, maxSteps: 12, goal: '继续', originalGoal: '创建一个落地式电风扇',
    shots: [], criteria: ['前后护网是弧形罩'],
  });
  check('追问时复述有效需求', followUp.includes('当前有效需求') && followUp.includes('创建一个落地式电风扇'), followUp);
  check('明确的变更按最新要求验收', stepPrompt({
    step: 2, maxSteps: 5, goal: '改成六孔', originalGoal: '做四孔支架', shots: [],
  }).includes('后提出的明确改动覆盖冲突的旧要求'));
  check('追问时仍带验收清单', followUp.includes('前后护网是弧形罩'), followUp);
  const plain = stepPrompt({ step: 1, maxSteps: 12, goal: '做一个螺丝刀', shots: [] });
  check('无锚点时回退到当前需求', plain.includes('做一个螺丝刀') && !plain.includes('继续改的指令'), plain);
  const last = stepPrompt({ step: 5, maxSteps: 5, goal: 'x', shots: [] });
  check('最后一步给出收敛提示', last.includes('最后一步'), last);
  check('最后一步不得假装完成', last.includes('明确说明未完成'));
  check('没有附图时不写视角段', !last.includes('按下面的顺序附在'), last);

  const long = '需'.repeat(900);
  const clipped = clipGoal(long);
  check('需求过长会截断', clipped.length === 401 && clipped.endsWith('…'), clipped.length);
  check('短需求原样保留', clipGoal('  做 个 盒子  ') === '做 个 盒子', clipGoal('  做 个 盒子  '));
}

// ── 13. 视角指纹：写法不同但角度相同也要认成同一组 ─────────────
{
  check('预设视角指纹一致', viewSignature([front, right]) === viewSignature([{ view: 'front', label: 'x' }, { view: 'right', label: 'y' }]));
  check('角度写法归一', viewSignature([{ azimuth: 400, elevation: 20, label: 'a' }]) === '40/20', viewSignature([{ azimuth: 400, elevation: 20, label: 'a' }]));
  check('不同视角指纹不同', viewSignature([front]) !== viewSignature([right]));
  check('同角度不同聚焦对象不是重复视角', viewSignature([{ ...front, focus: '车灯' }]) !== viewSignature([{ ...front, focus: '后视镜' }]));
  check('同角度不同缩放不是重复视角', viewSignature([{ ...front, zoom: 2 }]) !== viewSignature([front]));
  check('默认缩放与省略缩放一致', viewSignature([{ ...front, zoom: 1 }]) === viewSignature([front]));
}

// ── 14. 第一轮改完就自称完成：先补拍一眼再放行 ─────────────────
{
  const { plan, calls } = scripted([
    { reply: '做好了，应该没问题', ops: [{ op: 'addSolid' }], done: true },
    { reply: '看过三个视角，确实没问题', done: true },
  ]);
  const asked: string[][] = [];
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => ({ note: '已应用 1 条指令（rev 9）' }),
    inspect: async (views) => { asked.push(views.map((view) => view.label)); return [shot('前视'), shot('右视'), shot('等轴测')]; },
    stopped: () => false,
  });
  check('改完就说完成 → 先补拍默认视角', run.reason === 'done' && run.steps === 2, run);
  check('补拍用的是 前视 / 右视 / 等轴测', asked[0]?.join('/') === '前视/右视/等轴测', asked);
  check('补拍后把图发回给模型复核', calls[1]?.images.length === 3, calls[1]?.images.length);
  check('告诉模型这组图是系统补拍的', Boolean(calls[1]?.text.includes('系统补拍')), calls[1]?.text);
  check('图里已经是改完的样子', Boolean(calls[1]?.text.includes('已应用 1 条指令')), calls[1]?.text);

  // 关掉这个保护就尊重模型的判断
  let inspected = 0;
  const loose = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '完成', ops: [{ op: 'addSolid' }], done: true }),
    apply: async () => ({ note: 'ok' }),
    inspect: async () => { inspected += 1; return [shot('前视')]; },
    stopped: () => false,
    ensureFirstLook: false,
  });
  check('ensureFirstLook=false 时直接收工', loose.reason === 'done' && inspected === 0, { loose, inspected });

  // 没改东西就 done（纯问答）不该补拍
  const answer = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '这个模型高 1.2 米', done: true }),
    apply: async () => ({ note: '' }),
    inspect: async () => { inspected += 1; return [shot('前视')]; },
    stopped: () => false,
  });
  check('没改东西的 done 不补拍', answer.reason === 'done' && inspected === 0, { answer, inspected });
}
// ── 15. measure：只测量也是有效动作，结果文字回灌给模型 ──────────
{
  const requests = [{ type: 'bounds' as const }];
  const { plan, calls } = scripted([
    { reply: '先量一下', measure: requests },
    { reply: '量过了，没问题', done: true },
  ]);
  let measured = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan,
    apply: async () => ({ note: '' }),
    inspect: async () => [],
    measure: async () => { measured += 1; return '[几何测量结果] 1. 包围盒'; },
    stopped: () => false,
  });
  check('只测量不算 no-action', run.reason === 'done' && run.steps === 2 && measured === 1, run);
  check('测量文字进入下一轮', Boolean(calls[1]?.text.includes('[几何测量结果]')), calls[1]?.text);

  const same = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '再量', measure: requests }),
    apply: async () => ({ note: '' }),
    inspect: async () => [],
    measure: async () => 'x',
    stopped: () => false,
  });
  check('反复同样测量判定为打转', same.reason === 'repeated', same);

  const ignored = await runAgentLoop(first, {
    goal: first.text,
    plan: async () => ({ reply: '量', measure: requests }),
    apply: async () => ({ note: '' }),
    inspect: async () => [],
    stopped: () => false,
  });
  check('没有 measure 依赖时忽略测量请求', ignored.reason === 'no-action', ignored);

  const mixed = scripted([
    { reply: '改+量', ops: [{ op: 'editFeature' }], measure: requests, done: true },
    { reply: '确认', done: true },
  ]);
  const mixedRun = await runAgentLoop(first, {
    goal: first.text,
    plan: mixed.plan,
    apply: async () => ({ note: 'ok' }),
    inspect: async () => [],
    measure: async () => '量结果',
    stopped: () => false,
  });
  check('done 与 measure 同轮：先量完再收工', mixedRun.reason === 'done' && mixedRun.steps === 2, mixedRun);
}

// ── 16. 验收清单：首轮生成，后续逐项回灌 ───────────────────────
{
  const criteria = ['护网沿风扇轴向前后凸出', '护网包住扇叶'];
  const { plan, calls } = scripted([
    { reply: '建好了', ops: [{ op: 'addSolid' }], criteria },
    { reply: '清单两项都核对了', done: true },
  ]);
  const run = await runAgentLoop(first, {
    goal: '做一个带弧形护网的电风扇',
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    stopped: () => false,
  });
  check('首轮验收清单被记录', run.reason === 'done' && run.criteria.join('|') === criteria.join('|'), run);
  check('自检回执里逐项列出验收清单', calls[1]?.text.includes('验收清单') && criteria.every((item) => calls[1]?.text.includes(item)), calls[1]?.text?.slice(0, 500));
  check('提示词要求未全过不得收工', Boolean(calls[1]?.text.includes('未全过不得写 done')), calls[1]?.text?.slice(0, 500));
}

// ── 16b. 照图建模：首轮清单自动补一条轮廓对齐硬标准 ────────────
{
  const criteria = ['主体是车斗', '四个支腿落地'];
  const { plan } = scripted([
    { reply: '建好了', ops: [{ op: 'addSolid' }], criteria },
    { reply: '核对完了', done: true },
  ]);
  const withRef = await runAgentLoop(first, {
    goal: '照着图做个手推车',
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    referenceImages: ['ref1'],
    stopped: () => false,
  });
  check('有参考图时清单补入轮廓对齐项', withRef.criteria.length === criteria.length + 1
    && withRef.criteria.some((item) => item.includes('参考图')), withRef.criteria);

  const noRef = await runAgentLoop(first, {
    goal: '做个手推车',
    plan: scripted([
      { reply: '建好了', ops: [{ op: 'addSolid' }], criteria },
      { reply: '核对完了', done: true },
    ]).plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    stopped: () => false,
  });
  check('无参考图时不补清单项', noRef.criteria.join('|') === criteria.join('|'), noRef.criteria);

  const alreadyHas = ['整体轮廓与参考图一致', '支腿落地'];
  const dup = await runAgentLoop(first, {
    goal: '照着图做个车',
    plan: scripted([
      { reply: '建好了', ops: [{ op: 'addSolid' }], criteria: alreadyHas },
      { reply: '核对完了', done: true },
    ]).plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    referenceImages: ['ref1'],
    stopped: () => false,
  });
  check('清单已含对齐项时不重复补', dup.criteria.join('|') === alreadyHas.join('|'), dup.criteria);
}

// ── 16c. 中途补话开新循环：沿用上一次的验收清单 ────────────────
{
  const inherited = ['护网共同包住扇叶', '电机与扇叶不重合'];
  const { plan, calls } = scripted([
    { reply: '接着修', ops: [{ op: 'editFeature' }] },
    { reply: '两项都核对过了', done: true },
  ]);
  const run = await runAgentLoop(first, {
    goal: '修复扇叶和电机重合',
    originalGoal: '做一个落地式电风扇',
    initialCriteria: inherited,
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    stopped: () => false,
  });
  check('新循环继承旧验收清单', run.reason === 'done' && run.criteria.join('|') === inherited.join('|'), run.criteria);
  check('继承的清单进入自检回执', inherited.every((item) => (calls[1]?.text ?? '').includes(item)), calls[1]?.text?.slice(0, 500));

  const replaced = ['新目标'];
  const fresh = await runAgentLoop(first, {
    goal: '重新做一个',
    initialCriteria: inherited,
    plan: scripted([
      { reply: '重建', ops: [{ op: 'addSolid' }], criteria: replaced },
      { reply: '核对完了', done: true },
    ]).plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    stopped: () => false,
  });
  check('模型重新列清单时以新清单为准', fresh.criteria.join('|') === replaced.join('|'), fresh.criteria);
}

// ── 17. 独立验收：驳回后继续改，反复驳回则明确停下 ──────────────
{
  const { plan } = scripted([{ done: true }, { done: true }]);
  let verifications = 0;
  const incomplete = await runAgentLoop(first, {
    goal: '制作安装板',
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async () => [],
    verify: async () => { verifications += 1; return { pass: true, failures: [] }; },
    stopped: () => false,
  });
  check('缺少验收清单不能收工', incomplete.reason === 'verify-failed' && verifications === 0
    && incomplete.failures.some((item) => item.includes('缺少验收清单')), incomplete);
}
{
  const final = await runAgentLoop(first, {
    goal: '把四孔改成六孔', originalGoal: '四孔安装板',
    maxSteps: 1,
    referenceImages: ['reference'],
    plan: async () => ({ ops: [{ op: 'addFeature' }], criteria: ['六孔贯通'] }),
    apply: async () => ({ note: '草稿 v2' }),
    inspect: async () => [shot('当前草稿')],
    verify: async ({ goal, images, imageLabels, referenceImages }) => {
      check('末轮验收收到新要求与参考图', goal.includes('改成六孔') && referenceImages[0] === 'reference');
      check('末轮验收收到本版截图', images.length === 1 && imageLabels[0] === '当前草稿');
      return { pass: true, failures: [] };
    },
    stopped: () => false,
  });
  check('最后一次修改有独立验收机会', final.reason === 'done' && final.steps === 1, final);
}
{
  const criteria = ['护网是带弧度的罩子'];
  const { plan, calls } = scripted([
    { reply: '建好了', ops: [{ op: 'addSolid' }], criteria },
    { reply: '我觉得可以了', done: true },
    { reply: '还是可以了', done: true },
  ]);
  const seen: number[] = [];
  const run = await runAgentLoop(first, {
    goal: '做带弧度护网的风扇',
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    verify: async ({ images, step }) => {
      seen.push(step);
      check('独立验收拿到补拍图', images.length === 3, images.length);
      return { pass: false, failures: ['护网仍是平面圆盘，未收口'] };
    },
    stopped: () => false,
  });
  check('独立验收驳回后不直接 done', run.reason === 'verify-failed' && run.verifyFailures === 2, run);
  check('验收被调用了两次', seen.length === 2, seen);
  check('失败项回灌给模型继续改', Boolean(calls[2]?.text.includes('平面圆盘')), calls[2]?.text?.slice(0, 500));
}
{
  const { plan } = scripted([
    { reply: '建好了', ops: [{ op: 'addSolid' }], criteria: ['护网包住叶片'] },
    { reply: '逐项核对通过', done: true },
  ]);
  let verified = 0;
  const run = await runAgentLoop(first, {
    goal: '做带护网的风扇',
    plan,
    apply: async () => ({ note: '已应用' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    verify: async () => { verified += 1; return { pass: true, failures: [] }; },
    stopped: () => false,
  });
  check('独立验收通过后才 done', run.reason === 'done' && verified === 1 && run.verifyFailures === 0, run);
}

{
  const { plan } = scripted([
    { ops: [{ op: 'addSolid' }], inspect: [front], measure: [{ type: 'bounds' }] },
    { ops: [{ op: 'editFeature' }], measure: [{ type: 'bounds' }] },
    { done: true },
  ]);
  let measureCount = 0;
  let verifiedImages: string[] = [];
  let verifiedMeasure = '';
  const run = await runAgentLoop(first, {
    goal: '修改后按验收项核对',
    initialCriteria: ['外形满足要求'],
    plan,
    apply: async () => ({ note: '已修改' }),
    inspect: async () => [shot('旧模型截图')],
    measure: async () => (++measureCount === 1 ? '旧测量结果' : '最新测量结果'),
    verify: async ({ images, measureText }) => {
      verifiedImages = images;
      verifiedMeasure = measureText ?? '';
      return { pass: true, failures: [] };
    },
    stopped: () => false,
  });
  check('修改后验收不复用旧截图或旧测量', run.reason === 'done'
    && verifiedImages.length === 0
    && verifiedMeasure === '最新测量结果',
  { run, verifiedImages, verifiedMeasure });
}

// ── 只说不做：文字里说要量、却没工具调用，必须回灌逼出真调用 ──────────
{
  let step = 0;
  let measured = 0;
  const seen: AgentRound[] = [];
  const run = await runAgentLoop(first, {
    goal: first.text,
    plan: async (round) => {
      seen.push({ ...round, images: [...round.images], thumbs: [...round.thumbs] });
      step += 1;
      // 第 1 轮只说不做；第 2 轮被回灌后才真的调用 measure；第 3 轮收工
      if (step === 1) return { reply: '现在先量一下包覆和护网对齐' };
      if (step === 2) return { reply: '量完确认无误', measure: [{ type: 'anomalies' }] };
      return { reply: '全部达标', done: true };
    },
    apply: async () => ({ note: '' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    measure: async () => { measured += 1; return '[几何测量结果] 已包住'; },
    stopped: () => false,
  });
  check('只说不做不会直接 no-action', run.reason === 'done' && run.steps === 3, run);
  check('回灌提示要求真正调用工具', Boolean(seen[1]?.text.includes('没有真正调用任何工具')), seen[1]?.text?.slice(0, 600));
  check('真正调用了 measure 而非只写文字', measured === 1, measured);
}

{
  let step = 0;
  const run = await runAgentLoop(first, {
    goal: first.text,
    maxSteps: 3,
    plan: async () => {
      step += 1;
      return { reply: '现在先量一下包覆' };
    },
    apply: async () => ({ note: '' }),
    inspect: async (views) => views.map((view) => shot(view.label)),
    measure: async () => 'x',
    stopped: () => false,
  });
  check('连续只说不做最终按 no-action 停下', run.reason === 'no-action' && step <= MAX_TALK_ONLY + 1, { run, step });
}

console.log(failed === 0 ? '\n自检闭环测试全部通过' : `\n自检闭环测试失败：${failed} 项`);
process.exit(failed === 0 ? 0 : 1);

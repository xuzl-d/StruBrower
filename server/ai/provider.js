/**
 * AI 提供方：
 * - mock：本地确定性生成（默认），用于开发、演示和测试，不需要 key
 * - openai：任何 OpenAI 兼容的 /chat/completions（OpenAI、DeepSeek、通义、Ollama 等）
 * 只允许模型通过工具调用返回结构化 BIM 指令，服务端再做校验。
 */
import { modelDocument, isLibraryModel } from '../../shared/library.js';
import { describeImages, resolveVision } from './vision.js';
import { normalizeInspect } from './inspect.js';
import { normalizeMeasure } from './measure.js';
import {
  toolDefinitions,
  toolPromptText,
  runServerTool,
  getTool,
  SERVER_SIDE,
} from './tools.js';
import { formatKnowledge } from './knowledge.js';
import { collectPythonToolResult } from './python-runner.js';
import {
  clipToTokens,
  estimateTokens,
  fitHistory,
  IMAGE_TOKENS,
  planBudget,
  trimProjectContext,
} from './budget.js';

export function defaultReasoningEffort(model, baseUrl) {
  try {
    return model === 'gpt-6-astra' && new URL(baseUrl).hostname === 'cc.yjk.cn' ? 'high' : '';
  } catch {
    return '';
  }
}

export function resolveAiConfig(env = process.env) {
  const provider = (env.STRU_AI_PROVIDER ?? 'mock').toLowerCase();
  const baseUrl = (env.STRU_AI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = env.STRU_AI_MODEL ?? (provider === 'mock' ? 'mock' : 'gpt-4o-mini');
  const apiKey = env.STRU_AI_API_KEY ?? env.OPENAI_API_KEY ?? '';
  const timeoutMs = Number(env.STRU_AI_TIMEOUT_MS ?? 180000);
  // 上下文窗口：留空按模型名推断（见 budget.js），代理/私有部署可显式指定
  const contextTokens = Number(env.STRU_AI_CONTEXT_TOKENS ?? 0);
  // 独立视觉模型：默认不启用，必须由用户显式填写；地址与 Key 都独立于主模型
  const visionModel = env.STRU_AI_VISION_MODEL ?? '';
  const effort = env.STRU_AI_REASONING_EFFORT;
  return {
    provider: provider === 'openai' ? 'openai' : 'mock',
    baseUrl,
    model,
    reasoningEffort: ['low', 'medium', 'high'].includes(effort) ? effort : effort === '' ? '' : defaultReasoningEffort(model, baseUrl),
    apiKey,
    timeoutMs,
    contextTokens: Number.isFinite(contextTokens) && contextTokens > 0 ? contextTokens : 0,
    vision: {
      enabled: Boolean(visionModel),
      model: visionModel,
      baseUrl: (env.STRU_AI_VISION_BASE_URL ?? '').replace(/\/+$/, ''),
      apiKey: env.STRU_AI_VISION_API_KEY ?? '',
    },
    // 文生图：填了模型名才调 /images/generations；地址与 Key 默认复用主模型。
    // 留空时 AI 写 `material.map: "ai:…"` 会走内置程序化纹理，离线也能出图。
    image: {
      model: (env.STRU_AI_IMAGE_MODEL ?? '').trim(),
      baseUrl: (env.STRU_AI_IMAGE_BASE_URL ?? '').replace(/\/+$/, ''),
      apiKey: env.STRU_AI_IMAGE_API_KEY ?? '',
      size: env.STRU_AI_IMAGE_SIZE ?? '1024x1024',
    },
    // mock 永远可用；真实提供方需要 key
    ready: provider === 'mock' || Boolean(apiKey),
  };
}

/**
 * 工具清单由注册表生成（server/ai/tools.js）：加一个工具只改注册表，不用改这里。
 * MODEL_CATALOG 也从 shared/models/*.json 生成——两者共同实现「加数据/加工具不改提示词代码」。
 */
const TOOLS = toolDefinitions();
/** 兼容旧引用（测试 / 外部脚本可能 import TOOL） */
const TOOL = TOOLS.find((tool) => tool.function.name === 'apply_bim_ops') ?? TOOLS[0];

const TOOL_PROMPT_TEXT = toolPromptText();

const SYSTEM_PROMPT = `你是 StruBrowser 的建模助手。通过注册工具生成可编辑 BIM 或特征树。长度和坐标用米，Z 向上，角度用度。用户提供的数字、数量、朝向和材料是硬要求。冲突时按最新明确要求执行，保留其余约束；「继续」沿用规格。尺寸估计要在回复里标明。

【工作步骤】
1. 定规格。给出 criteria，按用户的硬要求逐条写可观测的尺寸、数量、关系、外观和容差。用户要求有变化时更新受影响的条目。参考图中被遮挡的内容标为推定。确实缺少决定性信息时问一个具体问题。
2. 多部件物体先在 reply 列出主体、各部件尺寸和父子连接链，给每个关键件唯一 id，先做主体和关键件。明确外包尺寸、轴向和连接基准；复杂造型按主体、装配、细节分轮。优先用 search_recipes 查模板，再用 describe_model 查参数；相似模板用 addSolid 的 library 引用并按实际规格调整。
3. 检查后局部修。截图先核对关键轮廓转折、整体比例与朝向，再用局部视角检查悬浮或漏件。尺寸、孔和装配间隙用几何查询或测量核对；没有测量结果时不可声称已经测量过。每轮优先解决一个可证实的问题。
4. 请求 finish。生成端的 finish 只是请求验收。给出当前版本逐项证据；反馈未通过时先查缺失证据或修改对应特征。缺证据时保留草稿。

只读工具先查询再决定修改；与写入混用时服务端查询的是修改前一版。inspect 和 measure 在同轮写入后执行。用 inspect_tree(type:"feature",target,feature) 取原始定义；上下文可能省略构件或参数，可按 ID 或关键词查询、用 from/count 分页。编辑优先用稳定 ID，维持目标以外的构件和已通过的要求。尺寸路径使用 f1.height、f2.translate.2、f3.sections.0.ellipse.rx 等实际特征路径。

【指令速查】
每条有 op。addLevel {name,elevation}；addGrid {name?,start,end}；
addWall {level,start,end,type?,thickness?,topLevel?,topOffset?,baseOffset?,height?,name?}；
addColumn {level,position,type?,width?,depth?,rotation?,topLevel?,height?,name?}；
addSlab {level,points? 或 rect:{x,y,width,depth},thickness?,type?,baseOffset?,name?}；
setTypeProperty {type,thickness?,width?,depth?,name?} 影响同类型实例。
addSolid {name?,level?,position?,rotation?,scale?,color?,features 或 library,params?,joints?}；
自由特征树的接触装配使用 joints:[{"parent":"base","child":"stand","to":[0,0,0.02],"from":[0,0,-0.15]}]，to/from 分别是父件和子件的局部接点，内核自动求解子件平移。只引用唯一顶层 add 特征 ID，每个子件一个父件，不能成环。续改用 setJoints {target,joints} 替换全部连接，空数组解除。装配后用 geometry_query 的 gap 逐对核验。
addFeature {target,feature,index?}；editFeature {target,feature,patch}；replaceFeature {target,feature,replacement}；
deleteFeature {target,feature}；setDimensions {target,values}；setParams {target,params} 驱动模板参数。仅当模板无法满足用户局部改动时，先 detachParams {target} 保留几何并断开联动，再增删改特征。
setConstraints {target,dimensions:[{name,path}],formulas:{名称或路径:表达式},checks:[{expr,message}],replace?}；
updateElement {target,name?,position?,rotation?,scale?,color?,visible?}；deleteElement {target}。
addDecal {name?,level?,text? 或 image?,width,height,position:[x,y,z],normal?,rotation?,color?,background?,font?}。
target 用构件 ID 或唯一名称；feature 用特征 ID、唯一名称或从 1 开始的序号。公式驱动的尺寸改来源。项目构件位于正常标高，基线优先沿用已有标高和类型。

【特征速查】
每个特征是 {id?,label,shape:{shape:形状名,...参数},translate?,rotate?,scale?,mode?,pattern?,material?,offset?,fillet?,shell?}。每棵最多 96 个特征。实体从 add 开始。cut 刀具必须穿过实体，完成后对布尔结果用射线检查通孔。
基础体局部中心在原点、轴沿 Z。转到 X 用 rotate:[0,90,0]，沿 Y 用 rotate:[90,0,0]。自由曲线和截面位置由坐标定义。
- box / roundedBox: width,depth,height；roundedBox 加 radius，最大 min(width,depth)/2。
- cylinder/radius,height；tube/radius,thickness,height；capsule/radius,height；cone/radius,topRadius,height；sphere/radius；ellipsoid/rx,ry,rz；torus/radius,tube。
- prism: profile:[[x,y],...],height；revolve: profile:[[半径,z],...],angle?,segments?（薄壁要把内外轮廓都写进闭合母线）。
- loft: sections:[{z,ellipse:{rx,ry,power?} 或 airfoil:{chord,thickness,le?,camber?} 或 profile:[[x,y],...],offset?,twist?}]。
- sweep: profile:[[x,y],...],path:[[x,y,z],...],taper?:[起,止]；hull: points:[[x,y,z],...]；group: features:[...]，可整体转动或阵列。
- parametric: kind:"revolve",radius:"R*sin(PI*t)",height:"H*t",params:{R:0.1,H:0.3}；或 kind:"surface",x,y,z 分别为 u,v 表达式。优先用可编辑图元、截面和方程，mesh 只用于它们无法表达的情况。
- grille: radius,depth,rings?,spokes?,wire?。双罩用同一 translate/rotate，对置 depth，检查 docking、solidCover、alignment、enclosure。
- ballPanels: radius,layout:"classic",seam,thickness,bulge,segments?,rings?,light?,dark?,core?。
- tiles: rings:[{z,radius}],sides,rows,courses,board?,showTiles?,cornerLift?,cornerOut?；贴合戗脊或封檐板可用 sweep.onRoof {surface,mode:"slope" 或 "ring",u?,s?,range?,offset?}。
- pattern: {type:"linear",count,step:[dx,dy,dz]}、{type:"circular",count,axis?,angle?,center?} 或 {type:"mirror",axis?,center?}。
- segments / tubeSegments 6~64。fillet 写半径或 {radius,segments}，用于凸体；shell 用 {thickness,open:"z+"} 等，壁厚受最短边限制。
- material 可用预设 aluminum / steel / plastic / glass / ceramic / wood / rubber，或 {color:"#rrggbb",roughness,metalness,opacity}，opacity 为 0~100。贴图用 map:"ai:描述" 或 run_python 生成的 "python:1"。优先按零件区分材质。
`;

const REVIEW_ROUND_PROMPT = `这是已有模型上的复核轮。读取当前有效需求和失败项；先定位需改的构件/特征，再发最小的 editFeature、setDimensions、setParams 或 replaceFeature。不得以新建整机替代局部修正。同一版本上已有的截图或测量可复用。修订后按相同视角或同一测量条件复查。`;

/**
 * 把模型这一轮的输出解析成「工具调用列表」。
 * 支持三种形态：
 * 1. 标准 function calling：一次给多个 tool_calls，按 function.name 分发到注册表；
 * 2. 老格式单工具：apply_bim_ops 里塞了 ops/inspect/measure/done → 拆成对应工具；
 * 3. 纯 JSON 兜底：content 里的 JSON 带 tool_calls 数组，或干脆是老格式。
 * 返回的结构同时保留扁平字段（reply/ops/inspect/measure/done）兼容调用方，
 * 并新增 calls[] 作为「模型自主选择的工具链」真相源。
 */
export function parseToolArguments(message) {
  const rawCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
  const calls = [];

  const pushCall = (name, args, id) => {
    const tool = getTool(name);
    if (!tool || !args || typeof args !== 'object' || Array.isArray(args)) return;
    const call = { id: id || `${name}-${calls.length}`, name, args: args ?? {}, side: tool.side, title: tool.title };
    // 按工具类型归一化参数：视角/测量沿用原有 normalize，保证与前端约定一致
    if (name === 'inspect') call.args = { views: normalizeInspect(args?.views) };
    if (name === 'measure') call.args = { requests: normalizeMeasure(args?.requests) };
    calls.push(call);
  };

  for (const raw of rawCalls) {
    const name = raw?.function?.name;
    if (!getTool(name)) continue;
    let args;
    try {
      args = typeof raw.function.arguments === 'string' ? JSON.parse(raw.function.arguments || '{}') : (raw.function.arguments ?? {});
    } catch {
      continue;
    }
    pushCall(name, args, raw.id);
  }

  // content 里的 JSON（纯 JSON 兜底 / thinking 模型）：支持 tool_calls 数组与老格式
  let contentReply = '';
  if (!calls.length && typeof message?.content === 'string' && message.content.trim()) {
    let parsed = null;
    const match = message.content.match(/\{[\s\S]*\}/);
    if (match) {
      try { parsed = JSON.parse(match[0]); } catch { /* 纯文本 */ }
    }
    if (parsed?.tool_calls) {
      for (const call of parsed.tool_calls) pushCall(call?.name ?? call?.tool, call?.arguments ?? call?.args);
    } else if (parsed) {
      // 老格式：一个 apply_bim_ops 带全部字段，或干脆没有工具名
      const flat = {
        reply: typeof parsed.reply === 'string' ? parsed.reply : '',
        ops: Array.isArray(parsed.ops) ? parsed.ops : [],
        inspect: normalizeInspect(parsed.inspect),
        measure: normalizeMeasure(parsed.measure),
        done: parsed.done === true,
        criteria: Array.isArray(parsed.criteria) ? parsed.criteria.filter((item) => typeof item === 'string') : [],
      };
      pushCall('apply_bim_ops', flat);
    } else {
      contentReply = message.content;
    }
  }

  if (!calls.length && !contentReply) return null;

  // 扁平视图：从工具链里汇总出旧调用方要的字段（ops/inspect/measure/done/reply）
  const replyParts = [];
  const ops = [];
  const inspect = [];
  const measure = [];
  const criteria = [];
  let done = false;
  for (const call of calls) {
    if (call.name === 'apply_bim_ops') {
      if (call.args?.reply) replyParts.push(String(call.args.reply));
      if (Array.isArray(call.args?.ops)) ops.push(...call.args.ops);
      if (call.args?.done === true) done = true;
      if (Array.isArray(call.args?.criteria)) criteria.push(...call.args.criteria.filter((item) => typeof item === 'string'));
      // 老格式：apply_bim_ops 里塞了 inspect / measure / done，折算回扁平视图以兼容调用方
      if (Array.isArray(call.args?.inspect)) inspect.push(...normalizeInspect(call.args.inspect));
      if (Array.isArray(call.args?.measure)) measure.push(...normalizeMeasure(call.args.measure));
    } else if (call.name === 'inspect' && Array.isArray(call.args?.views)) {
      inspect.push(...call.args.views);
    } else if (call.name === 'measure' && Array.isArray(call.args?.requests)) {
      measure.push(...call.args.requests);
    } else if (call.name === 'finish') {
      done = true;
      if (call.args?.note) replyParts.push(String(call.args.note));
    }
  }
  const reply = replyParts.join('\n') || contentReply;
  return { reply, ops, inspect, measure, done, criteria, calls };
}

/**
 * 执行工具链里的服务端只读工具，把结果写回 call.result，并返回可回灌给模型的文字。
 * 前端工具（inspect/measure/apply_bim_ops/finish）不在这里执行——它们需要 WebGL 视口和浏览器里的文档。
 */
async function executeServerCalls(calls, env) {
  if (!calls?.length) return '';
  const blocks = [];
  for (const call of calls) {
    if (call.side !== SERVER_SIDE) continue;
    const result = await runServerTool(call.name, call.args, env);
    if (!result) continue;
    call.result = result.text;
    call.ok = result.ok;
    blocks.push(`【工具 ${call.name} 的结果】\n${result.text}`);
  }
  return blocks.length
    ? `${blocks.join('\n\n')}\n\n请基于以上工具结果决定下一步：可以调用 apply_bim_ops 落地修改、继续用只读工具查证，或调用 finish 收工。不要重复调用刚才已经查过的只读工具。`
    : '';
}

/** 纯 JSON 兜底提示：thinking 模式或部分模型不接受 tools / tool_choice 时改用 */
const JSON_ONLY_PROMPT = `本次不再使用 function calling。请只输出一个 JSON 对象，不要输出 Markdown 代码块或任何解释文字。
按你想做的事输出工具调用数组（可多个、可组合）：
{"reply":"给用户的简短中文说明","tool_calls":[{"name":"工具名","arguments":{...}}, ...]}
可用工具与参数（name(参数): 说明）：
${TOOL_PROMPT_TEXT.split('\n').slice(1).join('\n')}
例：先查再做 → {"reply":"我先查一下履带做法","tool_calls":[{"name":"search_recipes","arguments":{"query":"坦克履带"}}]}
例：查完直接建 → {"reply":"查到了，用现成履带吊改","tool_calls":[{"name":"apply_bim_ops","arguments":{"reply":"...","ops":[{"op":"addSolid","library":"crawler-crane"}],"done":false}},{"name":"inspect","arguments":{"views":[{"view":"iso"}]}}]}
需要修改就用 apply_bim_ops（ops 里每条带 op 字段）；想看模型用 inspect（views）；想量尺寸用 measure（requests）；完成用 finish。
只读工具（search_recipes / describe_model / inspect_tree）的结果会回传给你，你再决定下一步，不要在 reply 里空等。`;

/** 判断 400 是否属于「不支持工具调用 / 强制 tool_choice」这一类可降级错误 */
const TOOL_REJECT_PATTERN = /tool_choice|tool choice|thinking mode|thinking 模式|does not support (this )?tool|tools? (is |are )?not supported|unsupported.*tools?/i;

class AiRequestError extends Error {
  constructor(message, body, status) {
    super(message);
    this.name = 'AiRequestError';
    this.body = body;
    this.status = status;
  }
}

/** 可重试的 HTTP 状态：网关抖动、限流、上游过载 */
const RETRY_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 529]);
const HTML_HEAD = /^\s*<(?:!doctype|html|head|body|\?xml)/i;
const MAX_ATTEMPTS = 2;

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** 把响应体压成一行人话，用于错误提示：空体 / HTML 错误页 / 普通文本分别说明 */
function describeBody(text, contentType = '') {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '（响应体为空）';
  if (HTML_HEAD.test(flat) || /text\/html/i.test(contentType)) {
    const title = flat.match(/<title[^>]*>([^<]{0,80})<\/title>/i)?.[1]?.trim();
    return `上游返回的是网页${title ? `「${title}」` : ''}而不是接口数据（常见于 baseUrl 少了 /v1、被网关/代理拦截或鉴权页跳转）：${flat.slice(0, 160)}`;
  }
  return flat.slice(0, 200);
}

/** 兼容网关无视 stream:false 强制 SSE 的情况：把事件流拼成一次完整响应 */
function completionFromSse(text) {
  const chunks = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.match(/^data:\s*(.*)$/);
    if (!match) continue;
    const data = match[1].trim();
    if (!data || data === '[DONE]') continue;
    try {
      chunks.push(JSON.parse(data));
    } catch {
      // 单条事件损坏不影响其它事件
    }
  }
  if (!chunks.length) return null;

  // 网关可能直接整段返回非流式的 completion 对象
  const whole = chunks.filter((chunk) => chunk?.choices?.[0]?.message).at(-1);
  if (whole) return whole;

  let content = '';
  let reasoning = '';
  const toolCalls = [];
  for (const chunk of chunks) {
    const delta = chunk?.choices?.[0]?.delta ?? {};
    if (typeof delta.content === 'string') content += delta.content;
    if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
    for (const call of delta.tool_calls ?? []) {
      const index = Number.isInteger(call?.index) ? call.index : 0;
      toolCalls[index] ??= { type: 'function', function: { name: '', arguments: '' } };
      if (call?.function?.name) toolCalls[index].function.name += call.function.name;
      if (call?.function?.arguments) toolCalls[index].function.arguments += call.function.arguments;
    }
  }
  if (!content && !toolCalls.length) return null;
  return {
    choices: [{
      message: {
        role: 'assistant',
        content,
        reasoning_content: reasoning,
        tool_calls: toolCalls.filter(Boolean),
      },
    }],
  };
}

/** 200 但拿不到结构化 completion：区分空体 / HTML / SSE / 其它文本 */
function parseCompletion(text, contentType) {
  const trimmed = String(text ?? '').trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // 落到下面的 SSE / HTML 分支
    }
    if (/text\/event-stream/i.test(contentType) || /^data:\s/m.test(trimmed)) {
      const fromSse = completionFromSse(trimmed);
      if (fromSse) return fromSse;
    }
  }
  return null;
}

function timeoutMessage(config) {
  const seconds = Math.max(1, Math.round((Number(config.timeoutMs) || 60000) / 1000));
  return `AI 请求超时（${seconds} 秒未返回）：模型思考时间过长或上游限流，可缩短需求描述、换更快的模型，或在 AI 设置里调大超时`;
}

async function requestCompletion(config, payload, externalSignal = null) {
  const url = `${config.baseUrl}/chat/completions`;
  // 显式 stream:false：部分网关/模型默认按流式返回，会让 JSON.parse 直接失败
  const body = JSON.stringify({ ...payload, stream: false });
  let lastError = null;
  // 超时与用户主动停止都要能中断在途请求：有外部 signal 时把两者合并
  const requestSignal = externalSignal
    ? AbortSignal.any([AbortSignal.timeout(config.timeoutMs), externalSignal])
    : AbortSignal.timeout(config.timeoutMs);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await delay(500 * (attempt - 1));
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
          Accept: 'application/json',
        },
        body,
        signal: requestSignal,
      });
    } catch (error) {
      // 用户主动停止：优先报停止语义，不要误报成超时
      if (externalSignal?.aborted) throw new Error('已停止生成');
      // 超时不重试（再等一次只会让用户更久），其余网络错误（连接重置 / DNS 抖动）重试一次
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error(timeoutMessage(config));
      lastError = new Error(`AI 服务连接失败：${error?.cause?.code ?? error?.message ?? '未知网络错误'}（${url}）`);
      if (attempt < MAX_ATTEMPTS) continue;
      throw lastError;
    }

    const contentType = response.headers.get('content-type') ?? '';
    const text = await response.text().catch(() => '');

    if (!response.ok) {
      const error = new AiRequestError(
        `AI 服务返回 ${response.status}：${describeBody(text, contentType)}`,
        text,
        response.status,
      );
      if (RETRY_STATUS.has(response.status) && attempt < MAX_ATTEMPTS) {
        lastError = error;
        continue;
      }
      throw error;
    }

    const data = parseCompletion(text, contentType);
    if (data) return data;

    // 200 却不给 JSON：多半是网关抖动或反代截断，重试一次再报
    lastError = new AiRequestError(
      `AI 服务返回了非 JSON 响应（HTTP ${response.status}，${contentType || '无 content-type'}）：${describeBody(text, contentType)}`,
      text,
      response.status,
    );

    // 关键兜底：非流式通道拿到空体/残体时，改走流式通道再试一次。
    // 上游的 /chat/completions 非流式与流式经常不是同一套实现（前者被网关缓存/超时截断，
    // 后者长连接直通），「HTTP 200 + 空响应体」在流式通道上通常能正常拿到数据。
    // 返回网页的就没必要试了：那是 baseUrl / 网关鉴权的问题。
    const looksHtml = HTML_HEAD.test(text) || /text\/html/i.test(contentType);
    if (attempt === MAX_ATTEMPTS && !looksHtml) {
      try {
        const streamed = await streamCompletion(config, payload);
        if (streamed) return streamed;
      } catch {
        // 流式也失败：保留非流式的原始错误，报错信息更有指导性
      }
    }
  }

  throw lastError ?? new Error('AI 调用失败');
}

/* ---------- 流式（SSE）请求层 ---------- */

/**
 * 发起 stream:true 请求，边读边把增量回调出去，结束时返回与 requestCompletion 同构的对象。
 * onEvent 可省略（内部兜底只需要最终结果）。
 *
 * 事件类型：
 * - status  { text }              阶段提示（连接、降级、收尾）
 * - reasoning { delta }           思考过程增量（thinking 模型的 reasoning_content）
 * - content { delta }             正文增量
 * - tool    { name }              模型决定调用工具
 * - plan    { chars }             工具参数累计长度（特征树越来越大）
 */
async function streamCompletion(config, payload, onEvent = null, options = {}) {
  const url = `${config.baseUrl}/chat/completions`;
  const emit = (event) => {
    if (!onEvent) return;
    try {
      onEvent(event);
    } catch {
      // 客户端断开等：不影响主流程
    }
  };
  const controller = new AbortController();
  const externalSignal = options.signal;
  const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
  // 流式用「空闲超时」而不是总超时：thinking 模型可以连续吐 5 分钟思考内容，
  // 只要还在来字节就说明连接是活的。
  const idleLimit = Math.max(20000, Number(options.timeoutMs ?? config.timeoutMs) || 180000);
  let lastActivity = Date.now();
  const idleTimer = setInterval(() => {
    if (Date.now() - lastActivity > idleLimit) controller.abort();
  }, 5000);
  idleTimer.unref?.();

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ ...payload, stream: true }),
      signal,
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new AiRequestError(
        `AI 服务返回 ${response.status}：${describeBody(text, contentType)}`,
        text,
        response.status,
      );
    }
    if (!response.body) {
      throw new AiRequestError(`AI 服务没有返回响应体（HTTP ${response.status}）`, '', response.status);
    }

    // 网关无视 stream:true，直接回整段 JSON：当成一次性响应处理
    if (/application\/json/i.test(contentType)) {
      const text = await response.text().catch(() => '');
      lastActivity = Date.now();
      const data = parseCompletion(text, contentType);
      if (!data) {
        throw new AiRequestError(
          `AI 服务返回了非 JSON 响应（HTTP ${response.status}，${contentType}）：${describeBody(text, contentType)}`,
          text,
          response.status,
        );
      }
      const message = data?.choices?.[0]?.message;
      if (typeof message?.reasoning_content === 'string' && message.reasoning_content) {
        emit({ type: 'reasoning', delta: message.reasoning_content });
      }
      if (typeof message?.content === 'string' && message.content) {
        emit({ type: 'content', delta: message.content });
      }
      return data;
    }

    const state = { content: '', reasoning: '', toolCalls: [], reportedChars: [], whole: null };
    const decoder = new TextDecoder();
    let buffer = '';

    const handleLine = (rawLine) => {
      const line = rawLine.replace(/\r$/, '').trim();
      if (!line || line.startsWith(':')) return; // 注释 / 心跳
      const dataText = line.startsWith('data:') ? line.slice(5).trim() : line;
      if (!dataText || dataText === '[DONE]') return;
      let chunk;
      try {
        chunk = JSON.parse(dataText);
      } catch {
        return; // 单条事件损坏不影响整体
      }
      lastActivity = Date.now();
      if (chunk?.error) {
        throw new AiRequestError(
          `AI 服务返回错误事件：${String(chunk.error?.message ?? chunk.error).slice(0, 200)}`,
          JSON.stringify(chunk).slice(0, 2000),
          200,
        );
      }
      const choice = chunk?.choices?.[0];
      // 有的网关把完整 completion 当成一条事件发过来
      if (choice?.message) {
        state.whole = chunk;
        return;
      }
      const delta = choice?.delta ?? {};
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        state.reasoning += delta.reasoning_content;
        emit({ type: 'reasoning', delta: delta.reasoning_content });
      }
      if (typeof delta.content === 'string' && delta.content) {
        state.content += delta.content;
        emit({ type: 'content', delta: delta.content });
      }
      for (const call of delta.tool_calls ?? []) {
        const index = Number.isInteger(call?.index) ? call.index : 0;
        if (!state.toolCalls[index]) {
          state.toolCalls[index] = { type: 'function', function: { name: '', arguments: '' } };
        }
        const target = state.toolCalls[index];
        if (call?.function?.name) {
          if (!target.function.name) emit({ type: 'tool', name: call.function.name });
          target.function.name += call.function.name;
        }
        if (call?.function?.arguments) {
          target.function.arguments += call.function.arguments;
          const chars = target.function.arguments.length;
          const reported = state.reportedChars[index] ?? 0;
          // 每 160 字符报一次进度：太密会让前端每秒重渲染几十次，太疏又看不出在动
          if (reported === 0 || chars - reported >= 160) {
            state.reportedChars[index] = chars;
            emit({ type: 'plan', chars });
          }
        }
      }
    };

    for await (const chunk of response.body) {
      lastActivity = Date.now();
      buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        handleLine(line);
      }
    }
    if (buffer.trim()) handleLine(buffer);

    if (state.whole) return state.whole;
    if (!state.content && !state.reasoning && !state.toolCalls.length) return null;
    return {
      choices: [{
        message: {
          role: 'assistant',
          content: state.content,
          reasoning_content: state.reasoning,
          tool_calls: state.toolCalls.filter(Boolean),
        },
        finish_reason: 'stop',
      }],
    };
  } catch (error) {
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      if (externalSignal?.aborted) throw new Error('AI 请求已取消');
      throw new Error(`AI 请求超时（${Math.round(idleLimit / 1000)} 秒没有收到任何数据）：可缩短需求、换更快的模型，或在 AI 设置里调大超时`);
    }
    if (error instanceof AiRequestError) throw error;
    if (error instanceof SyntaxError) throw error;
    throw new Error(`AI 流式连接失败：${error?.cause?.code ?? error?.message ?? '未知网络错误'}（${url}）`);
  } finally {
    clearInterval(idleTimer);
  }
}

/**
 * 上下文按 token 预算分配（见 budget.js），不再「只留 6 条」也不再切 JSON 字符串：
 * - 滚动摘要（更早的对话）占一小块；
 * - 项目上下文结构化裁剪，装不下时降特征数 / 少列构件，并把省略量告诉模型；
 * - 历史原文从最新往前塞满剩余额度。
 * 返回 messages 与实际用量，调用方把用量回给前端（用户能看到上下文吃紧）。
 */
export function buildPrompt({ message, context, history, images = [], memory = '', model, contextTokens }) {
  const memoryText = String(memory ?? '').trim();
  // 首轮按需求检索一次知识并注入（后续自检轮由模型自己调 search_recipes，避免每轮重复占预算）
  const review = /^\[自检第/.test(message);
  const systemPrompt = review ? `${SYSTEM_PROMPT}\n${REVIEW_ROUND_PROMPT}` : SYSTEM_PROMPT;
  const knowledgeText = review ? '' : formatKnowledge(message, { recipeLimit: 1, modelLimit: 3, maxChars: 1600 });
  const budget = planBudget({
    model,
    contextTokens,
    systemTokens: estimateTokens(systemPrompt) + estimateTokens(knowledgeText)
      + Math.max(estimateTokens(JSON_ONLY_PROMPT), estimateTokens(TOOLS)),
    messageTokens: estimateTokens(message),
    imageCount: images.length,
  });

  const memoryPart = memoryText ? clipToTokens(memoryText, budget.memory) : '';
  const project = trimProjectContext(context, budget.project);
  const fitted = fitHistory(history, budget.history);

  const userContent = images.length
    ? [
      ...images.map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl } })),
      { type: 'text', text: String(message) },
    ]
    : String(message);

  const messages = [
    { role: 'system', content: systemPrompt },
    ...(memoryPart
      ? [{
        role: 'system',
        content: `更早的对话摘要（原文已不在上下文里，需要时可据此回答「之前改过什么」）：\n${memoryPart}`,
      }]
      : []),
    {
      role: 'system',
      content: `当前项目上下文（JSON）：\n${JSON.stringify(project.context)}`,
    },
    ...(knowledgeText
      ? [{ role: 'system', content: knowledgeText }]
      : []),
    // 预算裁掉了摘要之后的一段历史：必须让模型知道「记忆有断档」，否则它会当成没发生过
    ...(fitted.dropped > 0
      ? [{
        role: 'system',
        content: `注意：还有 ${fitted.dropped} 条更早的对话因超出上下文预算未加载。`
          + '涉及更早的决定时先向用户确认，不要臆测。',
      }]
      : []),
    ...fitted.items,
    { role: 'user', content: userContent },
  ];

  const breakdown = {
    system: estimateTokens(systemPrompt),
    memory: estimateTokens(memoryPart),
    project: project.tokens,
    history: fitted.tokens,
    message: estimateTokens(message),
    images: images.length * IMAGE_TOKENS,
  };
  const usage = {
    model,
    window: budget.window,
    budget: budget.available,
    output: budget.output,
    tokens: Object.values(breakdown).reduce((sum, value) => sum + value, 0),
    breakdown,
    historyItems: fitted.items.length,
    historyDropped: fitted.dropped,
    elements: project.context.elements?.length ?? 0,
    omittedElements: project.omitted?.elements ?? 0,
    omittedFeatures: project.omitted?.features ?? 0,
    featureLimit: project.featureLimit ?? null,
    selectedDegraded: Boolean(project.selectedDegraded),
    // 历史被丢掉几条 = 这一段已经被摘要替代；前端据此显示「已压缩」
    compressed: fitted.dropped,
  };

  return { messages, usage };
}

const SUMMARY_PROMPT = `把下面这段「用户与建模助手」的历史对话压缩成一份技术备忘，供后续继续建模时参考。
用固定小标题输出，每项一行；没有内容的写「无」：
【目标】用户最终要做什么、整体风格与用途
【关键参数】已确定的尺寸、零件名、材质与颜色（保留具体数值与单位，不要写成「若干」）
【已完成的修改】按时间顺序列出改了什么；被撤销或被否决的做法也要注明，避免重复踩坑
【未决问题】用户还没确认、或明确说「不像/不对」但尚未修正的点
【偏好】用户表达过的偏好与禁忌
只保留后续建模需要的信息：寒暄、重复内容、完整 JSON 指令与思考过程全部丢弃。
用中文写，300 字以内，只输出备忘正文，不要任何前缀说明。`;

/**
 * 会话摘要输入：把历史消息压成一段文本。
 * 超长时按 token 裁（保留最近的部分）——以前用 `.slice(-8000)` 按字符裁，
 * 中文实际只有 8000 字符，且可能切在半句上。
 */
function historyForSummary(messages) {
  const joined = messages
    .map((item) => `${item.role === 'user' ? '用户' : '助手'}：${String(item.content ?? '').slice(0, 800)}`)
    .join('\n');
  return clipToTokens(joined, 9000);
}

/**
 * 有图片时先过一遍读图判定：
 * - 主模型能读图（或无法判断）：内联进建模请求，一次调用
 * - 主模型明确不支持：用用户单独配置并启用的视觉模型产出规格文本（不做任何自动挑选）
 */
async function prepareImages(config, message, images, { onEvent = null, signal = null } = {}) {
  const list = Array.isArray(images) ? images : [];
  if (!list.length) return { message, images: [], vision: null };

  const target = await resolveVision(config);
  if (target.inline) {
    onEvent?.({ type: 'status', text: `已附加 ${list.length} 张参考图片，${config.model} 直接看图建模…` });
    return {
      message,
      images: list,
      vision: { model: target.model, inline: true, object: '', parts: 0 },
    };
  }

  onEvent?.({ type: 'status', text: `正在用视觉模型 ${target.model} 识别图片（${list.length} 张）…` });
  const analysis = await describeImages(config, list, { message, signal, resolved: target });
  onEvent?.({
    type: 'vision',
    model: analysis.model,
    object: analysis.object,
    parts: analysis.parts,
  });
  return {
    message: `${message}\n\n${analysis.text}`,
    images: [],
    vision: { model: analysis.model, inline: false, object: analysis.object, parts: analysis.parts },
  };
}

/**
 * 内联路径的兜底：主模型其实是纯文本、网关又没给模态信息时，模型会回「我看不到图片」。
 * 这种情况不能把一句「无法查看图片」当结果交给用户，要直接告诉他去配视觉模型。
 */
const BLIND_REPLY = /(无法|不能|没法|没能)\s*(查看|读取|看到|识别|访问).{0,8}(图片|图像)|unsupported image|cannot (?:see|view|read|access).{0,12}image/i;

function rejectBlindReply(result, vision) {
  if (!vision?.inline) return result;
  const hasOps = Array.isArray(result?.ops) && result.ops.length > 0;
  if (hasOps) return result;
  if (!BLIND_REPLY.test(String(result?.reply ?? ''))) return result;
  throw new Error(
    '主模型返回「看不到图片」，说明它其实是纯文本模型（网关的模型清单也没给出模态信息）。'
    + '请到「用户与系统 → AI 设置」勾选「独立视觉模型」，填入读图模型、接口地址与它自己的 API Key；'
    + '或者把主模型换成多模态模型。',
  );
}

/** 服务端只读工具循环上限：防止模型一直查不决策 */
const MAX_TOOL_TURNS = 4;

/**
 * 调一次模型并解析成工具调用：优先 function calling，400 时降级为纯 JSON。
 * invoke(payload) 由调用方提供（非流式 / 流式），这样两条路径共用同一套降级逻辑。
 */
async function callAndParse(config, { base, messages, invoke, firstError }) {
  try {
    const raw = await invoke({ ...base, messages, tools: TOOLS });
    const parsed = parseToolArguments(raw);
    if (parsed) return { raw, parsed, degraded: false };
  } catch (error) {
    if (!(error instanceof AiRequestError && error.status === 400)) throw error;
    if (firstError && !firstError.value) firstError.value = error;
  }
  // 兜底：去掉 tools / temperature，追加纯 JSON 指令（工具调用数组）
  try {
    const raw = await invoke({
      model: base.model,
      messages: [...messages, { role: 'system', content: JSON_ONLY_PROMPT }],
      ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}),
    });
    const parsed = parseToolArguments(raw);
    if (parsed) return { raw, parsed, degraded: true };
  } catch (error) {
    if (error instanceof AiRequestError) {
      const hint = TOOL_REJECT_PATTERN.test(error.body) || TOOL_REJECT_PATTERN.test(firstError?.value?.body ?? '')
        ? '（当前模型不支持 function calling 或处于 thinking 模式，可换用 gpt-4o-mini / qwen-plus 等支持工具调用的模型，或在模型设置里关闭 thinking）'
        : '';
      throw new Error(`${error.message}${hint}`);
    }
    throw error;
  }
  return null;
}

/**
 * 把服务端工具结果回灌给模型。
 *
 * 注意：绝不能用标准 function calling 的 assistant(tool_calls) + role:'tool' 消息——
 * 部分 OpenAI 兼容网关（把 /chat/completions 翻译成 Responses API 的，如 gpt-6.1-sol）
 * 在 HTTP 模式下要求 function_call_output 携带 item_reference id，且不支持靠
 * previous_response_id 续接，一旦回灌 role:'tool' 就报 400：
 *   "function_call_output requires item_reference ids matching each call_id"
 * 这里改用一条纯文本 user 消息描述「你上轮调用了什么、结果是什么」，
 * 消息历史里不出现 tool_calls / role:'tool'，所有兼容网关都能接受。
 * 模型本来就能从文本里读懂工具结果（纯 JSON 兜底路径一直这么做）。
 */
function buildToolFeedback(calls) {
  const lines = [];
  for (const call of calls) {
    const name = call.name ?? call.title ?? '工具';
    const args = call.args && Object.keys(call.args).length ? ` ${JSON.stringify(call.args)}` : '';
    const result = call.side === SERVER_SIDE
      ? String(call.result ?? '')
      : '（该工具将在前端执行，本轮只记录为待执行）';
    lines.push(`【工具 ${name}${args} 的返回结果】\n${result}`);
  }
  return [{
    role: 'user',
    content: '上一轮你请求查询的信息已经查到，结果如下。请据此继续完成用户的任务：\n\n'
      + lines.join('\n\n'),
  }];
}

/**
 * 服务端工具循环：模型只调只读工具时，执行后把结果回灌，让它接着决策；
 * 直到它给出副作用工具（apply_bim_ops/inspect/measure/finish）或到达上限，再交回前端。
 * 混合调用（只读 + 副作用同轮）时：只读工具照常执行，结果写进 notes 随结果返回，
 * 由前端 agentLoop 回灌，模型下一轮据此继续。
 */
export async function runWithToolLoop(config, { base, messages, invoke, emit, env, firstError }) {
  let working = messages;
  let toolTurns = 0;
  let degraded = false;
  for (;;) {
    const got = await callAndParse(config, { base, messages: working, invoke, firstError });
    if (!got) throw new Error('AI 返回内容无法解析为建模指令');
    degraded ||= got.degraded;
    const { parsed } = got;
    const serverCalls = (parsed.calls ?? []).filter((call) => call.side === SERVER_SIDE);
    const clientCalls = (parsed.calls ?? []).filter((call) => call.side !== SERVER_SIDE);

    if (!serverCalls.length) {
      return { parsed, degraded, toolTurns };
    }

    emit?.({ type: 'status', text: `正在执行 ${serverCalls.map((call) => call.title ?? call.name).join('、')}…` });
    const notes = await executeServerCalls(serverCalls, env);
    toolTurns += 1;

    // 混合调用：本轮的副作用工具仍要交给前端落地，只读结果放进 notes 由前端下一轮回灌
    if (clientCalls.length || toolTurns >= MAX_TOOL_TURNS) {
      return { parsed: { ...parsed, notes }, degraded, toolTurns };
    }
    // 纯只读轮：纯文本回灌工具结果，继续让模型决策（不产生 role:tool / tool_calls 历史）
    working = [...working, ...buildToolFeedback(parsed.calls)];
  }
}

function createOpenAiProvider(config) {
  const provider = {
    id: config.provider,
    async plan({ message, context, history = [], memory = '', images = [], document = null, recordGeometry }) {
      const prepared = await prepareImages(config, message, images);
      const { messages, usage } = buildPrompt({
        message: prepared.message,
        context,
        history,
        images: prepared.images,
        memory,
        model: config.model,
        contextTokens: config.contextTokens,
      });
      const base = { model: config.model, messages, temperature: 0.2, ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}) };
      const vision = prepared.vision;
      const firstError = { value: null };
      // Python 工具在工具循环里执行时把结果写进这个 sink；跨轮的多段脚本在这里汇总，
      // 统一 dry-run 后合并进最终 ops / textures（见 index.js 的 withPythonTool）。
      const pythonSink = [];
      // 首选 function calling（tools 来自注册表），400 自动降级纯 JSON；只读工具在服务端即时执行并回灌
      const { parsed, degraded, toolTurns } = await runWithToolLoop(config, {
        base,
        messages,
        firstError,
        env: { context, document, pythonSink, recordGeometry },
        invoke: async (payload) => {
          const data = await requestCompletion(config, payload);
          return data?.choices?.[0]?.message;
        },
      });
      const pythonExecuted = pythonSink.length ? collectPythonToolResult(pythonSink, []) : null;
      return rejectBlindReply({
        ...parsed, model: config.model, vision, context: usage, degraded, toolTurns,
        // 脚本 ops 不并进 parsed.ops：由 index.js 的 withPythonTool 在贴图解析后统一合并，
        // 否则会合并两次。这里只带原始模型 ops。
        pythonExecuted,
      }, vision);
    },

    /**
     * 流式版 plan：边收边把「思考过程 / 输出草稿 / 参数生成进度」推给调用方，
     * 返回值与 plan 完全一致（同样经过 ops 校验）。thinking 模型一次要几十秒到几分钟，
     * 有中间过程用户才不会以为卡死。
     */
    async planStream({ message, context, history = [], memory = '', images = [], document = null, onEvent = null, signal = null, recordGeometry }) {
      const emit = (event) => {
        try {
          onEvent?.(event);
        } catch {
          // 客户端断开：继续把结果算完（可能已经扣了 token）
        }
      };
      const prepared = await prepareImages(config, message, images, { onEvent: emit, signal });
      const { messages, usage } = buildPrompt({
        message: prepared.message,
        context,
        history,
        images: prepared.images,
        memory,
        model: config.model,
        contextTokens: config.contextTokens,
      });
      const base = { model: config.model, messages, temperature: 0.2, ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}) };
      const vision = prepared.vision;

      emit({ type: 'status', text: `已连接 ${config.model}，等待模型响应…` });
      const firstError = { value: null };
      const invokeStream = async (payload) => {
        const data = await streamCompletion(config, payload, emit, { signal });
        return data?.choices?.[0]?.message;
      };
      try {
        const pythonSink = [];
        const { parsed, degraded, toolTurns } = await runWithToolLoop(config, {
          base, messages, firstError, emit,
          env: { context, document, pythonSink, onEvent: emit, signal, recordGeometry },
          invoke: invokeStream,
        });
        const pythonExecuted = pythonSink.length ? collectPythonToolResult(pythonSink, []) : null;
        return rejectBlindReply({
          ...parsed, model: config.model, vision, context: usage, degraded, toolTurns,
          pythonExecuted,
        }, vision);
      } catch (error) {
        if (!(error instanceof AiRequestError && error.status === 400) && !(error instanceof Error && /无法解析为建模指令/.test(error.message))) {
          throw error;
        }
      }

      // 流式通道没拿到东西：退回一次性请求（内部仍有重试 + 反向走流式通道的兜底）
      emit({ type: 'status', text: '流式通道没有返回内容，改用普通请求重试…' });
      try {
        const result = await provider.plan({ message: prepared.message, context, history, memory, images: prepared.images, document, recordGeometry });
        return rejectBlindReply({ ...result, degraded: true, vision }, vision);
      } catch (error) {
        if (error instanceof Error && firstError && !TOOL_REJECT_PATTERN.test(error.message)) {
          throw new Error(`${error.message}`);
        }
        throw error;
      }
    },

    /**
     * 滚动摘要：把更早的对话压成一段备忘，让长对话不必把所有原文塞回上下文。
     * 失败由调用方静默忽略（摘要只是优化，不该影响主流程）。
     */
    async summarize({ previous = '', messages = [] }) {
      const body = [
        previous && String(previous).trim()
          ? `已有的备忘（在此基础上补充，不要丢失其中的关键信息）：\n${clipToTokens(String(previous), 2400)}`
          : '',
        historyForSummary(messages),
      ].filter(Boolean).join('\n\n---\n\n');
      if (!body.trim()) return '';
      const data = await requestCompletion(config, {
        model: config.model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: SUMMARY_PROMPT },
          { role: 'user', content: body },
        ],
      });
      const text = data?.choices?.[0]?.message?.content;
      return typeof text === 'string' ? text.trim() : '';
    },
  };
  return provider;
}

/** 本地 Mock：按关键词生成确定性的建模指令，便于无 key 体验与自动化测试。 */
function createMockProvider() {
  return {
    id: 'mock',
    async plan({ message, context, images = [] }) {
      const text = String(message ?? '').trim();
      // 自检闭环的跟进轮（[自检第 n/m 步]）：Mock 不读图，但要把这条链路走通——
      // 收到截图就当作「已经核对过」，直接收工，前端因此能演示完整的改→看→确认。
      if (/^\[自检第 \d+\/\d+ 步\]/.test(text)) {
        return {
          reply: '（Mock 模式）已看过回传的视角截图：主轮廓比例与零件连接正常，视为满足需求。'
            + '真实模型会在这里指出具体问题并继续修。',
          ops: [],
          inspect: [],
          done: true,
          mock: true,
          vision: { model: 'mock', inline: false, object: '', parts: 0 },
        };
      }
      // Mock 是本地规则引擎，没有读图能力：明确说清楚，别让用户以为图没传上去
      if (Array.isArray(images) && images.length) {
        return {
          reply: `（Mock 模式）已收到 ${images.length} 张图片，但 Mock 是本地规则引擎、不读图。`
            + '要试「传图建模」，请到「用户与系统 → AI 设置」切换到真实模型；主模型不能读图时勾选「独立视觉模型」并填好模型与 Key。',
          ops: [],
          mock: true,
          vision: { model: 'mock', inline: false, object: '', parts: 0 },
        };
      }
      const ops = [];
      const notes = [];
      const level = context.levels?.[0]?.name ?? '标高 1';
      const wallType = context.types?.find((type) => type.category === 'wall')?.name;
      const slabType = context.types?.find((type) => type.category === 'slab')?.name;
      const columnType = context.types?.find((type) => type.category === 'column')?.name;
      const numbers = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(mm|毫米|m|米)?/gi)]
        .map((match) => ({ value: Number(match[1]), unit: (match[2] ?? '').toLowerCase() }));
      const size = text.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
      const width = size ? Number(size[1]) : numbers[0]?.value ?? 6;
      const depth = size ? Number(size[2]) : numbers[1]?.value ?? 4;

      const wantsDelete = /删除|移除|去掉/.test(text);
      const wantsThickness = /加厚|改厚|厚度|变厚/.test(text);

      // 视角巡检演示：Mock 也能「转动视图」，用于无 key 体验与前端联调
      const hasSolid = (context.elements ?? []).some((element) => element.solid);
      if (!wantsDelete && hasSolid && /换个角度|转一圈|多角度|从侧面|看看模型|检查一下|视角/.test(text)) {
        // 提到「细节 / 特写 / 咬合」时演示取景能力：一张整机 + 一张推进的特写
        const wantsDetail = /特写|细节|放大|螺纹|咬合|穿模|对齐/.test(text);
        return {
          reply: wantsDetail
            ? '（Mock 模式）先看整机，再凑近看局部细节，判断零件有没有对齐与穿模。'
            : '（Mock 模式）先切三个视角看一眼现有模型：前视、右视、等轴测。看完我再判断哪里不对。',
          ops: [],
          inspect: wantsDetail
            ? normalizeInspect([{ view: 'iso' }, { view: 'right', zoom: 2.5 }])
            : normalizeInspect(['front', 'right', 'iso']),
          mock: true,
        };
      }

      // Python 工具演示：Mock 返回一段计算脚本，走 withPythonTool 的旧配方路径
      // （扁平 python 字段），让「服务端执行 → 结果回灌」整条链路可离线验证。
      if (/PYTHON_TOOL_TEST|python\s*脚本|用\s*python\s*算/i.test(text)) {
        return {
          reply: '（Mock 模式）先用 Python 把圆周点位算准，下一轮再按结果写 ops。',
          ops: [],
          python: [{ note: '圆周阵列点位', code: 'import math\n'
            + 'pts = [[round(0.1 * math.cos(i * math.pi / 8), 4), round(0.1 * math.sin(i * math.pi / 8), 4)] for i in range(9)]\n'
            + "emit({'result': {'points': pts, 'count': len(pts)}})" }],
          mock: true,
        };
      }

      const explicitLibrary = text.match(/(?:library\s*[:=]\s*|模型库\s*[:：]?\s*)["']?([a-z][a-z0-9-]+)/i)?.[1];
      if (explicitLibrary && isLibraryModel(explicitLibrary)) {
        const template = modelDocument(explicitLibrary);
        return {
          reply: `（Mock 模式）载入模型库样例「${template.name}」。`,
          ops: [{ op: 'addSolid', level, name: template.name, library: template.id }],
          inspect: normalizeInspect(['front', 'right', 'iso']),
          criteria: [`当前造型使用「${template.name}」的可编辑特征树`],
          mock: true,
        };
      }

      // 贴图演示：Mock 也会写 `ai:<提示词>`，让服务端生图 → 内联 → 落库整条链路可离线验证。
      // 这段在工具循环重构中曾被覆盖掉，导致 ai-texture 集成测试整条贴图链路跑不通。
      if (!wantsDelete && /青花|贴图|纹理|瓷器|瓷瓶|花瓶|vase|texture/i.test(text)) {
        return {
          reply: '（Mock 模式）已生成一只带 AI 贴图的青花瓷瓶：一条母线 revolve 出薄壁撇口瓶，'
            + '纹样交给服务端生成的柱面展开贴图，不再堆薄片几何。确认后点「应用到模型」。',
          ops: [{
            op: 'addSolid',
            name: '贴图青花瓷瓶',
            level,
            features: [{
              label: '薄壁瓶胎·青花釉',
              shape: {
                shape: 'revolve',
                segments: 48,
                profile: [
                  [0, 0], [0.05, 0], [0.062, 0.018], [0.098, 0.075], [0.118, 0.135],
                  [0.112, 0.205], [0.078, 0.27], [0.066, 0.298], [0.078, 0.32],
                  [0.071, 0.32], [0.058, 0.296], [0.07, 0.268], [0.102, 0.203],
                  [0.106, 0.135], [0.086, 0.075], [0.052, 0.018], [0.04, 0], [0, 0],
                ],
              },
              material: {
                name: '甜白釉·青花',
                roughness: 0.16,
                metalness: 0.02,
                mapMode: 'cylindrical',
                map: 'ai:青花缠枝莲纹，钴蓝浓淡分水，甜白釉底，口沿回纹与下腹仰莲瓣',
              },
            }],
          }],
          mock: true,
        };
      }

      // 造型类：四翼螺旋桨无人机。特征树与「设计库」模板同源，走同一条 addSolid 指令。
      // 带「加长/改成」这类微调词时不重建，交给下面的 editFeature 分支。
      if (!wantsDelete && !/(加长|加宽|缩短|变长|改成|改为|长到|宽到)/.test(text)
        && /无人机|旋翼|螺旋桨|drone|quadcopter|uav/i.test(text)) {
        const spanMatch = text.match(/(?:轴距|span)[^\d]*(\d+(?:\.\d+)?)\s*(mm|毫米|cm|厘米|m|米)?/i);
        let span = 0.62;
        if (spanMatch) {
          const raw = Number(spanMatch[1]);
          const unit = (spanMatch[2] ?? '').toLowerCase();
          span = unit === 'mm' || unit === '毫米' ? raw / 1000
            : unit === 'cm' || unit === '厘米' ? raw / 100
              : raw > 5 ? raw / 1000 : raw;
        }
        return {
          reply: `（Mock 模式）已生成四翼螺旋桨无人机特征树：机身 + 电池舱 + 4 机臂（圆周阵列）+ 4 组旋翼（电机 / 双叶桨 / 桨毂罩）+ 起落架 + 前视相机，轴距 ${span.toFixed(2)} m。确认后点「应用到模型」；之后可以说「机臂加长到 30cm」这类话让 AI 改单个特征。`,
          ops: [{
            op: 'addSolid',
            name: '四翼螺旋桨无人机',
            level,
            color: '#8fb9e8',
            // 模型库取特征树：与设计库同一份数据（shared/models/quadcopter.json），
            // 轴距差异用整体 scale 表达（文档按 0.62 m 轴距建模）
            library: 'quadcopter',
            scale: span / 0.62,
          }],
          mock: true,
        };
      }

      // 造型类：一体化电动螺丝刀（「整机构图」规则的参考实现：一棵特征树装完整机）
      if (!wantsDelete && !/(加长|加宽|缩短|变长|改成|改为|长到|宽到)/.test(text)
        && /螺丝刀|起子|电批|screwdriver/i.test(text)) {
        return {
          reply: '（Mock 模式）已生成一体化电动螺丝刀：扁圆角机身 + 尾部圆弧 + 电池盖 + 扭矩环（12 齿滚花）+ 分瓣夹头（六角批头孔）+ 20° 后倾握把（橡胶握套 + 6 道防滑棱）+ 橙色拨钮 + 4 条散热槽 + 指示灯，共 14 个特征、7 种材质。整机是一棵特征树，不是 14 个散件；确认后点「应用到模型」。',
          ops: [{
            op: 'addSolid',
            name: '电动螺丝刀',
            level,
            color: '#eef2f5',
            library: 'screwdriver',
          }],
          mock: true,
        };
      }

      // 造型换色：只改材质，不动几何（演示 material 接口）
      const colorWords = {
        黑: { name: '哑光黑', color: '#20242a', roughness: 0.45, metalness: 0.05 },
        白: { name: '白色烤漆', color: '#eef2f5', roughness: 0.35, metalness: 0.04 },
        红: { name: '红色烤漆', color: '#c8382f', roughness: 0.35, metalness: 0.05 },
        橙: { name: '橙色烤漆', color: '#e2622a', roughness: 0.35, metalness: 0.05 },
        黄: { name: '黄色漆', color: '#e8c14a', roughness: 0.35, metalness: 0.05 },
        绿: { name: '军绿漆', color: '#4b5b3f', roughness: 0.55, metalness: 0.05 },
        蓝: { name: '蓝色漆', color: '#2f6fb0', roughness: 0.35, metalness: 0.05 },
        灰: { name: '深空灰', color: '#4a525c', roughness: 0.42, metalness: 0.18 },
        银: { name: '银色金属', color: '#b9c2cb', roughness: 0.28, metalness: 0.92 },
        金: { name: '金色镀层', color: '#d8b24a', roughness: 0.2, metalness: 1 },
      };
      const colorWord = text.match(/(黑|白|红|橙|黄|绿|蓝|灰|银|金)(?:色)?/);
      const recolorFeature = text.match(/(机身|机臂|桨叶|上盖|脚垫|云台|电机|天线|起落架)/);
      if (colorWord && recolorFeature && /(改|换|涂|变|调)/.test(text)) {
        const material = colorWords[colorWord[1]];
        return {
          reply: `（Mock 模式）把${recolorFeature[1]}换成${material.name}（${material.color}）：只改这一个零件的材质，几何不动。`,
          ops: [{
            op: 'editFeature',
            target: '四翼螺旋桨无人机',
            feature: recolorFeature[1],
            patch: { material },
          }],
          mock: true,
        };
      }

      // 造型微调：只改一个特征，不重建整棵树（演示 editFeature）
      const armMatch = text.match(/(?:把|将)?\s*(机臂|机身)\s*(?:加长|加宽|缩短|变长|改成|改为|长到|宽到)[^\d]*(\d+(?:\.\d+)?)\s*(mm|毫米|cm|厘米|m|米)?/i);
      if (!wantsDelete && armMatch) {
        const raw = Number(armMatch[2]);
        const unit = (armMatch[3] ?? '').toLowerCase();
        const size = unit === 'mm' || unit === '毫米' ? raw / 1000
          : unit === 'cm' || unit === '厘米' ? raw / 100
            : raw > 5 ? raw / 1000 : raw;
        if (size > 0) {
          // 机臂是圆管（沿高度方向即臂长），机身是圆角盒（加长改宽度）
          const isArm = armMatch[1] === '机臂';
          return {
            reply: `（Mock 模式）把${armMatch[1]}${isArm ? '长度' : '宽度'}改成 ${size.toFixed(3)} m，只改这一个特征，其它零件不动。`,
            ops: [{
              op: 'editFeature',
              target: '四翼螺旋桨无人机',
              feature: armMatch[1],
              patch: { shape: isArm ? { height: size } : { width: size } },
            }],
            mock: true,
          };
        }
      }

      if (wantsDelete) {
        const target = text.match(/(?:删除|移除|去掉)\s*([^\s，,。；;]+(?:\s*\d+)?)/)?.[1]?.trim();
        if (target) {
          ops.push({ op: 'deleteElement', target });
          notes.push(`删除构件「${target}」`);
        } else {
          return { reply: '请告诉我要删除哪个构件（用名称或 ID）。', ops: [], mock: true };
        }
      }

      if (!wantsDelete && /房间|小屋|房子|room|house|户型/.test(text)) {
        const w = Math.min(Math.max(width, 1), 50);
        const d = Math.min(Math.max(depth, 1), 50);
        const corners = [[0, 0], [w, 0], [w, d], [0, d]];
        for (let index = 0; index < 4; index += 1) {
          ops.push({
            op: 'addWall',
            level,
            start: corners[index],
            end: corners[(index + 1) % 4],
            ...(wallType ? { type: wallType } : {}),
          });
        }
        if (slabType) {
          ops.push({ op: 'addSlab', level, rect: { x: 0, y: 0, width: w, depth: d }, type: slabType });
        }
        notes.push(`在「${level}」上建 ${w} × ${d} m 的房间（4 面墙${slabType ? ' + 楼板' : ''}）`);
      } else if (!wantsDelete && /墙|wall/i.test(text) && !wantsThickness) {
        const length = Math.min(Math.max(numbers[0]?.value ?? 5, 0.5), 100);
        ops.push({
          op: 'addWall',
          level,
          start: [0, 0],
          end: [length, 0],
          ...(wallType ? { type: wallType } : {}),
        });
        notes.push(`新增一段 ${length} m 长的墙`);
      }

      if (!wantsDelete && /柱|column/i.test(text)) {
        const positions = size ? [[0, 0], [width, 0], [width, depth], [0, depth]] : [[0, 0]];
        for (const position of positions) {
          ops.push({
            op: 'addColumn',
            level,
            position,
            ...(columnType ? { type: columnType } : {}),
          });
        }
        notes.push(`新增 ${positions.length} 根柱`);
      }

      if (!wantsDelete && wantsThickness && wallType) {
        const raw = numbers.find((item) => item.value > 0)?.value;
        if (raw) {
          const unit = numbers.find((item) => item.value === raw)?.unit;
          const thickness = unit === 'mm' || unit === '毫米' || raw > 5 ? raw / 1000 : raw;
          ops.push({ op: 'setTypeProperty', type: wallType, thickness: Number(thickness.toFixed(3)) });
          notes.push(`把墙类型「${wallType}」的厚度改为 ${(thickness * 1000).toFixed(0)} mm`);
        }
      }

      if (!ops.length) {
        return {
          reply: '（Mock 模式）我能按“建一个 6×4 的房间 / 加一面 5 米的墙 / 加一根柱 / 把墙加厚到 300 / 删除墙 1”这类说法生成建模指令。你可以换个说法试试。',
          ops: [],
          mock: true,
        };
      }

      return {
        reply: `（Mock 模式）${notes.join('；')}。确认后点“应用到模型”，可随时撤销。`,
        ops,
        mock: true,
      };
    },

    // Mock 不做摘要：没有真实模型可调，返回空串让调用方跳过压缩
    async summarize() {
      return '';
    },
  };

  // Mock 也报一份上下文用量：无 key 时前端照样能看到「上下文吃紧」并试压缩按钮
  const rawPlan = provider.plan;
  provider.plan = async (args) => {
    const result = await rawPlan(args);
    try {
      const { usage } = buildPrompt({
        message: String(args?.message ?? ''),
        context: args?.context ?? {},
        history: args?.history ?? [],
        images: args?.images ?? [],
        memory: args?.memory ?? '',
        model: 'mock',
      });
      return { ...result, context: usage };
    } catch {
      return result;
    }
  };
  return provider;
}

/**
 * 角色编排辅助（供 server/ai/orchestrator.js 使用）：从模型输出里取严格的 JSON，
 * mock 模式下用调用方给的脚本，离线也能跑通整条编排链。与 agent 工具循环无关。
 */
export function parseRoleJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? raw;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  for (const candidate of [fenced.slice(start, end + 1), fenced.slice(start)]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // 再试下一种截法
    }
  }
  return null;
}

export async function callRoleJson(config, { role, system, user, images = [], mock = null, signal = null }) {
  // 编排层会把用户的停止信号传进来；调用前与请求中都要能中断
  if (signal?.aborted) throw new Error('已停止生成');
  if (config.provider === 'mock') {
    if (typeof mock !== 'function') throw new Error(`mock 模式没有「${role}」角色的脚本`);
    return mock(role, { system, user });
  }
  const content = images.length
    ? [...images.map((image) => ({
      type: 'image_url',
      image_url: { url: typeof image === 'string' ? image : image?.dataUrl ?? '' },
    })), { type: 'text', text: String(user) }]
    : String(user);
  const messages = [
    { role: 'system', content: String(system) },
    { role: 'user', content },
  ];
  const payload = {
    model: config.model,
    messages,
    temperature: 0.2,
    ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}),
  };
  const data = await requestCompletion(config, payload, signal);
  if (signal?.aborted) throw new Error('已停止生成');
  const message = data?.choices?.[0]?.message;
  const text = typeof message?.content === 'string' && message.content.trim()
    ? message.content
    : message?.tool_calls?.[0]?.function?.arguments ?? '';
  const parsed = parseRoleJson(text);
  if (!parsed) throw new Error(`「${role}」角色没有返回可解析的 JSON：${String(text).slice(0, 200)}`);
  return parsed;
}

/**
 * 独立验收：与生成模型分开的一次调用。
 * 它只拿「用户原话 + 验收清单 + 当前截图 + 测量文字」，看不到生成过程，
 * 因此不会被「我刚才就是这么设计的」带偏。输出必须是严格 JSON。
 */
export async function verifyAcceptance(config, {
  goal, criteria, images = [], imageLabels = [], referenceImages = [], measureText = '', geometry, mock = null,
} = {}) {
  if (config.provider === 'mock') return mock?.() ?? { pass: true, failures: [], evidence: 'Mock 验收' };
  if (!criteria?.length) return { pass: false, failures: ['缺少验收清单'] };
  if (referenceImages.length && !images.length) return { pass: false, failures: ['需要当前版本的截图，才能与原始参考图核对'] };
  if (!images.length && !measureText && !geometry?.bounds?.length && !geometry?.queries?.length) {
    return { pass: false, failures: ['当前版本缺少可验收的几何或画面证据'] };
  }

  const refs = referenceImages.slice(0, 3);
  const shots = images.slice(0, 4 - refs.length);
  const pictures = [...refs, ...shots];
  const target = pictures.length ? await resolveVision(config) : null;
  const reviewer = target ? { ...config, ...target, reasoningEffort: target.inline ? config.reasoningEffort : '' } : config;
  const system = `你是独立建模验收员。用户较新的明确要求覆盖旧要求，其余约束仍有效。
逐项按实际证据判断。尺寸、孔数、间隙必须有足以支持的几何证据。外形匹配必须同时看清原始参考和当前截图。
未出现、遮挡或估计的内容用 insufficient。已知差异用 fail。不要把特征名称或计划当成几何结果。
若有明显缺失、无效几何或未覆盖的用户硬要求，在 omissions 中列出。
用 JSON 返回 {"checks":[{"id":1,"status":"pass|fail|insufficient","evidence":"实际数字或图片编号与观察"}],"omissions":[]}。
每个编号只能出现一次。`;
  const labels = [
    ...refs.map((_, i) => `图 ${i + 1}：原始参考图 ${i + 1}`),
    ...shots.map((_, i) => `图 ${refs.length + i + 1}：当前模型 ${String(imageLabels[i] || `视角 ${i + 1}`).slice(0, 100)}`),
  ];
  const result = await callRoleJson(reviewer, {
    role: 'verify',
    system,
    user: [
      '当前有效需求：', String(goal ?? '').slice(-14_000),
      '验收项：', ...criteria.map((item, index) => `${index + 1}. ${item}`),
      '当前版本的程序测量（世界坐标，米）：', geometry ? JSON.stringify(geometry).slice(0, 18_000) : '无',
      '补充测量回执：', measureText || '无',
      '图像清单：', ...labels,
    ].join('\n'),
    images: pictures,
  });
  const returned = Array.isArray(result.checks) ? result.checks : [];
  const checks = criteria.map((criterion, index) => {
    const matches = returned.filter((item) => item?.id === index + 1);
    const check = matches.length === 1 ? matches[0] : null;
    const evidence = typeof check?.evidence === 'string' ? check.evidence.trim().slice(0, 350) : '';
    const status = evidence && ['pass', 'fail', 'insufficient'].includes(check.status) ? check.status : 'insufficient';
    return { criterion, status, evidence: evidence || '验收模型未给出这项的有效证据' };
  });
  const omissions = Array.isArray(result.omissions)
    ? result.omissions.filter((item) => typeof item === 'string' && item.trim()).slice(0, 5).map((item) => item.slice(0, 350))
    : ['验收模型未确认清单覆盖需求'];
  const failures = [...checks.filter((check) => check.status !== 'pass').map(
    (check) => `${check.criterion}：${check.evidence}`,
  ), ...omissions];
  return { pass: failures.length === 0, failures, checks };
}

export { prepareImages as prepareRoleImages };

export function createProvider(config) {
  const provider = config.provider === 'mock' ? createMockProvider() : createOpenAiProvider(config);
  // Mock / 未来其它提供方没有流式实现时，用「阶段事件 + 一次性结果」包一层，
  // 保证前端只有一条代码路径（Mock 也有中间过程，UI 才能被真正测到）。
  if (typeof provider.planStream === 'function') return provider;
  return {
    ...provider,
    async planStream({ onEvent, ...args }) {
      onEvent?.({ type: 'status', text: '正在解析需求…' });
      await new Promise((resolve) => { setTimeout(resolve, 120); });
      onEvent?.({ type: 'status', text: '正在生成建模指令…' });
      const result = await provider.plan(args);
      onEvent?.({ type: 'plan', chars: JSON.stringify(result.ops ?? []).length });
      return result;
    },
  };
}


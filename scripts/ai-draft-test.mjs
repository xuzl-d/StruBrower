import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'strubrowser-ai-draft-'));
const criteria = ['板长 160 mm', '四个孔贯通'];
const assertions = [
  { type: 'bounds', size: [0.16, 0.1, 0.008], tolerance: 0.0001 },
  ...[-0.06, 0.06].flatMap((x) => [-0.032, 0.032].map(
    (y) => ({ type: 'ray', origin: [x, y, 0.025], direction: [0, 0, -1], hit: false }),
  )),
];
let verifiedAt;
let upstreamPlan;
const gateway = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/v1/models') {
    res.end(JSON.stringify({ data: [{ id: 'text-planner', input_modalities: ['text'] }] }));
    return;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const request = JSON.parse(raw);
  let message;
  if (req.url === '/vision/chat/completions') {
    verifiedAt = request;
    message = {
      content: JSON.stringify({
        checks: [
          { id: 1, status: 'pass', evidence: '外包盒 0.16 m' },
          { id: 2, status: 'pass', evidence: '四条测试射线穿过板体' },
        ],
        omissions: [],
      }),
    };
  } else {
    upstreamPlan = request;
    message = {
      tool_calls: [{
        id: 'make-plate',
        type: 'function',
        function: {
          name: 'apply_bim_ops',
          arguments: JSON.stringify({
            reply: '生成四孔板草稿', criteria,
            ops: [{ op: 'addSolid', name: '安装板', library: 'four-hole-mounting-plate' }],
          }),
        },
      }],
    };
  }
  res.end(JSON.stringify({ choices: [{ message }] }));
});
gateway.listen(0, '127.0.0.1');
await once(gateway, 'listening');

const reservation = http.createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));

const origin = `http://127.0.0.1:${port}`;
const upstream = `http://127.0.0.1:${gateway.address().port}`;
function startServer() {
  const child = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], {
    env: {
      ...process.env, PORT: String(port), HOST: '127.0.0.1', STRU_DATA_DIR: dir,
      STRU_DB: path.join(dir, 'test.db'), STRU_ALLOW_REGISTER: '1', STRU_AI_RATE_LIMIT: '100',
      STRU_AI_PROVIDER: 'openai', STRU_AI_MODEL: 'text-planner', STRU_AI_BASE_URL: upstream + '/v1', STRU_AI_API_KEY: 'test',
      STRU_AI_VISION_MODEL: 'vision-reviewer', STRU_AI_VISION_BASE_URL: upstream + '/vision', STRU_AI_VISION_API_KEY: 'test-vision',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { serverOutput += chunk; });
  child.stderr.on('data', (chunk) => { serverOutput += chunk; });

  return child;
}
let serverOutput = '';
let server = startServer();
let token;
async function api(route, body, expected = 200) {
  const response = await fetch(origin + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  assert.equal(response.status, expected, `${route}: ${payload.error ?? response.status}`);
  return payload;
}

try {
  const deadline = Date.now() + 12_000;
  for (;;) {
    try { await api('/api/health'); break; } catch (error) {
      if (Date.now() > deadline || server.exitCode !== null) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  token = (await api('/api/auth/register', { email: 'draft@example.com', name: 'Draft', password: 'test-12345' }, 201)).token;
  const document = {
    schemaVersion: 2, id: 'draft-project', name: '草稿回归', units: 'metric',
    levels: [{ id: 'level-1', name: '地面', elevation: 0 }],
    grids: [], types: [], materials: [], elements: [],
  };
  const { project } = await api('/api/projects', { id: document.id, name: document.name, document }, 201);
  const root = `/api/projects/${project.id}`;
  const { conversation } = await api(`${root}/ai/conversations`, {}, 201);
  const plan = await api(`${root}/ai/plan`, {
    message: '按最新要求制作四孔安装板', task: '之前是两孔，最新要求四孔', drafting: true, conversationId: conversation.id,
  });
  assert.equal(plan.baseRev, 1);
  assert.match(upstreamPlan.messages.at(-1).content, /最新要求四孔/);
  assert.equal(plan.calls[0].args.ops, undefined, '工具记录不重复携带原始写入指令');
  const saved = await api(`/api/ai/conversations/${conversation.id}`);
  assert.deepEqual(saved.conversation.messages.at(-1).criteria, criteria);
  assert.equal(saved.conversation.messages.at(-1).draft, true);

  const first = await api(`${root}/ai/draft`, {
    baseRev: plan.baseRev, ops: plan.ops, conversationId: conversation.id, messageId: plan.messageId,
  });
  server.kill('SIGTERM');
  await once(server, 'exit');
  server = startServer();
  const restartDeadline = Date.now() + 12000;
  for (;;) {
    try { await api('/api/health'); break; } catch (error) {
      if (Date.now() > restartDeadline || server.exitCode !== null) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  const { recovery } = await api(`/api/ai/conversations/${conversation.id}`);
  assert.equal(recovery.id, first.id);
  assert.deepEqual(recovery.document, first.document);
  assert.deepEqual(recovery.messageIds, [plan.messageId]);
  assert.equal(recovery.stale, false);
  await api(`${root}/ai/draft`, { baseRev: 1, ops: plan.ops, conversationId: conversation.id }, 409);
  const ref = { draftId: first.id, draftVersion: first.version };
  assert.equal((await api(`${root}/document`)).document.elements.length, 0);
  const plate = first.document.elements[0];
  await api(`${root}/ai/draft/commit`, ref, 409);
  const shot = (await api(`${root}/ai/draft/inspect`, { ...ref, views: [{ view: 'top' }] })).shots[0];
  assert.match(shot.dataUrl, /^data:image\/png/);
  const wrong = await api(`${root}/ai/tool`, {
    ...ref, name: 'geometry_query', args: { requests: [{ ...assertions[0], size: [0.18, 0.1, 0.008] }] },
  });
  assert.equal(JSON.parse(wrong.text).checks[0].pass, false);
  const rejected = await api(`${root}/ai/verify`, { ...ref, goal: '四孔安装板', criteria });
  assert.equal(rejected.pass, false);
  assert.equal(verifiedAt, undefined, '几何断言失败直接拒绝');

  const next = await api(`${root}/ai/draft`, {
    ...ref, baseRev: 1, ops: [{ op: 'updateElement', target: plate.id, color: '#246789' }],
  });
  assert.equal(next.document.elements[0].id, plate.id, '草稿续改保留构件 ID');
  await api(`${root}/ai/draft/inspect`, { ...ref, views: [{ view: 'top' }] }, 409);
  const latest = { draftId: next.id, draftVersion: next.version };
  const tree = await api(`${root}/ai/tool`, {
    ...latest, name: 'inspect_tree', args: { type: 'feature', target: plate.id, feature: 'plate' },
  });
  assert.match(tree.text, /"width":0\.16/);
  const actual = await api(`${root}/ai/tool`, {
    ...latest, name: 'geometry_query', args: { requests: assertions.map((value) => ({ ...value, target: plate.id })) },
  });
  assert.ok(JSON.parse(actual.text).checks.every((check) => check.pass));
  const blocked = await api(`${root}/ai/verify`, { ...latest, goal: '四孔安装板', criteria, referenceImages: [shot.dataUrl] });
  assert.equal(blocked.pass, false, '修改后的草稿需重新取图');
  const candidate = (await api(`${root}/ai/draft/inspect`, { ...latest, views: [{ view: 'top' }] })).shots[0];
  const verdict = await api(`${root}/ai/verify`, {
    ...latest, goal: '四孔安装板', criteria, referenceImages: [shot.dataUrl],
  });
  assert.equal(verdict.pass, true, JSON.stringify(verdict));
  assert.equal(verifiedAt.model, 'vision-reviewer');
  const evidence = verifiedAt.messages.at(-1).content;
  assert.equal(evidence[0].image_url.url, shot.dataUrl);
  assert.equal(evidence[1].image_url.url, candidate.dataUrl);
  assert.match(evidence[2].text, /原始参考图.+\n.*当前模型 俯视/);
  assert.equal((await api(`${root}/document`)).rev, 1);

  const parallel = await api(`${root}/ai/draft`, { baseRev: 1, ops: plan.ops });
  const commit = await api(`${root}/ai/draft/commit`, latest);
  assert.equal(commit.rev, 2);
  assert.equal((await api(`/api/ai/conversations/${conversation.id}`)).recovery, undefined);
  assert.equal(commit.document.elements.length, 1);
  await api(`${root}/ai/draft/inspect`, { draftId: parallel.id, draftVersion: 1, views: [{ view: 'iso' }] }, 409);
  console.log('✓ 草稿、续改、几何断言、独立视觉验收和版本冲突测试通过');
} catch (error) {
  console.error(serverOutput);
  throw error;
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    server.kill('SIGTERM');
    await once(server, 'exit');
  }
  await new Promise((resolve) => gateway.close(resolve));
  await rm(dir, { recursive: true, force: true });
}

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

// 只验证上下游协议，永远不把这组结果计入模型准确率。
function fixture() {
  return http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'fixture', input_modalities: ['text', 'image'] }] }));
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { messages } = JSON.parse(raw);
    const content = messages.at(-1).content;
    const text = typeof content === 'string' ? content : content.find((c) => c.type === 'text').text;
    let message;
    if (messages[0].content.includes('独立建模验收员')) {
      const shots = content.filter((c) => c.type === 'image_url');
      const checks = [{ id: 1, status: shots.length ? 'pass' : 'fail', evidence: '本地协议测试收到截图' }];
      if (text.includes('2. 整体轮廓')) checks.push({
        id: 2, status: shots.length >= 2 && text.includes('原始参考图 1') ? 'pass' : 'fail', evidence: '本地协议测试收到原图与草稿截图',
      });
      message = { content: JSON.stringify({ checks, omissions: [] }) };
    } else {
      const edit = text.includes('修改已有');
      const done = text.includes('[自检第');
      const op = edit ? { op: 'setDimensions', target: '足球', values: { 'f1.radius': 0.14 } }
        : { op: 'addSolid', name: '足球', features: [{ id: 'ball', shape: 'ballPanels', radius: 0.12, layout: 'classic', seam: 0.0024 }] };
      message = { tool_calls: [{ id: 'test', type: 'function', function: {
        name: 'apply_bim_ops', arguments: JSON.stringify({ reply: '本地协议测试', criteria: ['足球直径'], done, ops: done ? [] : [op] }),
      } }] };
    }
    res.end(JSON.stringify({ choices: [{ message }] }));
  });
}

export async function evaluationServer(live) {
  const dir = await mkdtemp(path.join(tmpdir(), 'stru-eval-'));
  const gateway = live ? null : fixture();
  let child;
  async function close() {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit');
    }
    if (gateway?.listening) await new Promise((resolve) => gateway.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
  try {
    const reservation = http.createServer();
    const port = await listen(reservation);
    await new Promise((resolve) => reservation.close(resolve));
    const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), STRU_DATA_DIR: dir,
      STRU_DB: path.join(dir, 'evaluation.db'), STRU_SECRET: randomUUID(), STRU_ALLOW_REGISTER: '1',
      STRU_AI_PROVIDER: 'openai', STRU_AI_RATE_LIMIT: '1200', STRU_DRAFT_RATE_LIMIT: '1200' };
    if (gateway) Object.assign(env, { STRU_AI_BASE_URL: `http://127.0.0.1:${await listen(gateway)}/v1`,
      STRU_AI_MODEL: 'fixture', STRU_AI_API_KEY: 'fixture', STRU_AI_VISION_MODEL: '', STRU_AI_IMAGE_MODEL: '' });
    child = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], { env, stdio: 'ignore' });
    let token;
    async function api(route, body) {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, {
        method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? String(response.status));
      return data;
    }
    const deadline = Date.now() + 15000;
    for (;;) {
      try { await api('/api/health'); break; } catch (err) {
        if (Date.now() > deadline || child.exitCode !== null) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    token = (await api('/api/auth/register', { name: 'Evaluation', email: 'eval@example.com', password: randomUUID() })).token;
    return { api, close };
  } catch (error) {
    await close();
    throw error;
  }
}

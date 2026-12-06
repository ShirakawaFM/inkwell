/**
 * 墨池 · 本地服务
 * ---------------------------------------------------------------
 * 零 npm 依赖，只用 Node 内置模块。职责：
 *   1. 托管前端静态文件
 *   2. 自动发现本机 magpie 网关，列出真实可用模型
 *   3. 解析上传的资料（PDF / TXT / MD / 图片）
 *   4. 调大模型生成课件结构（SSE 流式进度）
 *   5. 流式讲解、批注问答、图片识题
 *
 * 启动：node server.mjs   （或双击 启动.bat）
 * 默认地址：http://127.0.0.1:5173
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { extractPdfText } from './lib/pdf.mjs';
import embedMod from './lib/embed.cjs';

// 开发时跑 ESM（没有 require / __dirname），打包后是 CJS（两者都有）
const HERE = (() => {
  try {
    if (typeof __dirname === 'string' && __dirname) return __dirname;
  } catch { /* ESM 里没有这个变量 */ }
  try { return path.dirname(fileURLToPath(import.meta.url)); }
  catch { return process.cwd(); }
})();

const nodeRequire = (() => {
  try {
    if (typeof require === 'function') return require;
  } catch { /* ESM 里没有 require */ }
  return createRequire(path.join(HERE, 'server.mjs'));
})();

/** 是否运行在打包后的 exe 里（Node SEA 或 pkg） */
let isSeaFlag = false;
try {
  const sea = nodeRequire('node:sea');
  isSeaFlag = typeof sea.isSea === 'function' ? sea.isSea() : false;
} catch { isSeaFlag = false; }
const PACKED = isSeaFlag || !!process.pkg;
/** 跑在 Electron 主进程里 */
const IN_ELECTRON = !!process.versions.electron;

// 打包后 exe 所在目录才是可写的工作目录
const APP_DIR = PACKED ? path.dirname(process.execPath) : HERE;
const PUBLIC_DIR = path.join(HERE, 'public');
let DATA_DIR = path.join(APP_DIR, 'data');
const PORT = Number(process.env.PORT || 5173);
const HOST = '127.0.0.1';
const MAX_UPLOAD = 40 * 1024 * 1024; // 40MB

// 打包后没有独立的 public 目录，必须用内嵌资源
const USE_EMBED = PACKED || IN_ELECTRON || !!process.env.INKWELL_EMBED;

// 打包时会把前端三个文件内嵌成常量；开发模式不用它，仍然读磁盘
const EMBED = (embedMod && embedMod.FILES) ? embedMod.FILES : null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/* ================================================================== *
 * magpie 网关发现
 * ================================================================== */

function discoverUpstream() {
  if (process.env.MAGPIE) return String(process.env.MAGPIE).replace(/\/+$/, '');
  const candidates = [
    path.join(os.homedir(), '.config', 'magpie', 'gateway.json'),
    path.join(process.env.XDG_CONFIG_HOME || '', 'magpie', 'gateway.json'),
  ].filter(p => p && p.length > 20);
  for (const f of candidates) {
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j && j.addr) return 'http://' + String(j.addr).replace(/^https?:\/\//, '');
    } catch { /* 没装或没跑过 */ }
  }
  return 'http://127.0.0.1:3425';
}

let UPSTREAM = discoverUpstream();
const KEY = process.env.MAGPIE_KEY || 'magpie-zhixue';

function authHeaders(extra = {}) {
  return { Authorization: 'Bearer ' + KEY, ...extra };
}

/** 探测 magpie：返回连通性 + 模型清单 */
async function probeMagpie() {
  // 配置可能变（用户重开了 magpie），每次探测前重新读一次
  UPSTREAM = discoverUpstream();
  const result = {
    ok: false,
    upstream: UPSTREAM,
    version: null,
    models: [],
    error: null,
    hint: null,
  };

  try {
    const helloRes = await fetch(UPSTREAM + '/api/hello', {
      signal: AbortSignal.timeout(3000),
    });
    if (!helloRes.ok) throw new Error('hello ' + helloRes.status);
    const hello = await helloRes.json();
    if (!hello || hello.name !== 'magpie') {
      throw new Error('上游不是 magpie');
    }
    result.version = hello.version || null;

    const mRes = await fetch(UPSTREAM + '/v1/models', {
      headers: authHeaders(),
      signal: AbortSignal.timeout(5000),
    });
    if (!mRes.ok) throw new Error('models ' + mRes.status);
    const mJson = await mRes.json();
    const list = Array.isArray(mJson && mJson.data) ? mJson.data : [];

    result.models = list.map(m => ({
      id: m.id,
      owner: m.owned_by || '',
      // 路由组（group/xxx、auto/xxx）里含不可用上游，容易 502，前端要区别对待
      isGroup: /^(group|auto)\//.test(m.id),
      vision: /vision|vl|multimodal/i.test(m.id),
    }));
    result.ok = result.models.length > 0;
    if (!result.ok) result.hint = 'magpie 已连通，但没有返回任何模型';
  } catch (err) {
    const msg = String((err && err.message) || err);
    result.error = msg;
    if (/timeout|aborted/i.test(msg)) {
      result.hint = 'magpie 没有响应。请确认它正在运行（magpie serve）。';
    } else if (/ECONNREFUSED|fetch failed/i.test(msg)) {
      result.hint = '连不上 ' + UPSTREAM + '。请先启动 magpie。';
    } else {
      result.hint = '探测失败：' + msg;
    }
  }
  return result;
}

/* ================================================================== *
 * 外部模型服务（任何 OpenAI 兼容接口）
 * ================================================================== */

let PROVIDERS = [];

function providersFile() {
  return path.join(DATA_DIR, 'providers.json');
}

async function loadProviders() {
  try {
    const raw = await fsp.readFile(providersFile(), 'utf8');
    const j = JSON.parse(raw);
    PROVIDERS = Array.isArray(j.providers)
      ? j.providers.filter(p => p && p.id && p.baseUrl)
      : [];
  } catch { PROVIDERS = []; }
}

async function saveProviders() {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    await fsp.writeFile(providersFile(), JSON.stringify({ providers: PROVIDERS }, null, 2), 'utf8');
    return true;
  } catch { return false; }
}

/** 拼接口地址，兼容 baseUrl 带不带 /v1 两种写法 */
function joinEndpoint(baseUrl, suffix) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!b) return suffix;
  if (/\/v\d+$/.test(b)) return b + suffix;
  return b + '/v1' + suffix;
}

/**
 * 根据 model id 决定请求发到哪里。
 * 自定义服务用 "providerId:modelName" 的形式，例如 deepseek:deepseek-chat。
 */
function resolveModel(model) {
  const raw = String(model || '');
  const i = raw.indexOf(':');
  if (i > 0) {
    const pid = raw.slice(0, i);
    const p = PROVIDERS.find(x => x.id === pid);
    if (p) {
      return {
        baseUrl: p.baseUrl,
        apiKey: p.apiKey || '',
        model: raw.slice(i + 1),
        kind: 'custom',
        provider: p.name || pid,
      };
    }
  }
  return { baseUrl: UPSTREAM, apiKey: KEY, model: raw, kind: 'magpie', provider: 'magpie' };
}

/** 从各家略有差异的 /models 响应里把模型名捞出来 */
function pickModels(list) {
  if (!list) return [];
  const norm = (x) => (typeof x === 'string' ? x : (x && (x.id || x.name)) || '');
  if (Array.isArray(list.data)) return list.data.map(norm).filter(Boolean);
  if (Array.isArray(list.models)) return list.models.map(norm).filter(Boolean);
  if (Array.isArray(list)) return list.map(norm).filter(Boolean);
  return [];
}

/** 测试一个外部服务：拉一次模型列表就算连通 */
async function probeProvider({ baseUrl, apiKey }) {
  const url = joinEndpoint(baseUrl, '/models');
  try {
    const r = await fetch(url, {
      headers: apiKey ? { Authorization: 'Bearer ' + apiKey } : {},
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      let hint = '';
      if (r.status === 401 || r.status === 403) hint = '密钥可能不对，或者没有这个接口的权限';
      else if (r.status === 404) hint = '地址看起来不对，检查 Base URL 是否要带 /v1';
      else if (r.status === 429) hint = '请求太频繁或额度不足';
      return { ok: false, status: r.status, error: 'HTTP ' + r.status, detail: t.slice(0, 300), hint, url };
    }
    const j = await r.json().catch(() => null);
    const models = pickModels(j);
    return { ok: true, models, url, count: models.length };
  } catch (err) {
    const msg = String((err && err.message) || err);
    return {
      ok: false,
      error: msg,
      hint: /timeout|aborted/i.test(msg) ? '连不上，检查网络或地址' : undefined,
      url,
    };
  }
}

/* ================================================================== *
 * 大模型调用
 * ================================================================== */

/**
 * 调 chat/completions，流式读取。
 * onDelta(text) 收到的是 content 增量 —— 刻意丢弃 reasoning_content，
 * 否则模型的思维链会混进讲解正文。
 */
async function chatStream({ model, messages, temperature = 0.6, maxTokens, signal, onDelta, collect = false }) {
  const target = resolveModel(model);
  const body = {
    model: target.model,
    messages,
    stream: true,
    temperature,
  };
  if (maxTokens) body.max_tokens = maxTokens;

  const res = await fetch(joinEndpoint(target.baseUrl, '/chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(target.apiKey ? { Authorization: 'Bearer ' + target.apiKey } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(target.provider + ' 返回 ' + res.status + '：' + text.slice(0, 300));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let full = '';
  let usage = null;
  let finishReason = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });

    // SSE：按行切，兼容 \r\n
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let json;
      try { json = JSON.parse(payload); } catch { continue; }
      if (json.usage) usage = json.usage;
      const ch = json.choices && json.choices[0];
      if (!ch) continue;
      if (ch.finish_reason) finishReason = ch.finish_reason;
      const d = ch.delta || {};
      if (d.content) {
        full += d.content;
        if (onDelta) onDelta(d.content);
      }
    }
  }

  return { text: full, usage, finishReason };
}

/** 非流式调用，适合结构化输出 */
async function chatOnce({ model, messages, temperature = 0.4, maxTokens, signal }) {
  const target = resolveModel(model);
  const body = { model: target.model, messages, stream: false, temperature };
  if (maxTokens) body.max_tokens = maxTokens;
  const res = await fetch(joinEndpoint(target.baseUrl, '/chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(target.apiKey ? { Authorization: 'Bearer ' + target.apiKey } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(target.provider + ' 返回 ' + res.status + '：' + t.slice(0, 300));
  }
  const j = await res.json();
  const msg = j.choices && j.choices[0] && j.choices[0].message;
  return { text: (msg && msg.content) || '', usage: j.usage || null };
}

/* ================================================================== *
 * JSON 稳健解析（模型输出常带 ```json 包裹或前后废话）
 * ================================================================== */

function parseJsonLoose(raw) {
  if (!raw) return null;
  let s = String(raw).trim();

  // 去掉 ```json ... ``` 包裹
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1].trim();

  const tryParse = (t) => {
    try { return JSON.parse(t); } catch { /* 继续 */ }
    try { return JSON.parse(t.replace(/,\s*([}\]])/g, '$1')); } catch { /* 继续 */ }
    return null;
  };

  const direct = tryParse(s);
  if (direct) return direct;

  const a = s.indexOf('{');
  if (a < 0) return null;
  let seg = s.slice(a);

  /**
   * 把被截断的 JSON 补成合法结构：
   * 1) 补上未闭合的字符串引号
   * 2) 按真实的括号栈补齐（} 和 ] 要对应，不能一律加 }）
   * 3) 仍不合法，就砍掉最后一个成员再试
   */
  const repair = (input) => {
    let body = input;
    // 去掉明显不完整的尾部分片：以逗号结尾、或键后面没有值
    for (let attempt = 0; attempt < 24; attempt++) {
      let t = body;

      // 重新扫描括号栈与字符串状态
      const stack = [];
      let inStr = false, esc = false;
      for (const ch of t) {
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{') stack.push('}');
        else if (ch === '[') stack.push(']');
        else if (ch === '}' || ch === ']') stack.pop();
      }

      if (inStr) t += '"';
      // 去掉悬空的逗号
      t = t.replace(/,\s*$/, '');
      // 去掉「键没有值」的悬空片段，例如 `"kind":`
      t = t.replace(/"\s*:\s*$/, '""');
      // 补闭合
      while (stack.length) t += stack.pop();

      const ok = tryParse(t);
      if (ok) return ok;

      // 砍掉最后一个成员：找到最后一个逗号或键边界
      const cut = Math.max(t.lastIndexOf(',', t.length - 2), -1);
      if (cut < 0) break;
      body = body.slice(0, cut);
    }
    return null;
  };

  return repair(seg);
}

/* ================================================================== *
 * 提示词
 * ================================================================== */

const SYSTEM_COURSEWARE = `你是一位资深学科教研员，擅长把教材内容拆解成适合课堂演示的课件。

你的输出必须是严格合法的 JSON，不要输出任何 JSON 之外的解释文字，不要用 Markdown 代码块包裹。

JSON 结构：
{
  "title": "整份课件的标题",
  "subject": "学科",
  "grade": "学段或年级",
  "summary": "一句话说明这份课件讲什么",
  "pages": [ 每一页按下表的 kind 选用对应字段 ]
}

七种页面类型，各有各的用途和字段：

1. kind="cover"（封面）
   { "kind":"cover", "title":"课件主标题", "lead":"一句副标题" }

2. kind="definition"（定义一个东西、陈述一条定理）
   { "kind":"definition", "title":"...", "statement":"一句完整的定义或定理陈述，40 到 70 字",
     "keywords":["要强调的词1","词2"] }
   keywords 是 statement 里需要突出的 1 到 3 个词，必须原样出现在 statement 中。

3. kind="concept"（把一个概念的几个侧面讲清楚）
   { "kind":"concept", "title":"...", "lead":"可选一句导语",
     "points":[{"text":"不超过 30 字","formula":"可选"}] }
   points 2 到 3 条。

4. kind="formula"（围绕一个关键公式展开）
   { "kind":"formula", "title":"...", "formula":"核心公式",
     "points":[{"text":"这个公式里每一项是什么意思"}], "note":"可选" }
   points 2 到 3 条，解释公式本身。

5. kind="example"（一道题的分步解答）
   { "kind":"example", "title":"...", "question":"题干，可以是完整的一句话或式子",
     "steps":[{"text":"第几步做什么","formula":"可选"}], "answer":"最终结论" }
   steps 2 到 4 步。

6. kind="compare"（两种情况放在一起对比，例如 a>0 与 a<0、两种解法、易混概念）
   { "kind":"compare", "title":"...",
     "left":{"title":"左边这种情况","points":[{"text":"...","formula":"可选"}]},
     "right":{"title":"右边这种情况","points":[{"text":"...","formula":"可选"}]} }
   两侧各 2 到 3 条。

7. kind="summary"（收束回顾）
   { "kind":"summary", "title":"...", "points":[{"text":"一句话回顾","formula":"可选"}] }
   points 3 到 4 条。

硬性要求：
1. pages 数量以用户要求为准，尽量贴合（允许上下浮动 1 页）。第一页必须是 cover，最后一页必须是 summary。
2. 中间各页按教学逻辑挑选 kind，必须混合使用：如果资料里有公式推导就安排 formula，有例题就安排 example，有易混或并列的情况就安排 compare，有明确的定义就安排 definition。
   绝对不要连续三页都用同一种 kind，也不要全部都用 concept。
3. 每一页只填它那种 kind 需要的字段，用不到的字段直接省略，不要留空字符串。
4. 文字要具体。points 每条不超过 30 个字，必须是可以独立读懂的一句话，不要写「这一页主要讲了」这类空话。
5. formula 只能使用这一套 LaTeX 子集：
   \\frac{a}{b}、\\sqrt{x}、^上标、_下标、\\times \\cdot \\pm \\le \\ge \\ne \\approx \\Delta \\alpha \\beta \\theta \\pi \\Rightarrow \\to
   数字和变量直接写，例如 y=ax^2+bx+c、x=-\\frac{b}{2a}、\\Delta=b^2-4ac
   不要使用 \\begin、\\left、\\right、\\text、矩阵、多行公式。
   只要涉及公式、定律表达式或数值关系，就必须写进 formula，不能留空。理科内容几乎每页都应该有 formula。
6. 内容必须来自我给你的资料，不要自行编造资料里没有的知识点。
7. 语言是简体中文。不要使用 emoji。不要使用感叹号。`;

const SYSTEM_TEACH = `你是一位擅长一对一辅导的老师，正在带学生逐页学习课件。

输出必须是严格合法的 JSON，不要任何额外文字，不要 Markdown 代码块。

JSON 结构：
{
  "beats": [
    { "k": "P", "t": "本页要点的一句话概括" },
    { "k": "E", "t": "解释这个要点，说清为什么" },
    { "k": "B", "t": "回到基础：先问一个检验前置知识的问题，再给答案" },
    { "k": "C", "t": "需要圈出的关键概念名称，不超过 8 字" },
    { "k": "Y", "t": "思考路径：遇到这类题第一时间该看什么、第二时间该做什么" }
  ]
}

节拍含义：
- P 要点：一句话点出这页在讲什么。
- E 解释：把要点讲透，可以用公式，长度 40 到 90 字。
- B 回到基础：只在难点页出现，先设问再回答，长度 40 到 80 字。
- C 圈概念：给出一个必须记住的核心名词。
- Y 思考路径：给出可复用的解题或理解顺序，长度 40 到 80 字。

要求：
1. beats 是 4 条或 5 条。第一条必须是 P，最后一条必须是 Y；中间必须同时包含 E 和 C，难点页再加上 B。
   封面页和内容少的页面也要按这个结构讲完，不能缩水成两条。
2. 每句话都要具体，不要写「这一页主要讲解了……」这类空话。
3. 语言是简体中文。不要 emoji。不要感叹号。`;

const SYSTEM_ASK = `你是一位正在旁边看学生作业的老师。学生用鼠标在课件上圈了一处并提问。
请针对他圈的位置和问题，给出简短、直接的回答。

要求：
1. 只回答被问到的那个点，不要展开成完整课堂。
2. 长度 60 到 160 字。
3. 需要时用公式，公式用行内 LaTeX 子集：^ _ \\frac{}{} \\sqrt{} \\Delta \\times \\cdot。
4. 语言是简体中文。不要 emoji。不要感叹号。
5. 如果学生圈的位置看不出来在问什么，就直接说清楚你没看懂那一处，并请他用文字补一句。`;

/* ================================================================== *
 * HTTP 工具
 * ================================================================== */

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sseOpen(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(':ok\n\n');
  return {
    send(event, data) {
      if (res.writableEnded) return;
      res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    },
    ping() {
      if (!res.writableEnded) res.write(': ping\n\n');
    },
    close() {
      if (!res.writableEnded) res.end();
    },
  };
}

function readBody(req, limit = MAX_UPLOAD) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体超过 ' + Math.round(limit / 1024 / 1024) + 'MB 上限'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); }
  catch { throw new Error('请求体不是合法 JSON'); }
}

/* ================================================================== *
 * 资料解析
 * ================================================================== */

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.srt']);

async function handleMaterial(req, res) {
  const body = await readJson(req);
  const name = String(body.name || 'material');
  const mime = String(body.mime || '');
  const b64 = String(body.data || '');

  if (!b64) return sendJson(res, 400, { ok: false, error: '没有收到文件内容' });

  let buf;
  try { buf = Buffer.from(b64, 'base64'); }
  catch { return sendJson(res, 400, { ok: false, error: '文件内容不是合法 base64' }); }

  const ext = path.extname(name).toLowerCase();

  // ---- 图片：不在服务端做 OCR，交给视觉模型 ----
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) {
    return sendJson(res, 200, {
      ok: true,
      kind: 'image',
      name,
      mime: mime || 'image/png',
      bytes: buf.length,
      // 前端原样持有 dataURL，识题时直接传给视觉模型
      text: '',
      chars: 0,
      note: '图片已接收，识题时交给视觉模型',
    });
  }

  // ---- PDF ----
  if (ext === '.pdf' || mime === 'application/pdf') {
    let r;
    try { r = extractPdfText(buf); }
    catch (err) {
      return sendJson(res, 200, {
        ok: false, kind: 'pdf', name,
        error: 'PDF 解析失败：' + String(err.message || err),
        hint: '可以试着把 PDF 用其他工具另存为文本，或直接粘贴文字。',
      });
    }

    if (r.encrypted) {
      return sendJson(res, 200, {
        ok: false, kind: 'pdf', name, pages: r.pages,
        error: '这个 PDF 有加密保护，读不了正文。',
        hint: '请先用阅读器去掉密码，或改用文字粘贴。',
      });
    }
    if (!r.hasTextLayer) {
      return sendJson(res, 200, {
        ok: false, kind: 'pdf', name, pages: r.pages,
        error: '这个 PDF 没有文本层，正文是图片（扫描件）。',
        hint: '把需要的页面截图后按图片上传，识题会走视觉模型。',
      });
    }

    return sendJson(res, 200, {
      ok: true, kind: 'pdf', name,
      pages: r.pages,
      chars: r.chars,
      text: r.text,
      bytes: buf.length,
      truncated: r.chars > 24000,
      // 太长的资料截断，避免撑爆上下文
      excerpt: r.chars > 24000 ? r.text.slice(0, 24000) : r.text,
    });
  }

  // ---- 纯文本类 ----
  if (TEXT_EXT.has(ext) || mime.startsWith('text/')) {
    let text = buf.toString('utf8');
    // 去掉 BOM
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    // 若是 UTF-8 解出大量替换字符，退回 GBK 近似处理（记事本里的老文件常见）
    const bad = (text.match(/\uFFFD/g) || []).length;
    if (bad > text.length * 0.02) {
      try { text = new TextDecoder('gbk').decode(buf); } catch { /* 保持 utf8 */ }
    }
    return sendJson(res, 200, {
      ok: text.trim().length > 0,
      kind: 'text', name,
      chars: text.length,
      text,
      bytes: buf.length,
      truncated: text.length > 24000,
      excerpt: text.length > 24000 ? text.slice(0, 24000) : text,
      error: text.trim().length ? undefined : '文件里没有可用文字',
    });
  }

  // ---- 其他：当纯文本硬读一次 ----
  const guess = buf.toString('utf8');
  const printable = (guess.match(/[\u4e00-\u9fa5\u0020-\u007e\n]/g) || []).length;
  if (guess.length && printable / guess.length > 0.7) {
    return sendJson(res, 200, {
      ok: true, kind: 'text', name,
      chars: guess.length, text: guess, bytes: buf.length,
      truncated: guess.length > 24000,
      excerpt: guess.length > 24000 ? guess.slice(0, 24000) : guess,
    });
  }

  return sendJson(res, 200, {
    ok: false, kind: 'unknown', name,
    error: '暂不支持这种文件格式：' + (ext || mime || '未知'),
    hint: '目前支持 PDF、TXT、Markdown 和图片。',
  });
}

/* ================================================================== *
 * 课件生成
 * ================================================================== */

async function handleCourseware(req, res) {
  const body = await readJson(req);
  const model = body.model;
  const material = String(body.material || '').trim();
  const want = Math.max(3, Math.min(24, Number(body.pages) || 8));
  const subject = String(body.subject || '').trim();
  const focus = String(body.focus || '').trim();

  if (!model) return sendJson(res, 400, { ok: false, error: '没有指定模型' });
  if (material.length < 30) {
    return sendJson(res, 400, { ok: false, error: '资料内容太少，至少需要 30 个字' });
  }

  const sse = sseOpen(res);
  const abort = new AbortController();
  req.on('close', () => abort.abort());

  const keepAlive = setInterval(() => sse.ping(), 10000);

  try {
    sse.send('stage', { stage: 'prepare', label: '整理资料' });

    const userMsg = [
      subject ? '学科：' + subject : '',
      focus ? '本次重点：' + focus : '',
      '目标页数：' + want + ' 页（pages 数组就输出 ' + want + ' 个元素，不要少也不要多）',
      '',
      '资料正文如下：',
      '-----',
      material.slice(0, 20000),
      '-----',
      '',
      '请按系统要求输出 JSON。',
    ].filter(Boolean).join('\n');

    sse.send('stage', { stage: 'generate', label: '生成课件结构' });

    let chars = 0;
    const { text, usage, finishReason } = await chatStream({
      model,
      messages: [
        { role: 'system', content: SYSTEM_COURSEWARE },
        { role: 'user', content: userMsg },
      ],
      temperature: 0.55,
      maxTokens: 12000,
      signal: abort.signal,
      onDelta: (d) => {
        chars += d.length;
        sse.send('token', { n: chars });
      },
    });

    sse.send('stage', { stage: 'parse', label: '校验结构' });

    const parsed = parseJsonLoose(text);
    if (!parsed || !Array.isArray(parsed.pages) || parsed.pages.length === 0) {
      const truncated = finishReason === 'length';
      sse.send('error', {
        error: truncated ? '模型的输出被长度上限截断，课件结构不完整' : '模型没有给出可用的课件结构',
        detail: text.slice(0, 600),
        finishReason: finishReason || null,
        hint: truncated
          ? '要么减少目标页数，要么换一个不需要长篇推理的模型再试。'
          : '可以换一个模型再试一次。',
      });
      sse.close();
      return;
    }

    // ---- 归一化与校验 ----
    const normPoints = (arr, max) => (Array.isArray(arr) ? arr : [])
      .filter(x => x && (typeof x === 'string' || typeof x.text === 'string'))
      .map(x => typeof x === 'string'
        ? { text: String(x).slice(0, 80), formula: '' }
        : { text: String(x.text).slice(0, 80), formula: String(x.formula || '').slice(0, 160) })
      .filter(x => x.text.trim())
      .slice(0, max);

    const KINDS = ['cover', 'definition', 'concept', 'formula', 'example', 'compare', 'summary'];

    const pages = [];
    for (const [i, p] of parsed.pages.entries()) {
      if (!p || typeof p !== 'object') continue;

      let kind = KINDS.includes(p.kind) ? p.kind : 'concept';

      const page = {
        idx: pages.length,
        kind,
        title: String(p.title || ('第 ' + (i + 1) + ' 页')).slice(0, 40),
        lead: String(p.lead || '').slice(0, 120),
        note: String(p.note || '').slice(0, 120),
        points: normPoints(p.points, 4),
        statement: String(p.statement || '').slice(0, 260),
        keywords: Array.isArray(p.keywords)
          ? p.keywords.map(k => String(k).slice(0, 24)).filter(Boolean).slice(0, 3)
          : [],
        formula: String(p.formula || '').slice(0, 240),
        question: String(p.question || '').slice(0, 300),
        steps: normPoints(p.steps, 5),
        answer: String(p.answer || '').slice(0, 140),
        left: null,
        right: null,
      };

      const side = (s) => {
        if (!s || typeof s !== 'object') return null;
        const pts = normPoints(s.points, 4);
        const t = String(s.title || '').slice(0, 30);
        if (!pts.length && !t) return null;
        return { title: t, points: pts };
      };
      page.left = side(p.left);
      page.right = side(p.right);

      // 关键字段缺失就降级成 concept，别让页面空着
      if (kind === 'definition' && !page.statement) {
        kind = page.points.length || page.formula ? 'concept' : 'concept';
      }
      if (kind === 'example' && !page.steps.length) {
        kind = page.question || page.points.length ? 'concept' : 'concept';
      }
      if (kind === 'compare' && (!page.left || !page.right)) {
        kind = 'concept';
      }
      if (kind === 'formula' && !page.formula) {
        kind = 'concept';
      }

      // concept / summary 至少要有点东西，否则把别的字段翻过来
      if ((kind === 'concept' || kind === 'summary') && !page.points.length) {
        if (page.statement) page.points = [{ text: page.statement.slice(0, 76), formula: page.formula }];
        else if (page.question) page.points = [{ text: page.question.slice(0, 76), formula: '' }];
      }
      if ((kind === 'concept' || kind === 'summary') && !page.points.length) {
        // 实在没有任何内容，这一页就不要了
        continue;
      }

      page.kind = kind;
      pages.push(page);
    }

    if (!pages.length) {
      sse.send('error', { error: '课件结构里没有有效页面', hint: '换一个模型再试。' });
      sse.close();
      return;
    }

    // 封面与总结页兜底
    if (pages[0].kind !== 'cover') pages[0].kind = 'cover';
    if (pages.length > 2 && pages[pages.length - 1].kind !== 'summary') {
      pages[pages.length - 1].kind = 'summary';
    }

    const deck = {
      title: String(parsed.title || '未命名课件').slice(0, 60),
      subject: String(parsed.subject || subject || '').slice(0, 20),
      grade: String(parsed.grade || '').slice(0, 20),
      summary: String(parsed.summary || '').slice(0, 160),
      pages,
      model,
      usage,
      createdAt: Date.now(),
    };

    // 落盘，便于用户回看
    try {
      await fsp.mkdir(DATA_DIR, { recursive: true });
      const id = 'deck-' + Date.now().toString(36);
      await fsp.writeFile(
        path.join(DATA_DIR, id + '.json'),
        JSON.stringify({ id, deck, material: material.slice(0, 20000) }, null, 2),
        'utf8'
      );
      deck.id = id;
    } catch { /* 落盘失败不影响使用 */ }

    sse.send('stage', { stage: 'done', label: '完成' });
    sse.send('deck', { deck });
    sse.close();
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (!/aborted|abort/i.test(msg)) {
      sse.send('error', { error: msg });
    }
    sse.close();
  } finally {
    clearInterval(keepAlive);
  }
}

/* ================================================================== *
 * 逐页讲解
 * ================================================================== */

async function handleTeach(req, res) {
  const body = await readJson(req);
  const model = body.model;
  const deck = body.deck;
  const pageIdx = Number(body.page || 0);

  if (!model) return sendJson(res, 400, { ok: false, error: '没有指定模型' });
  if (!deck || !Array.isArray(deck.pages)) {
    return sendJson(res, 400, { ok: false, error: '缺少课件数据' });
  }
  const page = deck.pages[pageIdx];
  if (!page) return sendJson(res, 400, { ok: false, error: '页码超出范围' });

  const sse = sseOpen(res);
  const abort = new AbortController();
  req.on('close', () => abort.abort());
  const keepAlive = setInterval(() => sse.ping(), 10000);

  try {
    sse.send('stage', { stage: 'teach', label: '准备讲解' });

    let chars = 0;
    const buildCtx = (strict) => {
      const base = [
        '课件标题：' + deck.title,
        '当前是第 ' + (pageIdx + 1) + ' 页，共 ' + deck.pages.length + ' 页。',
        '本页标题：' + page.title,
        page.lead ? '本页导语：' + page.lead : '',
        '本页要点：',
        ...page.points.map((p, i) => '  ' + (i + 1) + '. ' + p.text + (p.formula ? '（公式：' + p.formula + '）' : '')),
        page.note ? '补充：' + page.note : '',
        '',
      ];
      if (strict) {
        base.push('上一次输出不合格。这次必须输出 4 条节拍，顺序固定为 P、E、C、Y，一条都不能少。');
        base.push('即使本页是封面或内容很少，也要按这四步讲完。');
      } else {
        base.push('请针对这一页生成讲解节拍。');
      }
      return base.filter(Boolean).join('\n');
    };

    const runTeach = async (strict) => {
      const { text, finishReason } = await chatStream({
        model,
        messages: [
          { role: 'system', content: SYSTEM_TEACH },
          { role: 'user', content: buildCtx(strict) },
        ],
        temperature: strict ? 0.35 : 0.65,
        maxTokens: 3200,
        signal: abort.signal,
        onDelta: (d) => {
          chars += d.length;
          sse.send('token', { n: chars });
        },
      });

      const parsed = parseJsonLoose(text);
      const raw = Array.isArray(parsed && parsed.beats) ? parsed.beats : [];
      const clean = raw
        .filter(b => b && typeof b.t === 'string' && b.t.trim())
        .map(b => ({
          k: ['P', 'E', 'B', 'C', 'Y'].includes(b.k) ? b.k : 'E',
          t: String(b.t).trim().slice(0, 300),
        }))
        .slice(0, 6);

      return { beats: clean, text, finishReason };
    };

    let result = await runTeach(false);
    let beats = result.beats;

    // 结构不合格就再来一次：太短、没有 Y 收尾、或没圈出概念
    const valid = (bs) => bs.length >= 3 && bs[bs.length - 1].k === 'Y' && bs.some(b => b.k === 'C');
    if (!valid(beats) && !abort.signal.aborted) {
      sse.send('stage', { stage: 'retry', label: '补充讲解结构' });
      const again = await runTeach(true);
      if (valid(again.beats) || again.beats.length > beats.length) {
        result = again;
        beats = again.beats;
      }
    }

    const clean = beats;
    const finishReason = result.finishReason;
    const text = result.text;

    if (!clean.length) {
      sse.send('error', {
        error: finishReason === 'length'
          ? '模型的讲解输出被长度上限截断'
          : '模型没有给出可用的讲解',
        detail: text.slice(0, 400),
        finishReason: finishReason || null,
        hint: finishReason === 'length' ? '换一个不需要长篇推理的模型再试。' : undefined,
      });
      sse.close();
      return;
    }

    sse.send('beats', { beats: clean, page: pageIdx });
    sse.close();
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (!/aborted|abort/i.test(msg)) sse.send('error', { error: msg });
    sse.close();
  } finally {
    clearInterval(keepAlive);
  }
}

/* ================================================================== *
 * 批注问答
 * ================================================================== */

async function handleAsk(req, res) {
  const body = await readJson(req);
  const model = body.model;
  const deck = body.deck;
  const pageIdx = Number(body.page || 0);
  const question = String(body.question || '').trim();
  const region = body.region || null; // {x,y,w,h} 归一化 0..1

  if (!model) return sendJson(res, 400, { ok: false, error: '没有指定模型' });
  if (!question) return sendJson(res, 400, { ok: false, error: '没有收到问题' });

  const sse = sseOpen(res);
  const abort = new AbortController();
  req.on('close', () => abort.abort());
  const keepAlive = setInterval(() => sse.ping(), 10000);

  try {
    const page = deck && deck.pages ? deck.pages[pageIdx] : null;
    const parts = [];
    if (deck) parts.push('课件：' + deck.title);
    if (page) {
      parts.push('当前页：' + page.title);
      if (page.points.length) {
        parts.push('本页要点：' + page.points.map(p => p.text).join('；'));
      }
    }
    if (region) {
      const pct = (v) => Math.round(Number(v) * 100);
      parts.push(
        '学生圈出的位置在画面里的相对范围：横向 ' + pct(region.x) + '% 到 ' + pct(region.x + region.w) +
        '%，纵向 ' + pct(region.y) + '% 到 ' + pct(region.y + region.h) + '%。'
      );
    }
    parts.push('学生的问题：' + question);

    let acc = '';
    const { finishReason } = await chatStream({
      model,
      messages: [
        { role: 'system', content: SYSTEM_ASK },
        { role: 'user', content: parts.join('\n') },
      ],
      temperature: 0.5,
      maxTokens: 2400,
      signal: abort.signal,
      onDelta: (d) => {
        acc += d;
        sse.send('delta', { text: d });
      },
    });

    if (!acc.trim()) {
      // 推理型模型偶尔把预算全花在思维链上，正文一个字都没有
      sse.send('error', {
        error: finishReason === 'length'
          ? '模型的回答被长度上限截断，没有产出正文'
          : '模型这次没有回答',
        finishReason: finishReason || null,
        hint: '换一个模型，或者把问题问得更具体一点。',
      });
      sse.close();
      return;
    }

    sse.send('done', { text: acc });
    sse.close();
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (!/aborted|abort/i.test(msg)) sse.send('error', { error: msg });
    sse.close();
  } finally {
    clearInterval(keepAlive);
  }
}

/* ================================================================== *
 * 图片识题（视觉模型）
 * ================================================================== */

async function handleVision(req, res) {
  const body = await readJson(req);
  const model = body.model;
  const dataUrl = String(body.image || '');
  const hint = String(body.hint || '').trim();

  if (!model) return sendJson(res, 400, { ok: false, error: '没有指定模型' });
  if (!dataUrl.startsWith('data:image/')) {
    return sendJson(res, 400, { ok: false, error: '没有收到有效的图片' });
  }

  try {
    const messages = [
      {
        role: 'system',
        content: '你是一位老师，正在看学生发来的题目照片。请把题目内容完整、准确地转写成文字，'
          + '数学式子用 LaTeX 子集表示（^ _ \\frac{}{} \\sqrt{} \\Delta \\times \\cdot）。'
          + '如果图中有多道题，按顺序编号转写。只输出转写结果，不要解题，不要加任何说明文字。',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: hint ? '关注这里：' + hint : '请转写图中的题目。' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ];

    const { text } = await chatOnce({ model, messages, temperature: 0.2, maxTokens: 1500 });
    if (!text.trim()) {
      return sendJson(res, 200, {
        ok: false,
        error: '视觉模型没有返回内容',
        hint: '换一个支持视觉的模型试试（名字里带 vision 的）。',
      });
    }
    return sendJson(res, 200, { ok: true, text: text.trim(), model });
  } catch (err) {
    const msg = String((err && err.message) || err);
    return sendJson(res, 200, {
      ok: false,
      error: msg,
      hint: /vision|image|multimodal/i.test(msg)
        ? '当前模型可能不支持读图，换一个视觉模型试试。'
        : undefined,
    });
  }
}

/* ================================================================== *
 * 外部服务管理
 * ================================================================== */

/** 给前端的版本，不带密钥明文 */
function publicProviders() {
  return PROVIDERS.map(p => ({
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    models: Array.isArray(p.models) ? p.models : [],
    hasKey: !!p.apiKey,
  }));
}

async function handleProviderTest(req, res) {
  const body = await readJson(req);
  const baseUrl = String(body.baseUrl || '').trim();
  const apiKey = String(body.apiKey || '').trim();
  if (!baseUrl) return sendJson(res, 400, { ok: false, error: '缺少 Base URL' });
  const r = await probeProvider({ baseUrl, apiKey });
  return sendJson(res, 200, r);
}

async function handleProviderSave(req, res) {
  const body = await readJson(req);
  const name = String(body.name || '').trim();
  const baseUrl = String(body.baseUrl || '').trim();
  const apiKey = String(body.apiKey || '').trim();
  const models = Array.isArray(body.models) ? body.models.map(String).filter(Boolean) : [];
  let id = String(body.id || '').trim();

  if (!baseUrl) return sendJson(res, 400, { ok: false, error: '缺少 Base URL' });

  if (!id) {
    try { id = new URL(baseUrl).hostname.replace(/^www\./, '').replace(/[^a-zA-Z0-9]/g, '-'); }
    catch { id = 'service'; }
    let base = id, n = 2;
    while (PROVIDERS.some(x => x.id === id)) id = base + '-' + (n++);
  }

  const idx = PROVIDERS.findIndex(x => x.id === id);
  const rec = { id, name: name || id, baseUrl, apiKey, models };
  if (idx >= 0) {
    // 没重新输入密钥就沿用原来的
    if (!apiKey && PROVIDERS[idx].apiKey) rec.apiKey = PROVIDERS[idx].apiKey;
    PROVIDERS[idx] = rec;
  } else {
    PROVIDERS.push(rec);
  }

  const saved = await saveProviders();
  return sendJson(res, 200, { ok: true, id, saved, providers: publicProviders() });
}

async function handleProviderDelete(req, res) {
  const body = await readJson(req);
  const id = String(body.id || '').trim();
  const before = PROVIDERS.length;
  PROVIDERS = PROVIDERS.filter(x => x.id !== id);
  await saveProviders();
  return sendJson(res, 200, { ok: true, removed: before - PROVIDERS.length, providers: publicProviders() });
}

/* ================================================================== *
 * 静态文件
 * ================================================================== */

async function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  // 防目录穿越
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const ext = path.extname(safe).toLowerCase();

  // 1) 内嵌资源（打包后的 exe 走这条）
  //    注意：Windows 上 path.normalize 会把 / 变成 \，必须转回 POSIX 才能和内嵌的 key 对上
  const embedKey = '/' + safe.replace(/\\/g, '/').replace(/^\/+/, '');
  if (USE_EMBED && EMBED && Object.prototype.hasOwnProperty.call(EMBED, embedKey)) {
    const body = Buffer.from(EMBED[embedKey], 'utf8');
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store, must-revalidate',
    });
    res.end(body);
    return;
  }

  // 2) 磁盘文件（开发时走这条）
  const file = path.join(PUBLIC_DIR, safe);

  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('forbidden');
    return;
  }

  try {
    const stat = await fsp.stat(file);
    if (stat.isDirectory()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      // 本地工具：改完文件立刻生效，不走缓存
      'Cache-Control': 'no-store, must-revalidate',
    });
    fs.createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 ' + pathname);
  }
}

/* ================================================================== *
 * 创建应用
 * ================================================================== */

export function createApp() {
  return http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + HOST);
  const p = url.pathname;

  // 本机使用，允许所有本地来源
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  try {
    if (p === '/api/status' && req.method === 'GET') {
      const m = await probeMagpie();
      return sendJson(res, 200, { ok: true, magpie: m, providers: publicProviders(), port: PORT });
    }
    if (p === '/api/providers/test' && req.method === 'POST') {
      return await handleProviderTest(req, res);
    }
    if (p === '/api/providers' && req.method === 'POST') {
      return await handleProviderSave(req, res);
    }
    if (p === '/api/providers/delete' && req.method === 'POST') {
      return await handleProviderDelete(req, res);
    }
    if (p === '/api/material' && req.method === 'POST') {
      return await handleMaterial(req, res);
    }
    if (p === '/api/courseware' && req.method === 'POST') {
      return await handleCourseware(req, res);
    }
    if (p === '/api/teach' && req.method === 'POST') {
      return await handleTeach(req, res);
    }
    if (p === '/api/ask' && req.method === 'POST') {
      return await handleAsk(req, res);
    }
    if (p === '/api/vision' && req.method === 'POST') {
      return await handleVision(req, res);
    }
    if (p.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: '没有这个接口：' + p });
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStatic(req, res, p);
    }
    return sendJson(res, 405, { ok: false, error: '方法不允许' });
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: msg });
    else if (!res.writableEnded) res.end();
  }
  });
}

/* ================================================================== *
 * 启动
 * ================================================================== */

/** 启动服务。port 传 0 表示让系统分配空闲端口。 */
export function startServer({ port = PORT, host = HOST } = {}) {
  const app = createApp();
  return new Promise((resolve, reject) => {
    const onErr = (err) => { app.off('listening', onOk); reject(err); };
    const onOk = () => { app.off('error', onErr); resolve({ server: app, port: app.address().port }); };
    app.once('error', onErr);
    app.once('listening', onOk);
    app.listen(port, host);
  });
}

function openInBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* 打不开就让用户手动访问 */ }
}

/**
 * 完整启动流程：建目录 → 监听（冲突则换随机端口）→ 打印 → 可选开浏览器。
 * 返回 { server, port, url }
 */
export async function boot({ preferredPort = PORT, host = HOST, open = false, quiet = false, dataDir = null } = {}) {
  if (dataDir) DATA_DIR = dataDir;

  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
  } catch {
    try { await fsp.mkdir(path.join(os.tmpdir(), 'inkwell-data'), { recursive: true }); } catch { /* 忽略 */ }
  }

  let result;
  try {
    result = await startServer({ port: preferredPort, host });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      if (!quiet) console.log('  端口 ' + preferredPort + ' 已被占用，改用系统分配的端口');
      result = await startServer({ port: 0, host });
    } else {
      throw err;
    }
  }

  // 数据目录定了之后再读外部服务配置（配置就存在那个目录里）
  await loadProviders();

  const url = 'http://' + host + ':' + result.port;

  if (!quiet) {
    console.log('');
    console.log('  墨池 Inkwell');
    console.log('  ' + '─'.repeat(46));
    console.log('  打开地址 : ' + url);
    console.log('  模型网关 : ' + UPSTREAM);
    if (PACKED) console.log('  运行方式 : 独立程序');
    console.log('');

    const m = await probeMagpie();
    if (m.ok) {
      const vision = m.models.filter(x => x.vision).length;
      console.log('  magpie 已连通 · v' + (m.version || '?') + ' · ' + m.models.length + ' 个模型'
        + (vision ? '（含 ' + vision + ' 个视觉）' : ''));
    } else {
      console.log('  还连不上 magpie');
      if (m.hint) console.log('  ' + m.hint);
      console.log('  页面会显示重新检测按钮，修好后不用重启本程序。');
    }
    console.log('');
    console.log('  保持这个窗口开着，关掉就停止服务。');
    console.log('');
  }

  if (open) openInBrowser(url);

  return { ...result, url };
}

// 打包自检：不启动服务，只确认运行时与内嵌资源都在
if (process.argv.includes('--selftest')) {
  const keys = EMBED ? Object.keys(EMBED) : [];
  console.log(JSON.stringify({
    ok: keys.length === 3,
    node: process.version,
    packed: PACKED,
    embed: keys,
    pdfModule: typeof extractPdfText === 'function',
    dataDir: DATA_DIR,
  }));
  process.exit(keys.length === 3 ? 0 : 1);
}

/**
 * 只有本文件是主程序时才自动启动。
 * 被 Electron 或其它模块 require 时（module.parent 存在）不启动，交给调用方决定。
 */
const RUN_AS_MAIN = (() => {
  try {
    if (typeof module !== 'undefined' && module.parent) return false;
  } catch { /* ESM 里没有 module */ }
  try {
    const here = fileURLToPath(import.meta.url);
    const arg = process.argv[1] ? path.resolve(process.argv[1]) : '';
    if (arg && path.resolve(here) === arg) return true;
  } catch { /* CJS bundle 里 import.meta 不可用 */ }
  return typeof module !== 'undefined';
})();

if (RUN_AS_MAIN) {
  boot({
    preferredPort: PORT,
    open: PACKED && !process.env.INKWELL_NO_OPEN,
  }).catch((err) => {
    console.error('');
    console.error('  启动失败：' + (err && err.message ? err.message : err));
    console.error('');
    // 双击运行时控制台会一闪而过，留个按键让用户看得见原因
    if (PACKED && process.stdout.isTTY) {
      try {
        nodeRequire('node:child_process').execSync('pause', { stdio: 'inherit' });
      } catch { /* 忽略 */ }
    }
    process.exit(1);
  });
}

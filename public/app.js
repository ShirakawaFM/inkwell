/* ============================================================
   墨池 · 第一版 · 前端逻辑
   全部数据来自本地服务与真实模型，没有任何模拟内容。
   ============================================================ */
'use strict';

/* ---------------------------------------------------------- *
 * 0. 基础工具
 * ---------------------------------------------------------- */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function toast(text, kind) {
  const host = $('#toastHost');
  const el = document.createElement('div');
  el.className = 'toast' + (kind === 'bad' ? ' bad' : '');
  el.textContent = text;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .2s,transform .2s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

function fmtBytes(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

function pad2(n) { return String(n).padStart(2, '0'); }

function iconPath(name) {
  const map = {
    check: 'M4 12.5 9 17.5 20 6.5',
    alert: 'M12 8v5m0 3.2v.1M10.3 3.9 2.5 17a1.8 1.8 0 0 0 1.6 2.7h15.8A1.8 1.8 0 0 0 21.5 17L13.7 3.9a1.9 1.9 0 0 0-3.4 0Z',
    info: 'M12 11v5m0-8.2v.1M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Z',
  };
  return map[name] || map.info;
}

/* ---------------------------------------------------------- *
 * 1. 公式引擎（mini-TeX，纯 CSS 排版，无外部依赖）
 * ---------------------------------------------------------- */

const SYM = {
  Delta: 'Δ', alpha: 'α', beta: 'β', gamma: 'γ', theta: 'θ', lambda: 'λ', mu: 'μ',
  pi: 'π', sigma: 'σ', omega: 'ω', phi: 'φ',
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', ast: '∗',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔',
  in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩',
  ldots: '…', cdots: '⋯', infty: '∞', partial: '∂', nabla: '∇', propto: '∝',
  uparrow: '↑', downarrow: '↓', searrow: '↘', nearrow: '↗',
  circ: '∘', degree: '°', angle: '∠', perp: '⊥', parallel: '∥',
  gt: '>', lt: '<', sum: '∑', int: '∫',
};

/** 只影响字形、不影响内容的命令：遇到就跳过，别把命令名当文本打出来 */
const DROP_CMD = new Set([
  'vec', 'hat', 'bar', 'tilde', 'dot', 'ddot', 'acute', 'grave', 'breve',
  'widehat', 'widetilde', 'overline', 'underline', 'overrightarrow',
  'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal', 'mathbb', 'mathfrak', 'boldsymbol', 'bm',
  'displaystyle', 'textstyle', 'scriptstyle', 'limits', 'nolimits',
  'nonumber', 'notag', 'tag', 'big', 'Big', 'bigg', 'Bigg',
  'left', 'right', 'middle',
]);

/** 把模型常见的 LaTeX 写法收敛成引擎能吃的最小集合 */
function cleanTex(src) {
  if (!src) return '';
  let s = String(src);

  // 去掉数学定界符
  s = s.replace(/\\\(/g, '').replace(/\\\)/g, '');
  s = s.replace(/\\\[/g, '').replace(/\\\]/g, '');
  s = s.replace(/^\$\$?|\$\$?$/g, '');
  s = s.replace(/\$\$/g, '');

  // \left( \right] \left\{ \right. 等
  s = s.replace(/\\left\s*(\\?[{}()[\]|.])/g, (m, p1) => p1.replace(/^\\/, ''));
  s = s.replace(/\\right\s*(\\?[{}()[\]|.])/g, (m, p1) => p1.replace(/^\\/, ''));

  // 排版指令
  s = s.replace(/\\displaystyle|\\textstyle|\\limits|\\nolimits/g, '');
  s = s.replace(/\\(?:text|mathrm|operatorname)\s*\{([^{}]*)\}/g, ' $1 ');
  s = s.replace(/\\[,;:!]/g, ' ');
  s = s.replace(/\\quad|\\qquad/g, '  ');
  s = s.replace(/\\%/g, '%');

  // 常见的非公式命令残留
  s = s.replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, '');
  s = s.replace(/\\\\/g, ' ');

  return s.trim();
}

function tex(src) {
  const input = cleanTex(src);
  let i = 0, prev = '';
  const isNum = c => (c >= '0' && c <= '9') || c === '.';

  const arg = () => {
    if (input[i] === '{') { i++; return parse(true); }
    const m = /^\\([a-zA-Z]+)/.exec(input.slice(i));
    if (m) { i += m[0].length; return SYM[m[1]] || m[1]; }
    const ch = input[i]; i++;
    return isNum(ch) ? '<span class="rm">' + ch + '</span>' : esc(ch);
  };

  function parse(stop) {
    let out = '', num = '';
    const flush = () => { if (num) { out += '<span class="rm">' + num + '</span>'; num = ''; } };
    const op = (ch, cls) => { flush(); out += '<span class="op' + (cls ? ' ' + cls : '') + '">' + ch + '</span>'; prev = ch; };

    while (i < input.length) {
      const c = input[i];

      if (c === '}') { i++; if (stop) { flush(); return out; } continue; }

      if (c === '\\') {
        const m = /^\\([a-zA-Z]+)/.exec(input.slice(i));
        if (m) {
          const name = m[1];
          i += m[0].length;

          if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
            flush();
            const a = arg(), b = arg();
            out += '<span class="frac"><span class="n">' + a + '</span><span class="d">' + b + '</span></span>';
            prev = '}';
          } else if (name === 'sqrt') {
            flush();
            // \sqrt[n]{x} 的 n 先忽略，只留根号
            if (input[i] === '[') {
              const close = input.indexOf(']', i);
              if (close > 0) i = close + 1;
            }
            const a = arg();
            out += '<span class="sqrt"><span class="rad">√</span><span class="body">' + a + '</span></span>';
            prev = '}';
          } else if (name === 'text' || name === 'mathrm' || name === 'operatorname') {
            flush();
            const a = arg();
            out += '<span class="rm">' + a + '</span>';
            prev = '}';
          } else if (name === 'left' || name === 'right') {
            // 已经由 cleanTex 处理，这里兜底跳过紧跟的括号
            const nx = input[i];
            if (nx && '()[]|.'.includes(nx)) { i++; op(nx, 'par'); }
          } else if (name === 'quad' || name === 'qquad') {
            flush(); out += '<span class="qsp"></span>';
          } else if (SYM[name]) {
            const bin = ['pm', 'mp', 'times', 'cdot', 'div', 'ast'].includes(name);
            op(SYM[name], bin ? 'bin' : '');
          } else if (DROP_CMD.has(name)) {
            // 纯字形修饰，丢掉命令本身，内容继续往下解析
            flush();
          } else {
            flush();
            out += esc(name);
            prev = 'a';
          }
          continue;
        }
        i++;
        const ch = input[i] || '';
        i++;
        if (ch === ',' || ch === ';' || ch === ' ') { flush(); out += '<span class="thin"></span>'; }
        else { flush(); out += esc(ch); prev = ch; }
        continue;
      }

      if (c === '^') { flush(); i++; out += '<span class="sup">' + arg() + '</span>'; continue; }
      if (c === '_') { flush(); i++; out += '<span class="sub">' + arg() + '</span>'; continue; }
      if (c === '{') { flush(); i++; out += parse(true); continue; }
      if (c === ' ') { flush(); i++; out += ' '; continue; }
      if (isNum(c)) { num += c; i++; prev = '0'; continue; }

      if (c === '-') {
        const unary = prev === '' || '(=+<>,}−'.includes(prev);
        op('−', unary ? 'un' : ''); i++; continue;
      }
      if (c === '+') {
        const unary = prev === '' || '(=<>,}−'.includes(prev);
        op('+', unary ? 'un' : ''); i++; continue;
      }
      if ('=<>≤≥≠≈≡→⇒'.includes(c)) { op(c); i++; continue; }
      if (c === ',') { flush(); out += '<span class="op comma">,</span>'; prev = ','; i++; continue; }
      if (c === '(' || c === ')') { flush(); out += '<span class="op par">' + c + '</span>'; prev = c; i++; continue; }
      if (c === '[' || c === ']') { flush(); out += '<span class="op par">' + c + '</span>'; prev = c; i++; continue; }
      if (c === '/' ) { flush(); out += '<span class="op bin">/</span>'; prev = '/'; i++; continue; }

      flush(); out += esc(c); prev = c; i++;
    }
    flush();
    return out;
  }

  return '<span class="math">' + parse(false) + '</span>';
}

/**
 * 把一段可能混着公式的文本渲染成 HTML。
 * 识别 \( ... \) 、\[ ... \] 、$...$ 三种定界符；其余按普通文本处理。
 */
function rich(text) {
  if (!text) return '';
  const s = wrapBareLatex(String(text));
  let out = '';
  let i = 0;

  while (i < s.length) {
    // \( ... \)
    if (s[i] === '\\' && s[i + 1] === '(') {
      const close = s.indexOf('\\)', i + 2);
      if (close > 0) {
        out += tex(s.slice(i + 2, close));
        i = close + 2;
        continue;
      }
    }
    // \[ ... \]
    if (s[i] === '\\' && s[i + 1] === '[') {
      const close = s.indexOf('\\]', i + 2);
      if (close > 0) {
        out += tex(s.slice(i + 2, close));
        i = close + 2;
        continue;
      }
    }
    // $ ... $
    if (s[i] === '$') {
      const close = s.indexOf('$', i + 1);
      if (close > i + 1) {
        out += tex(s.slice(i + 1, close));
        i = close + 1;
        continue;
      }
    }
    out += esc(s[i]);
    i++;
  }

  return out.replace(/\n/g, '<br>');
}

/* ---- 裸 LaTeX 兜底 ----
   模型经常不写定界符，直接把 \frac{a}{b}、\vec{F} 混在中文里。
   这里把它们识别出来补上 \(...\)，否则会原样显示成代码。 */

const KNOWN_CMD = new Set([
  ...Object.keys(SYM),
  'frac', 'dfrac', 'tfrac', 'sqrt', 'text', 'mathrm', 'operatorname',
  'left', 'right', 'quad', 'qquad', 'vec', 'hat', 'bar', 'tilde',
  'dot', 'ddot', 'overline', 'underline', 'mathbf', 'mathit', 'mathbb', 'mathcal',
]);

const MATH_CHAR = /[A-Za-z0-9 \t\\{}^_=+\-*/().\[\]<>|,:;]/;
const CN_BREAK = /[，。；、！？：「」『』（）《》\n]/;

function wrapBareLatex(src) {
  let out = '';
  let i = 0;

  while (i < src.length) {
    // 已带定界符的整段原样跳过，避免二次包裹
    if (src[i] === '\\' && src[i + 1] === '(') {
      const c = src.indexOf('\\)', i + 2);
      if (c > 0) { out += src.slice(i, c + 2); i = c + 2; continue; }
    }
    if (src[i] === '\\' && src[i + 1] === '[') {
      const c = src.indexOf('\\]', i + 2);
      if (c > 0) { out += src.slice(i, c + 2); i = c + 2; continue; }
    }
    if (src[i] === '$') {
      const c = src.indexOf('$', i + 1);
      if (c > i + 1) { out += src.slice(i, c + 1); i = c + 1; continue; }
    }

    // 裸命令
    if (src[i] === '\\' && /[a-zA-Z]/.test(src[i + 1] || '')) {
      const m = /^\\([a-zA-Z]+)/.exec(src.slice(i));
      if (m && KNOWN_CMD.has(m[1])) {
        // 向前吃掉紧邻的数学字符（例如 a=\frac... 里的 a=）
        let start = i;
        while (start > 0 && /[A-Za-z0-9=+\-*/(^_.]/.test(src[start - 1]) && i - start < 24) start--;

        // 向后扫描到这段数学表达式的结尾
        let j = i;
        let depth = 0;
        while (j < src.length) {
          const c = src[j];
          if (c === '{') { depth++; j++; continue; }
          if (c === '}') {
            depth--;
            j++;
            if (depth < 0) { j--; break; }
            continue;
          }
          if (depth > 0) { j++; continue; }
          if (CN_BREAK.test(c)) break;
          if (/[\u4e00-\u9fa5]/.test(c)) break;
          if (MATH_CHAR.test(c)) { j++; continue; }
          break;
        }

        let seg = src.slice(i, j).replace(/[ \t]+$/, '');
        // 去掉尾部不成对的标点
        seg = seg.replace(/[,;:]+$/, '');
        if (seg.length > 1) {
          // 撤回已经输出的前导数学字符，一起进公式
          const back = i - start;
          if (back > 0) out = out.slice(0, out.length - back);
          out += '\\(' + src.slice(start, i) + seg + '\\)';
          i = i + seg.length;
          continue;
        }
      }
    }

    out += src[i];
    i++;
  }

  return out;
}

/* ---------------------------------------------------------- *
 * 2. 全局状态
 * ---------------------------------------------------------- */

const state = {
  magpie: null,            // 探测结果
  providers: [],           // 外部模型服务
  model: null,             // 选中的模型
  provTest: null,          // 当前正在配置的服务（测试结果）
  step: 0,                 // 0..4
  maxStep: 0,              // 已解锁到第几步
  material: {
    mode: 'file',
    kind: null,            // pdf | text | image
    name: '',
    text: '',              // 解析出的正文
    chars: 0,
    pages: 0,
    imageData: '',         // 图片 dataURL
    imageMime: '',
  },
  deck: null,
  deckIdx: 0,
  learn: {
    page: 0,
    beats: [],
    playing: false,
    ink: [],               // 圈画区域（归一化）
    dragging: null,
    qa: [],
    immersive: false,      // 是否在沉浸式全屏
    region: null,          // 最近一次圈出的区域
    toastOpen: false,      // 全屏提问浮层是否打开
    abort: null,           // 当前讲解请求
    timers: [],            // 讲解播放中的定时器
    playToken: 0,          // 播放世代，切页时递增，旧循环据此自杀
    nextTimer: null,
  },
  gen: { running: false, stage: '', token: 0 },
};

const STORE_KEY = 'inkwell.v1';

function savePref() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      model: state.model,
      mode: state.material.mode,
      subject: $('#optSubject').value || '',
      focus: $('#optFocus').value || '',
      pages: $('#optPages').value || '8',
    }));
  } catch { /* 隐私模式下会失败，忽略 */ }
}

function loadPref() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

/* ---------------------------------------------------------- *
 * 3. API 客户端
 * ---------------------------------------------------------- */

async function apiGet(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || ('请求失败 ' + res.status));
  return j;
}

async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || ('请求失败 ' + res.status));
  return j;
}

/**
 * 读 SSE 流。
 * 注意：服务端的 done 事件带完整文本，delta 事件带增量，
 * 两者不能同时累加，否则内容会翻倍。
 */
async function ssePost(path, body, onEvent, signal) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    let msg = '请求失败 ' + res.status;
    try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder('utf-8');
  let buf = '';
  let evt = 'message';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });

    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);

      if (!line) { evt = 'message'; continue; }
      if (line.startsWith(':')) continue;           // 心跳
      if (line.startsWith('event:')) { evt = line.slice(6).trim(); continue; }
      if (!line.startsWith('data:')) continue;

      const payload = line.slice(5).trim();
      if (!payload) continue;
      let data;
      try { data = JSON.parse(payload); } catch { continue; }
      onEvent(evt, data);
    }
  }
}

/* ---------------------------------------------------------- *
 * 4. 视图与步骤
 * ---------------------------------------------------------- */

const VIEWS = ['setup', 'material', 'generate', 'deck', 'learn'];
const STEP_NAMES = ['接入模型', '学习材料', '生成课件', '课件', '上课'];

function setStep(n, force) {
  if (!force && n > state.maxStep) return;
  // 离开上课页时先退出全屏并停掉讲解，避免残留的状态继续跑
  if (n !== 4) {
    if (state.learn.immersive) exitImmersive();
    if (state.learn.playing || state.learn.abort) stopTeach();
  }

  state.step = n;
  if (n > state.maxStep) state.maxStep = n;

  VIEWS.forEach((v, i) => {
    const el = $('#view-' + v);
    if (el) el.classList.toggle('on', i === n);
  });

  $$('.step').forEach((el) => {
    const i = Number(el.dataset.step);
    let st = 'locked';
    if (i === n) st = 'active';
    else if (i < state.maxStep) st = 'done';
    if (i === n || i <= state.maxStep) {
      el.dataset.state = st;
      el.disabled = (i > state.maxStep);
    } else {
      el.dataset.state = 'locked';
      el.disabled = true;
    }
    el.disabled = i > state.maxStep;
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (n === 3) renderDeck();
  if (n === 4) enterLearn();
}

function unlockTo(n) {
  if (n > state.maxStep) state.maxStep = n;
}

function setNote(step, text) {
  const el = $('[data-note="' + step + '"]');
  if (el) el.textContent = text;
}

/* ---------------------------------------------------------- *
 * 5. 第一步：接入模型
 * ---------------------------------------------------------- */

const FAST_MODELS = /flash|glm-4\.7|glm-5\.1|mini|turbo|basic|chat-lite/i;

/* 常见服务的地址；选一下就能填好，省得记 */
const PROVIDER_TEMPLATES = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com' },
  { id: 'moonshot', name: 'Kimi / Moonshot', baseUrl: 'https://api.moonshot.cn' },
  { id: 'dashscope', name: '通义千问（阿里云）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { id: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com' },
  { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.chat' },
  { id: 'siliconflow', name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai' },
  { id: 'custom', name: '自定义（手动填地址）', baseUrl: '' },
];

async function probe() {
  const btn = $('#btnProbe');
  btn.disabled = true;
  $('#tbText').textContent = '正在检测';
  $('#tbDot').className = 'dot';
  $('#statusBody').innerHTML = '<div class="hint">正在检测本机 magpie 网关…</div>';

  try {
    const j = await apiGet('/api/status');
    state.magpie = j.magpie;
    state.providers = Array.isArray(j.providers) ? j.providers : [];
    renderStatus(j.magpie);
  } catch (err) {
    state.magpie = null;
    state.providers = [];
    renderStatus({ ok: false, error: String(err.message || err), models: [] });
  } finally {
    btn.disabled = false;
  }
}

function renderStatus(m) {
  const dot = $('#tbDot');
  const tbText = $('#tbText');

  const magpieN = m.ok ? m.models.length : 0;
  const provN = (state.providers || []).reduce((s, p) => s + (p.models || []).length, 0);
  const total = magpieN + provN;

  if (total > 0) {
    dot.className = 'dot ok';
    tbText.textContent = '已连接 · ' + total + ' 个模型';
  } else {
    dot.className = 'dot bad';
    tbText.textContent = '未连接';
  }

  const body = $('#statusBody');
  const modelCard = $('#modelCard');
  const parts = [];

  if (m.ok) {
    parts.push(
      '<div class="note note-ok">' +
        '<svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('check') + '"/></svg>' +
        '<div class="note-body"><b>本机 magpie 已连接</b><br>' +
        '<span class="mono" style="font-size:11.5px">' + esc(m.upstream) + '</span>' +
        (m.version ? ' · 版本 ' + esc(m.version) : '') +
        '</div></div>'
    );
  } else {
    parts.push(
      '<div class="note note-bad">' +
        '<svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('alert') + '"/></svg>' +
        '<div class="note-body"><b>连不上本机 magpie</b><br>' +
        esc(m.hint || m.error || '未知原因') +
        (m.upstream ? '<div class="note-detail">探测地址：' + esc(m.upstream) + '</div>' : '') +
        ((state.providers || []).length
          ? '<div style="margin-top:9px">不过你已经接了外部服务，可以直接用。</div>'
          : '<div style="margin-top:9px">请先启动 magpie（可以在终端执行 magpie serve），再点右上角「检测」。'
            + '或者点「其他服务」接入 DeepSeek、OpenAI 等在线模型。</div>') +
        '</div></div>'
    );
  }

  if ((state.providers || []).length) {
    parts.push(
      '<div class="note note-info" style="margin-top:10px">' +
        '<svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('info') + '"/></svg>' +
        '<div class="note-body"><b>已接入 ' + state.providers.length + ' 个外部服务</b><br>' +
        state.providers.map(p => esc(p.name) + '（' + (p.models || []).length + ' 个模型）').join('、') +
        '</div></div>'
    );
  }

  body.innerHTML = parts.join('');

  modelCard.hidden = total === 0;
  if (total > 0) renderModels();

  $('#btnSetupNext').disabled = total === 0;
}

/** 生成一行模型选项 */
function modelRow(id, label, opts, delId) {
  const o = opts || {};
  const tags = [];
  if (o.vision) tags.push('<span class="tag tag-key">视觉</span>');
  if (o.group) tags.push('<span class="tag tag-warn">路由组</span>');
  else if (o.fast) tags.push('<span class="tag tag-acc">快</span>');
  return '<button class="model-item" data-model="' + esc(id) + '" data-on="' + (id === state.model ? 1 : 0) + '">' +
    '<span class="model-radio"></span>' +
    '<span class="model-name">' + esc(label) + '</span>' +
    '<span class="model-tags">' + tags.join('') + '</span>' +
    '</button>';
}

function renderModels() {
  const list = $('#modelList');
  const magpieModels = (state.magpie && state.magpie.ok) ? state.magpie.models : [];
  const providers = state.providers || [];

  const total = magpieModels.length + providers.reduce((s, p) => s + (p.models || []).length, 0);
  $('#modelCount').textContent = total + ' 个可用';

  const rows = [];

  if (magpieModels.length) {
    // 路由组里可能挂着不可用上游，排到后面
    const sorted = magpieModels.slice().sort((a, b) => {
      if (a.isGroup !== b.isGroup) return a.isGroup ? 1 : -1;
      return 0;
    });
    rows.push('<div class="model-group">本机 magpie</div>');
    for (const m of sorted) {
      rows.push(modelRow(m.id, m.id, {
        vision: m.vision,
        group: m.isGroup,
        fast: !m.isGroup && FAST_MODELS.test(m.id),
      }));
    }
  }

  for (const p of providers) {
    rows.push('<div class="model-group">' + esc(p.name) +
      '<button class="model-del" data-del="' + esc(p.id) + '" title="移除这个服务">' +
      '<svg class="ic-sm" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>');
    const ms = p.models || [];
    if (!ms.length) {
      rows.push('<div class="hint-sm" style="padding:2px 4px 8px">没有可用模型，移除后重新添加试试</div>');
    }
    for (const mid of ms) {
      rows.push(modelRow(p.id + ':' + mid, mid, { fast: FAST_MODELS.test(mid) }));
    }
  }

  if (!rows.length) {
    rows.push('<div class="hint-sm" style="padding:8px 4px">还没有可用模型</div>');
  }

  list.innerHTML = rows.join('');

  // 选中的模型不存在了就重新挑一个
  const allIds = [];
  magpieModels.forEach(m => allIds.push(m.id));
  providers.forEach(p => (p.models || []).forEach(mid => allIds.push(p.id + ':' + mid)));
  if (!state.model || !allIds.includes(state.model)) {
    const usable = magpieModels.filter(m => !m.isGroup);
    const fast = usable.find(m => FAST_MODELS.test(m.id));
    state.model = (fast || usable[0] || {}).id
      || (providers[0] && providers[0].models && providers[0].models[0]
        ? providers[0].id + ':' + providers[0].models[0] : null)
      || allIds[0]
      || null;
  }

  $$('.model-item', list).forEach(el => {
    el.dataset.on = el.dataset.model === state.model ? '1' : '0';
    el.addEventListener('click', () => {
      state.model = el.dataset.model;
      $$('.model-item', list).forEach(x => { x.dataset.on = x === el ? '1' : '0'; });
      savePref();
      updateModelNote();
    });
  });

  $$('.model-del', list).forEach(el => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = el.dataset.del;
      if (!window.confirm('移除这个模型服务？密钥也会一起删掉。')) return;
      try {
        const r = await apiPost('/api/providers/delete', { id });
        state.providers = r.providers || [];
        renderStatus(state.magpie || { ok: false, models: [] });
        toast('已移除');
      } catch (err) {
        toast('移除失败：' + String(err.message || err), 'bad');
      }
    });
  });

  updateModelNote();
}

function updateModelNote() {
  if (!state.model) return;
  const short = state.model.includes(':') ? state.model.split(':')[1] : state.model.split('/').pop();
  setNote(0, short);
}

/* ---- 接入其他模型服务 ---- */

function openProvModal() {
  $('#provModal').hidden = false;
  const sel = $('#provTemplate');
  sel.innerHTML = PROVIDER_TEMPLATES.map((t, i) =>
    '<option value="' + i + '">' + esc(t.name) + '</option>'
  ).join('');
  sel.value = '0';
  $('#provBase').value = PROVIDER_TEMPLATES[0].baseUrl;
  $('#provKey').value = '';
  $('#provResult').innerHTML = '';
  $('#provSave').disabled = true;
  state.provTest = null;
  setTimeout(() => $('#provKey').focus(), 60);
}

function closeProvModal() {
  $('#provModal').hidden = true;
  state.provTest = null;
}

function provTemplateName() {
  const i = Number($('#provTemplate').value) || 0;
  return PROVIDER_TEMPLATES[i] ? PROVIDER_TEMPLATES[i].name : '自定义服务';
}

async function testProvider() {
  const baseUrl = $('#provBase').value.trim();
  const apiKey = $('#provKey').value.trim();
  if (!baseUrl) { toast('先填 Base URL', 'bad'); return; }

  const box = $('#provResult');
  box.innerHTML = '<div class="hint">正在连接…</div>';
  $('#provSave').disabled = true;
  $('#provTest').disabled = true;

  try {
    const r = await apiPost('/api/providers/test', { baseUrl, apiKey });
    if (r.ok) {
      state.provTest = { baseUrl, apiKey, models: r.models || [] };
      box.innerHTML =
        '<div class="note note-ok"><svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('check') + '"/></svg>' +
        '<div class="note-body"><b>连接成功</b> · 发现 ' + (r.models || []).length + ' 个模型' +
        ((r.models || []).length
          ? '<div class="hint-sm" style="margin-top:5px;line-height:1.7">' +
            esc((r.models || []).slice(0, 12).join('、')) + ((r.models || []).length > 12 ? ' …' : '') + '</div>'
          : '<div style="margin-top:5px">这个服务没有返回模型列表，保存后可以手动试</div>') +
        '</div></div>';
      $('#provSave').disabled = false;
    } else {
      box.innerHTML =
        '<div class="note note-bad"><svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('alert') + '"/></svg>' +
        '<div class="note-body"><b>' + esc(r.error || '连接失败') + '</b>' +
        (r.hint ? '<div style="margin-top:5px">' + esc(r.hint) + '</div>' : '') +
        (r.detail ? '<div class="note-detail">' + esc(r.detail) + '</div>' : '') +
        '<div class="hint-sm" style="margin-top:6px">请求地址：' + esc(r.url || '') + '</div>' +
        '</div></div>';
    }
  } catch (err) {
    box.innerHTML = '<div class="note note-bad"><div class="note-body"><b>测试失败</b><br>' +
      esc(String(err.message || err)) + '</div></div>';
  } finally {
    $('#provTest').disabled = false;
  }
}

async function saveProvider() {
  if (!state.provTest) { toast('先测试连接', 'bad'); return; }
  $('#provSave').disabled = true;
  try {
    const r = await apiPost('/api/providers', {
      name: provTemplateName(),
      baseUrl: state.provTest.baseUrl,
      apiKey: state.provTest.apiKey,
      models: state.provTest.models,
    });
    state.providers = r.providers || [];
    closeProvModal();
    renderStatus(state.magpie || { ok: false, models: [] });
    if (r.saved === false) {
      toast('服务已接入，但配置没能存到磁盘，下次启动要重新添加', 'bad');
    } else {
      toast('已接入 ' + provTemplateName());
    }
  } catch (err) {
    toast('保存失败：' + String(err.message || err), 'bad');
    $('#provSave').disabled = false;
  }
}

/* ---------------------------------------------------------- *
 * 6. 第二步：学习材料
 * ---------------------------------------------------------- */

function setMatMode(mode) {
  state.material.mode = mode;
  $$('#matSeg .seg-btn').forEach(b => {
    b.dataset.on = b.dataset.mat === mode ? '1' : '0';
  });
  $('#matFile').hidden = mode !== 'file';
  $('#matImage').hidden = mode !== 'image';
  $('#matText').hidden = mode !== 'text';
  positionSegInk();
  refreshMatNext();
  savePref();
}

function positionSegInk() {
  const seg = $('#matSeg');
  const ink = $('#matInk');
  const on = $('#matSeg .seg-btn[data-on="1"]');
  if (!seg || !on) return;
  const sr = seg.getBoundingClientRect();
  const or = on.getBoundingClientRect();
  ink.style.left = (or.left - sr.left) + 'px';
  ink.style.width = or.width + 'px';
}

function refreshMatNext() {
  const m = state.material;
  let ok = false;
  if (m.mode === 'file') ok = m.kind === 'pdf' || (m.kind === 'text' && m.chars >= 30);
  else if (m.mode === 'image') ok = !!m.imageData;
  else ok = m.text.trim().length >= 30;

  $('#btnMatNext').disabled = !ok;
}

async function uploadFile(file) {
  if (!file) return;
  if (file.size > 40 * 1024 * 1024) {
    toast('文件超过 40MB 上限', 'bad');
    return;
  }

  const box = $('#fileResult');
  box.innerHTML = '<div class="file-row"><div class="file-ic">' +
    '<svg class="ic-sm" viewBox="0 0 24 24"><path d="M12 3v12m0 0-4-4m4 4 4-4"/></svg></div>' +
    '<div style="min-width:0"><div class="file-name">' + esc(file.name) + '</div>' +
    '<div class="file-meta">正在解析…</div></div></div>';

  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('读取文件失败'));
      fr.readAsDataURL(file);
    });
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);

    const r = await apiPost('/api/material', {
      name: file.name, mime: file.type || '', data: b64,
    });

    if (!r.ok) {
      box.innerHTML =
        '<div class="note note-bad"><svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('alert') + '"/></svg>' +
        '<div class="note-body"><b>' + esc(r.error || '解析失败') + '</b>' +
        (r.hint ? '<div style="margin-top:5px">' + esc(r.hint) + '</div>' : '') +
        '</div></div>';
      state.material.kind = null;
      state.material.text = '';
      state.material.chars = 0;
      refreshMatNext();
      return;
    }

    state.material.kind = r.kind;
    state.material.name = file.name;
    state.material.text = r.excerpt || r.text || '';
    state.material.chars = r.chars || 0;
    state.material.pages = r.pages || 0;

    box.innerHTML =
      '<div class="file-row"><div class="file-ic">' +
      '<svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('check') + '"/></svg></div>' +
      '<div style="min-width:0;flex:1">' +
      '<div class="file-name">' + esc(file.name) + '</div>' +
      '<div class="file-meta">' +
      (r.pages ? r.pages + ' 页 · ' : '') + r.chars + ' 字 · ' + fmtBytes(file.size) +
      (r.truncated ? ' · 内容较长，只取前 24000 字' : '') +
      '</div></div></div>' +
      (r.text ? '<div class="note-detail" style="margin-top:10px">' + esc(r.text.slice(0, 420)) +
        (r.text.length > 420 ? '…' : '') + '</div>' : '');

    setNote(1, file.name + ' · ' + r.chars + ' 字');
    refreshMatNext();
  } catch (err) {
    box.innerHTML =
      '<div class="note note-bad"><svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('alert') + '"/></svg>' +
      '<div class="note-body"><b>上传失败</b><br>' + esc(String(err.message || err)) + '</div></div>';
    refreshMatNext();
  }
}

async function uploadImage(file) {
  if (!file) return;
  const box = $('#imgResult');
  box.innerHTML = '<div class="file-row"><div class="file-ic">…</div><div><div class="file-name">' +
    esc(file.name) + '</div><div class="file-meta">正在识题…</div></div></div>';

  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(file);
  });

  state.material.imageData = dataUrl;
  state.material.imageMime = file.type || 'image/png';
  state.material.name = file.name;

  // 选视觉模型
  const models = (state.magpie && state.magpie.models) || [];
  const vision = models.find(m => m.vision) || models.find(m => !m.isGroup);
  if (!vision) {
    box.innerHTML = '<div class="note note-warn"><div class="note-body">没有可用的视觉模型，无法识题。</div></div>';
    refreshMatNext();
    return;
  }

  try {
    const r = await apiPost('/api/vision', {
      model: vision.id,
      image: dataUrl,
      hint: '',
    });

    if (!r.ok) {
      box.innerHTML =
        '<div class="note note-bad"><div class="note-body"><b>' + esc(r.error || '识题失败') + '</b>' +
        (r.hint ? '<div style="margin-top:5px">' + esc(r.hint) + '</div>' : '') +
        '</div></div>' +
        '<div class="hint-sm" style="margin-top:9px">图片已保留，也可以直接把题目文字打到下面的输入框。</div>';
      state.material.kind = 'image';
      state.material.text = '';
      refreshMatNext();
      return;
    }

    state.material.kind = 'image';
    state.material.text = r.text;
    state.material.chars = r.text.length;

    box.innerHTML =
      '<div class="file-row"><div class="file-ic">' +
      '<svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('check') + '"/></svg></div>' +
      '<div style="min-width:0;flex:1"><div class="file-name">' + esc(file.name) + '</div>' +
      '<div class="file-meta">已转成文字 · ' + r.text.length + ' 字 · 模型 ' + esc(r.model) + '</div></div></div>' +
      '<div class="card" style="margin-top:11px"><div class="card-body" style="padding:13px 15px">' +
      '<div style="font-size:12.5px;line-height:1.7;white-space:pre-wrap">' + esc(r.text) + '</div>' +
      '</div></div>';

    setNote(1, '识题 · ' + r.text.length + ' 字');
    refreshMatNext();
  } catch (err) {
    box.innerHTML = '<div class="note note-bad"><div class="note-body"><b>识题失败</b><br>' +
      esc(String(err.message || err)) + '</div></div>';
    refreshMatNext();
  }
}

function materialText() {
  if (state.material.mode === 'text') return $('#matTextArea').value.trim();
  return (state.material.text || '').trim();
}

/* ---------------------------------------------------------- *
 * 7. 第三步：生成课件
 * ---------------------------------------------------------- */

/** 取当前页数，夹在 3～24 之间 */
function currentPages() {
  let n = Number($('#optPages').value);
  if (!Number.isFinite(n) || n <= 0) n = 8;
  n = Math.round(n);
  return Math.max(3, Math.min(24, n));
}

function syncPagesChips() {
  const n = currentPages();
  $$('.pages-chip').forEach(b => {
    b.dataset.on = Number(b.dataset.pages) === n ? '1' : '0';
  });
}

function setStage(name, status, elapsed) {
  const el = $('.stage[data-stage="' + name + '"]');
  if (!el) return;
  el.dataset.s = status;
  if (elapsed != null) {
    const t = $('.stage-time', el);
    if (t) t.textContent = elapsed;
  }
}

function resetStages() {
  $$('.stage').forEach(el => {
    el.dataset.s = '';
    const t = $('.stage-time', el);
    if (t) t.textContent = '';
  });
  $('#genBar').style.width = '0';
  $('#genMsg').innerHTML = '';
}

async function startGenerate() {
  if (state.gen.running) return;
  const mat = materialText();
  if (mat.length < 30) { toast('资料至少需要 30 个字', 'bad'); return; }
  if (!state.model) { toast('还没有选择模型', 'bad'); return; }

  state.gen.running = true;
  $('#btnGenStart').disabled = true;
  $('#btnGenStart').textContent = '生成中…';
  resetStages();

  const t0 = Date.now();
  const stageT = {};
  const tick = setInterval(() => {
    const cur = $('.stage[data-s="run"]');
    if (cur) {
      const name = cur.dataset.stage;
      if (!stageT[name]) stageT[name] = Date.now();
      const t = $('.stage-time', cur);
      if (t) t.textContent = ((Date.now() - stageT[name]) / 1000).toFixed(1) + 's';
    }
  }, 200);

  const abort = new AbortController();
  let gotDeck = false;

  try {
    await ssePost('/api/courseware', {
      model: state.model,
      material: mat,
      pages: currentPages(),
      subject: $('#optSubject').value.trim(),
      focus: $('#optFocus').value.trim(),
    }, (evt, data) => {
      if (evt === 'stage' && data.stage) {
        // 前一个阶段收尾
        $$('.stage').forEach(el => {
          if (el.dataset.s === 'run' && el.dataset.stage !== data.stage) {
            const t = $('.stage-time', el);
            if (t && stageT[el.dataset.stage]) {
              t.textContent = ((Date.now() - stageT[el.dataset.stage]) / 1000).toFixed(1) + 's';
            }
            el.dataset.s = 'done';
          }
        });
        if (data.stage === 'done') {
          setStage('done', 'done');
          $('#genBar').style.width = '100%';
        } else {
          setStage(data.stage, 'run');
          const pct = { prepare: 8, generate: 30, parse: 88, done: 100 }[data.stage] || 20;
          $('#genBar').style.width = pct + '%';
        }
      }
      if (evt === 'token' && data.n) {
        state.gen.token = data.n;
        const st = $('.stage[data-stage="generate"]');
        if (st && st.dataset.s === 'run') {
          const t = $('.stage-time', st);
          if (t) t.textContent = data.n + ' 字';
        }
      }
      if (evt === 'deck' && data.deck) {
        gotDeck = true;
        state.deck = data.deck;
        state.deckIdx = 0;
      }
      if (evt === 'error' && data.error) {
        showGenError(data);
      }
    }, abort.signal);
  } catch (err) {
    showGenError({ error: String(err.message || err) });
  } finally {
    clearInterval(tick);
    state.gen.running = false;
    $('#btnGenStart').disabled = false;
    $('#btnGenStart').textContent = '开始生成';
  }

  if (gotDeck && state.deck) {
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    $('#genMsg').innerHTML =
      '<div class="note note-ok"><svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('check') + '"/></svg>' +
      '<div class="note-body"><b>生成完成 · ' + state.deck.pages.length + ' 页 · 用时 ' + secs + ' 秒</b>' +
      '<div class="hint-sm" style="margin-top:4px">模型：' + esc(state.deck.model) + '</div></div></div>';

    unlockTo(3);
    setNote(2, state.deck.pages.length + ' 页');
    setTimeout(() => setStep(3), 700);
  }
}

function showGenError(d) {
  $('#genMsg').innerHTML =
    '<div class="note note-bad"><svg class="ic-sm" viewBox="0 0 24 24"><path d="' + iconPath('alert') + '"/></svg>' +
    '<div class="note-body"><b>' + esc(d.error || '生成失败') + '</b>' +
    (d.hint ? '<div style="margin-top:5px">' + esc(d.hint) + '</div>' : '') +
    (d.detail ? '<div class="note-detail">' + esc(d.detail) + '</div>' : '') +
    '</div></div>';
  $$('.stage[data-s="run"]').forEach(el => el.dataset.s = '');
}

/* ---------------------------------------------------------- *
 * 8. 第四步：课件渲染
 * ---------------------------------------------------------- */

const KIND_LABEL = {
  cover: 'cover',
  definition: 'definition',
  concept: 'concept',
  formula: 'formula',
  example: 'example',
  compare: 'compare',
  summary: 'summary',
};

function slideHead(page, idx, total) {
  return '<div class="slide-top"><span class="slide-kind">' + esc(KIND_LABEL[page.kind] || '') + '</span>' +
    '<span class="slide-idx">' + pad2(idx + 1) + ' / ' + pad2(total) + '</span></div>';
}

/** 编号要点行（concept 用） */
function ptRows(points) {
  return (points || []).map((p, i) =>
    '<div class="pt" data-reveal>' +
      '<div class="pt-l"><span class="pt-n">' + (i + 1) + '</span>' +
      '<span class="pt-t">' + esc(p.text) + '</span></div>' +
      (p.formula ? '<span class="pt-f">' + tex(p.formula) + '</span>' : '') +
    '</div>'
  ).join('');
}

/* ---- 七种版式 ---- */

function slideCover(page, idx, total) {
  const d = state.deck || {};
  return '<div class="slide slide-cover">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    (page.lead ? '<div class="slide-lead">' + esc(page.lead) + '</div>' : '') +
    '<div class="slide-meta">' +
      (d.subject ? '<span>' + esc(d.subject) + '</span>' : '') +
      (d.grade ? '<span>' + esc(d.grade) + '</span>' : '') +
      '<span>' + total + ' 页</span>' +
    '</div>' +
  '</div>';
}

function slideDefinition(page, idx, total) {
  // 把关键词在陈述里高亮
  let html = esc(page.statement || '');
  const kws = (page.keywords || []).filter(Boolean);
  for (const k of kws) {
    const safe = esc(k);
    if (!safe) continue;
    html = html.split(safe).join('<em class="kw">' + safe + '</em>');
  }
  return '<div class="slide slide-definition">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    '<div class="def-body">' +
      '<div class="def-statement" data-reveal>' + html + '</div>' +
      (page.formula ? '<div class="def-formula" data-reveal>' + tex(page.formula) + '</div>' : '') +
    '</div>' +
    (page.note ? '<div class="slide-note">' + esc(page.note) + '</div>' : '') +
  '</div>';
}

function slideConcept(page, idx, total) {
  return '<div class="slide">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    (page.lead ? '<div class="slide-lead">' + esc(page.lead) + '</div>' : '') +
    '<div class="slide-pts">' + ptRows(page.points) + '</div>' +
    (page.note ? '<div class="slide-note">' + esc(page.note) + '</div>' : '') +
  '</div>';
}

function slideFormula(page, idx, total) {
  const notes = (page.points || []).map(p =>
    '<div class="fx-note" data-reveal>' +
      '<span class="fx-dot"></span>' +
      '<span class="fx-note-t">' + esc(p.text) + '</span>' +
      (p.formula ? '<span class="fx-note-f">' + tex(p.formula) + '</span>' : '') +
    '</div>'
  ).join('');
  return '<div class="slide slide-formula">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    '<div class="fx-main" data-reveal>' + tex(page.formula || '') + '</div>' +
    (notes ? '<div class="fx-notes">' + notes + '</div>' : '') +
    (page.note ? '<div class="slide-note">' + esc(page.note) + '</div>' : '') +
  '</div>';
}

function slideExample(page, idx, total) {
  const steps = (page.steps || []).map((s, i) =>
    '<div class="ex-step" data-reveal>' +
      '<div class="ex-step-n">' + (i + 1) + '</div>' +
      '<div class="ex-step-body">' +
        '<div class="ex-step-t">' + esc(s.text) + '</div>' +
        (s.formula ? '<div class="ex-step-f">' + tex(s.formula) + '</div>' : '') +
      '</div>' +
    '</div>'
  ).join('');
  return '<div class="slide slide-example">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    (page.question ? '<div class="ex-q" data-reveal><span class="ex-q-tag">题目</span>' +
      '<span class="ex-q-t">' + esc(page.question) + '</span></div>' : '') +
    '<div class="ex-steps">' + steps + '</div>' +
    (page.answer ? '<div class="ex-ans" data-reveal><span class="ex-ans-tag">答案</span>' +
      '<span class="ex-ans-t">' + esc(page.answer) + '</span></div>' : '') +
  '</div>';
}

function slideCompare(page, idx, total) {
  // 左右同序号的两条 data-reveal 值相同，于是成对出现 —— 对比要同时看两边
  const pair = (p, i) => '<div class="cmp-item" data-reveal="r' + i + '">' +
      '<span class="cmp-t">' + esc(p.text) + '</span>' +
      (p.formula ? '<span class="cmp-f">' + tex(p.formula) + '</span>' : '') +
    '</div>';
  const col = (s, cls) => {
    if (!s) return '';
    return '<div class="cmp-col ' + cls + '">' +
      (s.title ? '<div class="cmp-h">' + esc(s.title) + '</div>' : '') +
      (s.points || []).map(pair).join('') +
    '</div>';
  };
  return '<div class="slide slide-compare">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    (page.lead ? '<div class="slide-lead">' + esc(page.lead) + '</div>' : '') +
    '<div class="cmp-wrap">' + col(page.left, 'l') + col(page.right, 'r') + '</div>' +
    (page.note ? '<div class="slide-note">' + esc(page.note) + '</div>' : '') +
  '</div>';
}

function slideSummary(page, idx, total) {
  const cards = (page.points || []).map((p, i) =>
    '<div class="sum-card" data-reveal>' +
      '<span class="sum-n">' + pad2(i + 1) + '</span>' +
      '<span class="sum-t">' + esc(p.text) + '</span>' +
      (p.formula ? '<span class="sum-f">' + tex(p.formula) + '</span>' : '') +
    '</div>'
  ).join('');
  return '<div class="slide slide-summary">' + slideHead(page, idx, total) +
    '<div class="slide-title">' + esc(page.title) + '</div>' +
    '<div class="sum-grid">' + cards + '</div>' +
    (page.note ? '<div class="slide-note">' + esc(page.note) + '</div>' : '') +
  '</div>';
}

function slideHTML(page, idx, total) {
  if (!page) return '';
  switch (page.kind) {
    case 'cover': return slideCover(page, idx, total);
    case 'definition': return slideDefinition(page, idx, total);
    case 'formula': return slideFormula(page, idx, total);
    case 'example': return slideExample(page, idx, total);
    case 'compare': return slideCompare(page, idx, total);
    case 'summary': return slideSummary(page, idx, total);
    default: return slideConcept(page, idx, total);
  }
}

/* 要点逐条出现：思路跟着走，而不是一眼看完 */

let revealToken = 0;

function revealPoints(container, opts) {
  const o = opts || {};
  const token = ++revealToken;
  const els = Array.from(container.querySelectorAll('[data-reveal]'));
  if (!els.length) return;

  // 带相同 data-reveal 值的算一组，一起出现（对比页左右两栏要成对看）
  const groups = [];
  const byKey = new Map();
  for (const el of els) {
    const key = el.getAttribute('data-reveal');
    if (!key || key === 'true') {
      groups.push([el]);
    } else {
      if (!byKey.has(key)) { const g = []; byKey.set(key, g); groups.push(g); }
      byKey.get(key).push(el);
    }
  }

  const all = groups.flat();

  const showAll = () => {
    for (const p of all) {
      p.style.transition = '';
      p.style.opacity = '';
      p.style.transform = '';
    }
  };
  // 点一下幻灯片就能立刻看全
  state.deck.skipReveal = showAll;

  // 页面不可见时不做动画（CSS/定时器都会被节流），直接显示
  if (document.hidden || o.instant) { showAll(); return; }

  for (const p of all) {
    p.style.opacity = '0';
    p.style.transform = 'translateY(9px)';
  }

  const gap = o.gap || 260;
  groups.forEach((g, gi) => {
    setTimeout(() => {
      if (token !== revealToken) return;
      for (const p of g) {
        p.style.transition = 'opacity .34s cubic-bezier(.22,1,.36,1), transform .34s cubic-bezier(.22,1,.36,1)';
        p.style.opacity = '1';
        p.style.transform = 'none';
      }
      // 动画结束后把内联样式清掉，避免影响后续渲染
      setTimeout(() => {
        if (token !== revealToken) return;
        for (const p of g) {
          p.style.transition = '';
          p.style.opacity = '';
          p.style.transform = '';
        }
      }, 420);
    }, gi * gap);
  });
}

function renderDeck() {
  const d = state.deck;
  if (!d) return;

  $('#deckTitle').textContent = d.title;
  $('#deckDesc').textContent = [d.subject, d.grade, d.summary].filter(Boolean).join(' · ');

  const stage = $('#deckStage');
  stage.innerHTML = slideHTML(d.pages[state.deckIdx], state.deckIdx, d.pages.length);
  revealPoints(stage);

  const dots = $('#deckDots');
  dots.innerHTML = d.pages.map((p, i) =>
    '<button class="deck-dot" data-i="' + i + '" data-on="' + (i === state.deckIdx ? 1 : 0) + '" title="' + esc(p.title) + '"></button>'
  ).join('');
  $$('.deck-dot', dots).forEach(el => {
    el.addEventListener('click', () => goDeck(Number(el.dataset.i)));
  });

  $('#deckPg').textContent = pad2(state.deckIdx + 1) + ' / ' + pad2(d.pages.length);
  $('#deckPrev').disabled = state.deckIdx === 0;
  $('#deckNext').disabled = state.deckIdx === d.pages.length - 1;
}

function goDeck(i) {
  if (!state.deck) return;
  const n = Math.max(0, Math.min(state.deck.pages.length - 1, i));
  if (n === state.deckIdx) return;
  state.deckIdx = n;
  renderDeck();
}

/* ---------------------------------------------------------- *
 * 9. 第五步：上课
 * ---------------------------------------------------------- */

function enterLearn() {
  if (!state.deck) return;
  state.learn.page = Math.min(state.deckIdx, state.deck.pages.length - 1);
  renderLearnStage();
  renderImmBar();
  startTeach();
}

function renderLearnStage(keepInk) {
  const d = state.deck;
  if (!d) return;
  const i = state.learn.page;
  $('#learnStage').innerHTML = slideHTML(d.pages[i], i, d.pages.length);
  $('#learnMeter').style.width = ((i + 1) / d.pages.length * 100) + '%';
  $('#learnMeterTxt').textContent = (i + 1) + ' / ' + d.pages.length;
  if (!keepInk) clearInk();
}

/**
 * 停掉正在进行的讲解：取消请求、清定时器、递增播放世代。
 * 快速翻页时如果不先做这件事，旧循环会继续往 DOM 里写，
 * 和新循环抢同一条消息，看起来就是一直在抽。
 */
function stopTeach() {
  state.learn.playToken++;
  if (state.learn.abort) {
    try { state.learn.abort.abort(); } catch { /* 忽略 */ }
    state.learn.abort = null;
  }
  for (const t of state.learn.timers) {
    clearInterval(t);
    clearTimeout(t);
  }
  state.learn.timers = [];
  if (state.learn.nextTimer) {
    clearTimeout(state.learn.nextTimer);
    state.learn.nextTimer = null;
  }
  state.learn.playing = false;
}

async function startTeach() {
  const d = state.deck;
  if (!d || !state.model) return;

  // 关键：先把上一次的播放彻底停掉
  stopTeach();
  // 记住这次请求属于哪一代；期间用户切了页，这次的结果就直接丢掉
  const token = state.learn.playToken;

  const flow = $('#teachFlow');
  flow.innerHTML = '<div class="hint" style="padding:12px 0">正在准备讲解…</div>';
  state.learn.beats = [];
  state.learn.playing = true;

  const abort = new AbortController();
  state.learn.abort = abort;
  let beats = null;
  let errMsg = null;

  try {
    await ssePost('/api/teach', {
      model: state.model,
      deck: d,
      page: state.learn.page,
    }, (evt, data) => {
      if (token !== state.learn.playToken) return;
      if (evt === 'stage') {
        if (data.label) flow.innerHTML = '<div class="hint" style="padding:12px 0">' + esc(data.label) + '…</div>';
      }
      if (evt === 'beats' && data.beats) beats = data.beats;
      if (evt === 'error') errMsg = data;
    }, abort.signal);
  } catch (err) {
    // 主动取消不算错误
    if (token === state.learn.playToken) errMsg = { error: String(err.message || err) };
  }

  if (token !== state.learn.playToken) return;  // 已经切走了，别覆盖新内容
  state.learn.playing = false;
  state.learn.abort = null;

  if (errMsg) {
    flow.innerHTML = '<div class="note note-bad" style="margin:4px 0"><div class="note-body"><b>' +
      esc(errMsg.error) + '</b>' + (errMsg.hint ? '<div style="margin-top:4px">' + esc(errMsg.hint) + '</div>' : '') +
      '</div></div>';
    return;
  }

  if (!beats || !beats.length) {
    flow.innerHTML = '<div class="hint" style="padding:12px 0">这一页没有拿到讲解内容，可以点「重讲本页」再试。</div>';
    return;
  }

  state.learn.beats = beats;
  flow.innerHTML = '';
  playBeats(beats);
}

function playBeats(beats) {
  const flow = $('#teachFlow');
  flow.innerHTML = '';
  const token = state.learn.playToken;
  let i = 0;

  // 内容已经超出可视区才跟着滚，否则用户往上翻的时候会被一直拽回底部
  const follow = () => {
    const near = flow.scrollTop + flow.clientHeight >= flow.scrollHeight - 80;
    if (near) flow.scrollTop = flow.scrollHeight;
  };

  const next = () => {
    if (token !== state.learn.playToken) return;
    if (i >= beats.length) { state.learn.playing = false; return; }
    const b = beats[i++];
    const el = document.createElement('div');
    el.className = 'beat';
    el.dataset.k = b.k;
    el.innerHTML = '<span class="beat-k" data-k="' + esc(b.k) + '">' + esc(b.k) + '</span>' +
      '<span class="beat-t"></span>';
    flow.appendChild(el);
    follow();

    const t = $('.beat-t', el);
    // 逐字出现，速度按长度自适应
    const chars = Array.from(b.t);
    const speed = Math.max(12, Math.min(34, 1400 / chars.length));
    let n = 0;
    t.classList.add('beat-typing');
    setImmSub(b.k, '');

    const timer = setInterval(() => {
      // 切页之后这个循环就不该再动了
      if (token !== state.learn.playToken) { clearInterval(timer); return; }

      // 窗口在后台时 Chromium 会把定时器节流到 1 次/秒甚至暂停，
      // 导致讲解卡在半句。检测到页面不可见就一次补全，不留残缺。
      const step = chars.length > 90 ? 3 : (chars.length > 45 ? 2 : 1);
      n = document.hidden ? chars.length : Math.min(chars.length, n + step);
      const shown = chars.slice(0, n).join('');
      t.innerHTML = rich(shown);
      setImmSub(b.k, shown);
      follow();

      if (n >= chars.length) {
        clearInterval(timer);
        // 结束后从登记表里摘掉，否则数组会一直变长
        state.learn.timers = state.learn.timers.filter(x => x !== timer);
        t.classList.remove('beat-typing');
        if (token !== state.learn.playToken) return;
        if (document.hidden) next();
        else state.learn.nextTimer = setTimeout(next, 220);
      }
    }, speed);

    state.learn.timers.push(timer);
  };

  next();
}

/* ---- 圈画 ---- */

const SVG_NS = 'http://www.w3.org/2000/svg';

function clearInk() {
  const svg = $('#inkSvg');
  if (svg) svg.innerHTML = '';
  state.learn.ink = [];
  state.learn.dragging = null;
}

function canvasPoint(e) {
  const rect = $('#learnCanvas').getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * 1280,
    y: ((e.clientY - rect.top) / rect.height) * 720,
  };
}

/** 把一串点连成平滑曲线（二次贝塞尔中点法），比折线更像手写 */
function toSmoothPath(pts, close) {
  if (!pts.length) return '';
  const f = (n) => n.toFixed(1);
  if (pts.length === 1) return 'M' + f(pts[0].x) + ' ' + f(pts[0].y);
  if (pts.length === 2) {
    return 'M' + f(pts[0].x) + ' ' + f(pts[0].y) + ' L' + f(pts[1].x) + ' ' + f(pts[1].y);
  }
  let d = 'M' + f(pts[0].x) + ' ' + f(pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += ' Q' + f(pts[i].x) + ' ' + f(pts[i].y) + ' ' + f(mx) + ' ' + f(my);
  }
  const last = pts[pts.length - 1];
  d += ' L' + f(last.x) + ' ' + f(last.y);
  if (close) d += ' Z';
  return d;
}

function bindCanvas() {
  const cv = $('#learnCanvas');
  const svg = $('#inkSvg');

  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    cv.setPointerCapture(e.pointerId);
    const p = canvasPoint(e);
    // 记录完整轨迹，而不是只记起点终点
    state.learn.dragging = { points: [p] };
    state.learn.path = document.createElementNS(SVG_NS, 'path');
    state.learn.path.setAttribute('class', 'ink-path');
    state.learn.path.setAttribute('fill', 'none');
    state.learn.path.setAttribute('stroke', '#F0B75A');
    state.learn.path.setAttribute('stroke-width', '5');
    state.learn.path.setAttribute('stroke-linecap', 'round');
    state.learn.path.setAttribute('stroke-linejoin', 'round');
    state.learn.path.setAttribute('opacity', '0.95');
    svg.appendChild(state.learn.path);
    state.learn.path.setAttribute('d', 'M' + p.x.toFixed(1) + ' ' + p.y.toFixed(1));
    $('#learnFlagText').textContent = '松开鼠标后填写问题';
  });

  cv.addEventListener('pointermove', (e) => {
    const dr = state.learn.dragging;
    if (!dr || !state.learn.path) return;
    const p = canvasPoint(e);
    const prev = dr.points[dr.points.length - 1];
    // 距离太近的点不记，避免路径节点爆炸
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 2.5) return;
    dr.points.push(p);
    state.learn.path.setAttribute('d', toSmoothPath(dr.points));
  });

  const finish = (e) => {
    const dr = state.learn.dragging;
    if (!dr) return;
    state.learn.dragging = null;
    const pts = dr.points || [];
    const path = state.learn.path;
    state.learn.path = null;

    // 计算轨迹包围盒
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const w = pts.length ? maxX - minX : 0;
    const h = pts.length ? maxY - minY : 0;

    // 太小的点按误触处理
    if (pts.length < 3 || (w < 12 && h < 12)) {
      if (path) path.remove();
      $('#learnFlagText').textContent = '按住鼠标圈出想问的地方';
      return;
    }

    // 首尾靠近就闭合，视觉上更像一个圈
    const first = pts[0], last = pts[pts.length - 1];
    const gap = Math.hypot(last.x - first.x, last.y - first.y);
    if (path) {
      path.setAttribute('d', toSmoothPath(pts, gap < 90));
    }

    const region = {
      x: minX / 1280,
      y: minY / 720,
      w: w / 1280,
      h: h / 720,
    };
    state.learn.ink.push(region);

    // 圈完之后把问题输入叫出来
    openAskForRegion(region);
  };

  cv.addEventListener('pointerup', finish);
  cv.addEventListener('pointercancel', finish);
}

/* ---- 沉浸式全屏 ---- */

async function enterImmersive() {
  if (state.learn.immersive) return;
  state.learn.immersive = true;
  document.body.classList.add('immersive');
  $('#immBar').hidden = false;

  // 不等 requestFullscreen：某些环境（无头、远程桌面）它可能一直不 resolve，
  // 会把后面的初始化全部卡住。布局已经靠 body.immersive 生效，全屏失败也不影响用。
  const el = $('#view-learn');
  try {
    if (el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
  } catch { /* 忽略 */ }

  renderImmBar();

  // 把当前这句讲解接上字幕，不用等下一句
  const cur = document.querySelector('#teachFlow .beat:last-child');
  if (cur) {
    const txt = cur.querySelector('.beat-t');
    setImmSub(cur.dataset.k || 'P', txt ? txt.textContent : '');
  }

  // 舞台尺寸变了，重绘一次让幻灯片重新适配
  setTimeout(() => renderLearnStage(true), 80);
}

function exitImmersive() {
  if (!state.learn.immersive) return;
  state.learn.immersive = false;
  document.body.classList.remove('immersive');
  $('#immBar').hidden = true;
  hideImmToast();
  $('#immSub').hidden = true;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  setTimeout(() => renderLearnStage(true), 60);
}

function renderImmBar() {
  const d = state.deck;
  if (!d) return;
  $('#immPg').textContent = (state.learn.page + 1) + ' / ' + d.pages.length;
  $('#immPrev').disabled = state.learn.page === 0;
  $('#immNext').disabled = state.learn.page >= d.pages.length - 1;
}

/** 全屏时把讲解同步成底部字幕 */
function setImmSub(k, text) {
  if (!state.learn.immersive || state.learn.toastOpen) return;
  const box = $('#immSub');
  if (!box) return;
  const label = $('#immSubK');
  const body = $('#immSubT');
  if (!text) { box.hidden = true; return; }
  box.hidden = false;
  label.textContent = k;
  label.dataset.k = k;
  body.innerHTML = rich(text);
}

/** 圈完之后打开提问入口：全屏用浮层，普通模式聚焦侧栏输入框 */
function openAskForRegion(region) {
  state.learn.region = region;
  if (state.learn.immersive) {
    showImmToast();
  } else {
    const input = $('#askInput');
    input.focus();
    input.placeholder = '你想问这处什么？';
    $('#learnFlagText').textContent = '已圈出位置，输入你的问题';
    toast('已圈出位置，写下问题后发送');
  }
}

function showImmToast() {
  const t = $('#immToast');
  t.hidden = false;
  state.learn.toastOpen = true;
  $('#immSub').hidden = true;
  $('#immToastTitle').textContent = state.learn.region
    ? '就这处提问'
    : '你想问什么';
  const input = $('#immAskInput');
  input.value = '';
  $('#immAskSend').disabled = true;
  setTimeout(() => input.focus(), 40);
}

function hideImmToast() {
  const t = $('#immToast');
  if (!t) return;
  t.hidden = true;
  state.learn.toastOpen = false;
  state.learn.region = null;
}

/** 全屏浮层里的提问，回答直接流式写进浮层 */
async function askInImmersive() {
  const input = $('#immAskInput');
  const q = input.value.trim();
  if (!q) { toast('先写下你的问题', 'bad'); return; }
  if (!state.deck || !state.model) return;

  input.value = '';
  $('#immAskSend').disabled = true;

  const log = $('#immToastLog');
  const qEl = document.createElement('div');
  qEl.className = 'imm-q';
  qEl.textContent = q;
  log.appendChild(qEl);

  const aEl = document.createElement('div');
  aEl.className = 'imm-a';
  aEl.innerHTML = '<span style="opacity:.6">正在思考…</span>';
  log.appendChild(aEl);
  log.scrollTop = log.scrollHeight;

  let acc = '';
  let failed = null;

  try {
    await ssePost('/api/ask', {
      model: state.model,
      deck: state.deck,
      page: state.learn.page,
      question: q,
      region: state.learn.region,
    }, (evt, data) => {
      if (evt === 'delta' && data.text) {
        acc += data.text;
        aEl.innerHTML = rich(acc);
        log.scrollTop = log.scrollHeight;
      }
      if (evt === 'error') failed = data;
    });
  } catch (err) {
    failed = { error: String(err.message || err) };
  }

  if (failed) {
    aEl.innerHTML = '<span style="color:#E8B0A0">' + esc(failed.error) + '</span>'
      + (failed.hint ? '<div style="margin-top:5px;opacity:.7;font-size:12px">' + esc(failed.hint) + '</div>' : '');
  } else if (!acc.trim()) {
    aEl.innerHTML = '<span style="opacity:.6">模型这次没有回答，换个问法试试</span>';
  }

  log.scrollTop = log.scrollHeight;
  clearInk();
}

/* ---- 问答 ---- */

function addQA(question, answer, pending) {
  const list = $('#qaList');
  const empty = $('#qaEmpty');
  if (empty) empty.remove();

  const q = document.createElement('div');
  q.className = 'qa-q';
  q.textContent = question;
  list.appendChild(q);

  const a = document.createElement('div');
  a.className = 'qa-a';
  a.innerHTML = pending ? '<span class="hint-sm">正在思考…</span>' : rich(answer || '');
  list.appendChild(a);
  list.scrollTop = list.scrollHeight;

  return a;
}

async function askQuestion() {
  const input = $('#askInput');
  const q = input.value.trim();
  if (!q) { toast('先写下你的问题', 'bad'); return; }
  if (!state.deck || !state.model) return;

  const region = state.learn.ink.length ? state.learn.ink[state.learn.ink.length - 1] : null;

  input.value = '';
  input.placeholder = '直接问也行…';

  const bubble = addQA(q, '', true);
  const send = $('#askSend');
  send.disabled = true;

  let acc = '';
  let failed = null;

  try {
    await ssePost('/api/ask', {
      model: state.model,
      deck: state.deck,
      page: state.learn.page,
      question: q,
      region,
    }, (evt, data) => {
      if (evt === 'delta' && data.text) {
        acc += data.text;
        bubble.innerHTML = rich(acc);
        $('#qaList').scrollTop = $('#qaList').scrollHeight;
      }
      if (evt === 'error') failed = data;
      // done 事件带完整文本，delta 已经累加过，这里不再叠加
    });
  } catch (err) {
    failed = { error: String(err.message || err) };
  }

  if (failed) {
    bubble.innerHTML = '<span style="color:var(--bad)">' + esc(failed.error) + '</span>' +
      (failed.hint ? '<div class="hint-sm" style="margin-top:5px">' + esc(failed.hint) + '</div>' : '');
  } else if (!acc.trim()) {
    bubble.innerHTML = '<span class="hint-sm">模型这次没有回答，换个问法或换个模型试试。</span>';
  }

  send.disabled = false;
  clearInk();
  $('#learnFlagText').textContent = '按住鼠标圈出想问的地方';
}

/* ---------------------------------------------------------- *
 * 10. 事件绑定
 * ---------------------------------------------------------- */

/** 上课翻页（普通与全屏共用） */
function learnGo(delta) {
  const d = state.deck;
  if (!d) return;
  const n = state.learn.page + delta;
  if (n < 0 || n >= d.pages.length) return;
  state.learn.page = n;
  renderLearnStage();
  renderImmBar();
  startTeach();
}

function bindEvents() {
  // 顶栏
  $('#btnRecheck').addEventListener('click', probe);
  $('#btnProbe').addEventListener('click', probe);

  // 步骤轨道
  $$('.step').forEach(el => {
    el.addEventListener('click', () => {
      const i = Number(el.dataset.step);
      if (i <= state.maxStep) setStep(i, true);
    });
  });

  // 第一步
  $('#btnSetupNext').addEventListener('click', () => {
    if (!state.model) { toast('请先选择一个模型', 'bad'); return; }
    unlockTo(1);
    setStep(1);
  });

  // 接入外部模型服务
  $('#btnAddProvider').addEventListener('click', openProvModal);
  $('#provClose').addEventListener('click', closeProvModal);
  $('#provMask').addEventListener('click', closeProvModal);
  $('#provTemplate').addEventListener('change', () => {
    const i = Number($('#provTemplate').value) || 0;
    const t = PROVIDER_TEMPLATES[i];
    if (t && t.baseUrl) $('#provBase').value = t.baseUrl;
    $('#provResult').innerHTML = '';
    $('#provSave').disabled = true;
    state.provTest = null;
  });
  $('#provBase').addEventListener('input', () => {
    $('#provSave').disabled = true;
    state.provTest = null;
  });
  $('#provKey').addEventListener('input', () => {
    $('#provSave').disabled = true;
    state.provTest = null;
  });
  $('#provKey').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); testProvider(); }
  });
  $('#provTest').addEventListener('click', testProvider);
  $('#provSave').addEventListener('click', saveProvider);

  // 第二步
  $$('#matSeg .seg-btn').forEach(b => {
    b.addEventListener('click', () => setMatMode(b.dataset.mat));
  });

  const drop = $('#dropZone');
  const fileInput = $('#fileInput');
  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) uploadFile(fileInput.files[0]);
    fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach(t => {
    drop.addEventListener(t, (e) => { e.preventDefault(); drop.dataset.over = '1'; });
  });
  ['dragleave', 'drop'].forEach(t => {
    drop.addEventListener(t, (e) => { e.preventDefault(); drop.dataset.over = '0'; });
  });
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) uploadFile(f);
  });

  const imgZone = $('#imgZone');
  const imgInput = $('#imgInput');
  imgZone.addEventListener('click', () => imgInput.click());
  imgInput.addEventListener('change', () => {
    if (imgInput.files && imgInput.files[0]) uploadImage(imgInput.files[0]);
    imgInput.value = '';
  });

  $('#matTextArea').addEventListener('input', () => {
    const n = $('#matTextArea').value.trim().length;
    $('#textCount').textContent = n;
    state.material.text = $('#matTextArea').value;
    state.material.chars = n;
    refreshMatNext();
  });

  $('#optSubject').addEventListener('input', savePref);
  $('#optFocus').addEventListener('input', savePref);

  // 页数：快捷按钮与输入框联动
  $$('.pages-chip').forEach(b => {
    b.addEventListener('click', () => {
      $('#optPages').value = b.dataset.pages;
      syncPagesChips();
      savePref();
    });
  });
  $('#optPages').addEventListener('input', () => {
    syncPagesChips();
    savePref();
  });
  $('#optPages').addEventListener('blur', () => {
    // 失焦时把越界的值拉回来
    $('#optPages').value = currentPages();
    syncPagesChips();
  });

  $('#btnMatBack').addEventListener('click', () => setStep(0, true));
  $('#btnMatNext').addEventListener('click', () => {
    const mat = materialText();
    if (mat.length < 30) { toast('资料至少需要 30 个字', 'bad'); return; }
    const chars = mat.length;
    const pages = state.material.pages;
    $('#optSummary').textContent =
      (state.material.name || '已粘贴文字') + ' · ' + (pages ? pages + ' 页 · ' : '') + chars + ' 字';
    unlockTo(2);
    setStep(2);
    setNote(1, (state.material.name || '文字') + ' · ' + chars + ' 字');
  });

  // 第三步
  $('#btnGenBack').addEventListener('click', () => setStep(1, true));
  $('#btnGenStart').addEventListener('click', startGenerate);

  // 第四步
  $('#deckPrev').addEventListener('click', () => goDeck(state.deckIdx - 1));
  $('#deckNext').addEventListener('click', () => goDeck(state.deckIdx + 1));
  // 点幻灯片立即显示全部要点，不用等逐条出来
  $('#deckStage').addEventListener('click', () => {
    if (state.deck && state.deck.skipReveal) state.deck.skipReveal();
  });
  $('#btnDeckRegen').addEventListener('click', () => setStep(2, true));
  $('#btnDeckExport').addEventListener('click', () => {
    if (!state.deck) return;
    const blob = new Blob([JSON.stringify(state.deck, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (state.deck.title || 'courseware') + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('已导出 JSON');
  });
  $('#btnDeckLearn').addEventListener('click', () => {
    unlockTo(4);
    setStep(4);
  });

  // 第五步
  $('#btnLearnBack').addEventListener('click', () => {
    if (state.learn.immersive) exitImmersive();
    setStep(3, true);
  });
  $('#btnLearnPrev').addEventListener('click', () => learnGo(-1));
  $('#btnLearnNext').addEventListener('click', () => learnGo(1));
  $('#btnTeachAgain').addEventListener('click', startTeach);
  $('#btnClearInk').addEventListener('click', () => {
    clearInk();
    $('#learnFlagText').textContent = '按住鼠标圈出想问的地方';
  });

  // 沉浸式全屏
  $('#btnImmersive').addEventListener('click', enterImmersive);
  $('#immExit').addEventListener('click', exitImmersive);
  $('#immPrev').addEventListener('click', () => learnGo(-1));
  $('#immNext').addEventListener('click', () => learnGo(1));
  $('#immAsk').addEventListener('click', () => {
    if (state.learn.toastOpen) hideImmToast();
    else showImmToast();
  });
  $('#immToastClose').addEventListener('click', hideImmToast);
  $('#immAskInput').addEventListener('input', () => {
    $('#immAskSend').disabled = !$('#immAskInput').value.trim();
  });
  $('#immAskInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      askInImmersive();
    }
    if (e.key === 'Escape') hideImmToast();
  });
  $('#immAskSend').addEventListener('click', askInImmersive);

  // 用户按 Esc 退出全屏时，把布局状态同步回来
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && state.learn.immersive) {
      state.learn.immersive = false;
      document.body.classList.remove('immersive');
      $('#immBar').hidden = true;
      $('#immSub').hidden = true;
      hideImmToast();
      setTimeout(() => renderLearnStage(true), 60);
    }
  });

  $('#askInput').addEventListener('input', () => {
    $('#askSend').disabled = !$('#askInput').value.trim();
  });
  $('#askInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      askQuestion();
    }
  });
  $('#askSend').addEventListener('click', askQuestion);

  // 键盘翻页与退出
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input,textarea,select')) {
      if (e.key === 'Escape' && state.learn.toastOpen) hideImmToast();
      return;
    }
    if (e.key === 'Escape' && state.learn.immersive) {
      exitImmersive();
      return;
    }
    if (state.step === 3) {
      if (e.key === 'ArrowLeft') goDeck(state.deckIdx - 1);
      if (e.key === 'ArrowRight') goDeck(state.deckIdx + 1);
    }
    if (state.step === 4) {
      if (e.key === 'ArrowLeft') learnGo(-1);
      if (e.key === 'ArrowRight') learnGo(1);
      if (e.key === 'f' || e.key === 'F') enterImmersive();
    }
  });

  window.addEventListener('resize', positionSegInk);
}

/* ---------------------------------------------------------- *
 * 11. 启动
 * ---------------------------------------------------------- */

function boot() {
  const pref = loadPref();
  if (pref.model) state.model = pref.model;

  bindEvents();
  bindCanvas();

  if (pref.subject) $('#optSubject').value = pref.subject;
  if (pref.focus) $('#optFocus').value = pref.focus;
  if (pref.pages) $('#optPages').value = pref.pages;
  syncPagesChips();

  setMatMode(pref.mode || 'file');
  requestAnimationFrame(positionSegInk);

  probe();
}

document.addEventListener('DOMContentLoaded', boot);

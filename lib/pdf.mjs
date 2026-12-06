/**
 * 零依赖 PDF 文本提取
 * ---------------------------------------------------------------
 * 只依赖 Node 内置 zlib。目标：把常见「文本型 PDF」（教材、讲义、
 * 试卷）里的文字取出来，供大模型使用。
 *
 * 支持的编码路径：
 *   1. 简单字体（单字节 + WinAnsi / StandardEncoding）
 *   2. Type0 / Identity-H（双字节，中文 PDF 最常见）+ ToUnicode CMap
 *   3. 内嵌 ToUnicode CMap 的 bfchar / bfrange 双向映射
 *
 * 不支持：扫描件（整页是图片，没有文本层）、加密 PDF。
 * 这两种情况由上层给出明确提示，不静默返回空串。
 */
import zlib from 'node:zlib';

/* ------------------------------------------------------------------ *
 * 1. 流解码（Filter 链）
 * ------------------------------------------------------------------ */

function tryInflate(buf) {
  // FlateDecode 有三种可能：带 zlib 头、裸 deflate、或 zip 容器
  const attempts = [
    () => zlib.inflateSync(buf),
    () => zlib.inflateRawSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH }),
    () => zlib.unzipSync(buf),
  ];
  for (const fn of attempts) {
    try {
      const out = fn();
      if (out && out.length) return out;
    } catch { /* 换下一种 */ }
  }
  return null;
}

/** ASCII85 解码（PDF 里 ASCII85Decode 过滤器的实现） */
export function ascii85Decode(buf) {
  let s = buf.toString('latin1');
  const lt = s.indexOf('<~');
  if (lt >= 0) s = s.slice(lt + 2);
  const gt = s.indexOf('~>');
  if (gt >= 0) s = s.slice(0, gt);
  s = s.replace(/[\s\u0000]/g, '');

  const out = [];
  let group = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = s.charCodeAt(i) - 33;
    if (code < 0 || code > 84) continue;
    group.push(code);
    if (group.length === 5) {
      let n = 0;
      for (const g of group) n = n * 85 + g;
      out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
      group = [];
    }
  }
  // 收尾不足 5 个字符的部分
  if (group.length > 1) {
    const n0 = group.length;
    while (group.length < 5) group.push(84);
    let n = 0;
    for (const g of group) n = n * 85 + g;
    const bytes = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    for (let i = 0; i < n0 - 1; i++) out.push(bytes[i]);
  }
  return Buffer.from(out);
}

/** LZW 解码（部分 PDF 用 LZWDecode 压内容流） */
export function lzwDecode(buf, earlyChange = 1) {
  const out = [];
  let dict = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < 256; i++) dict.push([i]);
    dict.push(null, null); // 256 clear, 257 eod
  };
  reset();
  let codeLen = 9;
  let bitBuf = 0, bitCount = 0, pos = 0;
  let prev = null;

  while (pos <= buf.length) {
    while (bitCount < codeLen && pos < buf.length) {
      bitBuf = (bitBuf << 8) | buf[pos++];
      bitCount += 8;
    }
    if (bitCount < codeLen) break;
    const code = (bitBuf >>> (bitCount - codeLen)) & ((1 << codeLen) - 1);
    bitCount -= codeLen;

    if (code === 256) { reset(); codeLen = 9; prev = null; continue; }
    if (code === 257) break;
    if (pos > buf.length && bitCount <= 0) break;

    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev) entry = prev.concat([prev[0]]);
    else break;

    for (const b of entry) out.push(b);
    if (prev) {
      dict.push(prev.concat([entry[0]]));
      if (dict.length + earlyChange >= (1 << codeLen) && codeLen < 12) codeLen++;
    }
    prev = entry;
  }
  return Buffer.from(out);
}

/** RunLength 解码 */
export function runLengthDecode(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    const n = buf[i++];
    if (n === 128) break;
    if (n < 128) {
      for (let k = 0; k <= n && i < buf.length; k++) out.push(buf[i++]);
    } else {
      const byte = buf[i++];
      for (let k = 0; k < 257 - n; k++) out.push(byte);
    }
  }
  return Buffer.from(out);
}

/**
 * 按 /Filter 声明依次解码一个流。
 * 解码顺序与数组声明顺序一致（PDF 规范：先声明的先解码）。
 */
export function applyFilters(raw, filters) {
  let cur = raw;
  for (const f of filters) {
    const name = String(f).replace(/\//g, '');
    if (name === 'ASCII85Decode') cur = ascii85Decode(cur);
    else if (name === 'ASCIIHexDecode') {
      const hex = cur.toString('latin1').replace(/[^0-9A-Fa-f]/g, '').replace(/>$/, '');
      const bytes = [];
      for (let i = 0; i + 2 <= hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
      cur = Buffer.from(bytes);
    } else if (name === 'FlateDecode' || name === 'Fl') {
      const r = tryInflate(cur);
      if (r) cur = r;
    } else if (name === 'LZWDecode' || name === 'LZW') {
      cur = lzwDecode(cur);
    } else if (name === 'RunLengthDecode' || name === 'RL') {
      cur = runLengthDecode(cur);
    }
    // DCTDecode / JPXDecode / CCITTFaxDecode = 图片，保持原样（上层会过滤掉）
  }
  return cur;
}

/** 从 stream 关键字前的对象字典里读 /Filter 名称数组 */
function readFilters(dict) {
  const m = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dict);
  if (!m) return [];
  const inner = m[1];
  const names = inner.match(/\/[A-Za-z0-9]+/g);
  return names ? names.map(n => n.slice(1)) : [];
}

/** 扫描所有 stream ... endstream 段，按各自 Filter 解码后返回 */
export function collectStreams(buf) {
  const out = [];
  const needle = Buffer.from('stream', 'latin1');
  const endNeedle = Buffer.from('endstream', 'latin1');
  let idx = 0;

  while (idx < buf.length) {
    const s = buf.indexOf(needle, idx);
    if (s < 0) break;

    // "endstream" 里也含 "stream"，要排除
    if (s >= 3 && buf.slice(s - 3, s).toString('latin1') === 'end') {
      idx = s + 6;
      continue;
    }

    let p = s + 6;
    // stream 关键字后应跟 CRLF / LF / CR
    if (buf[p] === 0x0d) p++;
    if (buf[p] === 0x0a) p++;

    const e = buf.indexOf(endNeedle, p);
    if (e < 0) break;

    let end = e;
    // 去掉 endstream 前的换行
    if (end > p && buf[end - 1] === 0x0a) end--;
    if (end > p && buf[end - 1] === 0x0d) end--;

    const raw = buf.slice(p, end);

    // 对象字典在 stream 之前
    const dictStart = Math.max(0, s - 600);
    const dict = buf.slice(dictStart, s).toString('latin1');
    const filters = readFilters(dict);

    let decoded;
    if (filters.length) {
      decoded = applyFilters(raw, filters);
    } else {
      decoded = tryInflate(raw) || raw;
    }
    out.push(decoded);

    idx = e + endNeedle.length;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * 2. ToUnicode CMap 解析
 * ------------------------------------------------------------------ */

function hexToStr(hex) {
  // <4E2D> -> '中'；<0048 0069> -> 'Hi'
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  let s = '';
  for (let i = 0; i + 4 <= clean.length; i += 4) {
    s += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
  }
  return s;
}

/**
 * 从解压后的内容里找出所有 ToUnicode CMap，合并成一张映射表。
 * 返回 { map: Map<number,string>, wide: boolean }
 *   wide = true 表示按双字节码取值（Identity-H 中文 PDF）
 */
export function buildCMap(streams) {
  const map = new Map();
  let wide = false;

  for (const s of streams) {
    const text = s.toString('latin1');
    if (!text.includes('beginbfchar') && !text.includes('beginbfrange')) continue;

    // ---- bfchar：<srcHex> <dstHex> ----
    const charBlocks = text.match(/beginbfchar([\s\S]*?)endbfchar/g) || [];
    for (const blk of charBlocks) {
      const pairs = blk.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g) || [];
      for (const pair of pairs) {
        const m = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/.exec(pair);
        if (!m) continue;
        const code = parseInt(m[1], 16);
        if (m[1].length >= 4) wide = true;
        map.set(code, hexToStr(m[2]));
      }
    }

    // ---- bfrange：<lo> <hi> <dst> 或 <lo> <hi> [<d1> <d2> ...] ----
    const rangeBlocks = text.match(/beginbfrange([\s\S]*?)endbfrange/g) || [];
    for (const blk of rangeBlocks) {
      // 形式 A：<lo> <hi> <dst>
      const reA = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let m;
      while ((m = reA.exec(blk))) {
        const lo = parseInt(m[1], 16);
        const hi = parseInt(m[2], 16);
        if (m[1].length >= 4) wide = true;
        const base = hexToStr(m[3]);
        if (!base) continue;
        const baseCode = base.charCodeAt(0);
        // 防止异常大的区间把内存打满
        if (hi - lo > 65535) continue;
        for (let c = lo; c <= hi; c++) {
          map.set(c, String.fromCharCode(baseCode + (c - lo)));
        }
      }
      // 形式 B：<lo> <hi> [<d1> <d2> ...]
      const reB = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g;
      while ((m = reB.exec(blk))) {
        const lo = parseInt(m[1], 16);
        const arr = m[3].match(/<([0-9A-Fa-f]+)>/g) || [];
        arr.forEach((h, i) => {
          const inner = /<([0-9A-Fa-f]+)>/.exec(h);
          if (inner) map.set(lo + i, hexToStr(inner[1]));
        });
      }
    }
  }

  return { map, wide };
}

/* ------------------------------------------------------------------ *
 * 3. 内容流文本抽取
 * ------------------------------------------------------------------ */

/** 解析 PDF 字面量字符串 (...)，处理 \ 转义 */
function readLiteral(src, start) {
  // src[start] === '('
  let i = start + 1;
  let depth = 1;
  let out = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      i += 2;
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (n === '0' || n === '1' || n === '2' || n === '3' ||
               n === '4' || n === '5' || n === '6' || n === '7') {
        // 八进制 \ddd
        let oct = n;
        while (oct.length < 3 && src[i] >= '0' && src[i] <= '7') { oct += src[i]; i++; }
        out += String.fromCharCode(parseInt(oct, 8));
      } else if (n === '\n') { /* 续行 */ }
      else out += n;
      continue;
    }
    if (c === '(') { depth++; out += c; i++; continue; }
    if (c === ')') {
      depth--;
      i++;
      if (depth === 0) break;
      out += c;
      continue;
    }
    out += c;
    i++;
  }
  return { text: out, next: i };
}

/**
 * 判断字节序列是否更像 UTF-16BE（UCS2）。
 * 典型特征：偶数长度；每两字节构成一个合法码位，且多为 CJK 或 00xx 的 ASCII。
 * 中文 PDF（Identity-H / UniGB-UCS2-H）在没有 ToUnicode 时就是这个形态。
 */
function looksLikeUCS2(raw) {
  if (raw.length < 2 || raw.length % 2 !== 0) return false;
  let good = 0, pairs = 0;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const hi = raw.charCodeAt(i);
    const lo = raw.charCodeAt(i + 1);
    const code = (hi << 8) | lo;
    pairs++;
    if (hi === 0x00 && lo >= 0x20 && lo < 0x7f) good++;              // ASCII in UCS2
    else if (code >= 0x2e80 && code <= 0x9fff) good++;               // CJK
    else if (code >= 0x3000 && code <= 0x303f) good++;               // CJK 标点
    else if (code >= 0xff00 && code <= 0xffef) good++;               // 全角
    else if (code >= 0x2000 && code <= 0x206f) good++;               // 通用标点
    else if (code === 0x000a || code === 0x000d || code === 0x0009) good++;
  }
  return pairs > 0 && good / pairs >= 0.7;
}

/** 把 UCS2（UTF-16BE）字节序列解成字符串 */
function decodeUCS2(raw) {
  let out = '';
  for (let i = 0; i + 1 < raw.length; i += 2) {
    out += String.fromCharCode((raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1));
  }
  return out;
}

/** 把字符串的字节序列解码成 Unicode（优先查 CMap，其次 UCS2，最后 Latin-1） */
function decodeString(raw, cmap) {
  if (!raw) return '';
  if (cmap.map.size > 0) {
    let out = '';
    if (cmap.wide) {
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const code = (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1);
        out += cmap.map.has(code) ? cmap.map.get(code) : '';
      }
    } else {
      for (let i = 0; i < raw.length; i++) {
        const code = raw.charCodeAt(i);
        out += cmap.map.has(code) ? cmap.map.get(code) : raw[i];
      }
    }
    // CMap 只覆盖部分码位时，缺字会变成空串；整段都是空就当 CMap 不适用
    if (out.trim()) return out;
  }
  if (looksLikeUCS2(raw)) return decodeUCS2(raw);
  return raw;
}

/**
 * 从一段内容流（latin1 字符串）里抽取文本。
 * 处理 BT/ET、Tj、TJ、'、"、Td/TD/T*（用于判断换行）。
 */
function extractFromContent(src, cmap) {
  let out = '';
  let i = 0;
  let pendingBreak = false;

  const append = (s) => {
    if (!s) return;
    if (pendingBreak) {
      if (out && !out.endsWith('\n')) out += '\n';
      pendingBreak = false;
    }
    out += s;
  };

  while (i < src.length) {
    const c = src[i];

    // ---- 字符串：可能是 Tj 参数 ----
    if (c === '(') {
      const { text, next } = readLiteral(src, i);
      i = next;
      // 看后面是否为 Tj / ' / "
      const after = src.slice(i, i + 8);
      if (/^\s*Tj/.test(after) || /^\s*'/.test(after)) {
        append(decodeString(text, cmap));
      } else if (/^\s*"/.test(after)) {
        append(decodeString(text, cmap));
      }
      continue;
    }

    // ---- 十六进制字符串：<00480069> ----
    if (c === '<' && src[i + 1] !== '<') {
      const close = src.indexOf('>', i);
      if (close > 0) {
        const hex = src.slice(i + 1, close);
        if (/^[0-9A-Fa-f\s]+$/.test(hex)) {
          let raw = '';
          const clean = hex.replace(/\s/g, '');
          for (let k = 0; k + 2 <= clean.length; k += 2) {
            raw += String.fromCharCode(parseInt(clean.slice(k, k + 2), 16));
          }
          i = close + 1;
          const after = src.slice(i, i + 8);
          if (/^\s*(Tj|'|")/.test(after)) append(decodeString(raw, cmap));
          continue;
        }
      }
      i++;
      continue;
    }

    // ---- TJ 数组：先收进来，遇到 TJ 再整体解码 ----
    if (c === '[') {
      // 找匹配的 ]
      let depth = 1;
      let j = i + 1;
      const parts = [];
      while (j < src.length && depth > 0) {
        const d = src[j];
        if (d === '[') depth++;
        else if (d === ']') {
          depth--;
          if (depth === 0) break;
        } else if (d === '(') {
          const r = readLiteral(src, j);
          parts.push({ t: 's', v: r.text });
          j = r.next;
          continue;
        } else if (d === '<' && src[j + 1] !== '<') {
          const cl = src.indexOf('>', j);
          if (cl > 0) {
            const hex = src.slice(j + 1, cl).replace(/\s/g, '');
            if (/^[0-9A-Fa-f]*$/.test(hex)) {
              let raw = '';
              for (let k = 0; k + 2 <= hex.length; k += 2) {
                raw += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
              }
              parts.push({ t: 's', v: raw });
              j = cl + 1;
              continue;
            }
          }
        } else if (d === '-' || (d >= '0' && d <= '9')) {
          // 数字（字距调整）
          const m = /^-?\d+(\.\d+)?/.exec(src.slice(j));
          if (m) {
            parts.push({ t: 'n', v: parseFloat(m[0]) });
            j += m[0].length;
            continue;
          }
        }
        j++;
      }

      // 后面是 TJ 才算文本
      const after = src.slice(j + 1, j + 8);
      if (/^\s*TJ/.test(after)) {
        let line = '';
        for (const p of parts) {
          if (p.t === 's') line += decodeString(p.v, cmap);
          else if (p.v < -180) line += ' '; // 大的负调整 = 词间距
        }
        append(line);
      }
      i = j + 1;
      continue;
    }

    // ---- 换行信号 ----
    if (c === 'T' && (src[i + 1] === 'd' || src[i + 1] === 'D')) {
      // Td x y / TD x y：看 y 是否为 0
      const m = /^T[dD]\s*(-?[\d.]+)\s+(-?[\d.]+)/.exec(src.slice(i));
      if (m) {
        const dy = parseFloat(m[2]);
        if (Math.abs(dy) > 1) pendingBreak = true;
        i += m[0].length;
        continue;
      }
    }
    if (c === 'T' && src[i + 1] === '*') {
      pendingBreak = true;
      i += 2;
      continue;
    }
    if (c === 'E' && src[i + 1] === 'T' && src[i + 2] === 'T') {
      i += 3;
      continue;
    }

    i++;
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * 4. 对外主函数
 * ------------------------------------------------------------------ */

/**
 * 从 PDF Buffer 提取正文文本。
 * @returns {{ text: string, pages: number, chars: number, hasTextLayer: boolean, encrypted: boolean }}
 */
export function extractPdfText(buf) {
  if (!buf || buf.length < 8) {
    return { text: '', pages: 0, chars: 0, hasTextLayer: false, encrypted: false, reason: 'empty' };
  }

  const head = buf.slice(0, 1024).toString('latin1');
  if (!head.includes('%PDF')) {
    return { text: '', pages: 0, chars: 0, hasTextLayer: false, encrypted: false, reason: 'not-pdf' };
  }

  const encrypted = /\/Encrypt\s/.test(buf.slice(0, Math.min(buf.length, 200000)).toString('latin1'));

  // 页数：数 /Type /Page（排除 /Pages）
  const whole = buf.toString('latin1');
  const pageMatches = whole.match(/\/Type\s*\/Page[^s]/g);
  const pages = pageMatches ? pageMatches.length : 0;

  const streams = collectStreams(buf);
  const cmap = buildCMap(streams);

  const chunks = [];
  for (const s of streams) {
    // 内容流一定是文本操作符堆，快速跳过明显不是的（图片、字体）
    const head2 = s.slice(0, 2048).toString('latin1');
    if (/^\s*(BT|q\s|Q\s|cm\s|[\d.]+\s+[\d.]+\s+Td)/.test(head2) ||
        head2.includes('BT') || head2.includes('Tj') || head2.includes('TJ')) {
      const t = extractFromContent(s.toString('latin1'), cmap);
      if (t.trim()) chunks.push(t);
    }
  }

  let text = chunks.join('\n');

  // 清理：合并多余空行、去掉孤立控制字符
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  // 去重复：部分 PDF 会把同一段文本渲染两遍（阴影/描边）
  text = dedupeLines(text);

  return {
    text,
    pages,
    chars: text.length,
    hasTextLayer: text.length > 40,
    encrypted,
    reason: encrypted ? 'encrypted' : (text.length > 40 ? 'ok' : 'no-text-layer'),
  };
}

/** 相邻完全相同的行只保留一次；连续重复的短行也去重 */
function dedupeLines(text) {
  const lines = text.split('\n');
  const out = [];
  for (const ln of lines) {
    const prev = out[out.length - 1];
    if (prev !== undefined && prev === ln && ln.trim()) continue;
    out.push(ln);
  }
  return out.join('\n');
}

export default { extractPdfText, collectStreams, buildCMap };

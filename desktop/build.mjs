/**
 * 打包桌面版
 * ---------------------------------------------------------------
 * 用法：
 *   cd desktop
 *   npm install
 *   node build.mjs
 *
 * 流程：
 *   1. public/ 三个前端文件 → lib/embed.cjs
 *   2. esbuild 把 server.mjs + lib/pdf.mjs + embed.cjs 打成单文件 CJS
 *   3. electron-builder 出 portable 单文件 exe
 *   4. 复制到仓库根目录
 *
 * 注意：改完 public/ 里的文件必须重新跑一次，否则 exe 里还是旧的内嵌资源。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';

const DESKTOP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DESKTOP, '..');
const SERVER_DIR = path.join(DESKTOP, 'server');
const OUT_EXE = path.join(ROOT, 'Inkwell.exe');

const step = (s) => console.log('\n> ' + s);
const log = (s) => console.log('  ' + s);

/* ---------------------------------------------------------------- 1 */
step('内嵌前端资源');
const FILES = {};
for (const f of ['index.html', 'app.css', 'app.js']) {
  const p = path.join(ROOT, 'public', f);
  const s = fs.readFileSync(p, 'utf8');
  FILES['/' + f] = s;
  log(f + '  ' + (s.length / 1024).toFixed(1) + ' KB');
}
const embedPath = path.join(ROOT, 'lib', 'embed.cjs');
fs.writeFileSync(
  embedPath,
  '/* 由 desktop/build.mjs 生成，请勿手工编辑 */\n'
  + 'module.exports = { FILES: ' + JSON.stringify(FILES) + ' };\n',
  'utf8'
);
log('lib/embed.cjs  ' + (fs.statSync(embedPath).size / 1024).toFixed(1) + ' KB');

/* ---------------------------------------------------------------- 2 */
step('打包服务端');
fs.mkdirSync(SERVER_DIR, { recursive: true });
const bundleOut = path.join(SERVER_DIR, 'bundle.cjs');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'server.mjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: bundleOut,
  external: ['node:*', 'electron'],
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
  logOverride: { 'import-meta': 'silent', 'empty-import-meta': 'silent' },
});
log('server/bundle.cjs  ' + (fs.statSync(bundleOut).size / 1024).toFixed(1) + ' KB');

/* ---------------------------------------------------------------- 3 */
step('准备图标');
const icoPath = path.join(DESKTOP, 'icon.ico');
const icoB64 = path.join(DESKTOP, 'icon.ico.b64');
if (!fs.existsSync(icoPath) && fs.existsSync(icoB64)) {
  // 图标是二进制，仓库里以 base64 存放，构建时还原
  fs.writeFileSync(icoPath, Buffer.from(fs.readFileSync(icoB64, 'utf8').trim(), 'base64'));
  log('从 icon.ico.b64 还原 icon.ico');
}
if (fs.existsSync(icoPath)) {
  log('icon.ico  ' + (fs.statSync(icoPath).size / 1024).toFixed(1) + ' KB');
} else {
  log('没有图标，将使用 electron 默认图标');
}

/* ---------------------------------------------------------------- 4 */
step('electron-builder 打包');
const builderCli = path.join(DESKTOP, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
if (!fs.existsSync(builderCli)) {
  console.error('找不到 electron-builder，先在 desktop/ 执行 npm install');
  process.exit(1);
}

execFileSync(process.execPath, [builderCli, '--win', 'portable', '--x64'], {
  cwd: DESKTOP,
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_BUILDER_BINARIES_MIRROR: process.env.ELECTRON_BUILDER_BINARIES_MIRROR
      || 'https://npmmirror.com/mirrors/electron-builder-binaries/',
    ELECTRON_MIRROR: process.env.ELECTRON_MIRROR
      || 'https://npmmirror.com/mirrors/electron/',
  },
});

/* ---------------------------------------------------------------- 5 */
step('收集产物');
const distDir = path.join(DESKTOP, 'dist');
if (!fs.existsSync(distDir)) {
  console.error('没有找到 dist 目录');
  process.exit(1);
}
const exes = fs.readdirSync(distDir).filter(f => f.endsWith('.exe'));
if (!exes.length) {
  console.error('dist 里没有 exe');
  process.exit(1);
}
for (const f of exes) {
  const p = path.join(distDir, f);
  const size = fs.statSync(p).size / 1024 / 1024;
  log(f + '  ' + size.toFixed(1) + ' MB');
  fs.copyFileSync(p, OUT_EXE);
  log('已复制到 ' + path.relative(ROOT, OUT_EXE).replace(/\\/g, '/'));
}

console.log('\n  完成。\n');

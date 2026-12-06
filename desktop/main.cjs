'use strict';
/**
 * 墨池 Inkwell · 桌面版主进程
 * ---------------------------------------------------------------
 * 启动内置 HTTP 服务（端口由系统分配，不会和别的东西冲突），
 * 然后用应用自己的窗口加载它 —— 全程不开外部浏览器。
 */
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('node:path');

let win = null;
let srv = null;

/**
 * 兼容性处理。
 * 在虚拟机、远程桌面、老显卡驱动上，Chromium 的 GPU 进程常常直接崩掉
 * （exit_code=5），连带渲染进程一起挂，表现就是双击没反应或者白屏。
 * 本应用只渲染文字和简单图形，走软件渲染完全够用，所以直接关掉硬件加速。
 */
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu-sandbox');
app.commandLine.appendSwitch('disable-software-rasterizer');
// 本地工具只加载自己的页面，不需要渲染进程沙盒
app.commandLine.appendSwitch('no-sandbox');

// 排查用：设 INKWELL_DEBUG_PORT=9333 可以接入 DevTools 协议检查页面
if (process.env.INKWELL_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', String(process.env.INKWELL_DEBUG_PORT));
}

// 只允许跑一个实例；第二次启动时把已有窗口提到前面
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

/** 起内置服务。端口传 0，由系统挑一个空闲端口。 */
async function startServer() {
  const serverMod = require(path.join(__dirname, 'server', 'bundle.cjs'));
  const dataDir = path.join(app.getPath('userData'), 'decks');
  srv = await serverMod.boot({
    preferredPort: 0,
    quiet: true,
    dataDir,
  });
  return srv;
}

function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: '文件',
      submenu: [
        { label: '重新载入', accelerator: 'F5', role: 'reload' },
        { type: 'separator' },
        { label: '退出', accelerator: 'Alt+F4', role: 'quit' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '放大', accelerator: 'CmdOrCtrl+Plus', role: 'zoomIn' },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
        { label: '实际大小', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
        { type: 'separator' },
        { label: '全屏', accelerator: 'F11', role: 'togglefullscreen' },
        { label: '开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于墨池',
          click: () => {
            dialog.showMessageBox(win, {
              type: 'info',
              title: '关于',
              message: '墨池 Inkwell',
              detail:
                '第一版 · 桌面版\n\n'
                + '用本机 magpie 网关里的大模型，把教材拆成课件并逐页讲解。\n'
                + '资料与课件全部留在本机。\n\n'
                + 'Electron ' + process.versions.electron
                + ' · Chromium ' + process.versions.chrome
                + ' · Node ' + process.versions.node,
              buttons: ['好'],
            });
          },
        },
      ],
    },
  ]);
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#F3F2ED',
    title: '墨池',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  // 先渲染好再显示，避免白屏闪烁
  win.once('ready-to-show', () => win.show());

  win.on('closed', () => { win = null; });

  // 出问题时给个明确提示，不要留一个白窗口
  win.webContents.on('render-process-gone', (e, details) => {
    if (details && details.reason === 'clean-exit') return;
    dialog.showErrorBox(
      '页面渲染中断',
      '渲染进程异常退出（' + (details && details.reason ? details.reason : '未知') + '）。\n'
      + '请重新打开应用。如果反复发生，可能是显卡驱动或远程桌面环境的问题。'
    );
  });

  win.webContents.on('did-fail-load', (e, code, desc, url) => {
    if (code === -3) return; // 用户主动中断，忽略
    dialog.showErrorBox('页面加载失败', desc + '（' + code + '）\n' + url);
  });

  // 页面里的外链交给系统浏览器，不在应用内开新窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  await win.loadURL(srv.url);
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(buildMenu());

  try {
    await startServer();
    await createWindow();
  } catch (err) {
    const msg = String((err && err.message) || err);
    dialog.showErrorBox(
      '墨池启动失败',
      msg + '\n\n如果反复出现，请确认端口没有被安全软件拦截。'
    );
    app.quit();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});

// 应用退出时把内置服务一起关掉
app.on('before-quit', () => {
  try {
    if (srv && srv.server) srv.server.close();
  } catch { /* 忽略 */ }
});

# Changelog

本项目的所有重要变更都记在这里。格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.0.0] - 2026-12-06

首个完整版本。发布名为 **墨池 Inkwell**，仓库名 `inkwell`。

### 新增

**课件生成**
- 七种课件版式：`cover` 封面、`definition` 定义、`concept` 概念、`formula` 公式、`example` 例题、`compare` 对比、`summary` 总结。模型按教学用途挑选，中间各页强制混合，不会连续三页同一种。
- 页数可自定义，3 到 24 页，快捷按钮与数字输入框联动。
- 要点逐条出现，点击幻灯片可立即全部显示。

**讲解与问答**
- 逐页讲解，节拍为 P（要点）、E（解释）、C（圈概念）、Y（思考路径），难点页追加 B（回到基础）。
- 讲解结构不合格时自动用更严的指令重试一次。
- 鼠标圈画提问：记录完整轨迹，二次贝塞尔平滑，首尾靠近自动闭合，按轨迹包围盒把区域告诉模型。
- 沉浸式全屏：幻灯片铺满并保持 16:9，讲解变底部字幕，圈画提问以浮层弹出。

**资料接入**
- 零依赖 PDF 文本提取，只用 Node 内置 `zlib`。支持 FlateDecode、ASCII85Decode、LZWDecode、RunLengthDecode、ASCIIHexDecode 及链式组合。
- 支持简单字体的单字节编码、Type0 / Identity-H 双字节编码、`ToUnicode` CMap 的 `bfchar` 与 `bfrange` 映射；没有 CMap 时按 UTF-16BE 启发式还原中文。
- 扫描件与加密 PDF 给出明确提示，不静默失败。
- TXT / Markdown 支持 UTF-8 与 GBK；图片走视觉模型转写。

**模型接入**
- 自动发现本机 magpie 网关，列出真实可用模型，识别视觉模型与路由组。
- 支持任何 OpenAI 兼容接口，内置 9 家地址模板：DeepSeek、Kimi、通义千问、智谱 GLM、OpenAI、MiniMax、SiliconFlow、OpenRouter、Groq，另可自定义。
- 模型 ID 以 `providerId:modelName` 命名空间路由；Base URL 结尾带不带 `/v1` 都能识别。
- 密钥存于本机 `data/providers.json`，接口返回时只给 `hasKey` 布尔值，不回传明文。

**界面**
- 液态玻璃浅色主题，深色课件场景，五步线性流程（前一步未完成则后续锁定）。
- 自研 mini-TeX 公式引擎，纯 CSS 渲染分式、根号、上下标、希腊字母，不依赖 KaTeX / MathJax。
- 裸 LaTeX 兜底：识别未加定界符的 `\frac{a}{b}` 并自动包裹；`\vec` `\mathbf` 等纯字形命令丢弃而非当文本输出。
- 五个视图通过 WCAG 对比度审计；七种窗口尺寸 × 五个视图零横向溢出。

**分发**
- Electron 桌面版，electron-builder portable 单文件，自带运行时，双击即可运行。
- 源码方式 `node server.mjs` 起本地服务，零第三方依赖。

### 修复

- 端口固定 5173 导致与其它实例冲突时静默退出 —— 改为监听失败自动改用系统分配的空闲端口，并在出错时留住窗口显示原因。
- 虚拟机 / 远程桌面下 GPU 进程反复崩溃（`exit_code=5`）导致白屏 —— 关闭硬件加速与 GPU 沙盒。
- Windows 上 `path.normalize` 把 `/index.html` 转成反斜杠，与内嵌资源键不匹配，导致便携版 404 —— 查表前统一转回 POSIX 分隔符。
- 快速切页时讲解抽搐 —— `abort` 从未调用、定时器无全局引用，多个播放循环同时写 DOM。引入播放世代号，切页递增，旧循环自行退出；定时器结束后从登记表摘除。
- 页面在后台时 CSS 动画不推进，依赖 `opacity` 的入场动画会把元素永远卡在透明 —— 全部改为只动 `transform`。
- `await requestFullscreen()` 在无头 / 远程桌面环境可能永不 resolve，阻塞后续初始化 —— 改为不等待。
- 对比页右栏在逐条出现时长时间空白 —— 左右同序号条目改为分组，成对出现。
- 模型输出 JSON 被截断时补齐逻辑一律加 `}`，遇数组失配 —— 改为按真实括号栈补齐并支持砍掉悬空成员重试。

[1.0.0]: https://github.com/ShirakawaFM/inkwell/releases/tag/v1.0.0

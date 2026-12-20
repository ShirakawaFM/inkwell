<div align="center">

<img src=".github/media/cover.svg" width="100%" alt="Inkwell · Read / Teach / Annotate" />

**把教材 PDF、讲义或题目照片变成一堂课。墨池逐页讲解，遇到没听懂的地方，直接圈起来问。**

[三步跑起来](#三步跑起来)　 · 　[课件有七种版式](#课件有七种版式)　 · 　[圈画提问](#圈画提问)

</div>

简体中文 · [English](README_EN.md)

![Version](https://img.shields.io/badge/version-1.0.0-blue) ![Platform](https://img.shields.io/badge/platform-Windows-lightgrey) ![Electron](https://img.shields.io/badge/Electron-45-47848F) ![Node](https://img.shields.io/badge/Node.js-22-339933) ![License](https://img.shields.io/badge/license-MIT-green)

> **PDF 在本机解析。** 如果选择在线模型，请求中包含的教材内容或提问会发送给所选服务商。
> 密钥只存在本机 `data/providers.json`，除了发给对应的服务商，不会去别处。
>
> 本项目是个人自用工具，与任何教材出版社、模型厂商都没有关系。

---

## 下载哪个版本

| 版本 | 适合谁 | 说明 |
| --- | --- | --- |
| **`Inkwell.exe`** | 只想用，不想装东西 | 独立窗口程序，自带运行时，双击就跑。约 105 MB |
| **源码** | 想改界面或二次开发 | 需要 Node.js 18+，`node server.mjs` 起本地服务 |

EXE 从 [Releases](../../releases) 下载。源码就在仓库里，见下方「三步跑起来」。

> 不确定就选 **EXE 版**。它不需要 Python、不需要 Node，也不需要浏览器。

---

## 三步跑起来

`① 准备模型`  →  `② 打开程序`  →  `③ 传资料上课`

```bat
:: ① 让模型网关跑起来（二选一）
magpie serve
:: 或者在程序里点「其他服务」，填 DeepSeek / OpenAI / Kimi 的 API Key

:: ② 打开程序
Inkwell.exe

:: ③ 拖一个 PDF 进去，选页数，点开始
```

不用注册、不用登录、不用联网（除非你用的是在线模型服务）。

**完整流程**：接入模型 → 添加资料 → 生成课件 → 翻课件 → 上课提问。五步线性推进，前一步没做完，后面的步骤是锁着的。

🚀 快速开始 · 🎨 课件版式 · 🔌 接入模型 · 🖊️ 圈画提问 · 🖥️ 全屏上课 · 🔧 技术细节 · ❓ 常见问题 · 🌐 [English](README_EN.md)

---

## 它能做什么

| 能力 | 说明 |
| --- | --- |
| **PDF 零依赖解析** | 只用 Node 内置 zlib，不装任何 PDF 库。支持 FlateDecode / ASCII85 / LZW / RunLength，处理 Type0 + ToUnicode CMap 和 UTF-16BE |
| **七种课件版式** | 定义、公式、概念、例题、对比、总结、封面，按教学用途自动挑，不会每页长一样 |
| **逐条出现** | 要点一条一条蹦出来，思路跟得上；点一下幻灯片立刻看全 |
| **圈画提问** | 鼠标在幻灯片上画圈，松手就弹提问框，AI 针对圈出的位置回答 |
| **沉浸式全屏** | 幻灯片铺满屏幕，讲解变字幕，全屏下照样能圈画提问 |
| **多模型接入** | 本机 magpie 之外，任何 OpenAI 兼容接口都能接：DeepSeek、Kimi、通义、智谱、OpenAI、MiniMax、SiliconFlow、OpenRouter、Groq |
| **图片识题** | 拍照或截图上传，视觉模型转成文字再走流程 |
| **公式排版** | 自研 mini-TeX，纯 CSS 渲染分式、根号、上下标、希腊字母，不依赖 KaTeX / MathJax |

---

## 课件有七种版式

这是它和「把文字塞进模板」最大的区别。模型会按教学逻辑挑版式，一节课里混合出现：

| 版式 | 什么时候用 | 长什么样 |
| --- | --- | --- |
| `cover` 封面 | 第一页 | 大标题 + 副标题 + 学科年级 |
| `definition` 定义 | 讲一个定义或定理 | 整段大字陈述，关键词加下划线高亮 |
| `concept` 概念 | 拆解一个概念的几个侧面 | 编号要点，右侧对齐公式 |
| `formula` 公式 | 围绕一个关键公式 | 居中大公式当主角，下方逐条解释各项含义 |
| `example` 例题 | 一道题的分步解答 | 题干框 → 带竖线连接的编号步骤 → 答案框 |
| `compare` 对比 | 两种情况并列（a>0 与 a<0、易混概念） | 左右两栏分色，成对出现 |
| `summary` 总结 | 最后一页 | 卡片网格回顾 |

规矩：中间各页必须混合使用，**不会连续三页同一种**。资料里有例题、有公式推导、有易混点，都会自动安排成对应版式。

一次真实生成的类型分布（9 页）：

```
cover / definition / formula / compare / formula / concept / example / example / summary
```

---

## 接入模型

### 方式一：本机 magpie（默认）

程序会自动发现本机正在运行的 magpie 网关，列出它下面所有模型。带「快」标记的响应明显更快。

> 实测同一任务：`deepseek-v4-flash` 2.3 秒、`glm-5.1` 2.8 秒、`qwen3.6-plus` 16.6 秒、`kimi-k2.6` 50.8 秒。
> 慢的原因是推理模型把预算花在思维链上。程序只取正文、丢弃思维链，但等待时间是实打实的。

列表里的「路由组」（`group/*`、`auto/*`）内部可能挂着不可用的上游，容易返回 502，所以排在最后。

### 方式二：任何 OpenAI 兼容接口

点「其他服务」，选一个服务，填 API Key，测试通过后保存。地址会自动填好：

| 服务 | Base URL |
| --- | --- |
| DeepSeek | `https://api.deepseek.com` |
| Kimi / Moonshot | `https://api.moonshot.cn` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` |
| OpenAI | `https://api.openai.com` |
| MiniMax | `https://api.minimax.chat` |
| SiliconFlow | `https://api.siliconflow.cn` |
| OpenRouter | `https://openrouter.ai/api` |
| Groq | `https://api.groq.com/openai` |

也可以选「自定义」手填任何兼容地址。结尾带不带 `/v1` 都能识别。

模型名前面会带服务标识，例如 `deepseek:deepseek-chat`，程序据此把请求转发到对应服务。服务旁边有删除按钮，移除会连密钥一起删掉。

---

## 圈画提问

上课时按住鼠标左键拖动，会跟着你的轨迹画出平滑曲线，首尾靠近时自动闭合。松手立刻弹出提问框。

**不是画直线** —— 记录的是完整轨迹点，用二次贝塞尔平滑，所以能画出真正的圈。

区域按整条轨迹的包围盒计算，发给模型时会说明「学生圈出的位置在画面里的相对范围：横向 42% 到 62%，纵向 30% 到 40%」，模型据此判断你在问哪一块。

---

## 全屏上课

上课页右上角点「全屏」，或按 `F`。

- 幻灯片铺满屏幕，保持 16:9 比例
- 讲解变成底部字幕，跟着打字同步显示
- 底部悬浮控制条：上一页 / 页码 / 下一页 / 提问 / 退出
- 全屏下圈出位置，提问框以浮层形式从底部弹出，回答流式写进同一浮层
- `Esc` 退出全屏，`←` `→` 翻页

---

## 技术细节

### PDF 解析（`lib/pdf.mjs`，零依赖）

只依赖 Node 内置 `zlib`。踩过的坑：

1. **Filter 链**：多数工具默认 `/Filter [ /ASCII85Decode /FlateDecode ]` 两级编码，只认 Flate 会得到 0 字符。实现了五种解码及链式应用。
2. **无 ToUnicode 的 UCS2**：有的 PDF 不内嵌 CMap，正文是 UTF-16BE 双字节。加了启发式判断（偶数长度 + 70% 码位落在 CJK/ASCII/全角区）。
3. **有 ToUnicode 的 Type0**：解析 `bfchar` / `bfrange`（含数组形式）。

不支持的：扫描件（整页是图片、没有文本层）、加密 PDF。这两种会给明确提示，并建议改用图片上传或粘贴文字。

### 公式排版

自研 mini-TeX，纯 CSS，不依赖外部库。覆盖：`\frac` `\sqrt` `^` `_` 希腊字母 关系符 运算符。

模型经常不写定界符直接混 `\frac{b}{2a}`，所以有 `wrapBareLatex()` 兜底：识别裸命令并补 `\(...\)`，同时跳过已有定界符区间避免二次包裹，`O(n^2)` 这种无命令的不会误判。

`\vec` `\mathbf` `\overline` 这类纯字形命令直接丢弃，不会把命令名当文本打出来。

### 打包成 EXE

```bash
cd desktop
npm install
node build.mjs
```

流程：`public/` 内嵌成 `lib/embed.cjs` → esbuild 打成单文件 CJS → electron-builder 出 portable exe。

> 改完 `public/` 里的文件必须重新打包，否则 exe 里还是旧的内嵌资源。源码方式（`node server.mjs`）不受影响，改完刷新即可。

---

## 目录结构

```
.
├── server.mjs            本地服务：静态托管 + 8 个接口
├── lib/
│   ├── pdf.mjs           零依赖 PDF 文本提取
│   └── embed.cjs         内嵌前端资源（占位文件，打包时覆盖）
├── public/
│   ├── index.html        页面结构
│   ├── app.css           设计系统
│   └── app.js            公式引擎与全部交互
├── desktop/
│   ├── main.cjs          Electron 主进程
│   ├── build.mjs         打包脚本：内嵌资源 → esbuild → electron-builder
│   ├── icon.ico.b64      应用图标（二进制以 base64 存放，构建时还原）
│   └── package.json      electron-builder 配置
├── 启动.bat              源码方式启动
└── README.md
```

生成的课件存在 `data/`（用 exe 时在 exe 旁边；打包版在 `%APPDATA%/inkwell-desktop/decks`）。

---

## 接口

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/status` | 探测 magpie + 已接入的外部服务，返回模型清单 |
| POST | `/api/material` | 解析上传的资料 |
| POST | `/api/courseware` | 生成课件（SSE 流式进度） |
| POST | `/api/teach` | 逐页讲解（SSE） |
| POST | `/api/ask` | 批注问答（SSE） |
| POST | `/api/vision` | 图片识题 |
| POST | `/api/providers/test` | 测试外部服务连通性并拉模型列表 |
| POST | `/api/providers` | 保存外部服务配置 |
| POST | `/api/providers/delete` | 移除外部服务 |

---

## 常见问题

**双击没反应？**
先确认没有别的实例占着端口。程序会自己找空闲端口，但如果 1 秒内启动两次，第二个会直接退出（单实例锁）。

**生成的课件内容很空？**
资料太短。少于 30 个字不给生成。另外推理模型容易把预算花在思考上，换一个带「快」标记的模型试试。

**提示「模型的输出被长度上限截断」？**
页数设太多，或者模型太啰嗦。减少页数，或换成不需要长篇推理的模型。

**讲解说到一半停了？**
点「重讲本页」。程序已经做了结构校验，不合格会自动重试一次，但模型输出有随机性，偶尔还是会漏。

**PDF 上传后说没有文本层？**
那是扫描件。把需要的那几页截图，按图片上传，会走视觉模型。

**密钥存在哪？**
`data/providers.json`，明文。只在本机，删掉那个文件就等于全部清除。

---

## 已知限制

- 只监听 `127.0.0.1`，不对外网开放
- 课件结构由模型生成，标题措辞偶有不理想；页数可在生成前指定（3–24）
- 讲解节拍固定为 P（要点）、E（解释）、C（圈概念）、Y（思考路径），难点页多一条 B（回到基础）
- 公式引擎只覆盖常用子集，不支持矩阵和多行公式
- 打包版在虚拟机 / 远程桌面下已关闭硬件加速，纯软件渲染

---

## License

[MIT](LICENSE)

<img src=".github/media/signature.svg" width="100%" alt="ShirakawaFM" />

<div align="center">

<img src=".github/media/cover.svg" width="100%" alt="Inkwell · Read / Teach / Annotate" />

**Turn a textbook PDF, handout or photo into a guided lesson. Circle anything on a slide to ask a follow-up question.**

[Three steps](#three-steps)　 · 　[The seven layouts](#the-seven-layouts)　 · 　[Connecting a model](#connecting-a-model)

</div>

[简体中文](README.md) · English

![Version](https://img.shields.io/badge/version-1.0.0-blue) ![Platform](https://img.shields.io/badge/platform-Windows-lightgrey) ![Electron](https://img.shields.io/badge/Electron-45-47848F) ![Node](https://img.shields.io/badge/Node.js-22-339933) ![License](https://img.shields.io/badge/license-MIT-green)

> **PDF parsing runs locally.** If you choose an online model, the provider receives the content included in your requests.
> Keys live in `data/providers.json` on disk and go nowhere except the provider you chose.
>
> Personal tool. Not affiliated with any publisher or model vendor.

---

## Which build

| Build | For | Notes |
| --- | --- | --- |
| **`Inkwell.exe`** | Just want to use it | Standalone window app, bundled runtime, double-click to run. ~105 MB |
| **Source** | Want to change the UI or hack on it | Needs Node.js 18+, run `node server.mjs` |

Grab the EXE from [Releases](../../releases). Source is in this repo.

---

## Three steps

`① prepare a model`  →  `② open the app`  →  `③ drop a PDF in`

```bat
:: 1. Start your model gateway (pick one)
magpie serve
::    or click "Other services" in the app and paste a DeepSeek / OpenAI / Kimi key

:: 2. Launch
Inkwell.exe

:: 3. Drag a PDF in, pick a page count, hit generate
```

No sign-up, no login, no network unless you opted into an online provider.

**The flow**: connect model → add material → generate deck → review slides → teach & ask. Five linear steps; later steps stay locked until the earlier ones are done.

🚀 Quick start · 🎨 Layouts · 🔌 Models · 🖊️ Annotation Q&A · 🖥️ Fullscreen · 🔧 Internals · ❓ FAQ · 🌐 [简体中文](README.md)

---

## What it does

| Capability | Detail |
| --- | --- |
| **Zero-dependency PDF parsing** | Only Node's built-in `zlib`. Handles FlateDecode / ASCII85 / LZW / RunLength, Type0 + ToUnicode CMaps, and raw UTF-16BE |
| **Seven slide layouts** | Definition, formula, concept, worked example, comparison, summary, cover — picked by teaching purpose, so no two pages look alike |
| **Progressive reveal** | Bullets appear one at a time so you can follow along; click the slide to show everything at once |
| **Circle to ask** | Drag on the slide, release, type your question. The model knows the relative region you circled |
| **Immersive fullscreen** | Slide fills the screen, narration becomes a subtitle bar, annotation still works |
| **Multi-provider** | Beyond local magpie: any OpenAI-compatible endpoint — DeepSeek, Kimi, Qwen, Zhipu, OpenAI, MiniMax, SiliconFlow, OpenRouter, Groq |
| **Photo to text** | Upload a photo or screenshot; a vision model transcribes it into the flow |
| **Formula rendering** | Hand-rolled mini-TeX in pure CSS — fractions, radicals, sub/superscripts. No KaTeX, no MathJax |

---

## The seven layouts

This is what separates it from "stuff text into a template." The model picks a layout per page based on what that page is teaching:

| Layout | Used for | Looks like |
| --- | --- | --- |
| `cover` | First page | Large title + subtitle + subject/grade |
| `definition` | A definition or theorem | One large statement, keywords underlined |
| `concept` | Breaking a concept into facets | Numbered points with right-aligned formulas |
| `formula` | Around one key formula | Formula dominates the center, terms explained below |
| `example` | A worked problem | Question box → numbered steps joined by a connector → answer box |
| `compare` | Two cases side by side (a>0 vs a<0, easily confused ideas) | Two tinted columns, revealed in pairs |
| `summary` | Last page | Card grid recap |

Mid-deck pages must mix; **three consecutive pages of the same layout are not allowed**. If the source material has a worked problem, a derivation, or a pair of confusable cases, the matching layout gets scheduled.

Real output from one 9-page run:

```
cover / definition / formula / compare / formula / concept / example / example / summary
```

---

## Connecting a model

### Local magpie (default)

The app discovers a running magpie gateway and lists every model under it. Anything tagged **fast** responds noticeably quicker.

> Measured on the same task: `deepseek-v4-flash` 2.3s, `glm-5.1` 2.8s, `qwen3.6-plus` 16.6s, `kimi-k2.6` 50.8s.
> The slow ones are reasoning models burning budget on chain-of-thought. The app only reads `content` and discards `reasoning_content`, but the wall-clock wait is real.

Router groups (`group/*`, `auto/*`) can contain unavailable upstreams and tend to return 502, so they're sorted to the bottom.

### Any OpenAI-compatible endpoint

Click **Other services**, pick a provider, paste a key, test, save. Base URLs are prefilled:

| Provider | Base URL |
| --- | --- |
| DeepSeek | `https://api.deepseek.com` |
| Kimi / Moonshot | `https://api.moonshot.cn` |
| Qwen (DashScope) | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| Zhipu GLM | `https://open.bigmodel.cn/api/paas/v4` |
| OpenAI | `https://api.openai.com` |
| MiniMax | `https://api.minimax.chat` |
| SiliconFlow | `https://api.siliconflow.cn` |
| OpenRouter | `https://openrouter.ai/api` |
| Groq | `https://api.groq.com/openai` |

Model IDs are namespaced as `providerId:modelName` (e.g. `deepseek:deepseek-chat`) so requests route to the right endpoint. Trailing `/v1` is optional.

---

## Annotation Q&A

Hold left mouse button and drag — it follows your stroke as a smooth curve, auto-closing when the ends are close. Release and the question box appears.

**It is not a straight line.** The full trajectory is recorded and smoothed with quadratic Béziers.

The region is the bounding box of that stroke, sent to the model as "the student circled roughly 42%–62% horizontally, 30%–40% vertically," which tells it where to look.

---

## Fullscreen

Click **Fullscreen** on the teaching page, or press `F`.

- Slide fills the screen, keeps 16:9
- Narration becomes a subtitle bar synced with typing
- Floating control bar: prev / page / next / ask / exit
- Circling in fullscreen opens the question box as a bottom overlay; the answer streams into the same overlay
- `Esc` exits, `←` `→` flips pages

---

## Internals

### PDF parsing (`lib/pdf.mjs`, zero dependencies)

Only `zlib`. Problems hit along the way:

1. **Filter chains** — most tools emit `/Filter [ /ASCII85Decode /FlateDecode ]`. Handling only Flate yields zero characters. Five decoders implemented with chain application.
2. **UCS2 without ToUnicode** — some PDFs embed no CMap and store UTF-16BE directly. Heuristic added (even length + 70% of code points in CJK/ASCII/fullwidth ranges).
3. **Type0 with ToUnicode** — parses `bfchar` and `bfrange` in both scalar and array forms.

Not supported: scanned PDFs (no text layer) and encrypted files. Both produce a clear message suggesting image upload or pasted text instead.

### Formula rendering

Hand-rolled mini-TeX in pure CSS. Covers `\frac`, `\sqrt`, `^`, `_`, Greek letters, relations, operators.

Models often omit delimiters and inline raw `\frac{b}{2a}`, so `wrapBareLatex()` detects bare commands, wraps them in `\(...\)`, skips existing delimiter spans to avoid double-wrapping, and leaves `O(n^2)` alone since it has no command.

Pure styling commands like `\vec`, `\mathbf`, `\overline` are dropped rather than printed as text.

### Building the EXE

```bash
cd desktop
npm install
node build.mjs
```

Pipeline: inline `public/` into `lib/embed.cjs` → esbuild bundle to a single CJS file → electron-builder portable target.

> After editing anything in `public/`, rebuild — otherwise the EXE still carries the old inlined assets. Source mode (`node server.mjs`) is unaffected and picks up changes on refresh.

---

## Layout

```
.
├── server.mjs            Local server: static hosting + 8 endpoints
├── lib/
│   ├── pdf.mjs           Zero-dependency PDF text extraction
│   └── embed.cjs         Inlined frontend assets (placeholder, overwritten at build)
├── public/
│   ├── index.html        Markup
│   ├── app.css           Design system
│   └── app.js            Formula engine and all interaction
├── desktop/
│   ├── main.cjs          Electron main process
│   ├── build.mjs         Build script: inline assets → esbuild → electron-builder
│   ├── icon.ico.b64      App icon (binary stored as base64, restored at build)
│   └── package.json      electron-builder config
└── README.md
```

Generated decks go to `data/` (next to the EXE, or `%APPDATA%/inkwell-desktop/decks` in the packaged build).

---

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/status` | Probe magpie + configured providers, return model list |
| POST | `/api/material` | Parse uploaded material |
| POST | `/api/courseware` | Generate a deck (SSE progress) |
| POST | `/api/teach` | Per-page narration (SSE) |
| POST | `/api/ask` | Annotation Q&A (SSE) |
| POST | `/api/vision` | Transcribe an image |
| POST | `/api/providers/test` | Test a provider and list its models |
| POST | `/api/providers` | Save provider config |
| POST | `/api/providers/delete` | Remove a provider |

---

## FAQ

**Double-click does nothing?**
Check for another instance holding the port. The app picks a free port itself, but the single-instance lock makes a second launch within a second exit immediately.

**Generated decks feel thin?**
Material too short — under 30 characters is rejected. Also, reasoning models burn budget on thinking; try one tagged fast.

**"Output truncated by length limit"?**
Too many pages, or the model is verbose. Lower the page count or switch models.

**Narration stops halfway?**
Hit "re-teach this page". There's structural validation with one automatic retry, but model output is stochastic.

**"This PDF has no text layer"?**
It's a scan. Screenshot the pages you need and upload as images — those go through the vision model.

**Where are keys stored?**
`data/providers.json`, plaintext, local only. Delete the file to remove everything.

---

## Known limits

- Binds to `127.0.0.1` only
- Deck content is model-generated; titles are occasionally awkward. Page count is configurable (3–24)
- Narration beats are fixed: P (point), E (explain), C (concept), Y (thinking path), plus B (back to basics) on hard pages
- The formula engine covers a common subset; no matrices or multi-line equations
- Hardware acceleration is disabled in the packaged build (fixes GPU crashes on VMs and remote desktop)

---

## License

[MIT](LICENSE)

<img src=".github/media/signature.svg" width="100%" alt="ShirakawaFM" />

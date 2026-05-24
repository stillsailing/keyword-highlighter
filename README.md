# Keyword Highlighter

一个跨浏览器扩展：在网页中以**下划线**高亮关键词，点击弹出**浮窗**展示术语解释。支持划词右键调用 AI 解释并加入词库、自定义词条与 JSON 配置文件导入导出，并通过浏览器账号**跨设备 / 跨浏览器同步**。

## 技术栈

| 关注点   | 选型                                                                         |
| -------- | ---------------------------------------------------------------------------- |
| 扩展框架 | [WXT](https://wxt.dev)（基于 Vite，一套代码构建 Chrome / Firefox / Edge 等） |
| UI       | React 19 + Tailwind CSS v4                                                   |
| 响应式   | RxJS（存储、浮窗、DOM 变更流的统一原语）                                     |
| 语言     | TypeScript                                                                   |
| 存储     | `browser.storage.sync`（WXT storage `sync:` 区域），同账号自动同步           |
| 包管理   | pnpm                                                                         |

## 目录结构

```
entrypoints/
  background.ts          # 后台 service worker（首次安装打开选项页）
  content/               # 内容脚本：扫描页面、高亮、Shadow DOM 浮窗
    index.tsx            #   编排：高亮 + MutationObserver + 浮窗挂载
    HighlighterApp.tsx   #   React 浮窗组件（Tailwind，运行在 Shadow DOM）
    tooltip-bus.ts       #   页面逻辑 ↔ 浮窗的发布订阅
    style.css
  popup/                 # 工具栏弹窗：快速开关
  options/               # 选项页：词条管理 + 配置导入导出
utils/
  matcher.ts             # 关键词 -> 正则编译与单词边界匹配
  highlighter.ts         # DOM 遍历、<mark> 包裹与还原
  storage.ts             # sync 存储项与有效词库 Observable
  ai.ts                  # 调用 DeepSeek/OpenAI 兼容接口解释术语
  messages.ts            # background ↔ content 消息类型
  config-file.ts         # 配置文件导入/导出/校验
  use-storage-item.ts    # 订阅 sync 存储项的 React Hook
  types.ts
examples/sample-config.json  # 可直接在选项页导入的示例配置
```

## 开发

> 需要 Node ≥ 20.12（WXT 底层的 rolldown 依赖 `node:util.styleText`）。仓库内含 `.nvmrc`，可直接 `nvm use`。本机用 pnpm 由 corepack 管理：`corepack enable pnpm`。

```bash
nvm use               # 切到 .nvmrc 指定的 Node 版本
pnpm install          # 安装依赖（postinstall 会自动执行 wxt prepare）
pnpm dev              # 启动 Chrome 开发模式（热更新）
pnpm dev:firefox      # 启动 Firefox 开发模式
```

`pnpm dev` 会自动打开一个加载了扩展的浏览器实例。

## 构建与打包

```bash
pnpm compile          # 仅类型检查
pnpm build            # 构建 Chrome 版到 .output/chrome-mv3
pnpm build:firefox    # 构建 Firefox 版
pnpm zip              # 产出可上架的 zip
```

## 工作原理

- **高亮**：内容脚本用 `TreeWalker` 遍历文本节点（跳过 `script/style/textarea`、可编辑区域及已高亮节点），将命中的关键词包进 `<mark class="kh-highlight">`。ASCII 词条会做单词边界校验，避免 `API` 命中 `rapidly` 这类子串。
- **会话式高亮（RxJS）**：`effective$.pipe(switchMap(...))` 把每次「设置/词库」变化变成一轮高亮会话，新会话开始前自动拆除上一轮，从根上规避竞态。
- **首屏性能**：全页扫描经 `requestIdleCallback` 分块处理，大页面不阻塞主线程；会话被取消时未跑完的分块也随之中止。
- **动态内容**：`MutationObserver` 喂给一个 RxJS `Subject`，经 `buffer + debounceTime(300)` 在突发结束后批量处理，并对新增节点做祖先去重，避免重复遍历子树。
- **浮窗**：通过 WXT 的 `createShadowRootUi` 把 React + Tailwind 浮窗挂载到 **Shadow DOM**，与页面样式完全隔离；点击高亮词在其附近弹出（基于 `BehaviorSubject` 状态），按 Esc 或点击空白处关闭。
- **AI 划词解释（多领域）**：选中文字右键「使用 AI 解释」，background 先让 AI **分析该词可能涉及的领域**（作为 tags），再解释第一个领域；结果以**候选**形式在浮窗展示。浮窗内可点击不同 tag **按领域分别解释**（按需调用、缓存），可「重新生成」强制重算当前领域，点「添加到词库」才写入。领域列表与各领域解释均按 `local:` 缓存，复用不重复调用。接口地址、模型、API Key 在选项页配置（默认 DeepSeek，可改任意 OpenAI 兼容服务），随账号同步迁移。
- **自动扫描（可选，默认关）**：开启后页面加载时采集**视口可见文本**交给 AI，由 AI 判断其中值得解释的术语（跳过过于简单/常见的词），直接高亮并可点击查看解释。这些为页面级临时词条、不写入词库，与用户词库合并展示（同名以用户词条为准）；结果按文本哈希缓存。
- **动画**：关键词被高亮时有一段入场闪烁（`kh-appear`，配合分块扫描自然形成错落效果）；点击切换不同关键词时浮窗平滑位移（首次出现不滑入）。均遵循 `prefers-reduced-motion`。
- **存储与同步**：设置和用户词条写入 `sync:` 区域（`browser.storage.sync`）。登录同一浏览器账号即跨设备同步；`item$` 把存储项包成 Observable，任何一端改动实时反映到所有打开的页面。
- **词库**：全部为用户自定义（手动添加 / AI 加入 / 导入），无内置默认词库；按 `term`（不区分大小写）合并，同名覆盖，并记录加入时间 `addedAt`。
- **浮窗交互**：header 有拖拽手柄可临时移动浮窗；AI 候选结果在 footer 提供「重新生成 / 添加到词库」；已收录词条展示加入时间。

## 配置文件格式

参见 `examples/sample-config.json`。最小要求：`keywords` 数组，每项含 `term` 与 `definition`；`category`、`link` 可选。导入时按 `term` 大小写不敏感合并，同名覆盖。

## 备注

- 扩展图标：源文件为根目录 `icon.svg`，`pnpm gen:icons` 会用 `@resvg/resvg-js` 导出 `16/32/48/96/128` 到 `public/icon/`（已生成并提交）。改图标只需编辑 `icon.svg` 后重新运行该命令。

> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# dsh-workspace-fusion — 融合实现与证据

> 角色：Planner（实际协调并执行中的集成）。本文件记录已落地实现、验证证据、遗留项。

## 1. 包结构

```
dsh-workspace-fusion/
├─ package.json            # exports "." -> src/index.js, "./client" -> src/client.js；MIT
├─ cordis.patch.yml        # 只插一行 workspace-fusion（不再装 better/coding 两个旧包）
├─ LICENSE                 # MIT，含上游署名说明
├─ NOTICE                  # 上游版权（dsh-better-workspace 0.51.4, dsh-coding-workspace 0.10.1）
├─ test/host-registry.mjs  # 槽位注册测试（node --test）
├─ build-client.py         # 只读 `_ref/` 重新生成 `src/client.js` 的构建脚本
└─ src/
   ├─ index.js             # host 半：better host 面 + coding host 面
   ├─ client.js            # client 半：单文件 browser bundle（由 build-client.py 生成）
   ├─ client.locales.js    # better locale 数据（~308KB）
   ├─ client.styles.js     # better 样式（~36KB）：颜色/发光/描边/呼吸灯
   └─ coding/              # 来自 coding-workspace 0.10.1 的 36 个 host JS 模块（route/tool/解析器）
                            + 来自 better-workspace 0.51.4 的 5 个 host 模块（标题来源/分组/预设）
```

## 2. 融合设计（解决冲突的关键点）

### 2.1 槽位冲突根因与解决
- 原始：`dsh-better-workspace@0.51.4` 的 `src/client.js:8890-8900` 与 `dsh-coding-workspace@0.10.1` 的 `lib/client.js:12973-12984`
  **都** `slots.inject('sidebar.workspaces', ...)`，priority = -1 → 谁渲染不确定。
- 融合：`tools/build-client.py` 对 coding 包中**唯一一处** `ctx.slots.inject("sidebar.workspaces", ...)` 语句包上 `if (false) { ... }`，
  使 coding 不再注册该槽；better 的那一处保留 → 全包唯一 owner（priority -1）。
- coding 模板中其余注册全部保留：`sidebar.right.pane.tab` ×3（workspace / diff / editor body）、
  `sidebar.right.pane.tab.title` ×1、`sidebarRightTabs.register` ×3 个 tab kind（workspace / diff / editor）。
- better 其余注册保留：`conversation.hero.workspace`（priority -1，hero 选择器）、`plugins.bundle.config`（设置卡片）。

### 2.2 运行时生命周期（本轮修复的实际 bug）
- 成稿中发现：若把 coding 的 `(function(){ … })()` 块补在 better 模块 `return {...}` 之后，它在 factory 函数体**执行不到**（return 后代码是死的），
  `globalThis.__dshFusionCodingApply` 恒 undefined → 右栏 tab 0 个。
- 现结构（`tools/build-client.py`）：
  1. coding 整块 IIFE 被移到 `return {\n      name: 'dsh-workspace-fusion',` **之前**（factory 内，求值时同步执行）。
  2. factory 首行声明 `let __fusionCodingApply;`；IIFE 末尾在本闭包内赋 `__fusionCodingApply = applyCoding;`（全局 globalThis 补丁已完全移除）。
  3. `async function fusionApply(ctx)`：先 `await apply(ctx)`（better 的树/设置），再 `__fusionCodingApply(ctx)`（coding 样式注入 + 右栏 tab 注册）。
     两段各自 try/catch：任一半抛错不影响另一半，右栏缺失服务时降级不崩。
  4. `return { name: 'dsh-workspace-fusion', inject: [...], apply: fusionApply }`，factory 正常闭合。
- coding 原 bundle 依赖顶层 `module`/`exports` 的 `__toCommonJS` 导出；融合时为 IIFE 注入 `const module = { exports: {} }; const exports = module.exports;` 保持自足。
- `injectStyles()` 等 DOM 操作仅发生于浏览器；测试用最小 `document` 桩覆盖（getElementById→null、createElement→{style,textContent}、head.appendChild）。

### 2.3 数据源 / 路由 / store 兼容
| 能力 | 数据源/路由 | store 位置（未改路径，用户数据不丢） |
|---|---|---|
| 左树（分组/层级/外观/呼吸灯/hero/settings） | better 原实现原样在 `src/client.js` 前半；`client.styles.js`/`client.locales.js` 同包相对加载 | `localStorage` key `dsh.betterWorkspace.view.v1`（同旧）+ config `statusPulse`/`styling`/`appearance` |
| 显式分组（workspace/session groups） | `POST /api/better-workspace/groups/{snapshot,mutate,migrate}`（`src/coding/group-api.js`），host 已在 `src/index.js` 注册 `registerGroupApi` | `$DSH_HOME/storages/better-workspace/groups.json`（`group-store.js` 路径不变） |
| 标题来源 projection | `sessionProjections.register(title-source)`（zod 懒加载，缺失则降级） | — |
| workspace presets / 继承 | `POST /api/better-workspace/presets/*`（`workspace-presets.js`），host 已注册 `registerWorkspacePresetApi` + `installWorkspacePresetInheritance` + `importLegacyWorkspacePresets` | `$DSH_HOME/storages/better-workspace/presets.json` |
| worktree 节点 / 工具 | host `registerWorktreeList`/`registerWorktreeAdd`（`src/coding/tools/{list,add}.js`）；客户端走 `/dsh-coding-workspace/git-worktrees`、`/lineage` | （inferLineage / lineage store） |
| 右栏面板（资源管理器/Git Changes·Logs/Diff/Edit） | `POST /dsh-coding-workspace/*` 23 条路由（`src/coding/tools/panel-routes.js` 等）；客户端 `fetch('/dsh-coding-workspace/<method>')` 保持原 URL | 原 route 内部 store 路径沿用 |
| coding 客户端展开态 | `localStorage` key `dshw-expanded` 等（同旧） | — |

### 2.4 Host 面（lead 巡检新增要求）
- `src/index.js` 已纳入 better-workspace 的 host 面：`registerTitleSource`、`openPresetStore`/`importLegacyWorkspacePresets`/`installWorkspacePresetInheritance`/`registerWorkspacePresetApi`、`openGroupStore`/`registerGroupApi`。
- coding host 面以 `ctx.effect` 幂等注册并各自 try/catch，单个失败不阻断其它。
- 依赖：`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-session-query`、`@deepseek-ai/dsh-tools`、`zod`（peer/依赖按运行时实际提供；缺 zod 时 title-source 降级）。

## 3. 验证证据

### 3.1 客户端槽位注册（`node --test test/host-registry.mjs`，实测输出）
```
✔ client bundle registers sidebar.workspaces exactly once (single owner)
✔ client bundle registers the coding right-pane tabs (workspace/diff/editor)
✔ client bundle keeps the better-workspace hero picker and settings card
✔ no third-party slot is registered twice
ℹ tests 4 / pass 4 / fail 0
```
测试通过真实读取 `src/client.js` + 桩 `window.__ModuleLoader__` 执行 bundle factory + 调 `apply(mockCtx)`，断言：
- `sidebar.workspaces` 注册恰好 1 次且 `priority === -1`；
- `sidebar.right.pane.tab` 3 个 key = `dsh-coding-workspace` / `dsh-coding-workspace/diff` / `dsh-coding-workspace/editor`（0.10.1 源码中的 `WORKSPACE_TAB_ID`/`DIFF_TAB_ID`/`EDITOR_TAB_ID`），`sidebar.right.pane.tab.title` 1 个；
- `conversation.hero.workspace` 1 次、`plugins.bundle.config` 1 次；
- 所有 `name|key` 无重复注册。

### 3.2 语法 / 结构
- `node --check src/client.js` → exit 0（937 KB 融合 bundle）。
- `node --check src/index.js` → exit 0；`src/coding/**/*.js` 全部 `node --check` 通过（36 个）。
- factory toString 检查（`node _work/planner/structure.mjs`）：`def.id === 'dsh-workspace-fusion'`，`def.factory` 闭合，`length 936795`，包含 `name: 'dsh-workspace-fusion'`、`apply: fusionApply`、`__fusionCodingApply = applyCoding;`。
- bundle 行号：coding `globalThis` 赋值已移除；`__fusionCodingApply = applyCoding;` 在第 22056 行，位于模块 `return {`（第 22070 行附近）之前；`let __fusionCodingApply;` 在第 23 行。

### 3.3 构建可复现
- `python build-client.py`（包根）→ 写出 937,804 字符 `src/client.js`；仅读 `_ref/` 两个上游包，不改它们。

## 4. 已知限制 / 风险（诚实声明）
1. **未做真实浏览器 E2E**：本次验证为 Node 下执行真实 bundle factory/apply + mock ctx/slots；真实桌面 GUI 渲染、视觉样式（颜色/发光/描边/呼吸灯/kbd/动画）需在 DSH Desktop 打开后目视确认。
2. **未直接安装到 desktop profile / 未跑官方 harness 加载实测**：本任务范围只写 workspace 文件；安装步骤见第 5 节。`C:\Users\LongGe\.dsh\profiles\desktop\node_modules` 内第三方包未改。
3. **coding-workspace 0.10.1 不在 desktop profile**：从 npm 下载 tarball 到 `_ref/` 参考；fusion 自带其 host 模块 + 融合 client。其依赖 `@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-session-query`、`@deepseek-ai/dsh-tools`（host）需 DSH 运行时提供；`highlight.js` 等 client 代码在其 bundle 内联，无需外部包。
4. **客户端两套 inject 列表合并**：融合 `package.json` `dsh.client.inject` 取 better 的（含 locale/slots/primitives/conversation/modules/remotes/context-menu）+ coding 的 `@deepseek-ai/dsh-client-ui-sidebar-right`；若宿主版本缺少任一注入服务，可能影响该 bundle 挂载时机，需实际 Desktop 验证。
5. **host 面 `inject`**：改为 `['tools', 'sessionProjections']`（原 better 只需 `sessionProjections`；coding 需 `tools`）。若宿主某服务缺失，整个 host row 可能延迟/失败——已验证 coding host 面注册用 try/catch，但 Cordis 的硬 inject 语义需以真实 harness 为准。
6. **兼容旧配置**：profile 的 `cordis.patch.yml` 旧 `better-workspace` config（`statusPulse`/`styling`/`appearance`）绑定旧 row id；fusion 新 row id 为 `workspace-fusion`，旧外观配置需要迁移（可保留旧 row id `better-workspace` 或拷贝 config 到新 id）。
7. **`theme`/Hero picker**：better client 依据宿主版本能力探测，320 行左右有兼容分支；真实 Desktop 版本需确认。
8. **group diff 与数据兼容**：`groups.json` 路径未变；旧 `better-workspace` 插件行停用后，新 fusion host 的 `openGroupStore` 读取同一文件；若两个插件同时启用会竞争（安装时必须移除旧两个 bundle 行）。

## 5. 安装步骤（待 CEO 执行于真实 Desktop profile）
1. 备份 `C:\Users\LongGe\.dsh\profiles\desktop\package.json` 与 `cordis.patch.yml`。
2. 将 `dsh-workspace-fusion` 打包/复制为 profile 的依赖（例如 `pnpm pack` 后在 profile 目录 `pnpm add file:../../.../dsh-workspace-fusion`，或在 `package.json` dependencies 添加 `"dsh-workspace-fusion": "file:A:/GITHUB_MY_REP/Plugins/dsh-workspace-fusion"`）。
3. 从 `package.json` 的 `dsh.profile.bundles` **移除** `dsh-better-workspace`；**确认没有** `dsh-coding-workspace`（当前 profile 无此包）。新增 `dsh-workspace-fusion`。
4. 删除/注释 `cordis.patch.yml` 中旧 `better-workspace` row 配置（迁移 `statusPulse/styling/appearance` 到新 row 可选）。
5. 重启 DSH Desktop 或刷新应加载 `cordis.patch.yml`（fusion 的 `- insert: workspace-fusion`）；检查日志 `[dsh-workspace-fusion] host half loaded; ...` 与设置页插件卡片。
6. 在侧栏设置中确认工作区树自定义（颜色/图标/Emoji/发光/描边/呼吸灯）、hero 选择器、右栏 Explorer/Git/Diff/Edit、worktree 列表。

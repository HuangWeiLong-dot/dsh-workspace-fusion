> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# dsh-workspace-fusion — Phase 1 源码审计与执行计划 (Planner)

工作目录: `A:\GITHUB_MY_REP\Plugins`（空，仅本计划 + `_ref/` 只读参考副本）
只读参考副本:
- `_ref/better-workspace/` ← 从 desktop profile `node_modules/dsh-better-workspace` (v0.51.4) 复制
- `_ref/coding-workspace/package/` ← npm registry `dsh-coding-workspace` 0.10.1 tarball 解包（该包**不在** desktop profile 里；CEO 提到"已装"，实际 profile 未安装，仅此副本可读）

---

## 1. 源码事实（已读，带行号）

### 1.1 better-workspace@0.51.4 (MIT)
| 事实 | 证据 |
|---|---|
| 注册 `sidebar.workspaces`，**priority -1**，`store: viewStore`，`locale: NS`，组件 `BetterBrowser` | `_ref/better-workspace/src/client.js:8890-8900` |
| 注册 `conversation.hero.workspace`，priority -1，组件 `HeroWorkspacePicker`（仅当存在 `ui.Menu`） | `client.js:8931-8941` |
| 注册 `plugins.bundle.config`，`key: 'dsh-better-workspace'`，组件 `BetterWorkspacePluginCard` | `client.js:8871-8883` |
| 不声明、不占用 `sidebar.workspaces.directoryFlow`（官方保留，靠 ledger 读 occupant） | `client.js:8788-8797, 8885-8889` |
| 宿主 `src/index.js`: `inject = ['sessionProjections']`，注册 title provenance projection、group API、preset API（文件存储 `$DSH_HOME/storages/better-workspace/`） | `index.js:49-113`, `group-store.js:52-54` |
| 客户端仅 require 4 个基线模块: `react`, `@deepseek-ai/dsh-client-store`, `@deepseek-ai/dsh-client-ui-primitives` (+ `react/jsx-runtime`?) | `client.js:22-25` |
| 持久化: `storeKit.defineStore({ persist: 'dsh.betterWorkspace.view.v1', init..., actions... })`；**私有 store 实例** `viewStore.create()`，防第三方 shadow 破坏 props | `client.js:1321-1331, 8801-8816` |
| CSS 在 `src/client.styles.js`（`require.async('./client.styles.js')`），locale 在 `src/client.locales.js` | `client.js:8287-8292` |
| 样式数据流: `prefs.appearance` = `{color, glow, weight, shadow, stroke, strokeWidth, strokeColor}`；`styling` 按 key（`session:<id>` / `workspace:<id>` / `group:<id>`）存 `{color, glow, weight, stroke, strokeWidth, icon}` | `client.js:1327, 1337, 8765+`（`grep`见`profile cordis.patch.yml` 的实际 config 形态） |
| Host 配置 schema (schemastery 懒加载): `statusPulse: boolean default true`, `styling: dict`, `appearance: dict`, 全 `volatile` | `index.js:49-55` |
| bundle patch: `- insert: [{id: better-workspace, name: dsh-better-workspace}]` | `cordis.patch.yml:20-23` |
| 关键特性(验收要保): 左侧树 = 磁盘路径嵌套 + 显式分组(组/会话/工作区成员，存 `groups.json`，带 revision/order) + 颜色/图标/Emoji/发光/描边 + 状态呼吸灯(`statusPulse`) + hero 选择器 + 设置卡片 | `group-store.js` 头注释 L1-42; `client.styles.js` 有 `glow`/`stroke`/`breath` |

### 1.2 coding-workspace@0.10.1 (MIT)
| 事实 | 证据 |
|---|---|
| **同样注册 `sidebar.workspaces`，priority -1**（与 better-workspace 冲突根因），组件 `ProjectTreeBrowser`，`inject: () => ({...actions})` | `_ref/coding-workspace/package/lib/client.js:12973-12984` |
| 右栏: `ctx.sidebarRightTabs.register` 3 个 tab 类型 — `WORKSPACE_TAB_ID`(kind=workspace, keepMounted, guide order 40)、`DIFF_TAB_ID`、`EDITOR_TAB_ID` | `client.js:12995-13068` |
| 右栏 slot 注册: `sidebar.right.pane.tab` 3 次(key=workspace/diff/editor)、`sidebar.right.pane.tab.title` 1 次(key=workspace) | `client.js:13016-13068` |
| `ctx.effect(...)` 包裹每个注册，disposer 由 effect 管理 | `client.js:12995+` |
| 客户端 bundle 形态: 自己一行 `window.__ModuleLoader__.load({id:"dsh-coding-workspace", factory:(require)=>{ var module={exports:{}}; ... ;return module.exports;}})`，单行头 + 尾部 `;return module.exports;}});` | `client.js:1, 13070` |
| bundle 是 esbuild 产物，内含: 左栏 `ProjectTreeBrowser`(offset ~384897)、右栏 `SidePanel`(~280673)、`WorkspaceTabTitle`(~362190)、`DiffBody`(~264669)、`EditorBody`(~267514) | `client.js` 函数定义 grep |
| context 依赖: `ctx.sessions.list`、`ctx.workspaces.list`、`ctx.uiWorkspace`、`ctx.slots`、`ctx.sidebarRightTabs`、`ctx.sidebarRight`、`ctx.effect`、`ctx.locale` | `client.js:12889-13068` |
| 左栏数据源: `setLiveSessionsSource(c.sessions?.list)` / `setWorkspaceSource(c.workspaces?.list)`; `workspaceSnapshot()`、`rowsFromSessionsSnapshot()` | `client.js:6962-7000, 12893-12894` |
| 自己代码里也 `require("react/jsx-runtime")`、`require("@deepseek-ai/dsh-client-ui-primitives")` | `client.js:1600-1607, 2289-2293` |
| HTTP API 前缀 `/dsh-coding-workspace/*`（约 23 个 route: `fs-list`, `fs-read`, `fs-write`, `fs-raw`, `fs-action`, `git-overview`, `git-status`, `git-log`, `git-show`, `git-action`, `git-diff`, `git-changelist`, `git-commit-diff`, `git-tree-status`, `git-worktrees`, `lineage`, `line-notes`, `session-summaries`, `session-fork`, `workspace-note`, `worktree-create`, `worktree-prune`, `repo-info`, `ai-commit-msg`） | `tools/panel-routes.js:18-24, 34..718`; `tools/lineage-route.js` |
| 路由安全: `connectionRejection(ctx, req)` 前置守卫 (401/403)，`assertKnown` 路径白名单，hash/ref 白名单 | `tools/route-guard.js`; `tools/panel-routes.js:10-35` |
| 宿主入口 `lib/index.js`: `inject=['tools']`, 注册 worktree list/add 工具 | `lib/index.js` |
| 宿主 `inject` 与 bundle patch: 4 个 entry (`dsh-coding-workspace`, `-session`, `-fork`, `-session-fork`, `-ai`) | `cordis.patch.yml` |
| 持久化: `localStorage` keys `dshw-expanded`（展开态）、`dshw-*`；另有 `dsh-coding-workspace` client 其余 `state` | `client.js:11315-11325` |
| 右栏面板数据使用 `fetch('/dsh-coding-workspace/<method>')` 与 `fetch('/dsh-coding-workspace/lineage')` | `client.js:7028, 11784` |

### 1.3 冲突与融合结论
1. **唯一冲突**: 两个插件都填 `sidebar.workspaces` 槽 (priority -1)。`sidebar.right.pane.tab*` 不冲突；hero 与 bundle.config 仅 better 占。
2. **融合插件** `dsh-workspace-fusion`（新包，MIT），**只注册一次 `sidebar.workspaces`**（priority -1），组件 = better 的树 + worktree 节点（worktree 数据来自 coding 的 lineage / `git-worktrees` 路由，或宿主侧统一聚合）。
3. **保留 coding 右栏能力**: 3 个 tab 类型 + `sidebar.right.pane.tab`/`.tab.title` 注册 + 其宿主路由。这些完全不碰 `sidebar.workspaces`，不冲突；可作为 fusion 的独立模块（"coding-right-pane"）随 fusion 包一起装，不需要原 coding 插件。
4. **方案边界（不改第三方 node_modules）**: fusion 作为新包放在 workspace 下；`_ref/` 仅作只读参考与真值对照；最终交付是 workspace 内 `dsh-workspace-fusion/`（含 `package.json`、host `index.js`、client bundle、LICENSE(MIT, 保留双方版权)、README、tests）。
5. **安装**: desktop profile 的 `package.json` bundles 中移除 better-workspace、加入 `dsh-workspace-fusion`（通过 workspace/file 依赖或 copy 到 profile node_modules）；保留 `_ref` 原状。

---

## 2. 任务拆解（可执行，带验收标准）

### T0 (Planner, 完成)
- [x] 读两包全部源码关键区（槽位/数据源/路由/store）
- [x] 产出本计划
- 验收: 本文档存在；每个事实带证据行号。

### T1 Host 侧融合包 `dsh-workspace-fusion` (owner: backend-architect / Programmer)
产出:
- `A:\GITHUB_MY_REP\Plugins\dsh-workspace-fusion\package.json` — `name`, `version 0.1.0`, `type: module`, `exports` (`.`, `./client`, `./package.json`, `./cordis.patch.yml`?), `dsh.bundle.patch`, `dsh.client` inject list, `dsh.client.platform: web`, `license: MIT`, `engines.dsh`.
- `cordis.patch.yml` — 单条 insert: `{ id: workspace-fusion, name: dsh-workspace-fusion }`（不再插 better-workspace/coding-workspace 行）。
- `src/index.js` — host 半: `name='dsh-workspace-fusion'`, `inject` 与 Config；**复用 better 的 group-store / preset-store / title-source 逻辑**（拷贝或重新实现同功能），并提供 worktree/lineage 路由或复用 coding 路由注册模块（`registerPanelRoutes`, `registerLineageRoute`, `registerWorktreeList` 等）以让右栏面板可用。
- `LICENSE` — MIT 原文（保留 `Copyright (c) KannaKuron` 与 coding-workspace 作者；如未知则保留节点原文/标准 MIT 声明）。
- 验收: `node --check` 通过；`package.json` JSON 合法；`cordis.patch.yml` 可被 YAML 解析；不修改 `_ref/`。

### T2 Client 侧融合 bundle (owner: frontend-developer)
产出:
- `client/index.js`（或 `src/client.js`）— 单文件浏览器 bundle，`window.__ModuleLoader__.load({ id: 'dsh-workspace-fusion', factory: (require) => { ... return module.exports } })` 形态（与 better 相同参数，注意 better 是 `factory: (require) => { ... }`，coding 是 `factory:(require)=>{var module...; return module.exports}`）。
- 注册（**关键验收**）:
  - `sidebar.workspaces` **唯一一处**，priority -1，组件 = `FusionBrowser`（better 树 + worktree 节点）。**不得**再注册 better 或 coding 原有的 `sidebar.workspaces`。
  - `sidebar.right.pane.tab`（key workspace/diff/editor）+ `sidebar.right.pane.tab.title`（key workspace）—— 来自 coding 的右栏能力。
  - `sidebarRightTabs.register` 3 tab 类型（workspace、diff、editor）。
  - `conversation.hero.workspace` priority -1（better 的 HeroWorkspacePicker）。
  - `plugins.bundle.config` key=`dsh-workspace-fusion`（或保留 `dsh-better-workspace` 兼容旧数据；在 README 注明）。
- worktree 节点数据: 调 `/dsh-workspace-fusion/...`（或沿用 `/dsh-coding-workspace/git-worktrees`、`/lineage`）列出 git worktree，渲染在左侧树内。
- 样式/文案: 复用 better 的 `client.styles.js`（~36KB）和 `client.locales.js`（~308KB）；按需调整 import。
- 验收: `node --check` 通过；静态 AST/文本扫描确认 `sidebar.workspaces` 注册恰好 1 处；bundle 不 import `_ref/` 原插件。

### T3 融合树 UI: worktree 节点 + better 能力共存 (owner: frontend-developer)
- 左树 = better 的磁盘嵌套/显式分组/样式/呼吸灯 + worktree 分组节点（从宿主 `git-worktrees`/`lineage` 数据源取；消息/会话/工作区数据仍走 `ctx.sessions/workspaces` 官方 source）。
- 验收: 单测/快照渲染或 DOM 层测试证明：颜色/图标/Emoji/发光/描边/呼吸灯 与 worktree 节点同时出现；不回归 better 已有功能（回归依据: better 原目录结构不在原包内改动，只在 fusion 内拷贝）。

### T4 测试与验证 (owner: test-automation-engineer)
- 纯逻辑单测（node --test）: 槽位注册表只含 1 个 `sidebar.workspaces` 注册；右栏 3 tab 注册存在；路由注册函数 mount/unmount 对称（effect disposer）；config 解析；`parseWorktreeList`/`git.js` 复用代码的解析器。
- 运行时验证: **不启动/不修改用户 DSH**；可用 mock ctx（对象字面量实现 `slots.inject/register`、`effect`、`locale`、`webServer.register`、`connection`）加载 fusion host + client factory，断言注册清单与 disposer 清理。真实安装/官方 harness 加载作为可选或记为 limit（不能动 `C:\Users\LongGe\.dsh` 第三方包或用户运行状态）。
- 验收: `node --test` 全绿；测试输出保存到仓库 `TEST_EVIDENCE.md`。

### T5 Code Review (owner: code-reviewer)
- 对照验收 1–5 逐条审查；重点: 单 owner、无 `_ref` 污染、MIT 声明、路由守卫是否保留、client bundle 是否语法可解析、未知 `ctx.sidebarRightTabs` 缺失时是否降级不崩。
- 产出 `REVIEW.md`；有阻塞问题回 T2/T3 返工。

### T6 Inspector 验收 (owner: inspector)
- 产出 `INSPECTION.md` 逐条给 pass/fail 与证据；汇总给 CEO。

---

## 3. 依赖排序
- T1（host 基座）→ 可并行 T2/T3（client）
- T2+T3 → T4（测试）
- T4 → T5（评审）→ T6（验收）
- 依赖说明: T2 的 bundle 需 T1 的 `package.json`/exports 对齐；T4 需要最终文件树。

## 4. 已知限制/风险（先声明）
- coding-workspace **未实际安装**在 desktop profile（只取到 npm tarball 参考）；其右栏 UI 依赖 `ctx.sidebarRightTabs`/`ctx.sidebarRight` 宿主服务，fusion 安装到 desktop 时若这些服务缺失需降级（不崩）。
- 无浏览器自动化权限证据；运行时验证以 mock ctx + 静态扫描为主，真实 DSH 官方加载需 CEO 在 UI 里 install/刷新确认。
- better-workspace 的 store `persist: 'dsh.betterWorkspace.view.v1'` 与 profile `cordis.patch.yml` 里的 `better-workspace.config.styling` 是两份状态，fusion 需兼容读取避免用户已有自定义丢失。

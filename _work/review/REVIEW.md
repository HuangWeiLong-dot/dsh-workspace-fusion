> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# dsh-workspace-fusion 代码评审（REVIEW）

> 评审角色：code-reviewer-1（独立于 Planner 的代码评审）｜评审时间：2026-12-18（Asia/Shanghai）｜环境：Windows，Node v26.13.1，Python 3.14.0
> 评审对象：`A:\GITHUB_MY_REP\Plugins\dsh-workspace-fusion`（参考：`_ref/better-workspace` 0.51.4、`_ref/coding-workspace/package` 0.10.1）
> 约束：未修改交付包任何文件；`py_compile` 生成的 `__pycache__/` 已立即删除，包目录与评审前一致。

## 0. 结论（TL;DR）

**结论：需返工（2 个阻塞项）**

| 项 | 结论 | 一句话 |
|---|---|---|
| CEO 验收 1：单一 `sidebar.workspaces` owner | ✅ 通过 | 静态扫描 + 真实 bundle factory 运行：只有 better 那处 `slots.inject('sidebar.workspaces', …)` 生效；coding 那处确实被 `if (false)` 包住，且全包无第二条注册路径 |
| CEO 验收 2：右栏 3 个 tab body + 1 个 title + 3 个 `sidebarRightTabs.register` | ✅ 通过 | 3 个 key 精确匹配；title key = `dsh-coding-workspace`；`sidebarRightTabs.register` 实际被调用 3 次 |
| CEO 验收 3：better 能力保留（hero / 设置卡 / 组 API / preset API / title-source） | ✅ 通过（静态）/ ⚠️ 真机上设置卡与样式受 B1、S3 影响 | 三处 slot 注册都在；三套 host 面都挂；但 chunk 注册 id 与旧 row-id 有缺陷 |
| CEO 验收 4：host 面、inject、`sessionProjections`、路由前缀与持久化兼容 | 🔴 部分不通过（**B2**） | 两家 host 都注册了、路由前缀与 `$DSH_HOME` 路径未变；但 `inject` 列表严重偏小，`dsh-tools`/`zod` 不在包依赖里，裸 import 直接失败；coding 4 个上游 entry 的能力未注册 |
| CEO 验收 5：正确性与隐患（try/catch、缺服务、测试 mock、build 脚本） | ⚠️ 有阻塞项（**B1**）+ 非阻塞建议 | `fusionApply` 兜底有效但过粗；测试 mock 过松，漏掉了 B1；`build-client.py` 留在源码树但内容已过期且有 bug |
| 许可（MIT / NOTICE / 版权） | ✅ 基本通过 | 两家版权在 NOTICE 中保留；`NOTICE` 未列入 `files`，建议补 |
| 清理（`_work/planner/` 调试垃圾） | 💬 非阻塞提醒 | 41+ 个 dbg 脚本等不在交付包内，但建议归档/清理 |

**两个阻塞项**：

- **🔴 B1（必定触发，症状=样式/文案丢失）**：`src/client.styles.js:12` 与 `src/client.locales.js:12` 仍以旧包 id `dsh-better-workspace` 调用 `window.__ModuleLoader__.load({ id: …, factory })`。融合后的实际 owner 是 `dsh-workspace-fusion`，官方 `ClientModuleSystem.importChunk` 期望 chunk 以 `<ownerId>/<fileName>` 注册，因此 `require.async('./client.styles.js')` / `require.async('./client.locales.js')` 会让官方 loader **抛错**：`loaded without registering "dsh-workspace-fusion/client.styles.js" via __ModuleLoader__.load`。`apply()` 里这两个 await 都有 `try/catch`，于是错误只被 `console.warn` 吞掉，表现为：**better 的主题/发光/描边/呼吸灯 CSS 全失、所有 better 文案回退成原始 key 或默认表**。本评审用官方 `dsh-client-modules` 导出的 `ClientModuleSystem.prototype.importChunk` 复现了该异常（详见 §2 B1）。
- **🔴 B2（高风险，需真实宿主确认）**：`src/index.js:36` 的 `inject = ['tools', 'sessionProjections']` 与 `src/coding/**` 实际访问的服务严重不匹配；`src/index.js:52–55` 的 `dependencies` 缺 `@deepseek-ai/dsh-tools`（`tools/list.js:1`、`tools/add.js:1` 静态 import）和 `zod`（`title-source.js:51` 动态 import）。在包目录裸 `import()` 已实测 `ERR_MODULE_NOT_FOUND @deepseek-ai/dsh-tools`。另外 coding 的 4 个上游 entry（`ai-entry` / `fork-entry` / `session-entry` / `session-fork-entry`）没有被 `src/index.js` 注册，AI commit message 路由与 5 个模型工具缺席。对“在真实 Cordis 下 coding 面会不会因未声明 `webServer`/`workspaceRegistry`/`connection` 而抛错”的说明见 §2 B2 与 §1.3（我实测的 Cordis 4.0.4 行为并不像我最初预期的那样必然抛错——但注入列表/依赖/缺 entry 这三件事是确定事实）。

---

## 1. 实测记录（在本机重新执行，不是引用 Planner 的结论）

环境：`node v26.13.1`，`Python 3.14.0`，工作目录 `A:\GITHUB_MY_REP\Plugins\dsh-workspace-fusion`。

### 1.1 交付包自带检查

| 命令 | 结果 |
|---|---|
| `node --test test/host-registry.mjs` | **4 tests / 4 pass / 0 fail**（`✔ single owner`、`✔ right-pane tabs`、`✔ hero+settings`、`✔ no duplicate regs`）；仅一条 `ExperimentalWarning: localStorage is not available…` 噪声 |
| `node --check src/index.js` | exit 0 |
| `node --check src/client.js` | exit 0（22,085 行、959,949 个 UTF-16 码元；按 CRLF 归一为 LF 后 937,864 字符；按码点 937,804，与 FUSION_NOTES 的 937,804 一致） |
| `src/coding/**/*.js` 全部 `node --check` | 41 个文件（coding 36 + better 5），0 失败 |
| `python -m py_compile build-client.py` | exit 0（生成的 `__pycache__/` 已删） |
| 包目录 `node_modules` | **无**（没有任何声明依赖被安装） |

### 1.2 评审探针（位于 `_work/review/`，只读；不属于交付物）

| 探针 | 做了什么 | 结果 |
|---|---|---|
| `probe-degrade.mjs` | 用与 `test/host-registry.mjs` 等价的 mock 加载 fusion bundle → 调 `apply(ctx)`；再逐个删服务/删 DOM/重复 apply | 默认 mock：`sidebar.workspaces ×1`、`right.pane.tab ×3`、`right.pane.tab.title ×1`、`sidebarRightTabs.register ×3`、`<style> ×1`；**删 `sidebarRightTabs`+`sidebarRight`**：better 三件套仍注册、右栏 0 个、warn=`right-pane registrations skipped Cannot read properties of undefined (reading 'register')`；**无 `document`**：better 三件套仍注册、右栏被 catch 成 `document is not defined`；**`apply` 两次**：`sidebar.workspaces ×2`、`right.pane.tab ×6`、tab kinds ×6（不幂等） |
| `cmp*.mjs` | 逐行/逐字符对比融合 bundle 与两个上游 bundle | **better 部分**：`_ref/better-workspace/src/client.js` 8,984 行；融合里行 1–20 与上游逐行相同（0 差异）；行 24–8,971 与上游行 24–8,971 逐行 0 差异；header 处插入 `let __fusionCodingApply;`（行 23）使整体后移 1 行，`id` 在行 21 改名。**（`apply: fusionApply` 的改动发生在文件尾部的 `return {` 区域（22074–22083），不在 8,971 之内；前面 8,971 行只有 header 改动。）**coding 部分**：融合里 `var __create…` 起的 463,607 字符中前 456,452 字符与上游逐字节一致，之后只差 `function applyCoding(ctx) {`；再之后把 `ctx.slots.inject("sidebar.workspaces", …)` 那 291 字符包进 `if (false) { … }`，余下 2,598 字符逐字节一致（仅忽略末尾 `;` 与 LF） |
| 逐文件 SHA-256 | `src/coding/` 下 36 个 coding host 模块 vs `_ref/coding-workspace/package/lib/`（排除 `client.js`：17 个 入口/库 + `tools/` 下 19 个）；5 个 better host 模块 vs `_ref/better-workspace/src/` | **全部一致**；fusion 的 `src/coding/` 恰为 coding 36 + better 5 = 41 个文件，无多余或缺失 |
| `review-probe*.ps1` | 提取注册字面量、路由清单、`ctx.*` 用法 | host 注册 **24 条** `/dsh-coding-workspace/*` 精确路由 + 5 条 authenticated `connection.fetch.register`；client 的 19 个字面 URL 全都能在 host 找到对应；host 中 5 条仅由内部调用（`fs-read` `fs-write` `git-commit-diff` `git-diff` `line-notes`）——不是缺失 |
| `probe-host-entry.mjs` | 用官方全局 CLI 的 `node_modules` 作为解析根（只读），执行**真实** `src/index.js` 的 `apply(recordingCtx)` | 日志：`host half loaded; title provenance projection registered; workspace preset inheritance armed; preset store API registered; group store API registered; coding host faces 8/8`。记录到：1 个 `sessionProjection betterWorkspace/titleSource`；2 个 tool（`worktree_list`、`worktree_add`）；24 条 exact 路由（`fs-list` … `workspace-note`）；5 条 fetch 路由（presets list/set、groups snapshot/mutate/migrate）；`ctx.inject` ×4、`ctx.effect` ×26 |
| `probe-real-cordis*.mjs` / `probe-cordis-*.mjs` | 用官方 `@deepseek-ai/cordis@4.0.4` 的 **真实 `Context`** 挂 `root.plugin(fusion)`（`DSH_HOME` 指向临时目录，不触真实数据） | 只 provide `tools`+`sessionProjections`+`logger` 时：`fiber.state: 2`（active）；`tools: ["worktree_list","worktree_add"]`；`projections: ["betterWorkspace/titleSource"]`；无警告。另 provide `webServer`+`workspaceRegistry`+`connection` 后：注册 24 条 route + 2 条 authenticated fetch（presets list/set）+ 1 条 prefix（groups），`fetchRoute` 共 5 条，无警告，`fiber.state: 2` |
| `probe-cordis-semantics.mjs` / `probe-cordis-detail.mjs` | 探测 Cordis 4.0.4 对**未注入**服务属性访问的行为 | **重要更正**：`ctx.webServer`（服务在根上存在、本 fiber 未 inject）→ 返回 object（不抛）；`ctx.connection`（仅存在于父级/未在本 fiber 可见）→ **抛** `cannot get property "connection" without inject`；`ctx.sessions?.scope` 形式对缺失服务也抛（可选链不豁免）；`ctx.get('webServer')` 永远安全 |
| `chunk-runtime-check.mjs` | 加载官方 `dsh-client-modules/lib/client.js` 导出的真实 `ClientModuleSystem.prototype.importChunk`，模拟 owner=`dsh-workspace-fusion` 请求 `./client.styles.js`，执行真实 chunk 脚本 | 抛 `client-modules: bundle /plugins/dsh-workspace-fusion/client.styles.js?rev=testrev loaded without registering "dsh-workspace-fusion/client.styles.js" via __ModuleLoader__.load`；注册表残留 `dsh-better-workspace/client.styles.js` → **B1 的直接运行证据** |

> 说明：真实 Cordis 探针里，coding 面的 `ctx.effect(...)` 都成功执行了——这是因为 `root.provide('webServer', …)` 后这些服务在**同一根上下文**可见，不是“没抛”就说明 inject 声明正确。`probe-cordis-detail.mjs` 证明：服务如果只在父层而本 fiber 未声明，访问会抛；在真实加载器里 fusion row 是嵌套在 loader 子上下文里的，且服务是 `Service` 实例（带注入追踪）。所以 §2 B2 的结论以“未声明 + 缺依赖 + 缺 entry”三项事实为准，并建议用真实 DSH Desktop / 真 loader 再验一次。

### 1.3 真实 Cordis 4.0.4 的 inject 语义（用于 B2 的边界说明）

- `cordis/lib/index.js:676`：Proxy 的 `get` 对不可见服务抛 `cannot get property "${prop}" without inject`。
- 实测：服务**在本 fiber 的父上下文中由同一个 root 提供**时，未 inject 也能读到（`ctx.webServer` 返回 object）；服务在**更高层/不同 isolate**、本 fiber 无法沿链解析时才抛。`ctx.sessions?.scope()` 这种可选链不会豁免。
- `inject` 是**等待门控**：`_refresh()`（1317–1328）里缺任一 inject 服务 → `_setEpoch(INACTIVE)`，`_reload` 不运行（1349–1363）；提供后自动重跑 apply。所以**硬 inject 写多了会把整个 row 挂死**（上游 better 的注释明确说不能把可选服务放进硬 inject：`_ref/better-workspace/src/client.js:8974–8978`（“a hard inject of anything optional pends this whole bundle forever”），原样保留在融合 `src/client.js:8976–8978` 附近的同一段注释里）。

---

## 2. 阻塞项（必须修）

### 🔴 B1 — `client.styles.js` / `client.locales.js` 仍注册为旧包 id，官方 loader 拒绝 → 样式/文案丢失

**证据**
- `dsh-workspace-fusion/src/client.styles.js:11–12`：
  ```
  window.__ModuleLoader__.load({
    id: 'dsh-better-workspace',
  ```
- `dsh-workspace-fusion/src/client.locales.js:11–12`：同样 `id: 'dsh-better-workspace'`。
- 融合主 bundle 的 id 已改为 `dsh-workspace-fusion`（`src/client.js:21`），而 `require.async('./client.locales.js')` 在 `src/client.js:8288`、`require.async('./client.styles.js')` 在 `src/client.js:8293` 被调用；两处都只有 `catch { console.warn('[dsh-better-workspace] … chunk failed to load', …) }`（8289–8290、8295–8296），**失败即静默**：`localeTables` 保持 `null`，`CSS_TEXT` 保持默认，`apply` 继续把 slot 都注册上。
- 官方（本机 `C:\Users\LongGe\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\dsh-client-modules\lib\client.js`）：
  - `makeRequire`（697–715）：`require.async('./x')` → `importChunk(ownerId, 'x')`，`ownerId` 即加载该 bundle 的模块 id（`dsh-workspace-fusion`）。
  - `chunkId(ownerId, fileName)`（476–478）= `${ownerId}/${fileName}`。
  - `importChunk`（717–739）：加载脚本后检查 `this.factories.has(id)`，没有就抛 `client-modules: bundle ${url} loaded without registering "${id}" via __ModuleLoader__.load`。
  - `register(registration)`（569–580）：`registration.chunk === undefined` 时以 `stripClientSuffix(registration.id)` 作为 key。两个 chunk 传的是 `id: 'dsh-better-workspace'`，于是被登记为 `dsh-better-workspace`（不是 `dsh-workspace-fusion/client.styles.js`）。
- 评审探针 `chunk-runtime-check.mjs` 用官方 `ClientModuleSystem.prototype.importChunk` 复现了上述异常（见 §1.2）。
- 上游 `_ref/better-workspace/src/client.styles.js:12` 与 `client.locales.js:12` 本来就是 `dsh-better-workspace`——融合时只改了主 bundle 的 id，**漏改两个 chunk**。
- 单测为什么没抓到：`test/host-registry.mjs:89–99` 的 `asyncRequire` 用 `new Function('module','exports','require', text)(m, m.exports, base)` 直接执行 chunk 源码并 `return m.exports`（永远返回 `{}`）；chunk 内部调用的 `window.__ModuleLoader__.load` 在测试里只是覆盖了 `registered` 变量，没被检查其 id 是否等于 owner。因此测试认为 chunk “成功”并返回空对象。

**修复建议**
1. 在 `build-client.py` 生成 `client.styles.js` / `client.locales.js` 时（或直接在这两个文件里）把 `id: 'dsh-better-workspace'` 改为与 owner 一致的 chunk id。按官方 `chunkId(ownerId, fileName)` 约定，最稳妥的是注册 `{ id: 'dsh-workspace-fusion', chunk: 'client.styles.js', factory }`（`register()` 会把 chunk 拼成 `dsh-workspace-fusion/client.styles.js`）——等价地也可写 `id: 'dsh-workspace-fusion/client.styles.js'` 且不带 chunk（`stripClientSuffix` 只裁掉 `.js` 后缀，不裁 `/client.styles`）。**请以官方 `ClientModuleSystem.importChunk` 实测为准**，两种形式至少验证一种能通过 `importChunk`。
2. 把评审探针 `chunk-runtime-check.mjs` 的路径做成正式用例（或至少在现有 `asyncRequire` 桩里断言：`require.async('./client.styles.js')` 返回带非空 `CSS_TEXT` 的对象，`locales` 返回带 `zh`/`en` 的对象，且 `window.__ModuleLoader__.load` 被调用的 id 以 `dsh-workspace-fusion` 开头）。
3. 顺手在 FUSION_NOTES §3.1 的测试证据里补一条 chunk 加载断言。

### 🔴 B2 — Host `inject`/依赖/注册面不匹配（裸 import 失败；真实 loader 下 coding 面有挂不上的风险）

**证据（确定项）**
1. `dsh-workspace-fusion/src/index.js:36`：`export const inject = ['tools', 'sessionProjections']`。
2. `dsh-workspace-fusion/package.json:52–55`：
   ```json
   "dependencies": {
     "@deepseek-ai/dsh-home-paths": "0.2.2-rc.1",
     "@deepseek-ai/dsh-session-query": "0.2.2-rc.1"
   }
   ```
   `peerDependencies` 只有 `@deepseek-ai/cordis` 与 `@deepseek-ai/dsh`。**缺 `@deepseek-ai/dsh-tools`**（`src/coding/tools/list.js:1`、`add.js:1` 第一行静态 `import { defineTool } from '@deepseek-ai/dsh-tools'`）**与 `zod`**（`src/coding/title-source.js:51` 动态 `import('zod')`，缺了会降级但 FUSION_NOTES §2.4 自己列了 zod 却没写进包清单）。在包目录（无 node_modules）`import('file:///…/dsh-workspace-fusion/src/index.js')` 实测：`ERR_MODULE_NOT_FOUND Cannot find package '@deepseek-ai/dsh-tools' imported from …/src/coding/tools/list.js`。FUSION_NOTES §4.2 说“未直接安装到 desktop profile”，因此这份包目前**无法从自身依赖解析**——除非宿主 profile 把 `dsh-tools` 等提升到可达处（上游 `_ref/coding-workspace/package/package.json` 的 devDeps 里 `@deepseek-ai/dsh-tools` 也只是 devDependency，靠应用运行时提供）。
3. `src/index.js:95–113` 只注册 8 个函数。对照上游 `_ref/coding-workspace/package/lib/` 的 4 个 entry：
   - `index.js`（`worktree_list`、`worktree_add`）→ ✅ 已注册（`registerWorktreeList`、`registerWorktreeAdd`）
   - `fork-entry.js`（`project_fork`、`worktree_remove` 两工具 + lineage/prune/workspace-create/panel 路由）→ ❌ **`registerProjectFork`、`registerWorktreeRemove` 未被调用**（`src/coding/tools/fork.js`、`remove.js` 存在但无任何 import）
   - `session-entry.js`（`session_list`、`session_read`）→ ❌ 未注册（`src/coding/tools/session.js` 无调用方）
   - `session-fork-entry.js`（`session_fork` 工具 + 路由 `session-fork-route`、`session-summaries-route`）→ ❌ **`registerSessionFork` 未被调用**（两个路由已单独注册）
   - `ai-entry.js`（`/dsh-coding-workspace/ai-commit-msg`）→ ❌ 完全未注册（`src/coding/ai-entry.js` 无调用方；客户端也无 URL 字面量，所以 UI 按钮大概率不存在，但 host 功能缺失）
   合计 5 个模型工具缺席（`project_fork`、`worktree_remove`、`session_list`、`session_read`、`session_fork`）、1 条 HTTP 路由缺席（`ai-commit-msg`）。
4. 被注册的 8 个面（`panel-routes`、`lineage-route`、`session-summaries-route`、`session-fork-route`、`prune-route`、`workspace-create-route` 及其共享的 `tools/route-guard.js`、`tools/known-paths.js`）实际读取的 `ctx.*`（评审脚本全量扫描）：`webServer`、`workspaceRegistry`、`connection`、`sessionQuery`、`agents`、`tools`、`effect`，共 7 个超出 `inject` 的两项。具体：
   - `src/coding/tools/panel-routes.js:32` `ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/dsh-coding-workspace/fs-list', … }))`（同文件另有 16 条）
   - `src/coding/tools/route-guard.js:15` `const conn = ctx.connection;`（每个路由 handler 入口调用 `connectionRejection(ctx, req)`，且函数内有 `catch { return null }`，所以路由调用期**不会崩**，只会缺失鉴权检查）
   - `src/coding/tools/prune-route.js:60` `ctx.workspaceRegistry.resolveByPath(...)`、`:96` `ctx.workspaceRegistry.delete(wsId)`（在 handler 内、有 try/catch）
   - `src/coding/tools/workspace-create-route.js`：多处 `ctx.workspaceRegistry`（在 handler 内）
   - `src/coding/tools/session-fork-route.js:61` `ctx.agents.create({...})`、`:73` `ctx.workspaceRegistry.resolveByPath(...)`、`:40` `ctx.sessionQuery.readSession(...)`（在 handler 内）
   - `src/coding/tools/session-summaries-route.js`：`ctx.sessionQuery`（在 handler 内）
   - `src/coding/tools/known-paths.js:21` `ctx.get('workspaceRegistry')`（安全，返回 undefined 后 `registryPaths=[]`，纯 registry 注册的工作区会误判越界——上游注释也指出这是针对未 inject 的 workaround）
5. 真实 Cordis 4.0.4 行为（§1.3 实测）：服务在同一 root 提供时未声明也能读到；跨层/不可见才抛。真实加载器里 fusion 是 `loader` 下的子 fiber，`webServer`/`workspaceRegistry`/`connection` 等是 `Service` 实例（`dsh-host-webserver` 的 `super(ctx, "webServer")`；`dsh-workspace` 的 `super(ctx, "workspaceRegistry")`），**不保证**在同一 scope 可读。如果不可见：`ctx.webServer.register` 会在 `ctx.effect(() => …)` 内抛 → 被 `src/index.js:107–112` 的 `try/catch` 吞掉，该 register 会计 `codingOk` 不增，后续 register 仍继续——这时表现为**某些路由组整套缺席**（例如 panel-routes 整组没有，右栏 fs-list/git-* 全 404），`宿主日志只剩一行 warn 与编码数 < 8/8`。
6. `inject` 是硬门控：若把上面缺的服务全补进 `inject`，在不提供这些服务的组合（如 headless / 非 web）中，整条 fusion row（含 better 半边）会 pending——这正是上游 better 刻意避免的。上游四个 coding entry 各带自己的 inject 列表（`ai-entry.js:24–26`、`fork-entry.js:15`、`session-entry.js:9`、`session-fork-entry.js:13` 的注释均说“缺服务本 entry 缺席、不拖累同包其它 entry”）。

**修复建议**
1. 推荐：在 `src/index.js` 中把 coding 半边挂成**子 fiber**，例如 `ctx.plugin({ name: 'dsh-workspace-fusion-coding', inject: ['tools','webServer','workspaceRegistry','connection','sessionQuery','agents', …], apply: (c) => { …8 个 register(c)… } })`（或按上游拆成 4 个子 fiber，各用自己的 inject），better 半边留在根 `apply`（根 `inject` 保持 `['sessionProjections']`；`tools` 只在 coding 子 fiber 需要）。缺服务只会让对应子 fiber pending，不拖垮另一家。
2. 如保留单 fiber：`inject` 至少扩为实际使用的并集，并在文档写清“不支持 headless / 缺服务时整行 pending”。
3. `package.json`：把 `@deepseek-ai/dsh-tools` 加入 `dependencies`（上游 coding 也只在 devDeps 声明它，靠运行时提供；但 fusion 不能指望 profile 提升，应显式声明），`zod` 加入 `peerDependencies`+`peerDependenciesMeta.zod.optional` 或 `dependencies`。
4. 补齐（或明确声明不移植）`registerProjectFork`、`registerWorktreeRemove`、`registerSessionFork`、`registerSessionList`、`registerSessionRead` 与 `ai-entry`——它们的 `inject` 各自不同，适合各自子 fiber。
5. 给 `src/index.js` 增加真实 Cordis 冒烟测试（本评审的 `probe-real-cordis*.mjs` 可改造成正式用例），断言 `tools.register` 的次数（2 或补齐后更多）、`webServer.register` / `connection.fetch.register` 的路由计数，以及 `fiber.state === 2`。
6. `src/index.js:115–120` 的日志可保留，但建议在某个 register 抛错时把错误对象一起 `warn` 出去（现在只输出 `error.message`），方便定位。

---

## 3. 逐项核对（给 CEO 验收用的要点）

### 3.1 单一 owner：`sidebar.workspaces` 只由 fusion 注册（✅）

- 唯一的有效注册：`src/client.js:8918` `slots.inject('sidebar.workspaces', guarded('sidebar.workspaces', { name: 'sidebar.workspaces' (8921), priority: -1 (8922), store: viewStore, inject: browserInjected, locale: NS }, BetterBrowser))`（行 8918–8928）。
- coding 自己的注册被禁用：`src/client.js:21955` 注释 + `21956` `if (false) {` … `21968` `);`，`21969` `}`；块内 `ctx.slots.inject("sidebar.workspaces", () => ctx.slots.register({ name: "sidebar.workspaces", priority: -1, inject: () => ({ ...actions }) }, ProjectTreeBrowser))`（21957–21968）。
- 全文件 `sidebar.workspaces` 出现仅剩：注释（8978 的融合段说明、21955 的禁用说明）、`slots.entries('sidebar.workspaces')` 等只读查询（695、4854、8787、8795、8817）、以及被 `if (false)` 包住的 21958。`attachRightPane` 在 bundle 中只出现在注释 8979，**不存在第二个注册实现**。因此不会从其它路径复活。
- 运行验证：bundle factory 执行 → `def.id === 'dsh-workspace-fusion'` → `apply(ctx)` 注册 `['plugins.bundle.config','sidebar.workspaces','conversation.hero.workspace','sidebar.right.pane.tab']`，`sidebar.workspaces` 恰好 1 次且 `priority === -1`。

### 3.2 右栏 tab 与 tab 类型（✅）

| 注册 | 位置 | key / id |
|---|---|---|
| `sidebarRightTabs.register` workspace | `src/client.js:21980–21998` | `id: WORKSPACE_TAB_ID`（`dsh-coding-workspace`），`kind: 'dshw-workspace'`，`keepMounted: true`，guide order 40 |
| `sidebar.right.pane.tab` workspace body | `src/client.js:22000–22007` | `{ name: "sidebar.right.pane.tab", key: WORKSPACE_TAB_ID, locale: LOCALE_NS }` → `SidePanel` |
| `sidebar.right.pane.tab.title` | `src/client.js:22010–22014` | `{ name: "sidebar.right.pane.tab.title", key: WORKSPACE_TAB_ID }` → `WorkspaceTabTitle` |
| `sidebarRightTabs.register` diff | `src/client.js:22018–22025` | `id: DIFF_TAB_ID`（`dsh-coding-workspace/diff`），`kind: 'dshw-diff'`，priority `extension`，patterns `dsh-resource://dshw-diff/**` |
| `sidebar.right.pane.tab` diff body | `src/client.js:22028–22032` | key `DIFF_TAB_ID` → `DiffBody` |
| `sidebarRightTabs.register` editor | `src/client.js:22037–22044` | `id: EDITOR_TAB_ID`（`dsh-coding-workspace/editor`），`kind: 'dshw-editor'`，patterns `dsh-resource://dshw-file/**` |
| `sidebar.right.pane.tab` editor body | `src/client.js:22047–22051` | key `EDITOR_TAB_ID` → `EditorBody` |

- 常量定义在 `src/client.js:19719–19723`（`WORKSPACE_TAB_KIND = "dshw-workspace"` 等）；与上游 `_ref/coding-workspace/package/lib/client.js:10736–10741` 一致。
- 运行验证：`sidebar.right.pane.tab` 的 key 排序后恰为 `['dsh-coding-workspace','dsh-coding-workspace/diff','dsh-coding-workspace/editor']`；`sidebar.right.pane.tab.title` 恰 1 个且 key 为 `dsh-coding-workspace`；`sidebarRightTabs.register` 调 3 次（本评审探针记录器计数）。
- 上游 `ctx.inject([...])` 硬列表里含 `sidebarRightTabs`/`sidebarRight` 等；融合的 `define` 注入被 `fusionApply` 取代，改为 `try { codingApply(ctx) } catch (warn)` 兜底，因此缺 `sidebarRightTabs` 时右栏整段跳过但不崩（探针 S2 已实证 better 仍注册）。

### 3.3 better 能力保留（✅ 静态 + 探针；真机受 B1/S3 影响）

- hero：`src/client.js:8959` `slots.inject('conversation.hero.workspace', guarded('conversation.hero.workspace', { name: 'conversation.hero.workspace', priority: -1, store: viewStore, inject: heroInjected, locale: NS }, HeroWorkspacePicker))`；位于 `if (typeof ui.Menu === 'function')`（8938）内；上游 `_ref/better-workspace/src/client.js:8958–8968` 原样。
- 设置卡：`src/client.js:8898–8909` `slots.inject('plugins.bundle.config', guarded('plugins.bundle.config', { name: 'plugins.bundle.config', key: 'dsh-better-workspace', locale: NS, store: viewStore, inject: … }, BetterWorkspacePluginCard))`。**`key` 仍是旧包名 `dsh-better-workspace`**（8902）——若宿主按包名把 bundle 配置页与插件绑定，这里可能对不上；建议确认后改为 `dsh-workspace-fusion`（或保持旧 key 并在文档说明）。列入 S3。
- 组 API：host `src/index.js:85–91` `openGroupStore({ warn })` → `registerGroupApi(ctx, groupStore, { warn })`；客户端 `src/client.js:1635` `GROUP_API = '/api/better-workspace/groups'`，调用 `snapshot/mutate/migrate`（group-api.js 4 处路由：`GROUP_METHODS = ['snapshot','mutate','migrate']`）；host 走 `ctx.inject(['webServer'], child => …)` 并优先用 `child.get('connection').fetch.register`（authenticated），无则回退 `webServer.register({kind:'prefix', path: GROUP_API_PREFIX})` 的 Node 路由（带 Host/Origin 同源校验 `trustedNodeRequest`）。**前缀与旧版一致。**
- preset API：`src/index.js:74–83` `installWorkspacePresetInheritance` + `registerWorkspacePresetApi`；客户端 `src/client.js:1553` `PRESET_API = '/api/better-workspace/presets'`，`/list`、`/set`；host `workspace-presets.js:38` `PRESET_API_PREFIX = '/api/better-workspace/presets'`，同样 authenticated-first + prefix 回退。**前缀一致。**
- title-source：`src/index.js:63` `await registerTitleSource(ctx, log)`；`src/coding/title-source.js:48–65`：`import('zod')`（无则 log 并 `return false`），`await ctx.sessionProjections.register(titleSourceProjection(z))`（key `'betterWorkspace/titleSource'`，`stateVersion: 1`，wire `viewSchema`）。`sessionProjections` 在 `inject` 内，已处理。客户端保留 `sessionProjections` 的 use（`'betterWorkspace/titleSource'` 在 client 里的读取点由 better 原码保留）。
- 运行验证：探针记录 `sessionProjection betterWorkspace/titleSource` ✓；真实 Cordis 探针里 `proj: betterWorkspace/titleSource` ✓。

### 3.4 Host 面 / inject / 路由与持久化兼容（🔴 部分不通过，见 B2）

**已注册（`src/index.js:62–113`）**
- better：`registerTitleSource`、`openPresetStore` → `importLegacyWorkspacePresets` → `installWorkspacePresetInheritance` → `registerWorkspacePresetApi`、`openGroupStore` → `registerGroupApi`；store 打不开时 `warn` 降级（66–70、85–90）。
- coding：`worktree-list`、`worktree-add`、`panel-routes`、`lineage-route`、`session-summaries-route`、`session-fork-route`、`prune-route`、`workspace-create-routes`（8 个；每项独立 `try/catch`，失败只 `warn` 并继续）。

**路由前缀与旧版一致（✅）**：24 条 `/dsh-coding-workspace/*`（`panel-routes.js` 17 条、`lineage-route.js:19` lineage、`session-fork-route.js:20` session-fork、`session-summaries-route.js:14` session-summaries、`prune-route.js:40` worktree-prune、`workspace-create-route.js:20/53/144` repo-info/worktree-create/workspace-note）；`group-api.js:16` 与 `workspace-presets.js:38` 的 `/api/better-workspace/*` 未变；client `src/client.js` 中 19 个 `/dsh-coding-workspace/<x>` 字面量与 host 注册表一一对上（脚本核对）。

**持久化路径与旧版一致（✅，模块逐字节同上游）**：
- `$DSH_HOME/storages/better-workspace/groups.json`（`src/coding/group-store.js:51–55`）
- `$DSH_HOME/storages/better-workspace/presets.json`（`src/coding/preset-store.js:29–33`）
- lineage：`$DSH_HOME/worktree-lineage.json`、`$DSH_HOME/session-lineage.json`（`lineage.js:10–11`、`session-lineage.js:6–7`）
- `$DSH_HOME/coding-workspace-changelists.json`（`changelist.js:39–40`）、`$DSH_HOME/coding-workspace-line-notes.json`（`panel-routes.js:715`）
- 旧数据不会丢；但 **row id 变化**：`cordis.patch.yml:7–9` 新 row id 为 `workspace-fusion`（name `dsh-workspace-fusion`），而 `src/client.js:8884` 写死 `forms.get('better-workspace')` 读取宿主 ConfigForm——若 profile 的 `cordis.patch.yml` 里仍以旧 id `better-workspace` 挂 `styling/statusPulse/appearance` 配置，新 row 读不到，`scopeSet` 静默返回 `false`（`client.js:1531–1532`）。FUSION_NOTES §4.6 已声明。建议二选一：把 `cordis.patch.yml` 的 row id 继续叫 `better-workspace`（name 仍 `dsh-workspace-fusion`），或写清迁移步骤（把旧配置块 id 改为 `workspace-fusion`）。（`src/client.js:8902` 的 `plugins.bundle.config` `key: 'dsh-better-workspace'` 同理，见 S3。）

---

## 4. 非阻塞建议（按优先级）

- **S1（功能补齐）**：注册缺失的 4 个 coding entry 能力：`project_fork`、`worktree_remove`（`tools/fork.js`、`tools/remove.js`）、`session_list`、`session_read`（`tools/session.js`）、`session_fork`（`tools/session-fork.js`）与 `/dsh-coding-workspace/ai-commit-msg`（`ai-entry.js`）。至少在 FUSION_NOTES 列明“有意不移植”的清单。**评审发现**：客户端 bundle 中没有 `/dsh-coding-workspace/ai-commit-msg` 字面量，故 AI 提交信息按钮大概率不存在；但模型可见的工具清单少了 5 个，面向 agent 的功能有缺口。
- **S2（防御）**：`applyCoding` 里对 `ctx.sidebarRight`（`src/client.js:22017` 的 `setResourceOpener((address) => ctx.sidebarRight.openResource(address))` 与 `22035–22036` 的 `setEditorResourceOpener(openResourceAddress)`）目前是延迟读——`sidebarRight` 缺失时 apply 期不抛，要等首次打开资源才在 UI 路径上 `Cannot read properties of undefined`。建议 apply 期探测缺失就 warn 并跳过（或可选链兜底）。同理 `sidebarRightTabs` 缺失时整段（含 3 个 body）一起被顶层 catch 掉，可以分别 try/catch 只降级真正缺的部分。`injectStyles()` 对 DOM 的强依赖（`client.js:19602` `document.getElementById("dshw-style")` 等）在非浏览器环境必然抛——已有已知事实、`fusionApply` 兜住、测试有 DOM 桩；可在 `injectStyles` 开头加 `typeof document === 'undefined'` 守护。
- **S3（row-id 与 key）**：`client.js:8884` `forms.get('better-workspace')`；`client.js:8902` `key: 'dsh-better-workspace'`。这两个硬编码旧 id 是否需要迁移取决于 DSH 的 configForms 寻址方式，建议在真实 Desktop 验证；若设置卡读不到配置，优先把 row id 改成 `workspace-fusion` 或在 README 写迁移。
- **S4（测试加强）**：`test/host-registry.mjs` 有三个过松点：①`sidebarRightTabs: { register: () => () => {} }`（128 行）丢弃参数——应收集并断言 3 个 tab kind/id；②`slots.inject(name, fn)` 直接 `fn()`（110–113 行）与 `slots.register` 不校验重名/真实 SlotCore 的声明规则、`locale.register` 丢弃参数（122 行）、`configForms.get` 返回假表单……**这些 mock 只能证明“注册发生了”，不能证明“宿主收得下”**；③`asyncRequire` 用 `new Function` 直接跑 chunk 并返回永远为 `{}` 的 `m.exports`（90–99 行），**从未检查 chunk 的 `__ModuleLoader__.load` id，也从未断言返回值非空**——B1 就是这样漏掉的。建议：a) 收集 `sidebarRightTabs.register` 参数并断言 id/kind；b) 断言 `require.async('./client.styles.js')` 返回非空 `CSS_TEXT`、`locales` 返回含 `zh/en` 的对象；c) 收集 chunk 的 `load` 调用 id 并断言以 `dsh-workspace-fusion` 开头；d) 断言 `plugins.bundle.config` 的 `key` 值；e) 重复 apply 的幂等断言（若加守卫）；f) 无 `ui.Menu` 时不注册 hero 的分支（当前 `ui` 是 `new Proxy({}, { get: () => (props) => null })`，`typeof ui.Menu === 'function'` 恒真）。
- **S5（幂等）**：连调两次 `apply` 会重复注册全部 slot（`sidebar.workspaces ×2`、`right.pane.tab ×6`、tab kinds ×6）。建议在 `fusionApply` 顶部加一次性守卫（`let applied = false; if (applied) return; applied = true;` 并在 catch 里重置，或把 `apply` 包成只执行一次）。上游 better 的 `apply` 也非幂等，所以至少在融合层加守卫。
- **S6（发布完整性）**：`package.json:12–17` 的 `files` 只有 `src, cordis.patch.yml, LICENSE, README.md`——**缺 `NOTICE`、`FUSION_NOTES.md`**；`NOTICE` 是许可声明的一部分，`npm pack` 后上游版权保留声明会丢失，建议把 `NOTICE`（和可选的 `FUSION_NOTES.md`）加入 `files`。README 文件表第 26 行对 `build-client.py` 的描述是 `只读 ../../.. 的 _ref? 见脚本` 的草稿句，应改为准确说明：`build-client.py` 在包根，`ROOT = Path(__file__).resolve().parent.parent`（即工作区根），读 `_ref/better-workspace/src/client.js` 与 `_ref/coding-workspace/package/lib/client.js` 写 `src/client.js`；并写明构建依赖工作区的 `_ref/` 目录。README 第 39 行“见 FUSION_NOTES §5”，对得上。
- **S7（清理）**：`_work/planner/` 共 63 个文件：`dbg.mjs`、`dbg2.mjs … dbg41.mjs`、`diag*.mjs`、`scan*.mjs`、`candidate*.js`（3 个约 940KB 的中间 bundle）、`rewrite_build.py`、`fix_paths.py`、`_patch*.py`、`patch_build2.py`、`make_candidate*.mjs`、`mk2.mjs`/`mk3.mjs`、`build-client.before.txt`、`test-red-now.txt` 等均为调试过程产物；**不在交付包内**，但建议在收尾时归档/删除，仅保留 `PLAN.md` 与 `structure.mjs` 等有用的。也注意 `_work/review/` 下本评审自己的探针（`probe-*.mjs`、`cmp*.mjs`、`chunk-*.mjs`、`review-probe*.ps1`）同样不是交付物，可一并清理；`_work/review/inspection-home/`、`inspect-e2e.mjs`、`official-*.txt/yml` 是其他评审者的现场，非我产，未动。
- **S8（文档漂移）**：`FUSION_NOTES.md` 仍引用不存在/已过时的东西：§2.1/§2.2/§3.2 的 `tools/build-client.py`（29、38 行）实际在包根 `build-client.py`；§2.2 的 `__fusionCodingApply = applyCoding;` 行号 22056 正确，但“return { 在第 22070 行附近”实际是 `src/client.js:22074`；§3.3 “937,804 字符”是 Python 码点计数——Node 字符串 `.length` 为 959,949（因 CRLF）或 937,864（LF 归一），建议注明；§4.3 说 host 依赖 `@deepseek-ai/dsh-tools`（host）需 DSH 运行时提供——但 package.json 没声明它。`build-client.py` 顶部 docstring 仍描述旧设计（`applyBetter(ctx); attachRightPane(ctx)`、第 26–31 行；`attachRightPane` 在代码里不存在，实际是 122–131 行的 `fusionApply` 内联两段 try/catch；第 92 行生成注释、成品 `client.js:8979` 的注释仍提 `attachRightPane()`，已过时）。**不改不影响运行，但会误导后来者。**
- **S9（编码）**：`src/client.js:8976` 的生成注释有 `dsh-coding-workspace 0.10.1 鈥?fused client module`——构建脚本源文件（及 `build-client.py:3,66,89` 等 docstring）里 em dash 被编码破坏（成品里成了 `0x9225`+`?` 的 U+9225 汉字“鈥”+问号）。纯注释、不影响 JS 执行；建议用 UTF-8 重新保存 `build-client.py` 并重跑构建，避免再生成乱码注释。另外 `build-client.py:101–105` 那个 `'(function () {\n\n"use strict";'` 的 replace 针对的是旧版上游（上游现在 `"use strict";` 前没有空行），是个恒不命中的空操作——`const module/exports` 实际是靠另一条路径（成品第 8983–8984 行确实有）得出的，说明脚本当前文本与产出过程不完全一致，**建议做一次 `python build-client.py` 到临时文件对比产物的可复现性检查**（不要直接覆盖成品，先 diff）。
- **S10（小项）**：`client.js:8975–8980` 融合块注释是 `/* … */` 但包含 `attachRightPane() below`（不存在）；`src/index.js` 的 `apply` 里 `registerX` 无逐条错误细节（只有计数）——可在 warn 时打印 error 对象。`cordis.patch.yml` 只插新 row，不删除用户 profile 里旧 `better-workspace` row——若用户同时保留旧包，两个 `sidebar.workspaces` 又会冲突；README §安装 第 2–3 步已说明要移除旧包，属安装纪律问题。

---

## 5. 许可与 NOTICE

- `LICENSE`：MIT 全文（25 行），`Copyright (c) dsh-workspace-fusion contributors`，并声明衍生自 `dsh-better-workspace 0.51.4 (MIT)` 与 `dsh-coding-workspace 0.10.1 (MIT)`（5–7 行）。`package.json:40` `"license": "MIT"`。
- `NOTICE`：两家均保留——**better**：`Copyright (c) KannaKuron`（`NOTICE:5`；上游 `_ref/better-workspace/LICENSE:3` 是 `Copyright (c) 2026 KannaKuron`，建议照录含年份）；**coding**：`NOTICE:7` 只写 MIT、无作者名（上游 tarball 未带 LICENSE 文件，FUSION_NOTES 已说明）。**建议**：把 better 的原始版权行 `Copyright (c) 2026 KannaKuron` 原文并入 NOTICE（或 LICENSE），并尽量补 coding 原作者信息。
- 是否满足 MIT “保留版权声明与许可声明”：满足字面要求（NOTICE 保留两家版权/许可身份，LICENSE 为 MIT 全文）。**但** `NOTICE` 当前不在 `package.json.files`（见 S6），发布产物可能丢失版权声明——属须修的非阻塞项。
- 进入本包的 41 个 host 模块与两个 chunk 均与上游逐字节一致，仅 `src/index.js` 与 `src/client.js` 为融合/改写——NOTICE 已逐一列明来源。

---

## 6. 给 Planner 的返工清单（按序）

1. 🔴 **B1**：修 chunk 注册 id（`client.styles.js:12`、`client.locales.js:12`），按官方 `chunkId(ownerId, fileName)` 约定；用官方 `ClientModuleSystem.importChunk` 或真机验证 `require.async` 成功；在 `test/host-registry.mjs` 补“chunk 返回非空 + 注册 id 正确”断言；重跑 4+ 条测试与 `node --check`。
2. 🔴 **B2**：`src/index.js` 把 coding 半边放进带各自 `inject` 的子 fiber（或扩 `inject` 并接受 headless 下整行 pending），`package.json` 补 `@deepseek-ai/dsh-tools` / `zod`；补注册或明示省略 4 个 coding entry 的 5 个工具 + 1 条路由；用真实 Cordis/真实 DSH 验证 host 面与路由真的可用（本评审的 `probe-real-cordis*.mjs` 可复用）。
3. 🟡 处理 S1–S6（功能补齐/防御/row-id 迁移/测试加强/幂等/发布完整性），并更新 FUSION_NOTES §3 的验证证据（加入真实 Desktop 日志：`[dsh-workspace-fusion] host half loaded; …`、右栏可见性、样式/文案可见性）。
4. 💬 S7：交付前清理 `_work/planner/` 调试产物与 `_work/review/` 评审探针（保留 `REVIEW.md`）。
5. 修完后请重新评审（至少复跑 B1/B2 相关探针 + 4 条单测 + 所有 `node --check`）。

---

## 7. 证据索引

| 位置 | 内容 |
|---|---|
| `dsh-workspace-fusion/src/client.js:21` | `id: 'dsh-workspace-fusion'` |
| `dsh-workspace-fusion/src/client.js:8288,8293` | `require.async('./client.locales.js')` / `('./client.styles.js')`，外层 `catch` 只 warn（8289–8290、8295–8296） |
| `dsh-workspace-fusion/src/client.styles.js:11–12`、`src/client.locales.js:11–12` | **B1**：chunk `id: 'dsh-better-workspace'` |
| `dsh-workspace-fusion/src/client.js:21955–21969` | coding 自 `sidebar.workspaces` 注册被 `if (false)` 禁用 |
| `dsh-workspace-fusion/src/client.js:8918–8927` | 唯一 `sidebar.workspaces`（priority -1） |
| `dsh-workspace-fusion/src/client.js:8959–8969`、`8898–8909` | hero、设置卡 `plugins.bundle.config`（`key: 'dsh-better-workspace'` 在 8902） |
| `dsh-workspace-fusion/src/client.js:8884` | `forms.get('better-workspace')`（旧 row id） |
| `dsh-workspace-fusion/src/client.js:21980–22053` | 3×`sidebarRightTabs.register`、3×`sidebar.right.pane.tab`、1×`sidebar.right.pane.tab.title` |
| `dsh-workspace-fusion/src/client.js:22063–22083` | `fusionApply`（两段 try/catch）与返回的 `inject`/`apply` |
| `dsh-workspace-fusion/src/client.js:22017,22035–22036` | `ctx.sidebarRight.openResource` 延迟读取（S2） |
| `dsh-workspace-fusion/src/index.js:36,50,62–91,95–120` | host `inject`、better 面、coding 8 面、日志 |
| `dsh-workspace-fusion/package.json:12–17,22–39,40,52–55` | `files`、`dsh.client.inject`、`license`、缺失依赖 |
| `dsh-workspace-fusion/src/coding/tools/list.js:1`、`add.js:1` | 静态 `import … '@deepseek-ai/dsh-tools'` |
| `dsh-workspace-fusion/src/coding/tools/panel-routes.js:32,34,90,130,156,208,232,287,338,383,414,479,523,565,598,652,718` | 17 条路由 + `ctx.webServer` |
| `dsh-workspace-fusion/src/coding/tools/route-guard.js:13–24`、`prune-route.js:60,96`、`session-fork-route.js:40,61,73`、`workspace-create-route.js` | 直接使用未 inject 服务（B2） |
| `dsh-workspace-fusion/src/coding/tools/{fork,remove,session,session-fork}.js`、`index.js`、`ai-entry.js`、`fork-entry.js`、`session-entry.js`、`session-fork-entry.js` | 存在但未被 `src/index.js` 注册的入口（B2/S1） |
| `dsh-workspace-fusion/src/coding/group-store.js:51–55`、`preset-store.js:29–33`、`lineage.js:10–11`、`session-lineage.js:6–7`、`group-api.js:16,144–214`、`workspace-presets.js:38,561–628`、`title-source.js:15,48–65` | 持久化路径/API 前缀/title projection |
| `dsh-workspace-fusion/cordis.patch.yml:7–9` | 新 row `id: workspace-fusion`, `name: 'dsh-workspace-fusion'` |
| `dsh-workspace-fusion/test/host-registry.mjs:47–104,107–142,144–197` | 测试/宽松 mock（S4） |
| `dsh-workspace-fusion/build-client.py:3,17–33,92,101–105,122–147` | docstring 过期、encoding、恒不命中的 replace（S8/S9） |
| `dsh-workspace-fusion/FUSION_NOTES.md:29,38,55,86`、`README.md:26` | 文档漂移（S8） |
| `_ref/better-workspace/src/client.js:8958–8968,8897–8909,8972–8981`（上游）；`_ref/better-workspace/src/index.js:57`（`export const inject = ['sessionProjections']`） | 上游 better 原样依据 |
| `_ref/coding-workspace/package/lib/client.js:10736–10741,12973–12984`；`_ref/coding-workspace/package/lib/{ai-entry,fork-entry,session-entry,session-fork-entry,index}.js` | 上游 coding 原样依据 |
| `C:\Users\LongGe\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\cordis\lib\index.js:676,1317–1345` | Cordis 未 inject 访问行为与硬门控 |
| `…\@deepseek-ai\dsh-client-modules\lib\client.js:476–478,569–580,697–739`；`lib\index.js:169,914–931` | 官方 chunk 注册/加载约定（B1） |

> 评审探针（`_work/review/`，非交付物，可删）：`probe-degrade.mjs`、`probe-host-entry.mjs`、`probe-real-cordis.mjs`、`probe-real-cordis2.mjs`、`probe-real-cordis3.mjs`、`probe-cordis-semantics.mjs`、`probe-cordis-detail.mjs`、`chunk-runtime-check.mjs`、`cmp*.mjs`、`review-probe*.ps1`、`probe-nul.ps1`。它们只读交付包，并在临时目录设置 `DSH_HOME`，未读写真实用户数据。

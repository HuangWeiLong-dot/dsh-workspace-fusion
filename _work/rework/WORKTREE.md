> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# WORKTREE — 把原生 git worktree 渲染进 fusion 左树

角色：Implementer（frontend-developer）。时间：2026-12-18。

> 解决 Inspector 验收项 2 的 FAIL：fusion 左树是 better 的 `BetterBrowser`，coding 那套 worktree UI 随其 `sidebar.workspaces` 注册一起被 `if(false)` 禁用；原生 `git worktree list` 结果从未渲染进左树。本轮补上，且不破坏 single-owner 断言。

---

## 1. 改了什么

只改 **一个源文件**：`dsh-workspace-fusion/build-client.py`（新增 `apply_worktree_patch()` + 4 段注入模板），然后由它重新生成 `src/client.js`。`_ref/` 里两个上游包**未改**。`src/coding/**`、host `src/index.js`、locale 数据、配置文件均未改。

`build-client.py` 对 better bundle 做 7 处精确单匹配插入（全部在 `main()` 调用 `apply_worktree_patch(better)`，位于原有 1–5 步融合逻辑之前；后续锚点按字符串查找，新行不影响）：

| # | 插入点（better bundle） | 内容 |
|---|---|---|
| 1 | `async function apply(ctx) {` 之前 | 模块级 worktree 数据源：`makeFusionWorktreeFace(workspaces)`、`fusionWtNorm()`、`FUSION_EMPTY_WT` |
| 2 | `pickerState.api = uiWorkspace` 之后（apply 内） | 启动即 `refresh()` + `setInterval(..., 30000)` 定时刷新（Node 下 `unref()`，不挂住测试） |
| 3 | `presetFaceOf: () => presetFace,` 之后（browserInjected 内） | `worktreeFace: () => fusionWorktreeFace` 稳定 getter（同一 late-arrival 纪律） |
| 4 | BetterBrowser props 解构 | 加 `worktreeFace` |
| 5 | `const groups = useGroupState()` 之后、常量 injected-hook gate **之前** | 3 个 React hooks：`useObservableSnapshot(worktreeFace())`、`worktreeExpanded`、`worktreeDetailKey`（放在 gate 前保证 hook 数恒定） |
| 6 | `WorkspaceRow` 签名 + label 行 | 可选 `subLabel` 副标签 span，复用 `bw-row-label` 同一行样式 |
| 7 | `const isEmpty = bodyRows.length === 0` 之前 | `renderWorktreeRows()` + `bodyRows.push(...)`：根层虚拟分组 + worktree 行 |

重生成结果：`python build-client.py` exit 0 → `src/client.js` 949,632 chars（原 942,557，+7,075）；`client.styles.js` 36,309；`client.locales.js` 248,480。

---

## 2. 怎么渲染的

### 数据源（apply 层，不动官方 `workspaces` 数据）
- `makeFusionWorktreeFace()` 从 `workspaces.list.getSnapshot()` 取所有已注册工作区路径作为 repo 根候选（与 coding 自己的 `projectRoots()` 同源启发式）；对每个候选 `POST /dsh-coding-workspace/git-worktrees`（body `{ dir }`）。
- 该 host 路由（`src/coding/tools/panel-routes.js:90`，已注册可用）返回 `{ ok, root, worktrees:[{path, branch, head, detached, bare, isMain}] }`；过滤 `bare`，按 `path` 小写+斜杠规范化去重。
- face 实现标准 observable（`getSnapshot`/`subscribe`/`refresh`），经 `browserInjected` 的稳定 getter 传入 BetterBrowser；BetterBrowser 用已有的 `useObservableSnapshot` 订阅，刷新立即触发重渲染。
- 三路刷新：启动一次、30s 定时、展开行内手动「↻」按钮。

### 虚拟行（BetterBrowser 根层）
- 一个 **「Worktrees」FolderRow**（复用 `FolderRow` 组件原样）：chevron、图标、`bw-container-row`、颜色/发光/描边/呼吸灯全部由 `rowStyleOf('group:worktrees')` + `iconMode` 提供；count badge 自动 = 可见 worktree 数（`countWorkspaces` 读 `node.workspaces`）。
- 每个 worktree 一个 **WorkspaceRow**（复用组件原样）：分支名作 `leaf`/label（`detached` 时回退 head/path basename），`subLabel` 显示绝对路径；count badge = 该路径下 cwd 匹配的会话数；状态灯由 `relayStateOf` + `pulseRank` 计算（复用 better 的呼吸灯）。行样式同样走 `rowStyleOf('worktree:<key>')`。
- 展开 worktree 行显示 detail 子行：完整路径、分支/head、「进入」按钮、「↻」刷新按钮。
- 去重：`officialPaths = new Set(items.map(normPath))`，`visible = wtItems.filter(wt => !officialPaths.has(normPath(wt.path)))`；worktree 一旦被 adopt 成正式工作区，虚拟行自动消失，真实工作区行接管。
- 不进搜索结果（`if (!searching)`），避免与官方搜索路径混淆。

### 「能进」语义（点击打开会话）
- 点 WorkspaceRow 的「新建会话」按钮或 detail 的「进入」：`createWorkspace({ path: wt.path })` → 拿 `workspaceId` → `startSession(workspaceId)`（与 better 自己的 `adoptPath` 完全同序列），然后 `refresh()` 让虚拟行让位给真实行。
- 已是正式工作区的路径：直接 `startSession(existing.workspaceId)`，不重复创建。

### Single owner 不变
- coding 自己的 `ctx.slots.inject("sidebar.workspaces", ...)` 仍是 `if(false)` 禁用（`src/client.js:22205`，全文件唯一），未复活 `ProjectTreeBrowser`。
- fusion 仍只注册一次 `sidebar.workspaces`（priority -1）。

---

## 3. 怎么验证的

全部在本会话实测（未重启 DSH）：

1. **构建**：`cd A:\GITHUB_MY_REP\Plugins\dsh-workspace-fusion && python build-client.py` → exit 0，三份产物写出；`python -m py_compile build-client.py` → exit 0。
2. **语法**：`node --check src/client.js` → exit 0。
3. **单测**：`node --test test/host-registry.mjs` → **4/4 通过**（single owner、右栏 3 tab、hero/settings、无重复注册）。注册测试实际 eval 了含 worktree 桥接的 bundle 并调 `apply(mockCtx)`；由于 `fetch` 缺失时 `refresh()` 提前返回、`setInterval(...).unref()`，测试未被挂住或抛错。
4. **single-owner 文本断言**：`grep 'if (false) {' src/client.js` → 仅 1 处（coding 被禁用的 sidebar 注册）。
5. **注入点核对**：`grep worktreeFace|renderWorktreeRows|git-worktrees|Worktrees|bw-row-sublabel|fusionWorktreeFace src/client.js` → 32 处，行号与预期一致（数据源 L8418–8561、inject L8946、browser hooks L4597–4601、rows L7279–7386、subLabel L2781）。
6. **同步与一致性**：源包 `src/**` 全部 46 个文件复制到 `C:\Users\LongGe\.dsh\profiles\desktop\node_modules\dsh-workspace-fusion\src\**`；逐文件 SHA-256 对比 → **46/46 ALL MATCH**（含 client.js 949,632 chars 的 hash 一致）。
7. **运行时 Slot 诊断**：未执行（按 CEO 分工，由 CEO 用 `cordis_inspect` client Slots 验 `sidebar.workspaces` 仍是 fusion active owner）；代码层面 single-owner 断言已由第 3、4 项覆盖。

---

## 4. 已知限制

1. **未做真实 GUI 目视 / E2E**：验证是 Node 下真实 bundle eval + mock ctx + 构建/语法/单测，未在桌面窗口目视确认行样式与点击流程。需刷新 GUI（或重启 DSH）后由 CEO 目视。
2. **需要刷新才能生效**：本会话未重启 DSH；且当前无 `pnpm run dev:web` 监视进程在运行（已检查进程列表），client bundle 改动**不会自动 HMR**。要让运行中的 GUI 加载新 bundle，需**页面刷新或重启 DSH**——本任务按要求未做。
3. **worktree 枚举依赖已注册工作区**：`git-worktrees` 路由要求 `{dir}` 是存在目录，候选根来自 `workspaces.list`，所以尚未在 DSH 注册任何工作区的仓库不会被枚举（与 coding 自己的 `projectRoots()` 同限制）。手动 `pickDirectory` 导入仓库后刷新即可出现。
4. **切换会话等「进入」动作经官方服务**：`createWorkspace` + `startSession` 是宿主服务的公开语义；若宿主版本签名变化，`adoptWorktree` 的 `.catch` 会 console.warn 而不崩树。
5. **30s 轮询**：每次对 N 个 repo 根发 N 个 POST；仓库很多时略增请求量，但单 route 只读 git 子命令，无 shell。
6. **副标签 CSS**：`bw-row-sublabel` 用内联 style，未加入 `client.styles.js`；只依赖 better 既有布局，主题切换不影响可读性（opacity + 继承色）。

---

## 5. 返回摘要（五字段）

- **产出**：`build-client.py` 新增 worktree 桥接补丁并重生成 `src/client.js`（949,632 chars）；fusion 左树根层新增可展开「Worktrees」FolderRow + 每 worktree 一个 WorkspaceRow（分支名+路径副标签+状态灯，复用 better 全部行样式），点击「进入」即 createWorkspace+startSession；启动/30s/手动三路刷新；按路径与官方工作区去重；同步到 profile 拷贝并 SHA-256 46/46 一致。
- **犯的错**：初次探查 `_ref` 路径写错（在包内找，实际在 `A:\...\Plugins\_ref`），已纠正；SHA 校验脚本里误用了未定义变量 `$p`（仅影响一次性验证循环，随后用完整脚本重跑并全绿）。无构建/测试错误。
- **用到的 skill**：`agency-frontend-developer`（白名单内）；未用其它 skill。
- **卡点**：无阻塞。唯一环境约束是未重启 DSH、无 dev:web watcher，GUI 需刷新/重启才加载新 bundle（已在限制 2 写明，交 CEO 决定）。
- **给流程的建议**：把「GUI 刷新后目视 worktree 行 + `cordis_inspect` Slot 验 single owner」并入 CEO 终验清单；后续若 worktree 需要持久自定义配色/图标，可按 `rowStyleOf('worktree:<key>')` 的 key 直接复用现有 Customize 面板，无需新 UI。

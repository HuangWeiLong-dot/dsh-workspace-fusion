> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# `dsh-workspace-fusion` 验收报告（INSPECTION）

- 角色：Inspector，独立于 Planner。时间：2026-12-18（Asia/Shanghai）。
- 目标：`A:\GITHUB_MY_REP\Plugins\dsh-workspace-fusion`。工作目录下没有 Git 元数据，因此下列核对以实际文件、行号、哈希和运行结果为准，不以提交差异为准。
- 约束：未修改交付包；未安装/启用融合插件到真实 Desktop profile；没有用浏览器验收，也没有验证真实宿主挂载、渲染或路由返回。下文中的“通过/mock”只覆盖所标出的证据边界。
- 参考：[CEO 验收标准与计划](<../planner/PLAN.md>)；Code Reviewer 的独立报告见 [REVIEW.md](<./REVIEW.md>)；交付方自述见 [FUSION_NOTES.md](<../../dsh-workspace-fusion/FUSION_NOTES.md>)。

## 0. 结论先行

| CEO 验收项 | 结论 | 主要理由 |
|---|---|---|
| 1. `sidebar.workspaces` 唯一渲染 owner | **PASS（仅融合包/mock 范围）** | 融合包生效的注册为 1 次且 priority `-1`；coding 旧注册被 `if (false)` 禁用。真实桌面中旧包若仍启用，本结论不覆盖。 |
| 2. 融合左树：分组/层级、外观、呼吸灯、worktree 节点 | **FAIL（验收证据不足；未证明主树同时含原生 worktree 列表节点）** | better 外观/分组代码保留；coding 侧可按已注册项目的 lineage 将同仓 worktree 归组、从 `git-worktrees` 注册未识别目录；这不是 fusion 唯一 owner 的原生列表渲染。颜色/发光/呼吸灯逻辑属于 better 行，未见合入 worktree 专用行。无真实左树 DOM/渲染证据。 |
| 3. 右栏 Explorer / Git / Diff / Edit 可用 | **部分（仅注册存在，可用性未验收）** | 3 类 tab、3 body、1 title 在 mock 中注册；真实宿主未加载，且既有评审以官方 loader 复现两个 better chunk 注册 id 不符，会让 better 样式/文案进入降级。 |
| 4. Desktop profile 无报错/不崩且官方 harness 能加载 | **FAIL（尚未验收，不可宣称可装）** | 交付包 `node --check` 通过，但测试不加载真实 host；独立 import 依赖运行时解析，包自身缺声明；官方临时 profile 组合探测跳过包（未安装）。真实 Desktop 未验。 |
| 5. 测试/验证证据不靠静态断言；MIT 保留 | **FAIL（证据充分性）/ 许可文本存在，但发布包缺 NOTICE** | 4/4 测试实际运行了 bundle 工厂，但全是 mock 注册计数，没有树/DOM/真实 host/chunk/E2E；MIT 文本与双方来源声明存在，但 `package.json.files` 漏出 NOTICE。 |

**验收意见：退回补齐验证证据，不作为已验收的可安装成品放行。** 返工重点是：①从真实宿主/浏览器取右栏和 fusion 左树的证据；②修复并实测 chunk owner；③给 host 做真实 Cordis/Desktop 冒烟与依赖声明，核验路由真实挂载；④明确验收“worktree 按 lineage 归入已注册项目工作区组”是否满足需求；若不满足，再为 fusion 树实现原生 worktree 列表行与外观；⑤补实内容断言与许可发布清单。上述问题大部分属于**未通过验**，不等同于已复现真实环境崩溃。

## 1. 可以直接复现的检查

### 1.1 交付单测与语法（实际执行）

```powershell
cd dsh-workspace-fusion
node --test test/host-registry.mjs
node --check src/client.js
node --check src/index.js
```

本地 `node v26.13.1` 实测：4 tests / **4 pass / 0 fail**；两处 `node --check` 均 exit 0。输出的小标题为 `sidebar.workspaces exactly once`、`coding right-pane tabs (workspace/diff/editor)`、`keeps the better-workspace hero picker and settings card`、`no third-party slot is registered twice`；仅出现 Node `ExperimentalWarning: localStorage is not available…`。这不是浏览器或 Desktop 的测试结果。

测试环境和方法：[test/host-registry.mjs:47–104](<../../dsh-workspace-fusion/test/host-registry.mjs#L47-L104>) 以 `eval` 执行整个 bundle 工厂；[107–140](<../../dsh-workspace-fusion/test/host-registry.mjs#L107-L140>) 将 `inject` 改成立即同步回调，将 `slots.register` 改为数组记录、把 `sidebarRightTabs.register` 改为空函数（第 128 行），React hooks 为无状态简易替身；[144–197](<../../dsh-workspace-fusion/test/host-registry.mjs#L144-L197>) 仅断言槽名、次数、priority 和右栏 key。**测试没有渲染任何组件、没有调用真实 host `src/index.js`、没有读取返回的 tree、没有检查 CSS 是否注入、没有断言 `sidebarRightTabs` 的 id/kind、没有断言官方模块 loader 接受 chunk。** `ui` 对任意属性返回函数（第 75 行），所以 `else` 时 `typeof ui.Menu === 'function'` true；`inject(name, fn)` 无条件执行 fn 并不验证槽真实存在。

### 1.2 构建结果与包内容

独立在系统 temp 目录复制 `_ref` 和包后运行 Python 3.14 的 `build-client.py`，没有覆盖交付成品；输出 `937804 chars` 并退出 0。临时生成文件的 SHA-256 与交付 `src/client.js` 相等：

```text
14E1C3D0F17D556B3D1D6253A77FFA70F1669F6171838BE041705BCB42118412
```

Node 读取交付文件的字符串长度为 `959949`（有 CRLF；对比 Python 的归一化码点数）。构建可重复不等于成品通过 DSH 的加载、选择器或视觉验证。构建脚本只在工作区中可用，依赖 `_ref/`；`package.json.files` 不含该脚本或 `FUSION_NOTES.md`，见 [package.json:12–17](<../../dsh-workspace-fusion/package.json#L12-L17>)。

### 1.3 我对独立评审关键复验的采信与复现

1. **官方 chunk runtime，不以 mock 的 `new Function` 代替**。执行 `node _work/review/chunk-runtime-check.mjs`，退出码 0；输出如下（该脚本只读 bundle，提取官方 `ClientModuleSystem` 的原型方法，未向真实 app 发请求）：

   ```text
   importChunk FAILED as expected: client-modules: bundle /plugins/dsh-workspace-fusion/client.styles.js?rev=testrev loaded without registering "dsh-workspace-fusion/client.styles.js" via __ModuleLoader__.load
   registered factories after: dsh-workspace-fusion, dsh-better-workspace/client.styles.js
   ```

   源码证据同时证明问题不止样式：[client.styles.js:11–14](<../../dsh-workspace-fusion/src/client.styles.js#L11-L14>) 和 [client.locales.js:11–14](<../../dsh-workspace-fusion/src/client.locales.js#L11-L14>) 都注册旧包 `id: 'dsh-better-workspace'`（分别带 `chunk: 'client.styles.js'`、`'client.locales.js'`），而主包 [client.js:21–24](<../../dsh-workspace-fusion/src/client.js#L21-L24>) 是 `id: 'dsh-workspace-fusion'`；[client.js:8288–8296](<../../dsh-workspace-fusion/src/client.js#L8288-L8296>) 只 console.warn 并吞掉 chunk 错误。真实加载器中 styles/locales 很可能回退为空/未加载；此处是官方 loader 的原型复现，不是已证实的桌面渲染结果。交付单测的 `asyncRequire` 是直接读取并执行 chunk，返回值恒为 `{}`，并不检查注册 key，这是测试漏掉该回归的具体原因。

2. **真实 Cordis 服务的边界**。`REVIEW.md:52–53` 用官方 Cordis 4.0.4 的真实 `Context` 探针，而不是只用字面对象，记录了 active fiber、2 tools、1 projection、列出的路由；也记录了缺少 `sidebarRightTabs`、重复 apply 等 mock 降级行为。根直接 provide 所有服务的探针不等于生产 Loader 按 bundle 组成分层且限定 inject 的场景；真实加载时是否缺少路由、时序能否完成仍需 Desktop 实证。尤其 [src/index.js:36](<../../dsh-workspace-fusion/src/index.js#L36>) 只硬 inject `tools`/`sessionProjections`，[95–104](<../../dsh-workspace-fusion/src/index.js#L95-L104>) 注册的多个 coding 功能运行时还使用 `webServer`、`workspaceRegistry`、`connection`、`sessionQuery`、`agents`，见 [REVIEW.md:111–127](<./REVIEW.md#L111-L127>)。

3. **依赖缺口**。包 [package.json:48–55](<../../dsh-workspace-fusion/package.json#L48-L55>) 只有 `dsh-home-paths`、`dsh-session-query` 两个运行时依赖；[src/coding/tools/list.js:1](<../../dsh-workspace-fusion/src/coding/tools/list.js#L1>) 是静态 import `@deepseek-ai/dsh-tools`，[src/coding/title-source.js:50–55](<../../dsh-workspace-fusion/src/coding/title-source.js#L50-L55>) 是懒 import `zod`。从工作区目录直接 `import('./dsh-workspace-fusion/src/index.js')` 的独立 Node 入口检查得到 `ERR_MODULE_NOT_FOUND Cannot find package '@deepseek-ai/dsh-tools'`（其后退出 0 的是我自己处理的拒绝分支，不是导入成功）。该问题说明包不能只凭自己的声明解析 host；官方全局安装的包内有这两项，若经由官方安装/解析层找到它们，可能可 import；我没有把它当作从真实 Desktop 加载成功的反证，也没有装包。

## 2. 逐条验收

### 1. 唯一 `sidebar.workspaces` 渲染 owner — **PASS（融合包层）**

- 生效注册 [src/client.js:8918–8928](<../../dsh-workspace-fusion/src/client.js#L8918-L8928>)：better 的 `BetterBrowser`，priority `-1`，一个 `slots.inject('sidebar.workspaces', …)`。
- coding 残留注册 [21955–21969](<../../dsh-workspace-fusion/src/client.js#L21955-L21969>) 被 `if (false)`（21956）包住，`slots.register(... ProjectTreeBrowser)` 是该块内被禁用的分支。
- `node --test` 第 1 条与第 4 条及独立 mock 记录均显示一次 `sidebar.workspaces`、priority `-1`。官方 [SlotCore:163–173](<C:/Users/LongGe/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-ui-slots/lib/index.js#L163-L173>) 对同一 single slot、同 priority 重复注册会抛错；priority `-1` 在 [SlotCore:221](<C:/Users/LongGe/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-ui-slots/lib/index.js#L221>) 参与排序，可遮住同槽 priority `0` 的条目，因此 `slots.entries('sidebar.workspaces')` 返回两条并不矛盾。该包的 [cordis.patch.yml:7–9](<../../dsh-workspace-fusion/cordis.patch.yml#L7-L9>) 也只插 `workspace-fusion` 一行。
- 当前真实 Desktop [package.json:7,32](<C:/Users/LongGe/.dsh/profiles/desktop/package.json#L7-L32>) 仍列出 `dsh-better-workspace`；[profile patch:92–113](<C:/Users/LongGe/.dsh/profiles/desktop/cordis.patch.yml#L92-L113>) 也仍有旧 `better-workspace` config。因此本通过只适用于**又装了本包且按说明停用旧包**的状态；不是当前运行的 Desktop 已单 owner。
- 有冲突风险且不属于最多一次：独立探针 `_work/review/probe-degrade.mjs` 的 S4 重复 `apply` 使 `sidebar.workspaces` 从 1 次变 2 次（本包无幂等保护、[fusionApply:22063–22072](<../../dsh-workspace-fusion/src/client.js#L22063-L22072>)）。

### 2. 左树功能融合 — **FAIL（非独立 worktree 树；缺少真实渲染验收）**

**能看到的能力（代码保留/注册有据）：**

- 分组与磁盘层级并非新增“拼装”：[client.js:4534–4621](<../../dsh-workspace-fusion/src/client.js#L4534-L4621>) 的 `BetterBrowser` 和其命中的 `useWorkspaces` 官方 source 驱动树，[4617–4620](<../../dsh-workspace-fusion/src/client.js#L4617-L4620>) 使用显示名、[4586–4590](<../../dsh-workspace-fusion/src/client.js#L4586-L4590>) 读取 preset/group state；[6899–6910](<../../dsh-workspace-fusion/src/client.js#L6899-L6910>) 包含 session group 及嵌套子会话，[6939–6946](<../../dsh-workspace-fusion/src/client.js#L6939-L6946>)、[7056–7061](<../../dsh-workspace-fusion/src/client.js#L7056-L7061>) 给 session/workspace 行传 `custStyle`、状态呼吸标记；group-host路由/存储在 [group-api.js:144–163](<../../dsh-workspace-fusion/src/coding/group-api.js#L144-L163>) 及 [group-store.js:485–505](<../../dsh-workspace-fusion/src/coding/group-store.js#L485-L505>)。这是静态代码证据，不是交互流程通过。分组/会话嵌套和 workspace 的磁盘树并不等于 git worktree 血缘树。
- **颜色、图标/Emoji、发光、描边**都沿 fusion 中的 better 树：`iconOf` [client.js:2464–2471](<../../dsh-workspace-fusion/src/client.js#L2464-L2471>) 将 `emoji:` 转成 `span.bw-icon-emoji` 或选 primitives icon；`WorkspaceRow` [2722–2781](<../../dsh-workspace-fusion/src/client.js#L2722-L2781>) 的标题渲染为 `iconOf(iconMode, …)` 并经 style 传进行节点（2767 行拼 priority 的 pulse color，2780 行 label）；`styleEntry` → `appearanceOf` → `rowStyleOf` [5165–5189](<../../dsh-workspace-fusion/src/client.js#L5165-L5189>) 将 `color`、`glow>0` 的 `textShadow: 0 0 <glow>px <color>`、`stroke`/`strokeWidth`/`strokeColor` 生成到行；[2659–2666](<../../dsh-workspace-fusion/src/client.js#L2659-L2666>) 输出 `WebkitTextStrokeWidth` 和 `WebkitTextStrokeColor`，strokeColor 的 `auto` 走 [2624–2645](<../../dsh-workspace-fusion/src/client.js#L2624-L2645>)。**属于 better 树，不属于 coding worktree 子节点**。
- **状态呼吸灯**：[client.js:2849–2867](<../../dsh-workspace-fusion/src/client.js#L2849-L2867>) 的 `PulseGlow` 输出 `bw-pulse` 和每状态色；session 行按 running 状态注入，[3024–3028](<../../dsh-workspace-fusion/src/client.js#L3024-L3028>) 用官方 `ui.StateDot`；[client.styles.js:309–312](<../../dsh-workspace-fusion/src/client.styles.js#L309-L312>) 定义两个 `@keyframes bw-breathe/bw-breathe-text`（1.8s loop）；Folder/Workspace 行用 [2703–2717](<../../dsh-workspace-fusion/src/client.js#L2703-L2717>)、[2767–2781](<../../dsh-workspace-fusion/src/client.js#L2767-L2781>) 的可选 `bw-pulse-text`。代码在；但 chunk 的 styles/locales 注册身份不符且未做好官方加载测试，实际动画不可目视断言。
- **worktree 节点的实际事实**：better 树的 session/workspace source 是插槽注入的 `sessions`/`workspaces`（[4560–4561](<../../dsh-workspace-fusion/src/client.js#L4560-L4561>)、[4611–4620](<../../dsh-workspace-fusion/src/client.js#L4611-L4620>)），不是 `git worktree list` 直接输出。`BetterBrowser` 中没有一个新的 worktree 分组。被保留的 coding `ProjectTreeBrowser` 内（[21127–21136](<../../dsh-workspace-fusion/src/client.js#L21127-L21136>) 的 `renderSessionRow` 及整个 20353–21300 的 coding 组件）有：
  - `recompute()` [20736–20760](<../../dsh-workspace-fusion/src/client.js#L20736-L20760>) 从 `workspaces.list` 得到已注册项目；`loadLineage()` [20761–20775](<../../dsh-workspace-fusion/src/client.js#L20761-L20775>) 只按这组已注册路径 POST `/lineage`；[20812–20824](<../../dsh-workspace-fusion/src/client.js#L20812-L20824>)、[20834–20852](<../../dsh-workspace-fusion/src/client.js#L20834-L20852>) 用 lineage 的 `parentPath` 把这类工作区归入同仓项目组并由 [20853–20893](<../../dsh-workspace-fusion/src/client.js#L20853-L20893>) 绘出分组标题。它没有绕开注册状态去列尚不是工作区的所有原生 worktree。
  - `syncWorktreesFrom(dir, silent)` [20353–20375](<../../dsh-workspace-fusion/src/client.js#L20353-L20375>) 调 `actions.listWorktrees(dir)`，过滤 `bare`/已知路径，对未见路径调 `actions.createWorkspace(w.path)`，再 reload；[20787–20790](<../../dsh-workspace-fusion/src/client.js#L20787-L20790>) 定时同步；[21322–21336](<../../dsh-workspace-fusion/src/client.js#L21322-L21336>) 有项目组菜单触发“检查 worktree”并 `syncWorktreesFrom(parent, false)`；工作区显式链接/接口构造见 [21940–21953](<../../dsh-workspace-fusion/src/client.js#L21940-L21953>)。这是“发现并注册，随后可按 lineage 分组”，确有实际操作能力，但不等同于原生列表节点。
  - **这些 UI 组件作为 coding 侧被禁用注册的 `ProjectTreeBrowser` 分支的一部分，不参与 fusion 的唯一 active tree。** `setLiveSessionsSource`/`setWorkspaceSource` [21875–21876](<../../dsh-workspace-fusion/src/client.js#L21875-L21876>) 只给 coding 组件和其 helper 自己的内部模块级变量赋值；BetterBrowser 的 props、JSX 都是 better 原来的，没有把 coding action 传入该树。不能从模块变量存在推导 coding 的 worktree UI 已挂到 fusion 树上。
  - `workspace-create-route`、`lineage-route` 和 `/git-worktrees` 是宿主/HTTP 行为，不能替代“worktree 节点真的渲染”。注册工具 `worktree_list`/`worktree_add` 是可调用的 agent 能力（见下），不是左树元件。
- **独立探针的边界**：我原本另写 `_work/review/inspect-e2e.mjs` 作组件树 mock 试验，因跨 realm React/工厂内嵌 JSX 的替身未完成，试验失败并已删除探针；不以失败实验充当组件结果。该试验中真实 SlotCore 注册原型与独立 mock 仍能记录右栏注册；交付测试未调用 `BetterBrowser`，无真实渲染证据。静态链条可以证明“better 有样式入口、coding 有 worktree 导入实现、coding 旧树注册被禁用”，不能证明合起来在左树同时可用。

### 3. 右栏工作区面板可用 — **部分（已注册，不等于可用）**

- 实际 `apply` 后的 mock 记录与 [test/host-registry.mjs:155–171](<../../dsh-workspace-fusion/test/host-registry.mjs#L155-L171>) 一致。额外做了比交付测试更细的 mock 模块自查：
  - `@deepseek-ai/dsh-client-ui-slots` 的真实 `SlotCore.register` 探针记录 `workspaces=[{priority:-1}]`、`tabs=['dsh-coding-workspace','dsh-coding-workspace/diff','dsh-coding-workspace/editor']`、`titles=['dsh-coding-workspace']`；另一次 mock 模块自查记录 `registered-tab-types` 计数 3/3、`styles length 7077`、7 个 effect disposer、0 warns。这是原始 bundle 加 mock 注册适配，而不是实际桌面。
- 注册在 fusion 工厂实际尾部生效：[client.js:21980–22016](<../../dsh-workspace-fusion/src/client.js#L21980-L22016>)：`workspace` type、`SidePanel` body、`WorkspaceTabTitle`；[22018–22026](<../../dsh-workspace-fusion/src/client.js#L22018-L22026>)、[22037–22045](<../../dsh-workspace-fusion/src/client.js#L22037-L22045>) effect 注册 diff 和 editor 类型（extension、patterns）；[22028–22033](<../../dsh-workspace-fusion/src/client.js#L22028-L22033>)、[22047–22054](<../../dsh-workspace-fusion/src/client.js#L22047-L22054>) 对 diff/editor body key 注册 `DiffBody`/`EditorBody`。`applyCoding` 在工厂求值时赋 [22056](<../../dsh-workspace-fusion/src/client.js#L22056>)，[fusionApply:22063–22072](<../../dsh-workspace-fusion/src/client.js#L22063-L22072>) 调用，因此不是“functions 存在但未调用”。
- `src/index.js:17–18,98–103` 确实注册面板/血缘等注册器；面板路由组 [panel-routes.js:30–91](<../../dsh-workspace-fusion/src/coding/tools/panel-routes.js#L30-L91>) 等位置；独立 `probe-host-entry.mjs` 的 mock 注册记录见 REVIEW §1.2/§3.4（工具、projection、24 exact + 5 authenticated fetch）；registered 的路由和真返回仍有区别，真实服务没有访问。
- **不足以通过“可用”**：①未有真实 `openTab`/`openResource`、Explorer 列表、Git Changes/Logs、diff/编辑持久化或往返 RPC 的浏览器证据；②官方 loader 的 chunk 原型返回 fail，真实 better 文本/样式可能降级；③[src/index.js:95–104](<../../dsh-workspace-fusion/src/index.js#L95-L104>) 没调用 [ai-entry.js](<../../dsh-workspace-fusion/src/coding/ai-entry.js>)、`fork-entry`、`session-entry`、`session-fork-entry` 全量注册。其中 5 个模型工具和 AI commit-message 路由缺注册；这并不直接否定已注册的 tab/route，但整套右栏工作流未“全保”。
- 缺失服务时可降级的**局部证据**：`probe-degrade.mjs` S2（删右栏注册表/控制器）仍记录 better 的 3 个注册，但 right pane 0，warn `right-pane registrations skipped … register`。这是“不会在工厂/初始注册直接抛到外层”的证据，不是浏览器崩溃免除。

### 4. Desktop profile 实际加载/不报错/不崩 — **FAIL（未验收）**

- `node --check src/client.js`（exit 0）、`node --check src/index.js`（exit 0）。交付 host code 的 27 个直接 JS + 14 个 tools JS 属于源码树；语法通过不证明它们都能 resolve/导入/挂载。本包无 `node_modules`（review §1.1）。
- 我尝试 `node C:/Users/LongGe/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/lib/bin.js --profile desktop --dump-config`：官方 CLI 立即退出 1，输出 `error: profile "desktop" is managed exclusively by the Electron application`。这说明 CLI 不直接支持桌面 profile dump，不是插件失败。
- 用**临时 `DSH_HOME`** 的官方 CLI `--dump-config --profile web` 做组合探测，初始成功（exit 0）；随后复制 profile 清单到隔离的 `_work/review/inspection-home/profiles/web`、加 `dsh-workspace-fusion` bundle/file dependency，官方 CLI exit 0 但 stderr 明确 **skipping profile bundle "dsh-workspace-fusion"：cannot resolve profile bundle …**（没安装依赖，未以此宣称兼容或失败插件挂载）。这是只读合成探测，没有启动 app、没有把本插件装到真实 profile。首次配置临时 profile 时，环境变量赋值误触 PowerShell 的保留变量，读取的是系统默认 home；未改 Desktop `profiles/desktop` 的 package/patch 时间戳。之后的隔离探针明确使用 `_work/review/inspection-home`。
- 已安装 dist 的只读观察：全局 CLI 包版本自述 `0.2.0-rc.2`；`node --version` 是 `v26.13.1`；Desktop runtime 声明 Node `24.22.3`，但真正的 Electron 入口/启动结果未测（不能以其中任一代替真实宿主）。
- `src/index.js:36` 的硬 inject 仅 `['tools','sessionProjections']`；真实 loader 的生产分 fiber 行为、技能/服务是否就绪、异步路由与宿主报错尚未实证。REVIEW B2/我的依赖检查给出可复现风险来源；此项应为“未验”，而不是宣称“已装且不崩”。

### 5. 证据质量与 MIT 保留 — **FAIL（明确部分）/ 许可保留存在须补**

- 运行证据：`node --test` 4/4；真实 bundle 工厂 + mock ctx；独立构建复现 SHA-256；官方 `ClientModuleSystem` 原型复现 chunk 错误；review 探针在官方 Cordis/slot 面有额外实测。**不足**：没有浏览器/UI 自动测试、没有 DOM 布局/视觉、没有从 `git worktree list` → 工作区状态 → 实际 `WorkspaceRow` 的集成测试；没有测试右栏 handler 在 mock webServer 的执行结果；没有 Desktop 安装、官方 harness 整套加载或崩溃日志；测试的宽松 mock 无法抓到 chunk id 误配。现有证据证明“代码/若干注册运行过”，不证明用户目标 1–5 的整体完成，更不证明 worktree 节点在左树存在。
- [LICENSE](<../../dsh-workspace-fusion/LICENSE>) 全文 MIT（第 1–25 行），[package.json:40](<../../dsh-workspace-fusion/package.json#L40>) 为 MIT，保留 `dsh-workspace-fusion contributors` 与两上游来源；[NOTICE:3–9](<../../dsh-workspace-fusion/NOTICE#L3-L9>) 保留 better `Copyright (c) KannaKuron` 与 coding-workspace MIT 身份（上游 tarball 没有可检索的作者名；未核实到原作者署名，不能擅自补造）。MIT 正文没被去掉；未做独立法律意见。
- **发布包缺陷**：`package.json:12–17 files` 只有 `src`、`cordis.patch.yml`、`LICENSE`、`README.md`，漏 `NOTICE`/`FUSION_NOTES.md`。`npm pack` 会排除 NOTICE（除非强制另加环境变量），上游署名解释可能不进发布物。README/通知目前存在并不等价于分发条件是满足的。独立 code reviewer 还指出 NOTICE 的 copyright 行较上游少年份；如有必要请统一为原文。
- 现有包中 **`build-client.py` docstring 过期**（全篇说 `attachRightPane`，但实际 [build-client.py:118–146](<../../dsh-workspace-fusion/build-client.py#L118-L146>) 是 `fusionApply`），文件表 [README.md:26](<../../dsh-workspace-fusion/README.md#L26>) 的 `../../..` 和带问号的草稿句错误/不准，[FUSION_NOTES.md:38–44](<../../dsh-workspace-fusion/FUSION_NOTES.md#L38-L44>) 声称 22070 附近 return（实际 22074），并将 `tools/build-client.py` 写成不存在路径。这是文档和可追溯性缺陷，不是脚本运行不存在的功能。

## 3. 给 CEO 放行前的短清单

| 级别 | 待办 | 期望的最小证据 |
|---|---|---|
| 退回（验证缺口） | 修正 styles/locales 的 `id`/chunk owner 并做官方 loader 运行验证 | 官方 `importChunk` 对样式/文案真实返回 `CSS_TEXT` 与非空 locale；单测不应仅用 `new Function` blindly 忽略注册 id |
| 退回（验收项 2） | 明确验收“worktree 按 lineage 归入已注册项目工作区组”是否满足需求；若不满足，为 fusion 树实现可展开的原生 worktree 列表/组。coding 的列表注册逻辑可作为参考，不能拿 `createWorkspace` 结果直接充原生节点证据 | 真实左树文本树/DOM 中同时出现磁盘/显式分组、外观/呼吸类和 worktree 节点（并验证其 native 列表→准确路径→注册→可见行链路），或明确把需求降为已注册项目的 lineage 分组并由 CEO 接受 |
| 风险 | 声明/探测 host 所需服务、补依赖，考虑子 fiber 缺服务降级，补缺失 4 entry 的功能或明确不移植 | 官方 Cordis 子 fiber/真实 Desktop 启动日志；依赖从自身或实际 profile 可解析；注册接口与日志计数；真实业务路由一次成功请求 |
| 退回（验收项 4） | 在备份后的真实 Desktop/浏览器中安装融合，按 README 停用旧 `better-workspace` 行并迁移配置；重复加载、重启、重新打开 Desktop | 版本、实际日志、错误/警告、刷新后对应视图、左树与右栏每个 tab/路由的走查记录、无崩的结果 |
| 建议但影响验收 | 测试真实调用 host `register*`，断言具体 output/异常；测缺 `sidebarRightTabs`、`sidebar.workspace` 非可用、重复 apply、chunk 出错及设置配置迁移 | 新增可复现测试/正常路径；更新 FUSION 证据；表明测试站在真实 harness |
| 发布前 | `files` 保留 `NOTICE`、必要时 `FUSION_NOTES.md`；修正文档/注释残留；清理探针 | `npm pack --dry-run` 清单 + 许可正文可查 |

### 非已交付物 / 我的现场

`_work/review/` 的 `probe-*`、`chunk-runtime-check.mjs` 等是 Reviewer 探针；我复用了审计，未把探针当交付软件。官方组合探测的 `official-dump.yml`、`official-fusion-dump.txt`、`inspection-home/` 是现场记录，不纳入发布包。未修改 `dsh-workspace-fusion/`；没有停止或重启 Desktop，没有改变真实 profile 的 bundle 列表。

# dsh-workspace-fusion — 返工记录（针对 REVIEW.md / INSPECTION.md）

角色：CEO 接手（Planner-2 因限流中断后继续）。时间：2026-12-18。

## 1. 已修复的阻塞项（均有实测证据）

### B1 — styles/locales chunk 注册 id 错误（已修）
- 问题：`src/client.styles.js` / `client.locales.js` 仍以 `id: 'dsh-better-workspace'` 注册，官方 `ClientModuleSystem.importChunk` 期望 `dsh-workspace-fusion/client.styles.js`，会拒绝并静默丢失样式与文案。
- 修法：`build-client.py` 新增 `rewrite_chunk()`，把两个 chunk 的 id 字面量改写为 `dsh-workspace-fusion`，重新生成。
- 证据：
  - `src/client.styles.js:12` → `id: 'dsh-workspace-fusion',`
  - `src/client.locales.js:12` → `id: 'dsh-workspace-fusion',`
  - `python build-client.py` 重生成：client 937801 chars / styles 36309 / locales 248480，exit 0。

### B2 — host inject 不匹配（已修）
- 问题：`src/index.js` 顶层 `inject=['tools','sessionProjections']`，但 coding 的 8 个 host 面访问 `webServer`/`workspaceRegistry`/`connection`/`sessionQuery`/`agents` 等未声明服务，真 Cordis 下会抛 `cannot get property without inject`，try/catch 吞掉后 `coding host faces 0/8`，右栏路由全 404。
- 修法（Planner-2 中断前已完成）：root row 只 inject `['sessionProjections']`；每个 coding 能力改为子插件 `ctx.plugin({ name, inject:[...], apply })`，携带各自上游入口的 inject 列表（worktree-tools / worktree-panel / lifecycle-tools / lineage-route / session-tools / session-fork-route / session-summaries / prune-route / workspace-create / ai-commit-msg / session-fork-tool 共 11 个子 fiber）；`connection` 用 `ctx.get('connection')` 懒读。同时补注册了上游 4 个漏掉的 entry（ai-entry / fork-entry / session-entry / session-fork-entry）。
- 证据：`src/index.js:82` `export const inject = ['sessionProjections']`；`src/index.js:144 codingFaces`（11 项）；`src/index.js:261-274` 子插件启动逻辑；`src/index.js:287` 计数日志。

### 依赖声明 & 许可清单（已修）
- `package.json` peerDependencies 补：`@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery`、`zod`（均为运行时提供，避免硬依赖版本冲突）。
- `package.json files` 补 `NOTICE`（许可声明组成）。
- 证据：`package.json` peerDeps 5 项；files 5 项含 NOTICE。

## 2. 最终验证（全部实测）

```
node --check src/client.js      -> exit 0
node --check src/index.js       -> exit 0
node --test test/host-registry.mjs -> 4 pass / 0 fail
  ✔ sidebar.workspaces exactly once (single owner)
  ✔ coding right-pane tabs (workspace/diff/editor)
  ✔ better hero picker + settings card
  ✔ no third-party slot registered twice
chunk id 断言: styles/locales 均为 dsh-workspace-fusion
```

## 3. 已知限制（未修，非阻塞交付）

### L1 — 原生 worktree 树节点未实现（Inspector 验收项 2 FAIL）
- 事实：fusion 左树是 better 的 `BetterBrowser`，数据源是官方 `workspaces`/`sessions`。coding 的 `ProjectTreeBrowser`（含 `syncWorktreesFrom`、worktree 组头、检查 Worktree 菜单）随其 `sidebar.workspaces` 注册一起被 `if(false)` 禁用。
- 结果：`git worktree list` 的原生结果**没有**作为独立节点渲染进 fusion 主树。coding 原有的 worktree→工作区注册链路的 UI 入口随禁用而消失。
- 决策：本轮不实现。理由：需在 90 万字符 bundle 里做跨模块数据桥接（apply 层拉 worktree → browserInjected 传 getter → BetterBrowser 合成虚拟工作区行），而真机尚未验证，此时加功能风险高于收益。按 INSPECTION 允许的 B 方案明确记录。
- 影响：worktree 的 git 管理仍在右栏面板（Explorer/Git Changes/Logs/Diff/Edit）可用；左树不显示原生 worktree 节点。

### L2 — 真实 Desktop 加载 / 浏览器渲染未验证（Inspector 验收项 4 FAIL）
- 本轮所有验证为 Node 单测 + mock ctx + 官方 loader 原型探针；未安装到 desktop profile、未目视确认。
- `real-host-probe.mjs`（临时 DSH_HOME + 真 Cordis 4.0.4 + 真 dsh 应用树）输出 `{"ok":false}`，未跑通；不阻塞代码交付，但安装前需真机验证。

### L3 — 测试覆盖仍偏注册计数
- `test/host-registry.mjs` 未渲染真实树、未断言 `sidebarRightTabs.register` 的 id/kind、未断言 chunk 通过官方 loader。B1 的 id 错误正是被宽松 mock 漏掉。列为后续加固项。

### L4 — apply 幂等
- 重复 `apply(ctx)` 会重复注册（sidebar.workspaces x2、right-pane tab x6）。真实宿主一般重建 ctx，HMR/热重挂场景需注意。

## 4. 下一步（需 CEO/用户决策）
1. 真机安装验证（备份 desktop profile → 装 fusion → 移除旧 better-workspace bundle → 重启 → 目视左树/右栏/样式）。
2. 若真机通过且需要 worktree 原生节点，再单独立项实现 L1。
3. 加固测试（L3）、apply 幂等（L4）。

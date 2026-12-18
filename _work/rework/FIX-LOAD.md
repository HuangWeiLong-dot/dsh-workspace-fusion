> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# FIX-LOAD — dsh-workspace-fusion 加载失败诊断与修复

- 日期：2026-12-18 14:05 +08:00 (Asia/Shanghai)
- 执行角色：Implementer（DevOps Automator）
- 目标 profile：`C:\Users\LongGe\.dsh\profiles\desktop`
- 插件包：`A:\GITHUB_MY_REP\Plugins\dsh-workspace-fusion`
- 运行 DSH 版本：**0.3.0-rc.4**（`cordis_inspect` → `Runtime.getVersion`）
- **未重启 / 未关闭 DSH**。修复通过 DSH 自身的插件管理 enable 流程即时生效。

---

## 1. 备份删除确认（用户明确要求：直接删）

- 删除前逐项核验绝对路径：`C:\Users\LongGe\.dsh\profiles\desktop\_backup-20261218-134757`
  - `Get-Item.FullName` == 预期路径 ✅
  - 属性 `Directory`，创建时间 2026-12-18 13:47:57
  - 仅含 2 个文件：`cordis.patch.yml`、`package.json`（改前旧版内容，不含 fusion 行）
- 删除命令：`Remove-Item -LiteralPath <上述绝对路径> -Recurse -Force`
- 删除后核验：`Test-Path` = False；profile 根目录再无 `_backup*` 同名目录 ✅

---

## 2. 根因（有日志证据，非猜测）

### 2.1 现象

`list_plugins` 中 fusion 行 `include:workspace-fusion`：`enabled: true`，但 **`fiberPhase: null`**（其余所有正常插件均为 `active`）；`Config.listConfigs(name=dsh-workspace-fusion)` 报 `status: inactive`。即：DSH 已识别并启用了 bundle/row，**但插件 fiber 从未激活**。

### 2.2 直接证据

调用官方机制强制 enable 该行，DSH 返回明确 import 错误：

```
plugin_manager set_plugin {target:"include:workspace-fusion", enabled:true}
→ stage:"enable", application:"failed", error.code:"operation-error",
  diagnostic: "dsh: warning: 1 entry did not activate
               workspace-fusion (dsh-workspace-fusion): failed to import:
               SyntaxError: The requested module '@deepseek-ai/dsh-session'
               does not provide an export named 'Session'"
```

### 2.3 因果链

1. fusion 的 host (`src/index.js`) 静态导入 `./coding/tools/session.js` 与 `./coding/tools/session-summaries-route.js`。
2. 这两个模块从 **profile 安装的** `@deepseek-ai/dsh-session-query@0.2.2-rc.1`（package.json 的 `dependencies`）导入 `extractSessionEventText`。
3. 该旧版 `@deepseek-ai/dsh-session-query/lib/index.js` 顶部有：
   ```js
   import { Session, SessionLogOffset, SessionSeq, foldSurface, ... }
     from "@deepseek-ai/dsh-session";
   ```
4. 当前运行 DSH **0.3.0-rc.4** 的宿主 `@deepseek-ai/dsh-session` **不再导出 `Session` 值**。ESM 命名导入在模块实例化阶段即失败 → 整个 host row `failed to import` → fiber 永远 pending → 浏览器侧 `client.js` 也没有被 boot graph 挂载 → 用户看到"插件没加载出来"。
5. 这与"操作日志里没有 fusion enable 记录"并不矛盾：CEO 装包时（13:47–13:49）DSH 尚未重启，运行中的 loader 尚未 compose 新 bundle；13:51 重启后 loader 首次尝试挂载 fusion 就撞上上述 import 错误，行被留在 inactive。

### 2.4 排除项（已逐一核实，非根因）

| 排查项 | 结论 |
|---|---|
| `cordis.patch.yml` row 格式 | 与正常工作插件 `dsh-persona-switcher` 的 `- insert: [{id, name, config}]` 结构一致 ✅ |
| `package.json` `dsh.bundle.patch`/`dsh.client.inject` | 路径正确（`./cordis.patch.yml`），名字与 bundles 列表 `dsh-workspace-fusion` 一致 ✅ |
| profile 装包状态 | `list_bundles`：`dsh-workspace-fusion` `enabled:true, installed:true`，row `workspace-fusion` 存在 ✅ |
| `node_modules` 实体 | 真实目录（非链接），45 个 src 文件与源码树一致，`src/client.js` 942557 B 存在 ✅ |
| client chunk 注册 id（旧 REVIEW 的 B1） | `client.js`/`client.styles.js`/`client.locales.js` 均为 `id: 'dsh-workspace-fusion'`，源码与安装包哈希一致，**已修复** ✅ |
| session log 里的 loader 报错 | 解出 3 个近期 session 日志，无 DSH loader 级 fusion 错误（命中均为任务描述文本）；真正的错误由 `set_plugin` 诊断给出 ✅ |

---

## 3. 修复动作（只改 fusion 包源码，未动第三方 node_modules / `_ref/`）

目标：切断对不兼容旧包 `@deepseek-ai/dsh-session-query@0.2.2-rc.1` 的运行时依赖。

1. 新增 `src/coding/session-event-text.js`：本地、零依赖实现 `extractSessionEventText`（逐字移植上游该纯函数，覆盖 user/assistant message、tool call/result、todo/write、turn/end 等事件类型）。
2. 修改两处导入：
   - `src/coding/tools/session.js`: `from '@deepseek-ai/dsh-session-query'` → `from '../session-event-text.js'`
   - `src/coding/tools/session-summaries-route.js`: 同上
3. 因 profile 的 `node_modules/dsh-workspace-fusion` 是**真实拷贝**而非 junction，将 3 个改动文件同步到：
   `C:\Users\LongGe\.dsh\profiles\desktop\node_modules\dsh-workspace-fusion\src\`
   并用 SHA-256 逐文件核对一致 ✅
4. 不需要重新 build：host 侧直接加载 ESM 源码；client bundle 无变更。

---

## 4. 验证证据（全部为修复后实时读取，未重启 DSH）

| # | 验证 | 结果 |
|---|---|---|
| 1 | `plugin_manager set_plugin {target:"include:workspace-fusion", enabled:true}` | **`application: "applied"`, `warnings: []`**（修复前同一调用为 `failed` + `Session` import 诊断）✅ |
| 2 | `plugin_manager list_plugins`（offset 200） | `include:workspace-fusion`: `enabled:true`, **`fiberPhase:"active"`** ✅ |
| 3 | `cordis_inspect` Client `Slots.listSubTree("sidebar.workspaces")` | occupants = **`{registrant:"dsh-workspace-fusion", priority:-1, active:true}`**；官方 occupant `{registrant:"Nv", priority:0, active:false}` 已被 shadow ✅ |
| 4 | `get_goal`/会话日志复查 | 无新的 import 错误；修复前的 `does not provide an export named` 不再复现 ✅ |
| 5 | DSH 进程启动时间 | 全部 13:51 之后启动（修复动作发生在 14:00+），**未重启 DSH** ✅ |

结论：**DSH 已经识别、启用了 fusion 行，host fiber 处于 active，浏览器侧 fusion 已成为 `sidebar.workspaces` 的唯一 active owner**。用户刷新/当前页面即可看到融合后的工作区侧栏；不需要手动重启 DSH。

> 说明（诚实边界）：`Config.listConfigs` 在此刻返回 `status: "absent"`——该接口投影的是插件 Config schema，fusion 没有声明 Config 模式，且 enable 后 fiber 刚被重新挂载；此项不作为失败证据。决定性证据是 `set_plugin application: applied` + `fiberPhase: active` + Client slot active owner 三项实时状态。

---

## 5. 是否需要用户重启

**不需要。** 修复通过 DSH 插件管理 `set_plugin enable` 已即时挂载生效，无需用户手动重启 DSH。若用户在浏览器端暂时看不到新 UI，刷新页面（Ctrl+R / F5）即可让 client bundle 重新挂载。

---

## 6. 遗留与建议

- `package.json` 里的 `dependencies: {"@deepseek-ai/dsh-session-query": "0.2.2-rc.1"}` 仍在（fusion 包声明）。现在不再被 host 静态导入，故不阻塞加载；后续若清理依赖可移除该条，避免再次踩旧包兼容坑。
- 建议 CI 加一条"用当前运行时版本 import host 入口"的冒烟测试，能在安装阶段捕获这类 ESM 命名导出不兼容。
- 旧 INSTALL.md 中"需用户手动重启才生效"的说法已被本次修复取代：**重启不是必要条件**。

---
DevOps Automator / Implementer — 2026-12-18

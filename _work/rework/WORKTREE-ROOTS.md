> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# WORKTREE ROOTS — fusion 左树「Worktrees」分组为空

日期：2026-12-18
范围：`dsh-workspace-fusion`（浏览器半边 `src/client.js` + 包内 `cordis.patch.yml`）

---

## 1. 根因

`src/client.js` 的 `rootsOf()`（原 L8446 附近，位于 `/* ============== fusion: native git worktree data source ============ */` 块内）**只从已注册工作区路径推导 repo 根**：

```js
if (snap && Array.isArray(snap.ids) && snap.byId ...) {
  for (const id of snap.ids) { const w = snap.byId[id]; if (w) push(w.path) }
}
```

当前 DSH 已注册的工作区里**没有 git 仓库**（当前工作区 `A:\GITHUB_MY_REP\Plugins` 不是 git 仓库），因此 `rootsOf()` 返回空数组 → `refresh()` 一个请求都不发 → 左树「Worktrees」分组永远为空（功能本身已实现、能列 worktree、能点进会话、复用了 better 树的 FolderRow / WorkspaceRow 样式）。

真正有 worktree 的仓库是 `A:\GITHUB_MY_REP\InputA`，它有 **7 个 side worktree**（另有仓库自身的 main worktree），但它**没有**被注册为 DSH 工作区。

## 2. 方案（按 CEO 决策实现，未改方案）

repo 根来源改为 **「已注册工作区路径」∪「配置化根列表」**：

1. **包内 `cordis.patch.yml`** 给 `workspace-fusion` row 加 `config.worktreeRoots`：

   ```yaml
   - insert:
       - id: workspace-fusion
         name: 'dsh-workspace-fusion'
         config:
           worktreeRoots:
             - 'A:\GITHUB_MY_REP\InputA'
   ```

   YAML 里 Windows 路径用单引号，避免 `\` 转义问题。

2. **`build-client.py` 构建期注入**：新增 `configured_worktree_roots()` 读取包内 `cordis.patch.yml`（`yaml.safe_load`，行 id `workspace-fusion`），由 `js_string_list()` 渲染成 JS 数组字面量，替换模板占位符 `__FUSION_WORKTREE_ROOTS__`。产物常量：

   ```js
   const FUSION_WORKTREE_ROOTS = ['A:\\GITHUB_MY_REP\\InputA']
   ```

3. **运行期覆盖（可选增强）**：浏览器半边在 `apply()` 里通过 `ctx.inject(['configForms'], …)` 读 `workspace-fusion` row 的 ConfigForm 快照，取 `value.worktreeRoots` 作为 `fusionWorktreeLiveRoots`，与构建期常量合并进 `rootsOf()`。这是必要的：profile 自己的 `cordis.patch.yml` 里 `workspace-fusion` row 的 `config` 会**整体覆盖**包内 row 的 config，所以 profile 层也写了同一份 `worktreeRoots`（见 §5）。运行期读取让用户改配置后立即生效（订阅 form → 自动 refresh）。

4. **`rootsOf()` 合并后逐根 POST** `/dsh-coding-workspace/git-worktrees`（body `{dir}`），去重逻辑保持不变（worktree 路径与已注册工作区路径相同时不重复显示）。

## 3. 路由行为确认（`src/coding/tools/panel-routes.js:88-126`）

已读源码确认：

1. `dir` 必须是已存在目录，否则 400「目录不存在」；
2. `git rev-parse --show-toplevel` 从 `dir` **向上**定位仓根（传仓内子目录也行）；
3. 不是仓库 → `{ok:true, isRepo:false, worktrees:[]}`；
4. 是仓库 → `git worktree list --porcelain`，最多取 50 条。

**该路由不会递归扫描子目录。** 所以：

- 传父目录 `A:\GITHUB_MY_REP` → `isRepo:false` → 空列表 → **无效**；
- 必须传**具体仓库根** `A:\GITHUB_MY_REP\InputA` → 返回该仓的全部 worktree。

因此配置里写的是仓库根路径列表，而不是父目录。

## 4. 顺带修正：main worktree 不计入分组

`git worktree list --porcelain` 的**第一条**就是仓库自身的 main worktree（就是仓库根目录本身）。`A:\GITHUB_MY_REP\InputA` 实际返回 **8** 条（main + 7 个 side worktree）。CEO 的验收期望是 **7**，所以分组只应显示 side worktree。

实现：读取结果里跳过 `wt.isMain === true` 的条目，并额外按 `body.root` 归一化比对跳过与仓根同路径的条目。仓库根本身仍可通过正常的工作区入口打开，不该在自己的「Worktrees」分组里重复出现。

`A:\GITHUB_MY_REP\InputA` 的 7 个 side worktree：

| 分支 | 路径 |
|---|---|
| `feat/course-detail-bookmark-playlist` | `A:\GITHUB_MY_REP\InputA-worktree-feat-course-detail-bookmark-playlist` |
| `feat/general-tts-entry` | `A:\GITHUB_MY_REP\InputA-worktree-feat-general-tts-entry` |
| `feat/lessons-saved-fold-groups` | `A:\GITHUB_MY_REP\InputA-worktree-feat-lessons-saved-fold-groups` |
| `feat/stats-detail-page-rebuild` | `A:\GITHUB_MY_REP\InputA-worktree-feat-stats-detail-page-rebuild` |
| `feat/unify-miuix` | `A:\GITHUB_MY_REP\InputA-worktree-feat-unify-miuix` |
| `fix/persist-lesson-import-language-switch` | `A:\GITHUB_MY_REP\InputA-worktree-fix-persist-lesson-import-language-switch` |
| `fix/persist-word-popup-meanings` | `A:\GITHUB_MY_REP\InputA-worktree-fix-persist-word-popup-meanings` |

## 5. 改动清单

### 工作区（源）

| 文件 | 改动 |
|---|---|
| `dsh-workspace-fusion/cordis.patch.yml` | `workspace-fusion` row 新增 `config.worktreeRoots: ['A:\GITHUB_MY_REP\InputA']` |
| `dsh-workspace-fusion/build-client.py` | 新增 `import yaml`；新增 `configured_worktree_roots()` / `js_string_list()`；`WT_MODULE_BLOCK` 注入 `FUSION_WORKTREE_ROOTS` 常量 + `fusionWorktreeLiveRoots` 运行期覆盖；`WT_APPLY_BLOCK` 新增 ConfigForm 读取块；`rootsOf()` 合并配置根；worktree 条目过滤 main worktree |
| `dsh-workspace-fusion/src/client.js` | **构建产物**（由 `build-client.py` 重新生成，未手改） |
| `dsh-workspace-fusion/src/client.styles.js` | 构建产物（本次无实质变化） |
| `dsh-workspace-fusion/src/client.locales.js` | 构建产物（本次无实质变化） |

### 已安装 profile

| 文件 | 改动 |
|---|---|
| `C:\Users\LongGe\.dsh\profiles\desktop\node_modules\dsh-workspace-fusion\src\client.js` | 从工作区同步 |
| `…\src\client.styles.js` | 同步 |
| `…\src\client.locales.js` | 同步 |
| `…\cordis.patch.yml` | 同步 |
| `C:\Users\LongGe\.dsh\profiles\desktop\cordis.patch.yml` | `workspace-fusion` row 的 `config` 新增 `worktreeRoots`（profile 层 config 覆盖包层 config，必须写同一份） |

SHA-256 逐文件核对（源 ↔ 已安装）全部一致：

```
src\client.js         7AAB303997349EA57DD2FC04ADE49B79167CD7B7F3379D602684B6EABB1A55B6
src\client.styles.js  9C2A65E3F91E79C7C481EE8B1D01BA8B35CBC9A553FE6F1B57F07D8EC003C18C
src\client.locales.js 271D5BE8C6AC7B8CDD1AACD2FD60617DE20E5708055A4FD770A6647E8B1DD139
cordis.patch.yml      53C66804C1CFA1EBF45E35150BB0D658BD7A3053686FFF537D3794C08229E573
src\index.js          109397ABFA4372BE1F06B0F067EF80762AB601DC0E8EAC2953E80BA32DA40E6F
package.json          81E85F2FE1ECADBA79B9A664A74BCF8E5440C0B5DF2681BED3E7E1B1E2E203C0
```

## 6. 验收结果

| 项 | 命令 | 结果 |
|---|---|---|
| 重新生成 | `python build-client.py` | ✅ wrote client.js 952966 chars / client.styles.js / client.locales.js |
| 语法 | `node --check src/client.js` | ✅ exit 0 |
| 主机注册测试 | `node --test test/host-registry.mjs` | ✅ **4/4 通过**（single owner 断言未破：`sidebar.workspaces` 仍恰好 1 处、priority -1） |
| `if (false) {` 计数 | 全文件 grep | ✅ **仍只有 1 处**（coding 的 `sidebar.workspaces` 注册仍被禁用，未复活） |
| 同步 | SHA-256 逐文件 | ✅ 见上表，源 ↔ 已安装全部一致 |
| 未重启 DSH | — | ✅ 本次未重启、未关闭 DSH |

另外：`git worktree list --porcelain`（在 `A:\GITHUB_MY_REP\InputA`）实测 8 条 = main + 7 side；profile `cordis.patch.yml` 用 PyYAML 解析通过，`workspace-fusion` row 的 `config` 键为 `['worktreeRoots', 'styling']`，`worktreeRoots == ['A:\\GITHUB_MY_REP\\InputA']`。

## 7. 用户刷新 / 重启后应该看到什么

刷新页面或重启 DSH Desktop 后：

- 左树出现 **「Worktrees」** 分组（FolderRow 样式，与 better 树的其它分组一致，默认展开）。
- 展开后是 **7 行**（`A:\GITHUB_MY_REP\InputA` 的 side worktree），每行显示**分支名**为主标签、**路径**为副标签；点行展开可看完整路径并有「进入」按钮 / 「刷新」按钮；点主标签即按 adopt-then-startSession 流程把该 worktree 注册为正式工作区并开新会话，之后虚拟行消失、真实工作区行接管（去重逻辑未变）。
- 仓库根 `A:\GITHUB_MY_REP\InputA` **不**出现在分组里（main worktree 被过滤），需要时用正常的工作区添加入口打开。
- 已在左树里的正式工作区路径不会重复出现在分组里。

## 8. 已知限制

1. **配置是静态列表，不会自动发现仓库**。`worktreeRoots` 需要手工维护；新增仓库后要把它加进 `cordis.patch.yml`（并重新 `python build-client.py`，因为构建期常量是打进 bundle 的）或加进 profile 的 `cordis.patch.yml`（运行期 ConfigForm 覆盖，无需重建即可生效）。
2. **列表项必须是仓库根**，不是父目录 —— 路由只做 `git rev-parse --show-toplevel` 向上查找，不递归扫描子目录。填父目录会静默得到 `isRepo:false` / 空列表。
3. **路由每仓最多返回 50 个 worktree**（host 侧 slice(0, 50)）。
4. **构建期常量与运行期覆盖是并集**，不是覆盖关系：包内 `cordis.patch.yml` 的 `worktreeRoots` 与 profile 层的 `worktreeRoots` 会同时生效、路径去重。profile 层目前写的是同一份值。
5. **profile 层的 row config 覆盖包层 row config**，所以两份 `cordis.patch.yml` 的 `workspace-fusion` row 都要有 `worktreeRoots`（或者 profile 层的那份单独列全）；只改包内那份而不改 profile 层，profile 行的 config 会把它盖掉。
6. **未重启 DSH**：本次改动只落盘，宿主进程与浏览器仍持旧 bundle。用户需刷新页面（浏览器半边随 HMR/刷新重载）或重启 DSH 才能看到效果。
7. **未新增样式表**：worktree 分组与行完全复用 better 树的 FolderRow / WorkspaceRow 样式。

# dsh-workspace-fusion

DSH Desktop 融合插件（新包，位于 workspace 下；不改第三方 `node_modules`）。

将 MIT 许可的 `dsh-better-workspace@0.51.4` 与 `dsh-coding-workspace@0.10.1` 的能力合并进同一个包：

- **左侧工作区树**（better）：磁盘路径嵌套 + 显式分组（workspace/session groups）+ 颜色/图标/Emoji/发光/描边 + 状态呼吸灯 + hero 选择器 + 设置卡片。
- **Worktree 管理**（coding）：`git worktree` 列表/新增、lineage 推断、工作区创建路由。
- **右侧工作区面板**（coding，保留原始 `/dsh-coding-workspace/*` RPC）：资源管理器、Git Changes/Logs、Diff、Edit tabs。

## 为什么是一个新包

两个上游包都注册 `sidebar.workspaces`（priority -1）→ 渲染 owner 冲突。本包在构建时把 coding 侧该槽位注册语句禁用（`if (false)`），只保留 better 侧的树作为唯一 owner；coding 的右栏 `sidebar.right.pane.tab*` 注册与其它能力全部保留。

## 文件

| 路径 | 说明 |
|---|---|
| `package.json` | 导出 `.`→`src/index.js`、`./client`→`src/client.js`；含 `dsh.bundle.patch` 与 `dsh.client.inject`；MIT |
| `cordis.patch.yml` | 单行 `insert: { id: workspace-fusion, name: dsh-workspace-fusion }` |
| `src/index.js` | host 半：better host 面（title-source projection、group API、preset API、继承）+ coding host 面（worktree 工具、面板路由、lineage 等） |
| `src/client.js` | 浏览器 bundle（~937KB，单文件） |
| `src/client.styles.js` / `src/client.locales.js` | better 样式与文案 chunk |
| `src/coding/**` | 上游 host JS 模块（coding 36 个 + better 5 个） |
| `test/host-registry.mjs` | 槽位注册测试 |
| `build-client.py` | 构建脚本（ROOT 相对本包，只读 `../../..` 的 `_ref`? 见脚本）；重新生成 `src/client.js`（从 `_ref/` 重新生成 `src/client.js`） |
| `LICENSE` / `NOTICE` | MIT + 上游署名 |
| `FUSION_NOTES.md` | 设计、验证证据、已知限制、安装步骤 |

## 验证

```powershell
cd dsh-workspace-fusion
node --check src/client.js
node --check src/index.js
node --test test/host-registry.mjs   # 4/4 pass：单 owner、右栏 3 tabs、hero/settings、无重复注册
```

## 安装（desktop profile，见 FUSION_NOTES §5）

1. 备份 profile `package.json` / `cordis.patch.yml`。
2. 将本包作为 file 依赖加入 profile `package.json` dependencies，并在 `dsh.profile.bundles` 中用 `dsh-workspace-fusion` 替换 `dsh-better-workspace`（profile 当前未装 coding-workspace）。
3. 移除/迁移 `cordis.patch.yml` 中旧 `better-workspace` 行配置。
4. 重启 DSH Desktop，确认日志出现 `[dsh-workspace-fusion] host half loaded`，检查左树自定义、hero 选择器、右栏 Explorer / Git / Diff / Edit。

## 上游

- dsh-better-workspace 0.51.4 — MIT — https://github.com/KannaKuron/dsh-better-workspace
- dsh-coding-workspace 0.10.1 — MIT — npm `dsh-coding-workspace`

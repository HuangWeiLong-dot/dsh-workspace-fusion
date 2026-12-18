# dsh-workspace-fusion

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek-Harness-4b6bfb)](https://github.com/deepseek-ai/deepseek-harness)
[![dsh plugin](https://img.shields.io/badge/dsh-plugin-5b8def)](https://github.com/deepseek-ai/deepseek-harness)

> A community plugin for **DeepSeek Harness (dsh)** — fusing
> [dsh-better-workspace](https://github.com/KannaKuron/dsh-better-workspace) and
> [dsh-coding-workspace](https://github.com/Aealen/dsh-coding-workspace) into one
> package: the highly customisable sidebar tree on the left, the coding workbench
> on the right, and git worktree / branch management in between.

DeepSeek Harness 的融合插件：把「好看又好调」的左侧工作区树、右侧编码工作台（资源管理器 / Git / Diff / Edit）和 git worktree / branch 管理合并进同一个包，并补上你一直想要的那些细节。

---

## ✨ 能力一览

| 模块 | 来源 | 能力 |
|---|---|---|
| **左侧工作区树** | better-workspace | 磁盘路径嵌套 + 显式分组（workspace / session groups）+ 颜色 / 发光 / 字重 / 描边 / 图标 / Emoji + 状态呼吸灯 + hero 选择器 + 设置卡片 |
| **右侧工作台** | coding-workspace | Explorer、Git Changes / Logs、Diff、Edit 四个面板 tab；保留原始 `/dsh-coding-workspace/*` 路由 |
| **Worktree 管理** | this fork | 见下节 |

### 🌿 Worktree / Branch

- **只读已注册工作区**：某个项目被加进 workspace，才会读取它仓库的 worktree；不再扫描无关的机器路径。
- **挂在所属项目下**：worktree 行直接嵌套在它的项目（workspace）行下面，跟随项目展开/折叠。
- **分支识别**：workspace 行显示当前分支（来自 `repo-info`）；worktree 行显示自己的分支 badge（过长省略，悬停看全名）；与 workspace 当前分支相同的 worktree 会带「当前 / Current」标记。
- **GitHub 风格标签**：worktree 行显示 label chips。按分支前缀自动识别：`feat/`→`feat`、`fix/`→`bug`、`docs/`→`docs`、`chore/`→`chore`、`refactor/`→`refactor`、`test/`→`test`、`ci/`→`ci`、`perf/`→`perf`。右键 → Customize → **Labels** 可手动增删，选 **Auto** 恢复自动识别。
- **直接新建会话**：点 worktree 行的 **New Session** → 该 worktree 自动注册为正式 workspace → 用官方 `startSession(workspaceId)` 新建并打开会话（不会再弹「choose your folder / choose your workspace」）。
- **外观不丢**：worktree 升级成 workspace 后，它的颜色、图标、labels、branch 配置会自动迁移到新的 workspace 条目；Customize 仍可继续编辑。
- **清理彻底**：删除 workspace 时，它名下的会话会被归档并从列表中移除；对应的 worktree 会立即回到主项目的 worktree 列表。

### 🎨 自定义（Customize）

**右键任意行 → Customize appearance**，弹窗按三组组织：**TEXT** / **ICON** / **PREVIEW**。

- 文字：颜色、发光、字重、阴影、描边（宽度 + 颜色）、RGB 高级通道（折叠）
- 图标：图标选择（默认图标网格 + Emoji，`folder` / `workspace` / `session` 可用）、**图标颜色**（所有行类型可用，含主题色槽，切换主题自动换色）
- 工作区行额外有 **BRANCH** 区：分支 badge 的显隐、颜色、图标
- worktree 行额外有 **LABELS** 区：17 个预设 label 任意切换，或选 Auto 恢复自动识别
- 外观配置逐字段合并：设置卡片里的全局默认 ← 单行自定义优先；`auto:N` 主题槽跟随深浅主题切换

所有颜色都走宿主 token（`--dsw-alias-*` / `--dsw-radius-*`），深浅色自动跟随。

---

## 📦 安装

要求：**DeepSeek Harness ≥ 0.3.0-rc.4**、Node ≥ 24.9。

```bash
# 桌面版（desktop profile）
dsh plugin --profile desktop add github:HuangWeiLong-dot/dsh-workspace-fusion

# 或 Web / 其它 profile
npx -p @deepseek-ai/dsh dsh plugin --profile web add github:HuangWeiLong-dot/dsh-workspace-fusion
```

装好后重启 DSH（或重新启用插件）。**不要同时安装** `dsh-better-workspace` 或 `dsh-coding-workspace`——三者都会抢 `sidebar.workspaces`（priority -1），同时启用会冲突。请先卸载旧的 better-workspace。

> 本包是从源码构建的单文件 bundle 直接发布；npm 包的构建产物已包含在 `src/` 中，无需本地构建即可安装。

---

## 🧭 使用小抄

- **给工作区/会话/worktree 换外观**：右键该行 → `Customize appearance…`
- **给 worktree 改标签**：右键 worktree 行 → Customize → **LABELS** → 点选 chips；`Auto` 恢复按分支名自动识别
- **自定义 workspace 的分支 badge**：右键 workspace 行 → Customize → **BRANCH**（显隐 / 颜色 / 图标）
- **在 worktree 里开工**：点 worktree 行的 `+`（New Session）→ 自动注册 workspace 并打开会话
- **删掉 worktree 自动建的工作区**：右键该 workspace → Delete workspace；它的会话会被归档，worktree 回到主项目列表
- **展开 worktree**：显示它名下的会话（包括尚未发过消息的空白会话）
- **组/颜色/折叠状态**：与 better-workspace 相同的设置卡片与 hero 选择器

---

## 🗂 仓库结构

```
dsh-workspace-fusion/
├─ package.json           # dsh.bundle.patch + dsh.client.inject + engines
├─ cordis.patch.yml       # insert one row: workspace-fusion
├─ src/
│  ├─ index.js            # host 半边（Cordis 插件；config schema + 各 coding 子服务）
│  ├─ client.js           # 浏览器 bundle（单文件，由 build-client.py 生成；勿手改）
│  ├─ client.styles.js    # 样式 chunk（由 build-client.py 生成）
│  ├─ client.locales.js   # 文案 chunk（由 build-client.py 生成）
│  └─ coding/             # 来自 coding / better 的 host 模块（MIT）
├─ test/host-registry.mjs # 槽位注册冒烟测试（node --test）
├─ build-client.py        # 构建脚本：读 _ref/ 两个上游包 → 生成三件产物
├─ LICENSE / NOTICE       # MIT + 上游署名
└─ README.md
```

### 为什么是一个新包？

两个上游都注册 `sidebar.workspaces`（priority -1），渲染 owner 冲突。本包在构建期把 coding 侧那处注册语句用 `if (false)` 禁用，只保留 better 的树作为唯一 owner；coding 的右栏 tab 注册与全部 host 路由保留。

---

## 🛠 开发

`_ref/` 是构建输入、不入库。重新构建前请把两个上游包解包到：

```
_ref/better-workspace/src/{client.js,client.styles.js,client.locales.js,index.js,...}
_ref/coding-workspace/package/lib/client.js
```

然后：

```powershell
python build-client.py        # 需要 Python 3.8+ 与 PyYAML
node --check src/client.js
node --test test/host-registry.mjs   # 4/4 pass
```

> ⚠️ `src/client.js` / `client.styles.js` / `client.locales.js` 是构建产物，**永远不要手改**——所有改动落在 `build-client.py` 的替换/注入逻辑里再重新构建。

---

## ⚠️ 已知限制

- 基于 **DeepSeek Harness 0.3.0-rc.4** 开发。上游更新后，`build-client.py` 中针对 bundle 的精确匹配锚点可能需要调整。
- 浏览端（`platform: web`）用了 **CSS Nesting**（需要 Chromium 112+ / Safari 16.5+），Electron 39+ 正常。
- 界面文案完整支持中文与英文，其余语言回退到上游译文。
- 仅在 Windows / DSH Desktop 上实机验证过；Web 端需自行冒烟。
- worktree 功能依赖本机 git；非 git 仓库的 workspace 只显示普通工作区，不显示分支。

---

## 🙏 致谢 / Credits

没有这两个优秀的上游开源项目就没有本包：

- [**dsh-better-workspace**](https://github.com/KannaKuron/dsh-better-workspace) — 侧栏树、分组、外观定制、hero 选择器（MIT，© KannaKuron）
- [**dsh-coding-workspace**](https://github.com/Aealen/dsh-coding-workspace) — 右侧工作台、worktree 能力与路由（MIT，© Aealen）
- [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness) — 插件宿主

本仓库为衍生融合作品，MIT 许可；详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。

## 相关话题

`#DeepSeekHarness` `#dsh` `#dsh-plugin` `#git-worktree` `#sidebar` `#workspace` `#customization`

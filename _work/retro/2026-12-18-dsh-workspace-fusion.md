> 路径说明：本文档原工作目录 `A:\GITHUB_MY_REP\AI Company\` 已迁移至 `A:\GITHUB_MY_REP\Plugins\`。文内路径已统一更新为新位置。
# 错误台账 — dsh-workspace-fusion 项目（2026-12-18）

> 这是「错误台账专用目录」的第一份记录，也是新 SOP 的首个实际案例。
> 项目：自建 DSH 插件融合 dsh-better-workspace + dsh-coding-workspace。

## 1. 错误台账（逐 Agent）

| 时间 | Agent | 错误 | 后果 | 是否派错人 | skill 是否匹配 | 处理 |
|---|---|---|---|---|---|---|
| 12:36 | Planner | 身兼数职：既做计划，又亲自写完 host/client/build/test 全部代码 | 计划质量让位于赶工；缺实现者自检 | ❌ 错配：代码应派 Implementer | ⚠️ 用了 product-manager，缺 coding 类 skill 支撑 | 新 SOP 明令 Planner 不写代码 |
| 12:40–12:52 | Planner | bundle 结构反复 5 轮才修好（applyCoding 未调用 → global 赋值在 return 后 → IIFE 位置错） | 同一 bug 反复试错，浪费大量轮次 | ❌ 应派专职 frontend-developer | ⚠️ 缺前端 bundle 组装经验 | 新 SOP 强制代码派 Implementer |
| 12:57 | CEO | 同时派 Code Reviewer 和 Inspector 验同一版本 | Inspector 验的是返工前版本，部分结论过时 | ⚠️ 次优：应串行 | ✅ 角色本身合适 | 新 SOP 规定 Reviewer→返工→Inspector 串行 |
| 13:05–13:15 | CEO | **越界亲自改代码**：跑 build-client.py、改 package.json、删 88 个调试脚本、写 REWORK.md | CEO 改完自己验＝自评；陷细节、失全局 | ❌ 严重越界 | ✅ CEO 角色对，但行为错 | 新 SOP 铁律：CEO 不碰代码/配置/文件 |
| 13:15 | CEO | Planner-2 因 rate limit 失败后，亲自补位改代码，而非重新派工 | 单点故障；CEO 再次越界 | ❌ 错 | — | 新 SOP：subagent 失败记录错误后重新派工 |
| 全程 | CEO/Planner | 没有专职代码角色（Programmer/Frontend Developer）真正上场 | 编制只是纸面，代码质量靠 Reviewer 事后抓 2 阻塞 | ❌ 错配 | — | 新 SOP：代码类任务必须派 Implementer |
| 全程 | 流程 | 没有复盘环节，跑完即结束 | 同类错误会重复 | — | — | 新增 Retro 强制环节 |
| 13:45 | CEO | 验收安装时验证方法写错：拿「备份哈希」比「改后当前文件哈希」，得出 equal=False 误报 | 一度误判 Implementer 备份有问题，实际备份正确 | — | — | 已重读备份内容确认；警示：备份验证应比「备份 vs 报告记录的改前哈希」 |
| 13:50 | CEO | 用户要求删备份后，CEO 遵守只读侦查+派工（正确）；但 CLI dump-config 报 profile 独占失败时未第一时间识别原因 | 无实质后果，靠日志线索继续定位 | — | — | 已将「profile 独占 CLI 不可用」写入 Implementer 任务书 |

## 2. 派工最优性核对

| 任务 | 实际执行者 | 最优执行者 | 判定 |
|---|---|---|---|
| 源码审计 + 计划 | Planner | Planner | ✅ 最优 |
| host/client/build 代码 | Planner | Implementer（frontend-developer / backend-architect） | ❌ 错配 |
| 代码评审 | Code Reviewer | Code Reviewer | ✅ 最优 |
| 验收 | Inspector | Inspector（但应在返工后） | ⚠️ 时机错 |
| 返工 | CEO | Implementer | ❌ 严重错配 |

## 3. skill 匹配核对

| Agent | 使用的 skill | 应使用的 skill | 判定 |
|---|---|---|---|
| Planner | agency-product-manager | product-manager + coding 类（frontend-developer/backend-architect 辅助） | ⚠️ 缺失 |
| Code Reviewer | agency-code-reviewer | agency-code-reviewer | ✅ 匹配 |
| Inspector | inspector 角色 | inspector | ✅ 匹配 |
| Implementer | 未上场 | agency-frontend-developer / agency-backend-architect | ❌ 缺失 |

## 4. 改进项（已回写 SOP）

1. ✅ CEO ROLE.md 加「严格角色边界铁律」+「标准流程」+「Retro 职责」。
2. ✅ Planner ROLE.md 加「不写代码铁律」+「任务书五字段」+「返回五字段」+「错误台账」。
3. ✅ 创建本错误台账专用目录 `_work/retro/`。
4. ⏳ 待验证：下一单按新 SOP 跑，检验是否不再犯 P0-1/P0-2。

## 4.5 安装与加载阶段复盘（新 SOP 首次实战）
- ✅ **新 SOP 生效验证**：安装、加载修复、worktree 实现三次都派给了专职 Implementer（devops-automator / frontend-developer），CEO 全程只做只读侦查 + 派工 + 验收，未亲自改代码——P0-1（CEO 越界）在本次未复发。
- ✅ 五字段返回：三次 Implementer 都返回了「产出/犯的错/用到的 skill/卡点/建议」——P0-3（无复盘）已闭环。
- 加载失败根因：`dsh-session-query@0.2.2-rc.1` 静态导入 `Session`，而运行 DSH 0.3.0-rc.4 不再导出该值 → ESM 实例化失败。教训写进建议：安装阶段应加「用当前运行时版本 import host 入口」的冒烟测试。
- 新增错误记录：
  - devops-install-1：任务书说 bundles 里有旧 better-workspace，实际只有 better-sidebar → 派单前应先读实际文件（Implementer 建议，已采纳）。
  - dev-worktree-1：初次把 `_ref` 路径当包内路径找错一次，已修正；无实质后果。
  - dev-wt-roots-1：**因 429 限流在动手前失败**，工作区无半成品。CEO 正确处理：先核对有无残留（干净）→ 记录错误 → 重新派工换模型，**未亲自补位写代码**（P0-1/P1-6 已闭环，新 SOP 生效）。
  - CEO 自身失误：把 web 的「按 Ctrl+R 刷新页面」措辞带到 Desktop 场景（Desktop 是 Electron 窗口，非浏览器页面）→ 已改为只读侦查 + 让 Implementer 确认 Desktop 的加载/重启要求。

## 4.6 关键发现（worktree 融合的真正阻塞点）
- 用户反馈「融合在哪里、worktree 在哪」→ 排查出三层原因：
  1. fusion 左树起初根本没渲染 worktree（coding 的 ProjectTreeBrowser 被 `if(false)` 禁用）→ 已由 dev-worktree-1 补上 Worktrees 分组 + 虚拟工作区行。
  2. 补上后仍为空 → 根因：桥接的 `rootsOf()` 只从**已注册工作区**推导 repo 根；当前工作区 `A:\GITHUB_MY_REP\Plugins` **不是 git 仓库**，而真仓库 `A:\GITHUB_MY_REP\InputA`（含 7 个 worktree）未注册为工作区 → roots 为空。
  3. 结论：这是**设计局限**（数据源太窄），不是 bug。修法需扩展 repo 根来源（配置式根列表 / 父目录扫描 / 显式注册）。
- 教训：功能验收不能只看「代码合并了」，要验证**真实数据源能命中**。下次派单须在任务书中明确写出「预期用户看到什么具体数据」。

## 4.7 协调失败总表（用户指出「协调是一坨狗屎」后梳理）
| # | 失败 | 事实 | 已写进哪个 role |
|---|---|---|---|
| C1 | CEO 越界执行 | 跑 build-client.py、改 package.json、删 88 文件、写 REWORK.md | ceo 铁律 + 协调协议 |
| C2 | CEO 失败后补位 | planner-2 / dev-wt-roots-1 限流后自己上手 | ceo「重派不补位」 |
| C3 | 无专职代码角色 | Planner 写完 host/client/build/test | planner + ceo 铁律 |
| C4 | Reviewer/Inspector 并行 | Inspector 验返工前版本，结论过时 | ceo/planner/inspector「串行纪律」 |
| C5 | 任务书凭记忆写 | 说 bundles 有 better-workspace，实际只有 better-sidebar | planner「事实必须核对」 |
| C6 | 口径未核就派单 | 「7 个 worktree」实际 8 个（含 main） | planner「先核口径」 |
| C7 | **硬编码无关项目** | 把 InputA 绝对路径写死进配置，没问用户 | ceo + 3 个 Implementer「不擅自写环境值」 |
| C8 | 只验代码不验数据 | 分组合并了但真实数据源命中为空 | ceo/planner/inspector「验真实数据」 |
| C9 | 派单后补事实 | host 路由行为是事后补发的 | ceo「派单前核对」 |
| C10 | 平台措辞错位 | 把 web「刷新页面」带到 Desktop | ceo「平台差异」 |
| C11 | 验收方法错 | 拿备份哈希比改后文件，误报 | ceo「比较对象要选对」 |
| C12 | 失败无重派协议 | 429 后靠 CEO 临时判断 | ceo/planner「重派不补位」 |
| C13 | 无交接格式 | CEO 靠文件时间戳反推状态 | 3 个 Implementer「交接写清下一步」 |

## 5. 项目本身遗留（非流程问题，另记）
- fusion 插件：B1(chunk id)/B2(host inject)/依赖声明已修，测试 4/4 绿；真机未验证；worktree 原生节点未实现。详见 `dsh-workspace-fusion/REWORK.md`。

## 6. 第二轮台账（2026-12-18 下午—晚间，chief-of-staff 协调阶段）

> 本段记录 UI 迭代与流程自我升级阶段暴露的失误，逐条按「谁发现的」标注。

| # | 时间 | 责任 | 错误 | 后果 | 谁发现 | 处理 |
|---|---|---|---|---|---|---|
| S1 | 下午 | Chief of Staff | **多轮迭代时新建 agent 而非复用旧 agent**：UI 第二轮大改新建了 `redo-customize-v2`（第一轮是 `redo-customize-ui`）；写「跨 agent 信息传递」纪律时又新建 `write-handoff-rule`（此前写同类纪律的是 `write-reuse-rule`） | 原 agent 的锚点位置、踩过的坑、关键取舍全部丢失；新 agent 从零读 96 万字符产物、重踩同样的坑 | **用户发现并两次指出** | 写入 chief-of-staff「复用 subagent」章节；随后升级为全部 36 个 role 的铁律 |
| S2 | 上午 | Chief of Staff | **验收漏验链路终点**：只 grep 到 `onContextMenu` 已传入，没验证它真的绑到 DOM。实际 `WorkspaceRow` 的 fallback 分支不含 `onContextMenu`，鼠标右键根本没绑上 | 用户报「worktree 右键没有任何反应」，返工一轮 | **用户发现** | `menutriggerProps` fallback 分支补 `onContextMenu`；写入「验收：验链路终点」章节 |
| S3 | 下午 | Chief of Staff | **归因错误**：把 Customize 弹窗右侧被切归因为「27 个色块 690px 容器不够宽」，实际根因是上一轮自己把 `width:min(440px)` 写在了 `.bw-modal-body` 上，而可见宽度由宿主 `contentClassName` 盒子决定 → body 比可见容器宽约 60px | 上一轮「加了 flex-wrap」的修复治标不治本，用户反馈「完全没有变化」；返工一轮 | `redo-customize-ui` 纠正 | 宽度移到 `.bw-custom-dialog` 卡片本身；body 不写 width |
| S4 | 上午 | Chief of Staff | **表述错误**：说外观配置「永远读不到、静默降级默认外观」，实际 `prefsScopeRef` 是只写通道，渲染读的是 localStorage | 误导了优先级判断 | Code Reviewer 纠正 | 纠正描述，结论改为「外观能显示但存不进 profile」 |
| S5 | 下午 | Chief of Staff | **只搜到字段名就下结论**：说「设置 → 子智能体 → 最大递归深度」可改 maxDepth，实际那个 UI 插件 `ui-settings-subagent` 不在用户的 web bundle 里，界面根本不存在 | 用户找不到设置项 | **用户发现** | 改为让用户自己改配置；实测 `maxDepth: 2` 已生效 |
| S6 | 上午 | Chief of Staff | **误报备份数量**：两次说「6 个备份」，实际是 8 个（5+2+1） | 无实质后果，但数字不实 | 自查 | 纠正 |
| S7 | 上午 | Chief of Staff | **`git add -A` 误提交 8 个临时验证脚本**（`_work/chk*.py`） | 污染仓库 | 提交后自查 | 用 `fab0e01` 清除 |
| S8 | 下午 | Chief of Staff | **误判残留文件归属**：把 `_p.py` 说成 v2 的残留，实际是 `redo-customize-ui` 刚开工建的临时探测脚本 | 无实质后果 | 自查 | 删除临时脚本 |

### 本段教训（已回写）
1. **任务相关的 agent 必须续用**（S1）→ 已升级为 36 个 role 的「铁律：任务相关的 subagent 必须续用」。
2. **验收必须追到链路终点**（S2）→ 已在 chief-of-staff ROLE.md「验收：验链路终点」。
3. **归因前先读自己上一轮改了什么**（S3）→ 已在「验收」条款：验证方法本身要选对比较对象。
4. **不要凭字段名/文案推断界面存在**（S5）→ 同属「代码存在 ≠ 功能可用」。

### 模板侧遗留（待办）
- 2026-12-18 晚间 `redo-customize-ui` 连续 3 次 429、`redo-customize-v2` 1 次 429；按钮去边框补丁已写入 `build-client.py`，但尚未接入 `APPEARANCE_CSS_PATCHES` 列表、产物未重建 → 待模型恢复后继续。

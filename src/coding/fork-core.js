import { lineageKey } from './lineage.js';
/**
 * fork 项目流水线:建 worktree → 注册 workspace(半失败容忍)→ 登记血缘(容错)。
 * 回滚语义:worktree 创建成功后任何后续失败都不拆除(git 数据无损),
 * 结果体里如实报告各步状态,由模型/用户决定去留。
 */
export async function performFork(deps, req) {
    const sourcePosix = req.sourceRepoPath.replace(/\\/g, '/');
    const worktreePath = req.worktreePath ?? `${sourcePosix.replace(/\/[^/]+$/, '')}/${req.name}`;
    const branch = req.name;
    const gitArgs = ['worktree', 'add', '-b', branch, worktreePath];
    if (req.baseRef !== undefined)
        gitArgs.push(req.baseRef);
    await deps.addWorktree(req.sourceRepoPath, gitArgs);
    let workspaceRegistered = false;
    let workspaceId;
    let registryError;
    try {
        if (deps.registerWorkspace) {
            const created = await deps.registerWorkspace(worktreePath, req.title ?? req.name);
            workspaceRegistered = true;
            const id = created?.id;
            if (typeof id === 'string')
                workspaceId = id;
        }
    }
    catch (error) {
        registryError = error instanceof Error ? error.message : String(error);
    }
    let lineageRecorded = false;
    try {
        // 主仓自己若还没登记过,顺手补一条 parent=null 的边,让分组视图两轨一致
        const all = await deps.store.readAll();
        const now = Date.now();
        if (!all[lineageKey(sourcePosix)]) {
            const rootEdge = { parentPath: null, branch: '', origin: 'inferred', createdAt: now };
            await deps.store.writeEdge(lineageKey(sourcePosix), rootEdge);
        }
        await deps.store.writeEdge(lineageKey(worktreePath), {
            parentPath: sourcePosix,
            branch,
            origin: 'plugin',
            createdAt: now,
            workspaceId,
        });
        lineageRecorded = true;
    }
    catch {
        // 血缘是增强数据,落盘失败不否定 fork 本身
    }
    return {
        worktreePath,
        branch,
        createdNewBranch: true,
        workspaceRegistered,
        workspaceId,
        registryError,
        lineageRecorded,
    };
}
//# sourceMappingURL=fork-core.js.map
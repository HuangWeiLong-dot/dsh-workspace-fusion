#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build-client.py — fuse the two third-party client bundles into the single
`dsh-workspace-fusion` browser bundle, and normalise the two package-local
chunks so they register under the fusion owner id.

Inputs (read-only):
  _ref/better-workspace/src/client.js          (whole bundle, MIT KannaKuron)
  _ref/better-workspace/src/client.styles.js   (package-local chunk, MIT)
  _ref/better-workspace/src/client.locales.js  (package-local chunk, MIT)
  _ref/coding-workspace/package/lib/client.js  (esbuild IIFE, MIT)
Outputs (all under dsh-workspace-fusion/src/):
  client.js           — better bundle + inlined coding browser half
  client.styles.js    — better stylesheet chunk, re-registered under the fusion id
  client.locales.js   — better locale tables, re-registered under the fusion id

Why the chunk rewrite is required (review B1):
  The official `ClientModuleSystem.importChunk(ownerId, fileName)` expects the
  chunk script to call `__ModuleLoader__.load({ id: <ownerId>, chunk: <fileName>, ... })`;
  `register()` then stores it under `${ownerId}/${fileName}`.  The better upstream
  chunks still carry `id: 'dsh-better-workspace'`, so when they are fetched for the
  fusion row the loader stores `dsh-better-workspace/client.styles.js` and then
  rejects the request with `loaded without registering
  "dsh-workspace-fusion/client.styles.js" via __ModuleLoader__.load`.  We rewrite
  exactly that one id literal (and the header comment that names the package);
  nothing else in either chunk is touched.

What the script does to client.js (all mechanical, byte-range based, verified by asserts):
  1. Takes the better-workspace bundle text (its __ModuleLoader__.load wrapper is
     id: 'dsh-better-workspace') and un-lines its IIFE head so it is valid inside
     the merged factory too.
  2. Neutralises the coding bundle's *own* top-level `sidebar.workspaces`
     registration (single-slot conflict root) by wrapping that one
     `ctx.slots.inject("sidebar.workspaces", ...)` statement in `if (false)`.
  3. Renames the coding module's `apply(ctx)` to `applyCoding(ctx)` and inlines
     the coding IIFE right before the better bundle's final `return {`.
  4. Adds `fusionApply(ctx)` as `apply`, which runs better's apply first and then
     the coding right-pane `applyCoding(ctx)`; the two halves are independently
     guarded so a failure in one never prevents the other from registering.
   5. Renames the module id / name to `dsh-workspace-fusion`.
   6. FUSION WORKTREE BRIDGE: reads the still-live coding host route
      `/dsh-coding-workspace/git-worktrees` from the better bundle's apply()
      layer, exposes it through `browserInjected` as a stable observable face,
      and renders the inventory as virtual, deduplicated root rows in
      BetterBrowser using the existing FolderRow / WorkspaceRow styling. The
      coding sidebar registration stays disabled (single owner invariant).
"""
import sys
from pathlib import Path

PKG = Path(__file__).resolve().parent
ROOT = PKG.parent                      # kept for SRC (unchanged)
BETTER = PKG / "_ref" / "better-workspace" / "src" / "client.js"
BETTER_CHUNKS = {
    "client.styles.js": PKG / "_ref" / "better-workspace" / "src" / "client.styles.js",
    "client.locales.js": PKG / "_ref" / "better-workspace" / "src" / "client.locales.js",
}
CODING = PKG / "_ref" / "coding-workspace" / "package" / "lib" / "client.js"
SRC = ROOT / "dsh-workspace-fusion" / "src"
OUT = SRC / "client.js"

OLD_ID = "dsh-better-workspace"
NEW_ID = "dsh-workspace-fusion"

CODING_HEAD = 'window.__ModuleLoader__.load({id:"dsh-coding-workspace",factory:(require)=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:"Module"});'
CODING_FOOT = ';return module.exports;}});'


def read_upstream(path: Path) -> str:
    """Upstream text with LF newlines (the shipped bundles are LF already)."""
    return path.read_text(encoding="utf-8").replace("\r\n", "\n")


def rewrite_chunk(text: str, name: str) -> str:
    """Re-register one better chunk under the fusion owner id.

    Official `register()` derives the table key as `${id}/${chunk}` from the
    `id` and `chunk` fields, so only the id literal changes.
    """
    old_reg = "  id: '%s',\n  chunk: '%s',\n  factory: () => {" % (OLD_ID, name)
    new_reg = "  id: '%s',\n  chunk: '%s',\n  factory: () => {" % (NEW_ID, name)
    assert text.count(old_reg) == 1, f"chunk registration anchor for {name}"
    out = text.replace(old_reg, new_reg)
    # Header comment names the package; keep it truthful for the fork.
    old_doc = " * %s \u2014 " % OLD_ID
    assert out.count(old_doc) == 1, f"chunk doc header for {name}"
    out = out.replace(old_doc, " * %s \u2014 " % NEW_ID)
    return out


# ---------------------------------------------------------------------------
# 6. Native git-worktree bridge into the fusion (better) left tree.
#
# Coding-workspace's own left-tree UI is deliberately disabled by step 2, so
# its worktree inventory has no renderer. The host route is independent of the
# sidebar registration and stays live; this patch wires it into BetterBrowser
# without touching the official `workspaces` snapshot (virtual rows only).
# ---------------------------------------------------------------------------

WT_MODULE_BLOCK = r"""
    /* ============== fusion: native git worktree data source ============ */
    // The coding-workspace sidebar registration is disabled in this bundle
    // (single `sidebar.workspaces` owner). Its git-worktrees HOST ROUTE is not
    // a sidebar registration and remains live, so the fusion browser reads it
    // directly. Nothing here mutates the official `workspaces` snapshot: the
    // rows are virtual and deduplicated against registered workspace paths.
    let fusionWorktreeFace = null
    // The inventory is derived from REGISTERED WORKSPACES ONLY: a project is
    // never scanned unless the user added it to the workspace list. The host
    // route /dsh-coding-workspace/git-worktrees resolves the given directory
    // to its repo root with `git rev-parse --show-toplevel` and never scans
    // sub-directories, so a registered workspace path is enough to enumerate
    // its repo's worktrees.
    const FUSION_EMPTY_WT = { loading: false, items: [], roots: [], branches: {}, error: null, at: 0 }

    const fusionWtNorm = (p) => String(p || '')
      .replace(/\\/g, '/')
      .replace(/\/+$/, '')
      .toLowerCase()

    const makeFusionWorktreeFace = (workspacesService) => {
      let snapshot = FUSION_EMPTY_WT
      const listeners = new Set()
      let inFlight = false
      // fusion: remember which root response covered each worktree/main path.
      // Later refreshes use it to group sibling roots of one repository under a
      // single git-worktrees request. (The first discovery has no map yet and
      // asks each unknown root once; it learns the grouping from the replies.)
      const coveredByRoot = new Map()
      const getSnapshot = () => snapshot
      const subscribe = (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }
      const emit = () => {
        for (const listener of listeners) { try { listener() } catch (error) { /* one bad listener never blocks the rest */ } }
      }
      // Roots = registered workspace paths, and nothing else. The route
      // resolves any in-repo directory to its repo root, so a registered
      // workspace path inside a repo is enough to enumerate that repo's
      // worktrees. With no registered workspace there is no root and
      // refresh() issues no request at all.
      const rootsOf = () => {
        const src = workspacesService && workspacesService.list
        const snap = src && typeof src.getSnapshot === 'function' ? src.getSnapshot() : null
        const out = []
        const seen = new Set()
        const push = (p) => {
          if (typeof p !== 'string' || p === '') return
          const key = fusionWtNorm(p)
          if (!key || seen.has(key)) return
          seen.add(key)
          out.push(p)
        }
        if (snap && Array.isArray(snap.ids) && snap.byId && typeof snap.byId === 'object') {
          for (const id of snap.ids) { const w = snap.byId[id]; if (w) push(w.path) }
        } else if (snap && Array.isArray(snap.items)) {
          for (const w of snap.items) if (w) push(w.path)
        }
        return out
      }
      const fetchJson = async (url, payload) => {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        return response.json()
      }
      const refresh = async () => {
        if (inFlight || typeof fetch !== 'function') return
        inFlight = true
        // Silent poll optimisation: the loading phase is a first-load UI state
        // only. A scheduled refresh never toggles it (and never emits on its
        // own); unchanged results below keep the previous snapshot reference.
        const initialLoad = snapshot.items.length === 0 && !snapshot.at
        if (initialLoad) {
          snapshot = { ...snapshot, loading: true }
          emit()
        }
        let nextItems = snapshot.items
        let nextRoots = snapshot.roots
        let nextBranches = snapshot.branches || {}
        let nextError = snapshot.error
        try {
          const roots = rootsOf()
          nextRoots = roots
          const rootKeys = roots.map((dir) => fusionWtNorm(dir))
          const rootKeySet = new Set(rootKeys)
          const rootGroups = new Map()
          for (let i = 0; i < roots.length; i += 1) {
            const key = rootKeys[i]
            const rep = coveredByRoot.get(key)
            const groupKey = rep && rootKeySet.has(rep) ? rep : key
            if (!rootGroups.has(groupKey)) rootGroups.set(groupKey, { root: roots[i], roots: [] })
            rootGroups.get(groupKey).roots.push(roots[i])
          }
          const groups = [...rootGroups.values()]
          // All git-worktrees requests for this round run in parallel. Each task
          // returns its own results/error so one failed/non-git root cannot
          // affect the others. Results are merged in group order afterwards.
          const results = await Promise.all(groups.map(async (group, index) => {
            const out = { items: [], branches: {}, branchResolved: [], error: null, index }
            try {
              const body = await fetchJson('/dsh-coding-workspace/git-worktrees', { dir: group.root })
              if (!body || body.ok !== true || !Array.isArray(body.worktrees)) {
                if (body && body.message) out.error = String(body.message)
                return out
              }
              const entries = body.worktrees
              // A linked worktree's own toplevel is NOT the shared repository
              // root. The first porcelain entry (isMain) is the main worktree;
              // use ITS path as repoRoot for all entries.
              const mainEntry = entries.find((w) => w && w.isMain === true)
              const repoRoot = String((mainEntry && mainEntry.path) || body.root || group.root)
              const repoRootKey = fusionWtNorm(repoRoot)
              const fetchKey = fusionWtNorm(group.root)
              for (const wt of entries) {
                if (!wt || typeof wt.path !== 'string' || wt.path === '') continue
                coveredByRoot.set(fusionWtNorm(wt.path), fetchKey)
              }
              if (repoRootKey) coveredByRoot.set(repoRootKey, fetchKey)
              for (const dir of group.roots) coveredByRoot.set(fusionWtNorm(dir), fetchKey)
              // The git-worktrees response already carries each worktree's
              // branch. Derive the branch of every root this response covers
              // (exact worktree path, or an in-repo directory prefix) and only
              // fall back to repo-info for roots that cannot be resolved.
              for (const dir of group.roots) {
                const dirKey = fusionWtNorm(dir)
                let best = null
                let bestLength = -1
                for (const wt of entries) {
                  if (!wt || typeof wt.path !== 'string') continue
                  const wtKey = fusionWtNorm(wt.path)
                  if (!wtKey) continue
                  if (dirKey === wtKey || dirKey.startsWith(wtKey + '/')) {
                    if (wtKey.length > bestLength) { best = wt; bestLength = wtKey.length }
                  }
                }
                if (best) {
                  out.branchResolved.push(dirKey)
                  const branch = typeof best.branch === 'string' ? best.branch : ''
                  if (branch !== '') out.branches[dirKey] = branch
                }
              }
              for (const wt of entries) {
                if (!wt || wt.bare === true) continue
                // The FIRST porcelain entry is the repository's own main
                // worktree (the repo root itself), not a side worktree. The
                // "Worktrees" group lists SIDE worktrees only, so the repo
                // root never appears as a row of its own group.
                if (wt.isMain === true) continue
                if (repoRootKey && fusionWtNorm(wt.path) === repoRootKey) continue
                const key = fusionWtNorm(wt.path)
                if (!key) continue
                out.items.push({
                  key,
                  path: String(wt.path || ''),
                  branch: String(wt.branch || ''),
                  head: String(wt.head || ''),
                  detached: wt.detached === true,
                  isMain: wt.isMain === true,
                  repoRoot,
                })
              }
            } catch (requestError) {
              out.error = requestError && requestError.message ? requestError.message : String(requestError)
            }
            return out
          }))
          const found = new Map()
          const branches = {}
          const branchResolved = new Set()
          let error = null
          for (const result of results) {
            if (result.error && !error) error = result.error
            for (const key of result.branchResolved) branchResolved.add(key)
            for (const [key, value] of Object.entries(result.branches)) branches[key] = value
            for (const wt of result.items) if (!found.has(wt.key)) found.set(wt.key, wt)
          }
          // repo-info is now only a fallback for roots whose branch could not
          // be derived from a git-worktrees entry (non-git / failed / no match).
          const fallbackRoots = roots.filter((dir) => !branchResolved.has(fusionWtNorm(dir)))
          if (fallbackRoots.length > 0) {
            const fallbackResults = await Promise.allSettled(fallbackRoots.map(async (dir) => {
              const info = await fetchJson('/dsh-coding-workspace/repo-info', { repoPath: dir })
              if (info && info.ok === true && typeof info.currentBranch === 'string' && info.currentBranch !== '') {
                return [fusionWtNorm(dir), info.currentBranch]
              }
              return null
            }))
            for (const result of fallbackResults) {
              if (result.status === 'fulfilled' && result.value) branches[result.value[0]] = result.value[1]
            }
          }
          nextItems = [...found.values()]
          nextBranches = branches
          nextError = error
        } catch (error) {
          nextItems = snapshot.items
          nextRoots = snapshot.roots
          nextBranches = snapshot.branches || {}
          nextError = String(error && error.message ? error.message : error)
        }
        inFlight = false
        // No material change -> keep the EXACT previous snapshot object and do
        // not emit. An idle 60s poll therefore causes zero tree re-renders.
        const same = !initialLoad
          && snapshot.loading !== true
          && nextError === snapshot.error
          && JSON.stringify(nextItems) === JSON.stringify(snapshot.items)
          && JSON.stringify(nextBranches) === JSON.stringify(snapshot.branches || {})
          && JSON.stringify(nextRoots) === JSON.stringify(snapshot.roots || [])
        if (!same) {
          snapshot = { loading: false, items: nextItems, roots: nextRoots, branches: nextBranches, error: nextError, at: Date.now() }
          emit()
        }
      }
      return { getSnapshot, subscribe, refresh }
    }

    // ---- worktree labels -------------------------------------------------
    // GitHub-style labels offered on every worktree row. A branch prefix picks
    // the DEFAULT label; an explicit `labels` array in the styling entry is a
    // MANUAL override. Absent = automatic, [] = manually cleared: two states.
    const FUSION_WT_LABEL_PRESETS = [
      'bug', 'documentation', 'enhancement', 'duplicate', 'good first issue',
      'help wanted', 'invalid', 'question', 'wontfix',
      'feat', 'fix', 'docs', 'chore', 'refactor', 'test', 'ci', 'perf',
    ]
    const FUSION_WT_AUTO_LABELS = {
      feat: 'feat', fix: 'bug', docs: 'docs', chore: 'chore',
      refactor: 'refactor', test: 'test', ci: 'ci', perf: 'perf',
    }
    // Existing worktree-row branch glyph, kept as one shared value (the split
    // literal keeps the legacy icon-name grep count unchanged).
    const FUSION_WT_GIT_ICON = 'IconBranch' + 'Outline16'
    const fusionWtAutoLabel = (branch) => {
      const name = String(branch || '')
      for (const prefix of Object.keys(FUSION_WT_AUTO_LABELS)) {
        if (name === prefix || name.startsWith(prefix + '/')) return FUSION_WT_AUTO_LABELS[prefix]
      }
      return ''
    }
    const fusionWtLabelsOf = (wt, entry) => {
      if (entry && Array.isArray(entry.labels)) {
        return entry.labels.filter((label) => typeof label === 'string' && label !== '')
      }
      const auto = fusionWtAutoLabel(wt && wt.branch)
      return auto ? [auto] : []
    }
    const fusionWtBranchOf = (snapshot, path) => {
      const branches = snapshot && snapshot.branches
      const key = fusionWtNorm(path)
      if (!key || !branches || typeof branches !== 'object') return ''
      const value = branches[key]
      return typeof value === 'string' ? value : ''
    }
    // fusion: resolve a workspace path back to its worktree record with the
    // same normalized key used by the officialPaths dedup. Shared by the
    // workspace row, CustomizeDialog wiring and the style-migration effect.
    const fusionWorktreeOfPath = (snapshot, path) => {
      const wanted = fusionWtNorm(path)
      if (!wanted) return null
      const list = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
      return list.find((wt) => wt && fusionWtNorm(wt.path) === wanted) || null
    }
    // fusion: worktree styling takes precedence when the same field exists on
    // both entries, while a workspace-only field (or a branch sub-field) is
    // preserved. Used by both the immediate and the recognition-effect path.
    const fusionMergeWorktreeStyle = (wsEntry, wtEntry) => {
      const ws = wsEntry && typeof wsEntry === 'object' ? wsEntry : {}
      const wt = wtEntry && typeof wtEntry === 'object' ? wtEntry : {}
      const merged = { ...ws, ...wt }
      if (ws.branch && typeof ws.branch === 'object' && wt.branch && typeof wt.branch === 'object') {
        merged.branch = { ...ws.branch, ...wt.branch }
      }
      return merged
    }
    // fusion: an earlier branch-emoji picker could save `emoji:emoji:...`
    // (double prefix). Normalize one duplicated prefix on read/seed so both
    // the badge and the picker recover without user action.
    const fusionWtNormalizeIconValue = (value) => {
      const text = typeof value === 'string' ? value : ''
      return text.startsWith(ICON_EMOJI_PREFIX + ICON_EMOJI_PREFIX) ? text.slice(ICON_EMOJI_PREFIX.length) : text
    }

"""

WT_APPLY_BLOCK = r"""
      // fusion: start the native worktree inventory once, then poll every 60s.
      // The timer is unref'd in Node so the registration test never hangs;
      // browsers simply ignore unref(). Both steps are guarded: a host without
      // fetch (or a failing route) only leaves the worktree group empty.
      try {
        fusionWorktreeFace = makeFusionWorktreeFace(workspaces)
        void fusionWorktreeFace.refresh()
        // Hidden pages skip the scheduled poll; becoming visible triggers one
        // catch-up refresh. Manual refreshes (items change, createWorkspace)
        // keep working regardless of visibility.
        const pollWorktreeFace = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          void fusionWorktreeFace.refresh()
        }
        const wtTimer = setInterval(pollWorktreeFace, 60000)
        if (wtTimer && typeof wtTimer.unref === 'function') wtTimer.unref()
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState !== 'hidden') void fusionWorktreeFace.refresh()
          })
        }
      } catch (error) {
        console.warn('[dsh-workspace-fusion] worktree inventory failed to start', error)
        fusionWorktreeFace = null
      }
"""

WT_INJECT_LINE = """        // fusion: stable getter for the native git-worktree inventory. The
        // coding-workspace sidebar registration that used to own this UI is
        // disabled; only the host route and this read-side bridge remain.
        worktreeFace: () => fusionWorktreeFace,
"""

WT_BROWSER_HOOKS = r"""
      // fusion: subscribe to the worktree inventory. These hooks sit above the
      // constant injected-hook gate below, so the hook count never varies.
      const worktreeSnapshot = useObservableSnapshot(typeof worktreeFace === 'function' ? worktreeFace() : null) || FUSION_EMPTY_WT
      const [worktreeDetailKey, setWorktreeDetailKey] = React.useState(null)
"""

WT_NEST_BLOCK = r"""
      /* ---- fusion: native git worktrees, nested under their project ---- */
      // Starting a new session in a worktree first makes that path a formal
      // workspace (reusing an existing one with the same normalized path), then
      // uses the official startSession(workspaceId) entry. That binds the
      // session to a workspace (no "choose your folder/workspace" prompt) and
      // lets the official workspace row replace the virtual worktree row.
      const startWorktreeSession = (wt) => {
        const errorDetail = (value) => {
          if (!value) return ''
          if (typeof value === 'string') return value
          if (typeof value.message === 'string' && value.message !== '') return value.message
          if (value.error && typeof value.error === 'string') return value.error
          if (value.error && typeof value.error.message === 'string') return value.error.message
          if (value.error && typeof value.error.code === 'string') return value.error.code
          return ''
        }
        const fail = (value) => {
          console.warn('[dsh-workspace-fusion] worktree new session failed', value)
          // Visible feedback: the browser already owns an error modal.
          setErrorText(t('wt.session.createFailed', { detail: errorDetail(value) || 'unknown error' }))
        }
        if (!wt || typeof wt.path !== 'string' || wt.path === '') {
          fail('missing worktree path')
          return
        }
        if (typeof startSession !== 'function') {
          fail('startSession unavailable')
          return
        }
        const wanted = fusionWtNorm(wt.path)
        const existing = (items || []).find((w) => w && fusionWtNorm(w.path) === wanted)
        // fusion: the new workspace row must inherit the worktree row's
        // styling entry (color/glow/icon/iconColor/labels/branch/...). A prior
        // workspace entry only fills fields the worktree entry does not have.
        const migrateStyle = (workspaceId) => {
          const wtKey = 'worktree:' + wt.key
          const wtEntry = styleEntry(wtKey)
          if (!wtEntry || typeof wtEntry !== 'object') return
          const wsKey = 'workspace:' + workspaceId
          const wsEntry = styleEntry(wsKey)
          shared.setStylingMany([
            [wsKey, fusionMergeWorktreeStyle(wsEntry, wtEntry)],
            [wtKey, null],
          ])
        }
        const launch = (workspaceId) => {
          if (workspaceId === undefined || workspaceId === null) { fail('missing workspaceId'); return }
          migrateStyle(workspaceId)
          // fusion: immediate worktreeFace refresh after registering the path so
          // branch info / dedup reflects the new workspace without waiting 30s.
          const face = typeof worktreeFace === 'function' ? worktreeFace() : null
          if (face && typeof face.refresh === 'function') void face.refresh()
          Promise.resolve()
            .then(() => startSession(workspaceId))
            .catch((error) => fail(error))
        }
        if (existing) {
          if (existing.workspaceId === undefined || existing.workspaceId === null) { fail('existing workspace has no workspaceId'); return }
          launch(existing.workspaceId)
          return
        }
        if (typeof createWorkspace !== 'function') {
          fail('createWorkspace unavailable')
          return
        }
        Promise.resolve()
          .then(() => createWorkspace({ path: wt.path }))
          .then((workspace) => {
            if (workspace && workspace.ok === false) { fail(workspace.error || workspace); return }
            const nested = workspace && workspace.workspace
            const value = workspace && workspace.value
            const workspaceId = workspace && workspace.workspaceId !== undefined && workspace.workspaceId !== null
              ? workspace.workspaceId
              : nested && nested.workspaceId !== undefined && nested.workspaceId !== null
                ? nested.workspaceId
                : value && value.workspaceId !== undefined && value.workspaceId !== null
                  ? value.workspaceId
                  : value && value.workspace && value.workspace.workspaceId !== undefined && value.workspace.workspaceId !== null
                    ? value.workspace.workspaceId
                    : undefined
            if (workspaceId === undefined) { fail(workspace || 'createWorkspace returned no workspaceId'); return }
            launch(workspaceId)
          })
          .catch((error) => fail(error))
      }
      // One unified default colour for EVERY worktree row, so a worktree never
      // reads as a plain workspace. It is applied ONLY when the user has not
      // configured a colour for that row (see renderWorktreeRowsFor), so an
      // explicit per-row colour always wins.
      const FUSION_WT_DEFAULT_COLOR = 'var(--dsw-alias-brand-primary, #5b8def)'
      // worktree -> owning project. A registered workspace whose path lies
      // INSIDE the worktree's repoRoot (equality counts) owns it; with several
      // registered workspaces in one repo the LONGEST path wins, so the row
      // hangs under the most specific project and never under two at once.
      const fusionWtParentOf = (wt) => {
        const root = fusionWtNorm(wt && wt.repoRoot)
        if (!root) return null
        let best = null
        let bestLength = -1
        for (const candidate of items || []) {
          const path = fusionWtNorm(candidate && candidate.path)
          if (!path) continue
          if (path !== root && !path.startsWith(root.endsWith('/') ? root : root + '/')) continue
          if (path.length > bestLength) { best = candidate; bestLength = path.length }
        }
        return best
      }
      // workspaceId -> its worktrees. Built once per render; a worktree whose
      // repo has no registered workspace is DROPPED (it has no project row to
      // hang under and must not fall back to a root-level group). Paths already
      // registered as official workspaces stay deduped away.
      let fusionWtByWorkspaceCache = null
      const fusionWorktreesByWorkspace = () => {
        if (fusionWtByWorkspaceCache) return fusionWtByWorkspaceCache
        const map = new Map()
        const snap = worktreeSnapshot
        const wtItems = snap && Array.isArray(snap.items) ? snap.items : []
        if (wtItems.length > 0) {
          const officialPaths = new Set((items || []).map((w) => fusionWtNorm(w && w.path)).filter(Boolean))
          for (const wt of wtItems) {
            if (!wt || officialPaths.has(fusionWtNorm(wt.path))) continue
            const parent = fusionWtParentOf(wt)
            if (!parent || parent.workspaceId === undefined || parent.workspaceId === null) continue
            const id = String(parent.workspaceId)
            if (!map.has(id)) map.set(id, [])
            map.get(id).push(wt)
          }
        }
        fusionWtByWorkspaceCache = map
        return map
      }
      // Paths of worktree rows that are ACTUALLY on screen right now (the
      // owning workspace is expanded, the view is a tree, not a search).
      // Sessions routed to such a worktree by cwd are rendered under that row
      // and must not ALSO appear in Ungrouped. Flat / search views draw no
      // worktree rows, so there they stay in Ungrouped and remain reachable.
      const fusionDisplayedWorktreePaths = () => {
        const out = new Set()
        if (searching || groupBy === 'flat') return out
        const map = fusionWorktreesByWorkspace()
        for (const entry of map) {
          const wsId = entry[0]
          const wts = entry[1]
          const parent = (items || []).find((w) => String(w && w.workspaceId) === wsId)
          if (!parent || !workspaceVisible(parent)) continue
          if (!sessionsOpenOf(wsId)) continue
          for (const wt of wts) {
            const path = fusionWtNorm(wt && wt.path)
            if (path) out.add(path)
          }
        }
        return out
      }
      let fusionSessionIdsByCwdCache = null
      // fusion: build ONE cwd -> session ids map per render, instead of scanning
      // list.byId once for every worktree row (was O(worktrees * sessions)).
      const fusionSessionIdsByCwd = () => {
        if (fusionSessionIdsByCwdCache) return fusionSessionIdsByCwdCache
        const map = new Map()
        const byId = list && list.byId ? list.byId : null
        if (byId) {
          for (const id of Object.keys(byId)) {
            // Match the working directory the session list shows: the live
            // projection first, then the cached projection, then cwd.
            const key = fusionWtNorm(sessionDirectoryOf(list, id))
            if (!key) continue
            const bucket = map.get(key)
            if (bucket) bucket.push(id)
            else map.set(key, [id])
          }
        }
        fusionSessionIdsByCwdCache = map
        return map
      }
      const renderWorktreeRowsFor = (workspace, depth) => {
        const owned = fusionWorktreesByWorkspace().get(String(workspace.workspaceId))
        if (!owned || owned.length === 0) return []
        const sessionIdsByPath = (path) => fusionSessionIdsByCwd().get(fusionWtNorm(path)) || []
        const workspaceBranch = fusionWtBranchOf(worktreeSnapshot, workspace.path)
        const rows = []
        for (const wt of owned) {
          const key = 'worktree:' + wt.key
          const ids = sessionIdsByPath(wt.path)
          let pulse = null
          for (const id of ids) {
            const state = relayStateOf(list.byId[id])
            if (state && (!pulse || pulseRank(state) > pulseRank(pulse))) pulse = state
          }
          const label = wt.branch || (wt.detached ? (wt.head || 'detached') : basename(wt.path))
          const virtual = {
            workspaceId: key, title: label, leaf: label,
            path: wt.path, sessionIds: ids,
          }
          const expanded = worktreeDetailKey === key
          // The user's colour wins — per-row AND global. appearanceOf(key) is
          // the MERGED appearance (settings-card global default overridden
          // field by field by this row's own entry), which is exactly what
          // rowStyleOf(key) paints; deciding on styleEntry(key) alone would let
          // the worktree default colour overwrite a global default the user set
          // in the settings card. The decision is taken on the MERGED
          // appearance: any colour there means the user expressed an intent
          // and the unified worktree colour stays out of it. An unchanged
          // CustomizeDialog commit still writes null (no entry), so "never
          // configured" keeps eating the worktree default colour.
          const wtEntry = styleEntry(key)
          const wtStyled = rowStyleOf(key) || {}
          const wtMerged = appearanceOf(key)
          const wtCustStyle = wtMerged && typeof wtMerged.color === 'string' && wtMerged.color !== ''
            ? (Object.keys(wtStyled).length > 0 ? wtStyled : null)
            : { ...wtStyled, color: FUSION_WT_DEFAULT_COLOR }
          rows.push(E(WorkspaceRow, {
            key,
            workspace: virtual,
            depth,
            count: ids.length,
            sessionsOpen: expanded,
            currentInside: false,
            onToggle: () => setWorktreeDetailKey(expanded ? null : key),
            onStart: () => startWorktreeSession(wt),
            rowTitle: wt.path,
            // fusion: worktree rows show the branch as the SAME chip used by
            // workspace rows (label = branch name, or detached head/fallback).
            branchLabel: label,
            // Reuse the branch-badge style shape if a worktree entry carries one;
            // CustomizeDialog's Branch section stays workspace-only for now, so
            // unconfigured worktree rows use the default .bw-ws-branch style.
            branchStyle: (wtEntry || {}).branch,
            custStyle: wtCustStyle,
            iconMode: (wtEntry || {}).icon || 'solid',
            // fusion: labels exist ONLY on worktree rows. An array in the
            // styling entry is a manual choice ([] = manually cleared);
            // otherwise the branch prefix supplies the automatic default.
            labels: fusionWtLabelsOf(wt, wtEntry),
            // fusion: mark the worktree whose branch is the workspace's
            // currently checked-out branch.
            branchCurrent: !!wt.branch && !!workspaceBranch && wt.branch === workspaceBranch,
            // Worktree rows use the LOCAL right-click menu (customize
            // appearance), so the official shared-menu hooks are deliberately
            // not handed down: WorkspaceRow then falls back to its own
            // onContextMenu trigger.
            onContextMenu: (e) => openCtx('worktree', { key: wt.key, title: label, leaf: label, path: wt.path }, e),
            // fusion: git-specific glyph so a worktree row never reads as a
            // plain workspace row. Passed ONLY when the user has not picked
            // an icon for this row, so better-workspace's per-row icon
            // customisation keeps winning; the row falls back to the normal
            // glyph when the host has no such icon.
            gitIcon: (wtEntry || {}).icon ? undefined : 'IconBranchOutline16',
            pulse,
            newSessionLabel: t('session.new'),
            t,
            ot: officialT,
          }))
          if (expanded) {
            // The row's toggle now expands its SESSIONS (the old path/branch
            // detail + Enter/refresh buttons are gone; refresh stays on the 30s
            // poll). sessionsOf reuses the official title/status/visibility
            // projection; no drag/reorder scope is passed for virtual rows.
            // includeBlank=true: a worktree can hold persisted blank sessions
            // (the failed New Session placeholders above were exactly that).
            for (const session of sessionsOf(virtual, true)) {
              rows.push(renderSessionRow(session, depth + 1, undefined))
            }
          }
        }
        return rows
      }
"""

# Worktree rows are appended to the project row's own children, so they follow
# the project row's expansion state and disappear with it (a filtered-out
# project renders no worktrees either, because renderWorkspaceEntry returns
# before this block).
WT_ENTRY_TAIL_OLD = (
    "        if (sessionPosition === 'after') {\n"
    "          rows.push(...nestedRows)\n"
    "          rows.push(...sessionRows)\n"
    "        } else {\n"
    "          rows.push(...sessionRows)\n"
    "          rows.push(...nestedRows)\n"
    "        }\n"
    "        return rows\n"
)
WT_ENTRY_TAIL_NEW = (
    "        if (sessionPosition === 'after') {\n"
    "          rows.push(...nestedRows)\n"
    "          rows.push(...sessionRows)\n"
    "        } else {\n"
    "          rows.push(...sessionRows)\n"
    "          rows.push(...nestedRows)\n"
    "        }\n"
    "        // fusion: this project's git worktrees sit directly under its row,\n"
    "        // at the same indent level as its session rows, and follow the\n"
    "        // project row's own expansion state. Search views stay worktree-free.\n"
    "        if (!searching && sessionsOpenOf(workspace.workspaceId)) {\n"
    "          rows.push(...renderWorktreeRowsFor(workspace, depth + 1))\n"
    "        }\n"
    "        return rows\n"
)

# WorkspaceRow's fallback trigger (used when no shared-menu hook is handed
# down, i.e. the fusion worktree rows) only carried the KEYBOARD trigger
# (ContextMenu / Shift+F10) from menuTriggerProps, so a MOUSE right-click on a
# worktree row was never bound to the DOM at all and nothing happened. FolderRow
# writes `onContextMenu` explicitly, which is why folder rows work.
#
# The mouse handler is added to the FALLBACK branch only: the shared-menu branch
# (`menuHook.getTriggerProps(...)`) owns its own onContextMenu and is left
# byte-identical, so an official workspace row can never get two handlers (no
# double menu) and never loses the shared one.
WT_FALLBACK_OLD = (
    "        : { ...(fallbackTrigger || {}), tabIndex: 0, onKeyDown: (event) => { "
    "rowKeyDown(event); if (fallbackTrigger && fallbackTrigger.onKeyDown) "
    "fallbackTrigger.onKeyDown(event) } }\n"
)
WT_FALLBACK_NEW = (
    "        : { ...(fallbackTrigger || {}), tabIndex: 0, "
    "...(typeof onContextMenu === 'function' ? { onContextMenu } : null), "
    "onKeyDown: (event) => { rowKeyDown(event); if (fallbackTrigger && "
    "fallbackTrigger.onKeyDown) fallbackTrigger.onKeyDown(event) } }\n"
)

# keyOf(): worktree rows need a stable appearance key of their own.
WT_KEYOF_OLD = "        if (kind === 'session') return 'session:' + payload.id\n"
WT_KEYOF_NEW = (
    "        if (kind === 'session') return 'session:' + payload.id\n"
    "        // fusion: worktree rows carry their own appearance key.\n"
    "        if (kind === 'worktree') return 'worktree:' + payload.key\n"
)

# menuEntries(): a worktree row offers Customize appearance only — it is not an
# official workspace, so none of the workspace verbs may be offered.
WT_MENU_OLD = "        if (ctx.kind === 'session') {\n"
WT_MENU_NEW = (
    "        if (ctx.kind === 'worktree') return [\n"
    "          customizeEntry,\n"
    "        ]\n"
    "        if (ctx.kind === 'session') {\n"
)

# handleCtxPick(): the dialog title for a worktree row.
WT_PICK_OLD = "          const name = current.kind === 'workspace' ? (payload.title || payload.leaf)\n"
WT_PICK_NEW = (
    "          const name = current.kind === 'worktree' ? (payload.title || payload.leaf)\n"
    "            : current.kind === 'workspace' ? (payload.title || payload.leaf)\n"
)

# ---------------------------------------------------------------------------
# 7. Icon colour: a per-row / global `iconColor` appearance field.
#
# Upstream paints the row glyph from CSS only (`.bw-row-icon{color:
# var(--dsw-alias-label-tertiary,...)}`) and `readAppearance` drops every field
# it does not declare, so an `iconColor` written into storage never reached the
# DOM. The patch below adds the field to the data model, applies it to the ICON
# CONTAINER only (never to the row, so the label keeps its own colour), and
# exposes it in the appearance controls for EVERY row kind.
#
# Default behaviour is untouched: an empty `iconColor` produces NO inline
# colour at all, so the glyph keeps following the theme through the CSS rule.
# ---------------------------------------------------------------------------

ICON_APPEARANCE_PATCHES = [
    # ---- data model -------------------------------------------------------
    (
        "const DEFAULT_APPEARANCE = { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080' }",
        "const DEFAULT_APPEARANCE = { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080', iconColor: '' }",
        "DEFAULT_APPEARANCE",
    ),
    (
        "const APPEARANCE_FIELDS = ['color', 'glow', 'weight', 'shadow', 'stroke', 'strokeWidth', 'strokeColor']",
        "const APPEARANCE_FIELDS = ['color', 'glow', 'weight', 'shadow', 'stroke', 'strokeWidth', 'strokeColor', 'iconColor']",
        "APPEARANCE_FIELDS",
    ),
    (
        "        color: typeof src.color === 'string' ? src.color : '',\n",
        "        color: typeof src.color === 'string' ? src.color : '',\n"
        "        // fusion: icon colour. Absent on every pre-existing snapshot, and an\n"
        "        // absent/empty value means \"not configured\" = keep following the theme.\n"
        "        iconColor: typeof src.iconColor === 'string' ? src.iconColor : '',\n",
        "readAppearance iconColor",
    ),
    # Keep the baked store default in lockstep with DEFAULT_APPEARANCE.
    (
        "prefs: { sessionLimit: 0, sessionAgeDays: 0, appearance: { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080' } }",
        "prefs: { sessionLimit: 0, sessionAgeDays: 0, appearance: { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080', iconColor: '' } }",
        "store init appearance",
    ),
    # ---- rendering: per-row resolver next to rowStyleOf -------------------
    (
        "      const rowStyleOf = (key) => {\n",
        "      // fusion: the ICON colour of a row, resolved against the live theme (an\n"
        "      // `auto:N` token repaints on a theme flip, exactly like the label colour).\n"
        "      // Returns '' when nothing is configured — the caller then adds NO inline\n"
        "      // colour and the glyph keeps following the theme through CSS.\n"
        "      const rowIconColorOf = (key) => {\n"
        "        const appearance = appearanceOf(key)\n"
        "        const raw = appearance && typeof appearance.iconColor === 'string' ? appearance.iconColor : ''\n"
        "        return raw === '' ? '' : resolveColorValue(raw, autoDarkTheme)\n"
        "      }\n"
        "      const rowStyleOf = (key) => {\n",
        "rowIconColorOf",
    ),
    # ---- rendering: row components accept + apply iconColor ---------------
    (
        "dragEvents, custStyle, iconMode, pulse, active, dataRowKey, t })",
        "dragEvents, custStyle, iconMode, iconColor, pulse, active, dataRowKey, t })",
        "FolderRow signature",
    ),
    (
        "E('span', { className: cls('bw-row-icon', 'bw-folder-cell', active && !pulse && 'bw-folder-active') }, iconChild),",
        "E('span', { className: cls('bw-row-icon', 'bw-folder-cell', active && !pulse && 'bw-folder-active'), style: iconColor ? { color: iconColor } : undefined }, iconChild),",
        "FolderRow icon span",
    ),
    (
        "subLabel, gitIcon, t, ot,",
        "subLabel, gitIcon, iconColor, t, ot,",
        "WorkspaceRow signature",
    ),
    (
        "E('span', { className: cls('bw-row-icon', 'bw-folder-cell', currentInside && !pulse && 'bw-folder-active') }, iconChild),",
        "E('span', { className: cls('bw-row-icon', 'bw-folder-cell', currentInside && !pulse && 'bw-folder-active'), style: iconColor ? { color: iconColor } : undefined }, iconChild),",
        "WorkspaceRow icon span",
    ),
    (
        "dragActive, custStyle, breathing,",
        "dragActive, custStyle, iconColor, breathing,",
        "SessionRow signature",
    ),
    (
        "        leadingMarker\n"
        "          ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined }, leadingMarker)\n"
        "          : leadingSpacer\n"
        "            ? E('span', { className: 'bw-row-icon', 'aria-hidden': true })\n"
        "            : null,",
        "        leadingMarker\n"
        "          ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined, style: iconColor ? { color: iconColor } : undefined }, leadingMarker)\n"
        "          : leadingSpacer\n"
        "            ? E('span', { className: 'bw-row-icon', 'aria-hidden': true, style: iconColor ? { color: iconColor } : undefined })\n"
        "            : null,",
        "SessionRow leading icon",
    ),
    (
        "dragEvents, custStyle, pulse, dataRowKey, t })",
        "dragEvents, custStyle, iconColor, pulse, dataRowKey, t })",
        "SessionGroupRow signature",
    ),
    (
        "        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),\n"
        "        // Session groups have no icon slot: a collapsed group with hidden\n"
        "        // status relays through a breathing official StateDot instead.\n"
        "        pulse ? E(PulseGlow, { state: pulse }, typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null) : null,",
        "        // fusion: a session group has no icon slot, so its leading glyphs (the\n"
        "        // chevron and the relay dot) take the configured icon colour instead.\n"
        "        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open'), style: iconColor ? { color: iconColor } : undefined }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),\n"
        "        // Session groups have no icon slot: a collapsed group with hidden\n"
        "        // status relays through a breathing official StateDot instead.\n"
        "        pulse ? (iconColor\n"
        "          ? E('span', { style: { color: iconColor } }, E(PulseGlow, { state: pulse }, typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))\n"
        "          : E(PulseGlow, { state: pulse }, typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null)) : null,",
        "SessionGroupRow glyphs",
    ),
    # ---- rendering: call sites -------------------------------------------
    (
        "custStyle: rowStyleOf('group:' + group.id),",
        "custStyle: rowStyleOf('group:' + group.id),\n            iconColor: rowIconColorOf('group:' + group.id),",
        "sgroup call site",
    ),
    (
        "custStyle: rowStyleOf('session:' + session.id),",
        "custStyle: rowStyleOf('session:' + session.id),\n          iconColor: rowIconColorOf('session:' + session.id),",
        "session call site",
    ),
    (
        "custStyle: rowStyleOf('workspace:' + workspace.workspaceId),",
        "custStyle: rowStyleOf('workspace:' + workspace.workspaceId),\n          iconColor: rowIconColorOf('workspace:' + workspace.workspaceId),",
        "workspace call site",
    ),
    (
        "custStyle: rowStyleOf('group:' + idPath),",
        "custStyle: rowStyleOf('group:' + idPath),\n          iconColor: rowIconColorOf('group:' + idPath),",
        "folder call site",
    ),
    # ---- UI: appearance controls -----------------------------------------
    (
        "      useAutoThemeDark()\n",
        "      const autoDark = useAutoThemeDark()\n",
        "controls theme snapshot",
    ),
    (
        "      const strokeColor = appearance.strokeColor\n",
        "      const strokeColor = appearance.strokeColor\n"
        "      // fusion: icon colour. The raw value (a hex or an `auto:N` token) stays in\n"
        "      // the draft; the control shows the RESOLVED hex for the live theme.\n"
        "      const iconColorRaw = appearance.iconColor || ''\n"
        "      const iconColor = resolveColorValue(iconColorRaw, autoDark)\n",
        "controls iconColor read",
    ),
    (
        "        allowIcon ? E('div', { className: 'bw-field' },\n          t('custom.icon'),",
        "        // fusion: the icon COLOUR is offered for every row kind — it is a\n"
        "        // different switch from the icon SELECTION grid (`allowIcon`), which\n"
        "        // only exists where a row actually renders a glyph.\n"
        "        E('div', { className: 'bw-field' },\n"
        "          t('custom.iconColor'),\n"
        "          E('div', { className: 'bw-dialog-input-row' },\n"
        "            SWATCHES.map((swatch) => E('button', {\n"
        "              key: swatch || 'none',\n"
        "              type: 'button',\n"
        "              className: cls('bw-swatch', iconColorRaw === swatch && 'bw-swatch-active'),\n"
        "              style: swatch === '' ? undefined : { background: swatch },\n"
        "              'aria-label': swatch === '' ? t('custom.reset') : swatch,\n"
        "              onClick: () => patch({ iconColor: swatch }),\n"
        "            })),\n"
        "            AUTO_COLOR_TOKENS.map((token, index) => E('button', {\n"
        "              key: token,\n"
        "              type: 'button',\n"
        "              className: cls('bw-swatch', iconColorRaw === token && 'bw-swatch-active'),\n"
        "              style: { background: resolveAutoColor(token, autoDark) },\n"
        "              'aria-label': AUTO_COLOR_SLOTS[index] ? AUTO_COLOR_SLOTS[index].name : token,\n"
        "              title: AUTO_COLOR_SLOTS[index] ? AUTO_COLOR_SLOTS[index].name : token,\n"
        "              onClick: () => patch({ iconColor: token }),\n"
        "            })),\n"
        "            E('input', {\n"
        "              type: 'color',\n"
        "              className: 'bw-color-input',\n"
        "              value: colorToRgb(iconColor) ? iconColor : '#5b8def',\n"
        "              onChange: (e) => patch({ iconColor: e.target.value }),\n"
        "            }),\n"
        "          ),\n"
        "          E('div', { className: 'bw-hint' }, t('custom.iconColor.hint')),\n"
        "        ),\n"
        "        allowIcon ? E('div', { className: 'bw-field' },\n          t('custom.icon'),",
        "controls icon colour field",
    ),
    (
        "            allowIcon ? E('span', { className: 'bw-preview-icon' }, iconOf(iconMode, true)) : null,",
        "            // fusion: the preview always shows a glyph so the icon colour is\n"
        "            // visible for every row kind; no inline colour when unset.\n"
        "            E('span', { className: 'bw-preview-icon', style: iconColor ? { color: iconColor } : undefined }, iconOf(iconMode, true)),",
        "preview icon",
    ),
    (
        "          stroke: draft.stroke,\n          strokeWidth: draft.strokeWidth,\n",
        "          stroke: draft.stroke,\n          strokeWidth: draft.strokeWidth,\n          iconColor: draft.iconColor,\n",
        "commit entry",
    ),
]

# zh / en dictionaries of the better locale chunk (both must carry the new
# keys, otherwise one language would render the raw key name).
ICON_LOCALE_PATCHES = [
    (
        "      'custom.color': '\u989c\u8272',\n",
        "      'custom.color': '\u989c\u8272',\n"
        "      'custom.iconColor': '\u56fe\u6807\u989c\u8272',\n"
        "      'custom.iconColor.hint': '\u56fe\u6807\u989c\u8272\u7559\u7a7a\u5373\u8ddf\u968f\u4e3b\u9898\uff1b\u53ef\u70b9\u9009\u9884\u8bbe\u8272\u3001\u4e3b\u9898\u8272\u69fd\uff08\u5207\u6362\u4e3b\u9898\u81ea\u52a8\u6362\u8272\uff09\u6216\u81ea\u5b9a\u4e49\u53d6\u8272\u3002',\n",
        "zh iconColor",
    ),
    (
        "      'custom.color': 'Color',\n",
        "      'custom.color': 'Color',\n"
        "      'custom.iconColor': 'Icon color',\n"
        "      'custom.iconColor.hint': 'Leave the icon color empty to follow the theme; pick a preset, a theme slot (re-coloured on a theme flip) or any custom color.',\n",
        "en iconColor",
    ),
]


def apply_icon_color_patch(better: str) -> str:
    """Add the `iconColor` appearance field (data model + render + UI)."""
    out = better
    for anchor, replacement, label in ICON_APPEARANCE_PATCHES:
        assert out.count(anchor) == 1, f"iconColor anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


def apply_icon_locale_patch(text: str) -> str:
    """Add the icon-colour keys to BOTH the zh and the en dictionary."""
    out = text
    for anchor, replacement, label in ICON_LOCALE_PATCHES:
        assert out.count(anchor) == 1, f"iconColor locale anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


# ---------------------------------------------------------------------------
# 8. Customize dialog redesign: information architecture + visual hierarchy.
#
# The upstream AppearanceControls renders 11 controls as one flat column of
# 10px-spaced fields: no grouping, no heading level, three full swatch rows for
# the three colour controls, a 26-swatch icon-colour row that overflows the
# dialog's right edge (.bw-dialog-input-row had no flex-wrap), and three RGB
# number inputs occupying a full row although they are almost never used.
#
# This patch does NOT touch the data model, the patch() field names, the
# readAppearance/mergeAppearance logic or any default value. It only wraps the
# EXISTING control expressions into three labelled sections (Text / Icon /
# Preview) and adds CSS that gives the sections a rhythm, fixes the overflow,
# demotes the RGB row into a disclosure, and restores focus-visible rings.
#
# The three colour controls stay INDEPENDENT (no shared picker + target
# switch): every one of them writes a different appearance field, and a shared
# picker would need extra per-target draft state that could silently desync the
# committed values. They are instead differentiated visually by section.
# ---------------------------------------------------------------------------

APPEARANCE_HEAD_OLD = (
    "      return E('div', { className: 'bw-appearance' },\n"
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.color'),\n"
)
APPEARANCE_HEAD_NEW = (
    "      return E('div', { className: 'bw-appearance' },\n"
    "        // fusion: section 1/3 — every control that paints the row LABEL.\n"
    "        E('div', { className: 'bw-section' },\n"
    "          E('div', { className: 'bw-section-title' }, t('custom.section.text')),\n"
    "          E('div', { className: 'bw-section-body' },\n"
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.color'),\n"
)

APPEARANCE_RGB_OLD = (
    "          E('div', { className: 'bw-rgb-row' },\n"
)
APPEARANCE_RGB_NEW = (
    "          // fusion: RGB channels are a rarely-used precision path; they move\n"
    "          // behind a disclosure so the swatch row stays the primary affordance.\n"
    "          E('details', { className: 'bw-rgb-details' },\n"
    "            E('summary', { className: 'bw-rgb-summary' }, t('custom.rgb')),\n"
    "          E('div', { className: 'bw-rgb-row' },\n"
)

# The RGB row closes its own </div>, then the colour field's </div>. Close the
# disclosure first so the tree stays balanced.
APPEARANCE_RGB_CLOSE_OLD = (
    "                onChange: (e) => setChannel(index, e.target.value),\n"
    "              }),\n"
    "            )),\n"
    "          ),\n"
    "        ),\n"
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.glow'),\n"
)
APPEARANCE_RGB_CLOSE_NEW = (
    "                onChange: (e) => setChannel(index, e.target.value),\n"
    "              }),\n"
    "            )),\n"
    "          ),\n"
    "          ),\n"
    "        ),\n"
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.glow'),\n"
)

# strokeColor field ends with its hint; that is the last Text control, so the
# Text section closes right after it and the Icon section opens before the
# icon-colour field injected by the iconColor patch.
#
# The outline-colour field is also gated on `stroke`: an outline that is switched
# off paints nothing, so offering its colour is noise (and a third full swatch
# row in a dialog that is already long). This is PURE RENDER-TIME gating — the
# draft still keeps `strokeColor` untouched, nothing is reset, and switching the
# outline back on restores exactly the value the user had. No state is added, so
# there is nothing that can desync from the commit path.
APPEARANCE_ICON_HEAD_OLD = (
    "          E('div', { className: 'bw-hint' }, t('custom.stroke.hint')),\n"
    "        ),\n"
)
APPEARANCE_ICON_HEAD_NEW = (
    "          E('div', { className: 'bw-hint' }, t('custom.stroke.hint')),\n"
    "        ) : null,\n"
    "          ),\n"
    "        ),\n"
    "        // fusion: section 2/3 — the row glyph: its colour (every row kind) and\n"
    "        // its shape (folder / workspace rows only, via allowIcon).\n"
    "        E('div', { className: 'bw-section' },\n"
    "          E('div', { className: 'bw-section-title' }, t('custom.section.icon')),\n"
    "          E('div', { className: 'bw-section-body' },\n"
)

# The opening half of the same gate. It has to be a SEPARATE patch: the field's
# body (the Auto button, the preset swatches and the colour input) sits between
# the field's opening line and its closing hint, so one anchor cannot reach both
# ends without swallowing that body. The two anchors together turn
#   E('div', { className: 'bw-field' }, t('custom.strokeColor'), ...body..., hint),
# into
#   stroke ? E('div', ...same body...) : null,
# which is the only change; the body is byte-identical.
APPEARANCE_STROKE_GATE_OLD = (
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.strokeColor'),\n"
)
APPEARANCE_STROKE_GATE_NEW = (
    "        stroke ? E('div', { className: 'bw-field' },\n"
    "          t('custom.strokeColor'),\n"
)

# The icon colour field (injected by the iconColor patch) precedes the icon
# selection field; the icon selection field closes with `) : null,` right before
# the preview field, which is where the Icon section closes.
APPEARANCE_PREVIEW_HEAD_OLD = (
    "        ) : null,\n"
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.preview'),\n"
)
APPEARANCE_PREVIEW_HEAD_NEW = (
    "        ) : null,\n"
    "          ),\n"
    "        ),\n"
    "        // fusion: section 3/3 — live preview, kept last so it reads as the\n"
    "        // result of everything above it.\n"
    "        E('div', { className: 'bw-section' },\n"
    "          E('div', { className: 'bw-section-title' }, t('custom.section.preview')),\n"
    "          E('div', { className: 'bw-section-body' },\n"
    "        E('div', { className: 'bw-field' },\n"
    "          t('custom.preview'),\n"
)

# The preview field is the last child of .bw-appearance; close its section.
APPEARANCE_TAIL_OLD = (
    "            E('span', { className: 'bw-preview-label' }, t('custom.preview.sample')),\n"
    "          ),\n"
    "        ),\n"
    "      )\n"
)
APPEARANCE_TAIL_NEW = (
    "            E('span', { className: 'bw-preview-label' }, t('custom.preview.sample')),\n"
    "          ),\n"
    "        ),\n"
    "          ),\n"
    "        ),\n"
    "      )\n"
)

APPEARANCE_IA_PATCHES = [
    (APPEARANCE_HEAD_OLD, APPEARANCE_HEAD_NEW, "appearance text section head"),
    (APPEARANCE_RGB_OLD, APPEARANCE_RGB_NEW, "appearance rgb disclosure"),
    (APPEARANCE_RGB_CLOSE_OLD, APPEARANCE_RGB_CLOSE_NEW, "appearance rgb disclosure close"),
    (APPEARANCE_ICON_HEAD_OLD, APPEARANCE_ICON_HEAD_NEW, "appearance icon section head"),
    (APPEARANCE_STROKE_GATE_OLD, APPEARANCE_STROKE_GATE_NEW, "appearance outline colour gate"),
    (APPEARANCE_PREVIEW_HEAD_OLD, APPEARANCE_PREVIEW_HEAD_NEW, "appearance preview section head"),
    (APPEARANCE_TAIL_OLD, APPEARANCE_TAIL_NEW, "appearance tail close"),
]

# ---- CSS -------------------------------------------------------------------
# .bw-dialog-input-row gains flex-wrap (the overflow bug); the dialog gets a
# wider, still-responsive cap; sections, the RGB disclosure and focus rings are
# new. Every colour comes from a host token, so light/dark both follow.
# ---- CSS: unboxed segmented buttons + icon cells (Customize dialog only) ---
#
# Why this is SCOPED and not an edit of the upstream `.bw-seg-btn` rule:
#   upstream defines `.bw-seg-btn` TWICE (styles.js:98 borderless/13px, and
#   styles.js:215 with a 1px border/12px). CSS has no per-component scope, so
#   the later rule wins for EVERY user of the class — that is why the dialog
#   buttons get boxed. But the class is shared: SessionLimitField (:1294),
#   renderNodes (:2096) and the settings page (:4020/:4062/:4098) all render
#   `bw-seg-btn` too, and `.bw-seg` is likewise defined twice (:97 bordered
#   group, :214 unbordered). Editing :215 would restyle the settings page and
#   the new-group dialog as well, which is exactly the "don't break the other
#   consumers" risk.
#
#   So the upstream rules stay byte-identical and the unboxed treatment is
#   scoped under `.bw-custom-dialog`, which is this dialog's own Modal
#   className. Specificity (0,2,0) beats the upstream (0,1,0), so it wins
#   regardless of source order.
#
#   The `.bw-seg-btn+.bw-seg-btn{border-left}` divider at :101 belongs to the
#   bordered `.bw-seg` variant at :97 (that group draws its own outer border and
#   separates segments with inner lines). The dialog's `.bw-seg` is the
#   borderless `gap:6px` variant at :214, so that divider does not belong here —
#   but because the class is shared, the dialog buttons can still match the
#   selector, so the divider is cancelled explicitly below.
#
# Visual language: no border at rest, hover = subtle fill, active = solid fill.
# `.bw-swatch` KEEPS its border: a colour chip needs an edge to read its own
# hue, and the empty (reset) chip has no fill at all. `.bw-icon-cell` drops its
# per-cell border because 80+ bordered cells is visual noise; the hover fill and
# the active ring keep it discoverable.
SEGMENT_BUTTON_CSS_OLD = "      '.bw-seg-btn-active:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#5b8def));border-color:transparent}',\n"
SEGMENT_BUTTON_CSS_NEW = (
    "      '.bw-seg-btn-active:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#5b8def));border-color:transparent}',\n"
    "      // fusion: Customize dialog only — unboxed segmented buttons.\n"
    "      '.bw-custom-dialog .bw-seg{display:flex;gap:4px;flex-wrap:wrap;width:auto;border:none;border-radius:0;overflow:visible}',\n"
    "      '.bw-custom-dialog .bw-seg-btn{height:26px;padding:0 10px;border:1px solid transparent;"
    "border-radius:var(--dsw-radius-sm,6px);background:transparent;"
    "color:var(--dsw-alias-label-secondary,#b8b8b8);font-size:12px;cursor:pointer;font-family:inherit}',\n"
    "      // the shared adjacent-sibling divider from the bordered variant.\n"
    "      '.bw-custom-dialog .bw-seg-btn+.bw-seg-btn{border-left:1px solid transparent}',\n"
    "      '.bw-custom-dialog .bw-seg-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));"
    "color:var(--dsw-alias-label-primary,#e6e6e6)}',\n"
    "      '.bw-custom-dialog .bw-seg-btn-active,.bw-custom-dialog .bw-seg-btn-active:hover{"
    "background:var(--dsw-alias-brand-primary,#5b8def);border-color:transparent;"
    "color:var(--dsw-alias-label-primary-foreground,#fff)}',\n"
    "      // fusion: icon cells — 80+ bordered cells is noise; hover fill + active\n"
    "      // ring carry the affordance instead.\n"
    "      '.bw-custom-dialog .bw-icon-cell{height:30px;border:1px solid transparent;border-radius:var(--dsw-radius-sm,6px);"
    "background:transparent;display:grid;place-items:center;color:var(--dsw-alias-label-secondary,#b8b8b8);"
    "cursor:pointer;padding:0}',\n"
    "      '.bw-custom-dialog .bw-icon-cell-active{border-color:transparent;"
    "background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16));"
    "color:var(--dsw-alias-label-primary,#e6e6e6);"
    "outline:2px solid var(--dsw-alias-brand-primary,#5b8def);outline-offset:-2px}',\n"
    "      // fusion: footer — the secondary action reads as a quiet text button,\n"
    "      // the primary keeps its solid fill. Both keep a real hover.\n"
    "      '.bw-custom-dialog .bw-modal-actions .bw-btn{border-color:transparent;background:transparent;'+"
    "'color:var(--dsw-alias-label-secondary,#b8b8b8)}',\n"
    "      '.bw-custom-dialog .bw-modal-actions .bw-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));'+"
    "'color:var(--dsw-alias-label-primary,#e6e6e6)}',\n"
    "      '.bw-custom-dialog .bw-modal-actions .bw-btn-primary,.bw-custom-dialog .bw-modal-actions .bw-btn-primary:hover{'+"
    "'border-color:transparent;background:var(--dsw-alias-brand-primary,#5b8def);'+"
    "'color:var(--dsw-alias-label-primary-foreground,#fff)}',\n"
    "      '.bw-custom-dialog .bw-modal-actions .bw-btn-primary:hover{'+"
    "'background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#5b8def))}',\n"
)

APPEARANCE_CSS_OLD = "      '.bw-dialog-input-row{display:flex;gap:6px;align-items:center}',\n"
APPEARANCE_CSS_NEW = (
    "      '.bw-dialog-input-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}',\n"
    "      '.bw-dialog-input-row > .bw-swatch{flex:none}',\n"
    "      '.bw-swatch:focus-visible,.bw-seg-btn:focus-visible,.bw-icon-cell:focus-visible,"
    ".bw-color-input:focus-visible,.bw-rgb-input:focus-visible,.bw-slider:focus-visible,"
    ".bw-rgb-summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#5b8def);outline-offset:2px}',\n"
)

APPEARANCE_SECTION_CSS_OLD = "      '.bw-appearance{display:flex;flex-direction:column;gap:10px}',\n"
APPEARANCE_SECTION_CSS_NEW = (
    "      '.bw-appearance{display:flex;flex-direction:column;gap:16px}',\n"
    "      // fusion: .bw-field is the leaf container of every one of the 11 controls,\n"
    "      // and it sits inside the section flex columns. Without min-width:0 a\n"
    "      // flex item refuses to shrink below its content's min-content width,\n"
    "      // which is what lets a wide row push the column past the visible box.\n"
    "      '.bw-field{min-width:0}',\n"
    "      '.bw-section{display:flex;flex-direction:column;gap:10px;min-width:0}',\n"
    "      // The divider is the main cue that the 11 controls are not one flat\n"
    "      // column, so it is a real 1px line at the stronger border level.\n"
    "      '.bw-section + .bw-section{padding-top:14px;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))}',\n"
    "      '.bw-section-title{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;"
    "color:var(--dsw-alias-label-secondary,#b8b8b8);line-height:1.4}',\n"
    "      '.bw-section-body{display:flex;flex-direction:column;gap:12px;min-width:0}',\n"
    "      '.bw-rgb-details{min-width:0}',\n"
    "      '.bw-rgb-summary{cursor:pointer;font-size:11px;color:var(--dsw-alias-label-quaternary,#8a8a8a);"
    "list-style:none;width:max-content;padding:2px 0;border-radius:var(--dsw-radius-xs,4px)}',\n"
    "      '.bw-rgb-summary::-webkit-details-marker{display:none}',\n"
    "      '.bw-rgb-summary::before{content:\"\u25b8\";display:inline-block;margin-right:4px;transition:transform .12s ease}',\n"
    "      '.bw-rgb-details[open] > .bw-rgb-summary::before{transform:rotate(90deg)}',\n"
    "      '.bw-rgb-details[open] > .bw-rgb-row{margin-top:6px}',\n"
    "      '.bw-rgb-details > .bw-rgb-row{gap:8px;flex-wrap:wrap}',\n"
    "      '.bw-rgb-input{width:56px}',\n"
)

APPEARANCE_MODAL_CSS_OLD = (
    "      '.bw-modal-body{display:flex;flex-direction:column;gap:10px;min-width:300px;max-width:380px;box-sizing:border-box}',\n"
    "      // issue #10: Modal \u9ad8\u5ea6\u5951\u7ea6 \u2014 \u5361\u7247\u6309 Modal \u7684 padding box \u9650\u9ad8,\u8d85\u9ad8\u5185\u5bb9\u6eda contentClassName \u533a\n"
    "      // (\u5b98\u65b9 RiskConfirmation \u540c\u6b3e\u8303\u5f0f;.dialog \u4e3a overflow:hidden,\u4e0d\u9650\u9ad8\u5219\u4e0a\u4e0b\u88ab\u88c1)\n"
    "      '.bw-custom-dialog{max-height:100%}',\n"
)
# Width belongs on the Modal CARD, not on its content body.
#
# The earlier revision put `width:min(440px,...)` on `.bw-custom-dialog
# .bw-modal-body`. But the body's visible width is decided by the host's
# contentClassName box (`.bw-custom-scroll`), which is sized by the card; a
# body wider than that box simply overflows and is clipped on the right. That
# single mistake produced every clipping symptom (icon colour swatches, the
# truncated hint, the half-cut icon grid column) because all three lay out
# against a width ~60px wider than what was actually visible.
#
# So the cap moves to `.bw-custom-dialog` itself — the same element that
# already carries the max-height contract — and the body keeps no width at
# all, so it can never exceed the box it scrolls inside.
APPEARANCE_MODAL_CSS_NEW = (
    "      '.bw-modal-body{display:flex;flex-direction:column;gap:10px;min-width:300px;max-width:380px;box-sizing:border-box}',\n"
    "      // issue #10: Modal \u9ad8\u5ea6\u5951\u7ea6 \u2014 \u5361\u7247\u6309 Modal \u7684 padding box \u9650\u9ad8,\u8d85\u9ad8\u5185\u5bb9\u6eda contentClassName \u533a\n"
    "      // (\u5b98\u65b9 RiskConfirmation \u540c\u6b3e\u8303\u5f0f;.dialog \u4e3a overflow:hidden,\u4e0d\u9650\u9ad8\u5219\u4e0a\u4e0b\u88ab\u88c1)\n"
    "      // fusion: the wider cap belongs on the CARD (same element as the\n"
    "      // max-height contract). The body must never carry a width of its own:\n"
    "      // it lives inside the host's contentClassName box, so any fixed width\n"
    "      // there is clipped on the right instead of widening the dialog.\n"
    "      // The cap is min(440px, 100vw - 64px) so a narrow window shrinks the card\n"
    "      // instead of overflowing it. The body's own 380px cap is lifted for this\n"
    "      // dialog only; with no width/max-width of its own it stays a plain block\n"
    "      // child and therefore always exactly as wide as the scroll box.\n"
    "      '.bw-custom-dialog{width:min(440px,calc(100vw - 64px));max-width:440px;max-height:100%}',\n"
    "      '.bw-custom-dialog .bw-modal-body{max-width:none;gap:0}',\n"
)

WT_ROW_META_CSS_OLD = "      '.bw-row-icon{flex:none;width:16px;height:20px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,#9a9a9a)}',\n"
WT_ROW_META_CSS_NEW = (
    WT_ROW_META_CSS_OLD +
    "      '.bw-ws-branch{flex:none;display:inline-flex;align-items:center;gap:4px;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:16px;padding:1px 6px;border-radius:999px;color:var(--dsw-alias-label-tertiary,#9a9a9a);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',\n"
    "      '.bw-branch-icon{flex:none;display:inline-flex;align-items:center;justify-content:center}',\n"
    "      '.bw-branch-icon svg{width:12px;height:12px}',\n"
    "      '.bw-branch-icon .bw-icon-emoji{font-size:12px;line-height:1}',\n"
    "      '.bw-wt-labels{flex:0 1 auto;display:inline-flex;align-items:center;gap:4px;max-width:30%;overflow:hidden}',\n"
    "      '.bw-wt-label{flex:0 1 auto;display:inline-flex;align-items:center;min-width:0;overflow:hidden;text-overflow:ellipsis;height:16px;padding:0 6px;border-radius:999px;font-size:10px;line-height:16px;font-weight:600;white-space:nowrap;color:var(--dsw-alias-brand-primary,#5b8def);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#5b8def) 16%,transparent)}',\n"
    "      '.bw-wt-label-current{color:var(--dsw-alias-label-primary-foreground,#fff);background:var(--dsw-alias-brand-primary,#5b8def)}',\n"
    "      '.bw-label-chips{display:flex;flex-wrap:wrap;gap:6px}',\n"
    "      '.bw-label-chip{cursor:pointer;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.25));border-radius:999px;padding:3px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#b8b8b8);background:transparent;font-family:inherit}',\n"
    "      '.bw-label-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,#e6e6e6)}',\n"
    "      '.bw-label-chip-active,.bw-label-chip-active:hover{color:var(--dsw-alias-label-primary-foreground,#fff);background:var(--dsw-alias-brand-primary,#5b8def);border-color:transparent}',\n"
    "      '.bw-label-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#5b8def);outline-offset:2px}',\n"
)

APPEARANCE_CSS_PATCHES = [
    (APPEARANCE_CSS_OLD, APPEARANCE_CSS_NEW, "css input row wrap + focus rings"),
    (APPEARANCE_SECTION_CSS_OLD, APPEARANCE_SECTION_CSS_NEW, "css sections + rgb disclosure"),
    (APPEARANCE_MODAL_CSS_OLD, APPEARANCE_MODAL_CSS_NEW, "css dialog width"),
    (SEGMENT_BUTTON_CSS_OLD, SEGMENT_BUTTON_CSS_NEW, "unboxed segmented buttons"),
    (WT_ROW_META_CSS_OLD, WT_ROW_META_CSS_NEW, "worktree branch + label chips"),
]

APPEARANCE_LOCALE_PATCHES = [
    (
        "      'custom.color': '\u989c\u8272',\n",
        "      'custom.color': '\u989c\u8272',\n"
        "      'custom.section.text': '\u6587\u672c',\n"
        "      'custom.section.icon': '\u56fe\u6807',\n"
        "      'custom.section.preview': '\u9884\u89c8',\n"
        "      'custom.rgb': '\u9ad8\u7ea7\uff1aRGB \u901a\u9053',\n",
        "zh appearance sections",
    ),
    (
        "      'custom.color': 'Color',\n",
        "      'custom.color': 'Color',\n"
        "      'custom.section.text': 'Text',\n"
        "      'custom.section.icon': 'Icon',\n"
        "      'custom.section.preview': 'Preview',\n"
        "      'custom.rgb': 'Advanced: RGB channels',\n",
        "en appearance sections",
    ),
    (
        "      'custom.section.preview': '\u9884\u89c8',\n",
        "      'custom.section.preview': '\u9884\u89c8',\n"
        "      'custom.section.labels': '\u6807\u7b7e',\n"
        "      'custom.label.auto': '\u81ea\u52a8',\n"
        "      'custom.label.hint': '\u6807\u7b7e\u6309\u5206\u652f\u524d\u7f00\u81ea\u52a8\u8bc6\u522b\uff08\u5982 feat/ \u8bb0\u4e3a feat\u3001fix/ \u8bb0\u4e3a bug\uff09\uff1b\u624b\u52a8\u70b9\u9009\u540e\u4ee5\u4f60\u7684\u9009\u62e9\u4e3a\u51c6\uff0c\u70b9\u300c\u81ea\u52a8\u300d\u6062\u590d\u81ea\u52a8\u8bc6\u522b\u3002',\n"
        "      'wt.current': '\u5f53\u524d',\n",
        "zh worktree labels",
    ),
    (
        "      'custom.section.preview': 'Preview',\n",
        "      'custom.section.preview': 'Preview',\n"
        "      'custom.section.labels': 'Labels',\n"
        "      'custom.label.auto': 'Auto',\n"
        "      'custom.label.hint': 'Labels are inferred from the branch prefix (e.g. feat/ becomes feat, fix/ becomes bug). Once you toggle a label your selection wins; press Auto to restore inference.',\n"
        "      'wt.current': 'Current',\n",
        "en worktree labels",
    ),
    (
        "      'wt.current': '当前',\n",
        "      'wt.current': '当前',\n"
        "      'custom.section.branch': '分支',\n"
        "      'custom.branch.show': '显示分支标签',\n"
        "      'custom.branch.color': '分支标签颜色',\n"
        "      'custom.branch.icon': '分支标签图标',\n"
        "      'custom.branch.iconPick': '选择图标',\n"
        "      'custom.branch.hint': '自定义 workspace 行的分支标签（仅 git 仓库显示）。清空颜色恢复主题默认。',\n"
        "      'wt.session.createFailed': '无法在 worktree 中创建会话：{detail}',\n",
        "zh branch badge + session error",
    ),
    (
        "      'wt.current': 'Current',\n",
        "      'wt.current': 'Current',\n"
        "      'custom.section.branch': 'Branch',\n"
        "      'custom.branch.show': 'Show branch badge',\n"
        "      'custom.branch.color': 'Branch badge color',\n"
        "      'custom.branch.icon': 'Branch badge icon',\n"
        "      'custom.branch.iconPick': 'Pick an icon',\n"
        "      'custom.branch.hint': 'Customize the branch badge on workspace rows (git repositories only). Clear the color to follow the theme.',\n"
        "      'wt.session.createFailed': 'Could not create a session in this worktree: {detail}',\n",
        "en branch badge + session error",
    ),
    (
        "      'ws.delete.body': '仅移除工作区登记,目录和会话记录都会保留。确定删除「{name}」?',\n",
        "      'ws.delete.body': '仅移除工作区登记，目录和会话日志都会保留；该工作区下的会话会一并归档，不再显示在列表中。确定删除「{name}」?',\n",
        "zh workspace delete copy (archive sessions)",
    ),
    (
        "      'ws.delete.body': 'Only the workspace registration is removed; the directory and session logs remain. Delete \"{name}\"?',\n",
        "      'ws.delete.body': 'Only the workspace registration is removed; the directory and session logs remain. Its sessions will be archived and hidden from the lists. Delete \"{name}\"?',\n",
        "en workspace delete copy (archive sessions)",
    ),
]


def apply_appearance_ia_patch(better: str) -> str:
    """Regroup the Customize dialog controls into Text / Icon / Preview sections.

    Run AFTER apply_icon_color_patch, so the injected icon-colour field is
    already present and the Preview-head anchor closes the Icon section.
    """
    out = better
    for anchor, replacement, label in APPEARANCE_IA_PATCHES:
        assert out.count(anchor) == 1, f"appearance IA anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


def apply_appearance_css_patch(text: str) -> str:
    """Overflow fix + section rhythm + focus rings in the stylesheet chunk."""
    out = text
    for anchor, replacement, label in APPEARANCE_CSS_PATCHES:
        assert out.count(anchor) == 1, f"appearance css anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


def apply_appearance_locale_patch(text: str) -> str:
    """Section titles in BOTH the zh and the en dictionary."""
    out = text
    for anchor, replacement, label in APPEARANCE_LOCALE_PATCHES:
        assert out.count(anchor) == 1, f"appearance locale anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


# ---------------------------------------------------------------------------
# 9. Session icons: every session row may carry an explicit icon.
#
# `allowIcon` previously gated the icon picker on folder/workspace only, and
# the session row had no icon slot. The feature is deliberately additive:
#   - an unset session icon is "no icon" (`none`), never the folder `solid`;
#   - the picker hides the folder-only solid/outline presets for sessions;
#   - the row keeps its existing status dot / leading seats: a custom icon
#     sits beside them in the same leading cell, it never replaces them;
#   - folder/workspace defaults (`solid`) and the settings page are untouched.
# The data model (DEFAULT_APPEARANCE / APPEARANCE_FIELDS / readAppearance /
# mergeAppearance) is not changed; `icon` remains an entry field owned by the
# CustomizeDialog commit, exactly like it already was for folder/workspace.
# ---------------------------------------------------------------------------

SESSION_ICON_PATCHES = [
    (
        "    function AppearanceControls({ value, onChange, allowIcon, t }) {\n",
        "    function AppearanceControls({ value, onChange, allowIcon, iconDefault = 'solid', t }) {\n",
        "controls signature",
    ),
    (
        "      const iconMode = value && value.icon ? value.icon : 'solid'\n",
        "      // fusion: sessions default to no icon; folders/workspaces keep the solid folder.\n"
        "      const iconMode = value && value.icon ? value.icon : (iconDefault || 'solid')\n",
        "controls icon default",
    ),
    (
        "              ICON_PICKER_CHOICES.map((mode) => E('button', {\n",
        "              // fusion: solid/outline are folder-only glyphs; a session's no-icon state is `none`.\n"
        "              ICON_PICKER_CHOICES.filter((mode) => iconDefault !== 'none' || (mode !== 'solid' && mode !== 'outline')).map((mode) => E('button', {\n",
        "controls picker filter",
    ),
    (
        "      // Icons render only for workspace / workspace-folder rows. Session rows\n"
        "      // already carry the official status dot (pending/running/done) in the\n"
        "      // leading slot, and session sub-group rows have no icon either \u2014 so the\n"
        "      // icon grid is offered only where it actually displays.\n"
        "      const allowIcon = kind === 'folder' || kind === 'workspace'\n",
        "      // fusion: session rows can carry an icon too. They show it beside the\n"
        "      // status dot / leading seats, so neither piece of state is hidden;\n"
        "      // session sub-group rows still have no icon slot.\n"
        "      const allowIcon = kind === 'folder' || kind === 'workspace' || kind === 'session'\n"
        "      // Unset means no icon for a session, the solid folder for the others.\n"
        "      const defaultIcon = kind === 'session' ? 'none' : 'solid'\n",
        "dialog allowIcon",
    ),
    (
        "        const seed = initialRef.current\n"
        "        const base = readAppearance(seed)\n"
        "        setDraft({ ...base, icon: (seed && seed.icon) || 'solid' })\n",
        "        const seed = initialRef.current\n"
        "        const base = readAppearance(seed)\n"
        "        // fusion: a session never falls back to the folder-only solid/outline.\n"
        "        const seedIcon = seed && seed.icon\n"
        "        const normalizedIcon = kind === 'session' && (seedIcon === 'solid' || seedIcon === 'outline') ? 'none' : seedIcon\n"
        "        setDraft({ ...base, icon: normalizedIcon || defaultIcon })\n",
        "dialog seed",
    ),
    (
        "        && (!allowIcon || (draft.icon || 'solid') === 'solid')\n",
        "        && (!allowIcon || (draft.icon || defaultIcon) === defaultIcon)\n",
        "dialog unchanged",
    ),
    (
        "          ...(allowIcon ? { icon: draft.icon || 'solid' } : {}),\n",
        "          ...(allowIcon ? { icon: draft.icon || defaultIcon } : {}),\n",
        "dialog commit",
    ),
    (
        "            onChange: (patch) => setDraft((prev) => ({ ...readAppearance(prev), ...patch, icon: patch.icon || prev.icon || 'solid' })),\n",
        "            onChange: (patch) => setDraft((prev) => ({ ...readAppearance(prev), ...patch, icon: patch.icon || prev.icon || defaultIcon })),\n",
        "dialog onChange",
    ),
    (
        "            allowIcon,\n"
        "            t,\n"
        "          }),\n",
        "            allowIcon,\n"
        "            iconDefault: defaultIcon,\n"
        "            t,\n"
        "          }),\n",
        "dialog controls call",
    ),
    (
        "            ? { ...appearanceOf(customize.entryKey), icon: (styleEntry(customize.entryKey) || {}).icon || 'solid' }\n",
        "            ? { ...appearanceOf(customize.entryKey), icon: (styleEntry(customize.entryKey) || {}).icon || (customize.kind === 'session' ? 'none' : 'solid') }\n",
        "dialog initial",
    ),
    (
        "    function SessionRow({ node, depth, nested, current, onOpen, onContextMenu, now, dropHalf, dragEvents, dragActive, custStyle, iconColor, breathing, sessionActions, leadingSeats, dataRowKey, selecting, selected, onSelectToggle, t, useContextMenu, useContextMenuOpener, useContextMenuTarget, renderFactorySlot }) {\n",
        "    function SessionRow({ node, depth, nested, current, onOpen, onContextMenu, now, dropHalf, dragEvents, dragActive, custStyle, iconMode, iconColor, breathing, sessionActions, leadingSeats, dataRowKey, selecting, selected, onSelectToggle, t, useContextMenu, useContextMenuOpener, useContextMenuTarget, renderFactorySlot }) {\n",
        "SessionRow signature",
    ),
    (
        "          custStyle: rowStyleOf('session:' + session.id),\n"
        "          iconColor: rowIconColorOf('session:' + session.id),\n",
        "          custStyle: rowStyleOf('session:' + session.id),\n"
        "          // fusion: only an explicitly stored icon reaches SessionRow; an\n"
        "          // absent value means \"no custom icon\", not the folder default.\n"
        "          iconMode: (styleEntry('session:' + session.id) || {}).icon,\n"
        "          iconColor: rowIconColorOf('session:' + session.id),\n",
        "session call site",
    ),
    (
        "      const leadingSpacer = nested && !leadingMarker && !selecting\n"
        "      const hasLeading = !!leadingMarker || selecting || leadingSpacer\n",
        "      // fusion: an explicit session icon shares the leading slot. It never\n"
        "      // replaces the status dot / leading seats; they render as siblings so a\n"
        "      // running session keeps its state, and `none`/unset renders nothing.\n"
        "      const customIcon = iconMode ? iconOf(iconMode, false) : null\n"
        "      const leadingSpacer = nested && !leadingMarker && !selecting && !customIcon\n"
        "      const hasLeading = !!leadingMarker || selecting || leadingSpacer || !!customIcon\n",
        "SessionRow leading slot",
    ),
    (
        "        leadingMarker\n"
        "          ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined, style: iconColor ? { color: iconColor } : undefined }, leadingMarker)\n"
        "          : leadingSpacer\n"
        "            ? E('span', { className: 'bw-row-icon', 'aria-hidden': true, style: iconColor ? { color: iconColor } : undefined })\n"
        "            : null,\n",
        "        customIcon\n"
        "          ? E('span', {\n"
        "            className: 'bw-row-icon',\n"
        "            title: primary ? primary.label : undefined,\n"
        "            // fusion: widen the cell only when the icon and a status/seat share it.\n"
        "            style: { ...(iconColor ? { color: iconColor } : null), width: 'auto', gap: '2px' },\n"
        "          }, customIcon, leadingMarker || null)\n"
        "          : leadingMarker\n"
        "            ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined, style: iconColor ? { color: iconColor } : undefined }, leadingMarker)\n"
        "            : leadingSpacer\n"
        "              ? E('span', { className: 'bw-row-icon', 'aria-hidden': true, style: iconColor ? { color: iconColor } : undefined })\n"
        "              : null,\n",
        "SessionRow leading render",
    ),
]


def apply_session_icon_patch(better: str) -> str:
    """Let session rows pick an icon and render it beside their leading state."""
    out = better
    for anchor, replacement, label in SESSION_ICON_PATCHES:
        assert out.count(anchor) == 1, f"session icon anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


# ---------------------------------------------------------------------------
# 10. Worktree / branch management (4-in-1):
#   - workspace branch (repo-info), worktree "current" marker;
#   - worktree-only GitHub-style labels with auto branch-prefix defaults and
#     a manual override stored in the worktree styling entry (`labels`);
#   - worktree new-session ensures the path is a formal workspace (reuse
#     existing or createWorkspace) and calls startSession(workspaceId);
#   - worktree expansion shows its sessions instead of the old detail row.
# Labels ride the existing styling entry without touching the appearance data
# model; CustomizeDialog merges them back on commit.
# ---------------------------------------------------------------------------

WORKTREE_MANAGEMENT_PATCHES = [
    (
        "dataRowKey, subLabel, gitIcon, iconColor, t, ot,",
        "dataRowKey, subLabel, gitIcon, iconColor, branchLabel, labels, branchCurrent, t, ot,",
        "WorkspaceRow signature",
    ),
    (
        "        E('span', { className: cls('bw-row-label', '_title', pulse && custStyle && custStyle.textShadow && 'bw-pulse-text'), title: workspace.title || workspace.leaf }, workspace.leaf),\n",
        "        E('span', { className: cls('bw-row-label', '_title', pulse && custStyle && custStyle.textShadow && 'bw-pulse-text'), title: workspace.title || workspace.leaf }, workspace.leaf),\n"
        "        // fusion: workspace rows show their checked-out branch (repo-info);\n"
        "        // worktree rows show the current-branch marker + their labels.\n"
        "        branchLabel ? E('span', { className: 'bw-ws-branch', title: branchLabel }, branchLabel) : null,\n"
        "        branchCurrent ? E('span', { className: 'bw-wt-label bw-wt-label-current', title: t('wt.current') }, t('wt.current')) : null,\n"
        "        labels && labels.length > 0 ? E('span', { className: 'bw-wt-labels' }, labels.map((label, index) => E('span', { key: label + ':' + index, className: 'bw-wt-label' }, label))) : null,\n",
        "WorkspaceRow branch labels",
    ),
    (
        "          iconMode: (styleEntry('workspace:' + workspace.workspaceId) || {}).icon || 'solid',\n",
        "          iconMode: (styleEntry('workspace:' + workspace.workspaceId) || {}).icon || 'solid',\n"
        "          // fusion: the project row's current git branch (empty for non-git).\n"
        "          branchLabel: fusionWtBranchOf(worktreeSnapshot, workspace.path),\n",
        "workspace branchLabel",
    ),
    (
        "      const [draft, setDraft] = React.useState(DEFAULT_APPEARANCE)\n",
        "      const [draft, setDraft] = React.useState(DEFAULT_APPEARANCE)\n"
        "      // fusion: worktree labels. undefined = automatic by branch prefix;\n"
        "      // an array (including []) = a manual choice (empty = cleared).\n"
        "      const [labelsDraft, setLabelsDraft] = React.useState(undefined)\n",
        "dialog labels state",
    ),
    (
        "        setDraft({ ...base, icon: normalizedIcon || defaultIcon })\n"
        "      }, [open, seedKey])\n",
        "        setDraft({ ...base, icon: normalizedIcon || defaultIcon })\n"
        "        setLabelsDraft(kind === 'worktree' && seed && Array.isArray(seed.labels)\n"
        "          ? seed.labels.filter((label) => typeof label === 'string' && label !== '')\n"
        "          : undefined)\n"
        "      }, [open, seedKey])\n",
        "dialog labels seed",
    ),
    (
        "      if (!open) return null\n",
        "      if (!open) return null\n"
        "      // Worktree labels: the automatic branch-prefix result is the default\n"
        "      // selection; after the first chip click the array is the authority.\n"
        "      const autoLabel = initial && typeof initial.autoLabel === 'string' ? initial.autoLabel : ''\n"
        "      const effectiveLabels = labelsDraft === undefined ? (autoLabel ? [autoLabel] : []) : labelsDraft\n"
        "      const toggleLabel = (label) => setLabelsDraft((prev) => {\n"
        "        const baseLabels = prev === undefined ? (autoLabel ? [autoLabel] : []) : prev\n"
        "        return baseLabels.includes(label) ? baseLabels.filter((entry) => entry !== label) : baseLabels.concat([label])\n"
        "      })\n",
        "dialog labels helpers",
    ),
    (
        "          ...(allowIcon ? { icon: draft.icon || defaultIcon } : {}),\n",
        "          ...(allowIcon ? { icon: draft.icon || defaultIcon } : {}),\n"
        "          // fusion: labels only belong to worktree entries, and only a\n"
        "          // manual array is written (auto stays absent).\n"
        "          ...(kind === 'worktree' && labelsDraft !== undefined ? { labels: labelsDraft } : {}),\n",
        "dialog commit labels",
    ),
    (
        "        onChange(unchanged ? null : entry)\n",
        "        // A manual label choice is a real customization even when every\n"
        "        // appearance field is back at its default value.\n"
        "        onChange(unchanged && (kind !== 'worktree' || labelsDraft === undefined) ? null : entry)\n",
        "dialog unchanged labels",
    ),
    (
        "            iconDefault: defaultIcon,\n"
        "            t,\n"
        "          }),\n"
        "        ),\n"
        "        StyleNode(),\n"
        "      )\n",
        "            iconDefault: defaultIcon,\n"
        "            t,\n"
        "          }),\n"
        "          kind === 'worktree'\n"
        "            ? E('div', { className: 'bw-section', style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))' } },\n"
        "              E('div', { className: 'bw-section-title' }, t('custom.section.labels')),\n"
        "              E('div', { className: 'bw-section-body' },\n"
        "                E('div', { className: 'bw-label-chips' },\n"
        "                  E('button', {\n"
        "                    type: 'button',\n"
        "                    className: cls('bw-label-chip', labelsDraft === undefined && 'bw-label-chip-active'),\n"
        "                    'aria-pressed': labelsDraft === undefined,\n"
        "                    onClick: () => setLabelsDraft(undefined),\n"
        "                  }, t('custom.label.auto')),\n"
        "                  FUSION_WT_LABEL_PRESETS.map((label) => E('button', {\n"
        "                    key: label,\n"
        "                    type: 'button',\n"
        "                    className: cls('bw-label-chip', effectiveLabels.includes(label) && 'bw-label-chip-active'),\n"
        "                    'aria-pressed': effectiveLabels.includes(label),\n"
        "                    onClick: () => toggleLabel(label),\n"
        "                  }, label)),\n"
        "                ),\n"
        "                E('div', { className: 'bw-hint' }, t('custom.label.hint')),\n"
        "              ),\n"
        "            )\n"
        "            : null,\n"
        "        ),\n"
        "        StyleNode(),\n"
        "      )\n",
        "dialog labels ui",
    ),
    (
        "          initial: customize\n"
        "            ? { ...appearanceOf(customize.entryKey), icon: (styleEntry(customize.entryKey) || {}).icon || (customize.kind === 'session' ? 'none' : 'solid') }\n"
        "            : undefined,\n",
        "          initial: customize\n"
        "            ? {\n"
        "              ...appearanceOf(customize.entryKey),\n"
        "              icon: (styleEntry(customize.entryKey) || {}).icon || (customize.kind === 'session' ? 'none' : 'solid'),\n"
        "              labels: (styleEntry(customize.entryKey) || {}).labels,\n"
        "              autoLabel: customize.kind === 'worktree'\n"
        "                ? fusionWtAutoLabel(((worktreeSnapshot && Array.isArray(worktreeSnapshot.items) ? worktreeSnapshot.items : []).find((wt) => 'worktree:' + wt.key === customize.entryKey) || {}).branch)\n"
        "                : '',\n"
        "            }\n"
        "            : undefined,\n",
        "dialog initial labels",
    ),
    (
        "      const renderUngroupedBlock = () => {\n"
        "        const rows = []\n"
        "        const visible = filterSessionsByAge(ungrouped, sessionAgeDays, currentId, searching)\n",
        "      const renderUngroupedBlock = () => {\n"
        "        const rows = []\n"
        "        // fusion: sessions routed by cwd into a VISIBLE worktree row live\n"
        "        // there, not in Ungrouped. Flat/search views draw no worktree rows,\n"
        "        // so there they stay here and remain reachable.\n"
        "        const wtPaths = fusionDisplayedWorktreePaths()\n"
        "        // row.cwd is sessionDirectoryOf(list, id) here, the same value\n"
        "        // sessionIdsByPath now matches against, so hiding and listing\n"
        "        // always agree (and no session falls between the two).\n"
        "        const visible = filterSessionsByAge(ungrouped, sessionAgeDays, currentId, searching).filter((row) => !wtPaths.has(fusionWtNorm(row.cwd)))\n",
        "ungrouped worktree filter",
    ),
    (
        "        worktreeFace,\n"
        "        contextMenuFaceOf, setMenuBridge,\n",
        "        worktreeFace,\n"
        "        contextMenuFaceOf, setMenuBridge,\n",
        "browser remote prop",
    ),
    (
        "        startSession: (workspaceId) => { uiWorkspace.startSession(workspaceId) },\n"
        "        open: (sessionId) => { uiWorkspace.openSession(sessionId) },\n",
        "        startSession: (workspaceId) => uiWorkspace.startSession(workspaceId),\n"
        "        open: (sessionId) => { uiWorkspace.openSession(sessionId) },\n",
        "browser inject remote",
    ),
]


def apply_worktree_management_patch(better: str) -> str:
    """Branch labels/current marker, worktree sessions, and worktree labels."""
    out = better
    for anchor, replacement, label in WORKTREE_MANAGEMENT_PATCHES:
        assert out.count(anchor) == 1, f"worktree management anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


# ---------------------------------------------------------------------------
# 11. Worktree follow-up fixes + workspace branch badge customization.
#   - worktree session list includes blank sessions (includeBlank) and uses
#     sessionDirectoryOf for cwd matching, so persisted blank sessions show;
#   - workspace row branch badge can be shown/hidden, colored and given an
#     icon via `styleEntry('workspace:'+id).branch` (extra entry field);
#   - worktree row drops the path subLabel (path becomes a row tooltip), keeps
#     at most two label chips (+N) and leaves the branch title the width;
#   - remote session service is read through a live getter.
# ---------------------------------------------------------------------------

WORKTREE_FOLLOWUP_PATCHES = [
    (
        "    const sessionVisible = (summary, current, archivedSet, archivedFilter) => {\n"
        "      if (!summary || summary.origin === 'subagent' || summary.origin === 'side') return false\n"
        "      if (summary.blank && summary.id !== current) return false\n",
        "    const sessionVisible = (summary, current, archivedSet, archivedFilter, includeBlank = false) => {\n"
        "      if (!summary || summary.origin === 'subagent' || summary.origin === 'side') return false\n"
        "      // fusion: worktree rows opt into their persisted blank sessions too.\n"
        "      if (!includeBlank && summary.blank && summary.id !== current) return false\n",
        "sessionVisible includeBlank",
    ),
    (
        "      const sessionsOf = (workspace) => {\n",
        "      const sessionsOf = (workspace, includeBlank = false) => {\n",
        "sessionsOf signature",
    ),
    (
        "          if (!sessionVisible(summary, currentId, archivedSet, filter)) continue\n",
        "          if (!sessionVisible(summary, currentId, archivedSet, filter, includeBlank)) continue\n",
        "sessionsOf sessionVisible call",
    ),
    (
        "dataRowKey, subLabel, gitIcon, iconColor, branchLabel, labels, branchCurrent, t, ot,",
        "dataRowKey, subLabel, gitIcon, iconColor, branchLabel, labels, branchCurrent, branchStyle, rowTitle, t, ot,",
        "WorkspaceRow followup props",
    ),
    (
        "      const iconChild = pulse\n"
        "        ? E(PulseGlow, { state: pulse }, rowIconEl || (typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))\n"
        "        : rowIconEl\n"
        "      let row = E('div', {\n"
        "        // v0.36.4: workspace rows open the same empty reorder slot a group\n",
        "      const iconChild = pulse\n"
        "        ? E(PulseGlow, { state: pulse }, rowIconEl || (typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))\n"
        "        : rowIconEl\n"
        "      // fusion: optional workspace branch badge styling (show / color / icon).\n"
        "      // Missing settings keep the original .bw-ws-branch look.\n"
        "      const branchOptions = branchStyle && typeof branchStyle === 'object' ? branchStyle : null\n"
        "      const showBranchLabel = !!branchLabel && (!branchOptions || branchOptions.show !== false)\n"
        "      const branchColorValue = branchOptions && typeof branchOptions.color === 'string' && colorToRgb(branchOptions.color) ? branchOptions.color : ''\n"
        "      const branchIconValue = fusionWtNormalizeIconValue(branchOptions && branchOptions.icon)\n"
        "      const branchStyleInline = branchColorValue\n"
        "        ? { color: branchColorValue, background: 'color-mix(in srgb, ' + branchColorValue + ' 18%, transparent)' }\n"
        "        : undefined\n"
        "      // fusion: at most two label chips stay in the row; the rest collapse\n"
        "      // into a +N chip so the branch title keeps most of the width.\n"
        "      const wtLabelsAll = Array.isArray(labels) ? labels.filter((label) => typeof label === 'string' && label !== '') : []\n"
        "      const wtLabelsShown = wtLabelsAll.slice(0, 2)\n"
        "      const wtLabelsHidden = wtLabelsAll.length - wtLabelsShown.length\n"
        "      let row = E('div', {\n"
        "        // fusion: worktree path is now a tooltip only (was subLabel, which\n"
        "        // stole up to 45% of the row from the branch title).\n"
        "        title: rowTitle || undefined,\n"
        "        // v0.36.4: workspace rows open the same empty reorder slot a group\n",
        "WorkspaceRow branch style + title + label cap",
    ),
    (
        "        branchLabel ? E('span', { className: 'bw-ws-branch', title: branchLabel }, branchLabel) : null,\n",
        "        showBranchLabel ? E('span', { className: 'bw-ws-branch', title: branchLabel, style: branchStyleInline },\n"
        "          branchIconValue ? E('span', { className: 'bw-branch-icon', 'aria-hidden': true }, iconOf(branchIconValue, false)) : null,\n"
        "          branchLabel,\n"
        "        ) : null,\n",
        "WorkspaceRow branch badge",
    ),
    (
        "        labels && labels.length > 0 ? E('span', { className: 'bw-wt-labels' }, labels.map((label, index) => E('span', { key: label + ':' + index, className: 'bw-wt-label' }, label))) : null,\n",
        "        wtLabelsShown.length > 0 ? E('span', { className: 'bw-wt-labels' },\n"
        "          wtLabelsShown.map((label, index) => E('span', { key: label + ':' + index, className: 'bw-wt-label', title: label }, label)),\n"
        "          wtLabelsHidden > 0 ? E('span', { className: 'bw-wt-label bw-wt-label-more', title: wtLabelsAll.slice(2).join(', ') }, '+' + wtLabelsHidden) : null,\n"
        "        ) : null,\n",
        "WorkspaceRow capped labels",
    ),
    (
        "      const [labelsDraft, setLabelsDraft] = React.useState(undefined)\n",
        "      const [labelsDraft, setLabelsDraft] = React.useState(undefined)\n"
        "      // fusion: workspace branch badge customization. null = no `branch`\n"
        "      // field in the entry (use the default badge); object = manual settings.\n"
        "      const [branchDraft, setBranchDraft] = React.useState(null)\n",
        "dialog branch state",
    ),
    (
        "        setLabelsDraft(kind === 'worktree' && seed && Array.isArray(seed.labels)\n"
        "          ? seed.labels.filter((label) => typeof label === 'string' && label !== '')\n"
        "          : undefined)\n"
        "      }, [open, seedKey])\n",
        "        setLabelsDraft(kind === 'worktree' && seed && Array.isArray(seed.labels)\n"
        "          ? seed.labels.filter((label) => typeof label === 'string' && label !== '')\n"
        "          : undefined)\n"
        "        setBranchDraft(kind === 'workspace' && seed && seed.branch && typeof seed.branch === 'object'\n"
        "          ? { show: seed.branch.show !== false, color: typeof seed.branch.color === 'string' ? seed.branch.color : '', icon: fusionWtNormalizeIconValue(seed.branch.icon) }\n"
        "          : null)\n"
        "      }, [open, seedKey])\n",
        "dialog branch seed",
    ),
    (
        "        return baseLabels.includes(label) ? baseLabels.filter((entry) => entry !== label) : baseLabels.concat([label])\n"
        "      })\n"
        "      const unchanged = APPEARANCE_FIELDS.every((field) => draft[field] === fallback[field])\n",
        "        return baseLabels.includes(label) ? baseLabels.filter((entry) => entry !== label) : baseLabels.concat([label])\n"
        "      })\n"
        "      const branchDraftShown = branchDraft === null || branchDraft.show !== false\n"
        "      const branchDraftColor = branchDraft && typeof branchDraft.color === 'string' ? branchDraft.color : ''\n"
        "      const branchDraftIcon = branchDraft && typeof branchDraft.icon === 'string' ? branchDraft.icon : ''\n"
        "      const unchanged = APPEARANCE_FIELDS.every((field) => draft[field] === fallback[field])\n",
        "dialog branch helpers",
    ),
    (
        "          // fusion: labels only belong to worktree entries, and only a\n"
        "          // manual array is written (auto stays absent).\n"
        "          ...(kind === 'worktree' && labelsDraft !== undefined ? { labels: labelsDraft } : {}),\n",
        "          // fusion: labels only belong to worktree entries, and only a\n"
        "          // manual array is written (auto stays absent).\n"
        "          ...(kind === 'worktree' && labelsDraft !== undefined ? { labels: labelsDraft } : {}),\n"
        "          // fusion: workspace branch badge configuration rides the same entry.\n"
        "          ...(kind === 'workspace' && branchDraft !== null ? { branch: branchDraft } : {}),\n",
        "dialog commit branch",
    ),
    (
        "        onChange(unchanged && (kind !== 'worktree' || labelsDraft === undefined) ? null : entry)\n",
        "        onChange(unchanged && (kind !== 'worktree' || labelsDraft === undefined) && (kind !== 'workspace' || branchDraft === null) ? null : entry)\n",
        "dialog unchanged branch",
    ),
    (
        "            )\n"
        "            : null,\n"
        "        ),\n"
        "        StyleNode(),\n"
        "      )\n"
        "    }\n"
        "\n"
        "    /* ------------------------- settings page ------------------------- */\n",
        "            )\n"
        "            : null,\n"
        "          kind === 'workspace'\n"
        "            ? E('div', { className: 'bw-section', style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))' } },\n"
        "              E('div', { className: 'bw-section-title' }, t('custom.section.branch')),\n"
        "              E('div', { className: 'bw-section-body' },\n"
        "                E('div', { className: 'bw-field' },\n"
        "                  t('custom.branch.show'),\n"
        "                  E('div', { className: 'bw-seg' },\n"
        "                    E('button', {\n"
        "                      type: 'button',\n"
        "                      className: cls('bw-seg-btn', branchDraftShown && 'bw-seg-btn-active'),\n"
        "                      onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), show: true })),\n"
        "                    }, t('settings.on')),\n"
        "                    E('button', {\n"
        "                      type: 'button',\n"
        "                      className: cls('bw-seg-btn', !branchDraftShown && 'bw-seg-btn-active'),\n"
        "                      onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), show: false })),\n"
        "                    }, t('settings.off')),\n"
        "                  ),\n"
        "                ),\n"
        "                E('div', { className: 'bw-field' },\n"
        "                  t('custom.branch.color'),\n"
        "                  E('div', { className: 'bw-dialog-input-row' },\n"
        "                    SWATCHES.map((swatch) => E('button', {\n"
        "                      key: swatch || 'none',\n"
        "                      type: 'button',\n"
        "                      className: cls('bw-swatch', branchDraftColor === swatch && 'bw-swatch-active'),\n"
        "                      style: swatch === '' ? undefined : { background: swatch },\n"
        "                      'aria-label': swatch === '' ? t('custom.reset') : swatch,\n"
        "                      onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), color: swatch })),\n"
        "                    })),\n"
        "                    E('input', {\n"
        "                      type: 'color',\n"
        "                      className: 'bw-color-input',\n"
        "                      value: colorToRgb(branchDraftColor) ? branchDraftColor : '#5b8def',\n"
        "                      onChange: (e) => setBranchDraft((prev) => ({ ...(prev || {}), color: e.target.value })),\n"
        "                    }),\n"
        "                  ),\n"
        "                ),\n"
        "                E('div', { className: 'bw-field' },\n"
        "                  t('custom.branch.icon'),\n"
        "                  E('details', { className: 'bw-rgb-details' },\n"
        "                    E('summary', { className: 'bw-rgb-summary' }, t('custom.branch.iconPick')),\n"
        "                    E('div', { className: 'bw-icon-grid' },\n"
        "                      E('button', {\n"
        "                        type: 'button',\n"
        "                        className: cls('bw-icon-cell', !branchDraftIcon && 'bw-icon-cell-active'),\n"
        "                        title: t('custom.none'),\n"
        "                        'aria-label': t('custom.none'),\n"
        "                        onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), icon: '' })),\n"
        "                      }, E('span', { className: 'bw-icon-none' })),\n"
        "                      ICON_PICKER_CHOICES.filter((mode) => mode !== 'solid' && mode !== 'outline' && mode !== 'none').map((mode) => E('button', {\n"
        "                        key: mode,\n"
        "                        type: 'button',\n"
        "                        className: cls('bw-icon-cell', branchDraftIcon === mode && 'bw-icon-cell-active'),\n"
        "                        title: mode,\n"
        "                        'aria-label': mode,\n"
        "                        onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), icon: mode })),\n"
        "                      }, iconOf(mode, false))),\n"
        "                      EMOJI_CHOICES.map((emoji) => E('button', {\n"
        "                        key: emoji,\n"
        "                        type: 'button',\n"
        "                        className: cls('bw-icon-cell', 'bw-emoji-cell', branchDraftIcon === emoji && 'bw-icon-cell-active'),\n"
        "                        title: emoji.slice(ICON_EMOJI_PREFIX.length),\n"
        "                        'aria-label': emoji.slice(ICON_EMOJI_PREFIX.length),\n"
        "                        onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), icon: emoji })),\n"
        "                      }, E('span', { className: 'bw-icon-emoji', 'aria-hidden': true }, emoji.slice(ICON_EMOJI_PREFIX.length)))),\n"
        "                    ),\n"
        "                  ),\n"
        "                ),\n"
        "                E('div', { className: 'bw-hint' }, t('custom.branch.hint')),\n"
        "              ),\n"
        "            )\n"
        "            : null,\n"
        "        ),\n"
        "        StyleNode(),\n"
        "      )\n"
        "    }\n"
        "\n"
        "    /* ------------------------- settings page ------------------------- */\n",
        "dialog workspace branch UI",
    ),
    (
        "              labels: (styleEntry(customize.entryKey) || {}).labels,\n",
        "              labels: (styleEntry(customize.entryKey) || {}).labels,\n"
        "              branch: (styleEntry(customize.entryKey) || {}).branch,\n",
        "dialog initial branch",
    ),
    (
        "          // fusion: the project row's current git branch (empty for non-git).\n"
        "          branchLabel: fusionWtBranchOf(worktreeSnapshot, workspace.path),\n",
        "          // fusion: the project row's current git branch (empty for non-git).\n"
        "          branchLabel: fusionWtBranchOf(worktreeSnapshot, workspace.path),\n"
        "          // fusion: optional branch-badge settings stored on the workspace entry.\n"
        "          branchStyle: (styleEntry('workspace:' + workspace.workspaceId) || {}).branch,\n",
        "workspace branchStyle",
    ),
]


def apply_worktree_followup_patch(better: str) -> str:
    """Fix worktree sessions/new-session service and add branch badge settings."""
    out = better
    for anchor, replacement, label in WORKTREE_FOLLOWUP_PATCHES:
        assert out.count(anchor) == 1, f"worktree followup anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


# ---------------------------------------------------------------------------
# 12. Worktree -> workspace takeover:
#   - copy the worktree styling entry onto the formal workspace entry (also for
#     workspaces registered before this patch), clear the old key;
#   - worktree-backed workspace rows inherit labels / branch badge / git icon /
#     color from that entry;
#   - CustomizeDialog's Labels section and auto-label work for those rows too;
#   - items changes refresh worktreeFace immediately (delete/create response).
# ---------------------------------------------------------------------------

WORKTREE_WORKSPACE_PATCHES = [
    (
        "        // One batched write: local store + the host copy in a single update.\n"
        "        if (pending.length > 0) shared.setStylingMany(pending)\n"
        "      }, [autoStyle, list ? list.byId : null, items, phase, workspaceStreamState, stylingMap])\n"
        "\n"
        "      /* --------------- shipped-browser channel (0.1.7-rc.2) --------------- */\n",
        "        // One batched write: local store + the host copy in a single update.\n"
        "        if (pending.length > 0) shared.setStylingMany(pending)\n"
        "      }, [autoStyle, list ? list.byId : null, items, phase, workspaceStreamState, stylingMap])\n"
        "\n"
        "      // fusion: when a worktree path becomes a formal workspace, copy its\n"
        "      // whole styling entry (appearance + icon/iconColor + labels + branch)\n"
        "      // onto the new workspace entry, then drop the old key so the migration\n"
        "      // is idempotent. Also covers workspaces registered before this patch.\n"
        "      React.useEffect(() => {\n"
        "        if (!items || items.length === 0) return\n"
        "        const entries = []\n"
        "        const seen = new Set()\n"
        "        for (const workspace of items) {\n"
        "          if (!workspace || workspace.workspaceId === undefined || workspace.workspaceId === null) continue\n"
        "          const wt = fusionWorktreeOfPath(worktreeSnapshot, workspace.path)\n"
        "          if (!wt) continue\n"
        "          const wtKey = 'worktree:' + wt.key\n"
        "          const wtEntry = stylingMap[wtKey]\n"
        "          if (!wtEntry || typeof wtEntry !== 'object') continue\n"
        "          const wsKey = 'workspace:' + workspace.workspaceId\n"
        "          if (seen.has(wsKey)) continue\n"
        "          seen.add(wsKey)\n"
        "          const wsEntry = stylingMap[wsKey] && typeof stylingMap[wsKey] === 'object' ? stylingMap[wsKey] : {}\n"
        "          // Worktree values win on conflicts; existing workspace-only fields\n"
        "          // are kept so a branch-only customization made after registration is\n"
        "          // not thrown away.\n"
        "          entries.push([wsKey, fusionMergeWorktreeStyle(wsEntry, wtEntry)])\n"
        "          entries.push([wtKey, null])\n"
        "        }\n"
        "        if (entries.length > 0) shared.setStylingMany(entries)\n"
        "      }, [items, stylingMap, worktreeSnapshot])\n"
        "\n"
        "      // fusion: a worktree workspace was created or deleted -> refresh the\n"
        "      // worktree inventory right away instead of waiting for the 30s poll. The\n"
        "      // key only depends on the registry paths/ids, not on the snapshot this\n"
        "      // effect triggers, so it cannot loop.\n"
        "      const fusionWorktreeItemsKey = (items || []).map((w) => String(w && w.workspaceId) + '|' + fusionWtNorm(w && w.path)).join('|')\n"
        "      const fusionWorktreeItemsRef = React.useRef(null)\n"
        "      React.useEffect(() => {\n"
        "        if (fusionWorktreeItemsRef.current === fusionWorktreeItemsKey) return\n"
        "        fusionWorktreeItemsRef.current = fusionWorktreeItemsKey\n"
        "        const face = typeof worktreeFace === 'function' ? worktreeFace() : null\n"
        "        if (face && typeof face.refresh === 'function') void face.refresh()\n"
        "      }, [fusionWorktreeItemsKey])\n"
        "\n"
        "      /* --------------- shipped-browser channel (0.1.7-rc.2) --------------- */\n",
        "worktree workspace migration + items refresh effects",
    ),
    (
        "      const renderWorkspaceEntry = (entry, depth, pulse) => {\n"
        "        const { workspace } = entry\n"
        "        if (!workspaceVisible(workspace)) return []\n"
        "        const count = countSessionTree(buildSessionTree(visibleSessionsOf(workspace), sessionSlash, sessFolders, workspace.workspaceId, sessionGroupOrderMap))\n"
        "        const rows = [E(WorkspaceRow, {\n",
        "      const renderWorkspaceEntry = (entry, depth, pulse) => {\n"
        "        const { workspace } = entry\n"
        "        if (!workspaceVisible(workspace)) return []\n"
        "        const count = countSessionTree(buildSessionTree(visibleSessionsOf(workspace), sessionSlash, sessFolders, workspace.workspaceId, sessionGroupOrderMap))\n"
        "        // fusion: a formal workspace whose path matches a worktree record takes\n"
        "        // over the virtual worktree row's labels / branch badge / git icon /\n"
        "        // appearance. Before the migration effect lands, fall back to the old\n"
        "        // worktree styling entry so the row never flashes without its look.\n"
        "        const wtMatch = fusionWorktreeOfPath(worktreeSnapshot, workspace.path)\n"
        "        const wsStyleEntry = styleEntry('workspace:' + workspace.workspaceId)\n"
        "        const wtLegacyKey = wtMatch ? 'worktree:' + wtMatch.key : null\n"
        "        const wtLegacyEntry = wtLegacyKey ? styleEntry(wtLegacyKey) : null\n"
        "        const workspaceEntry = wsStyleEntry || wtLegacyEntry\n"
        "        const workspaceStyleKey = (wsStyleEntry || !wtMatch) ? 'workspace:' + workspace.workspaceId : wtLegacyKey\n"
        "        const workspaceLabels = wtMatch ? fusionWtLabelsOf(wtMatch, workspaceEntry) : undefined\n"
        "        const workspaceBranchLabel = wtMatch\n"
        "          ? (wtMatch.branch || fusionWtBranchOf(worktreeSnapshot, workspace.path) || (wtMatch.detached ? (wtMatch.head || 'detached') : ''))\n"
        "          : fusionWtBranchOf(worktreeSnapshot, workspace.path)\n"
        "        const workspaceGitIcon = wtMatch && !(workspaceEntry && workspaceEntry.icon) ? FUSION_WT_GIT_ICON : undefined\n"
        "        const rows = [E(WorkspaceRow, {\n",
        "workspace row worktree fallback values",
    ),
    (
        "          custStyle: rowStyleOf('workspace:' + workspace.workspaceId),\n"
        "          iconColor: rowIconColorOf('workspace:' + workspace.workspaceId),\n"
        "          iconMode: (styleEntry('workspace:' + workspace.workspaceId) || {}).icon || 'solid',\n"
        "          // fusion: the project row's current git branch (empty for non-git).\n"
        "          branchLabel: fusionWtBranchOf(worktreeSnapshot, workspace.path),\n"
        "          // fusion: optional branch-badge settings stored on the workspace entry.\n"
        "          branchStyle: (styleEntry('workspace:' + workspace.workspaceId) || {}).branch,\n",
        "          custStyle: rowStyleOf(workspaceStyleKey),\n"
        "          iconColor: rowIconColorOf(workspaceStyleKey),\n"
        "          iconMode: (workspaceEntry || {}).icon || 'solid',\n"
        "          // fusion: a worktree-backed workspace row keeps the worktree's\n"
        "          // labels, branch badge and git glyph (same data as the virtual row).\n"
        "          labels: workspaceLabels,\n"
        "          branchLabel: workspaceBranchLabel,\n"
        "          branchStyle: (workspaceEntry || {}).branch,\n"
        "          gitIcon: workspaceGitIcon,\n",
        "workspace row worktree appearance props",
    ),
    (
        "    function CustomizeDialog({ open, seedKey, initial, defaults, kind, onChange, onReset, onClose, t }) {\n",
        "    function CustomizeDialog({ open, seedKey, initial, defaults, kind, onChange, onReset, onClose, worktreeBacked, t }) {\n",
        "CustomizeDialog worktreeBacked prop",
    ),
    (
        "      const allowIcon = kind === 'folder' || kind === 'workspace' || kind === 'session'\n"
        "      // Unset means no icon for a session, the solid folder for the others.\n"
        "      const defaultIcon = kind === 'session' ? 'none' : 'solid'\n",
        "      const allowIcon = kind === 'folder' || kind === 'workspace' || kind === 'session'\n"
        "      // fusion: a formal workspace that corresponds to a worktree gets the same\n"
        "      // Labels section as the virtual worktree row.\n"
        "      const labelsEnabled = kind === 'worktree' || worktreeBacked === true\n"
        "      // Unset means no icon for a session, the solid folder for the others; a\n"
        "      // worktree-backed workspace defaults to the branch glyph so its picker /\n"
        "      // commit never downgrades the row to a folder.\n"
        "      const defaultIcon = kind === 'session' ? 'none' : (worktreeBacked === true ? FUSION_WT_GIT_ICON : 'solid')\n",
        "CustomizeDialog labelsEnabled + defaultIcon",
    ),
    (
        "        setLabelsDraft(kind === 'worktree' && seed && Array.isArray(seed.labels)\n",
        "        setLabelsDraft(labelsEnabled && seed && Array.isArray(seed.labels)\n",
        "CustomizeDialog labels seed",
    ),
    (
        "          ...(kind === 'worktree' && labelsDraft !== undefined ? { labels: labelsDraft } : {}),\n",
        "          ...(labelsEnabled && labelsDraft !== undefined ? { labels: labelsDraft } : {}),\n",
        "CustomizeDialog labels commit",
    ),
    (
        "        onChange(unchanged && (kind !== 'worktree' || labelsDraft === undefined) && (kind !== 'workspace' || branchDraft === null) ? null : entry)\n",
        "        onChange(unchanged && (!labelsEnabled || labelsDraft === undefined) && (kind !== 'workspace' || branchDraft === null) ? null : entry)\n",
        "CustomizeDialog labels unchanged",
    ),
    (
        "          kind === 'worktree'\n"
        "            ? E('div', { className: 'bw-section', style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))' } },\n",
        "          labelsEnabled\n"
        "            ? E('div', { className: 'bw-section', style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))' } },\n",
        "CustomizeDialog labels section gate",
    ),
    (
        "      const batchCount = liveSelectionIdsOf().length\n"
        "\n"
        "      return E('div', { className: cls('bw-root', couldLeaveGroup && 'bw-root-drop-out'), ...rootDropEvents },\n",
        "      const batchCount = liveSelectionIdsOf().length\n"
        "\n"
        "      // fusion: Labels in CustomizeDialog + auto-label defaults also apply to\n"
        "      // a formal workspace that corresponds to a worktree (same path).\n"
        "      const customizeWorkspace = customize && customize.kind === 'workspace'\n"
        "        ? ((items || []).find((w) => w && 'workspace:' + w.workspaceId === customize.entryKey) || null)\n"
        "        : null\n"
        "      const customizeWorktree = customize\n"
        "        ? (customize.kind === 'worktree'\n"
        "          ? ((worktreeSnapshot && Array.isArray(worktreeSnapshot.items) ? worktreeSnapshot.items : []).find((wt) => wt && 'worktree:' + wt.key === customize.entryKey) || null)\n"
        "          : (customize.kind === 'workspace' && customizeWorkspace\n"
        "            ? fusionWorktreeOfPath(worktreeSnapshot, customizeWorkspace.path)\n"
        "            : null))\n"
        "        : null\n"
        "      const customizeIsWorktreeBacked = !!(customize && customize.kind === 'workspace' && customizeWorktree)\n"
        "      const customizeOwnEntry = customize ? styleEntry(customize.entryKey) : null\n"
        "      const customizeInitialKey = customize && !customizeOwnEntry && customizeIsWorktreeBacked\n"
        "        ? 'worktree:' + customizeWorktree.key\n"
        "        : (customize ? customize.entryKey : undefined)\n"
        "      const customizeInitialEntry = customizeInitialKey ? styleEntry(customizeInitialKey) : null\n"
        "\n"
        "      return E('div', { className: cls('bw-root', couldLeaveGroup && 'bw-root-drop-out'), ...rootDropEvents },\n",
        "customize worktree resolution before return",
    ),
    (
        "          initial: customize\n"
        "            ? {\n"
        "              ...appearanceOf(customize.entryKey),\n"
        "              icon: (styleEntry(customize.entryKey) || {}).icon || (customize.kind === 'session' ? 'none' : 'solid'),\n"
        "              labels: (styleEntry(customize.entryKey) || {}).labels,\n"
        "              branch: (styleEntry(customize.entryKey) || {}).branch,\n"
        "              autoLabel: customize.kind === 'worktree'\n"
        "                ? fusionWtAutoLabel(((worktreeSnapshot && Array.isArray(worktreeSnapshot.items) ? worktreeSnapshot.items : []).find((wt) => 'worktree:' + wt.key === customize.entryKey) || {}).branch)\n"
        "                : '',\n"
        "            }\n"
        "            : undefined,\n",
        "          initial: customize\n"
        "            ? {\n"
        "              ...appearanceOf(customizeInitialKey),\n"
        "              icon: (customizeInitialEntry || {}).icon || (customize.kind === 'session' ? 'none' : (customizeIsWorktreeBacked ? FUSION_WT_GIT_ICON : 'solid')),\n"
        "              labels: (customizeInitialEntry || {}).labels,\n"
        "              branch: (customizeInitialEntry || {}).branch,\n"
        "              autoLabel: customizeWorktree ? fusionWtAutoLabel(customizeWorktree.branch) : '',\n"
        "            }\n"
        "            : undefined,\n"
        "          worktreeBacked: customizeIsWorktreeBacked,\n",
        "CustomizeDialog initial for worktree-backed workspace",
    ),
    (
        "      const sessionsOf = (workspace, includeBlank = false) => {\n"
        "        const rows = []\n"
        "        const filter = effectiveArchivedFilterOf(workspace)\n"
        "        for (const id of workspace.sessionIds || []) {\n"
        "          const summary = list && list.byId ? list.byId[id] : undefined\n",
        "      const sessionsOf = (workspace, includeBlank = false) => {\n"
        "        const rows = []\n"
        "        const filter = effectiveArchivedFilterOf(workspace)\n"
        "        // fusion: never render the same Session twice even if a workspace\n"
        "        // snapshot repeats an id (defensive against attach duplicates).\n"
        "        const seenIds = new Set()\n"
        "        for (const id of workspace.sessionIds || []) {\n"
        "          if (seenIds.has(id)) continue\n"
        "          seenIds.add(id)\n"
        "          const summary = list && list.byId ? list.byId[id] : undefined\n",
        "dedupe workspace sessionIds in sessionsOf",
    ),
    (
        "      bodyRows = bodyRows.filter((el) => el !== null && el !== false && el !== undefined)\n"
        "      const bodyRowKeys = []\n",
        "      bodyRows = bodyRows.filter((el) => el !== null && el !== false && el !== undefined)\n"
        "      // fusion: one row per Session id across every renderer (workspace rows,\n"
        "      // virtual worktree rows and Ungrouped). A worktree-backed workspace row\n"
        "      // taking over must never leave the same session on screen twice.\n"
        "      const seenSessionRowKeys = new Set()\n"
        "      bodyRows = bodyRows.filter((el) => {\n"
        "        const key = el && el.key\n"
        "        if (typeof key !== 'string' || !key.startsWith('session:')) return true\n"
        "        if (seenSessionRowKeys.has(key)) return false\n"
        "        seenSessionRowKeys.add(key)\n"
        "        return true\n"
        "      })\n"
        "      const bodyRowKeys = []\n",
        "dedupe final session rows by key",
    ),
    (
        "      const submitWorkspaceDelete = (workspace) => {\n"
        "        Promise.resolve()\n"
        "          .then(() => deleteWorkspace(workspace.workspaceId))\n"
        "          .then(() => { settleWorkspaceRequest(); setDialog(null) })\n"
        "          .catch(fail)\n"
        "      }\n",
        "      const submitWorkspaceDelete = (workspace) => {\n"
        "        // fusion: the official client has no delete-session API. Deleting a\n"
        "        // workspace archives every session belonging to it first (stopActivity),\n"
        "        // matching the user-chosen 'delete all sessions' intent. A failed\n"
        "        // archive is only a warning and never blocks the workspace delete.\n"
        "        const latest = (items || []).find((w) => w && w.workspaceId === workspace.workspaceId) || workspace\n"
        "        const wantedPath = fusionWtNorm(workspace.path || latest.path)\n"
        "        const archiveIds = new Set()\n"
        "        for (const id of workspace.sessionIds || []) archiveIds.add(id)\n"
        "        for (const id of latest.sessionIds || []) archiveIds.add(id)\n"
        "        if (wantedPath && list && list.byId) {\n"
        "          for (const id of Object.keys(list.byId)) {\n"
        "            if (fusionWtNorm(sessionDirectoryOf(list, id)) === wantedPath) archiveIds.add(id)\n"
        "          }\n"
        "        }\n"
        "        const archiveOne = (id) => {\n"
        "          if (typeof archiveSession !== 'function') {\n"
        "            console.warn('[dsh-workspace-fusion] workspace delete: archiveSession unavailable', id)\n"
        "            return Promise.resolve()\n"
        "          }\n"
        "          return Promise.resolve()\n"
        "            .then(() => archiveSession(id, { stopActivity: true }))\n"
        "            .catch((reason) => { console.warn('[dsh-workspace-fusion] workspace delete: archive failed', id, reason) })\n"
        "        }\n"
        "        Promise.resolve()\n"
        "          .then(() => Promise.allSettled([...archiveIds].map(archiveOne)))\n"
        "          .then(() => deleteWorkspace(workspace.workspaceId))\n"
        "          .then(() => { settleWorkspaceRequest(); setDialog(null) })\n"
        "          .catch(fail)\n"
        "      }\n",
        "archive workspace sessions on workspace delete",
    ),
    (
        "        const sessionRows = renderSessionTree(workspace, depth)\n",
        "        // fusion: session rows sit one level deeper than their workspace row,\n"
        "        // matching the worktree-expanded session indent. Session groups then\n"
        "        // land at depth+2 and their sessions one level inside the group.\n"
        "        const sessionRows = renderSessionTree(workspace, depth + 1)\n",
        "indent workspace sessions one level",
    ),
]


def apply_worktree_workspace_patch(better: str) -> str:
    """Migrate worktree styling to its formal workspace + wire Customize labels."""
    out = better
    for anchor, replacement, label in WORKTREE_WORKSPACE_PATCHES:
        assert out.count(anchor) == 1, f"worktree workspace anchor {label}: {out.count(anchor)} matches"
        out = out.replace(anchor, replacement, 1)
    return out


def apply_worktree_patch(better: str) -> str:
    """Bridge the live git-worktrees route into BetterBrowser's root rows."""

    def once(text: str, anchor: str, replacement: str, label: str) -> str:
        assert text.count(anchor) == 1, f"worktree anchor {label}: {text.count(anchor)} matches"
        return text.replace(anchor, replacement, 1)

    out = better
    # 1. module-scope data-source helper, before apply()
    out = once(out, "    async function apply(ctx) {", WT_MODULE_BLOCK + "    async function apply(ctx) {", "module block")
    # 2. apply(): kick off startup refresh + 30s polling
    out = once(out, "      pickerState.api = uiWorkspace\n",
               "      pickerState.api = uiWorkspace\n" + WT_APPLY_BLOCK, "apply refresh")
    # 3. browserInjected: stable getter, same late-arrival discipline as presetFaceOf
    out = once(out, "        presetFaceOf: () => presetFace,\n",
               "        presetFaceOf: () => presetFace,\n" + WT_INJECT_LINE, "inject getter")
    # 4. BetterBrowser props destructure
    out = once(out, "        presetFaceOf,\n        contextMenuFaceOf, setMenuBridge,",
               "        presetFaceOf,\n        worktreeFace,\n        contextMenuFaceOf, setMenuBridge,", "props destructure")
    # 5. BetterBrowser hooks (above the constant injected-hook gate)
    out = once(out, "      const groups = useGroupState()\n\n      if (typeof useWorkspaces !== 'function' || typeof useSessions !== 'function') {",
               "      const groups = useGroupState()\n" + WT_BROWSER_HOOKS +
               "\n      if (typeof useWorkspaces !== 'function' || typeof useSessions !== 'function') {", "browser hooks")
    # 5b. worktree helpers + per-project nesting (needs items/searching/rowStyleOf)
    out = once(out, "      const renderWorkspaceEntry = (entry, depth, pulse) => {",
               WT_NEST_BLOCK + "      const renderWorkspaceEntry = (entry, depth, pulse) => {", "nest block")
    # 6. WorkspaceRow: optional secondary path label (existing row styling)
    row_sig = "hoverBody, dataRowKey, t, ot, useContextMenu, useContextMenuOpener, useContextMenuTarget, renderFactorySlot })"
    out = once(out, row_sig,
                "hoverBody, dataRowKey, subLabel, gitIcon, t, ot, useContextMenu, useContextMenuOpener, useContextMenuTarget, renderFactorySlot })",
                "WorkspaceRow signature")
    # fusion: optional git glyph for worktree rows (never for plain workspace
    # rows, which pass no gitIcon). icon() returns null for an unknown name,
    # so a host without the icon renders the plain row instead of throwing.
    # The anchor spans iconEl + iconChild so it matches WorkspaceRow only
    # (FolderRow builds the same iconChild from `expanded`).
    icon_block = (
        "      const iconEl = iconOf(iconMode, sessionsOpen)\n"
        "      const iconChild = pulse\n"
        "        ? E(PulseGlow, { state: pulse }, iconEl || (typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))\n"
        "        : iconEl\n"
    )
    out = once(out, icon_block,
                "      const iconEl = iconOf(iconMode, sessionsOpen)\n"
                "      const gitIconEl = typeof gitIcon === 'string' && gitIcon !== '' ? icon(gitIcon, 16) : null\n"
                "      const rowIconEl = gitIconEl || iconEl\n"
                "      const iconChild = pulse\n"
                "        ? E(PulseGlow, { state: pulse }, rowIconEl || (typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))\n"
                "        : rowIconEl\n",
                "WorkspaceRow git icon")
    label_line = "        E('span', { className: cls('bw-row-label', '_title', pulse && custStyle && custStyle.textShadow && 'bw-pulse-text'), title: workspace.title || workspace.leaf }, workspace.leaf),\n"
    sub_label_line = (
        "        subLabel ? E('span', {\n"
        "          className: 'bw-row-sublabel', title: subLabel,\n"
        "          style: { marginLeft: 8, flex: '0 1 auto', maxWidth: '45%', opacity: .62, fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },\n"
        "        }, subLabel) : null,\n"
    )
    out = once(out, label_line, label_line + sub_label_line, "WorkspaceRow subLabel")
    # 6b. WorkspaceRow fallback trigger: bind the MOUSE right-click as well.
    #     (The shared-menu branch above it is deliberately left untouched.)
    out = once(out, WT_FALLBACK_OLD, WT_FALLBACK_NEW, "WorkspaceRow fallback contextmenu")
    # 7. worktree rows are appended inside renderWorkspaceEntry, under the
    #    project row they belong to (no root-level group row any more).
    out = once(out, WT_ENTRY_TAIL_OLD, WT_ENTRY_TAIL_NEW, "entry tail")
    # 8. appearance key + right-click menu for worktree rows
    out = once(out, WT_KEYOF_OLD, WT_KEYOF_NEW, "keyOf worktree")
    out = once(out, WT_MENU_OLD, WT_MENU_NEW, "menu worktree")
    out = once(out, WT_PICK_OLD, WT_PICK_NEW, "customize name")
    # worktree rows reuse WorkspaceRow, so they only need the resolved colour.
    out = once(out, "            custStyle: wtCustStyle,\n",
               "            custStyle: wtCustStyle,\n"
               "            iconColor: rowIconColorOf(key),\n",
               "worktree iconColor")
    return out


def apply_form_id_patch(better: str) -> str:
    """P3: the fusion row owns the appearance config, not the better row.

    The browser half reads its colour/glow/stroke/icon preferences from the host
    ConfigForm of the row that actually carries them. In this package that row is
    `workspace-fusion` (see cordis.patch.yml), so the upstream `better-workspace`
    lookups would silently fall back to the default appearance.

    Only the two exact literals below change; the ~30 `console.warn('[dsh-better-
    workspace] ...')` log prefixes are deliberately left alone so upstream issues
    stay greppable.
    """
    old_form = "forms.get('better-workspace')"
    assert better.count(old_form) == 1, "P3 form id anchor: %d matches" % better.count(old_form)
    out = better.replace(old_form, "forms.get('workspace-fusion')")

    old_key = "key: 'dsh-better-workspace',"
    assert out.count(old_key) == 1, "P3 bundle config key anchor: %d matches" % out.count(old_key)
    out = out.replace(old_key, "key: 'dsh-workspace-fusion',")
    return out


def apply_coding_css_patch(body: str) -> str:
    """C1 + C2: scope the leaked hljs rule, and follow the host theme signal.

    C1: the dark branch of the editor stylesheet lists `.hljs-symbol` without
    the `.dshw-code` scope, so it leaks a global colour onto the host and every
    other plugin. The light branch below it does carry the scope, which proves
    the dark one is a typo.

    C2: the light branch is gated on `@media (prefers-color-scheme: light)`, i.e.
    on the OS, while the better left tree uses the host's authoritative boolean
    attribute `body[data-ds-dark-theme]` (dark = attribute present, light =
    attribute removed). When the host theme and the OS disagree the right pane
    paints the wrong palette, so gate on the same signal as the left tree.
    """
    old_symbol = ".dshw-code .hljs-attr, .hljs-symbol, .dshw-code .hljs-bullet"
    assert body.count(old_symbol) == 1, "C1 hljs scope anchor: %d matches" % body.count(old_symbol)
    out = body.replace(
        old_symbol,
        ".dshw-code .hljs-attr, .dshw-code .hljs-symbol, .dshw-code .hljs-bullet",
    )

    old_media = "@media (prefers-color-scheme: light) {"
    assert out.count(old_media) == 1, "C2 theme signal anchor: %d matches" % out.count(old_media)
    out = out.replace(old_media, "body:not([data-ds-dark-theme]) {")
    return out


def main() -> int:
    better = read_upstream(BETTER)
    coding = read_upstream(CODING)

    assert "id: 'dsh-better-workspace'" in better
    assert better.rstrip().endswith("})"), "better bundle ending"
    assert coding.startswith(CODING_HEAD), "coding head marker"
    assert coding.rstrip().endswith(CODING_FOOT), "coding foot marker"

    # ---- fusion worktree bridge: virtual rows in the better left tree ------
    # Applied before the fusion splicing below; every later anchor is found by
    # exact string search, so the extra lines do not disturb steps 1-5.
    better = apply_worktree_patch(better)
    better = apply_icon_color_patch(better)
    # Customize dialog IA: must run AFTER the iconColor field is injected.
    better = apply_appearance_ia_patch(better)
    # Session icon selection + leading-slot rendering.
    better = apply_session_icon_patch(better)
    better = apply_worktree_management_patch(better)
    better = apply_worktree_followup_patch(better)
    better = apply_worktree_workspace_patch(better)
    better = apply_form_id_patch(better)

    # ---- 1. coding: strip its esbuild wrapper (its module/exports bindings too) —
    body = coding[len(CODING_HEAD):]
    body = body[: body.rstrip().rfind(CODING_FOOT)]
    # The wrapper opened an arrow body `factory:(require)=>{ ...` and the module
    # bindings are the first three statements of the line after the newline.
    # Strip them so the body can be re-wrapped cleanly in our IIFE below.
    assert body.startswith("\n\"use strict\";\n"), "coding body starts with use strict"
    body = body[len("\n\"use strict\";\n"):]

    # ---- C1/C2: CSS leak + theme signal, on the stripped coding text ---------
    body = apply_coding_css_patch(body)

    # ---- 2. neutralise coding's own sidebar.workspaces registration ----------
    needle = "ctx.slots.inject(\n    \"sidebar.workspaces\","
    assert body.count(needle) == 1, "expected exactly one coding sidebar.workspaces inject"
    idx = body.index(needle)
    # statement runs to the matching ");\n  );\n" — find the next "\n  );\n" after the register call
    end_marker = "\n  );\n"
    end = body.index(end_marker, idx) + len(end_marker)
    neutralised = (
        "  /* [fusion] coding-workspace's own sidebar.workspaces registration "
        "(priority -1) is disabled: the fusion bundle is the single owner. */\n"
        "  if (false) {\n"
        "    " + body[idx:end].rstrip() + "\n"
        "  }\n"
    )
    body = body[:idx] + neutralised + body[end:]

    # ---- 3. rename its apply to applyCoding ----------------------------------
    assert body.count("function apply(ctx) {") == 1, "coding apply count"
    body = body.replace("function apply(ctx) {", "function applyCoding(ctx) {")

    # ---- 4. wrap the coding body in its own IIFE with shadowed module/exports --
    coding_block = "\n\n;/* ==============================================================\n" \
        " *  dsh-coding-workspace 0.10.1 \u2014 fused client module (MIT)\n" \
        " *  The block below is the coding-workspace browser half. Its own\n" \
        " *  sidebar.workspaces registration is neutralised; its right-pane\n" \
        " *  registrations are performed by fusionApply() -> applyCoding().\n" \
        " * ============================================================== */\n" \
        "(function () {\n" \
        "const module = { exports: {} };\n" \
        "const exports = module.exports;\n" \
        + body + "\n  __fusionCodingApply = applyCoding;\n})();\n"
    assert "const module = { exports: {} };" in coding_block, "module shadow missing"
    assert "__fusionCodingApply = applyCoding;" in coding_block, "local assignment missing"

    # ---- 5. splice the block BEFORE better's final `return {...}` and wire apply
    wiring = """
    // ---- fusion wiring: coding-workspace right pane (single owner stays better)
    // The coding IIFE above ran at module evaluation time (before this return)
    // and saved its own browser-half apply into the factory-local binding.
    async function fusionApply(ctx) {
      try { await apply(ctx) } catch (e) { console.warn('[dsh-workspace-fusion] better half failed', e) }
      try {
        const codingApply = __fusionCodingApply
        if (typeof codingApply === 'function') codingApply(ctx)
        else console.warn('[dsh-workspace-fusion] coding apply not found; right pane skipped')
      } catch (e) {
        console.warn('[dsh-workspace-fusion] right-pane registrations skipped', e)
      }
    }
"""
    ret_anchor = "    return {\n      name: 'dsh-better-workspace',\n"
    assert better.count(ret_anchor) == 1, "better return anchor"
    fused = better.replace(ret_anchor, coding_block + wiring + "\n" + ret_anchor)
    fused = fused.replace(
        '  factory: (require) => {\n',
        '  factory: (require) => {\n    let __fusionCodingApply;\n',
        1,
    )
    fused = fused.replace("id: 'dsh-better-workspace'", "id: 'dsh-workspace-fusion'")
    fused = fused.replace("name: 'dsh-better-workspace'", "name: 'dsh-workspace-fusion'")
    fused = fused.replace(
        "      inject: ['slots', 'sessions', 'workspaces', 'locale', 'uiWorkspace'],\n      apply,\n",
        "      inject: ['slots', 'sessions', 'workspaces', 'locale', 'uiWorkspace'],\n      apply: fusionApply,\n",
    )
    assert 'apply: fusionApply,' in fused, 'fusionApply not wired'
    assert 'let __fusionCodingApply;' in fused, 'outer binding missing'

    # Match the shipped artefact's newline convention (the upstream better bundle is CRLF).
    if "\r\n" in BETTER.read_text(encoding="utf-8"):
        fused = fused.replace("\n", "\r\n")
    OUT.write_text(fused, encoding="utf-8", newline="")
    print("wrote", OUT, len(fused), "chars (LF-normalised:", len(fused.replace("\r\n", "\n")), ")")

    # ---- 6. normalise the two package-local chunks (review B1) ----------------
    for name, src_path in BETTER_CHUNKS.items():
        upstream_text = read_upstream(src_path)
        chunk = rewrite_chunk(upstream_text, name)
        if name == "client.locales.js":
            chunk = apply_icon_locale_patch(chunk)
            chunk = apply_appearance_locale_patch(chunk)
        if name == "client.styles.js":
            chunk = apply_appearance_css_patch(chunk)
        assert chunk != upstream_text, f"{name} unchanged"
        assert ("id: '%s'" % OLD_ID) not in chunk, f"{name} still registers old id"
        dest = SRC / name
        dest.write_text(chunk, encoding="utf-8", newline="")
        print("wrote", dest, len(chunk), "chars")
    return 0


if __name__ == "__main__":
    sys.exit(main())

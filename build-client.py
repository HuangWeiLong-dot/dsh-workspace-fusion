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
    const FUSION_EMPTY_WT = { loading: false, items: [], roots: [], error: null, at: 0 }

    const fusionWtNorm = (p) => String(p || '')
      .replace(/\\/g, '/')
      .replace(/\/+$/, '')
      .toLowerCase()

    const makeFusionWorktreeFace = (workspacesService) => {
      let snapshot = FUSION_EMPTY_WT
      const listeners = new Set()
      let inFlight = false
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
      const refresh = async () => {
        if (inFlight || typeof fetch !== 'function') return
        inFlight = true
        snapshot = { ...snapshot, loading: true }
        emit()
        try {
          const roots = rootsOf()
          const found = new Map()
          let error = null
          for (const dir of roots) {
            try {
              const response = await fetch('/dsh-coding-workspace/git-worktrees', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ dir }),
              })
              const body = await response.json()
              if (!body || body.ok !== true || !Array.isArray(body.worktrees)) {
                if (body && body.message) error = String(body.message)
                continue
              }
              for (const wt of body.worktrees) {
                if (!wt || wt.bare === true) continue
                // The FIRST porcelain entry is the repository's own main
                // worktree (the repo root itself), not a side worktree. The
                // "Worktrees" group lists SIDE worktrees only, so the repo
                // root never appears as a row of its own group.
                if (wt.isMain === true) continue
                const repoRootKey = fusionWtNorm(body.root || '')
                if (repoRootKey && fusionWtNorm(wt.path) === repoRootKey) continue
                const key = fusionWtNorm(wt.path)
                if (!key || found.has(key)) continue
                found.set(key, {
                  key,
                  path: String(wt.path || ''),
                  branch: String(wt.branch || ''),
                  head: String(wt.head || ''),
                  detached: wt.detached === true,
                  isMain: wt.isMain === true,
                  repoRoot: String(body.root || dir),
                })
              }
            } catch (requestError) {
              error = error || (requestError && requestError.message ? requestError.message : String(requestError))
            }
          }
          snapshot = { loading: false, items: [...found.values()], roots, error, at: Date.now() }
        } catch (error) {
          snapshot = {
            loading: false, items: snapshot.items, roots: snapshot.roots,
            error: String(error && error.message ? error.message : error), at: Date.now(),
          }
        } finally {
          inFlight = false
          emit()
        }
      }
      return { getSnapshot, subscribe, refresh }
    }

"""

WT_APPLY_BLOCK = r"""
      // fusion: start the native worktree inventory once, then poll every 30s.
      // The timer is unref'd in Node so the registration test never hangs;
      // browsers simply ignore unref(). Both steps are guarded: a host without
      // fetch (or a failing route) only leaves the worktree group empty.
      try {
        fusionWorktreeFace = makeFusionWorktreeFace(workspaces)
        void fusionWorktreeFace.refresh()
        const wtTimer = setInterval(() => { void fusionWorktreeFace.refresh() }, 30000)
        if (wtTimer && typeof wtTimer.unref === 'function') wtTimer.unref()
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
      // Adopting a worktree registers it as an official workspace and opens a
      // session there — the same adopt-then-startSession sequence the picker
      // uses (see adoptPath). The inventory then refreshes so the virtual row
      // disappears and the real workspace row takes over (dedup).
      const adoptWorktree = (wt) => {
        const existing = (items || []).find((w) => fusionWtNorm(w && w.path) === fusionWtNorm(wt.path))
        const openWorkspaceSession = (id) => {
          if (id !== undefined && id !== null && typeof startSession === 'function') startSession(id)
        }
        if (existing) { openWorkspaceSession(existing.workspaceId); return }
        Promise.resolve()
          .then(() => createWorkspace({ path: wt.path }))
          .then((workspace) => {
            if (!workspace) return
            const id = workspace.workspaceId !== undefined ? workspace.workspaceId : (workspace.workspace && workspace.workspace.workspaceId)
            openWorkspaceSession(id)
            const face = typeof worktreeFace === 'function' ? worktreeFace() : null
            if (face && typeof face.refresh === 'function') void face.refresh()
          })
          .catch((error) => console.warn('[dsh-workspace-fusion] worktree adopt failed', error))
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
      const renderWorktreeRowsFor = (workspace, depth) => {
        const face = typeof worktreeFace === 'function' ? worktreeFace() : null
        const owned = fusionWorktreesByWorkspace().get(String(workspace.workspaceId))
        if (!owned || owned.length === 0) return []
        const sessionIdsByPath = (path) => {
          const out = []
          const byId = list && list.byId ? list.byId : null
          if (!byId) return out
          const wanted = fusionWtNorm(path)
          for (const id of Object.keys(byId)) {
            const row = byId[id]
            if (row && fusionWtNorm(row.cwd) === wanted) out.push(id)
          }
          return out
        }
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
          const detailOpen = worktreeDetailKey === key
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
            sessionsOpen: detailOpen,
            currentInside: false,
            onToggle: () => setWorktreeDetailKey(detailOpen ? null : key),
            onStart: () => adoptWorktree(wt),
            subLabel: wt.path,
            custStyle: wtCustStyle,
            iconMode: (wtEntry || {}).icon || 'solid',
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
          if (detailOpen) {
            rows.push(E('div', {
              key: key + ':detail',
              className: 'bw-row',
              style: {
                '--bw-indent': ((depth + 1) * 12) + 'px', display: 'flex', alignItems: 'center', gap: 8,
                paddingTop: 2, paddingBottom: 2, opacity: .78,
              },
            },
              E('span', {
                style: { fontFamily: 'monospace', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 },
                title: wt.path,
              }, wt.path),
              E('span', { style: { fontSize: 11, opacity: .8 } }, wt.branch ? (wt.detached ? 'detached' : wt.branch) : (wt.head || '')),
              E('button', {
                type: 'button', className: 'bw-row-btn', title: '进入 worktree', 'aria-label': '进入 worktree',
                onClick: () => adoptWorktree(wt),
              }, '进入'),
              E('button', {
                type: 'button', className: 'bw-row-btn', title: '刷新 worktree 列表', 'aria-label': '刷新 worktree 列表',
                onClick: () => { if (face && typeof face.refresh === 'function') void face.refresh() },
              }, '\u21bb'),
            ))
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

APPEARANCE_CSS_PATCHES = [
    (APPEARANCE_CSS_OLD, APPEARANCE_CSS_NEW, "css input row wrap + focus rings"),
    (APPEARANCE_SECTION_CSS_OLD, APPEARANCE_SECTION_CSS_NEW, "css sections + rgb disclosure"),
    (APPEARANCE_MODAL_CSS_OLD, APPEARANCE_MODAL_CSS_NEW, "css dialog width"),
    (SEGMENT_BUTTON_CSS_OLD, SEGMENT_BUTTON_CSS_NEW, "unboxed segmented buttons"),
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

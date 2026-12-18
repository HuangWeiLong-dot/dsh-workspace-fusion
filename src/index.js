/**
 * dsh-workspace-fusion — host half.
 *
 * One Cordis row, two host faces:
 *  1. better-workspace host: session title provenance projection, explicit
 *     group store API (`/api/better-workspace/groups/*`, persisted at
 *     `$DSH_HOME/storages/better-workspace/groups.json`), workspace preset API
 *     (`/api/better-workspace/presets/*`, `presets.json`) and preset inheritance.
 *  2. coding-workspace host: worktree tools + right-pane HTTP routes under
 *     `/dsh-coding-workspace/*` (explorer, git changes/log, diff, edit) and the
 *     four upstream entries (`ai-entry`, `fork-entry`, `session-entry`,
 *     `session-fork-entry`) that were missing from the first fusion draft.
 *
 * Cordis inject contract (review B2): every `ctx.*` service a host face touches
 * must be declared on the fiber that executes it. Cordis only runs a plugin's
 * apply when *all* of its declared services are present; an undeclared read
 * throws `cannot get property "<name>" without inject`.
 *
 * Design:
 *  - The root row injects ONLY `['sessionProjections']` (better-workspace's own
 *    requirement; upstream better-workspace/src/index.js:57).
 *  - The better face runs directly on the row context (title source, stores,
 *    preset inheritance + preset API, group API). Its soft `ctx.inject([...])`
 *    children only touch services they declare themselves.
 *  - Every coding capability is a *sync* child plugin (`ctx.plugin({...})`)
 *    carrying its upstream entry's inject list:
 *      worktree-tools     — coding index.js        ['tools']
 *      worktree-panel     — fork-entry.js panels   ['tools','workspaceRegistry','webServer']
 *      lifecycle-tools    — fork-entry.js tools    ['tools','workspaceRegistry']  (project_fork/worktree_remove)
 *      lineage-route      — lineage-route.js       ['webServer']
 *      session-tools      — session-entry.js       ['tools','sessionQuery','sessions']
 *      session-fork-route — session-fork-route.js  ['webServer','sessionQuery','agents','workspaceRegistry']
 *      session-summaries  — summaries route        ['webServer','sessionQuery']
 *      prune-route        — prune-route.js         ['webServer','workspaceRegistry']
 *      workspace-create   — create routes          ['webServer','workspaceRegistry']
 *      ai-commit-msg      — ai-entry.js            ['llm','agentDefaultModel','webServer']
 *      session-fork-tool  — session-fork.js tool   ['tools','sessions','sessionQuery','agents','agentDefaultModel','workspaceRegistry']
 *    A missing service only leaves that child fiber pending; the better face and
 *    the other coding faces still mount. Children are started synchronously
 *    (never awaited): Cordis clears a fiber's disposables after its apply
 *    returns, so awaiting a child from inside apply would dispose it.
 *  - `connection` is not a service on the JS host: route handlers read it
 *    lazily through `ctx.get('connection')` (the same call `route-guard.js` and
 *    `known-paths.js` already use), so `connection` is NOT in any inject list.
 *    If the host offers no connection the guard has nothing to check and the
 *    handler proceeds — exactly what the upstream route guard does.
 *
 * Nothing here touches third-party node_modules; sources were copied from the
 * MIT upstream packages into ./coding/ and annotated in ./NOTICE.
 */
import { registerWorktreeList } from './coding/tools/list.js'
import { registerWorktreeAdd } from './coding/tools/add.js'
import { registerProjectFork } from './coding/tools/fork.js'
import { registerWorktreeRemove } from './coding/tools/remove.js'
import { registerSessionList, registerSessionRead } from './coding/tools/session.js'
import { registerSessionFork } from './coding/tools/session-fork.js'
import { registerPanelRoutes } from './coding/tools/panel-routes.js'
import { registerLineageRoute } from './coding/tools/lineage-route.js'
import { registerSessionSummariesRoute } from './coding/tools/session-summaries-route.js'
import { registerSessionForkRoute } from './coding/tools/session-fork-route.js'
import { registerPruneRoute } from './coding/tools/prune-route.js'
import { registerWorkspaceCreateRoutes } from './coding/tools/workspace-create-route.js'
import { apply as applyAiEntry } from './coding/ai-entry.js'
import { registerTitleSource } from './coding/title-source.js'
import { openGroupStore } from './coding/group-store.js'
import { registerGroupApi } from './coding/group-api.js'
import { openPresetStore } from './coding/preset-store.js'
import {
  importLegacyWorkspacePresets,
  installWorkspacePresetInheritance,
  registerWorkspacePresetApi,
} from './coding/workspace-presets.js'

/**
 * The schemastery module, resolved LAZILY: it is a PEER, so a profile whose
 * node_modules does not hoist it — the desktop app's bundled runtime, or any
 * install that resolved the peers elsewhere — would otherwise fail a static
 * import at the top of this file. The Loader treats a failed plugin import as
 * a non-fatal skip (ctx.logger.error + no fiber), so the row would silently
 * never mount: no host half, no dsh.client scan, no client bundle in the boot
 * graph. Deferring the import hides the schema where the module is absent
 * instead of killing the row. Null when unresolvable.
 */
let Schema = null
try {
  Schema = (await import('@deepseek-ai/schemastery')).default
} catch (error) {
  Schema = null
  console.warn(
    '[dsh-workspace-fusion] @deepseek-ai/schemastery is not resolvable here; the row Config surface is absent'
    + ' (the browser features do not depend on it): ' + (error && error.message || String(error)),
  )
}

/**
 * Row Config = the settings surface on the host. Values persist in this
 * profile's plugin patch. Every field is volatile so the settings card can
 * live-edit it without a remount: the host `write()` throws
 * `Config field "…" is not volatile` for any non-volatile path.
 * Absent when schemastery is unresolvable (cordis then passes the row config
 * through unvalidated; the browser half reads every value with its own
 * fallbacks either way).
 */
export const Config = Schema === null
  ? undefined
  : Schema.object({
    statusPulse: Schema.boolean().default(true).volatile(),
    styling: Schema.dict(Schema.any()).default({}).volatile(),
    appearance: Schema.dict(Schema.any()).default({}).volatile(),
    worktreeRoots: Schema.array(Schema.string()).default([]).volatile(),
  })

export const name = 'dsh-workspace-fusion'

/**
 * Root row requirement — better-workspace's own list (`['sessionProjections']`,
 * upstream better-workspace/src/index.js:57). Do NOT add coding services here:
 * a hard inject of anything optional pends the whole row, including the better
 * face and the client bundle.
 */
export const inject = ['sessionProjections']

/**
 * Read a service without declaring it (Cordis `ctx.get` is the no-inject read).
 */
function serviceOf(ctx, key) {
  try {
    if (ctx && typeof ctx.get === 'function') return ctx.get(key)
  } catch {
    /* fall through to the undefined result */
  }
  return undefined
}

/**
 * Route handlers (coding/ai-entry.js and workspace-presets.js legacy import)
 * read `ctx.connection` when a request arrives. On a real Cordis context that
 * read throws `cannot get property "connection" without inject`; the official
 * no-inject read is `ctx.get('connection')` (used by route-guard.js and
 * known-paths.js already). A child fiber's context is therefore wrapped so a
 * *missing* `connection` resolves to `undefined`, while a present one still
 * resolves through the Cordis proxy normally. Everything else passes through
 * untouched (methods keep the real Cordis receiver).
 */
function withServiceReads(ctx) {
  return new Proxy(ctx, {
    get(target, prop, receiver) {
      if (prop !== 'connection') return Reflect.get(target, prop, receiver)
      return serviceOf(target, 'connection')
    },
  })
}

function warnLog(ctx) {
  return (msg) => {
    try {
      const log = ctx && ctx.logger
      if (log && typeof log.warn === 'function') log.warn(msg)
      else console.warn(msg)
    } catch {
      /* logging must never break mounting */
    }
  }
}

function infoLog(ctx) {
  return (msg) => {
    try {
      const log = ctx && ctx.logger
      if (log && typeof log.info === 'function') log.info(msg)
      else console.log(msg)
    } catch {
      /* ignore */
    }
  }
}

/**
 * Coding faces. Declarative: name + inject + run(ctx). `inject` is the exact set
 * of services the registrars in `run` touch during the synchronous register
 * phase (see the module comment for the per-face rationale).
 */
export const codingFaces = [
  {
    name: 'worktree-tools',
    inject: ['tools'],
    run(ctx) { registerWorktreeList(ctx); registerWorktreeAdd(ctx) },
  },
  {
    name: 'worktree-panel',
    inject: ['tools', 'workspaceRegistry', 'webServer'],
    run(ctx) { registerPanelRoutes(ctx) },
  },
  {
    name: 'lifecycle-tools',
    inject: ['tools', 'workspaceRegistry'],
    run(ctx) { registerProjectFork(ctx); registerWorktreeRemove(ctx) },
  },
  {
    name: 'lineage-route',
    inject: ['webServer'],
    run(ctx) { registerLineageRoute(ctx) },
  },
  {
    name: 'session-tools',
    inject: ['tools', 'sessionQuery', 'sessions'],
    run(ctx) { registerSessionList(ctx); registerSessionRead(ctx) },
  },
  {
    name: 'session-fork-route',
    inject: ['webServer', 'sessionQuery', 'agents', 'workspaceRegistry'],
    run(ctx) { registerSessionForkRoute(ctx) },
  },
  {
    name: 'session-summaries-route',
    inject: ['webServer', 'sessionQuery'],
    run(ctx) { registerSessionSummariesRoute(ctx) },
  },
  {
    name: 'prune-route',
    inject: ['webServer', 'workspaceRegistry'],
    run(ctx) { registerPruneRoute(ctx) },
  },
  {
    name: 'workspace-create-routes',
    inject: ['webServer', 'workspaceRegistry'],
    run(ctx) { registerWorkspaceCreateRoutes(ctx) },
  },
  {
    name: 'ai-commit-msg',
    inject: ['llm', 'agentDefaultModel', 'webServer'],
    run(ctx) { applyAiEntry(ctx) },
  },
  {
    name: 'session-fork-tool',
    inject: ['tools', 'sessions', 'sessionQuery', 'agents', 'agentDefaultModel', 'workspaceRegistry'],
    run(ctx) { registerSessionFork(ctx) },
  },
]

/** One child plugin per coding face; a face's own services gate only that face. */
export function codingPlugins(warn) {
  return codingFaces.map((face) => ({
    name: `dsh-workspace-fusion/coding/${face.name}`,
    inject: [...face.inject],
    apply(ctx) {
      try {
        face.run(withServiceReads(ctx))
      } catch (error) {
        if (typeof warn === 'function') {
          warn(`[dsh-workspace-fusion] coding host face "${face.name}" failed: ` + (error && error.message || String(error)))
        }
        throw error
      }
    },
  }))
}

export async function apply(ctx) {
  const warn = warnLog(ctx)
  const log = infoLog(ctx)

  // ---- better-workspace host face (runs on the row context) ----------------
  const titleOk = await registerTitleSource(ctx, log)

  let presetStore = null
  try {
    presetStore = await openPresetStore({ warn })
  } catch (error) {
    warn('[dsh-workspace-fusion] workspace preset store unavailable: ' + (error && error.message || String(error)))
  }
  const legacyReady = presetStore === null
    ? Promise.resolve()
    : importLegacyWorkspacePresets(ctx, presetStore, { warn, log })
  const inheritance = presetStore === null
    ? false
    : installWorkspacePresetInheritance(ctx, {
      warn,
      getOverrides: () => presetStore.map(),
      whenReady: () => legacyReady,
    })
  const presetApi = presetStore === null
    ? false
    : registerWorkspacePresetApi(ctx, presetStore, { warn })

  let groupStore = null
  try {
    groupStore = await openGroupStore({ warn })
  } catch (error) {
    warn('[dsh-workspace-fusion] group store unavailable: ' + (error && error.message || String(error)))
  }
  const groupApi = groupStore === null ? false : registerGroupApi(ctx, groupStore, { warn })

  // ---- coding-workspace host faces: one sync child fiber per capability -----
  // Children start synchronously and are NOT awaited (see the module comment).
  // The wrapper only records what was started; Cordis reports inactive/pending
  // children through its own lifecycle.
  let codingStarted = 0
  const started = []
  if (ctx && typeof ctx.plugin === 'function') {
    for (const plugin of codingPlugins(warn)) {
      let child
      try {
        child = ctx.plugin(plugin)
      } catch (error) {
        warn(`[dsh-workspace-fusion] coding host face "${plugin.name}" could not be started: ` + (error && error.message || String(error)))
        continue
      }
      started.push(child)
      codingStarted += 1
    }
  } else {
    warn('[dsh-workspace-fusion] ctx.plugin is unavailable; coding host faces need a Cordis context')
  }

  // One diagnostic line per child: state 2 = active, 0/1 = pending (a declared
  // service is absent), 3 = failed. The log is emitted after a microtask so
  // Cordis has had its synchronous activation pass.
  Promise.resolve().then(() => {
    const summary = started.map((fiber) => {
      const state = fiber && typeof fiber.state !== 'undefined' ? fiber.state : '?'
      const label = fiber && fiber.name ? fiber.name : 'coding'
      return `${label.replace(/^dsh-workspace-fusion\/coding\//, '')}=${state === 2 ? 'active' : state === 3 ? 'failed' : 'pending'}`
    }).join(', ')
    log('[dsh-workspace-fusion] coding host faces started'
      + ` ${codingStarted}/${codingFaces.length}`
      + (summary ? ' [' + summary + ']' : ''))
  })

  // `connection` is read lazily by route handlers through the wrapped child
  // context; the root context itself never touches it.
  log('[dsh-workspace-fusion] host half loaded'
    + (titleOk ? '; title provenance projection registered' : '; title provenance unavailable')
    + (inheritance ? '; workspace preset inheritance armed' : '; workspace preset inheritance unavailable')
    + (presetApi ? '; preset store API registered' : '; preset store API unavailable')
    + (groupApi ? '; group store API registered' : '; group store API unavailable')
    + `; coding host faces started ${codingStarted}/${codingFaces.length}`)
}

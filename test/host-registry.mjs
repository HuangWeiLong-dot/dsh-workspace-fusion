/**
 * test/host-registry.mjs — load the DSH client bundle with a stubbed
 * `window.__ModuleLoader__` and exercise its registration promises against a
 * mock ctx.  This is the executable proof for the slot-ownership criteria.
 *
 * Run: node --test test/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const clientPath = join(here, '..', 'src', 'client.js')

/** Minimal React stand-in: enough for the bundle body to evaluate. */
function makeReact() {
  class Component { constructor(props) { this.props = props || {}; this.state = {} } setState() {} forceUpdate() {} render() { return null } }
  const createElement = (type, props, ...children) => ({ type, props: { ...props, children } })
  const useSyncExternalStore = (subscribe, get) => get()
  const useRef = (v) => ({ current: v })
  const useState = (v) => [v, () => {}]
  const useEffect = () => {}
  const useMemo = (f) => f()
  const useCallback = (f) => f()
  const createContext = (v) => ({ Provider: 'Provider', Consumer: 'Consumer', _v: v })
  return {
    Component,
    PureComponent: Component,
    version: '18.3.1',
    __esModule: true,
    createRef: () => ({ current: null }),
    createElement,
    useState, useEffect, useRef, useMemo, useCallback,
    useSyncExternalStore,
    createContext,
    useContext: () => undefined,
    Fragment: Symbol('Fragment'),
    StrictMode: Symbol('StrictMode'),
    forwardRef: (f) => f,
    memo: (f) => f,
    Suspense: Symbol('Suspense'),
  }
}

function loadBundleRegistration() {
  const src = readFileSync(clientPath, 'utf8')
  let registered = null
  // Minimal browser DOM surface: coding's injectStyles() + better's style
  // chunk use document.getElementById / createElement / head.appendChild.
  const mergedStyle = { style: {}, textContent: '' }
  globalThis.document = {
    getElementById: () => null,
    createElement: () => ({ style: {}, textContent: '' }),
    head: { appendChild: () => {} },
  }
  globalThis.window = {
    __ModuleLoader__: {
      load(def) {
        registered = def
      },
    },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  // eslint-disable-next-line no-eval
  ;(0, eval)(src)
  assert.ok(registered, 'bundle called window.__ModuleLoader__.load')
  const modules = makeReact()
  modules.default = modules
  const react = modules
  const store = { defineStore: () => ({ create: () => ({ getSnapshot: () => ({ prefs: {} }), subscribe: () => () => {}, actions: {} }) }) }
  const ui = new Proxy({}, { get: () => (props) => null })
  const requireFn = (name) => {
    if (name === 'react') return react
    if (name === 'react/jsx-runtime' || name === 'react/jsx-dev-runtime') {
      const jsx = (type, props) => ({ type, props })
      return { jsx, jsxs: jsx, Fragment: Symbol('Fragment') }
    }
    if (name === '@deepseek-ai/dsh-client-store') return store
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return ui
    if (name === '@deepseek-ai/dsh-client-ui-sidebar-right') return ui
    throw new Error('unexpected require: ' + name)
  }
  // require.async is the DSH module loader's package-local chunk face: the
  // bundle awaits ./client.locales.js and ./client.styles.js from its own src/.
  const base = requireFn
  const asyncRequire = async (rel) => {
    const r = String(rel).replace(/^\.\//, '')
    if (r.endsWith('client.locales.js') || r.endsWith('client.styles.js')) {
      const text = readFileSync(join(here, '..', 'src', r), 'utf8')
      const wrapped = new Function('module', 'exports', 'require', text)
      const m = { exports: {} }
      wrapped(m, m.exports, base)
      return m.exports
    }
    return base(r)
  }
  const fn = (name) => base(name)
  fn.async = asyncRequire
  return { def: registered, requireFn: fn }
}

/** Record every slot registration. */
function makeSlotsCtx() {
  const regs = []
  const slots = {
    inject(name, fn) {
      // DSH slots.inject(name, cb) calls cb immediately when the slot exists.
      fn()
    },
    register(options, component) {
      regs.push({ options, component })
      return () => {}
    },
    entries(name) { return regs.filter(r => r.options.name === name) },
  }
  const ctx = {
    slots,
    locale: { register: () => () => {}, bind: () => () => {} },
    get: (name) => ctx[name],
    sessions: { list: { getSnapshot: () => ({ ids: [], byId: {} }), subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => ({ ids: [], byId: {} }), subscribe: () => () => {} }, create: async () => ({ ok: true }) },
    uiWorkspace: { openSession: () => {}, startSession: async () => {} },
    sidebarRight: { openResource: () => {} },
    sidebarRightTabs: { register: () => () => {} },
    effect: (fn) => { const d = fn(); return d },
    remote: { directoryPicker: { pick: async () => null }, agentPresets: { getSnapshot: () => ({}) } },
    logger: { info() {}, warn() {}, error() {} },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    webServer: { register: () => () => {} },
    connection: {},
    inject: () => {},
    on: () => () => {},
    emit: () => {},
    provide: () => {},
    tools: { register: () => () => {} },
  }
  return { ctx, regs }
}

test('client bundle registers sidebar.workspaces exactly once (single owner)', async () => {
  const { def, requireFn } = loadBundleRegistration()
  const mod = def.factory(requireFn, requireFn)
  assert.equal(typeof mod.apply, 'function', 'module exposes apply')
  const { ctx, regs } = makeSlotsCtx()
  await mod.apply(ctx)
  const ws = regs.filter(r => r.options.name === 'sidebar.workspaces')
  assert.equal(ws.length, 1, 'exactly one sidebar.workspaces registration')
  assert.equal(ws[0].options.priority, -1)
})

test('client bundle registers the coding right-pane tabs (workspace/diff/editor)', async () => {
  const { def, requireFn } = loadBundleRegistration()
  const mod = def.factory(requireFn, requireFn)
  const { ctx, regs } = makeSlotsCtx()
  await mod.apply(ctx)
  const paneTabs = regs.filter(r => r.options.name === 'sidebar.right.pane.tab')
  const keys = paneTabs.map(r => r.options.key).sort()
  // coding-workspace 0.10.1 tab keys: WORKSPACE_TAB_ID='dsh-coding-workspace',
  // DIFF_TAB_ID='dsh-coding-workspace/diff', EDITOR_TAB_ID='dsh-coding-workspace/editor'.
  assert.deepEqual(keys, [
    'dsh-coding-workspace',
    'dsh-coding-workspace/diff',
    'dsh-coding-workspace/editor',
  ])
  const tabTitles = regs.filter(r => r.options.name === 'sidebar.right.pane.tab.title')
  assert.equal(tabTitles.length, 1)
  assert.equal(tabTitles[0].options.key, 'dsh-coding-workspace')
})

test('client bundle keeps the better-workspace hero picker and settings card', async () => {
  const { def, requireFn } = loadBundleRegistration()
  const mod = def.factory(requireFn, requireFn)
  const { ctx, regs } = makeSlotsCtx()
  await mod.apply(ctx)
  const hero = regs.filter(r => r.options.name === 'conversation.hero.workspace')
  const card = regs.filter(r => r.options.name === 'plugins.bundle.config')
  assert.equal(hero.length, 1, 'hero picker registered once')
  assert.equal(card.length, 1, 'settings card registered once')
})

test('no third-party slot is registered twice', async () => {
  const { def, requireFn } = loadBundleRegistration()
  const mod = def.factory(requireFn, requireFn)
  const { ctx, regs } = makeSlotsCtx()
  await mod.apply(ctx)
  const seen = new Map()
  for (const r of regs) {
    const k = r.options.name + '|' + (r.options.key ?? '')
    seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  const dupes = [...seen.entries()].filter(([, n]) => n > 1)
  assert.deepEqual(dupes, [], 'duplicate slot registrations: ' + JSON.stringify(dupes))
})

// Rework probe — REAL Cordis (4.0.4) + REAL dsh application tree (dsh-base + dsh-web-app).
//
// Goal: prove the reworked host half mounts on the real host, that a missing
// coding service only pends the child fiber that needs it, and that HTTP routes
// answer through the real dsh-host-webserver on loopback.
//
// Method (read-only against the official installation; temp DSH_HOME only):
//   1. Run the GLOBAL official dsh CLI `--dump-config --profile web` with a
//      tiny overlay patch that (a) restates web-startup/web-runtime config
//      literally (the `!!js ctx.webStartup.*` expressions need the web launcher)
//      and (b) inserts our real bundle patch. The composed tree is the official
//      dsh-base + dsh-web-app rows plus our single `workspace-fusion` row.
//   2. Boot the REAL Cordis Context + REAL Loader + REAL dsh-app-boot via
//      `boot()` with the official node_modules as the bare-module base.
//   3. Inspect our row fiber and its child fibers; probe HTTP on the real
//      webserver (no auth cookie => 401/403 when the route is mounted).
//
// Usage: node _work/rework/real-host-probe.mjs
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const GLOBAL_DSH = 'C:/Users/LongGe/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh'
const GLOBAL_NM = `${GLOBAL_DSH}/node_modules/`
const FUSION = 'A:/GITHUB_MY_REP/AI Company/dsh-workspace-fusion'
const home = mkdtempSync(join(tmpdir(), 'dsh-rework-home-'))
mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
mkdirSync(join(home, '.dsh-temp'), { recursive: true })
process.env.DSH_HOME = home
const env = { ...process.env, DSH_HOME: home, ELECTRON_RUN_AS_NODE: '1' }
console.log('[probe] temp DSH_HOME =', home)

// ---- 1. compose the real web configuration through the global CLI -----------
// The CLI dumps expressions unevaluated and the booted tree needs real values,
// so after dumping we re-write the two `!!js` expression scalars to literals
// (identity: web-startup port/host/openBrowser, web-runtime).
const overlay = join(home, '.dsh-temp', 'probe-overlay.yml')
writeFileSync(overlay, [
  '# probe overlay: restate the two web-launcher expression rows with literals,',
  '# then insert the fusion bundle patch.',
  '- id: web-startup',
  '  config:',
  '    host: 127.0.0.1',
  '    port: 3080',
  '    openBrowser: false',
  '    printUrl: true',
  '    trustedHosts: []',
  '- id: web-runtime',
  '  config:',
  '    openBrowser: false',
  '    printUrl: true',
  '    surfaceContext: false',
  '    trustedHosts: []',
  '', readFileSync(`${FUSION}/cordis.patch.yml`, 'utf8'),
].join('\n'), 'utf8')
const dump = spawnSync(process.execPath, [
  `${GLOBAL_DSH}/lib/bin.js`, '--dump-config', '--profile', 'web', '--patch', overlay,
], { env, encoding: 'utf8', timeout: 180000 })
if (dump.status !== 0) {
  console.error('[probe] dump-config failed:', dump.status, dump.stderr?.slice(0, 2000))
  process.exit(1)
}
const dumpYaml = dump.stdout
console.log('[probe] dump-config ok; chars =', dumpYaml.length,
  '; rows =', (dumpYaml.match(/^- id:/gm) || []).length,
  '; mentions workspace-fusion =', dumpYaml.includes('workspace-fusion'))
const dumpFile = join(home, '.dsh-temp', 'composed.yml')
{
  // Literalize the `!!js` scalars in web-startup / web-runtime / connection
  // (the launcher normally resolves them from ctx.webStartup / webRuntime).
  let y = dumpYaml
  y = y.replace("host: !!js ctx.webStartup.host ?? '127.0.0.1'", 'host: 127.0.0.1')
  y = y.replace(/port: !!js ctx\.webStartup\.port \?\? 3080/, 'port: 3080')
  y = y.replace('openBrowser: !!js ctx.webStartup.openBrowser', 'openBrowser: false')
  y = y.replace('trustedHosts: !!js ctx.webStartup.trustedHosts', 'trustedHosts: []')
  y = y.replace('trustedHosts: !!js ctx.webRuntime.trustedHosts', 'trustedHosts: []')
  y = y.replace('trustedHosts: !!js ctx.webStartup.trustedHosts', 'trustedHosts: []')
  // Any remaining expression scalars: stringify to an empty string is unsafe;
  // instead neutralise by turning `!!js <expr>` into a YAML null for optional
  // settings rows we do not exercise, and report how many remain.
  const remaining = (y.match(/!!js/g) || []).length
  console.log('[probe] expression scalars remaining after literalization =', remaining)
  writeFileSync(dumpFile, y, 'utf8')
}

// ---- 2. boot the real app tree ----------------------------------------------
const nm = pathToFileURL(GLOBAL_NM).href
const appBoot = await import(nm + '@deepseek-ai/dsh-app-boot/lib/index.js')

const logs = []
const origWarn = console.warn
const origError = console.error
console.warn = (...a) => { logs.push(['warn', a.map(String).join(' ')]) }

let ctx
let probeExitCode
try {
  // 5th boot() argument = the Loader's bare-module resolution base: the official
  // node_modules (the same thing the web launcher passes for its profile).
  ctx = await appBoot.boot('probe', dumpFile, [], async (host) => {
    // boot() provides dshHomePath itself. Deliberately no `profileContext`: the
    // compatibility preflight would resolve official bundles through the temp
    // profile's absent node_modules. `web-startup` is the only launcher row we
    // had to neutralize via the overlay above.
    host.on('internal/update', (_c, _n, next) => { Promise.resolve(next()).catch(() => {}) }, { global: true, prepend: true })
  }, nm)
  await new Promise((r) => setTimeout(r, 500))
  console.warn = origWarn
} catch (error) {
  console.warn = origWarn
  console.error('[probe] boot failed:', error && error.message ? error.message.slice(0, 2500) : error)
  ctx = undefined
}

const out = { ok: true }
if (ctx) {
  const loader = ctx.get('loader')
  // loader entries: walk the Entry tree for id workspace-fusion
  const entries = []
  try {
    const stack = [...(loader.entries?.values?.() ?? [])]
    while (stack.length) {
      const e = stack.pop()
      entries.push(e)
      for (const c of e?.children ?? []) stack.push(c)
    }
  } catch (e) {
    console.error('[probe] cannot walk loader entries:', e.message)
  }
  let fusionRow
  for (const e of entries) if (e?.id === 'workspace-fusion' || String(e?.id ?? '').includes('workspace-fusion')) fusionRow = e
  console.log('[probe] loader entries =', entries.length, '; fusion row found =', !!fusionRow)
  if (fusionRow) {
    const walked = []
    const visit = (fiber, depth) => {
      if (!fiber || depth > 3) return
      let children = []
      try { children = [...(fiber.children ?? [])] } catch { /* ignore */ }
      walked.push({ depth, name: fiber.name, state: fiber.state, inject: Object.keys(fiber.inject ?? {}) })
      for (const c of children) visit(c, depth + 1)
    }
    visit(fusionRow.fiber ?? fusionRow, 0)
    out.fusionRow = walked
    for (const n of walked) console.log('   ', '  '.repeat(n.depth) + `${n.name} state=${n.state === 2 ? 'active' : n.state === 3 ? 'failed' : 'pending(' + n.state + ')'} inject=[${n.inject.join(',')}]`)
  }

  const ws = ctx.get('webServer')
  if (ws) {
    const port = ws.port
    const base = `http://127.0.0.1:${port}`
    out.webserver = { port, host: ws.host }
    const post = async (path, body) => {
      try {
        const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
        const text = await res.text()
        return { status: res.status, text: text.slice(0, 160) }
      } catch (e) { return { error: String(e.message || e).slice(0, 120) } }
    }
    const routes = {}
    routes['/dsh-coding-workspace/fs-list'] = await post('/dsh-coding-workspace/fs-list', { dir: FUSION })
    routes['/dsh-coding-workspace/repo-info'] = await post('/dsh-coding-workspace/repo-info', { repoPath: FUSION })
    routes['/dsh-coding-workspace/session-summaries'] = await post('/dsh-coding-workspace/session-summaries', { ids: [] })
    routes['/dsh-coding-workspace/lineage'] = await post('/dsh-coding-workspace/lineage', {})
    routes['/dsh-coding-workspace/worktree-prune'] = await post('/dsh-coding-workspace/worktree-prune', {})
    routes['/dsh-coding-workspace/ai-commit-msg'] = await post('/dsh-coding-workspace/ai-commit-msg', { cwd: FUSION, files: [] })
    routes['/api/better-workspace/groups/snapshot'] = await post('/api/better-workspace/groups/snapshot', {})
    routes['/api/better-workspace/presets/list'] = await post('/api/better-workspace/presets/list', {})
    routes['/dsh-coding-workspace/__no_such_route'] = await post('/dsh-coding-workspace/__no_such_route', {})
    out.routes = routes
    console.log('[probe] webserver on', base, '; route responses (no cookie => 401/403 if mounted, 404 if absent):')
    for (const [p, r] of Object.entries(routes)) console.log('   ', p, '->', r.status ?? r.error, JSON.stringify(r.text ?? '').slice(0, 70))
    try {
      out.registeredPaths = [...(ws.exact?.keys?.() ?? [])].filter((p) => p.startsWith('/dsh-coding-workspace') || p.startsWith('/api/better-workspace'))
      console.log('[probe] registered exact paths =', out.registeredPaths.length)
      console.log('    ', out.registeredPaths.join('\n     '))
    } catch (e) { console.log('[probe] ws.exact keys unavailable:', e.message) }
  } else {
    console.log('[probe] webServer service unavailable')
  }
  try { await ctx.fiber.dispose() } catch (e) { console.log('[probe] dispose error', e.message) }
} else {
  out.ok = false
}
console.log('[probe] diagnostics captured:', logs.length)
for (const [t, m] of logs.filter(([, m]) => /workspace-fusion|dsh-coding|better-workspace|cannot get property/.test(m)).slice(0, 40)) console.log('  -', t, m.slice(0, 300))
writeFileSync('A:/GITHUB_MY_REP/AI Company/_work/rework/real-host-probe.out.json', JSON.stringify(out, null, 2), 'utf8')
try { rmSync(home, { recursive: true, force: true }) } catch { /* ignore */ }
process.exit(0)

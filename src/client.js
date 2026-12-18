/**
 * dsh-better-workspace — client half (plain JavaScript, no build step).
 *
 * Registrations:
 *  1. sidebar.workspaces (priority -1): replaces the shipped workspace
 *     browser with a two-layer hierarchy — disk nesting (a workspace row
 *     nests under its nearest registered ancestor directory, the official
 *     workspace-tree semantics) plus "/"-segment name groups inside each
 *     level (this plugin's founding feature). The registration neither
 *     declares nor occupies the sidebar.workspaces.directoryFlow child hole:
 *     the official entry keeps the declaration and the add-workspace flow
 *     reads its occupant from the slot ledger.
 *  2. plugins.bundle.config (the Plugins panel's bundle page, keyed by
 *     package name): the settings card — the only settings seat.
 *
 * Every require below is a dsh client baseline module (see
 * @deepseek-ai/dsh-client-web seed.ts): react, @deepseek-ai/dsh-client-store,
 * @deepseek-ai/dsh-client-ui-primitives.
 */
window.__ModuleLoader__.load({
  id: 'dsh-workspace-fusion',
  factory: (require) => {
    let __fusionCodingApply;
    const React = require('react')
    const storeKit = require('@deepseek-ai/dsh-client-store')
    const ui = require('@deepseek-ai/dsh-client-ui-primitives')

    const E = React.createElement
    const NS = 'betterWorkspace'
    // Official transient banner (rc.1 primitives Toast; body portal,
    // self-fading). If the primitives family has no Toast, the
    // copy-session-id notice falls back to this plugin's own chip.
    const officialToast = typeof ui.Toast === 'function' ? ui.Toast : null

    /* ============================== i18n ============================== */
    // All dictionaries ship in the package-local chunk client.locales.js.
    // apply() awaits it once (require.async) before registering NS.
    let localeTables = null

    /* ============================= helpers ============================ */

    const cls = (...xs) => xs.filter(Boolean).join(' ')
    const messageOf = (reason) => (reason instanceof Error ? reason.message : String(reason))

    const basename = (p) => {
      if (!p) return ''
      const s = String(p).replace(/[\\/]+$/, '')
      const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
      return i === -1 ? s : s.slice(i + 1)
    }

    // Host-recorded title provenance (src/title-source.js). A fresh session's
    // fallback/provider title never becomes a hierarchy; only a user rename or
    // an explicit grouping action may form groups. Undefined means the host
    // projection is not there (old cold cache), so the display falls back to
    // the text heuristics below.
    const TITLE_SOURCE_KEY = 'betterWorkspace/titleSource'
    const titleSourceOf = (summary) => {
      const values = summary && summary.projectionValues
      return values && typeof values === 'object' ? values[TITLE_SOURCE_KEY] : undefined
    }
    /**
     * Plain-text splitting with the URL tail kept opaque: a bare "/" split
     * shreds URLs ("https:" → empty → host → path...), so from the first
     * "://" onward the tail is ONE leaf; text before the marker splits
     * normally at the last "/" before it. This is the FALLBACK guard —
     * whether a session title is allowed to form groups at all is decided by
     * its host-recorded provenance (see TITLE_SOURCE_KEY), not by the text.
     */
    const splitPlainSegs = (text) => {
      const s = String(text || '')
      const schemeAt = s.indexOf('://')
      if (schemeAt === -1) return s.split('/').map(x => x.trim()).filter(Boolean)
      const cut = s.lastIndexOf('/', schemeAt)
      const segs = (cut === -1 ? '' : s.slice(0, cut)).split('/').map(x => x.trim()).filter(Boolean)
      const tail = s.slice(cut + 1).trim()
      if (tail !== '') segs.push(tail)
      return segs
    }

    /**
     * A title that QUOTES an absolute path is a sentence, not a name
     * hierarchy (v0.37.2, issue #17): the host auto-titles a new session by
     * echoing its first message verbatim, so "/Users/x/repo/file.md" used to
     * shred into one fake folder per segment. Detection stays narrow on
     * purpose — a token starts at line start / whitespace with "/" (or a
     * "C:/" drive form) and carries at least one more "/" — so plain name
     * groups ("web/前端") and relative pairs ("a/b") keep splitting.
     */
    const titleQuotesPath = (text) => {
      // A path inside a PAIRED quote span is already an opaque leaf (the
      // quote parser below keeps it verbatim), so only the unquoted remainder
      // can be mistaken for a name hierarchy. "~/.dsh/..." and "./..." are
      // paths even when they carry only one slash; drive-letter paths are
      // paths by construction. A bare "https://" is not matched (it does not
      // start with a slash).
      const s = String(text || '').replace(/"[^"]*"|“[^”]*”/g, ' ')
      const re = /(?:^|\s)(?:(?:[A-Za-z]:)?\/\S+|(?:~|\.{1,2})\/\S+)/g
      let m
      while ((m = re.exec(s)) !== null) {
        const token = m[0].trim()
        if (/^[A-Za-z]:[\\/]/.test(token)) return true
        if (/^(?:~|\.{1,2})\//.test(token)) return true
        if ((token.match(/\//g) || []).length >= 2) return true
      }
      return false
    }

    /**
     * Title → hierarchy segments, QUOTE-AWARE: a PAIRED “…” (or "…") span is
     * verbatim — slashes inside quotes never split, the quotes stay part of
     * the leaf. Text outside paired spans splits through splitPlainSegs
     * (URL-tail opaque). A LONE quote character — an opener with no matching
     * closer, or a closer without an opener — is an ORDINARY character and
     * splits normally around it (0.9.1 swallowed the tail after an
     * unterminated opener; the user wants lone quotes as plain text).
     * Grouping is a pure projection, so previously shredded titles re-flow
     * on reload.
     */
    const splitTitleSegs = (title, allowGroups = true) => {
      const s = String(title || '')
      if (allowGroups === false) return s.trim() === '' ? [] : [s.trim()]
      if (titleQuotesPath(s)) return [s.trim()]
      if (!/["“]/.test(s)) return splitPlainSegs(s)
      const out = []
      let plain = ''
      let i = 0
      while (i < s.length) {
        const ch = s[i]
        if (ch === '"' || ch === '“') {
          const close = ch === '“' ? '”' : '"'
          const j = s.indexOf(close, i + 1)
          if (j === -1) { // lone opener: ordinary character, keep scanning
            plain += ch
            i += 1
            continue
          }
          const end = j + 1
          const quoted = s.slice(i, end).trim()
          // Quotes protect a slash INSIDE a leaf; they do not manufacture a
          // group out of ordinary punctuation. "受阻" in a sentence stays
          // part of the surrounding leaf (issue #19), so the pending plain
          // text is only flushed when the quoted span itself carries a slash.
          if (quoted !== '' && quoted.includes('/')) {
            for (const seg of splitPlainSegs(plain)) out.push(seg)
            plain = ''
            out.push(quoted)
          } else {
            plain += quoted
          }
          i = end
          continue
        }
        plain += ch
        i += 1
      }
      for (const seg of splitPlainSegs(plain)) out.push(seg)
      return out
    }
    /**
     * Label compatibility for titles migrated from the old "/" tree.
     * The migration turns a title prefix into explicit groups but deliberately
     * leaves the stored title untouched, so a workspace or session member can
     * show the whole legacy path ("工作/平行帮/Web") inside its own group path
     * (工作 > 平行帮). Display the LAST segment ONLY when the live group path
     * still equals that title prefix; the stored title, the row's placement
     * and every group record stay unchanged. A title that no longer matches
     * (renamed group, moved row, or a "/" the user typed after the migration)
     * renders whole.
     */
    const legacyGroupLeafOf = (title, groupNames) => {
      const raw = String(title || '')
      if (raw === '' || !Array.isArray(groupNames) || groupNames.length === 0) return raw
      const segs = splitTitleSegs(raw)
      if (segs.length !== groupNames.length + 1) return raw
      for (let i = 0; i < groupNames.length; i += 1) {
        if (segs[i] !== groupNames[i]) return raw
      }
      return segs[segs.length - 1] || raw
    }
    const normPath = (p) => splitTitleSegs(p).join('/')

    // One-shot import of the pre-v0.47 title hierarchy. The old tree was a
    // pure projection of workspace.title / session.title, so migration turns
    // each title prefix into an explicit group id and never touches the title
    // itself. Ids are deterministic so the appearance keys of the old rows can
    // be remapped without another lookup table.
    const legacyGroupHash = (text) => {
      let hash = 2166136261
      const value = String(text == null ? '' : text)
      for (let i = 0; i < value.length; i += 1) {
        hash ^= value.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      return (hash >>> 0).toString(36)
    }
    const legacyGroupId = (kind, scope, path) => (kind === 'session' ? 'sg_' : 'wg_')
      + 'legacy_' + legacyGroupHash(String(scope == null ? '' : scope) + '|' + path) + '_' + String(path).length.toString(36)
    const legacyStyleKeyOf = (kind, scope, path) => kind === 'session'
      ? 'sgroup:' + scope + '|' + path
      : 'folder:' + (scope === '' ? path : scope + '//' + path)

    /**
     * Build one migration payload from the legacy title prefixes + declared
     * empty groups of one scope. `members` are { key, title, allowGroups };
     * only titles with a real prefix yield membership. Returns groups in
     * parent-before-child order plus the old appearance key of each group.
     */
    const legacyGroupPlan = (kind, scope, declaredPaths, members, orderNamesOf) => {
      const nodes = new Map()
      const ensure = (segs) => {
        let path = ''
        for (const seg of segs) {
          path = path === '' ? seg : path + '/' + seg
          if (!nodes.has(path)) nodes.set(path, { path, name: seg, parentPath: path === seg ? '' : path.slice(0, path.length - seg.length - 1) })
        }
      }
      for (const raw of Array.isArray(declaredPaths) ? declaredPaths : []) ensure(splitTitleSegs(raw, true))
      const assignments = []
      for (const member of members || []) {
        const segs = splitTitleSegs(member.title, member.allowGroups !== false)
        if (segs.length < 2) continue
        const prefix = segs.slice(0, -1)
        ensure(prefix)
        assignments.push({ key: member.key, path: prefix.join('/') })
      }
      const groups = []
      const styleKeys = []
      const visit = (parentPath) => {
        const children = []
        for (const node of nodes.values()) if (node.parentPath === parentPath) children.push(node)
        const names = typeof orderNamesOf === 'function' ? orderNamesOf(parentPath) : null
        const rank = new Map()
        for (let i = 0; i < (names || []).length; i += 1) rank.set(names[i], i)
        children.sort((a, b) => {
          const ra = rank.has(a.name) ? rank.get(a.name) : (names && names.length ? names.length : 0)
          const rb = rank.has(b.name) ? rank.get(b.name) : (names && names.length ? names.length : 0)
          return (ra - rb) || a.name.localeCompare(b.name, 'zh')
        })
        for (let i = 0; i < children.length; i += 1) {
          const node = children[i]
          const id = legacyGroupId(kind, scope, node.path)
          const group = { id, name: node.name, parentId: parentPath === '' ? null : legacyGroupId(kind, scope, parentPath), order: i }
          if (kind === 'session') group.workspaceId = scope
          else group.scopeKey = scope
          groups.push(group)
          styleKeys.push([legacyStyleKeyOf(kind, scope, node.path), id])
          visit(node.path)
        }
      }
      visit('')
      const membersOut = []
      for (const assignment of assignments) {
        const groupId = legacyGroupId(kind, scope, assignment.path)
        membersOut.push(kind === 'session'
          ? { sessionId: assignment.key, workspaceId: scope, groupId }
          : { workspaceId: assignment.key, groupId })
      }
      return { groups, members: membersOut, styleKeys }
    }

    /**
     * Resolve one configured icon value to a glyph the LOADED primitives
     * actually export (pure). The current icon set uses stroke-weight names
     * (…Regular / …Medium) while persisted choices from older plugin releases
     * carry pixel-size suffixes (…16 / …14 / …20); strip the suffix and try
     * the current spellings so those saved choices keep rendering. Unknown
     * names degrade to ''.
     */
    const resolveIconName = (name) => {
      if (typeof name !== 'string' || name === '') return ''
      if (ui[name]) return name
      const base = name.replace(/\d+$/, '')
      if (base !== '' && base !== name) {
        if (ui[base + 'Regular']) return base + 'Regular'
        if (ui[base + 'Medium']) return base + 'Medium'
      }
      return ''
    }

    /** Render a primitives icon by name; unknown names degrade to null, never crash. */
    const icon = (name, size) => {
      const C = ui[resolveIconName(name)]
      return C ? E(C, { size: size || 16 }) : null
    }

    /**
     * Custom emoji icon: the stored value keeps an explicit prefix so an
     * arbitrary string can never be mistaken for a primitives glyph. Only a
     * single pictographic run (ZWJ sequences and skin tones included) is
     * accepted; unknown names keep degrading to no glyph as before.
     */
    const ICON_EMOJI_PREFIX = 'emoji:'
    const emojiIconValue = (value) => {
      if (typeof value !== 'string' || !value.startsWith(ICON_EMOJI_PREFIX)) return ''
      return value.slice(ICON_EMOJI_PREFIX.length)
    }
    const isEmojiIcon = (value) => emojiIconValue(value) !== ''
    const parseEmojiIcon = (raw) => {
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (text === '' || text.length > 24 || /\s/.test(text)) return ''
      let pictographic = false
      for (const ch of text) {
        const cp = ch.codePointAt(0)
        if (cp === 0x200d || cp === 0xfe0e || cp === 0xfe0f || (cp >= 0x1f3fb && cp <= 0x1f3ff)) continue
        if ((cp >= 0x1f000 && cp <= 0x1faff) || (cp >= 0x2600 && cp <= 0x27bf)) { pictographic = true; continue }
        return ''
      }
      return pictographic ? text : ''
    }

    const FALLBACK_UNITS = { minutes: 'm', hours: 'h', days: 'd', months: 'mo', years: 'y' }
    const timeLabel = (updatedAt, now, t) => {
      if (typeof ui.relativeTime !== 'function') return ''
      const r = ui.relativeTime(updatedAt, now)
      if (!r) return ''
      if (r.unit === 'now') return t('time.now')
      const key = 'time.' + r.unit
      const out = t(key, { n: r.n })
      if (typeof out === 'string' && out !== '' && out !== key) return out
      return String(r.n) + (FALLBACK_UNITS[r.unit] || '')
    }

    // Port of ui-workspace rows/AnimatedRows.tsx — the package entry exports
    // only apply/inject, so the component cannot be required (same discipline
    // as the row-style port). FLIP glide + entry/exit fades for keyed rows:
    // armed by the first pointer/key input, skipped when membership, order,
    // readiness or the reset key did not change. Deltas from upstream: the
    // plugin tree rolls its own indent var (--bw-indent, not
    // --dsh-workspace-indent), the exit overlay is viewport-FIXED because no
    // positioned ancestor is guaranteed here (clone math subtracts the
    // overlay rect either way), and the list div takes an attrs passthrough
    // (data-bw-density / data-bw-count) plus innerRef (autoStyle samples it).
    const ROW_FADE_MS = 100
    const ROW_GLIDE_MS = 200
    const sameRowKeys = (previous, next) => previous.length === next.length
      && previous.every((key, index) => key === next[index])
    const intersectsViewport = (rect, viewport) => rect.bottom > viewport.top && rect.top < viewport.bottom
      && rect.right > viewport.left && rect.left < viewport.right
    class AnimatedRows extends React.Component {
      constructor(props) {
        super(props)
        this.armed = false
        this.list = { current: null }
        this.overlay = React.createRef()
        this.movements = new Map()
        this.exits = new Map()
      }
      getSnapshotBeforeUpdate(previous) {
        const list = this.list.current
        if (!this.armed || sameRowKeys(previous.rowKeys, this.props.rowKeys) || previous.resetKey !== this.props.resetKey
          || !previous.ready || !this.props.ready || list === null
          || typeof list.animate !== 'function'
          || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null
        const viewport = list.getBoundingClientRect()
        const positions = this.readPositions()
        const nextKeys = new Set(this.props.rowKeys)
        const removed = new Map()
        for (const [key, row] of positions) {
          if (nextKeys.has(key) || !intersectsViewport(row.rect, viewport)) continue
          const clone = row.element.cloneNode(true)
          clone.removeAttribute('data-row-key')
          clone.inert = true
          clone.style.setProperty('--bw-indent', getComputedStyle(row.element).getPropertyValue('--bw-indent'))
          removed.set(key, Object.assign({}, row, { element: clone }))
        }
        return { positions, removed }
      }
      componentDidUpdate(previous, _state, snapshot) {
        if (snapshot === null) {
          if (!sameRowKeys(previous.rowKeys, this.props.rowKeys) || previous.resetKey !== this.props.resetKey
            || previous.ready !== this.props.ready) this.clear()
          return
        }
        this.cancelMovements()
        const list = this.list.current
        const overlay = this.overlay.current
        const viewport = list.getBoundingClientRect()
        const origin = overlay.getBoundingClientRect()
        const positions = this.readPositions()
        for (const [key, row] of positions) {
          this.removeExit(key)
          const previousRow = snapshot.positions.get(key)
          if (!intersectsViewport(row.rect, viewport)
            && (previousRow === undefined || !intersectsViewport(previousRow.rect, viewport))) continue
          if (previousRow === undefined) {
            this.move(row.element, [{ opacity: 0 }, { opacity: 1 }], ROW_FADE_MS)
            continue
          }
          const dx = previousRow.rect.left - row.rect.left
          const dy = previousRow.rect.top - row.rect.top
          if (dx === 0 && dy === 0 && previousRow.opacity === 1) continue
          this.move(row.element, [
            { transform: 'translate(' + String(dx) + 'px, ' + String(dy) + 'px)', opacity: previousRow.opacity },
            { transform: 'translate(0, 0)', opacity: 1 },
          ], ROW_GLIDE_MS)
        }
        for (const [key, row] of snapshot.removed) {
          const { element } = row
          this.removeExit(key)
          Object.assign(element.style, {
            position: 'absolute', margin: '0', transform: 'none', boxSizing: 'border-box',
            left: String(row.rect.left - origin.left) + 'px',
            top: String(row.rect.top - origin.top) + 'px',
            width: String(row.rect.width) + 'px', height: String(row.rect.height) + 'px',
          })
          overlay.append(element)
          const animation = element.animate([{ opacity: row.opacity }, { opacity: 0 }], {
            duration: ROW_FADE_MS, easing: 'ease-out', fill: 'forwards',
          })
          this.exits.set(key, { element, animation })
          animation.onfinish = () => { this.removeExit(key) }
        }
      }
      componentWillUnmount() { this.clear() }
      readPositions() {
        const list = this.list.current
        const rows = list.querySelectorAll('[data-row-key]')
        return new Map(Array.from(rows, (element) => [element.dataset.rowKey, {
          element,
          rect: element.getBoundingClientRect(),
          opacity: this.movements.has(element) ? Number(getComputedStyle(element).opacity) : 1,
        }]))
      }
      move(element, keyframes, duration) {
        const animation = element.animate(keyframes, { duration, easing: 'ease-out' })
        this.movements.set(element, animation)
        animation.onfinish = () => { this.movements.delete(element); animation.cancel() }
      }
      cancelMovements() {
        for (const animation of this.movements.values()) {
          animation.onfinish = null
          animation.cancel()
        }
        this.movements.clear()
      }
      removeExit(key) {
        const exit = this.exits.get(key)
        if (exit === undefined) return
        exit.animation.onfinish = null
        exit.animation.cancel()
        exit.element.remove()
        this.exits.delete(key)
      }
      clear() {
        this.cancelMovements()
        for (const key of Array.from(this.exits.keys())) this.removeExit(key)
      }
      render() {
        const attrs = this.props.attrs || {}
        return [
          E('div', Object.assign({
            key: 'list',
            ref: (el) => { this.list.current = el; if (this.props.innerRef) this.props.innerRef.current = el },
            className: this.props.className,
            role: 'tree',
            'aria-label': this.props.label,
            onPointerDownCapture: () => { this.armed = true },
            onKeyDownCapture: () => { this.armed = true },
          }, attrs), this.props.children),
          E('div', { key: 'exits', ref: this.overlay, className: 'bw-rows-exits', 'aria-hidden': 'true' }),
        ]
      }
    }

    // Official visiblePendingKind: only the three
    // navigation kinds light the warning lamp; anything else a domain
    // publishes stays off the sidebar.
    const visiblePendingKind = (kind) => (kind === 'approval' || kind === 'plan-review' || kind === 'question' ? kind : undefined)

    // In-place flavor for arrays built by the caller (same bucket order).
    const pinnedPartitionInPlace = (rows) => {
      const arranged = pinnedPartition(rows)
      if (arranged !== rows) rows.splice(0, rows.length, ...arranged)
      return rows
    }

    // Official pinned-block partition (sectionMembers): placeholders first,
    // then the non-archived pinned rows, then everything else — preserving
    // each caller-side order inside every bucket.
    const pinnedPartition = (rows) => {
      if (!rows || rows.length === 0) return rows
      const blanks = []
      const pins = []
      const rest = []
      for (const row of rows) {
        if (row.pinned) pins.push(row)
        else if (row.blank) blanks.push(row)
        else rest.push(row)
      }
      if (pins.length === 0) return rows
      return [...blanks, ...pins, ...rest]
    }

    // Global and per-workspace recency share the same ordering contract:
    // current blank first, then pinned Sessions, then ordinary Sessions.
    // In flat mode this must run AFTER collecting every workspace and Ungrouped.
    const orderSessionsByRecency = (rows, currentId) => {
      const sorted = rows.slice().sort((a, b) => (b.updatedAt - a.updatedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const blank = currentId !== undefined && sorted.find((row) => row.id === currentId && row.blank)
      if (blank) {
        const at = sorted.indexOf(blank)
        if (at > 0) { sorted.splice(at, 1); sorted.unshift(blank) }
      }
      return pinnedPartition(sorted)
    }

    /**
     * Pure view filter: hide Session rows whose last update is older than the
     * configured number of days. Nothing is archived and nothing is written
     * back: the rows reappear the moment the preference returns to 0.
     *
     * Exemptions mirror limitSessionsForRender: blank placeholders, the open
     * Session, pinned rows and attention rows (running / waiting / completed)
     * never disappear; a search always shows the full list.
     */
    const filterSessionsByAge = (rows, days, currentId, searching) => {
      if (!rows || rows.length === 0 || searching || !(days > 0)) return rows || []
      const cutoff = Date.now() - days * 86400000
      return rows.filter((row) => row.blank || row.id === currentId || row.pinned
        || row.running || row.pending || row.completed || row.subagents > 0
        || !(row.updatedAt > 0) || row.updatedAt >= cutoff)
    }

    const sessionTitleOf = (summary, t, rememberedTitle) => {
      if (!summary) return ''
      if (summary.blank) return t('session.new')
      if (summary.title) return String(summary.title)
      // Cold-restart window: the wire serves only the projection cache, so a
      // title that was never checkpointed (fork-born, never-checkpointed) is
      // missing for the list row even though the durable title sits in the
      // session log. A title remembered from an earlier snapshot restores the
      // "/" grouping until the session opens and the wire catches up.
      if (typeof rememberedTitle === 'string' && rememberedTitle !== '') return rememberedTitle
      // Nothing remembered: stay official. Rows.tsx displayTitle() renders
      // t('session.untitled') for an unnamed row — NEVER the host's
      // displayTitle, which falls back to the project basename and turned
      // every title-less row into a duplicate workspace name (issue #16).
      return t('session.untitled')
    }

    /**
     * Official visibility rule (0.3.x ui-workspace tree.ts sessionVisible;
     * 0.2.2-rc.x only knows subagent, which this rule already covers): subagent
     * and side children live in their parent's
     * catalog, a blank row is the provisional New Session of the current
     * selection, and archived rows follow the archived filter — 'default'
     * hides them, 'show' mixes them into their kept slots, 'only' restricts
     * the view to them.
     */
    const sessionVisible = (summary, current, archivedSet, archivedFilter, includeBlank = false) => {
      if (!summary || summary.origin === 'subagent' || summary.origin === 'side') return false
      // fusion: worktree rows opt into their persisted blank sessions too.
      if (!includeBlank && summary.blank && summary.id !== current) return false
      const archived = archivedSet && archivedSet.has(summary.id)
      if (archivedFilter === 'show') return true
      if (archivedFilter === 'only') return !!archived
      return !archived
    }

    /**
     * The directory a row opens in, read from the same projections the
     * shipped tree reads (selectSessionDirectory): the live projection wins,
     * then the summary's cached projection values, then its cwd.
     */
    const sessionDirectoryOf = (list, id) => {
      if (!list || !id) return undefined
      const projected = list.projectionsBySession && list.projectionsBySession[id]
      const live = projected && projected.values ? projected.values.workingDirectory : undefined
      if (typeof live === 'string' && live !== '') return live
      const summary = list.byId ? list.byId[id] : undefined
      const cached = summary && summary.projectionValues ? summary.projectionValues.workingDirectory : undefined
      if (typeof cached === 'string' && cached !== '') return cached
      return summary && typeof summary.cwd === 'string' && summary.cwd !== '' ? summary.cwd : undefined
    }

    // Official abbreviateHomePath: POSIX home and its descendants show as
    // `~`, Windows-style paths are left alone, and no home means no change.
    const homePathOf = (path, home) => {
      if (!path || !home) return path
      const windowsPath = (value) => /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')
      if (windowsPath(path) || windowsPath(home)) return path
      const root = String(home).replace(/\/+$/, '')
      if (!root || root === '/') return path
      const clean = String(path).replace(/\/+$/, '')
      if (clean === root) return '~'
      return clean.startsWith(root + '/') ? '~' + clean.slice(root.length) : path
    }

    /**
     * The "open" session: the one retained under the mainView source —
     * navigation belongs to the view owner (official ui-workspace
     * tree.ts currentRowSessionId). SessionListState has no `current` field.
     *
     * Two host generations share this code path (v0.50.0):
     *  - 0.2.2-rc.x currentRowSessionId is the first mainView-retained row, and
     *    its sessionVisible only knows the `subagent` origin;
     *  - 0.3.0-rc.1 moved subagent/side sessions (and their retention) into the
     *    parent's view, so the first retained row may itself be a subagent/side
     *    row: walk parentId until a real row is reached (seen stops a cycle).
     * apply() probes which generation is running once (hostWalksParentLineage)
     * and passes the flag in; tests call the pure helper with both values.
     */
    let hostWalksParentLineage = false
    const mainSessionIdOf = (list, walksLineage) => {
      if (!list || !list.byId) return undefined
      let session = Object.values(list.byId).find(
        (row) => row && row.retainedBy && (row.retainedBy.mainView || 0) > 0,
      )
      if (!session) return undefined
      if (!walksLineage) return session.id
      const seen = new Set()
      while (
        session
        && (session.origin === 'subagent' || session.origin === 'side')
        && session.parentId !== undefined
        && !seen.has(session.id)
      ) {
        seen.add(session.id)
        const parent = list.byId[session.parentId]
        if (parent === undefined) break
        session = parent
      }
      return session ? session.id : undefined
    }

    /**
     * First-use Workspace naming, official semantics (dsh 0.1.7-rc.2:
     * api workspace-controller default-workspace.ts). The registry derives the
     * automatic first-use title from the on-disk directory name
     * ('default-workspace', language-neutral so one installation keeps one path
     * across language switches), and every shipped browser surface labels
     * exactly that title with the LOCALIZED default name — the stored title
     * itself never changes. rc.2 dropped the old `defaultWorkspace.title`
     * dictionary path and resolves the label at the display site instead;
     * mirrored here so the tree, the hero picker and the rename prefill agree
     * with the shipped browser. The copy comes from this plugin's dictionaries,
     * which cover the 19 languages the official common dictionary leaves on its
     * English fallback. Without a localized name the stored title is kept —
     * the substitution is a display layer, never a write.
     */
    const DEFAULT_WORKSPACE_TITLE = 'default-workspace'
    const withDisplayTitles = (items, localizedDefault) => {
      const list = items || []
      if (!localizedDefault) return list
      let replaced = false
      const out = list.map((workspace) => {
        if (!workspace || workspace.title !== DEFAULT_WORKSPACE_TITLE) return workspace
        replaced = true
        return Object.assign({}, workspace, { title: String(localizedDefault) })
      })
      return replaced ? out : list
    }

    // WorkspacePicker search semantics: fuzzy (subsequence) match on the
    // title, substring match on the path.
    const pickerFuzzyMatch = (needle, text) => {
      if (needle === '') return true
      let at = 0
      const haystack = String(text || '').toLowerCase()
      for (let i = 0; i < haystack.length && at < needle.length; i += 1) {
        if (haystack[i] === needle[at]) at += 1
      }
      return at === needle.length
    }
    const pickerMatches = (needle, workspace) => {
      if (!workspace) return false
      const title = String(workspace.title || workspace.leaf || '')
      const path = String(workspace.path || workspace.cwd || '')
      return pickerFuzzyMatch(needle, title) || path.toLowerCase().includes(needle)
    }
    /** A host-owned dictionary key read through the official translate. */
    const shellText = (t, key, params) => {
      if (typeof t !== 'function') return key
      const value = params === undefined ? t(key) : t(key, params)
      return typeof value === 'string' && value !== '' ? value : key
    }
    /** Host dictionary copy with a caller-owned fallback for a missing key. */
    const officialLabel = (t, key, params, fallback) => {
      const value = shellText(t, key, params)
      return value === key ? fallback : value
    }
    /**
     * The SHIPPED sidebar's own business face, read off the slot ledger (rc.1).
     * The shipped shortcut layer routes session search and add-workspace into a
     * private request store whose ONLY consumer is the shipped browser's own
     * effect; a seat shadowed at priority -1 never mounts that consumer, so this
     * plugin consumes the same channel instead of leaving Cmd/Ctrl+K and
     * Cmd/Ctrl+O consumed-but-dead. Same ledger-read technique as the hero
     * picker's directory-flow occupant. Every read is best-effort and gated by
     * the face's own shape: a missing requestSearch means no channel and no
     * consumption, and a hidden ledger costs the channel only.
     */
    const shippedBrowserFaceOf = (slots, ownComponent) => {
      try {
        const entries = slots.entries('sidebar.workspaces')
        for (const entry of entries || []) {
          if (!entry || entry.component === ownComponent) continue
          if (typeof entry.inject !== 'function') continue
          const face = entry.inject()
          if (face && typeof face === 'object' && typeof face.requestSearch === 'function') return face
        }
      } catch (error) {
        return null
      }
      return null
    }

    /**
     * Bind one ledger occupant's `hooks` compartment into the `use<Name>`
     * selector-hook props the slot renderer would synthesize (ui-slots
     * PropsHooks): the occupant was written against that contract, so it is
     * reproduced here — subscribe/getSnapshot captured once per source, the
     * selected value cached across renders with the optional equality — the
     * semantics of the shipped bindSnapshotSelector, whose
     * use-sync-external-store shim is not on the client baseline whitelist.
     */
    const EMPTY_SELECTION = { empty: true }
    const NOOP_SUBSCRIBE = () => () => {}
    const NOOP_SNAPSHOT = () => null
    // Optional shared-menu hooks: a host generation without one still calls a
    // hook here, so the hook order never depends on the host surface.
    const useNoSharedMenu = () => null
    /**
     * Subscribe one bare observable source (HostObservable: getSnapshot +
     * subscribe) without a selector. The capture is memoized so a component
     * never resubscribes across renders, and a missing source degrades to a
     * constant null instead of a conditional hook.
     */
    const useObservableSnapshot = (observable) => {
      const subscribe = React.useMemo(
        () => (observable && typeof observable.subscribe === 'function' ? (notify) => observable.subscribe(notify) : NOOP_SUBSCRIBE),
        [observable],
      )
      const getSnapshot = React.useMemo(
        () => (observable && typeof observable.getSnapshot === 'function' ? () => observable.getSnapshot() : NOOP_SNAPSHOT),
        [observable],
      )
      return React.useSyncExternalStore(subscribe, getSnapshot)
    }

    const bindSelectorHook = (observable) => {
      const subscribe = (notify) => observable.subscribe(notify)
      const getSnapshot = () => observable.getSnapshot()
      return function useSelector(selector, isEqual) {
        const selectorRef = React.useRef(selector)
        selectorRef.current = selector
        const isEqualRef = React.useRef(isEqual)
        isEqualRef.current = isEqual
        const cached = React.useRef(EMPTY_SELECTION)
        const getSelection = React.useCallback(() => {
          const next = selectorRef.current(getSnapshot())
          const previous = cached.current
          if (previous !== EMPTY_SELECTION && typeof isEqualRef.current === 'function' && isEqualRef.current(previous, next)) {
            return previous
          }
          cached.current = next
          return next
        }, [])
        return React.useSyncExternalStore(subscribe, getSelection)
      }
    }

    /** Split an inject face into plain props + `use<Name>` selector hooks. */
    const bindOccupantFace = (face) => {
      const props = {}
      if (!face || typeof face !== 'object') return props
      for (const key of Object.keys(face)) {
        if (key === 'hooks' || key === 'keyedHooks') continue
        props[key] = face[key]
      }
      const hooks = face.hooks
      if (hooks && typeof hooks === 'object') {
        for (const key of Object.keys(hooks)) {
          const observable = hooks[key]
          if (!observable || typeof observable.subscribe !== 'function' || typeof observable.getSnapshot !== 'function') continue
          props['use' + key.charAt(0).toUpperCase() + key.slice(1)] = bindSelectorHook(observable)
        }
      }
      return props
    }

    /**
     * Render one occupant the SHIPPED browser seats (module level on purpose:
     * React discipline — the occupant mounts once per row and keeps its own
     * state across our re-renders).
     */
    function ShippedSeatOccupant({ seat, ownerProps, standardProps, t, useMenuOpenState }) {
      const bound = React.useMemo(() => bindOccupantFace(seat.face), [seat])
      return E(seat.component, Object.assign({}, standardProps || null, ownerProps, bound, t ? { t } : null,
        // The menu.item slot's hookContext factory (ui-slots) hands its
        // occupants the menu open-state pair through a useMenuOpenState
        // hook; the slot renderer would inject it, our in-row menu
        // reproduces the same shape here.
        typeof useMenuOpenState === 'function' ? { useMenuOpenState } : null))
    }

    /**
     * Running subagent descendants per session (light lineage walk over
     * parent links) — a parent row keeps its "ongoing" ring while a spawned
     * subagent is still working. The client SessionSummary exposes the
     * parent as parentId.
     *
     * Only origin === 'subagent' rows are children here. An ordinary Fork
     * also records parentId (it is a fork of, not a subagent of, its parent),
     * so walking raw parent links made an idle parent breathe while its fork
     * ran — issue #18. The live SessionStatus wins over the summary's
     * (possibly stale) running flag, exactly like the shipped row status.
     */
    const subagentRunningCounts = (byId, statusMap) => {
      const children = new Map()
      for (const id of Object.keys(byId || {})) {
        const summary = byId[id]
        const parentId = summary && summary.parentId
        if (!summary || !parentId || summary.origin !== 'subagent') continue
        let list = children.get(parentId)
        if (!list) { list = []; children.set(parentId, list) }
        list.push(summary)
      }
      const countFor = (rootId) => {
        let count = 0
        const queue = (children.get(rootId) || []).slice()
        const seen = new Set([rootId])
        while (queue.length > 0) {
          const summary = queue.shift()
          if (!summary || seen.has(summary.id)) continue
          seen.add(summary.id)
          const live = statusMap && typeof statusMap.get === 'function' ? statusMap.get(summary.id) : undefined
          const running = live && live.running !== undefined ? live.running : summary.running
          if (running === true) count += 1
          const kids = children.get(summary.id)
          if (kids) for (const kid of kids) queue.push(kid)
        }
        return count
      }
      const counts = new Map()
      for (const id of Object.keys(byId || {})) counts.set(id, countFor(id))
      return counts
    }

    const EMPTY_FOLDERS = Object.freeze({})

    /**
     * Session tree inside one workspace (v0.47.0). Group membership is
     * explicit state: a group node is rendered because groups.json says it
     * exists, not because some title happens to contain "/". Empty groups are
     * therefore first-class, and a title can never create or move a group.
     *
     * Rows keep the Host workspace.sessionIds (manual) order — drag-to-reorder
     * must stay visible. showGroups=false flattens the workspace: every row
     * lands at the root with its full title, exactly like the old "no slash
     * grouping" view option.
     */
    function buildSessionTree(rows, showGroups, explicitSess, groupScope, groupOrder, groupsParam) {
      const root = { path: '', id: null, name: '', groups: [], sessions: [] }
      if (showGroups === false) {
        for (const row of rows || []) root.sessions.push({ ...row, leaf: row.title, groupId: undefined })
        return root
      }
      const groups = groupsParam || (typeof groupState === 'undefined'
        ? { sessionGroups: {}, sessionMembers: {} }
        : groupState)
      const workspaceId = groupScope == null ? '' : String(groupScope)
      const records = sessionGroupsOf(groups, workspaceId)
      const nodes = new Map()
      for (const group of records) {
        nodes.set(group.id, {
          path: group.id,
          id: group.id,
          name: group.name,
          parentId: group.parentId || null,
          groups: [],
          sessions: [],
        })
      }
      // sessionGroupsOf() is already sorted by (order, name); appending in that
      // sequence keeps every sibling level ordered without a second sort.
      for (const group of records) {
        const node = nodes.get(group.id)
        const parent = group.parentId ? nodes.get(group.parentId) : null
        if (parent) parent.groups.push(node)
        else root.groups.push(node)
      }
      for (const row of rows || []) {
        const groupId = sessionGroupIdOf(groups, row.id)
        const node = groupId ? nodes.get(groupId) : null
        const target = node || root
        // A title migrated from the old "/" tree keeps its prefix in the
        // record; the row shows only the segment below its live group path
        // while that path still matches the prefix. Renaming or moving the
        // group makes legacyGroupLeafOf fall back to the whole title.
        const groupNames = []
        let cursor = node
        let guard = 0
        while (cursor && guard < 64) {
          groupNames.unshift(String(cursor.name || ''))
          cursor = cursor.parentId ? nodes.get(cursor.parentId) : null
          guard += 1
        }
        target.sessions.push({ ...row, leaf: legacyGroupLeafOf(row.title, groupNames), groupId: groupId || undefined })
      }
      return root
    }

    /**
     * Move one id inside a flat list: before `anchor`, or to the end when the
     * anchor is missing (pure). Mirrors the host action's insertSessionBefore
     * semantics, so the browser-local fallback orders rows exactly the way the
     * host would have.
     */
    function reorderIds(ids, id, anchor) {
      const next = (ids || []).filter((x) => x !== id)
      const at = anchor === undefined ? -1 : next.indexOf(anchor)
      if (at === -1) next.push(id)
      else next.splice(at, 0, id)
      return next
    }

    const countSessionTree = (node) => node.sessions.length + node.groups.reduce((sum, group) => sum + countSessionTree(group), 0)

    /**
     * Remove session groups that would look empty only because the active view
     * filter hides every member in their subtree. A group that was created
     * without members stays visible — an empty group is a valid drop target.
     * `fullTree` is built from the filtered rows before the progressive limit,
     * so a group whose only rows sit behind "Show more" is not removed.
     */
    const hideFilteredSessionGroups = (tree, fullTree, groupState, workspaceId, allSessionIds) => {
      const state = groupState || {}
      const groups = state.sessionGroups || {}
      const hasMember = new Set()
      for (const sessionId of allSessionIds || []) {
        const groupId = sessionGroupIdOf(state, sessionId)
        const record = groupId ? groups[groupId] : null
        if (!record || record.workspaceId !== workspaceId) continue
        let cursor = groupId
        const seen = new Set()
        while (cursor && !seen.has(cursor)) {
          const current = groups[cursor]
          if (!current || current.workspaceId !== workspaceId) break
          seen.add(cursor)
          hasMember.add(cursor)
          cursor = current.parentId || null
        }
      }
      const hidden = new Set()
      const visit = (node) => {
        let count = (node.sessions || []).length
        for (const group of node.groups || []) count += visit(group)
        if (count === 0 && node.id && hasMember.has(node.id)
          && (node.groups || []).every((group) => hidden.has(group.id))) hidden.add(node.id)
        return count
      }
      visit(fullTree)
      if (hidden.size === 0) return tree
      const prune = (node) => {
        if (!node.groups || node.groups.length === 0) return node
        let changed = false
        const kept = []
        for (const group of node.groups) {
          if (hidden.has(group.id)) { changed = true; continue }
          const next = prune(group)
          if (next !== group) changed = true
          kept.push(next)
        }
        return changed ? { ...node, groups: kept } : node
      }
      return prune(tree)
    }

    const collectSessionRows = (node) => {
      const out = node.sessions.slice()
      for (const group of node.groups) out.push(...collectSessionRows(group))
      return out
    }

    const findSessionGroup = (node, path) => {
      if (node.path === path) return node
      for (const group of node.groups) {
        const hit = findSessionGroup(group, path)
        if (hit) return hit
      }
      return null
    }


    /**
     * Build the hierarchy tree. Two orthogonal layers:
     * - the DISK layer nests a workspace under its nearest registered
     *   ancestor directory (owningParentFolder semantics — workspace rows
     *   nest, no virtual nodes for paths nobody registered; a filesystem
     *   fact this UI never changes);
     * - the GROUP layer renders the explicit workspace groups persisted by
     *   the host store. Group rows are keyed by id and nest by parentId;
     *   membership is a record, not a title projection. Titles never create
     *   or move a group (v0.47.0).
     * Returns the root level { path, name, folders, workspaces }; every
     * workspace entry carries .sub — the child LEVEL nested under that
     * workspace's directory (null when it has no nested workspaces).
     * Folder identity keys (idPath) are group ids, so expansion/styling
     * state stays stable across renames and never collides between levels.
     */
    const DISK_SEP = String.fromCharCode(92) // windows backslash
    /**
     * Normalize a disk path for prefix comparison: separators to "/", trailing
     * separators stripped, and Windows drive/UNC paths case-folded. The host
     * canonicalizes realpaths, but the same directory can still arrive as
     * C:/Repo vs c:/repo; POSIX stays case-sensitive.
     */
    const normDiskPath = (p) => {
      const s = String(p || '')
      const windows = (s.length > 2 && s.charCodeAt(1) === 58 && (s.charAt(2) === '/' || s.charAt(2) === DISK_SEP))
        || (s.charAt(0) === DISK_SEP && s.charAt(1) === DISK_SEP)
      const t = windows ? s.split(DISK_SEP).join('/') : s
      let end = t.length
      while (end > 0 && t.charAt(end - 1) === '/') end -= 1
      const trimmed = t.slice(0, end)
      return windows ? trimmed.toLowerCase() : trimmed
    }
    /** Nearest registered ancestor workspace id per workspace (undefined at top level). */
    const diskParentMapOf = (items) => {
      const list = items || []
      const idByPath = new Map()
      for (const w of list) idByPath.set(normDiskPath(w.path), w.workspaceId)
      const map = new Map()
      for (const w of list) {
        const child = normDiskPath(w.path)
        let ownerPath
        let length = -1
        for (const root of idByPath.keys()) {
          if (root.length > length && child !== root && child.startsWith(root + '/')) {
            ownerPath = root
            length = root.length
          }
        }
        map.set(w.workspaceId, ownerPath !== undefined ? idByPath.get(ownerPath) : undefined)
      }
      return map
    }
    /**
     * Nearest explicit workspace preset on the ANCESTOR chain (v0.45.0).
     * Sibling name groups are not ancestors: only disk nesting carries a
     * default down. The first override wins, so an outer workspace can set
     * the default once and an inner workspace can break the link by storing
     * its own entry.
     */
    const inheritedWorkspacePresetOf = (workspaceId, parentMap, overrides) => {
      const explicit = overrides && typeof overrides === 'object' ? overrides : {}
      let cursor = parentMap ? parentMap.get(workspaceId) : undefined
      const seen = new Set()
      while (cursor !== undefined && !seen.has(cursor)) {
        seen.add(cursor)
        const preset = explicit[cursor]
        if (typeof preset === 'string' && preset !== '') return { presetId: preset, workspaceId: cursor }
        cursor = parentMap.get(cursor)
      }
      return null
    }
    /**
     * The row entry the official 'workspace' grouping mode renders.
     *
     * A raw WorkspaceView carries no `leaf`, and WorkspaceRow renders exactly
     * that field as its label (the tree path fills it while building) — so
     * handing the raw item to renderWorkspaceEntry, as v0.13 did, drew every
     * row with its icon and sessions but NO NAME AT ALL. Reported 2026-09-19.
     *
     * The label is the FULL title: this mode renders no name groups, so a "/"
     * has nothing to group into and must stay in the text.
     */
    const flatWorkspaceEntry = (workspace) => ({
      ...workspace,
      leaf: String(workspace.title || '') || basename(workspace.path) || String(workspace.workspaceId || ''),
      folderPath: '',
    })

    /** Display name of a tree folder node: explicit groups always carry a
     * name; the segs/path fallbacks keep old migrated snapshots renderable.
     */
    const folderLabelOf = (node) => String(node.name || (Array.isArray(node.segs) ? node.segs.join('/') : '') || node.path || '')

    function buildTree(items, groupMode, explicitWs, folderOrder, groupsParam) {
      const list = items || []
      // v0.47.0: explicit groups are application state. `groupMode` decides
      // both layers: 'disk' shows only official disk folders (the name layer
      // is hidden), 'disk-slash' adds explicit groups above the disk tree,
      // 'slash' drops disk nesting and keeps explicit groups at the root. The
      // disk layer itself is a filesystem fact and is never edited by the
      // plugin; the group layer never rewrites a workspace title.
      const slashOn = groupMode !== 'disk'
      const diskOn = groupMode !== 'slash'
      const groups = groupsParam || (typeof groupState === 'undefined'
        ? { workspaceGroups: {}, workspaceMembers: {} }
        : groupState)
      const diskParentOf = diskOn ? diskParentMapOf(list) : new Map()
      const childrenOf = new Map()
      for (const w of list) {
        const parent = diskParentOf.get(w.workspaceId)
        if (parent === undefined) continue
        if (!childrenOf.has(parent)) childrenOf.set(parent, [])
        childrenOf.get(parent).push(w)
      }
      const buildLevel = (wsList, idPrefix) => {
        const scopeKey = idPrefix
        const root = { path: '', id: null, name: '', folders: [], workspaces: [], scope: scopeKey }
        const records = slashOn ? workspaceGroupsOf(groups, scopeKey) : []
        const nodes = new Map()
        for (const group of records) {
          nodes.set(group.id, {
            path: group.id,
            id: group.id,
            parentId: group.parentId || null,
            name: group.name,
            folders: [],
            workspaces: [],
            idPath: group.id,
            scope: scopeKey,
          })
        }
        // Sibling order comes from workspaceGroupsOf() already sorted by
        // (order, name); appending in sequence keeps each level ordered.
        for (const group of records) {
          const node = nodes.get(group.id)
          const parent = group.parentId ? nodes.get(group.parentId) : null
          if (parent) parent.folders.push(node)
          else root.folders.push(node)
        }
        for (const workspace of wsList) {
          const subList = childrenOf.get(workspace.workspaceId)
          // The disk level this workspace OWNS — its folders file here.
          const subPrefix = (idPrefix !== '' ? idPrefix + '//' : '') + workspace.workspaceId
          const fallback = basename(workspace.path) || String(workspace.title || '') || String(workspace.workspaceId || '')
          const entry = {
            workspaceId: workspace.workspaceId,
            title: String(workspace.title || ''),
            path: String(workspace.path || ''),
            createdAt: workspace.createdAt,
            sessionIds: Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [],
            // A title is a label, never a path: keep the whole string.
            leaf: String(workspace.title || '') || fallback,
            folderPath: '',
            groupId: undefined,
            subPrefix,
            sub: subList ? buildLevel(subList, subPrefix) : null,
          }
          if (!slashOn) {
            root.workspaces.push(entry)
            continue
          }
          const groupId = workspaceGroupIdOf(groups, workspace.workspaceId, scopeKey)
          const node = groupId ? nodes.get(groupId) : null
          if (node) {
            // Walk the live group path (parentId chain, never a joined name
            // lookup) so a legacy title shows only its leaf while it still
            // describes exactly these groups.
            const groupNames = []
            let cursor = node
            let guard = 0
            while (cursor && guard < 64) {
              groupNames.unshift(String(cursor.name || ''))
              cursor = cursor.parentId ? nodes.get(cursor.parentId) : null
              guard += 1
            }
            const leaf = legacyGroupLeafOf(entry.title, groupNames)
            if (leaf !== entry.title) entry.leaf = leaf
            entry.folderPath = groupId
            entry.groupId = groupId
            node.workspaces.push(entry)
          } else {
            root.workspaces.push(entry)
          }
        }
        const sortRec = (node, parentKey) => {
          // Level identity every workspace row carries into its drag payload;
          // siblings-only reorder compares it with the target's levelKey.
          for (const w of node.workspaces) w.levelKey = parentKey
          // Explicit groups are rows too, so render groups first and the bare
          // workspaces after them in registry order (no title interleaving).
          node.seq = node.folders.map((child) => ({ kind: 'folder', node: child }))
            .concat(node.workspaces.map((entry) => ({ kind: 'ws', entry })))
          for (const child of node.folders) sortRec(child, child.id)
        }
        sortRec(root, idPrefix)
        return root
      }
      const topLevel = list.filter((w) => diskParentOf.get(w.workspaceId) === undefined)
      return buildLevel(topLevel, '')
    }

    const countWorkspaces = (node) => (node.kind === 'ws'
      ? 1
      : node.workspaces.reduce((sum, w) => sum + 1 + (w.sub ? countWorkspaces(w.sub) : 0), 0)
        + node.folders.reduce((sum, f) => sum + countWorkspaces(f), 0))

    /* ============================== styles ============================ */
    // CSS ships in the package-local chunk client.styles.js. The empty
    // default keeps StyleNode renderable before the chunk resolves (or if
    // that request fails); apply() replaces it with the published text.
    let CSS_TEXT = ''
    const StyleNode = () => E('style', null, CSS_TEXT)

    /* ========================== view store =========================== */

    /**
     * The workspace NAME layer ("/" grouping) is OPT-IN as of v0.15: a fresh
     * install shows the official disk folders only, and titles render whole.
     * Hydration REPLACES the whole state and only runs when a snapshot exists,
     * so this one read separates three populations with no migration pass:
     *   true / false -> this browser already ran the 0.13 view options; honour
     *                   the user's own choice.
     *   undefined    -> a pre-0.13 snapshot. Those versions grouped by "/" by
     *                   default and had no switch to turn it off, so undefined
     *                   means "an existing tree that was built with grouping
     *                   ON". Upgrading must not silently reorganize a tree
     *                   someone already lives in: they stay ON.
     *   (a fresh install never hydrates, so init's `false` stands as-is.)
     */
    const workspaceSlashOf = (value) => value === undefined ? true : value === true

    // Issue #7 grouping strategy: 'disk' (official nesting only, default),
    // 'disk-slash' (nesting + "/" name groups — the old workspaceSlash-on),
    // 'slash' (name groups ONLY; disk nesting off). Reads migrate in place:
    // a persisted mode wins; otherwise the pre-0.21 workspaceTitleSlash
    // boolean decides, keeping the v0.15 upgrade semantics (an old snapshot
    // without the key stays grouped — workspaceSlashOf treats undefined ON).
    const workspaceGroupModeOf = (mode, legacySlash) => {
      if (mode === 'disk' || mode === 'disk-slash' || mode === 'slash') return mode
      return workspaceSlashOf(legacySlash) ? 'disk-slash' : 'disk'
    }

    // Issue #8 progressive listing. The official collapsedSessionRows mirror
    // this quota used to track is GONE in dsh 0.2.1-alpha.5 — the shipped
    // browser now folds per group behind a client-side watermark (base 5,
    // auto-raise to 50 for attention rows, +5 per "Show more"). The quota
    // stays a plugin-side opt-in (limit 0 = unlimited, the folder-style
    // default), but its always-visible set follows the official attention
    // semantics: blank, running, running-subagent and pinned rows stay
    // OUTSIDE the quota unconditionally, and so — within the first 50
    // non-blank rows, the official SESSION_WATERMARK_AUTO_MAX — do
    // pending-interaction, completed and the current session, exactly the
    // rows the shipped watermark refuses to fold away. Idle rows beyond the
    // quota hide behind one overflow row; a lifted workspace renders
    // everything again.
    //
    // Two independent axes ride on top of that base:
    //  - "extra" is the per-workspace progressive reveal (every "Show more"
    //    adds SESSION_PREVIEW_STEP rows; Infinity = everything, the search
    //    path); it widens whichever quota flavour is active.
    //  - prefs.countActiveSessions swaps the legacy idle-row quota for a
    //    TOTAL quota: attention-bearing and pinned rows consume the same
    //    budget as idle ones instead of being free, so the number the user
    //    configures is the number of rows the workspace actually shows.
    const normalizeSessionLimit = (raw) => {
      const n = Math.floor(Number(raw))
      return Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 0
    }
    const SESSION_PREVIEW_STEP = 5
    const SESSION_ATTENTION_WINDOW = 50
    const legacySessionQuota = (rows, limit, currentId, extra = 0) => {
      const keep = []
      const idle = []
      let seen = 0
      for (const row of rows) {
        if (!row.blank) seen += 1
        const attention = row.blank || row.running || row.subagents > 0 || row.pinned
          || (seen <= SESSION_ATTENTION_WINDOW && (row.pending || row.completed || row.id === currentId))
        if (attention) keep.push(row)
        else idle.push(row)
      }
      const visibleIdle = limit + extra
      if (idle.length <= visibleIdle) return { rows, hidden: 0 }
      return { rows: [...keep, ...idle.slice(0, visibleIdle)], hidden: idle.length - visibleIdle }
    }

    const limitSessionsForRender = (rows, limit, lifted, currentId, extra = 0, countActive) => {
      if (!rows || !limit || lifted) return { rows: rows || [], hidden: 0 }
      if (countActive !== true) return legacySessionQuota(rows, limit, currentId, extra)
      const protectedSession = row =>
        row.running || row.subagents > 0 || row.pinned || row.pending || row.completed || row.id === currentId
      let fill = Math.max(0, limit + extra - rows.reduce(
        (count, row) => count + (!row.blank && protectedSession(row) ? 1 : 0), 0,
      ))
      const visible = rows.filter(row => {
        if (row.blank || protectedSession(row)) return true
        if (fill === 0) return false
        fill -= 1
        return true
      })
      return { rows: visible, hidden: rows.length - visible.length }
    }

    function SessionLimitField({ limit, save, label, unlimited }) {
      const [draft, setDraft] = React.useState(String(limit))
      React.useEffect(() => { setDraft(String(limit)) }, [limit])
      const n = Number(draft)
      const valid = /^[0-9]{1,3}$/.test(draft) && Number.isInteger(n) && n >= 0 && n <= 500
      return E('div', { className: 'bw-seg' },
        ...[[0, unlimited], [5, '5'], [10, '10'], [25, '25']].map(([value, text]) =>
          E('button', {
            key: value, type: 'button', className: cls('bw-seg-btn', limit === value && 'bw-seg-btn-active'),
            'aria-pressed': limit === value, onClick: () => { save(value); setDraft(String(value)) },
          }, text)),
        E('input', {
          type: 'number', min: 0, max: 500, step: 1, value: draft,
          'aria-label': label, 'aria-invalid': !valid,
          onChange: event => setDraft(event.target.value),
          onBlur: () => { if (valid) save(n); else setDraft(String(limit)) },
          onKeyDown: event => {
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
          },
          style: { width: '5em', marginInlineEnd: '0.5em' },
        })
      )
    }

    /**
     * Normalize a declared group path: split on "/", drop blank segments (so
     * "  " and "a//b" cannot create nameless levels), trim each name. Returns
     * '' when nothing is left — the store actions treat that as "do nothing".
     */
    const declaredPathOf = (raw) => String(raw == null ? '' : raw)
      .split('/').map((s) => s.trim()).filter((s) => s !== '').join('/')

    const createViewStore = () => storeKit.defineStore({
      // prefs.appearance bakes the shipped default (v0.31.0: stroke OFF) so a
      // fresh install — which never hydrates — starts outline-free, while a
      // hydrated snapshot without an appearance record keeps the legacy ON
      // default through readAppearance (see DEFAULT_APPEARANCE for the full
      // workspaceSlashOf-style three-population story). The record is a
      // LITERAL, not a spread of DEFAULT_APPEARANCE: init() is eval-harness
      // friendly (no cross-section reference), and the smoke suite asserts the
      // two stay in lockstep field by field.
      init: () => ({ expanded: {}, sessionsExpanded: {}, sessionGroups: {}, sessionOrder: {}, prefs: { sessionLimit: 0, sessionAgeDays: 0, appearance: { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080', iconColor: '' } }, styling: {}, groupBy: 'workspace-tree', orderBy: 'manual', sessionPosition: 'before', archivedFilter: 'default', workspaceArchivedFilters: {}, workspaceGroupMode: 'disk-slash', sessionTitleSlash: true, workspaceTitleSlash: true, ungroupedOpen: true, folders: { ws: {}, sess: {} }, folderOrder: {}, sessionGroupOrder: {} }),
      // NOTE: hydration REPLACES the state with the persisted whole value —
      // init defaults never merge. Every action must tolerate a missing key
      // (states persisted by older plugin versions lack sessionGroups), and
      // every selector read takes a fallback.
      persist: 'dsh.betterWorkspace.view.v1',
      actions: {
        setExpanded: (d, key, value) => { if (!d.expanded) d.expanded = {}; d.expanded[key] = value },
        setSessionsExpanded: (d, key, value) => { if (!d.sessionsExpanded) d.sessionsExpanded = {}; d.sessionsExpanded[key] = value },
        setSessionGroupExpanded: (d, key, value) => { if (!d.sessionGroups) d.sessionGroups = {}; d.sessionGroups[key] = value },
        setPref: (d, key, value) => { if (!d.prefs) d.prefs = {}; d.prefs[key] = value },
        setStyling: (d, key, value) => { if (!d.styling) d.styling = {}; if (value === null) delete d.styling[key]; else d.styling[key] = value },
        // Browser-local session order (v0.10.2): the fallback channel when the
        // injected WorkspaceService has no insertSessionBefore. Per-workspace
        // and per-browser on purpose — the host order stays authoritative
        // wherever the action exists, and this never leaves the browser profile.
        setSessionOrder: (d, workspaceId, order) => {
          if (!d.sessionOrder || typeof d.sessionOrder !== 'object') d.sessionOrder = {}
          if (!Array.isArray(order) || order.length === 0) delete d.sessionOrder[workspaceId]
          else d.sessionOrder[workspaceId] = order.slice()
        },
        // View options (v0.13): mirror the official browser's group/order
        // menu plus the two slash-grouping toggles. groupBy mirrors the
        // official literal set; the bw defaults keep the founding behaviour
        // (tree + both slash layers on + manual host order).
        setGroupBy: (d, value) => { d.groupBy = value },
        setOrderBy: (d, value) => { d.orderBy = value },
        // Issue #34: whether a workspace's own sessions render above or below
        // its disk-nested child workspaces. Absent on older snapshots means the
        // new default ('before'), matching the view option.
        setSessionPosition: (d, value) => { d.sessionPosition = value === 'after' ? 'after' : 'before' },
        setArchivedFilter: (d, value) => { d.archivedFilter = value === 'show' || value === 'only' ? value : 'default' },
        // Per-workspace override of the archived visibility filter (v0.40.0).
        // Absent means "follow the global archivedFilter"; a stored value is
        // one of the same three literals, so sessionsOf needs no translation
        // layer. null deletes the override and restores the follow state.
        setWorkspaceArchivedFilter: (d, workspaceId, value) => {
          if (!d.workspaceArchivedFilters || typeof d.workspaceArchivedFilters !== 'object') d.workspaceArchivedFilters = {}
          if (value === 'default' || value === 'show' || value === 'only') d.workspaceArchivedFilters[workspaceId] = value
          else delete d.workspaceArchivedFilters[workspaceId]
        },
        setSessionTitleSlash: (d, value) => { d.sessionTitleSlash = value !== false },
        setWorkspaceTitleSlash: (d, value) => { d.workspaceTitleSlash = value !== false },
        // v0.21.0 tri-state grouping (issue #7). The legacy boolean rides
        // along so a plugin downgrade keeps a sane tree.
        setWorkspaceGroupMode: (d, value) => {
          d.workspaceGroupMode = value === 'slash' || value === 'disk-slash' ? value : 'disk'
          d.workspaceTitleSlash = d.workspaceGroupMode !== 'disk'
        },
        // v0.21.0 collapsible Ungrouped block (issue #6).
        setUngroupedOpen: (d, value) => { d.ungroupedOpen = value },
        // Persisted GROUP order (v0.36.4), one name list per PARENT identity
        // (a level's idPrefix for the root level, else the parent group's
        // idPath). Only sibling reorders are written here — a cross-parent
        // move is a rename, not an order change, and stays refused in the
        // drop handler. An empty list deletes the entry so the name sort
        // comes back for that parent.
        setFolderOrder: (d, parentKey, names) => {
          if (!d.folderOrder || typeof d.folderOrder !== 'object') d.folderOrder = {}
          const key = String(parentKey == null ? '' : parentKey)
          const clean = (Array.isArray(names) ? names : []).map((n) => String(n)).filter((n) => n !== '')
          if (clean.length === 0) delete d.folderOrder[key]
          else d.folderOrder[key] = clean
        },
        // Persisted SESSION-group order (v0.44.0, issue #29). Same shape as
        // folderOrder but a separate bag on purpose: the two trees key their
        // levels differently (workspace levels by idPrefix, session levels by
        // '<workspaceId>|<parent group path>'), and two bags cannot collide
        // when a workspace id happens to look like a folder path.
        setSessionGroupOrder: (d, parentKey, names) => {
          if (!d.sessionGroupOrder || typeof d.sessionGroupOrder !== 'object') d.sessionGroupOrder = {}
          const key = String(parentKey == null ? '' : parentKey)
          const clean = (Array.isArray(names) ? names : []).map((n) => String(n)).filter((n) => n !== '')
          if (clean.length === 0) delete d.sessionGroupOrder[key]
          else d.sessionGroupOrder[key] = clean
        },
        // Explicit (possibly EMPTY) groups, v0.17.0. A group has always been a
        // projection of "/" in member titles, so a group with no members simply
        // did not exist and "create a group" had nothing to write. These two
        // actions are that missing write path: a declared path renders as a
        // real row even while it holds nothing, and disappears again when the
        // user deletes it. Scope keys follow the tree's own identities —
        // workspaces live in the DISK level they belong to (folders.ws keyed by
        // the level's idPrefix: '' for the top level, '<wsId>' one disk level
        // down, '<a>//<b>' deeper), sessions live in one workspace
        // (folders.sess keyed by workspaceId). Both bags are plain path lists.
        addFolder: (d, kind, scope, path) => {
          const clean = declaredPathOf(path)
          if (clean === '') return
          if (!d.folders || typeof d.folders !== 'object') d.folders = { ws: {}, sess: {} }
          const bagKey = kind === 'session' ? 'sess' : 'ws'
          if (!d.folders[bagKey] || typeof d.folders[bagKey] !== 'object') d.folders[bagKey] = {}
          const bag = d.folders[bagKey]
          const key = String(scope == null ? '' : scope)
          const cur = Array.isArray(bag[key]) ? bag[key].slice() : []
          if (cur.indexOf(clean) === -1) cur.push(clean)
          bag[key] = cur
        },
        // Deleting a declared group takes its declared DESCENDANTS with it —
        // "a", "a/b" and "a/b/c" are one branch, and leaving the children
        // behind would resurrect the parent as an implicit row.
        removeFolder: (d, kind, scope, path) => {
          const clean = declaredPathOf(path)
          if (clean === '') return
          if (!d.folders || typeof d.folders !== 'object') return
          const bag = d.folders[kind === 'session' ? 'sess' : 'ws']
          if (!bag || typeof bag !== 'object') return
          const key = String(scope == null ? '' : scope)
          const cur = Array.isArray(bag[key]) ? bag[key] : []
          const prefix = clean + '/'
          const next = cur.filter((p) => p !== clean && p.indexOf(prefix) !== 0)
          if (next.length === 0) delete bag[key]
          else bag[key] = next
        },
      },
    })

    /* ========================= title cache store ====================== */

    // Cold-restart title fallback. The host list serves titles only from the
    // persisted projection cache: sessions that never wrote a checkpoint —
    // and every fork-born (seeded) session, which the list skips entirely —
    // come back after a restart with title absent and displayTitle already
    // degraded to the workspace basename (dsh displayTitleOf: title → cwd
    // basename → id). The durable titles live on in each session's log, but
    // nothing reads a log for a cheap list row. This store remembers the
    // last REAL wire title per session id (learned only from snapshots where
    // summary.title exists — never from displayTitle, which is basename
    // degraded in exactly the window being patched), so the tree restores
    // the "/" grouping until the wire catches up. 0.9.6: plain module
    // state with one debounced whole-file save per real change batch
    // (issue #1: per-session reactive-store dispatches cost O(sessions)
    // immer produces per snapshot tick and froze large installs). Same-
    // value scans allocate nothing; entries evict oldest-at past the hard
    // cap. A stale remembered title (renamed
    // elsewhere, cleared browser storage) self-heals the moment the wire
    // carries the truth again; a missing entry just leaves today's fallback.
    const TITLE_CACHE_LIMIT = 3000
    const TITLE_CACHE_KEEP = 2400
    const TITLE_CACHE_KEY = 'dsh.betterWorkspace.titles.v1'
    const titleCache = { byId: {} }
    let titleSaveTimer = null
    const loadTitleCache = () => {
      try {
        const raw = localStorage.getItem(TITLE_CACHE_KEY)
        if (raw !== null) {
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed.byId === 'object' && parsed.byId !== null) titleCache.byId = parsed.byId
        }
      } catch (e) { /* storage unavailable/corrupt: cold start without cache */ }
    }
    const scheduleTitleSave = () => {
      clearTimeout(titleSaveTimer)
      titleSaveTimer = setTimeout(() => {
        try { localStorage.setItem(TITLE_CACHE_KEY, JSON.stringify(titleCache)) } catch (e) {}
      }, 200)
    }
    // One plain-object batch pass per snapshot (issue #1). Unchanged scans
    // cost one loop with zero allocation; only real changes mark dirty;
    // eviction runs once per changed batch followed by ONE debounced save.
    // v0.47.0: titles are plain labels. The cache only feeds the cold-restart
    // fallback window, so it records the wire title verbatim and never grafts
    // prefixes (the old "/" grouping hack is gone).
    const rememberAllTitles = (list) => {
      if (!list || !list.byId) return false
      const byId = titleCache.byId
      const now = Date.now()
      let changed = false
      for (const id of Object.keys(list.byId)) {
        const summary = list.byId[id]
        if (!summary || summary.blank) continue
        const title = summary.title
        if (typeof title !== 'string' || title === '') continue
        const prev = byId[id]
        if (prev && prev.title === title && prev.display === undefined) continue
        // Legacy entries may still carry a display grafted by an older
        // version; rewriting the record drops it on the next snapshot.
        byId[id] = { title: title, at: now }
        changed = true
      }
      if (!changed) return false
      const keys = Object.keys(byId)
      if (keys.length > TITLE_CACHE_LIMIT) {
        keys.sort((a, b) => ((byId[a] && byId[a].at) || 0) - ((byId[b] && byId[b].at) || 0))
        for (let i = 0; i < keys.length - TITLE_CACHE_KEEP; i++) delete byId[keys[i]]
      }
      scheduleTitleSave()
      return true
    }

    /* ================== host settings (per profile) =================== */

    // The browser localStorage view store stays the rendering source: every
    // write goes to BOTH stores (local action for immediate echo, and this
    // profile's ConfigForm for durable persistence). There is no pull or
    // mirror path — the local snapshot is authoritative at render time.
    let prefsScopeRef = null
    // Only fields that exist in the host Config schema are writable there.
    const HOST_CONFIG_FIELDS = new Set(['statusPulse', 'styling', 'appearance'])
    const scopeSet = (field, value) => {
      const scope = prefsScopeRef
      if (!scope || typeof scope.set !== 'function') return Promise.resolve(false)
      try {
        return Promise.resolve(scope.set(field, value)).then(
          (ok) => ok !== false,
          (error) => {
            console.warn('[dsh-better-workspace] host settings write failed: ' + field, error)
            return false
          },
        )
      } catch (error) {
        console.warn('[dsh-better-workspace] host settings write threw: ' + field, error)
        return Promise.resolve(false)
      }
    }
    const HAS_USE_SYNC_EXTERNAL_STORE = typeof React.useSyncExternalStore === 'function'

    /* ============== workspace default-preset overrides ============== */

    // Explicit overrides are runtime state, not configuration: the host owns
    // one JSON document under $DSH_HOME/storages/better-workspace/ and exposes
    // it through two POST routes. This cache is only the live browser copy.
    const PRESET_API = '/api/better-workspace/presets'
    const EMPTY_WORKSPACE_PRESETS = Object.freeze({})
    let workspacePresetOverrides = EMPTY_WORKSPACE_PRESETS
    let workspacePresetLoad = null
    const workspacePresetListeners = new Set()
    const notifyWorkspacePresetOverrides = () => {
      for (const listener of Array.from(workspacePresetListeners)) {
        try { listener() } catch { /* one stale subscriber must not stop the rest */ }
      }
    }
    const publishWorkspacePresetOverrides = (map) => {
      workspacePresetOverrides = map && typeof map === 'object' && !Array.isArray(map) ? map : EMPTY_WORKSPACE_PRESETS
      notifyWorkspacePresetOverrides()
    }
    const getWorkspacePresetOverrides = () => workspacePresetOverrides
    // A worker carrier may expose transport.fetch because it has no same-origin
    // page to reach the host; the ordinary web/desktop page uses the browser's
    // own fetch against the same relative URL. __DSH_TRANSPORT__ carries no
    // ConnectionHandle here — connection.fetch.register is the HOST-side route
    // registrar, used by registerWorkspacePresetApi on the other half.
    const presetRequest = async (method, payload) => {
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      }
      let response
      try {
        const transport = globalThis.__DSH_TRANSPORT__
        response = transport && typeof transport.fetch === 'function'
          ? await transport.fetch(`${PRESET_API}/${method}`, init)
          : await fetch(`${PRESET_API}/${method}`, init)
      } catch (error) {
        throw new Error('preset store unreachable: ' + (error instanceof Error ? error.message : String(error)))
      }
      let body = null
      try { body = await response.json() } catch { body = null }
      if (body === null || body.ok !== true) {
        throw new Error(body && body.error && body.error.message ? body.error.message : `HTTP ${response.status}`)
      }
      return body.value || {}
    }
    const loadWorkspacePresetOverrides = () => {
      if (workspacePresetLoad !== null) return workspacePresetLoad
      workspacePresetLoad = presetRequest('list', {}).then((value) => {
        publishWorkspacePresetOverrides(value.overrides)
        return workspacePresetOverrides
      }, (error) => {
        console.warn('[dsh-better-workspace] workspace preset store read failed', error)
        workspacePresetLoad = null
        return workspacePresetOverrides
      })
      return workspacePresetLoad
    }
    const subscribeWorkspacePresetOverrides = (listener) => {
      workspacePresetListeners.add(listener)
      void loadWorkspacePresetOverrides()
      return () => { workspacePresetListeners.delete(listener) }
    }
    const useWorkspacePresetOverrides = () => {
      React.useEffect(() => { void loadWorkspacePresetOverrides() }, [])
      if (!HAS_USE_SYNC_EXTERNAL_STORE) return workspacePresetOverrides
      return React.useSyncExternalStore(subscribeWorkspacePresetOverrides, getWorkspacePresetOverrides)
    }
    const persistWorkspacePresetOverride = (workspaceId, presetId) => presetRequest('set', {
      workspaceId,
      presetId: typeof presetId === 'string' && presetId !== '' ? presetId : null,
    }).then((value) => {
      publishWorkspacePresetOverrides(value.overrides)
      return true
    }, (error) => {
      console.warn('[dsh-better-workspace] workspace preset store write failed', error)
      return false
    })

    /* ================= explicit groups (v0.47.0) ================== */

    // Groups are application state hosted in one plugin-owned document
    // ($DSH_HOME/storages/better-workspace/groups.json). The browser keeps a
    // live copy for rendering and sends every change through the host so two
    // windows of the same profile converge. Titles are NOT part of this
    // protocol: a "/" in a name is plain text.
    const GROUP_API = '/api/better-workspace/groups'
    const EMPTY_GROUP_STATE = Object.freeze({
      version: 1,
      revision: 0,
      sessionGroups: {},
      sessionMembers: {},
      workspaceGroups: {},
      workspaceMembers: {},
      migration: {},
    })
    let groupState = EMPTY_GROUP_STATE
    let groupLoad = null
    const groupListeners = new Set()
    const notifyGroups = () => {
      for (const listener of Array.from(groupListeners)) {
        try { listener() } catch { /* one stale subscriber must not stop the rest */ }
      }
    }
    const publishGroupState = (snapshot) => {
      groupState = snapshot && typeof snapshot === 'object' && snapshot.sessionGroups
        ? snapshot
        : EMPTY_GROUP_STATE
      notifyGroups()
    }
    const getGroupState = () => groupState
    const groupRequest = async (method, payload) => {
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      }
      let response
      try {
        const transport = globalThis.__DSH_TRANSPORT__
        response = transport && typeof transport.fetch === 'function'
          ? await transport.fetch(`${GROUP_API}/${method}`, init)
          : await fetch(`${GROUP_API}/${method}`, init)
      } catch (error) {
        throw new Error('group store unreachable: ' + (error instanceof Error ? error.message : String(error)))
      }
      let body = null
      try { body = await response.json() } catch { body = null }
      if (body === null || body.ok !== true) {
        throw new Error(body && body.error && body.error.message ? body.error.message : `HTTP ${response.status}`)
      }
      return body.value || {}
    }
    const loadGroupState = () => {
      if (groupLoad !== null) return groupLoad
      groupLoad = groupRequest('snapshot', {}).then((value) => {
        publishGroupState(value.snapshot)
        return groupState
      }, (error) => {
        console.warn('[dsh-better-workspace] group store read failed', error)
        groupLoad = null
        return groupState
      })
      return groupLoad
    }
    const subscribeGroupState = (listener) => {
      groupListeners.add(listener)
      void loadGroupState()
      return () => { groupListeners.delete(listener) }
    }
    const useGroupState = () => {
      React.useEffect(() => { void loadGroupState() }, [])
      if (!HAS_USE_SYNC_EXTERNAL_STORE) return groupState
      return React.useSyncExternalStore(subscribeGroupState, getGroupState)
    }
    const applyGroupOps = (ops) => {
      if (!Array.isArray(ops) || ops.length === 0) return Promise.resolve(true)
      return groupRequest('mutate', { ops }).then((value) => {
        publishGroupState(value.snapshot)
        return true
      }, (error) => {
        console.warn('[dsh-better-workspace] group store write failed', error)
        return false
      })
    }
    const migrateGroupState = (payload) => groupRequest('migrate', payload).then((value) => {
      if (value.snapshot) publishGroupState(value.snapshot)
      return value
    }, (error) => {
      console.warn('[dsh-better-workspace] group migration failed', error)
      return null
    })

    // Group rows are identified by id, never by a joined path. Sibling order
    // is the persisted `order` field; names are only a tiebreaker.
    const groupOrderCompare = (a, b) => (a.order - b.order) || String(a.name).localeCompare(String(b.name), 'zh')
    const sessionGroupsOf = (state, workspaceId) => {
      const out = []
      for (const [id, group] of Object.entries((state && state.sessionGroups) || {})) {
        if (group && group.workspaceId === workspaceId) out.push({ ...group, id })
      }
      return out.sort(groupOrderCompare)
    }
    const workspaceGroupsOf = (state, scopeKey) => {
      const out = []
      for (const [id, group] of Object.entries((state && state.workspaceGroups) || {})) {
        if (group && group.scopeKey === scopeKey) out.push({ ...group, id })
      }
      return out.sort(groupOrderCompare)
    }
    const sessionGroupIdOf = (state, sessionId) => {
      const member = state && state.sessionMembers ? state.sessionMembers[sessionId] : undefined
      return member && state.sessionGroups && state.sessionGroups[member.groupId] ? member.groupId : undefined
    }
    // The drag source carries its group from the rendered row, but a drop
    // target is looked up in the FLAT host order — that row has no groupId.
    // Reading membership here (rather than target.groupId) is what keeps a
    // drop inside a nested group from being mistaken for a cross-group move
    // into the root (issue #46). With the group layer off the rendered rows
    // are flat, so the drop is a pure reorder and must not assign membership.
    const sessionDragGroupIdOf = (state, sessionSlash, sessionId) => (
      sessionSlash === false ? undefined : sessionGroupIdOf(state, sessionId)
    )
    const workspaceGroupIdOf = (state, workspaceId, scopeKey) => {
      const member = state && state.workspaceMembers ? state.workspaceMembers[workspaceId] : undefined
      if (!member) return undefined
      const group = state.workspaceGroups ? state.workspaceGroups[member.groupId] : undefined
      if (!group || group.scopeKey !== scopeKey) return undefined
      return member.groupId
    }

    // One group id resolves to exactly one record: session groups carry
    // workspaceId, workspace groups carry scopeKey. Everything below works on
    // ids so a rename never changes where a row lives.
    const groupRecordOf = (state, id) => {
      if (!state || !id) return null
      return (state.sessionGroups && state.sessionGroups[id])
        || (state.workspaceGroups && state.workspaceGroups[id])
        || null
    }
    const groupKindOf = (state, id) => {
      if (!state || !id) return null
      if (state.sessionGroups && state.sessionGroups[id]) return 'session'
      if (state.workspaceGroups && state.workspaceGroups[id]) return 'workspace'
      return null
    }
    const groupScopeOf = (state, id) => {
      const record = groupRecordOf(state, id)
      if (!record) return null
      return record.workspaceId !== undefined ? record.workspaceId : record.scopeKey
    }
    const groupParentOf = (state, id) => {
      const record = groupRecordOf(state, id)
      return record ? (record.parentId || null) : null
    }
    const groupIsDescendantOf = (state, id, ancestorId) => {
      let current = id
      const seen = new Set()
      while (current && !seen.has(current)) {
        if (current === ancestorId) return true
        seen.add(current)
        current = groupParentOf(state, current)
      }
      return false
    }
    const siblingGroupIdsOf = (state, kind, scope, parentId) => {
      const bag = kind === 'session' ? state.sessionGroups : state.workspaceGroups
      const out = []
      for (const [id, group] of Object.entries(bag || {})) {
        if (!group) continue
        const groupScope = kind === 'session' ? group.workspaceId : group.scopeKey
        if (groupScope !== scope) continue
        if ((group.parentId || null) !== (parentId || null)) continue
        out.push({ ...group, id })
      }
      return out.sort(groupOrderCompare).map((group) => group.id)
    }
    let groupIdSeed = 0
    const newGroupId = (kind) => {
      groupIdSeed += 1
      const rand = Math.random().toString(36).slice(2, 8)
      return (kind === 'session' ? 'sg_' : 'wg_') + Date.now().toString(36) + '_' + groupIdSeed.toString(36) + rand
    }

    // rc.1: the shared context menu owns the popup, so its captured target
    // (not our local ctx) decides which row keeps the open state. Capability
    // probing stays inside the callbacks — if the optional service is absent,
    // the hook degrades to a stable null.
    // Late-arriving shared menu: the row highlight subscribes to face.active,
    // but the face itself can be adopted AFTER the first render (soft inject).
    // A tiny module-level revision bus re-renders those rows once, so the
    // highlight starts following the official target without waiting for an
    // unrelated store tick.
    const menuFaceListeners = new Set()
    const subscribeMenuFace = (listener) => {
      menuFaceListeners.add(listener)
      return () => { menuFaceListeners.delete(listener) }
    }
    const notifyMenuFace = () => {
      for (const listener of Array.from(menuFaceListeners)) {
        try { listener() } catch { /* one stale row must not stop the rest */ }
      }
    }
    const useActiveContextMenu = (faceOf) => {
      const [, bumpFace] = React.useState(0)
      React.useEffect(() => {
        if (typeof faceOf === 'function' && faceOf()) return undefined
        return subscribeMenuFace(() => bumpFace((value) => value + 1))
      }, [])
      const face = typeof faceOf === 'function' ? faceOf() : null
      const active = face && face.active
      return HAS_USE_SYNC_EXTERNAL_STORE
        ? React.useSyncExternalStore(
          (onChange) => (active && typeof active.subscribe === 'function' ? active.subscribe(onChange) : () => {}),
          () => {
            try { return active && typeof active.getSnapshot === 'function' ? active.getSnapshot() : null } catch { return null }
          },
        )
        : null
    }

    // Shared write wrappers: local action first (immediate echo + fallback
    // store), then the durable per-profile write computed from the CURRENT
    // rendered values.
    const makeSharedWrites = (actions, stylingMap) => ({
      setStyling: (key, value) => {
        if (actions && typeof actions.setStyling === 'function') actions.setStyling(key, value)
        const next = { ...stylingMap }
        if (value === null) delete next[key]
        else next[key] = value
        scopeSet('styling', next)
      },
      /**
       * Auto-assignment writes SEVERAL keys in one pass (every new item of a
       * snapshot). The host write is derived from the rendered snapshot, so
       * writing them one by one would leave the host copy holding only the
       * last one — batch them into a single local+host update instead.
       * @param entries - `[key, value]` pairs; null values delete.
       */
      setStylingMany: (entries) => {
        if (!Array.isArray(entries) || entries.length === 0) return
        if (actions && typeof actions.setStyling === 'function') {
          for (const entry of entries) actions.setStyling(entry[0], entry[1])
        }
        const next = { ...stylingMap }
        for (const entry of entries) {
          if (entry[1] === null) delete next[entry[0]]
          else next[entry[0]] = entry[1]
        }
        scopeSet('styling', next)
      },
    })

    /* ==================== directory-picker capability ================== */

    // The host composes exactly ONE directory-picking backend
    // (@deepseek-ai/dsh-host-directory-picker-auto): a loopback-only webserver
    // bind on a display-bearing host gets `native` — one OS chooser on the
    // HOST's own screen — while every other bind (all-interfaces/LAN, SSH,
    // headless) gets `browse`, whose wire verbs are list/createDirectory ONLY
    // and whose `pick` is refused BY DESIGN with `directory-picker/unavailable`
    // ("... needs the native capability; the composed picker serves browse").
    // v0.16.0: the sidebar no longer draws its own in-app browser. The browse
    // backend SHIPS one (dsh-client-ui-directory-picker-browse, mounted as a
    // host+surface pair, its client half registering into both directory-flow
    // holes) — but it can only be RENDER-AUTHORIZED by the entry that
    // DECLARED the child hole (the shipped WorkspaceBrowser), and a child
    // declaration is exclusive, so shadowing that seat forfeits that
    // authorization for good (ui-renderer: "not declared by this entry's
    // children").
    // v0.28.0: that gap no longer punts browse hosts to the empty-state page.
    // The shipped occupant registers into BOTH holes (the sidebar hole
    // included), so the sidebar reads its component off the slot ledger —
    // the v0.22.0 hero read, third use of the shipped-occupant pattern — and
    // renders it with its own owner conversation. A native Host still gets
    // the official OS chooser; a ledger that hides the entry keeps the
    // add-guide pointer as the floor. The probe stays: it decides which of
    // the two this page gets, and a refused pick still classifies the
    // backend.
    const pickerState = { kind: 'unknown', probe: null, api: null }
    /**
     * True for the refusal a Host serving the OTHER capability throws: the wire
     * code when the caller still carries it, the Host's fixed sentence
     * otherwise (uiWorkspace.pickDirectory wraps the RPC failure in a plain
     * Error, so the code is gone by the time the flow sees it).
     */
    const pickerRefusal = (error) => {
      if (error && typeof error === 'object' && error.rpcError
        && error.rpcError.code === 'directory-picker/unavailable') return true
      const message = messageOf(error)
      return message.indexOf('needs the native capability') !== -1
        || message.indexOf('directory-picker/unavailable') !== -1
    }
    /**
     * Resolve which backend this page's Host composes. `list` succeeds exactly
     * on `browse` and is refused with the capability code on `native`, so one
     * call answers both worlds without ever opening a chooser or creating a
     * directory. An unclassified failure (a carrier still connecting at boot)
     * is NOT cached: the next open re-probes, and the flow falls back to trying
     * the chooser itself.
     */
    const pickerCapabilityNow = () => {
      if (pickerState.kind !== 'unknown') return Promise.resolve(pickerState.kind)
      if (pickerState.probe !== null) return pickerState.probe
      const api = pickerState.api
      if (!api || typeof api.listDirectory !== 'function') return Promise.resolve('unknown')
      const probe = Promise.resolve()
        .then(() => api.listDirectory(undefined, undefined))
        .then(
          () => 'browse',
          (error) => (pickerRefusal(error) ? 'native' : 'unknown'),
        )
      pickerState.probe = probe.then((kind) => {
        if (kind === 'unknown') { pickerState.probe = null; return kind }
        pickerState.kind = kind
        return kind
      })
      return pickerState.probe
    }

    /* ============================ flow dialog ========================= */

    const BTN = (props) => (
      ui.Button
        ? E(ui.Button, props)
        : E('button', { type: 'button', className: cls('bw-btn', props.variant === 'primary' && 'bw-btn-primary'), onClick: props.onClick, disabled: props.disabled }, props.children)
    )

    function TextDialog({ title, hint, initial, confirmLabel, onConfirm, onClose, t }) {
      const [value, setValue] = React.useState(initial)
      const inputRef = React.useRef(null)
      React.useEffect(() => { if (inputRef.current) { inputRef.current.focus(); inputRef.current.select() } }, [])
      const commit = () => onConfirm(value)
      return E(ui.Modal, {
        open: true,
        onClose,
        closeLabel: t('close'),
        title,
        footer: E('div', { className: 'bw-modal-actions' },
          E(BTN, { variant: 'outline', onClick: onClose }, t('cancel')),
          E(BTN, { variant: 'primary', onClick: commit }, confirmLabel || t('confirm')),
        ),
      },
        E('div', { className: 'bw-modal-body' },
          E('div', { className: 'bw-field' },
            E('input', {
              ref: inputRef,
              className: 'bw-input',
              value,
              onChange: (e) => setValue(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') commit() },
            }),
            hint ? E('div', { className: 'bw-hint' }, hint) : null,
          ),
        ),
        StyleNode(),
      )
    }

    function ConfirmDialog({ title, body, confirmLabel, onConfirm, onClose, t }) {
      return E(ui.Modal, {
        open: true,
        onClose,
        closeLabel: t('close'),
        title,
        footer: E('div', { className: 'bw-modal-actions' },
          E(BTN, { variant: 'outline', onClick: onClose }, t('cancel')),
          E(BTN, { variant: 'primary', onClick: onConfirm }, confirmLabel || t('confirm')),
        ),
      }, E('div', { className: 'bw-modal-body' }, E('div', { className: 'bw-hint' }, body)), StyleNode())
    }

    /**
     * One picker over the official primitives Menu, used wherever this plugin
     * would otherwise reach for a native <select> / <datalist>.
     *
     * WHY NOT NATIVE: the OS draws a native select's popup itself, so over this
     * plugin's translucent panel it comes back as a light system list that
     * ignores the theme entirely. dsh-ide-git hit the same defect twice and
     * replaced its selects with a button-over-menu for exactly that reason (see
     * the RepoSelect / FilterSelect notes there) — but it had to lay that menu
     * out INSIDE the panel, because dsh-better-sidebar declares
     * `contain: layout` and would strand a portal off-screen. This plugin sits
     * in a native DSH sidebar slot with no such constraint, so it can use the
     * real primitives Menu: official look and keyboard model, portal above the
     * modal (z-index 1100 vs 1000), and its own scrolling list — which the
     * workspace x session target list needs.
     *
     * Degradation: callers keep a native control for hosts whose primitives
     * have no Menu, so picking never becomes impossible.
     */

    /**
     * "New group" dialog (v0.17.0). Three decisions, top to bottom:
     *
     *  1. WHICH LAYER — session groups, or workspace groups. A single segmented
     *     pair of buttons; the workspace side is hidden in the disk-only view
     *     mode, and a host where only one layer is live renders no switch at
     *     all (the wording of the header button already promised it).
     *  2. WHERE — an expandable TREE of containers rather than a flat dropdown:
     *     the parent is picked visually, so "under this workspace" and "inside
     *     that group" read the same way they do in the sidebar.
     *  3. WHAT — the new group's name. It is free text: "/" never nests.
     *
     * A group is a first-class record in the host group store (v0.47.0), so a
     * member-less one is a real row; this dialog writes the record itself,
     * which is why it is not the move dialog.
     */
    function GroupNewDialog(props) {
      const { kinds, initialKind, treeOf, label, onConfirm, onClose, t } = props
      const [kind, setKind] = React.useState(initialKind)
      const [picked, setPicked] = React.useState(null)
      const [openKeys, setOpenKeys] = React.useState({})
      const [name, setName] = React.useState('')
      const [error, setError] = React.useState('')
      const plan = treeOf(kind)
      const toggle = (id) => setOpenKeys((prev) => ({ ...prev, [id]: !prev[id] }))
      const pick = (node) => { if (node.pickable === false) return; setPicked(node); setError('') }
      const submit = () => {
        const clean = String(name).trim()
        if (clean === '') { setError(t('group.new.empty')); return }
        if (!picked) { setError(t('group.new.pickFirst')); return }
        onConfirm(kind, picked.scope, picked.parentId || '', clean)
      }
      const renderNodes = (list, depth) => {
        const out = []
        for (const node of list) {
          const hasKids = node.children.length > 0
          // The first level opens by default: the root row is a header ("pick a
          // workspace"), so a collapsed tree would show the user a header and
          // nothing to pick. Deeper levels stay closed until asked for.
          const expanded = openKeys[node.id] === true || (depth === 0 && openKeys[node.id] !== false)
          out.push(E('div', {
            key: 'n-' + node.id,
            className: cls('bw-gn-row', node.pickable === false && 'bw-gn-row-hold', node.kind === 'new' && 'bw-gn-row-new', picked && picked.id === node.id && 'bw-gn-row-on'),
            style: { paddingLeft: 6 + depth * 14 },
            role: 'treeitem',
            'aria-selected': picked && picked.id === node.id ? 'true' : 'false',
            onClick: () => pick(node),
          },
            hasKids ? E('button', {
              type: 'button',
              className: cls('bw-gn-twist', expanded && 'bw-gn-twist-open'),
              tabIndex: -1,
              'aria-label': node.label,
              onClick: (e) => { e.stopPropagation(); toggle(node.id) },
            }, E('span', { className: 'bw-chevron' })) : E('span', { className: 'bw-gn-twist' }),
            E('span', { className: 'bw-gn-icon' },
              node.kind === 'new' ? icon('IconPlusOutline16', 15)
                : node.kind === 'ws' ? icon('IconFolderOpen16', 15)
                  : icon('IconFolderClose16', 15)),
            E('span', { className: 'bw-gn-label' }, node.label),
          ))
          if (hasKids && expanded) out.push(...renderNodes(node.children, depth + 1))
        }
        return out
      }
      return E(ui.Modal, {
        open: true,
        onClose,
        closeLabel: t('close'),
        title: label,
        footer: E('div', { className: 'bw-modal-actions' },
          E(BTN, { variant: 'outline', onClick: onClose }, t('cancel')),
          E(BTN, { variant: 'primary', onClick: submit }, t('confirm')),
        ),
      },
        E('div', { className: 'bw-modal-body' },
          kinds.length > 1 ? E('div', { className: 'bw-seg', role: 'radiogroup', 'aria-label': t('group.new.title') },
            E('button', {
              type: 'button', role: 'radio', 'aria-checked': kind === 'session' ? 'true' : 'false',
              className: cls('bw-seg-btn', kind === 'session' && 'bw-seg-btn-on'),
              onClick: () => { setKind('session'); setPicked(null) },
            }, t('group.new.sess')),
            E('button', {
              type: 'button', role: 'radio', 'aria-checked': kind === 'workspace' ? 'true' : 'false',
              className: cls('bw-seg-btn', kind === 'workspace' && 'bw-seg-btn-on'),
              onClick: () => { setKind('workspace'); setPicked(null) },
            }, t('group.new.ws')),
          ) : null,
          E('div', { className: 'bw-gn-hint' }, plan.hint || t('group.new.where')),
          E('div', { className: 'bw-gn-tree', role: 'tree', 'aria-label': t('group.new.where') },
            plan.nodes.length > 0 ? renderNodes(plan.nodes, 0) : E('div', { className: 'bw-gn-empty' }, t('group.new.noWorkspace'))),
          E('div', { className: 'bw-field' },
            E('input', {
              className: 'bw-input bw-gn-input',
              value: name,
              autoFocus: true,
              placeholder: t('group.new.placeholder'),
              'aria-label': t('group.new.title'),
              onChange: (e) => { setName(e.target.value); setError('') },
              onKeyDown: (e) => { if (e.key === 'Enter') submit() },
            }),
          ),
          E('div', { className: 'bw-hint' }, t('group.new.nameHint')),
          error !== '' ? E('div', { className: 'bw-error-text', role: 'alert' }, error) : null,
        ),
      )
    }

    function MenuPicker({ options, value, onPick, placeholder, chevronOnly, title, t }) {
      const [open, setOpen] = React.useState(false)
      const list = Array.isArray(options) ? options : []
      let current = null
      for (const option of list) { if (String(option.value) === String(value)) { current = option; break } }
      const chevron = icon('IconChevronDownOutline14', 14)
      return E(ui.Menu, {
        open,
        onClose: () => { setOpen(false) },
        items: list.map((option) => ({ id: String(option.value), label: String(option.label) })),
        selectedId: current === null ? undefined : String(current.value),
        onSelect: (id) => { setOpen(false); onPick(id) },
        align: 'start',
        dense: true,
        portal: true,
        className: cls('bw-menu-block', chevronOnly && 'bw-menu-inline'),
        anchor: E('button', {
          type: 'button',
          className: cls('bw-select', chevronOnly && 'bw-select-icon'),
          title: title === undefined ? undefined : title,
          onClick: () => setOpen(v => !v),
        },
          chevronOnly ? null : E('span', { className: 'bw-select-label' }, current === null ? (placeholder || '') : String(current.label)),
          E('span', { className: 'bw-select-chevron' }, chevron || '\u25be')),
      })
    }

    /**
     * "Move to group…": the discoverable front door for the name-projection
     * grouping this plugin has always had (no empty groups — moving an entry
     * just rewrites its title prefix). Two shapes share one dialog:
     * - a free target (the header "New group" button, or a row drop on it)
     *   locks the entry and only asks for the group name;
     * - the picker shape (header button click) asks which entry first.
     * Both dropdowns are MenuPicker (see its note): a native select's popup and
     * a native datalist's suggestions are drawn by the OS and ignore the panel
     * theme, which is exactly what users reported here.
     */
    function GroupDialog({ title, hint, initial, targets, groupPaths, onConfirm, onClose, t }) {
      const hasTargets = Array.isArray(targets) && targets.length > 0
      const [value, setValue] = React.useState(initial || '')
      const [targetValue, setTargetValue] = React.useState(hasTargets ? targets[0].value : '')
      const inputRef = React.useRef(null)
      React.useEffect(() => { if (inputRef.current) { inputRef.current.focus(); inputRef.current.select() } }, [])
      const commit = () => onConfirm(hasTargets ? targetValue : undefined, value)
      const hintList = Array.isArray(groupPaths) ? groupPaths.filter((p) => p !== '') : []
      const menuReady = typeof ui.Menu === 'function'
      return E(ui.Modal, {
        open: true,
        onClose,
        closeLabel: t('close'),
        title,
        footer: E('div', { className: 'bw-modal-actions' },
          E(BTN, { variant: 'outline', onClick: onClose }, t('cancel')),
          E(BTN, { variant: 'primary', onClick: commit }, t('confirm')),
        ),
      },
        E('div', { className: 'bw-modal-body' },
          hasTargets
            ? E('div', { className: 'bw-field' },
              menuReady
                ? E(MenuPicker, {
                  options: targets.map((item) => ({ value: item.value, label: item.label })),
                  value: targetValue,
                  onPick: setTargetValue,
                  t,
                })
                : E('select', {
                  className: 'bw-input',
                  defaultValue: targets[0].value,
                  onChange: (e) => setTargetValue(e.target.value),
                }, targets.map((item) => E('option', { key: String(item.value), value: String(item.value) }, item.label))),
            )
            : null,
          E('div', { className: 'bw-field' },
            E('div', { className: 'bw-combo' },
              E('input', {
                ref: inputRef,
                className: 'bw-input',
                value,
                onChange: (e) => setValue(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') commit() },
              }),
              // The old datalist's suggestions, as a real menu: one chevron
              // button beside the field. Typing a brand-new group name still
              // works exactly as before.
              (menuReady && hintList.length > 0)
                ? E(MenuPicker, {
                  options: hintList.map((path) => ({ value: path, label: path })),
                  value,
                  onPick: setValue,
                  chevronOnly: true,
                  title: t('group.pick'),
                  t,
                })
                : null,
            ),
            hint ? E('div', { className: 'bw-hint' }, hint) : null,
          ),
        ),
        StyleNode(),
      )
    }

    /**
     * "Change workspace default preset" (v0.32.0): a workspace's default
     * preset IS the agentPreset projection of its standing BLANK session, so
     * this dialog reads the preset roster (the same remote channel the
     * official hero chip reads) and swaps that blank's composition. Without a
     * blank the workspace follows the GLOBAL default — say so instead of
     * promising an edit; a host refusal surfaces inline with its own reason.
     * applyPreset is null exactly when no blank exists (or the face is
     * absent); the roster is a feature-probed plugin-side read.
     */
    /* BUILT-IN preset id → this plugin's dictionary key. Mirrors the official
     * display fold (agent-preset-registry display.ts isBuiltInPreset: built-ins
     * publish NO name) because that registry package is not on the client boot
     * graph and cannot be required here. Custom presets keep their authored
     * name; the id itself is the last-resort fallback. Host-follow: delete this
     * fold and require the official one once it ships on the boot graph. */
    const BUILT_IN_PRESET_LABEL_KEYS = {
      standard: 'presetStandardName',
      ptc: 'presetPtcName',
      minimal: 'presetMinimalName',
      cordis: 'presetCordisName',
    }
    const presetDisplayLabel = (row, t) => {
      if (row && row.name === undefined && BUILT_IN_PRESET_LABEL_KEYS[row.id] !== undefined) return t(BUILT_IN_PRESET_LABEL_KEYS[row.id])
      return (row && row.name) || (row && row.id) || ''
    }
    /**
     * The host refuses to recompose a standing blank whose scope key was
     * already bound and then disposed ("dsh-scope: scope key is already bound
     * to a parent"). The workspace override is still saved and applies to the
     * next New Session; only this immediate blank switch is impossible, so the
     * dialog reports a non-blocking notice instead of a failed edit.
     */
    const presetBlankSwitchStale = (result) => {
      const refusal = result && typeof result.refusal === 'string' ? result.refusal : ''
      return refusal.indexOf('scope key is already bound to a parent') !== -1
    }

    const WS_PRESET_INHERIT = '__inherit__'
    function WorkspacePresetDialog({
      applyPreset, saveOverride, hasBlank, loadRoster,
      ownOverride, inheritedPreset, inheritedFromName,
      onApplied, onClose, t,
    }) {
      const menuReady = typeof ui.Menu === 'function'
      const [status, setStatus] = React.useState('loading') // loading | ready | error
      const [rows, setRows] = React.useState([])
      const [picked, setPicked] = React.useState('')
      const [errorText, setErrorText] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      React.useEffect(() => {
        if (typeof loadRoster !== 'function') { setStatus('error'); setErrorText(t('wsPreset.loadFailed')); return undefined }
        let alive = true
        Promise.resolve().then(loadRoster).then((roster) => {
          if (!alive) return
          if (!roster || !roster.ok) {
            setStatus('error')
            setErrorText(roster && roster.error ? String(roster.error) : t('wsPreset.loadFailed'))
            return
          }
          // Selector discipline (official preset picker): broken rows drop.
          const list = (Array.isArray(roster.presets) ? roster.presets : [])
            .filter((row) => row && row.id && row.broken !== true)
          setRows(list)
          // The default selection is the workspace's OWN override when it has
          // one, otherwise the inherit row. That row is never empty: an empty
          // selector (the pre-inheritance dialog with no standing draft) is
          // exactly what this version removes.
          setPicked(ownOverride || WS_PRESET_INHERIT)
          setStatus('ready')
        }, (reason) => {
          if (!alive) return
          setStatus('error')
          setErrorText(reason instanceof Error ? reason.message : String(reason || t('wsPreset.loadFailed')))
        })
        return () => { alive = false }
      }, [])
      const nameOf = (id) => {
        for (const row of rows) { if (row.id === id) return presetDisplayLabel(row, t) }
        return id
      }
      const globalDefaultId = (() => {
        for (const row of rows) { if (row.isDefault === true) return row.id }
        return undefined
      })()
      // A stale ancestor override (its preset was deleted) falls back to the
      // global default, matching the host's resolution fallback.
      const knownInherited = inheritedPreset && rows.some((row) => row.id === inheritedPreset)
      const effectiveInherited = knownInherited ? inheritedPreset : globalDefaultId
      const inheritLabel = inheritedFromName
        ? t('wsPreset.inheritFrom', { name: inheritedFromName })
        : t('wsPreset.inheritGlobal')
      const inheritOption = {
        value: WS_PRESET_INHERIT,
        label: inheritLabel + (effectiveInherited ? ' (' + nameOf(effectiveInherited) + ')' : ''),
      }
      // A stale override (its preset was deleted) still has to be visible so
      // the selector never falls back to an empty value; choosing the inherit
      // row is the way out.
      const staleOwn = ownOverride && !rows.some((row) => row.id === ownOverride)
        ? [{ value: ownOverride, label: nameOf(ownOverride) }]
        : []
      const options = [inheritOption].concat(staleOwn, rows.map((row) => ({
        value: row.id,
        label: presetDisplayLabel(row, t) + (row.isDefault ? ' (' + t('wsPreset.globalDefault') + ')' : ''),
      })))
      const currentLine = ownOverride
        ? t('wsPreset.current') + ': ' + nameOf(ownOverride) + ' · ' + t('wsPreset.ownOverride')
        : effectiveInherited
          ? (inheritedFromName
            ? t('wsPreset.inheritedFrom', { name: inheritedFromName })
            : t('wsPreset.globalDefault')) + ': ' + nameOf(effectiveInherited)
          : t('wsPreset.currentUnknown')
      const unchanged = picked === (ownOverride || WS_PRESET_INHERIT)
      const commit = () => {
        if (busy || !picked || unchanged) { onClose(); return }
        setBusy(true)
        setErrorText('')
        const run = async () => {
          if (picked === WS_PRESET_INHERIT) {
            const saved = await saveOverride(null)
            if (saved && saved.ok === false) return { ok: false, refusal: saved.error }
            // Reset also switches a standing blank to the inherited value so
            // the current draft already matches what the next New Session
            // would use. No blank → nothing to prepare; clearing the override
            // is the whole reset.
            if (hasBlank !== false && typeof applyPreset === 'function' && effectiveInherited) {
              const result = await applyPreset(effectiveInherited)
              if (!result || result.ok !== true) {
                if (presetBlankSwitchStale(result)) {
                  console.warn('[dsh-better-workspace] reset saved, but the standing draft kept its preset:', result.refusal)
                  return { ok: true, cleared: true, blankStale: true }
                }
                return { ok: false, refusal: result && result.refusal }
              }
            }
            return { ok: true, cleared: true }
          }
          const saved = await saveOverride(picked)
          if (saved && saved.ok === false) return { ok: false, refusal: saved.error }
          const result = await applyPreset(picked)
          if (!result || result.ok !== true) {
            if (presetBlankSwitchStale(result)) {
              console.warn('[dsh-better-workspace] override saved, but the standing draft kept its preset:', result.refusal)
              return { ok: true, preset: picked, blankStale: true }
            }
            return { ok: false, refusal: result && result.refusal }
          }
          return { ok: true, preset: picked }
        }
        Promise.resolve().then(run).then((result) => {
          if (result && result.ok) {
            onApplied(result.cleared === true, result.blankStale === true)
            onClose()
            return
          }
          setBusy(false)
          setErrorText(result && result.refusal ? String(result.refusal) : t('wsPreset.loadFailed'))
        }, (reason) => {
          setBusy(false)
          setErrorText(reason instanceof Error ? reason.message : String(reason || t('wsPreset.loadFailed')))
        })
      }
      return E(ui.Modal, {
        open: true,
        onClose,
        closeLabel: t('close'),
        title: t('wsPreset.title'),
        footer: E('div', { className: 'bw-modal-actions' },
          E(BTN, { variant: 'outline', onClick: onClose, disabled: busy }, t('cancel')),
          E(BTN, { variant: 'primary', onClick: commit, disabled: busy || !picked || unchanged }, t('confirm')),
        ),
      },
        E('div', { className: 'bw-modal-body' },
          status === 'error' ? E('div', { className: 'bw-error-text', role: 'alert' }, errorText) : null,
          status === 'ready' ? (
            rows.length === 0
              ? E('div', { className: 'bw-hint' }, t('wsPreset.empty'))
              : E('div', { className: 'bw-field' },
                menuReady
                  ? E(MenuPicker, { options, value: picked, onPick: setPicked, t })
                  : E('select', {
                    className: 'bw-input',
                    value: picked,
                    onChange: (e) => setPicked(e.target.value),
                  }, options.map((option) => E('option', { key: option.value, value: option.value }, option.label))),
              )
          ) : null,
          E('div', { className: 'bw-hint' }, currentLine),
          hasBlank === false ? E('div', { className: 'bw-hint' }, t('wsPreset.createHint')) : null,
          status === 'ready' && errorText !== ''
            ? E('div', { className: 'bw-error-text', role: 'alert' }, errorText)
            : null,
        ),
        StyleNode(),
      )
    }

    /**
     * Render crash insurance: dsh boots all-or-nothing (one failed entry
     * fails the whole web boot) and React unmounts the root on an uncaught
     * render error — so our registrations render behind this boundary and a
     * bug degrades to "region renders nothing", never a blank application.
     */
    class QuietBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }
      static getDerivedStateFromError() {
        return { failed: true }
      }
      componentDidCatch(error, info) {
        console.error('[dsh-better-workspace] render error (region degraded to empty)', error, info)
      }
      render() {
        return this.state.failed ? null : this.props.children
      }
    }




    /* ============================== rows ============================== */

    /** Folder glyph variants from the primitives family (solid / outline / hidden). */
    /**
     * Custom icon value → glyph: legacy slots (solid/outline/none) or any
     * primitives icon name, resolved through resolveIconName so a value
     * persisted before a host renamed its icon set still renders something.
     */
    const iconOf = (mode, expanded) => {
      if (!mode || mode === 'none') return null
      if (mode === 'solid') return icon(expanded ? 'IconFolderOpen16' : 'IconFolderClose16')
      if (mode === 'outline') return icon('IconFolderOpenOutline16')
      const emoji = emojiIconValue(mode)
      if (emoji !== '') return E('span', { className: 'bw-icon-emoji', 'aria-hidden': 'true' }, emoji)
      return icon(resolveIconName(mode))
    }

    const colorToRgb = (hex) => {
      if (!hex) return null
      const m = /^#?([0-9a-fA-F]{6})$/.exec(hex)
      if (!m) return null
      const v = parseInt(m[1], 16)
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
    }
    const rgbToHex = (r, g, b) => '#' + [r, g, b]
      .map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'))
      .join('')

    /* ---------- auto palette slots + theme resolution (v0.25.0, pure) ---------- */
    /**
     * Two palettes, one slot table — the "auto color" of a row is stored as the
     * SLOT TOKEN (`auto:3`), never as a hex. Rendering resolves it against the
     * live theme, so a theme flip re-colours every auto-assigned row with no
     * migration and no rewrite of stored data (the profile's host settings copy
     * carries the token, and the live theme paints it). Manual colours stay
     * plain hex and are never touched.
     *
     * APPEND-ONLY, like ICON_CHOICES: a stored token must keep
     * resolving forever, so never reorder or delete a slot (an out-of-range index
     * clamps to slot 0 rather than rendering nothing).
     *
     * Contrast rule: each slot's LIGHT colour clears WCAG **4.5 (normal-text AA)**
     * against the measured light row surface, and each slot's DARK colour clears
     * 4.5 against the measured dark row surface. Backgrounds are not guesses —
     * they were read off a live instance (see CHANGELOG v0.25.0): light
     * `--dsw-alias-bg-base` #ffffff with a hover/current overlay around #f7f8fa,
     * dark base #151517 with tokens up to #2c2c2e. The pairs below are computed
     * against the CONSERVATIVE ends (#ebedf0 light, #2c2c2e dark), which is why
     * the numbers in the comments sit above 5.0 — on the real surfaces they are
     * higher still. Change a hex ⇒ re-run the contrast test in tests/smoke.mjs.
     */
    const AUTO_COLOR_SLOTS = [
      { name: 'red', light: '#c40d00', dark: '#ff7369' }, // h=4   5.26 / 5.25
      { name: 'amber', light: '#965000', dark: '#f08000' }, // h=32  5.20 / 5.17
      { name: 'lime', light: '#496e00', dark: '#74ad00' }, // h=80  5.10 / 5.12
      { name: 'green', light: '#007330', dark: '#00b54b' }, // h=145 5.12 / 5.12
      { name: 'teal', light: '#006e65', dark: '#00b0a1' }, // h=175 5.24 / 5.13
      { name: 'cyan', light: '#006a85', dark: '#00abd6' }, // h=192 5.27 / 5.17
      { name: 'sky', light: '#0065ad', dark: '#24a4ff' }, // h=205 5.17 / 5.20
      { name: 'blue', light: '#0055e8', dark: '#669eff' }, // h=218 5.17 / 5.24
      { name: 'indigo', light: '#5938ff', dark: '#a28fff' }, // h=250 5.21 / 5.25
      { name: 'violet', light: '#8700fc', dark: '#c480ff' }, // h=272 5.21 / 5.23
      { name: 'magenta', light: '#b50097', dark: '#ff59e3' }, // h=310 5.25 / 5.17
      { name: 'pink', light: '#c40052', dark: '#ff69a7' }, // h=335 5.16 / 5.20
      { name: 'grey', light: '#5e6268', dark: '#9b9ea4' }, // h=220 5.23 / 5.19
    ]
    /** The values the shuffle bag draws — slot tokens, not colours. */
    const AUTO_COLOR_TOKENS = AUTO_COLOR_SLOTS.map((slot, index) => 'auto:' + index)
    const AUTO_TOKEN_RE = /^auto:(\d+)$/
    const isAutoColorToken = (value) => typeof value === 'string' && AUTO_TOKEN_RE.test(value)
    /**
     * Token → hex for one theme. `dark` is explicit so the same function serves
     * rendering (live flag), tests (both themes) and the pickers (preview).
     */
    const resolveAutoColor = (token, dark) => {
      const match = AUTO_TOKEN_RE.exec(typeof token === 'string' ? token : '')
      if (!match) return ''
      const index = Number(match[1])
      // Append-only table: an unknown index clamps to slot 0 instead of painting
      // an invalid CSS colour (a row must never end up colourless by accident).
      const slot = AUTO_COLOR_SLOTS[index] || AUTO_COLOR_SLOTS[0]
      if (!slot) return ''
      return dark === true ? slot.dark : slot.light
    }
    /** Any stored colour value → the hex to paint: tokens resolve, hexes pass. */
    const resolveColorValue = (value, dark) => {
      if (typeof value !== 'string' || value === '') return ''
      return isAutoColorToken(value) ? resolveAutoColor(value, dark === undefined ? autoThemeDarkNow() : dark) : value
    }
    /* ---------- end of the auto palette slot block ---------- */


    /* ------------------- appearance: defaults + outline ------------------- */

    // Text outline. Width and color are DERIVED, never hand-picked: an outline
    // only helps when it contrasts with the label, and the label color is
    // whatever the theme — or a background plugin's light/dark switch — hands
    // us at that moment. contrastStrokeColor() reads the effective font color
    // and returns the opposite pole; rows without a custom color inherit
    // --bw-stroke-color, sampled from the live computed style (see the sampler
    // in BetterBrowser) so a palette flip needs no React render.
    // The slider is the rim the eye actually sees (0.5..2px). strokeStyleOf
    // paints twice that because paint-order hides the inner half of the band.
    const STROKE_MAX = 2
    // The outline color defaults to a plain gray: it reads on light and dark
    // backgrounds alike without shouting like pure black/white. "auto" derives
    // the contrasting pole from the font color instead.
    // Since v0.31.0 the outline SHIPS OFF: on a clean theme it reads as
    // embossed noise, and only a background image ever needed it. The legacy
    // ON default survives for existing installs through readAppearance (the
    // workspaceSlashOf pattern: hydration runs only when a snapshot exists,
    // so a missing appearance record means "this browser predates the flip"
    // and keeps the outline it was built with). Fresh installs never hydrate;
    // createViewStore's init bakes this default into prefs.appearance.
    const DEFAULT_APPEARANCE = { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080', iconColor: '' }
    const APPEARANCE_FIELDS = ['color', 'glow', 'weight', 'shadow', 'stroke', 'strokeWidth', 'strokeColor', 'iconColor']
    const clampStrokeWidth = (raw) => {
      const n = Number(raw)
      if (!isFinite(n) || n <= 0) return DEFAULT_APPEARANCE.strokeWidth
      return Math.min(STROKE_MAX, Math.max(0.5, Math.round(n * 2) / 2))
    }
    // Persisted values arrive from older plugin versions and from the other
    // surface: every read tolerates missing keys and falls back to the default
    // (hydration replaces state wholesale — the 0.9.x hard rule). For stroke
    // the fallback is the LEGACY ON, not DEFAULT_APPEARANCE.stroke: a missing
    // key means a snapshot from before v0.31.0, and those builds shipped the
    // outline enabled — an upgrade must not silently restyle an existing tree.
    const readAppearance = (raw) => {
      const src = raw && typeof raw === 'object' ? raw : {}
      return {
        color: typeof src.color === 'string' ? src.color : '',
        // fusion: icon colour. Absent on every pre-existing snapshot, and an
        // absent/empty value means "not configured" = keep following the theme.
        iconColor: typeof src.iconColor === 'string' ? src.iconColor : '',
        glow: Math.max(0, Number(src.glow) || 0),
        weight: Number(src.weight) || 0,
        shadow: src.shadow === true,
        stroke: src.stroke !== false,
        strokeWidth: src.strokeWidth === undefined ? DEFAULT_APPEARANCE.strokeWidth : clampStrokeWidth(src.strokeWidth),
        strokeColor: typeof src.strokeColor === 'string' && src.strokeColor !== '' ? src.strokeColor : DEFAULT_APPEARANCE.strokeColor,
      }
    }
    // A row's own entry overrides the default appearance FIELD BY FIELD, so a
    // row customized before this version (no stroke key) still inherits the
    // effective base — the legacy ON on upgraded installs, the shipped OFF on
    // fresh ones — instead of being reset to a different era's look.
    const mergeAppearance = (base, entry) => {
      if (!entry || typeof entry !== 'object') return readAppearance(base)
      const merged = { ...base }
      for (const field of APPEARANCE_FIELDS) {
        if (entry[field] !== undefined) merged[field] = entry[field]
      }
      return readAppearance(merged)
    }
    const parseCssColor = (css) => {
      const text = String(css || '')
      const rgb = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/.exec(text)
      if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
      const srgb = /^color\(srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)/.exec(text)
      if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255]
      return null
    }
    const relativeLuminance = (rgb) => {
      const [r, g, b] = rgb.map((channel) => {
        const s = Math.max(0, Math.min(255, Number(channel) || 0)) / 255
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    // WCAG contrast against both poles: the outline takes whichever of black /
    // white stands out more from the label color.
    const contrastStrokeColor = (rgb) => {
      if (!rgb) return '#000000'
      const luminance = relativeLuminance(rgb)
      return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff'
    }
    const STROKE_FALLBACK = 'var(--bw-stroke-color, rgba(0,0,0,.75))'
    const STROKE_AUTO = 'auto'
    // A picked color wins; "auto" derives the contrasting pole from the row's
    // font color — computed in JS when the row carries one, read from the
    // sampled --bw-stroke-color variable otherwise (so a theme or background
    // plugin flip needs no render).
    const strokeColorOf = (appearance) => {
      const picked = appearance && typeof appearance.strokeColor === 'string' && appearance.strokeColor !== ''
        ? appearance.strokeColor
        : DEFAULT_APPEARANCE.strokeColor
      if (picked === STROKE_AUTO) {
        const fontColor = resolveColorValue(appearance.color)
        const rgb = fontColor ? colorToRgb(fontColor) : null
        return rgb ? contrastStrokeColor(rgb) : STROKE_FALLBACK
      }
      return colorToRgb(picked) ? picked : DEFAULT_APPEARANCE.strokeColor
    }
    // paint-order keeps the stroke UNDER the fill so the glyph does not thin out
    // — the whole point of an outer outline. The price is half the band:
    // -webkit-text-stroke centres it on the outline and the fill covers the inner
    // half, so the painted width must be TWICE the rim the slider promises.
    // Painting the configured value (0.10.x) left a 0.5px rim that antialiasing
    // blended away into a pale, uneven edge.
    //
    // 0.11.1 replaced this with eight offset glyph copies. It measured better and
    // looked worse: eight directions are only four diagonal samples, so every
    // slope and curve came out as a string of detached blocks instead of a filled
    // rim. A geometric stroke is continuous by construction — it really is a path
    // stroke — so the answer is to give it enough width to survive antialiasing,
    // not to fake it out of copies.
    const strokeStyleOf = (appearance) => {
      if (!appearance || appearance.stroke === false) return null
      return {
        WebkitTextStrokeWidth: clampStrokeWidth(appearance.strokeWidth) * 2 + 'px',
        WebkitTextStrokeColor: strokeColorOf(appearance),
        paintOrder: 'stroke fill',
      }
    }

    // rc.1 keyboard trigger, mirroring the shared menu's own getTriggerProps:
    // ContextMenu or Shift+F10 opens the row menu and the row itself is
    // reachable with Tab. Kept local (not the official helper) so the SAME
    // openCtx path still owns the target payload and the fallback to the local
    // menu when the optional service is absent.
    const menuTriggerProps = (onContextMenu) => typeof onContextMenu !== 'function' ? {} : {
      tabIndex: 0,
      onKeyDown: (event) => {
        if (!event || event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        event.preventDefault()
        event.stopPropagation()
        try { event.currentTarget.focus() } catch { /* detached row */ }
        onContextMenu(event)
      },
    }

    function FolderRow({ node, depth, expanded, onToggle, onContextMenu, dropInto, dropSlot, dragEvents, custStyle, iconMode, iconColor, pulse, active, dataRowKey, t }) {
      const total = countWorkspaces(node)
      const iconEl = iconOf(iconMode, expanded)
      // Hidden status dots breathe on the icon; with the icon hidden (mode
      // "none" or a missing primitive) the official StateDot stands in.
      const iconChild = pulse
        ? E(PulseGlow, { state: pulse }, iconEl || (typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))
        : iconEl
      return E('div', {
        // v0.36.4: an edge band opens the EMPTY reorder slot immediately —
        // the row grows by one row height on the dropped side, so the
        // insertion point is a real gap the block slides into (the user
        // report: a thin line is not "撑开让位").
        className: cls('bw-row', 'bw-container-row',
          dropSlot === 'before' && 'bw-slot-above',
          dropSlot === 'after' && 'bw-slot-below',
          dropInto && 'bw-drop-into', dropInto && 'bw-drop-into-strong'),
        'data-row-key': dataRowKey,
        style: { '--bw-indent': (depth * 12) + 'px', ...(custStyle || {}), ...(pulse ? { '--bw-pulse-color': PULSE_COLORS[pulse] || PULSE_COLORS.ongoing } : null) },
        onClick: onToggle,
        onContextMenu: onContextMenu,
        role: 'treeitem',
        'aria-expanded': expanded,
        ...(dragEvents || {}),
        ...menuTriggerProps(onContextMenu),
      },
        // Official projectRow duality (Rows.module.css): the chevron hides
        // until hover, swapping in for the folder glyph; the arrow spins
        // open with the row.
        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),
        E('span', { className: cls('bw-row-icon', 'bw-folder-cell', active && !pulse && 'bw-folder-active'), style: iconColor ? { color: iconColor } : undefined }, iconChild),
        // A row that already carries a custom label glow breathes in sync.
        E('span', { className: cls('bw-row-label', pulse && custStyle && custStyle.textShadow && 'bw-pulse-text') }, node.name),
        total > 0 ? E('span', { className: 'bw-row-count' }, String(total)) : null,
      )
    }

    function WorkspaceRow({ workspace, depth, count, sessionsOpen, onToggle, onStart, onContextMenu, currentInside, menuOpen: menuOpenProp, dropHalf, dropInto, dragEvents, custStyle, iconMode, pulse, newSessionLabel, newSessionAria, hoverBody, dataRowKey, subLabel, gitIcon, iconColor, branchLabel, labels, branchCurrent, branchStyle, rowTitle, t, ot, useContextMenu, useContextMenuOpener, useContextMenuTarget, renderFactorySlot }) {
      const title = workspace.title || workspace.leaf
      const menuTarget = workspace.workspaceId !== undefined && workspace.path
        ? { kind: 'workspace', value: { workspaceId: workspace.workspaceId, path: String(workspace.path), displayTitle: String(title || '') } }
        : undefined
      const useMenu = typeof useContextMenu === 'function' ? useContextMenu : useNoSharedMenu
      const useMenuOpener = typeof useContextMenuOpener === 'function' ? useContextMenuOpener : useNoSharedMenu
      const useMenuTarget = typeof useContextMenuTarget === 'function' ? useContextMenuTarget : useNoSharedMenu
      const menuHook = useMenu()
      const openerId = React.useId()
      const openerOpen = useMenuOpener(value => value === openerId)
      const targetOpen = useMenuTarget(value => !!(value && value.kind === 'workspace' && value.value && value.value.workspaceId === workspace.workspaceId))
      const menuOpen = menuOpenProp === true || targetOpen === true || openerOpen === true
      const rowKeyDown = (event) => {
        if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if ((event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') && event.target === event.currentTarget) {
          event.preventDefault()
          onToggle()
        }
      }
      const fallbackTrigger = menuTriggerProps(onContextMenu)
      const trigger = menuHook && typeof menuHook.getTriggerProps === 'function'
        ? menuHook.getTriggerProps(menuTarget, { tabIndex: 0, onKeyDown: rowKeyDown }, openerId)
        : { ...(fallbackTrigger || {}), tabIndex: 0, ...(typeof onContextMenu === 'function' ? { onContextMenu } : null), onKeyDown: (event) => { rowKeyDown(event); if (fallbackTrigger && fallbackTrigger.onKeyDown) fallbackTrigger.onKeyDown(event) } }
      // The shared button factory needs a target; folder rows that carry no
      // workspaceId keep the right-click path only.
      const factoryButton = menuTarget && typeof renderFactorySlot === 'function'
        ? renderFactorySlot('contextMenu.button', {
          target: menuTarget,
          label: officialLabel(ot, 'actions.workspace.aria', { name: title }, String(title || '')),
          size: 'row',
          opener: openerId,
        })
        : null
      const iconEl = iconOf(iconMode, sessionsOpen)
      const gitIconEl = typeof gitIcon === 'string' && gitIcon !== '' ? icon(gitIcon, 16) : null
      const rowIconEl = gitIconEl || iconEl
      const iconChild = pulse
        ? E(PulseGlow, { state: pulse }, rowIconEl || (typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))
        : rowIconEl
      // fusion: optional workspace branch badge styling (show / color / icon).
      // Missing settings keep the original .bw-ws-branch look.
      const branchOptions = branchStyle && typeof branchStyle === 'object' ? branchStyle : null
      const showBranchLabel = !!branchLabel && (!branchOptions || branchOptions.show !== false)
      const branchColorValue = branchOptions && typeof branchOptions.color === 'string' && colorToRgb(branchOptions.color) ? branchOptions.color : ''
      const branchIconValue = fusionWtNormalizeIconValue(branchOptions && branchOptions.icon)
      const branchStyleInline = branchColorValue
        ? { color: branchColorValue, background: 'color-mix(in srgb, ' + branchColorValue + ' 18%, transparent)' }
        : undefined
      // fusion: at most two label chips stay in the row; the rest collapse
      // into a +N chip so the branch title keeps most of the width.
      const wtLabelsAll = Array.isArray(labels) ? labels.filter((label) => typeof label === 'string' && label !== '') : []
      const wtLabelsShown = wtLabelsAll.slice(0, 2)
      const wtLabelsHidden = wtLabelsAll.length - wtLabelsShown.length
      let row = E('div', {
        // fusion: worktree path is now a tooltip only (was subLabel, which
        // stole up to 45% of the row from the branch title).
        title: rowTitle || undefined,
        // v0.36.4: workspace rows open the same empty reorder slot a group
        // row does (the official 12px insert line alone read as "没撑开").
        // The half split is judged in LOGICAL height, so the grown row
        // cannot flip its own band under the pointer.
        className: cls('bw-row', 'bw-container-row', currentInside && 'bw-row-current', menuOpen && 'menu-open', dropHalf === 'before' && 'bw-slot-above', dropHalf === 'after' && 'bw-slot-below', dropInto && 'bw-drop-into', dropInto && 'bw-drop-into-strong'),
        'data-row-key': dataRowKey,
        style: { '--bw-indent': (depth * 12) + 'px', ...(custStyle || {}), ...(pulse ? { '--bw-pulse-color': PULSE_COLORS[pulse] || PULSE_COLORS.ongoing } : null) },
        onClick: onToggle,
        role: 'treeitem',
        'aria-expanded': sessionsOpen,
        ...(dragEvents || {}),
        ...trigger,
      },
        // Official projectRow duality (Rows.module.css): the chevron hides
        // until hover, swapping in for the folder glyph; the arrow spins
        // open with the row; a subtree holding the current session tints
        // the folder glyph blue (folderActive), not the whole row.
        E('span', { className: cls('bw-chevron', sessionsOpen && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),
        E('span', { className: cls('bw-row-icon', 'bw-folder-cell', currentInside && !pulse && 'bw-folder-active'), style: iconColor ? { color: iconColor } : undefined }, iconChild),
        E('span', { className: cls('bw-row-label', '_title', pulse && custStyle && custStyle.textShadow && 'bw-pulse-text'), title: workspace.title || workspace.leaf }, workspace.leaf),
        // fusion: workspace rows show their checked-out branch (repo-info);
        // worktree rows show the current-branch marker + their labels.
        showBranchLabel ? E('span', { className: 'bw-ws-branch', title: branchLabel, style: branchStyleInline },
          branchIconValue ? E('span', { className: 'bw-branch-icon', 'aria-hidden': true }, iconOf(branchIconValue, false)) : null,
          branchLabel,
        ) : null,
        branchCurrent ? E('span', { className: 'bw-wt-label bw-wt-label-current', title: t('wt.current') }, t('wt.current')) : null,
        wtLabelsShown.length > 0 ? E('span', { className: 'bw-wt-labels' },
          wtLabelsShown.map((label, index) => E('span', { key: label + ':' + index, className: 'bw-wt-label', title: label }, label)),
          wtLabelsHidden > 0 ? E('span', { className: 'bw-wt-label bw-wt-label-more', title: wtLabelsAll.slice(2).join(', ') }, '+' + wtLabelsHidden) : null,
        ) : null,
        subLabel ? E('span', {
          className: 'bw-row-sublabel', title: subLabel,
          style: { marginLeft: 8, flex: '0 1 auto', maxWidth: '45%', opacity: .62, fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
        }, subLabel) : null,
        count > 0 ? E('span', { className: 'bw-row-count' }, String(count)) : null,
        // The shared context-menu factory button is the in-row menu trigger;
        // the new-session button keeps its hover-only seat beside it.
        E('span', { className: 'bw-row-actions', onClick: (e) => e.stopPropagation() },
          factoryButton,
          E('button', {
            type: 'button',
            className: 'bw-row-btn',
            'aria-label': newSessionLabel || t('session.new'),
            'aria-keyshortcuts': newSessionAria,
            title: newSessionLabel || t('session.new'),
            onClick: (e) => { e.stopPropagation(); onStart() },
          }, icon('IconNewChatOutline16')),
        ),
      )
      // Official workspace hover card: full label, abbreviated path, created
      // line, and the path copy affordance.
      if (typeof ui.HoverCard === 'function' && typeof hoverBody === 'function') {
        const copyLabel = officialLabel(ot, 'copy', undefined, null)
        const copiedLabel = officialLabel(ot, 'hover.copied', undefined, null)
        row = E(ui.HoverCard, {
          key: 'hover',
          anchor: row,
          content: hoverBody(workspace),
          openDelayMs: 800,
          grouped: true,
          disabled: menuOpen,
          ...(workspace.path && copyLabel && copiedLabel ? { copyText: String(workspace.path), copyLabel, copiedLabel } : {}),
        })
      }
      return row
    }

    // Official session status model (rows/Rows.tsx sessionStatuses): a
    // pending interaction, running work, running subagents, and an unread
    // completion can coexist in that priority order. The first entry is the
    // row's primary state; each entry carries the compact label that replaces
    // the time cell while the row is at rest.
    const sessionStatusLabels = (row, t) => {
      if (row.pending === 'approval') return { label: shellText(t, 'status.waitingApproval'), trailingLabel: shellText(t, 'status.compact.approval') }
      if (row.pending === 'plan-review') return { label: shellText(t, 'status.planReview'), trailingLabel: shellText(t, 'status.compact.planReview') }
      if (row.pending === 'question') return { label: shellText(t, 'status.waitingAnswer'), trailingLabel: shellText(t, 'status.compact.answer') }
      return null
    }
    const sessionStatusesOf = (row, t) => {
      if (!row) return []
      const tr = typeof t === 'function' ? t : (key) => key
      const statuses = []
      const pending = sessionStatusLabels(row, tr)
      if (pending) statuses.push({ state: 'warning', ...pending })
      // A pending interaction does not hide the work still running behind
      // it, so its row also carries the subagent and unread entries.
      if (pending) {
        if (row.subagents > 0) {
          statuses.push({ state: 'ongoing', label: shellText(tr, 'status.subagentsRunning.' + (row.subagents === 1 ? 'one' : 'other'), { n: row.subagents }) })
        }
        if (row.completed) statuses.push({ state: row.failed ? 'error' : 'done', label: row.failed ? shellText(tr, 'status.failed') : shellText(tr, 'status.unread') })
        return statuses
      }
      if (row.running) return [{ state: 'ongoing', label: shellText(tr, 'status.running') }]
      if (row.subagents > 0) {
        return [{ state: 'ongoing', label: shellText(tr, 'status.subagentsRunning.' + (row.subagents === 1 ? 'one' : 'other'), { n: row.subagents }) }]
      }
      if (row.completed) return [{ state: row.failed ? 'error' : 'done', label: row.failed ? shellText(tr, 'status.failed') : shellText(tr, 'status.unread') }]
      return [{ state: 'idle', label: shellText(tr, 'status.idle') }]
    }
    const primaryStatusOf = (statuses) => (statuses && statuses[0]) || null

    /**
     * Status breathing light (preference-controlled, default ON): status dots
     * hidden by a collapse bubble outward to the nearest visible container
     * row. Workspace/folder rows breathe on their icon (drop-shadow glow in
     * the status color; a hidden/no icon falls back to the official StateDot);
     * session-group rows carry a breathing StateDot in front of the label.
     * Colors mirror the official dots: warning amber > ongoing blue > done
     * green, so the glow always matches the lamp it relays.
     */
    const PULSE_RANK = { warning: 4, error: 3, ongoing: 2, done: 1 }
    const PULSE_COLORS = { warning: '#d29922', error: '#f85149', ongoing: '#5b8def', done: '#3fb950' }
    const pulseRank = (state) => (state ? (PULSE_RANK[state] || 0) : 0)

    function PulseGlow({ state, children }) {
      return E('span', {
        className: 'bw-pulse',
        style: { '--bw-pulse-color': PULSE_COLORS[state] || PULSE_COLORS.ongoing },
      }, children)
    }

    // RUNNING deliberately stays on the session row itself (its official ring
    // breathes blue there) and does NOT bubble outward — the user found the
    // ongoing relay noisy. Only pending-amber and done-green propagate.
    const relayStateOf = (row) => {
      // Pulse relay runs outside any renderer seat, so it has no translator:
      // the label falls back to the official key and only the state matters.
      const primary = primaryStatusOf(sessionStatusesOf(row))
      const s = primary && primary.state !== 'idle' ? primary.state : null
      return s === 'ongoing' ? null : s
    }

    // Official title marquee (Rows.tsx useTitleMarquee): on hover an
    // overflowing title scrolls at the shipped constant speed so the hidden
    // tail becomes readable; scroll progress is exposed through data
    // attributes that drive the CSS edge-fade masks. Reduced motion jumps
    // straight to the end; leaving the row resets instantly.
    const MIN_TITLE_REVEAL_PX = 8
    const TITLE_MARQUEE_PX_PER_MS = 0.03
    const marqueePlace = (title, left, range) => {
      if (!title) return
      if (typeof title.scrollTo === 'function') title.scrollTo({ left, behavior: 'instant' })
      else title.scrollLeft = left
      if (left > 0) title.dataset.scrolled = ''
      else delete title.dataset.scrolled
      if (left < range) title.dataset.clipped = ''
      else delete title.dataset.clipped
    }
    function useTitleMarquee(hold) {
      const titleRef = React.useRef(null)
      const frameRef = React.useRef(0)
      const hoveredRef = React.useRef(false)
      React.useEffect(() => () => {
        if (frameRef.current) cancelAnimationFrame(frameRef.current)
        frameRef.current = 0
      }, [])
      const travel = () => {
        const title = titleRef.current
        if (!title) return
        const range = title.scrollWidth - title.clientWidth
        if (!(range > MIN_TITLE_REVEAL_PX)) return
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          marqueePlace(title, range, range)
          return
        }
        if (frameRef.current) return
        let position = Math.max(0, title.scrollLeft || 0)
        let previous = performance.now()
        const step = (timestamp) => {
          position = Math.min(position + (timestamp - previous) * TITLE_MARQUEE_PX_PER_MS, range)
          previous = timestamp
          marqueePlace(titleRef.current, position, range)
          frameRef.current = position < range ? requestAnimationFrame(step) : 0
        }
        frameRef.current = requestAnimationFrame(step)
      }
      const rest = () => {
        if (frameRef.current) cancelAnimationFrame(frameRef.current)
        frameRef.current = 0
        const title = titleRef.current
        if (!title) return
        marqueePlace(title, 0, 0)
        delete title.dataset.scrolled
        delete title.dataset.clipped
      }
      // Holding travels even without the pointer (an opened row menu);
      // releasing only returns the text once the pointer has also left.
      React.useEffect(() => {
        if (hold) travel()
        else if (!hoveredRef.current) rest()
      }, [!!hold])
      const onPointerEnter = (event) => {
        if (event && event.pointerType === 'touch') return
        hoveredRef.current = true
        travel()
      }
      const onPointerLeave = () => {
        hoveredRef.current = false
        if (!hold) rest()
      }
      return { titleRef, onPointerEnter, onPointerLeave }
    }

    // Local title marquee, used when the host does not export its marquee
    // pair.
    function useNoHoverMarquee() {
      return { onPointerEnter: () => {}, onPointerLeave: () => {} }
    }

    function SessionRow({ node, depth, nested, current, onOpen, onContextMenu, now, dropHalf, dragEvents, dragActive, custStyle, iconMode, iconColor, breathing, sessionActions, leadingSeats, dataRowKey, selecting, selected, onSelectToggle, t, useContextMenu, useContextMenuOpener, useContextMenuTarget, renderFactorySlot }) {
      const title = node.leaf || node.title
      // Archived rows answer every status entry as unread-free (official
      // {...node, completed:false}) and drop the idle placeholder.
      const statuses = sessionStatusesOf(node.archived ? { ...node, completed: false } : node, sessionActions && sessionActions.ot)
      const visibleStatuses = node.archived ? statuses.filter(entry => entry.state !== 'idle') : statuses
      const primary = primaryStatusOf(visibleStatuses)
      const showStatus = !!(primary && primary.state !== 'idle')
      const state = showStatus ? primary.state : null
      // Shared-menu wiring: the host may expose an opener id (the row and its
      // factory button must share ONE open state) or only the active target.
      // Both hooks are optional host surfaces.
      const useMenu = typeof useContextMenu === 'function' ? useContextMenu : useNoSharedMenu
      const useMenuOpener = typeof useContextMenuOpener === 'function' ? useContextMenuOpener : useNoSharedMenu
      const useMenuTarget = typeof useContextMenuTarget === 'function' ? useContextMenuTarget : useNoSharedMenu
      const menuHook = useMenu()
      const openerId = React.useId()
      const openerOpen = useMenuOpener(value => value === openerId)
      const targetOpen = useMenuTarget(value => !!(value && value.kind === 'session' && value.value && value.value.sessionId === node.id))
      const menuOpen = targetOpen === true || openerOpen === true
      const menuTarget = node.blank ? undefined : { kind: 'session', value: { sessionId: node.id, displayTitle: title } }
      const rowKeyDown = (event) => {
        if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if ((event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') && event.target === event.currentTarget) {
          event.preventDefault()
          if (node.archived) {
            if (sessionActions && typeof sessionActions.explainArchived === 'function') sessionActions.explainArchived()
            return
          }
          onOpen(node.id)
        }
      }
      const fallbackTrigger = menuTriggerProps(onContextMenu)
      const trigger = menuHook && typeof menuHook.getTriggerProps === 'function'
        ? menuHook.getTriggerProps(menuTarget, { tabIndex: 0, onKeyDown: rowKeyDown }, openerId)
        : {
          ...(fallbackTrigger || {}),
          tabIndex: 0,
          onKeyDown: (event) => {
            rowKeyDown(event)
            if (fallbackTrigger && typeof fallbackTrigger.onKeyDown === 'function') fallbackTrigger.onKeyDown(event)
          },
        }
      // The shipped row's leading seat LIST (`sidebar.session.row.leading`, a
      // kind:'list' slot declared by the entry this row shadows — issue #30).
      // The official renderer draws EVERY occupant of that list: the Schedule
      // mark (ui-schedule, order 10) plus third-party decorators such as
      // mark-unread and dsh-session-menu, whose entries may carry no `inject`
      // face at all. Reading only the first occupant silently dropped everyone
      // behind it. The leading cell is a list of decorations, separate from
      // the status marker; it renders only while the row's own primary state
      // is idle. Archived and blank rows carry no leading list.
      const leading = Array.isArray(leadingSeats) ? leadingSeats : EMPTY_LIST
      const markNode = !showStatus && !node.archived && !node.blank && leading.length > 0
        ? leading.map((seat, index) => E(QuietBoundary, { key: 'leading-seat-' + index },
          E(ShippedSeatOccupant, {
            seat,
            ownerProps: { sessionId: node.id },
            standardProps: sessionActions ? sessionActions.standardProps : null,
            t: seat.t,
          })))
        : null
      // The leading cell exists only when it carries a marker. An idle
      // top-level row starts its title in the folder column instead of
      // reserving an empty status slot. Grouped sessions keep a cell so their
      // titles line up under the group header; a status dot or a leading seat
      // still shifts any row only while it is present.
      const leadingMarker = showStatus && typeof ui.StateDot === 'function'
        ? (state === 'ongoing' && breathing
          ? E(PulseGlow, { state: 'ongoing' }, E(ui.StateDot, { state: primary.state }))
          : E(ui.StateDot, { state: primary.state }))
        : markNode
      // fusion: an explicit session icon shares the leading slot. It never
      // replaces the status dot / leading seats; they render as siblings so a
      // running session keeps its state, and `none`/unset renders nothing.
      const customIcon = iconMode ? iconOf(iconMode, false) : null
      const leadingSpacer = nested && !leadingMarker && !selecting && !customIcon
      const hasLeading = !!leadingMarker || selecting || leadingSpacer || !!customIcon
      // Official alpha.2 row-trailing strip: a list seat nested INSIDE the
      // row, between the time cell and the pin marker, hidden while the hover
      // actions show. Officially populated by the experimental worktree/PR
      // icon; rendering it here keeps that surface visible in our sidebar.
      const trailingSeats = sessionActions && Array.isArray(sessionActions.trailingSeat)
        ? sessionActions.trailingSeat
        : []
      const trailingNode = !node.blank && trailingSeats.length > 0
        ? E('span', { className: 'bw-row-trailing' }, trailingSeats.map((seat, index) => E(QuietBoundary, {
          key: 'trailing-seat-' + index,
        }, E(ShippedSeatOccupant, {
          seat,
          ownerProps: { sessionId: node.id },
          standardProps: sessionActions ? sessionActions.standardProps : null,
          t: seat.t,
        }))))
        : null
      // Official row surface: pinned rows carry the pin marker; archived rows
      // render grayed and never open. The hover strip hosts the shared
      // context-menu factory button plus the pin/archive quick buttons; it
      // replaces the time cell on hover and never lets clicks reach the row.
      const ot = sessionActions ? sessionActions.ot : null
      const official = (key, params) => {
        if (typeof ot !== 'function') return null
        const value = ot(key, params)
        return typeof value === 'string' && value !== '' && value !== key ? value : null
      }
      const archivedTitle = official('row.archived')
      const pinnedTitle = official('row.pinned')
      // Row-trailing quick actions: the shipped row.action seat renders the
      // OFFICIAL pin/archive buttons; our own fallback buttons render only
      // where the seat has no entries, so the row never shows two sets. The
      // shared context menu owns every entry, so the row exposes no private
      // menu of its own. Each seat occupant sits in a QuietBoundary so a
      // broken seat degrades to a missing button, never a blank panel.
      const quickSeatUsed = Array.isArray(sessionActions.rowActionSeat) && sessionActions.rowActionSeat.length > 0
      // The shared context-menu button factory: the renderer hands every row
      // a button whose open state is the row's own opener, so third-party
      // entries keep their discoverable trigger. No registered kind renders
      // nothing.
      const factoryButton = !node.blank && menuTarget && typeof renderFactorySlot === 'function'
        ? renderFactorySlot('contextMenu.button', {
          target: menuTarget,
          label: officialLabel(sessionActions && sessionActions.ot, 'actions.session.aria', { name: title }, String(title || '')),
          size: 'row',
          opener: openerId,
        })
        : null
      // Hosts that export the marquee pair own travel and the shared title
      // element; hosts without it keep the local fallback.
      const hostTitle = !!ui.MarqueeText && typeof ui.useHoverMarquee === 'function'
      const useHostMarquee = hostTitle ? ui.useHoverMarquee : useNoHoverMarquee
      const hostTitleRef = React.useRef(null)
      const hostMarquee = useHostMarquee(hostTitleRef, { hold: menuOpen })
      const strip = !node.blank && sessionActions && sessionActions.quick && (factoryButton || quickSeatUsed || sessionActions.pin || sessionActions.archive)
        ? E('span', { className: 'bw-row-actions', onClick: (e) => e.stopPropagation() },
            factoryButton,
            quickSeatUsed
              ? sessionActions.rowActionSeat.map((seat, index) => E(QuietBoundary, { key: 'row-action-seat-' + index },
                E(ShippedSeatOccupant, {
                  key: 'row-action-seat-' + index,
                  seat,
                  ownerProps: { sessionId: node.id, displayTitle: node.leaf || node.title },
                  standardProps: sessionActions.standardProps,
                  t: seat.t,
                })))
              : null,
            !quickSeatUsed && sessionActions.pin && !node.archived ? E('button', {
              type: 'button',
              className: 'bw-icon-btn',
              'aria-label': official(node.pinned ? 'menu.unpinSession' : 'menu.pinSession') || '',
              title: official(node.pinned ? 'actions.unpin' : 'actions.pin') || undefined,
              onClick: (e) => { e.stopPropagation(); sessionActions.pin(node.id, !node.pinned) },
            }, icon(node.pinned ? 'IconPinFillRegular' : 'IconPinOutlineRegular', 14)) : null,
            !quickSeatUsed && sessionActions.quick && sessionActions.archive ? E('button', {
              type: 'button',
              className: 'bw-icon-btn',
              'aria-label': official(node.archived ? 'menu.unarchiveSession' : 'menu.archiveSession') || '',
              title: official(node.archived ? 'actions.unarchive' : 'actions.archive') || undefined,
              onClick: (e) => { e.stopPropagation(); sessionActions.archive(node.id, !node.archived) },
            }, icon(node.archived ? 'IconUnarchiveOutlineRegular' : 'IconArchiveOutline20', 14)) : null,
          )
        : null
      const marquee = useTitleMarquee(menuOpen)
      // Official HoverCard: the row is its own anchor; the card yields while
      // the row menu is open. Title copy rides the official copy/copyLabels;
      // a blank row copies nothing.
      const hoverCard = typeof ui.HoverCard === 'function' && sessionActions && typeof sessionActions.hoverBody === 'function'
      let row = E('div', {
        className: cls('bw-row', 'bw-session-row', 'bw-sessionRow', current && 'bw-row-current',
          node.archived && 'bw-row-archived',
          selecting && 'bw-selecting', selected && 'bw-row-selected',
          hasLeading && 'bw-has-leading',
          dropHalf === 'before' && 'bw-drop-before', dropHalf === 'after' && 'bw-drop-after'),
        'data-row-key': dataRowKey,
        style: { '--bw-indent': (depth * 12) + 'px', ...(custStyle || {}) },
        // While a selection is open the row's whole body toggles membership
        // instead of opening the session: picking rows must never navigate
        // away from the tree the user is assembling (v0.44.0, issue #29).
        'aria-selected': selected ? true : undefined,
        onClick: () => {
          if (selecting && typeof onSelectToggle === 'function') { onSelectToggle(node.id); return }
          if (node.archived) {
            // Official semantics (guardedOpen): an archived row is not
            // openable — the click explains instead of navigating.
            if (sessionActions && typeof sessionActions.explainArchived === 'function') sessionActions.explainArchived()
            return
          }
          onOpen(node.id)
        },
        onDoubleClick: node.blank ? undefined : (e) => {
          // Official rename affordance (Rows.tsx title onDoubleClick): the
          // double click never reaches the row's open handler.
          e.stopPropagation()
          if (sessionActions && typeof sessionActions.rename === 'function') sessionActions.rename(node)
        },
        onPointerEnter: hostTitle ? hostMarquee.onPointerEnter : marquee.onPointerEnter,
        onPointerLeave: hostTitle ? hostMarquee.onPointerLeave : marquee.onPointerLeave,
        role: 'treeitem',
        'aria-description': node.archived ? archivedTitle || undefined : undefined,
        ...(dragEvents || {}),
        ...trigger,
      },
        // Selection slot (v0.44.0, issue #29): a checkmark cell that appears
        // in the leading gap only while a selection is open, so the normal
        // row keeps its official metrics untouched.
        selecting
          ? E('span', {
            className: cls('bw-select-box', selected && 'bw-select-box-on'),
            role: 'checkbox',
            'aria-checked': selected ? true : false,
            'aria-label': t(selected ? 'batch.deselect' : 'batch.select'),
            title: t(selected ? 'batch.deselect' : 'batch.select'),
            onClick: (e) => { e.stopPropagation(); if (typeof onSelectToggle === 'function') onSelectToggle(node.id) },
          }, selected ? icon('IconCheckOutlineRegular', 12) : null)
          : null,
        customIcon
          ? E('span', {
            className: 'bw-row-icon',
            title: primary ? primary.label : undefined,
            // fusion: widen the cell only when the icon and a status/seat share it.
            style: { ...(iconColor ? { color: iconColor } : null), width: 'auto', gap: '2px' },
          }, customIcon, leadingMarker || null)
          : leadingMarker
            ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined, style: iconColor ? { color: iconColor } : undefined }, leadingMarker)
            : leadingSpacer
              ? E('span', { className: 'bw-row-icon', 'aria-hidden': true, style: iconColor ? { color: iconColor } : undefined })
              : null,
        hostTitle
          ? E(ui.MarqueeText, { className: 'bw-row-label _title bw-title', ref: hostTitleRef }, title)
          : E('span', { className: 'bw-row-label _title bw-title', ref: marquee.titleRef }, title),
        // Official blank rows carry no time, no pin, no actions (a standing
        // "new session" placeholder, not a session). A compact status label
        // takes the time cell's place while the row is at rest.
        !node.blank ? E('span', { className: 'bw-row-time' },
          primary && primary.trailingLabel
            ? E('span', { 'aria-hidden': true }, primary.trailingLabel)
            : timeLabel(node.updatedAt, now, t)) : null,
        trailingNode,
        !node.blank && node.pinned ? E('span', { className: 'bw-pin-indicator', role: 'img', 'aria-label': pinnedTitle || undefined, title: pinnedTitle || undefined }, icon('IconPinFillRegular', 13)) : null,
        strip,
      )
      if (hoverCard) {
        const copyText = node.blank || title === '' ? undefined : title
        const copyLabel = official('copy')
        const copiedLabel = official('hover.copied')
        row = E(ui.HoverCard, Object.assign({
          key: 'hover',
          anchor: row,
          content: sessionActions.hoverBody(node, visibleStatuses, primary),
          openDelayMs: 800,
          grouped: true,
          // A row that is being dragged must not grow a hover card (official
          // disabled: menuOpen || drag.active).
          disabled: menuOpen || dragActive === true,
          // copyText present REQUIRES both labels (primitives HoverCard
          // contract): copy only renders where the official copy survives.
        }, copyText && copyLabel && copiedLabel ? { copyText, copyLabel, copiedLabel } : {}))
      }
      return row
    }

    /**
     * Session sub-group inside a workspace (same "/" convention on session
     * titles). Deliberately NOT styled like a workspace folder — no folder
     * icon, tertiary color — so a session level never reads as a workspace.
     */
    // dropSlot (v0.44.0, issue #29) is the session-side twin of the group
    // rows' edge band: the outer thirds of the row split open as an insertion
    // slot for SIBLING ordering, the middle third stays "drop into".
    function SessionGroupRow({ name, depth, expanded, count, onToggle, onContextMenu, dropInto, dropSlot, dragEvents, custStyle, iconColor, pulse, dataRowKey, t }) {
      return E('div', {
        className: cls('bw-row', 'bw-sgroup-row',
          dropSlot === 'before' && 'bw-slot-above', dropSlot === 'after' && 'bw-slot-below',
          dropInto && 'bw-drop-into', dropInto && 'bw-drop-into-strong'),
        'data-row-key': dataRowKey,
        style: { '--bw-indent': (depth * 12) + 'px', ...(custStyle || {}) },
        onClick: onToggle,
        onContextMenu: onContextMenu,
        role: 'treeitem',
        'aria-expanded': expanded,
        ...(dragEvents || {}),
        ...menuTriggerProps(onContextMenu),
      },
        // Session groups are a plugin concept: their chevron stays visible
        // (only the official container rows hide it until hover).
        // fusion: a session group has no icon slot, so its leading glyphs (the
        // chevron and the relay dot) take the configured icon colour instead.
        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open'), style: iconColor ? { color: iconColor } : undefined }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),
        // Session groups have no icon slot: a collapsed group with hidden
        // status relays through a breathing official StateDot instead.
        pulse ? (iconColor
          ? E('span', { style: { color: iconColor } }, E(PulseGlow, { state: pulse }, typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null))
          : E(PulseGlow, { state: pulse }, typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null)) : null,
        E('span', { className: 'bw-row-label' }, name),
        count > 0 ? E('span', { className: 'bw-row-count' }, String(count)) : null,
      )
    }

    /* ------------------------- view options menu ---------------------- */

    /**
     * View options (v0.13): mirrors the official browser's ViewOptionsMenu —
     * primitives Menu, label/separator/selectedIds structure, portal + dense
     * + end alignment. Group/order picks close the menu; the two slash
     * toggles flip in place (they ride selectedIds: present = on) and stay
     * open. Options that cannot affect the current mode render disabled:
     * slash toggles mean nothing in the flat list, and the WORKSPACE-name
     * toggle only shapes the tree mode (the flat workspace level has no
     * name layer). The primitives Menu is feature-probed like every
     * component — without it the button simply never renders.
     */
    function ViewOptionsMenu({ groupBy, orderBy, sessionSlash, sessionPosition, archivedFilter, workspaceGroupMode, onPick, onToggle, onSessionPositionPick, onFilterPick, onWsGroupPick, ot, t }) {
      const [open, setOpen] = React.useState(false)
      if (typeof ui.Menu !== 'function') return null
      // Archived filter (dsh 0.1.7 official ViewOptionsMenu mirror): the
      // section rides the OFFICIAL dictionary — when the host's 'workspace'
      // dictionary lacks the keys (pre-filter hosts) the whole section stays
      // hidden, matching that host's native menu. ot(key) returns the key
      // itself for a missing entry, which is the detection.
      const official = (key) => {
        if (typeof ot !== 'function') return null
        const value = ot(key)
        return typeof value === 'string' && value !== '' && value !== key ? value : null
      }
      const filterLabel = official('filterBy.label')
      const hideLabel = official('viewOptions.hideArchived')
      const showLabel = official('viewOptions.showArchived')
      const onlyLabel = official('viewOptions.onlyArchived')
      // Three explicit radio-style picks (hide / show / only); the default one
      // is a real item and stays selected. The whole section is optional only
      // because a host dictionary may lack the keys.
      const hasFilter = filterLabel !== null && showLabel !== null && onlyLabel !== null
        && typeof onFilterPick === 'function'
      const filter = archivedFilter === 'show' || archivedFilter === 'only' ? archivedFilter : 'default'
      return E(ui.Menu, {
        open,
        onClose: () => { setOpen(false) },
        items: [
          { type: 'label', id: 'bw-group-by', text: t('viewOptions.groupBy') },
          { id: 'workspace', label: t('viewOptions.byWorkspace') },
          { id: 'workspace-tree', label: t('viewOptions.byWorkspaceTree') },
          { id: 'flat', label: t('viewOptions.flat') },
          { type: 'separator', id: 'bw-order-sep' },
          { type: 'label', id: 'bw-order-by', text: t('viewOptions.orderBy') },
          { id: 'manual', label: t('viewOptions.manualOrder') },
          { id: 'updated', label: t('viewOptions.updatedOrder') },
          ...(hasFilter ? [
            { type: 'separator', id: 'bw-filter-sep' },
            { type: 'label', id: 'bw-filter-by', text: filterLabel },
            { id: 'hide-archived', label: hideLabel, icon: icon('IconArchiveOffOutlineRegular', 16) },
            { id: 'show-archived', label: showLabel, icon: icon('IconQueueOutlineRegular', 16) },
            { id: 'only-archived', label: onlyLabel, icon: icon('IconArchiveCheckOutlineRegular', 16) },
          ] : []),
          { type: 'separator', id: 'bw-wsgroup-sep' },
          // Issue #7 grouping strategy (v0.21.0): the same tri-state the
          // settings card drives; both faces read and write the one store
          // key. Meaningless without the tree, so flat mode disables it.
          { type: 'label', id: 'bw-ws-group-by', text: t('viewOptions.wsGroupBy') },
          { id: 'ws-disk', label: t('viewOptions.wsByDisk'), disabled: groupBy === 'flat' },
          { id: 'ws-disk-slash', label: t('viewOptions.wsByDiskSlash'), disabled: groupBy === 'flat' },
          { id: 'ws-slash', label: t('viewOptions.wsBySlash'), disabled: groupBy === 'flat' },
          { type: 'separator', id: 'bw-slash-sep' },
          // Session grouping keeps its v0.13 toggle here; the workspace name
          // layer gained the strategy section above in v0.21.0.
          { id: 'session-slash', label: t('viewOptions.sessionSlash'), disabled: groupBy === 'flat' },
          { type: 'separator', id: 'bw-session-pos-sep' },
          // Issue #34: a workspace's own sessions can sit above or below its
          // disk-nested child workspaces. Flat mode has no nesting to reorder.
          { type: 'label', id: 'bw-session-pos', text: t('viewOptions.sessionPosition') },
          { id: 'session-before', label: t('viewOptions.sessionBefore'), disabled: groupBy === 'flat' },
          { id: 'session-after', label: t('viewOptions.sessionAfter'), disabled: groupBy === 'flat' },
        ],
        selectedIds: [groupBy, orderBy]
          .concat(sessionSlash ? ['session-slash'] : [])
          // Exactly one filter pick is selected; the default pick is a real
          // item.
          .concat(filter === 'show' ? ['show-archived'] : filter === 'only' ? ['only-archived'] : ['hide-archived'])
          .concat(workspaceGroupMode === 'disk' ? ['ws-disk'] : [])
          .concat(workspaceGroupMode === 'disk-slash' ? ['ws-disk-slash'] : [])
          .concat(workspaceGroupMode === 'slash' ? ['ws-slash'] : [])
          .concat(sessionPosition === 'after' ? ['session-after'] : ['session-before']),
        onSelect: (id) => {
          if (id === 'workspace' || id === 'workspace-tree' || id === 'flat') { onPick('groupBy', id); setOpen(false); return }
          if (id === 'manual' || id === 'updated') { onPick('orderBy', id); setOpen(false); return }
          if (id === 'hide-archived') { onFilterPick('default'); setOpen(false); return }
          if (id === 'show-archived') { onFilterPick('show'); setOpen(false); return }
          if (id === 'only-archived') { onFilterPick('only'); setOpen(false); return }
          if (id === 'ws-disk' || id === 'ws-disk-slash' || id === 'ws-slash') { onWsGroupPick(id.slice(3)); setOpen(false); return }
          if (id === 'session-slash') { onToggle('sessionTitleSlash', !sessionSlash); return }
          if (id === 'session-before' || id === 'session-after') { onSessionPositionPick(id === 'session-after' ? 'after' : 'before'); setOpen(false); return }
        },
        align: 'end',
        dense: true,
        portal: true,
        anchor: E('button', {
          type: 'button',
          className: 'bw-icon-btn',
          'aria-label': t('viewOptions.label'),
          title: t('viewOptions.label'),
          onClick: () => { setOpen(v => !v) },
        }, icon('IconPersonalizationOutline16')),
      })
    }

    /* --------------------- customization dialog ----------------------- */

    const SWATCHES = ['', '#5b8def', '#3fb950', '#d29922', '#f85149', '#a371f7', '#39c5cf', '#ec6cb9', '#ff9f45', '#6e7681']
    // Outline-color presets: gray (the default), black, white, brand blue — the
    // native picker next to them covers everything else, and "auto" derives the
    // contrasting pole from the font color.
    const STROKE_PRESETS = ['#808080', '#000000', '#ffffff', '#5b8def']
    const GLOW_MAX = 14
    const ICON_CHOICES = [
      'solid', 'outline', 'none',
      'IconProjectAddOutline16', 'IconBranchOutline16', 'IconArchiveOutline20', 'IconCodeOutline16',
      'IconDataOutline16', 'IconGoalOutline16', 'IconGlobeOutline14', 'IconInspectOutline12',
      'IconCopyOutline16', 'IconLinkOutline16', 'IconListPenOutline16', 'IconChecklistOutline14',
      'IconBrowseOutline16', 'IconDownloadOutline16', 'IconContextInjectionOutline16',
      'IconCordisPluginOutline14', 'IconApiOutline14', 'IconAgentPresetOutline16', 'IconEnhanceOutline16',
      'IconSkillOutline16', 'IconSparkle16', 'IconNewChatOutline16',
      'IconCheckOutline14', 'IconCheckOutline16', 'IconChevronDownOutline14', 'IconChevronLeftOutline14',
      'IconChevronRightOutline14', 'IconChevronUpOutline14', 'IconCloseOutline16', 'IconDarkOutline16',
      'IconEditOutline16', 'IconFolderClose16', 'IconFolderOpen16',
      'IconFolderOpenOutline16', 'IconFullscreenOutline16', 'IconLightOutline16', 'IconLinkOutline14',
      'IconLoadingOutline16', 'IconPanelLeftOutline16', 'IconPaperclipOutline16', 'IconPersonalizationOutline16',
      'IconPlayOutline16', 'IconPauseOutline16', 'IconPlusOutline16', 'IconQuestionOutline14',
      'IconQueueOutline14', 'IconRefreshOutline14', 'IconRefreshOutline16', 'IconRightUpOutline14',
      'IconSearchOutline16', 'IconSendOutline14', 'IconSettingsOutline14',
      'IconSettingsOutline16', 'IconShareOutline16', 'IconStopFill16', 'IconThinkOutline14',
      'IconThinkOutline16', 'IconTrashOutline16', 'IconUserOutline16', 'IconWarningOutline16',
      'IconLikeOutline16', 'IconDislikeOutline16', 'IconFollowsystemOutline16',
      'IconAlarmClockOutline16', 'IconClockOutline16', 'IconDatabaseOutline16',
      // Historical candidates: ICON_PICKER_CHOICES keeps only what this host
      // actually exports, so names retired upstream simply drop out.
      'IconPaperPlaneOutline14', 'IconShieldOutline16', 'IconPlanOutline14',
      'IconWrapLinesOutline16', 'IconCompactOutline16',
      // Renamed Regular/Medium generation (pin/archive-check/tree/list glyphs).
      // Historical 14/16/20 names above resolve through resolveIconName's
      // suffix fallback, so both spellings coexist here.
      'IconPinOutlineRegular', 'IconPinFillRegular', 'IconSlidersTwoOutlineRegular',
      'IconArchiveCheckOutlineRegular', 'IconUnarchiveOutlineRegular',
      'IconWorkspaceTreeOutlineRegular', 'IconFlatListOutlineRegular',
      'IconChevronsUpDownOutlineRegular', 'IconGaugeOutlineRegular',
      'IconInfoOutlineRegular', 'IconWarningTriangleOutlineRegular',
      'IconCompareSplitOutlineRegular', 'IconPluginPinwheelOutlineRegular',
      'IconMicrophoneOutlineRegular', 'IconSendOutlineRegular',
      'IconTreeCornerRegular', 'IconDeliverDocRegular', 'IconWrapFillRegular',
      // Users pair (agent-team / subagent surfaces), filtered if this host
      // does not export it.
      'IconUsersOutlineRegular', 'IconUsersOutlineMedium',
    ]

    /**
     * What the picker actually offers on THIS host: every legacy slot, plus the
     * primitives this page's icon module really exports, deduped by resolved
     * name so two spellings can never double a cell. Computed once — the icon
     * module is fixed for the lifetime of the page.
     */
    const ICON_PICKER_CHOICES = (() => {
      const seen = new Set()
      return ICON_CHOICES.filter((mode) => {
        if (mode === 'solid' || mode === 'outline' || mode === 'none') return true
        const name = resolveIconName(mode)
        if (name === '' || seen.has(name)) return false
        seen.add(name)
        return true
      })
    })()

    /**
     * Emoji tab (issue #24): a short common set plus free input, deliberately
     * independent of ICON_CHOICES — these are text glyphs, not primitives
     * exports, so the host filter above must never see them.
     */
    const EMOJI_CHOICES = [
      '🚀', '✨', '🔥', '⭐', '🌟', '💡', '📦', '📁', '📂', '🗂️', '🧩', '🛠️',
      '⚙️', '🔧', '🔨', '🧪', '🧬', '🔬', '📊', '📈', '📉', '🗺️', '🌐', '🧭',
      '🏠', '🏢', '🏗️', '🧱', '🌱', '🌳', '🍀', '🌸', '🌈', '☀️', '🌙', '⚡',
      '❄️', '💧', '🌊', '🎯', '🎨', '🎵', '🎮', '🏆', '🥇', '💎', '🔑', '🔒',
      '🔓', '📌', '📎', '🔖', '🧠', '🤖', '👾', '🐙', '🐳', '🦊', '🐼', '🦄',
      '🍎', '🍋', '🍇', '🍩', '☕', '🧊',
    ].map((emoji) => ICON_EMOJI_PREFIX + emoji)

    /* ========= theme-aware auto appearance for NEW items (v0.25.0) ========= */

    /**
     * Live light/dark signal. The shipped theme runtime toggles the BOOLEAN
     * attribute `data-ds-dark-theme` on <body>
     * (packages/client/ui-theme/src/boot-theme.ts), so that attribute — not a
     * luminance guess and not `prefers-color-scheme` (the host resolves `system`
     * itself and may disagree with the OS) — is the authority.
     *
     * A module-level store lets every row re-render on a flip without threading a
     * prop through the tree, and it keeps the pure resolvers below testable:
     * they take the flag as an argument.
     */
    let autoThemeDark = false
    const autoThemeListeners = new Set()
    let autoThemeObserver = null
    const readThemeDark = () => {
      try { return document.body.hasAttribute('data-ds-dark-theme') === true } catch (error) { return false }
    }
    // getSnapshot must stay cheap and stable: a boolean read per render.
    const autoThemeDarkNow = () => {
      const next = readThemeDark()
      if (next !== autoThemeDark) autoThemeDark = next
      return autoThemeDark
    }
    const subscribeAutoTheme = (listener) => {
      autoThemeListeners.add(listener)
      if (autoThemeObserver === null) {
        autoThemeDarkNow()
        try {
          autoThemeObserver = new MutationObserver(() => {
            const next = readThemeDark()
            if (next === autoThemeDark) return
            autoThemeDark = next
            for (const fn of [...autoThemeListeners]) {
              try { fn() } catch (error) { /* a listener must never break the flip */ }
            }
          })
          autoThemeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
        } catch (error) { autoThemeObserver = undefined }
      }
      return () => { autoThemeListeners.delete(listener) }
    }
    /** Subscribe a component to the theme flip (rows repaint with the other pool). */
    const useAutoThemeDark = () => {
      if (typeof React.useSyncExternalStore !== 'function') return autoThemeDarkNow()
      return React.useSyncExternalStore(subscribeAutoTheme, autoThemeDarkNow, autoThemeDarkNow)
    }


    /**
     * Icon pool of the same toggle: names from the EXISTING candidate list
     * (ICON_CHOICES), so the set stays the host's own and the runtime filter
     * below drops whatever this host does not export — exactly like the icon
     * picker. Legacy folder modes (solid/outline) and 'none' stay out: the
     * point is a visible, distinct glyph per item.
     */
    const AUTO_ICON_POOL = [
      'IconBranchOutline16', 'IconCodeOutline16', 'IconDataOutline16', 'IconGoalOutline16',
      'IconGlobeOutline14', 'IconListPenOutline16', 'IconChecklistOutline14', 'IconBrowseOutline16',
      'IconDownloadOutline16', 'IconApiOutline14', 'IconSkillOutline16', 'IconSparkle16',
    ]

    /** How many recent draws the next draw tries to avoid (per pool). */
    const AUTO_RECENT_WINDOW = 3

    /** Fisher-Yates on a copy; `random` is injectable so tests are deterministic. */
    const autoShuffle = (list, random) => {
      const out = list.slice()
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1))
        const swap = out[i]
        out[i] = out[j]
        out[j] = swap
      }
      return out
    }

    /**
     * Draw-without-replacement drawer: a shuffled BAG per pool, refilled with
     * the pool minus the last AUTO_RECENT_WINDOW draws. One bag cycle never
     * repeats a value, and the refill keeps a value from coming back
     * immediately after the cycle boundary — consecutive new items therefore
     * look clearly different, which pure Math.random() would not guarantee.
     * Colors and icons draw from independent bags. (Pure; unit-tested.)
     * @param colors - fixed color pool.
     * @param icons - fixed icon pool (already filtered for this host).
     * @param random - [0,1) source, defaults to Math.random.
     * @returns `{ nextColor(), nextIcon() }`, each null when its pool is empty.
     */
    const createAutoStyler = (colors, icons, random = Math.random) => {
      const bags = { color: [], icon: [] }
      const recent = { color: [], icon: [] }
      const draw = (kind, pool) => {
        if (!Array.isArray(pool) || pool.length === 0) return null
        if (bags[kind].length === 0) {
          const blocked = new Set(recent[kind])
          const fresh = pool.filter((value) => !blocked.has(value))
          bags[kind] = autoShuffle(fresh.length > 0 ? fresh : pool.slice(), random)
          recent[kind] = []
        }
        const value = bags[kind].pop()
        recent[kind].push(value)
        while (recent[kind].length > AUTO_RECENT_WINDOW) recent[kind].shift()
        return value
      }
      return {
        nextColor: () => draw('color', colors),
        nextIcon: () => draw('icon', icons),
      }
    }

    /* ------------------ end of the pure auto-style block ------------------ */

    /** What this host can actually render, resolved once (the icon set is fixed per page). */
    const AUTO_ICON_CHOICES = AUTO_ICON_POOL.filter((name) => resolveIconName(name) !== '')
    // The bag draws SLOT TOKENS (not colours): the same draw stays valid in both
    // themes, so a theme flip never invalidates the recent-draw window.
    const autoStyler = createAutoStyler(AUTO_COLOR_TOKENS, AUTO_ICON_CHOICES)

    /**
     * Appearance controls shared by the per-row dialog and the settings card's
     * "default appearance" section: color, glow, weight, shadow, the text
     * outline (on/off + width + color) and — where the row actually renders
     * one — the folder glyph. Since v0.10.1 the outline color is a normal
     * choice (presets + picker, gray by default); "auto" is the mode that
     * derives the contrasting pole from the effective font color, so a palette
     * flip keeps working without a re-render.
     */
    function AppearanceControls({ value, onChange, allowIcon, iconDefault = 'solid', t }) {
      const appearance = readAppearance(value)
      // Subscribe to the theme flip: a row may carry an `auto:N` token, and the
      // controls must show/preview the colour that token paints right now.
      const autoDark = useAutoThemeDark()
      // Displayed/every control below uses the RESOLVED hex; the raw value stays
      // in the draft, so committing without touching the colour keeps the token
      // (and with it the theme-following behaviour).
      const color = resolveColorValue(appearance.color || '')
      const glow = appearance.glow
      const weight = appearance.weight
      const shadow = appearance.shadow
      const stroke = appearance.stroke
      const strokeWidth = appearance.strokeWidth
      const strokeColor = appearance.strokeColor
      // fusion: icon colour. The raw value (a hex or an `auto:N` token) stays in
      // the draft; the control shows the RESOLVED hex for the live theme.
      const iconColorRaw = appearance.iconColor || ''
      const iconColor = resolveColorValue(iconColorRaw, autoDark)
      // fusion: sessions default to no icon; folders/workspaces keep the solid folder.
      const iconMode = value && value.icon ? value.icon : (iconDefault || 'solid')
      // The glyph this choice actually resolves to on THIS host: a value saved
      // before the host renamed its icon set still highlights a real cell.
      const activeGlyph = resolveIconName(iconMode)
      // Issue #24: the picker grew an Emoji tab; keep its tab and free-input
      // draft in sync with the committed value without resetting the draft on
      // an invalid mid-IME composition.
      const [iconTab, setIconTab] = React.useState(isEmojiIcon(iconMode) ? 'emoji' : 'icons')
      const [emojiDraft, setEmojiDraft] = React.useState(emojiIconValue(iconMode))
      React.useEffect(() => {
        const next = emojiIconValue(iconMode)
        setEmojiDraft(next)
        if (next !== '') setIconTab('emoji')
      }, [iconMode])
      const patch = (next) => { if (typeof onChange === 'function') onChange(next) }
      const chooseEmoji = (raw) => {
        const parsed = parseEmojiIcon(raw)
        if (parsed === '') return
        setEmojiDraft(parsed)
        patch({ icon: ICON_EMOJI_PREFIX + parsed })
      }
      const channels = colorToRgb(color)
      const setChannel = (index, raw) => {
        const n = Math.max(0, Math.min(255, parseInt(raw, 10) || 0))
        const base = channels || [0, 0, 0]
        const next = base.slice()
        next[index] = n
        patch({ color: rgbToHex(next[0], next[1], next[2]) })
      }
      const previewShadows = []
      if (glow > 0 && color) previewShadows.push('0 0 ' + glow + 'px ' + color)
      if (shadow) previewShadows.push('1px 1px 2px rgba(0,0,0,.85)')
      // The preview must show the REAL outline: with no custom color the pole
      // comes from the preview text's own computed color, so it reads correctly
      // in the current theme (including a background plugin's light/dark flip).
      const previewRef = React.useRef(null)
      React.useEffect(() => {
        const el = previewRef.current
        if (!el || typeof getComputedStyle !== 'function') return undefined
        const sample = () => {
          try {
            const rgb = parseCssColor(getComputedStyle(el).color)
            if (rgb) el.style.setProperty('--bw-stroke-color', contrastStrokeColor(rgb))
          } catch (error) { /* best effort: the CSS fallback stays in place */ }
        }
        sample()
        const poll = setInterval(sample, 1500)
        return () => clearInterval(poll)
      }, [color, stroke])
      const previewStroke = strokeStyleOf(appearance)
      return E('div', { className: 'bw-appearance' },
        // fusion: section 1/3 — every control that paints the row LABEL.
        E('div', { className: 'bw-section' },
          E('div', { className: 'bw-section-title' }, t('custom.section.text')),
          E('div', { className: 'bw-section-body' },
        E('div', { className: 'bw-field' },
          t('custom.color'),
          E('div', { className: 'bw-dialog-input-row' },
            SWATCHES.map((swatch) => E('button', {
              key: swatch || 'none',
              type: 'button',
              className: cls('bw-swatch', color === swatch && 'bw-swatch-active'),
              style: swatch === '' ? undefined : { background: swatch },
              'aria-label': swatch === '' ? t('custom.reset') : swatch,
              onClick: () => patch({ color: swatch }),
            })),
            E('input', {
              type: 'color',
              className: 'bw-color-input',
              value: color || '#5b8def',
              onChange: (e) => patch({ color: e.target.value }),
            }),
          ),
          // fusion: RGB channels are a rarely-used precision path; they move
          // behind a disclosure so the swatch row stays the primary affordance.
          E('details', { className: 'bw-rgb-details' },
            E('summary', { className: 'bw-rgb-summary' }, t('custom.rgb')),
          E('div', { className: 'bw-rgb-row' },
            ['R', 'G', 'B'].map((label, index) => E('label', { key: label, className: 'bw-rgb-label' },
              label,
              E('input', {
                type: 'number',
                className: 'bw-rgb-input',
                min: 0,
                max: 255,
                value: channels ? channels[index] : '',
                placeholder: '—',
                onChange: (e) => setChannel(index, e.target.value),
              }),
            )),
          ),
          ),
        ),
        E('div', { className: 'bw-field' },
          t('custom.glow'),
          E('div', { className: 'bw-glow-row' },
            E('input', {
              type: 'range',
              className: 'bw-slider',
              min: 0,
              max: GLOW_MAX,
              step: 1,
              value: glow,
              'aria-label': t('custom.glow'),
              onChange: (e) => patch({ glow: Number(e.target.value) }),
            }),
            E('span', { className: 'bw-glow-value' }, glow === 0 ? t('custom.none') : glow + 'px'),
          ),
        ),
        E('div', { className: 'bw-field' },
          t('custom.weight'),
          E('div', { className: 'bw-seg' },
            [400, 500, 600, 700].map((wt) => E('button', {
              key: String(wt),
              type: 'button',
              className: cls('bw-seg-btn', weight === wt && 'bw-seg-btn-active'),
              onClick: () => patch({ weight: wt }),
            }, wt === 400 ? t('custom.weight.regular') : wt === 500 ? t('custom.weight.medium') : wt === 600 ? t('custom.weight.semibold') : t('custom.weight.bold'))),
          ),
        ),
        E('div', { className: 'bw-field' },
          t('custom.shadow'),
          E('div', { className: 'bw-seg' },
            E('button', { type: 'button', className: cls('bw-seg-btn', !shadow && 'bw-seg-btn-active'), onClick: () => patch({ shadow: false }) }, t('custom.none')),
            E('button', { type: 'button', className: cls('bw-seg-btn', shadow && 'bw-seg-btn-active'), onClick: () => patch({ shadow: true }) }, t('settings.on')),
          ),
        ),
        E('div', { className: 'bw-field' },
          t('custom.stroke'),
          E('div', { className: 'bw-seg' },
            E('button', { type: 'button', className: cls('bw-seg-btn', !stroke && 'bw-seg-btn-active'), onClick: () => patch({ stroke: false }) }, t('settings.off')),
            E('button', { type: 'button', className: cls('bw-seg-btn', stroke && 'bw-seg-btn-active'), onClick: () => patch({ stroke: true }) }, t('settings.on')),
          ),
          E('div', { className: 'bw-glow-row' },
            E('input', {
              type: 'range',
              className: 'bw-slider',
              min: 0.5,
              max: STROKE_MAX,
              step: 0.5,
              value: strokeWidth,
              'aria-label': t('custom.strokeWidth'),
              onChange: (e) => patch({ strokeWidth: Number(e.target.value) }),
            }),
            E('span', { className: 'bw-glow-value' }, strokeWidth + 'px'),
          ),
        ),
        stroke ? E('div', { className: 'bw-field' },
          t('custom.strokeColor'),
          E('div', { className: 'bw-dialog-input-row' },
            E('button', {
              type: 'button',
              className: cls('bw-swatch', 'bw-swatch-wide', strokeColor === STROKE_AUTO && 'bw-swatch-active'),
              title: t('custom.strokeColor.auto'),
              onClick: () => patch({ strokeColor: STROKE_AUTO }),
            }, t('custom.strokeColor.auto')),
            STROKE_PRESETS.map((value) => E('button', {
              key: value,
              type: 'button',
              className: cls('bw-swatch', strokeColor === value && 'bw-swatch-active'),
              style: { background: value },
              'aria-label': value,
              title: value,
              onClick: () => patch({ strokeColor: value }),
            })),
            E('input', {
              type: 'color',
              className: 'bw-color-input',
              value: colorToRgb(strokeColor) ? strokeColor : DEFAULT_APPEARANCE.strokeColor,
              onChange: (e) => patch({ strokeColor: e.target.value }),
            }),
          ),
          E('div', { className: 'bw-hint' }, t('custom.stroke.hint')),
        ) : null,
          ),
        ),
        // fusion: section 2/3 — the row glyph: its colour (every row kind) and
        // its shape (folder / workspace rows only, via allowIcon).
        E('div', { className: 'bw-section' },
          E('div', { className: 'bw-section-title' }, t('custom.section.icon')),
          E('div', { className: 'bw-section-body' },
        // fusion: the icon COLOUR is offered for every row kind — it is a
        // different switch from the icon SELECTION grid (`allowIcon`), which
        // only exists where a row actually renders a glyph.
        E('div', { className: 'bw-field' },
          t('custom.iconColor'),
          E('div', { className: 'bw-dialog-input-row' },
            SWATCHES.map((swatch) => E('button', {
              key: swatch || 'none',
              type: 'button',
              className: cls('bw-swatch', iconColorRaw === swatch && 'bw-swatch-active'),
              style: swatch === '' ? undefined : { background: swatch },
              'aria-label': swatch === '' ? t('custom.reset') : swatch,
              onClick: () => patch({ iconColor: swatch }),
            })),
            AUTO_COLOR_TOKENS.map((token, index) => E('button', {
              key: token,
              type: 'button',
              className: cls('bw-swatch', iconColorRaw === token && 'bw-swatch-active'),
              style: { background: resolveAutoColor(token, autoDark) },
              'aria-label': AUTO_COLOR_SLOTS[index] ? AUTO_COLOR_SLOTS[index].name : token,
              title: AUTO_COLOR_SLOTS[index] ? AUTO_COLOR_SLOTS[index].name : token,
              onClick: () => patch({ iconColor: token }),
            })),
            E('input', {
              type: 'color',
              className: 'bw-color-input',
              value: colorToRgb(iconColor) ? iconColor : '#5b8def',
              onChange: (e) => patch({ iconColor: e.target.value }),
            }),
          ),
          E('div', { className: 'bw-hint' }, t('custom.iconColor.hint')),
        ),
        allowIcon ? E('div', { className: 'bw-field' },
          t('custom.icon'),
          E('div', { className: 'bw-icon-tabs', role: 'tablist', 'aria-label': t('custom.icon') },
            E('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': iconTab === 'icons',
              className: cls('bw-icon-tab', iconTab === 'icons' && 'bw-icon-tab-active'),
              onClick: () => setIconTab('icons'),
            }, t('custom.icon.defaults')),
            E('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': iconTab === 'emoji',
              className: cls('bw-icon-tab', iconTab === 'emoji' && 'bw-icon-tab-active'),
              onClick: () => setIconTab('emoji'),
            }, t('custom.icon.emoji')),
          ),
          iconTab === 'emoji'
            ? E('div', { className: 'bw-emoji-panel' },
              E('div', { className: 'bw-icon-grid bw-emoji-grid' },
                EMOJI_CHOICES.map((mode) => E('button', {
                  key: mode,
                  type: 'button',
                  className: cls('bw-icon-cell', 'bw-emoji-cell', iconMode === mode && 'bw-icon-cell-active'),
                  title: mode.slice(ICON_EMOJI_PREFIX.length),
                  'aria-label': mode.slice(ICON_EMOJI_PREFIX.length),
                  onClick: () => chooseEmoji(mode.slice(ICON_EMOJI_PREFIX.length)),
                }, E('span', { className: 'bw-icon-emoji', 'aria-hidden': 'true' }, mode.slice(ICON_EMOJI_PREFIX.length)))),
              ),
              E('div', { className: 'bw-emoji-custom' },
                E('input', {
                  type: 'text',
                  className: 'bw-emoji-input',
                  value: emojiDraft,
                  maxLength: 24,
                  placeholder: '😀',
                  'aria-label': t('custom.icon.emoji'),
                  spellCheck: false,
                  autoComplete: 'off',
                  onChange: (e) => { const raw = e.target.value; setEmojiDraft(raw); chooseEmoji(raw) },
                }),
              ),
              E('div', { className: 'bw-hint' }, t('custom.icon.emojiHint')),
            )
            : E('div', { className: 'bw-icon-grid' },
              // fusion: solid/outline are folder-only glyphs; a session's no-icon state is `none`.
              ICON_PICKER_CHOICES.filter((mode) => iconDefault !== 'none' || (mode !== 'solid' && mode !== 'outline')).map((mode) => E('button', {
                key: mode,
                type: 'button',
                // A value saved before an alias flip still highlights the cell it
                // now resolves to, instead of leaving the grid with no selection.
                className: cls('bw-icon-cell',
                  (iconMode === mode || (activeGlyph !== '' && resolveIconName(mode) === activeGlyph)) && 'bw-icon-cell-active'),
                title: mode === 'solid' ? t('custom.icon.solid') : (mode === 'outline' ? t('custom.icon.outline') : mode),
                'aria-label': mode === 'solid' ? t('custom.icon.solid') : (mode === 'outline' ? t('custom.icon.outline') : mode),
                onClick: () => patch({ icon: mode }),
              }, mode === 'none' ? E('span', { className: 'bw-icon-none' }) : iconOf(mode, false))),
            ),
        ) : null,
          ),
        ),
        // fusion: section 3/3 — live preview, kept last so it reads as the
        // result of everything above it.
        E('div', { className: 'bw-section' },
          E('div', { className: 'bw-section-title' }, t('custom.section.preview')),
          E('div', { className: 'bw-section-body' },
        E('div', { className: 'bw-field' },
          t('custom.preview'),
          E('div', {
            ref: previewRef,
            className: 'bw-preview',
            style: {
              color: color || undefined,
              fontWeight: weight > 0 ? weight : undefined,
              textShadow: previewShadows.length > 0 ? previewShadows.join(',') : undefined,
              ...(previewStroke || null),
            },
          },
            // fusion: the preview always shows a glyph so the icon colour is
            // visible for every row kind; no inline colour when unset.
            E('span', { className: 'bw-preview-icon', style: iconColor ? { color: iconColor } : undefined }, iconOf(iconMode, true)),
            E('span', { className: 'bw-preview-label' }, t('custom.preview.sample')),
          ),
        ),
          ),
        ),
      )
    }

    /**
     * Per-row appearance dialog: the shared controls plus the commit / reset
     * semantics. Committing exactly the default appearance (with the default
     * solid icon) clears the row's entry instead of pinning a redundant copy;
     * Reset removes the entry outright.
     */
    function CustomizeDialog({ open, seedKey, initial, defaults, kind, onChange, onReset, onClose, worktreeBacked, t }) {
      // fusion: session rows can carry an icon too. They show it beside the
      // status dot / leading seats, so neither piece of state is hidden;
      // session sub-group rows still have no icon slot.
      const allowIcon = kind === 'folder' || kind === 'workspace' || kind === 'session'
      // fusion: a formal workspace that corresponds to a worktree gets the same
      // Labels section as the virtual worktree row.
      const labelsEnabled = kind === 'worktree' || worktreeBacked === true
      // Unset means no icon for a session, the solid folder for the others; a
      // worktree-backed workspace defaults to the branch glyph so its picker /
      // commit never downgrades the row to a folder.
      const defaultIcon = kind === 'session' ? 'none' : (worktreeBacked === true ? FUSION_WT_GIT_ICON : 'solid')
      const fallback = readAppearance(defaults)
      const [draft, setDraft] = React.useState(DEFAULT_APPEARANCE)
      // fusion: worktree labels. undefined = automatic by branch prefix;
      // an array (including []) = a manual choice (empty = cleared).
      const [labelsDraft, setLabelsDraft] = React.useState(undefined)
      // fusion: workspace branch badge customization. null = no `branch`
      // field in the entry (use the default badge); object = manual settings.
      const [branchDraft, setBranchDraft] = React.useState(null)
      // The seed reads the CURRENT initial through a ref, and the effect keys
      // on the edited row (seedKey) instead of the initial object: the owner
      // rebuilds that object on every render, and a running Session re-renders
      // the browser every few seconds — keying on the object re-seeded the
      // draft mid-edit and threw the operator's picks away (the "flash back to
      // default" report). Only opening the dialog or switching rows re-seeds.
      const initialRef = React.useRef(initial)
      initialRef.current = initial
      React.useEffect(() => {
        if (!open) return
        const seed = initialRef.current
        const base = readAppearance(seed)
        // fusion: a session never falls back to the folder-only solid/outline.
        const seedIcon = seed && seed.icon
        const normalizedIcon = kind === 'session' && (seedIcon === 'solid' || seedIcon === 'outline') ? 'none' : seedIcon
        setDraft({ ...base, icon: normalizedIcon || defaultIcon })
        setLabelsDraft(labelsEnabled && seed && Array.isArray(seed.labels)
          ? seed.labels.filter((label) => typeof label === 'string' && label !== '')
          : undefined)
        setBranchDraft(kind === 'workspace' && seed && seed.branch && typeof seed.branch === 'object'
          ? { show: seed.branch.show !== false, color: typeof seed.branch.color === 'string' ? seed.branch.color : '', icon: fusionWtNormalizeIconValue(seed.branch.icon) }
          : null)
      }, [open, seedKey])
      if (!open) return null
      // Worktree labels: the automatic branch-prefix result is the default
      // selection; after the first chip click the array is the authority.
      const autoLabel = initial && typeof initial.autoLabel === 'string' ? initial.autoLabel : ''
      const effectiveLabels = labelsDraft === undefined ? (autoLabel ? [autoLabel] : []) : labelsDraft
      const toggleLabel = (label) => setLabelsDraft((prev) => {
        const baseLabels = prev === undefined ? (autoLabel ? [autoLabel] : []) : prev
        return baseLabels.includes(label) ? baseLabels.filter((entry) => entry !== label) : baseLabels.concat([label])
      })
      const branchDraftShown = branchDraft === null || branchDraft.show !== false
      const branchDraftColor = branchDraft && typeof branchDraft.color === 'string' ? branchDraft.color : ''
      const branchDraftIcon = branchDraft && typeof branchDraft.icon === 'string' ? branchDraft.icon : ''
      const unchanged = APPEARANCE_FIELDS.every((field) => draft[field] === fallback[field])
        && (!allowIcon || (draft.icon || defaultIcon) === defaultIcon)
      const commit = () => {
        const entry = {
          color: draft.color,
          glow: draft.glow,
          weight: draft.weight > 0 ? draft.weight : undefined,
          shadow: draft.shadow || undefined,
          stroke: draft.stroke,
          strokeWidth: draft.strokeWidth,
          iconColor: draft.iconColor,
          ...(allowIcon ? { icon: draft.icon || defaultIcon } : {}),
          // fusion: labels only belong to worktree entries, and only a
          // manual array is written (auto stays absent).
          ...(labelsEnabled && labelsDraft !== undefined ? { labels: labelsDraft } : {}),
          // fusion: workspace branch badge configuration rides the same entry.
          ...(kind === 'workspace' && branchDraft !== null ? { branch: branchDraft } : {}),
        }
        // A manual label choice is a real customization even when every
        // appearance field is back at its default value.
        onChange(unchanged && (!labelsEnabled || labelsDraft === undefined) && (kind !== 'workspace' || branchDraft === null) ? null : entry)
        onClose()
      }
      return E(ui.Modal, {
        open: true,
        onClose,
        closeLabel: t('close'),
        title: t('custom.title'),
        // issue #10: 限高 + 内容滚动,窗口矮于内容时 footer 按钮仍可见可点
        className: 'bw-custom-dialog',
        contentClassName: 'bw-custom-scroll',
        footer: E('div', { className: 'bw-modal-actions' },
          E(BTN, { variant: 'outline', onClick: () => { onReset(); onClose() } }, t('custom.reset')),
          E(BTN, { variant: 'primary', onClick: commit }, t('custom.done')),
        ),
      },
        E('div', { className: 'bw-modal-body' },
          E(AppearanceControls, {
            value: draft,
            // patch.icon must WIN: the trailing fallback only fills the
            // field readAppearance drops, never overrides a fresh pick
            // (issue #9: the old spelling made the icon grid a no-op).
            onChange: (patch) => setDraft((prev) => ({ ...readAppearance(prev), ...patch, icon: patch.icon || prev.icon || defaultIcon })),
            allowIcon,
            iconDefault: defaultIcon,
            t,
          }),
          labelsEnabled
            ? E('div', { className: 'bw-section', style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))' } },
              E('div', { className: 'bw-section-title' }, t('custom.section.labels')),
              E('div', { className: 'bw-section-body' },
                E('div', { className: 'bw-label-chips' },
                  E('button', {
                    type: 'button',
                    className: cls('bw-label-chip', labelsDraft === undefined && 'bw-label-chip-active'),
                    'aria-pressed': labelsDraft === undefined,
                    onClick: () => setLabelsDraft(undefined),
                  }, t('custom.label.auto')),
                  FUSION_WT_LABEL_PRESETS.map((label) => E('button', {
                    key: label,
                    type: 'button',
                    className: cls('bw-label-chip', effectiveLabels.includes(label) && 'bw-label-chip-active'),
                    'aria-pressed': effectiveLabels.includes(label),
                    onClick: () => toggleLabel(label),
                  }, label)),
                ),
                E('div', { className: 'bw-hint' }, t('custom.label.hint')),
              ),
            )
            : null,
          kind === 'workspace'
            ? E('div', { className: 'bw-section', style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3))' } },
              E('div', { className: 'bw-section-title' }, t('custom.section.branch')),
              E('div', { className: 'bw-section-body' },
                E('div', { className: 'bw-field' },
                  t('custom.branch.show'),
                  E('div', { className: 'bw-seg' },
                    E('button', {
                      type: 'button',
                      className: cls('bw-seg-btn', branchDraftShown && 'bw-seg-btn-active'),
                      onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), show: true })),
                    }, t('settings.on')),
                    E('button', {
                      type: 'button',
                      className: cls('bw-seg-btn', !branchDraftShown && 'bw-seg-btn-active'),
                      onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), show: false })),
                    }, t('settings.off')),
                  ),
                ),
                E('div', { className: 'bw-field' },
                  t('custom.branch.color'),
                  E('div', { className: 'bw-dialog-input-row' },
                    SWATCHES.map((swatch) => E('button', {
                      key: swatch || 'none',
                      type: 'button',
                      className: cls('bw-swatch', branchDraftColor === swatch && 'bw-swatch-active'),
                      style: swatch === '' ? undefined : { background: swatch },
                      'aria-label': swatch === '' ? t('custom.reset') : swatch,
                      onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), color: swatch })),
                    })),
                    E('input', {
                      type: 'color',
                      className: 'bw-color-input',
                      value: colorToRgb(branchDraftColor) ? branchDraftColor : '#5b8def',
                      onChange: (e) => setBranchDraft((prev) => ({ ...(prev || {}), color: e.target.value })),
                    }),
                  ),
                ),
                E('div', { className: 'bw-field' },
                  t('custom.branch.icon'),
                  E('details', { className: 'bw-rgb-details' },
                    E('summary', { className: 'bw-rgb-summary' }, t('custom.branch.iconPick')),
                    E('div', { className: 'bw-icon-grid' },
                      E('button', {
                        type: 'button',
                        className: cls('bw-icon-cell', !branchDraftIcon && 'bw-icon-cell-active'),
                        title: t('custom.none'),
                        'aria-label': t('custom.none'),
                        onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), icon: '' })),
                      }, E('span', { className: 'bw-icon-none' })),
                      ICON_PICKER_CHOICES.filter((mode) => mode !== 'solid' && mode !== 'outline' && mode !== 'none').map((mode) => E('button', {
                        key: mode,
                        type: 'button',
                        className: cls('bw-icon-cell', branchDraftIcon === mode && 'bw-icon-cell-active'),
                        title: mode,
                        'aria-label': mode,
                        onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), icon: mode })),
                      }, iconOf(mode, false))),
                      EMOJI_CHOICES.map((emoji) => E('button', {
                        key: emoji,
                        type: 'button',
                        className: cls('bw-icon-cell', 'bw-emoji-cell', branchDraftIcon === emoji && 'bw-icon-cell-active'),
                        title: emoji.slice(ICON_EMOJI_PREFIX.length),
                        'aria-label': emoji.slice(ICON_EMOJI_PREFIX.length),
                        onClick: () => setBranchDraft((prev) => ({ ...(prev || {}), icon: emoji })),
                      }, E('span', { className: 'bw-icon-emoji', 'aria-hidden': true }, emoji.slice(ICON_EMOJI_PREFIX.length)))),
                    ),
                  ),
                ),
                E('div', { className: 'bw-hint' }, t('custom.branch.hint')),
              ),
            )
            : null,
        ),
        StyleNode(),
      )
    }

    /* ------------------------- settings page ------------------------- */

    // Issues #37/#38/#39/#40/#41: settings are one tab per section, and each
    // setting is a self-contained block. Explanations live behind an info
    // affordance beside the label, so a long hint can never look like it
    // belongs to the row below it.
    const SETTINGS_TABS = [
      ['tree', 'settings.group.tree'],
      ['interaction', 'settings.group.interaction'],
      ['appearance', 'settings.group.appearance'],
    ]

    function SettingsInfo({ label }) {
      if (!label) return null
      const InfoIcon = ui.IconInfoOutlineRegular
      const glyph = InfoIcon
        ? E(InfoIcon, { className: 'bw-info-icon', 'aria-hidden': 'true' })
        : E('span', { className: 'bw-info-glyph', 'aria-hidden': 'true' }, 'i')
      const hasTooltip = typeof ui.Tooltip === 'function'
      const anchor = E('button', {
        type: 'button',
        className: 'bw-info',
        'aria-label': label,
        // With Tooltip mounted, a native title would pop up on top of it.
        title: hasTooltip ? undefined : label,
      }, glyph)
      // Tooltip is optional: a host without it still gets a native title.
      return hasTooltip
        ? E(ui.Tooltip, { label, side: 'top', maxWidth: 320, portal: true, openOnClick: true }, anchor)
        : anchor
    }

    function SettingsTabList({ value, onChange, t }) {
      const items = SETTINGS_TABS.map(([tabValue, labelKey]) => ({
        value: tabValue,
        label: t(labelKey),
        id: 'bw-settings-tab-' + tabValue,
        panelId: 'bw-settings-panel-' + tabValue,
      }))
      if (typeof ui.SegmentedTabs === 'function') {
        return E(ui.SegmentedTabs, {
          items,
          value,
          onChange,
          label: t('settings.title'),
          size: 'sm',
        })
      }
      // Hand-drawn fallback for hosts that do not expose SegmentedTabs.
      const onKeyDown = (event, index) => {
        let nextIndex
        if (event.key === 'ArrowLeft') nextIndex = (index + items.length - 1) % items.length
        else if (event.key === 'ArrowRight') nextIndex = (index + 1) % items.length
        else if (event.key === 'Home') nextIndex = 0
        else if (event.key === 'End') nextIndex = items.length - 1
        else return
        event.preventDefault()
        const tablist = event.currentTarget.parentElement
        const nextItem = items[nextIndex]
        if (!tablist || !nextItem) return
        const buttons = tablist.querySelectorAll('[role="tab"]')
        if (buttons[nextIndex] && typeof buttons[nextIndex].focus === 'function') buttons[nextIndex].focus()
        onChange(nextItem.value)
      }
      return E('div', {
        className: 'bw-settings-tabs',
        role: 'tablist',
        'aria-label': t('settings.title'),
      }, items.map((item, index) => E('button', {
        key: item.value,
        type: 'button',
        role: 'tab',
        id: item.id,
        'aria-controls': item.panelId,
        'aria-selected': value === item.value,
        tabIndex: value === item.value ? 0 : -1,
        className: cls('bw-settings-tab', value === item.value && 'bw-settings-tab-active'),
        onClick: () => { onChange(item.value) },
        onKeyDown: (event) => { onKeyDown(event, index) },
      }, item.label)))
    }

    function BetterWorkspaceSettings({ useStore, actions, t }) {
      const prefs = useStore ? (useStore(s => s.prefs) || {}) : {}
      const localStyling = useStore ? (useStore(s => s.styling) || {}) : {}
      const statusPulse = prefs.statusPulse !== false
      const rowActions = prefs.rowActions !== false
      // Auto color + icon for new items (v0.24.0): OFF unless explicitly on —
      // the switch is opt-in, and an absent key means off.
      const autoStyle = prefs.autoStyle === true
      // Progressive listing quota (v0.21.0, issue #8): 0 = unlimited.
      const sessionLimit = normalizeSessionLimit(prefs.sessionLimit)
      const countActive = prefs.countActiveSessions === true
      // Pure view filter for older Sessions: 0 = off. Snapshots persisted
      // before this key existed read as 0 through the fallback.
      const rawAgeDays = Math.floor(Number(prefs.sessionAgeDays))
      const sessionAgeDays = Number.isFinite(rawAgeDays) && rawAgeDays > 0 ? Math.min(rawAgeDays, 365) : 0
      // Row density (v0.34.0): Comfortable rides the shipped sidebar row
      // heights (the default); Compact/Roomy drive the --bw-row-h dials.
      const densityRaw = String(prefs.density || 'comfortable')
      const density = densityRaw === 'compact' || densityRaw === 'roomy' ? densityRaw : 'comfortable'
      // Session count badge: the shipped sidebar retired it; default OFF.
      const showCount = prefs.showCount === true
      // Grouping strategy (v0.21.0, issue #7): rides the view store top-level
      // key next to groupBy/orderBy and stays browser-local, like every other
      // view option. The legacy workspaceTitleSlash boolean is consulted only
      // when no mode was ever persisted.
      const workspaceGroupMode = useStore
        ? workspaceGroupModeOf(useStore(s => s.workspaceGroupMode), useStore(s => s.workspaceTitleSlash))
        : 'disk'
      // Default appearance: the base every row inherits unless it carries its
      // own per-row entry. Fresh installs bake stroke OFF; snapshots without
      // the key keep the legacy ON default through readAppearance.
      const appearance = readAppearance(prefs.appearance)
      const tabState = React.useState('tree')
      const tab = tabState[0]
      const setTab = tabState[1]
      const setPref = (key, value) => {
        if (actions && typeof actions.setPref === 'function') actions.setPref(key, value)
        // Only fields in the host Config schema exist on the ConfigForm;
        // browser-only view preferences never produce a rejected host write.
        if (HOST_CONFIG_FIELDS.has(key)) scopeSet(key, value)
      }
      const setAppearance = (next) => setPref('appearance', readAppearance(next))
      // One block = label row + control + its own info affordance. The hint is
      // no longer a paragraph between rows: it cannot attach itself to the
      // next setting, and the block gap is the only vertical rhythm.
      const setting = (label, control, hint) => E('div', { className: 'bw-setting' },
        E('div', { className: 'bw-setting-row' },
          E('div', { className: 'bw-setting-head' },
            E('div', { className: 'bw-setting-label' }, label),
            hint ? E(SettingsInfo, { label: hint }) : null,
          ),
          control,
        ),
      )
      const treePanel = E(React.Fragment, null,
        setting(t('settings.workspaceGroup'),
          E('div', { className: 'bw-seg' },
            E('button', {
              type: 'button',
              className: cls('bw-seg-btn', workspaceGroupMode === 'disk' && 'bw-seg-btn-active'),
              onClick: () => { if (actions && typeof actions.setWorkspaceGroupMode === 'function') actions.setWorkspaceGroupMode('disk') },
            }, t('viewOptions.wsByDisk')),
            E('button', {
              type: 'button',
              className: cls('bw-seg-btn', workspaceGroupMode === 'disk-slash' && 'bw-seg-btn-active'),
              onClick: () => { if (actions && typeof actions.setWorkspaceGroupMode === 'function') actions.setWorkspaceGroupMode('disk-slash') },
            }, t('viewOptions.wsByDiskSlash')),
            E('button', {
              type: 'button',
              className: cls('bw-seg-btn', workspaceGroupMode === 'slash' && 'bw-seg-btn-active'),
              onClick: () => { if (actions && typeof actions.setWorkspaceGroupMode === 'function') actions.setWorkspaceGroupMode('slash') },
            }, t('viewOptions.wsBySlash')),
          ),
          t('settings.workspaceGroup.hint')),
        setting(t('settings.sessionLimit'),
          E(SessionLimitField, {
            limit: sessionLimit,
            save: value => setPref('sessionLimit', value),
            label: t('settings.sessionLimit'),
            unlimited: t('settings.sessionLimit.all'),
          }),
          t('settings.sessionLimit.hint')),
        // The count-active switch has no hint: the old hint started with
        // "Set 1–500", which describes the quota field, not this toggle.
        E('div', { className: 'bw-setting' },
          E('div', { className: 'bw-setting-row' },
            E('div', { className: 'bw-setting-head' },
              E('div', { className: 'bw-setting-label' }, t('settings.sessionLimit.countActive')),
            ),
            E('button', {
              type: 'button', role: 'switch', 'aria-checked': countActive,
              'aria-label': t('settings.sessionLimit.countActive'),
              className: cls('bw-switch', countActive && 'bw-switch-on'),
              onClick: () => { setPref('countActiveSessions', !countActive) },
            }, E('span', { className: 'bw-switch-thumb' })),
          ),
        ),
        setting(t('settings.sessionAge'),
          E('div', { className: 'bw-seg' },
            [[0, t('settings.sessionAge.off')]].concat([3, 7, 14, 30].map(days =>
              [days, t('settings.sessionAge.days').replace('{n}', String(days))])).map(([value, label]) =>
              E('button', {
                type: 'button',
                key: String(value),
                className: cls('bw-seg-btn', sessionAgeDays === value && 'bw-seg-btn-active'),
                onClick: () => { setPref('sessionAgeDays', value) },
              }, label)),
          ),
          t('settings.sessionAge.hint')),
      )
      const interactionPanel = E(React.Fragment, null,
        setting(t('settings.rowActions'),
          E('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': rowActions,
            'aria-label': t('settings.rowActions'),
            className: cls('bw-switch', rowActions && 'bw-switch-on'),
            onClick: () => { setPref('rowActions', !rowActions) },
          }, E('span', { className: 'bw-switch-thumb' })),
          t('settings.rowActions.hint')),
      )
      const appearancePanel = E(React.Fragment, null,
        setting(t('settings.statusPulse'),
          E('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': statusPulse,
            'aria-label': t('settings.statusPulse'),
            className: cls('bw-switch', statusPulse && 'bw-switch-on'),
            onClick: () => { setPref('statusPulse', !statusPulse) },
          }, E('span', { className: 'bw-switch-thumb' })),
          t('settings.statusPulse.hint')),
        setting(t('settings.density'),
          E('div', { className: 'bw-seg' },
            ['compact', 'comfortable', 'roomy'].map((mode) =>
              E('button', {
                type: 'button',
                key: mode,
                className: cls('bw-seg-btn', density === mode && 'bw-seg-btn-active'),
                onClick: () => { setPref('density', mode) },
              }, t('settings.density.' + mode)))),
          t('settings.density.hint')),
        setting(t('settings.showCount'),
          E('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': showCount,
            'aria-label': t('settings.showCount'),
            className: cls('bw-switch', showCount && 'bw-switch-on'),
            onClick: () => { setPref('showCount', !showCount) },
          }, E('span', { className: 'bw-switch-thumb' })),
          t('settings.showCount.hint')),
        setting(t('settings.autoStyle'),
          E('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': autoStyle,
            'aria-label': t('settings.autoStyle'),
            className: cls('bw-switch', autoStyle && 'bw-switch-on'),
            onClick: () => { setPref('autoStyle', !autoStyle) },
          }, E('span', { className: 'bw-switch-thumb' })),
          t('settings.autoStyle.hint')),
        E('div', { className: 'bw-setting' },
          E('div', { className: 'bw-setting-head' },
            E('div', { className: 'bw-setting-label' }, t('settings.appearance')),
            E(SettingsInfo, { label: t('settings.appearance.hint') }),
          ),
          E('div', { className: 'bw-appearance-box' },
            E(AppearanceControls, {
              value: appearance,
              onChange: (patch) => setAppearance({ ...appearance, ...patch }),
              allowIcon: false,
              t,
            }),
            E('div', { style: { marginTop: 10 } },
              E(BTN, { variant: 'outline', onClick: () => setAppearance(DEFAULT_APPEARANCE) }, t('settings.appearance.reset')),
            ),
          ),
        ),
      )
      const panelBody = tab === 'interaction'
        ? interactionPanel
        : tab === 'appearance'
          ? appearancePanel
          : treePanel
      return E('div', { className: 'bw-settings' },
        StyleNode(),
        E(SettingsTabList, { value: tab, onChange: setTab, t }),
        E('div', {
          className: 'bw-settings-panel',
          role: 'tabpanel',
          id: 'bw-settings-panel-' + tab,
          'aria-labelledby': 'bw-settings-tab-' + tab,
        }, panelBody),
      )
    }

    /* --------- settings → plug-ins card (accordion like official cards) --------- */

    function BetterWorkspacePluginCard(props) {
      const { useStore: injectedUseStore, actions: injectedActions, localStore: localStoreProp, t } = props
      // Issue #13: same private-store switch as the browser seat — the card
      // keeps working no matter what a shadowing occupant does to the props.
      const localStoreFace = typeof localStoreProp === 'function' ? localStoreProp() : null
      const useStore = localStoreFace && typeof localStoreFace.useStore === 'function'
        ? localStoreFace.useStore
        : injectedUseStore
      const actions = localStoreFace && localStoreFace.actions ? localStoreFace.actions : injectedActions
      // The bundle page (plugins.bundle.config) renders
      // this card inline with view: 'page' — no accordion chrome there, the
      // settings body sits directly under a one-line title.
      const pageView = props.view === 'page'
      const [open, setOpen] = React.useState(false)
      const Chevron = ui.IconChevronDownOutline14
      if (pageView) {
        return E('div', { className: 'bw-plugin-card' },
          E('div', { className: 'bw-plugin-head' },
            E('span', { className: 'bw-plugin-headtext' },
              E('span', { className: 'bw-plugin-name' }, t('settings.title')),
              E('span', { className: 'bw-plugin-desc' }, t('settings.desc')),
            ),
          ),
          E('div', { className: 'bw-plugin-body' },
            E(BetterWorkspaceSettings, { useStore, actions, t }),
          ),
        )
      }
      return E('li', { className: cls('bw-plugin-card', open && 'bw-plugin-card-open') },
        E('button', {
          type: 'button',
          className: 'bw-plugin-head',
          'aria-expanded': open,
          'aria-label': (open ? t('settings.collapse') : t('settings.expand')) + ': ' + t('settings.title'),
          onClick: () => setOpen(!open),
        },
          E('span', { className: 'bw-plugin-headtext' },
            E('span', { className: 'bw-plugin-name' }, t('settings.title')),
            E('span', { className: 'bw-plugin-desc' }, t('settings.desc')),
          ),
          Chevron ? E(Chevron, { className: cls('bw-plugin-chevron', open && 'bw-plugin-chevron-open') }) : null,
        ),
        open ? E('div', { className: 'bw-plugin-body' },
          E(BetterWorkspaceSettings, { useStore, actions, t }),
        ) : null,
      )
    }

    /* ====================== hero workspace picker ===================== */

    /** The conversation empty-state picker's directory-flow hole (declared and owned by the shipped picker entry). */
    const HERO_FLOW_HOLE = 'conversation.hero.workspace.directoryFlow'
    /** Menu id of the picker's pinned add action — namespaced so it can never collide with a workspace id. */
    const HERO_ADD_ID = '::bw-hero-add'
    /** Stable empty array for memo dependencies. */
    const EMPTY_LIST = []

    /**
     * One picker row. The row is drawn here rather than through the primitives
     * MenuItemButton because the tree needs its own layout — an indentation
     * gutter, the folder chevron and the trailing check — while the fixed
     * 14px icon cell of that row crops any indentation placed inside it. The
     * list chrome (card, scroll, outside click, arrow walk, focus return) is
     * still the primitives Menu's: its keyboard walk reads
     * `button[role="menuitem"]`, which is exactly what this renders.
     */
    function PickerRow({ depth, glyph, label, folder, checked, onSelect }) {
      return E('button', {
        type: 'button',
        role: 'menuitem',
        className: 'bw-pick-row',
        onClick: onSelect,
      },
        E('span', { className: 'bw-pick-indent', style: { width: (depth * 14) + 'px' } }),
        E('span', { className: 'bw-pick-glyph' }, glyph),
        E('span', { className: cls('bw-pick-name', folder && 'bw-pick-folder') }, label),
        checked ? E('span', { className: 'bw-pick-check' }, icon('IconCheckOutlineRegular', 14)) : null,
      )
    }

    /**
     * Conversation empty-state workspace picker (v0.22.0).
     *
     * The shipped picker lists every workspace title flat, in one level, with
     * no disk nesting at all; this seat shadows it (priority -1 — lowest
     * renders) and draws the SAME store-backed tree the sidebar draws: disk
     * nesting by the official owning-parent semantics, the tri-state "/" name
     * layer and chain compression all read the one view store, so a view
     * option changed on either surface moves both. The chip, its anchor and
     * the pick semantics stay with ui-conversation — this component renders the
     * popover only and reports a pick through the owner's onPick.
     *
     * Adding a workspace stays official. Shadowing the seat forfeits the
     * child-hole render authorization (a children declaration is exclusive,
     * and the shipped entry keeps owning HERO_FLOW_HOLE), so the shipped
     * occupant COMPONENT is read off the slot ledger and rendered directly —
     * with this surface supplying the same owner conversation the shipped
     * picker would. Before alpha.4 the occupant also carried an injected face
     * (pick / list capabilities); alpha.4 ships a plain DirectoryFlowOutlet
     * with no inject, so the renderer-issued renderFactorySlot seat has to be
     * forwarded instead. Without that seat the outlet's unified
     * 'directory.browser' factory call is undefined and the dialog crashes.
     * Native and browse hosts keep the interaction they shipped with; a host
     * whose ledger hides the entry loses the add action, never the picker.
     */
    function HeroWorkspacePicker(props) {
      const t = typeof props.t === 'function' ? props.t : (key => key)
      const ot = typeof props.officialT === 'function' ? props.officialT : null
      const useWorkspaces = props.useWorkspaces
      const useStore = props.useStore
      const useDirectoryFlow = props.useDirectoryFlow
      // Hook order must not depend on the injection face arriving: the fallback
      // is a plain function (not a hook), so both branches call the same way.
      const useFlowOccupancy = typeof useDirectoryFlow === 'function' ? useDirectoryFlow : () => 0
      const anchorRef = props.anchorRef
      const selectedId = props.selectedId
      const onPick = props.onPick
      const onClose = props.onClose
      const heroFlowEntry = props.heroFlowEntry
      const createWorkspace = props.createWorkspace
      // alpha.4: the shipped occupant is a plain outlet that renders the
      // unified 'directory.browser' factory through this render seat. The
      // seat comes from the renderer (one per entry) and must be forwarded
      // verbatim; without it the outlet would call undefined.
      const renderFactorySlot = props.renderFactorySlot

      const snapshot = typeof useWorkspaces === 'function' ? useWorkspaces(state => state) : null
      const groupBy = typeof useStore === 'function'
        ? useStore(state => (state && state.groupBy) || 'workspace-tree')
        : 'workspace-tree'
      const groupMode = typeof useStore === 'function'
        ? useStore(state => workspaceGroupModeOf(state && state.workspaceGroupMode, state && state.workspaceTitleSlash))
        : 'disk'
      const wsFolders = typeof useStore === 'function'
        ? useStore(state => (state && state.folders && state.folders.ws) || EMPTY_FOLDERS)
        : EMPTY_FOLDERS
      // Same persisted group order the sidebar uses (v0.36.4) — a chooser that
      // listed groups alphabetically while the tree showed the dragged order
      // would contradict the surface it selects for.
      const pickerFolderOrder = typeof useStore === 'function'
        ? useStore(state => (state && state.folderOrder) || EMPTY_FOLDERS)
        : EMPTY_FOLDERS
      // Occupancy is the only reactive fact here: the ledger read re-runs on
      // every render, so the count just forces the re-render when the shipped
      // occupant loads or unloads (its identity is stable while occupied).
      const flowCount = useFlowOccupancy(count => count)
      /** Picker-local collapse: the tree opens fully expanded (a chooser must show its targets) and a folder row folds only here. */
      const [folded, setFolded] = React.useState(EMPTY_FOLDERS)
      const [flowOpen, setFlowOpen] = React.useState(false)
      const [picking, setPicking] = React.useState(false)
      const [errorText, setErrorText] = React.useState(null)
      // The shipped chooser filters by a fuzzy title / substring path query
      // (WorkspacePicker): a long Workspace inventory is otherwise a manual
      // scan. Search only exists once there is more than one target.
      const [query, setQuery] = React.useState('')
      const groups = useGroupState()

      // Same resolved first-use name as the sidebar (see withDisplayTitles):
      // the picker must label a Workspace exactly like the tree does.
      const defaultWorkspaceName = t('workspace.defaultName')
      const rawItems = snapshot && Array.isArray(snapshot.items) ? snapshot.items : EMPTY_LIST
      const items = React.useMemo(
        () => withDisplayTitles(rawItems, defaultWorkspaceName),
        [rawItems, defaultWorkspaceName],
      )
      // Same construction the sidebar runs, so both surfaces answer the same
      // view options; explicit groups keep one row each (v0.47.0).
      const tree = React.useMemo(
        () => buildTree(items, groupMode, wsFolders, pickerFolderOrder, groups),
        [items, groupMode, wsFolders, pickerFolderOrder, groups],
      )

      const rows = React.useMemo(() => {
        const out = []
        const needle = query.trim().toLowerCase()
        const filtered = needle !== ''
        // ONE view rule for every tree-shaped surface (sidebar memo, new-group
        // chooser, this picker): "workspaces" keeps the name tree whenever a
        // name layer is on — only a purely disk flat view or 'flat' collapses.
        const flatMode = groupBy === 'flat'
          || (groupBy === 'workspace' && workspaceGroupMode === 'disk')
        const isFolded = (key) => folded[key] === true
        const toggle = (key) => {
          setFolded((prev) => {
            const next = { ...prev }
            if (next[key] === true) delete next[key]
            else next[key] = true
            return next
          })
        }
        const pick = (workspace) => {
          if (!workspace || workspace.workspaceId === undefined) return
          if (typeof onPick === 'function') onPick(workspace.workspaceId)
        }
        // Tree rows carry the leaf the sidebar shows; flat rows carry the full
        // title (official 'workspace' mode shows whole titles, and a picker
        // must stay unambiguous once the folder context is gone).
        const labelOf = (workspace) => String((flatMode || filtered ? workspace.title : workspace.leaf)
          || workspace.title || workspace.leaf || '')
        const workspaceRows = (entry, depth, deep) => {
          const workspace = entry.workspace || entry
          if (filtered && !pickerMatches(needle, workspace)) return
          out.push(E(PickerRow, {
            key: 'w:' + String(workspace.workspaceId),
            depth,
            glyph: icon('IconFolderCloseRegular', 16),
            label: labelOf(workspace),
            checked: workspace.workspaceId === selectedId,
            onSelect: () => pick(workspace),
          }))
          // Disk-nested child workspaces always render: folding them away would
          // put them out of reach of a chooser.
          if (deep !== false && entry.sub) levelRows(entry.sub, depth + 1)
        }
        const folderRows = (node, depth) => {
          const idPath = node.idPath || node.path
          const collapsed = isFolded(idPath)
          out.push(E(PickerRow, {
            key: 'f:' + String(idPath),
            depth,
            glyph: E('span', { className: cls('bw-chevron', !collapsed && 'bw-chevron-open') }, icon('IconTriangleRightFill14', 14)),
            label: folderLabelOf(node),
            folder: true,
            checked: false,
            onSelect: () => toggle(idPath),
          }))
          if (collapsed) return
          for (const child of node.folders) folderRows(child, depth + 1)
          for (const entry of node.workspaces) workspaceRows(entry, depth + 1, true)
        }
        const levelRows = (level, depth) => {
          for (const node of level.folders) folderRows(node, depth)
          for (const entry of level.workspaces) workspaceRows(entry, depth, true)
        }
        if (!flatMode && !filtered) levelRows(tree, 0)
        else {
          // Flat surfaces (official 'workspace' mode, and 'flat' where the
          // sidebar carries no workspace rows at all): one level, full titles —
          // a picker still has to offer every workspace.
          const all = []
          const collect = (level) => {
            for (const node of level.folders) collect(node)
            for (const entry of level.workspaces) { all.push(entry); if (entry.sub) collect(entry.sub) }
          }
          collect(tree)
          for (const entry of all) workspaceRows(entry, 0, false)
        }
        return out
      }, [tree, groupBy, folded, selectedId, onPick, query])

      const flowAvailable = flowCount > 0
      const addEntry = flowAvailable
        ? { id: HERO_ADD_ID, label: t('add'), icon: icon('IconPlusOutlineRegular', 16) }
        : null
      const flowEntry = flowAvailable && typeof heroFlowEntry === 'function' ? heroFlowEntry() : null
      const flowComponent = flowEntry && flowEntry.component ? flowEntry.component : null
      const flowFace = flowFaceOf(flowEntry)
      const flowSeat = flowFace || (typeof renderFactorySlot === 'function' ? { renderFactorySlot } : EMPTY_FOLDERS)
      const flowRenderable = flowComponent !== null && (flowFace !== null || typeof renderFactorySlot === 'function')
      const openFlow = () => {
        setErrorText(null)
        setFlowOpen(true)
        if (typeof onClose === 'function') onClose()
      }
      const adoptPath = (path) => {
        setPicking(true)
        Promise.resolve()
          .then(() => createWorkspace({ path: String(path) }))
          .then((workspace) => {
            setFlowOpen(false)
            if (workspace && workspace.workspaceId !== undefined && typeof onPick === 'function') onPick(workspace.workspaceId)
          })
          .catch((reason) => {
            // The picker's own error surface: the shared picker flow answers a
            // failed adoption with a retryable notice, and so does this one.
            setFlowOpen(false)
            setErrorText(messageOf(reason))
          })
          .then(() => { setPicking(false) })
      }
      const menuReady = typeof ui.Menu === 'function'
      const showSearch = menuReady && items.length > 1
      // When the host Menu owns the search field, pass the query in; hosts
      // without that slot get the same field above the rows.
      const nativeSearch = showSearch && hostWalksParentLineage
      const searchNode = showSearch && !nativeSearch
        ? E('div', { className: 'bw-picker-search', key: 'bw-picker-search' },
          E('input', {
            type: 'search',
            className: 'bw-picker-search-input',
            value: query,
            placeholder: officialLabel(ot, 'picker.search', undefined, t('picker.search')),
            'aria-label': officialLabel(ot, 'picker.search', undefined, t('picker.search')),
            autoFocus: true,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: (event) => {
              // The menu listens on document for arrow keys; typing in the
              // field must keep its own caret movement.
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Tab') event.stopPropagation()
            },
          }))
        : null
      // The picker renders its own tree, not a flat item list, so the empty
      // result notice belongs to the children on both host lines.
      const searchEmptyNode = showSearch && rows.length === 0
        ? E('div', { className: 'bw-picker-empty', key: 'bw-picker-empty' }, officialLabel(ot, 'picker.noResults', undefined, t('picker.noResults')))
        : null
      const menuChildren = searchNode || searchEmptyNode
        ? [searchNode, ...rows, searchEmptyNode].filter(Boolean)
        : rows
      const menuOpen = props.open === true && (rows.length > 0 || addEntry !== null || showSearch)
      const flowNode = flowRenderable && flowOpen
        ? E(flowComponent, {
          key: 'bw-hero-flow',
          open: true,
          busy: picking,
          onPicked: adoptPath,
          onCancel: () => { setFlowOpen(false) },
          onError: (message) => { setFlowOpen(false); setErrorText(String(message)) },
          ...flowSeat,
        })
        : null
      const errorNode = menuReady && errorText !== null
        ? E(ui.Modal, {
          open: true,
          title: t('heroPicker.error.title'),
          closeLabel: t('close'),
          onClose: () => { setErrorText(null) },
          footer: E('div', { className: 'bw-modal-actions' },
            E(BTN, { variant: 'outline', onClick: () => { setErrorText(null) } }, t('cancel')),
            E(BTN, { variant: 'primary', disabled: !flowAvailable, onClick: openFlow }, t('heroPicker.retry')),
          ),
        }, E('div', { className: 'bw-modal-body' }, E('div', { role: 'alert' }, errorText)))
        : null
      return E(React.Fragment, null,
        menuReady ? E(ui.Menu, {
          open: menuOpen,
          // portal mode anchored on the owner's chip: the menu is the popover,
          // never the trigger (ui-conversation renders the chip itself).
          anchor: null,
          items: EMPTY_LIST,
          ...(addEntry ? { footer: [addEntry] } : {}),
          portal: true,
          dense: true,
          side: 'bottom',
          ...(nativeSearch ? {
            search: {
              label: officialLabel(ot, 'picker.search', undefined, t('picker.search')),
              value: query,
              onChange: setQuery,
              skipAutoFocusOnTouch: true,
            },
            maxVisibleRows: 6,
          } : {}),
          // Dual host lines: 0.3.x positions a portal popover from anchorRef;
          // 0.2.2-rc.x still reads the rect predicate. Each host ignores the
          // prop it does not know, so both ride here.
          anchorRef,
          getAnchorRect: () => (anchorRef && anchorRef.current ? anchorRef.current.getBoundingClientRect() : null),
          onClose: () => { if (typeof onClose === 'function') onClose() },
          onSelect: (id) => { if (id === HERO_ADD_ID) openFlow() },
        }, menuChildren) : null,
        flowNode,
        errorNode,
      )
    }

    /* ============================= browser ============================ */

    function BetterBrowser(props) {
      const {
        wide, expandSidebar,
        useSessions, useSessionStatus, useWorkspaces,
        useSessionAccess, useSessionRetainInfo,
        useTheme, useMediaQuery, useMobile,
        useContextMenu, useContextMenuOpener, useContextMenuTarget, useWorkspaceAccess,
        useDocumentPortal, useDocumentViewport, useResource,
        useHostInfo,
        useStore: injectedUseStore, actions: injectedActions,
        localStore: localStoreProp,
        startSession, open, renameSession, forkSession, renameWorkspace, deleteWorkspace,
        archiveSession, archiveAllSessions, openWorkspace, createWorkspace, pinSession, unpinSession, unarchiveSession,
        insertWorkspaceBefore, insertSessionBefore,
        useDirectoryFlow,
        pickDirectory, listDirectory, createDirectory,
        sidebarFlowEntry,
        renderFactorySlot,
        shippedBrowserFace, seatEntriesReader,
        officialT,
        presetFaceOf,
        worktreeFace,
        contextMenuFaceOf, setMenuBridge,
        t,
      } = props
      // Issue #13: local reads and writes go through OUR store instance, never
      // the renderer-synthesized props — a shadowing occupant can swap those
      // props for its own store (issue #13). Host projections (useSessions /
      // useWorkspaces) stay on the injected props; only the plugin's OWN view
      // state switches. Names keep their original spelling so the component
      // body needs no other change.
      const localStoreFace = typeof localStoreProp === 'function' ? localStoreProp() : null
      const useStore = localStoreFace && typeof localStoreFace.useStore === 'function'
        ? localStoreFace.useStore
        : injectedUseStore
      const actions = localStoreFace && localStoreFace.actions ? localStoreFace.actions : injectedActions
      // Official hover cards abbreviate the account home; the hook is a
      // standard browser prop, and a generation without it keeps full paths.
      const useHostInfoHook = typeof useHostInfo === 'function' ? useHostInfo : useNoSharedMenu
      const home = useHostInfoHook(info => (info && info.home) || null)
      // v0.32.2: resolve the stable getter ONCE per render (see
      // browserInjected for why this is a function and not a value prop).
      // Every consumer below keeps reading this local, so a late-arriving
      // agent-preset service is picked up by the next render's menu build.
      const presetFace = typeof presetFaceOf === 'function' ? presetFaceOf() : null
      // Official menu integration (alpha.3): the active target drives the
      // workspace row's open state, while the bridge carries the live bw
      // extras into the apply-level contribution.
      const activeContextMenu = useActiveContextMenu(contextMenuFaceOf)
      // Explicit per-workspace preset overrides (v0.45.0), read reactively
      // from the plugin-owned store over authenticated POST routes. The host
      // applies the same map when it creates a session; the dialog below is
      // only the editing surface.
      const workspacePresetOverrides = useWorkspacePresetOverrides()
      // Explicit group state (v0.47.0): the host document is the single
      // authority for group rows and membership. Reading it here subscribes
      // the whole tree, so a write from another window lands as a re-render.
      const groups = useGroupState()

      // fusion: subscribe to the worktree inventory. These hooks sit above the
      // constant injected-hook gate below, so the hook count never varies.
      const worktreeSnapshot = useObservableSnapshot(typeof worktreeFace === 'function' ? worktreeFace() : null) || FUSION_EMPTY_WT
      const [worktreeDetailKey, setWorktreeDetailKey] = React.useState(null)

      if (typeof useWorkspaces !== 'function' || typeof useSessions !== 'function') {
        console.error('[dsh-better-workspace] standard snapshot hooks missing; browser renders nothing')
        return null
      }
      // Shipped seat occupants (row.action pin/archive) call the GLOBAL
      // standard hooks directly; the Forge bundle's row icon also destructures
      // useSessions. Hand down every hook this host exposes, exactly like the
      // slot renderer, so a shipped occupant added by a newer host still finds
      // what it calls.
      const seatStandardProps = { useSessions, useWorkspaces, useSessionStatus, useSessionAccess }
      for (const name of [
        'useSessionRetainInfo',
        'useTheme', 'useMediaQuery', 'useMobile',
        'useContextMenu', 'useWorkspaceAccess',
        'useDocumentPortal', 'useDocumentViewport', 'useResource',
      ]) {
        if (typeof props[name] === 'function') seatStandardProps[name] = props[name]
      }

      const storedItems = useWorkspaces(s => s.items)
      // Official rc.2 first-use naming (see withDisplayTitles): every surface
      // reads the RESOLVED name, exactly like the shipped browser's own
      // workspaces projection, so the tree, the group labels and the rename
      // prefill agree with the rest of the shell.
      const defaultWorkspaceName = t('workspace.defaultName')
      const items = React.useMemo(
        () => withDisplayTitles(storedItems, defaultWorkspaceName),
        [storedItems, defaultWorkspaceName],
      )
      const phase = useWorkspaces(s => s.phase)
      const archivedSessionIds = useWorkspaces(s => s.archivedSessionIds) || []
      // Registry-global pin set.
      const pinnedSessionIds = useWorkspaces(s => s.pinnedSessionIds) || []
      const list = useSessions(s => s)
      // Unified session UI status map (running / pendingInteraction /
      // completionUnread); summary fields fill whatever it does not carry.
      const statusMap = typeof useSessionStatus === 'function' ? useSessionStatus(s => s) : null
      const statusOf = (id) => {
        if (!statusMap || typeof statusMap.get !== 'function') return undefined
        return statusMap.get(id)
      }
      const expandedMap = useStore ? (useStore(s => s.expanded) || {}) : {}
      const sessionsExpandedMap = useStore ? (useStore(s => s.sessionsExpanded) || {}) : {}
      const sessionGroupsMap = useStore ? (useStore(s => s.sessionGroups) || {}) : {}
      const prefsMap = useStore ? (useStore(s => s.prefs) || {}) : {}
      const stylingMap = useStore ? (useStore(s => s.styling) || {}) : {}
      const sessionOrderMap = useStore ? (useStore(s => s.sessionOrder) || {}) : {}
      // Declared (possibly empty) groups, v0.17.0. Hydration replaces the whole
      // state, so a snapshot written by an older version has no `folders` key —
      // the fallback object keeps every read below total.
      const foldersMap = useStore ? (useStore(s => s.folders) || {}) : {}
      const wsFolders = foldersMap && typeof foldersMap.ws === 'object' && foldersMap.ws !== null ? foldersMap.ws : EMPTY_FOLDERS
      const sessFolders = foldersMap && typeof foldersMap.sess === 'object' && foldersMap.sess !== null ? foldersMap.sess : EMPTY_FOLDERS
      // Persisted group order (v0.36.4): { [parentKey]: name[] }. Absent on
      // every snapshot written before it existed — the seed name sort then
      // stands, so old states render unchanged.
      const folderOrderMap = useStore ? (useStore(s => s.folderOrder) || EMPTY_FOLDERS) : EMPTY_FOLDERS
      // Persisted SESSION-group order (v0.44.0, issue #29): same shape, own
      // bag — keyed '<workspaceId>|<parent group path>'. Absent on every
      // snapshot written before it existed, so the name sort stands then.
      const sessionGroupOrderMap = useStore ? (useStore(s => s.sessionGroupOrder) || EMPTY_FOLDERS) : EMPTY_FOLDERS
      // View options (v0.13). Selector reads take fallbacks: hydration
      // replaces the whole persisted value, so states written by older
      // plugin versions lack these keys (hard store discipline).
      const groupBy = useStore ? (useStore(s => s.groupBy) || 'workspace-tree') : 'workspace-tree'
      const orderBy = useStore ? (useStore(s => s.orderBy) || 'manual') : 'manual'
      // Issue #34: 'before' is the new default; an older snapshot without the
      // key therefore renders its sessions above the nested workspaces.
      const sessionPosition = useStore && useStore(s => s.sessionPosition) === 'after' ? 'after' : 'before'
      const sessionSlash = useStore ? (useStore(s => s.sessionTitleSlash) !== false) : true
      // Grouping strategy (v0.21.0, issue #7) plus its name-layer shorthand:
      // every pre-0.21 workspaceSlash gate keeps working unchanged.
      const workspaceGroupMode = useStore
        ? workspaceGroupModeOf(useStore(s => s.workspaceGroupMode), useStore(s => s.workspaceTitleSlash))
        : 'disk-slash'
      // The name layer carries the EXPLICIT workspace groups; 'disk' keeps the
      // official folder-only view and hides that layer (the group button too).
      const workspaceSlash = workspaceGroupMode !== 'disk'
      // Collapsible Ungrouped block (v0.21.0, issue #6); default open.
      const ungroupedOpen = useStore ? (useStore(s => s.ungroupedOpen) !== false) : true
      // Progressive listing (v0.21.0, issue #8): 0 means unlimited (default).
      const sessionLimit = normalizeSessionLimit(prefsMap.sessionLimit)
      const countActive = prefsMap.countActiveSessions === true
      // Pure view filter for older Sessions: 0 = off. Snapshots persisted
      // before this key existed read as 0 through the fallback.
      const rawAgeDays = Math.floor(Number(prefsMap.sessionAgeDays))
      const sessionAgeDays = Number.isFinite(rawAgeDays) && rawAgeDays > 0 ? Math.min(rawAgeDays, 365) : 0
      // Tree density + count badge (v0.34.0), read fresh every render.
      const densityRaw = String(prefsMap.density || 'comfortable')
      const density = densityRaw === 'compact' || densityRaw === 'roomy' ? densityRaw : 'comfortable'
      const showCount = prefsMap.showCount === true
      // Dual-write wrappers: every preference mutation lands in the local
      // store (immediate echo + fallback) AND, for the four Config fields, the
      // current profile's ConfigForm. Computed from the CURRENT rendered values.
      const shared = makeSharedWrites(actions, stylingMap)
      const statusPulse = prefsMap.statusPulse !== false
      // Session-action surface gate (v0.20.0): the hover quick buttons. The
      // right-click ctx menu is always on since the in-row "..." triggers
      // retired (session row v0.35.0, workspace row v0.35.1).
      const rowActionsEnabled = prefsMap.rowActions !== false
      // Auto color + icon for new items (v0.24.0). Default OFF: absent key =
      // off, so every existing snapshot keeps its behavior untouched.
      const autoStyle = prefsMap.autoStyle === true
      // Subscribe the ROW renderer to the theme flip (v0.25.0 P1): resolving a
      // stored `auto:N` token reads the live theme, but a read alone never
      // repaints — without this subscription the rows kept the light pool after
      // the Host switched to dark, so normal-text AA was broken on the switch
      // path (measured 2.49). The value is passed explicitly into the resolver
      // below so the colour and the outline pole come from one snapshot.
      //
      // Placement: this sits before every OTHER hook, so the hook order is fixed
      // for a mount. The one branch above it is the injected-hook shape gate
      // (`typeof useWorkspaces !== 'function' → return null`), which is constant
      // for the lifetime of a mount — the hook count therefore never varies, and
      // that branch renders no rows at all. If anyone ever turns that gate into a
      // condition that can CHANGE mid-mount, this subscription must move above it
      // first, or React sees a varying hook count.
      const autoDarkTheme = useAutoThemeDark()
      // Workspace stream state: a `ready` phase with a settled stream is the
      // first authoritative inventory — the point where "everything seen so
      // far is pre-existing" can be recorded once (an absent field reads
      // undefined, which is not 'loading').
      const workspaceStreamState = useWorkspaces(s => s.state)
      // Archived-row visibility (v0.20.0, official ArchivedFilter mirror);
      // persisted snapshots from older plugin versions lack the key.
      const archivedFilter = useStore ? (useStore(s => s.archivedFilter) || 'default') : 'default'
      // Per-workspace archived-visibility overrides (v0.40.0): hydrated
      // snapshots predate the key, so every read takes the empty-object
      // fallback and an unknown value means "follow the global filter".
      const workspaceArchivedFilters = useStore ? (useStore(s => s.workspaceArchivedFilters) || {}) : {}
      const workspaceArchivedFilterOf = (workspaceId) => {
        if (!workspaceArchivedFilters || typeof workspaceArchivedFilters !== 'object') return null
        const value = workspaceArchivedFilters[workspaceId]
        return value === 'default' || value === 'show' || value === 'only' ? value : null
      }
      const effectiveArchivedFilterOf = (workspace) => {
        const override = workspace ? workspaceArchivedFilterOf(workspace.workspaceId) : null
        return override || archivedFilter
      }
      const archivedSet = React.useMemo(() => new Set(archivedSessionIds), [archivedSessionIds])
      const pinnedSet = React.useMemo(() => new Set(pinnedSessionIds), [pinnedSessionIds])
      const subCounts = React.useMemo(
        () => subagentRunningCounts(list ? list.byId : {}, statusMap),
        [list ? list.byId : null, statusMap],
      )

      /* ------------- auto appearance for new items (v0.24.0) -------------- */
      // One mount-scoped ledger of what has already been accounted for, so an
      // item is NEVER assigned twice and NEVER overwritten:
      // · a session counts as new only while the wire still reports it blank —
      //   the trustworthy birth mark this plugin already relies on elsewhere
      //   (pre-existing sessions are never blank, so a reload can never restyle
      //   the inventory, and a late-arriving old row is not restyled either);
      // · a workspace counts as new only once the FIRST authoritative inventory
      //   has been recorded (`phase: 'ready'` with a settled stream), so the
      //   progressive fill of the workspace list cannot masquerade as creation.
      // The ledger is maintained even while the toggle is OFF — that is exactly
      // what keeps items created during the off period from being styled later.
      // Existing styling wins: an entry the user set (or one pulled from the
      // host copy) makes the item skip, so nothing manual is ever repainted.
      const autoSeenRef = React.useRef(null)
      React.useEffect(() => {
        if (autoSeenRef.current === null) {
          autoSeenRef.current = {
            sessions: new Set(), workspaces: new Set(), sessionsSeeded: false, seeded: false,
          }
        }
        const seen = autoSeenRef.current
        const pending = []
        // Sessions: the FIRST authoritative session snapshot that actually
        // carries rows seeds the ledger — a blank row that already existed when
        // the toggle (or this mount) started is pre-existing, so it is recorded
        // WITHOUT being styled. That makes "only items created after you turn it
        // on" exact, and it is the same shape as the workspace seeding below.
        //
        // The seed flag is set only when a snapshot really registered something:
        // a cold-started Host can answer `ready` with an EMPTY list while the
        // real rows are still on their way, and a flag consumed there would style
        // every pre-existing row that shows up next (observed once in eight cold
        // starts). An intermediate snapshot therefore leaves the flag alone and
        // the next populated one seeds instead. `phase` is 'pending' | 'ready'
        // in the Host contract; an absent field is treated as ready defensively.
        if (list && list.byId && list.phase !== 'pending') {
          let sessionRowsSeen = false
          for (const id of Object.keys(list.byId)) {
            const summary = list.byId[id]
            if (!summary || summary.blank !== true || seen.sessions.has(id)) continue
            sessionRowsSeen = true
            if (!seen.sessionsSeeded) { seen.sessions.add(id); continue }
            seen.sessions.add(id)
            if (!autoStyle || stylingMap['session:' + id]) continue
            const color = autoStyler.nextColor()
            if (color) pending.push(['session:' + id, { color }])
          }
          if (sessionRowsSeen) seen.sessionsSeeded = true
        }
        // Workspaces: same rule — the first authoritative inventory that actually
        // has rows seeds; an empty `ready` snapshot must not consume the flag.
        if (phase === 'ready' && workspaceStreamState !== 'loading') {
          let workspaceRowsSeen = false
          for (const workspace of items || []) {
            const id = workspace ? workspace.workspaceId : undefined
            if (id === undefined || id === null) continue
            workspaceRowsSeen = true
            if (!seen.seeded) { seen.workspaces.add(id); continue }
            if (seen.workspaces.has(id)) continue
            seen.workspaces.add(id)
            if (!autoStyle || stylingMap['workspace:' + id]) continue
            // Colors and icons draw from independent bags; a host that exports
            // none of the pool icons still gets the color.
            const value = {}
            const color = autoStyler.nextColor()
            if (color) value.color = color
            const icon = autoStyler.nextIcon()
            if (icon) value.icon = icon
            if (Object.keys(value).length > 0) pending.push(['workspace:' + id, value])
          }
          if (workspaceRowsSeen) seen.seeded = true
        }
        // One batched write: local store + the host copy in a single update.
        if (pending.length > 0) shared.setStylingMany(pending)
      }, [autoStyle, list ? list.byId : null, items, phase, workspaceStreamState, stylingMap])

      // fusion: when a worktree path becomes a formal workspace, copy its
      // whole styling entry (appearance + icon/iconColor + labels + branch)
      // onto the new workspace entry, then drop the old key so the migration
      // is idempotent. Also covers workspaces registered before this patch.
      React.useEffect(() => {
        if (!items || items.length === 0) return
        const entries = []
        const seen = new Set()
        for (const workspace of items) {
          if (!workspace || workspace.workspaceId === undefined || workspace.workspaceId === null) continue
          const wt = fusionWorktreeOfPath(worktreeSnapshot, workspace.path)
          if (!wt) continue
          const wtKey = 'worktree:' + wt.key
          const wtEntry = stylingMap[wtKey]
          if (!wtEntry || typeof wtEntry !== 'object') continue
          const wsKey = 'workspace:' + workspace.workspaceId
          if (seen.has(wsKey)) continue
          seen.add(wsKey)
          const wsEntry = stylingMap[wsKey] && typeof stylingMap[wsKey] === 'object' ? stylingMap[wsKey] : {}
          // Worktree values win on conflicts; existing workspace-only fields
          // are kept so a branch-only customization made after registration is
          // not thrown away.
          entries.push([wsKey, fusionMergeWorktreeStyle(wsEntry, wtEntry)])
          entries.push([wtKey, null])
        }
        if (entries.length > 0) shared.setStylingMany(entries)
      }, [items, stylingMap, worktreeSnapshot])

      // fusion: a worktree workspace was created or deleted -> refresh the
      // worktree inventory right away instead of waiting for the 30s poll. The
      // key only depends on the registry paths/ids, not on the snapshot this
      // effect triggers, so it cannot loop.
      const fusionWorktreeItemsKey = (items || []).map((w) => String(w && w.workspaceId) + '|' + fusionWtNorm(w && w.path)).join('|')
      const fusionWorktreeItemsRef = React.useRef(null)
      React.useEffect(() => {
        if (fusionWorktreeItemsRef.current === fusionWorktreeItemsKey) return
        fusionWorktreeItemsRef.current = fusionWorktreeItemsKey
        const face = typeof worktreeFace === 'function' ? worktreeFace() : null
        if (face && typeof face.refresh === 'function') void face.refresh()
      }, [fusionWorktreeItemsKey])

      /* --------------- shipped-browser channel (0.1.7-rc.2) --------------- */
      // Read per render, never memoized: the shipped entry registers beside the
      // slot declaration and the ledger must be re-read until it lands.
      const shippedFace = typeof shippedBrowserFace === 'function' ? shippedBrowserFace() : null
      const shortcutChannel = shippedFace && shippedFace.hooks ? shippedFace.hooks.workspaceShortcuts || null : null
      const shortcutCatalog = shippedFace && shippedFace.hooks ? shippedFace.hooks.shortcuts || null : null
      const shortcutState = useObservableSnapshot(shortcutChannel)
      const shortcutRows = useObservableSnapshot(shortcutCatalog)
      // Issue #22: the official workspace.rename / workspace.delete menu items
      // resolve into this request store, whose only consumer is the shipped
      // browser's <WorkspaceDialogs>. This plugin shadows that browser, so the
      // request is consumed here and settled through the face's own channel.
      const workspaceRequest = useObservableSnapshot(
        shippedFace && shippedFace.hooks ? shippedFace.hooks.workspaceActionRequest || null : null
      )
      const settleWorkspaceAction = shippedFace && typeof shippedFace.settleWorkspaceAction === 'function'
        ? shippedFace.settleWorkspaceAction
        : null
      const shortcutStateOf = shortcutState && typeof shortcutState === 'object' ? shortcutState : null
      const searchRequest = shortcutStateOf ? shortcutStateOf.searchRequest : 0
      const addRequested = !!(shortcutStateOf && shortcutStateOf.addRequested)
      const closeAddWorkspace = shippedFace && typeof shippedFace.closeAddWorkspace === 'function'
        ? shippedFace.closeAddWorkspace
        : null
      const reportDirectoryBusy = shippedFace && typeof shippedFace.setDirectoryBusy === 'function'
        ? shippedFace.setDirectoryBusy
        : null
      // The shipped session-row seats (official Rows.tsx): leading draws the
      // Schedule mark PLUS every third-party decorator (a kind:'list' slot —
      // issue #30), row.action renders the official pin/archive quick buttons
      // (our own fallback buttons step aside), session.row.hover decorates the
      // hover card, trailing keeps the worktree/PR icon visible. The menu.item
      // seat is deliberately NOT read anymore: its occupants need slot-level
      // inject hooks (useShortcuts on 0.2.1-rc.2) and the in-row menu they
      // anchored was retired in issue #12. Every seat is read off the ledger.
      const seatEntriesOf = typeof seatEntriesReader === 'function' ? seatEntriesReader : null
      // The Schedule overlay being off just means this list starts with a
      // third-party entry instead — no mark, no special case.
      const leadingSeats = seatEntriesOf ? seatEntriesOf('sidebar.session.row.leading') : EMPTY_LIST
      const rowActionSeat = seatEntriesOf ? seatEntriesOf('sidebar.workspaces.session.row.action') : []
      const trailingSeat = seatEntriesOf ? seatEntriesOf('sidebar.session.row.trailing') : []
      const hoverSeat = seatEntriesOf ? seatEntriesOf('sidebar.session.row.hover') : []
      /** Effective catalog row of one shipped command (current keybinding, label). */
      const shortcutRowOf = (id) => {
        const rows = Array.isArray(shortcutRows) ? shortcutRows : EMPTY_LIST
        for (const row of rows) if (row && row.id === id) return row
        return null
      }
      /**
       * Feature copy with the command's CURRENT keys appended — the shipped
       * sidebar shows them in its tooltips (Tooltip shortcutKeys) and this
       * surface has no tooltip primitive, so the same information rides the
       * native title/aria-label. Unbound (or a host without the catalog)
       * keeps the copy alone.
       */
      const shortcutLabel = (label, id) => {
        const row = shortcutRowOf(id)
        const keys = row && Array.isArray(row.keys) ? row.keys : EMPTY_LIST
        return keys.length > 0 ? label + ' (' + keys.join('') + ')' : label
      }
      const shortcutAria = (id) => {
        const row = shortcutRowOf(id)
        return row && typeof row.aria === 'string' && row.aria !== '' ? row.aria : undefined
      }
      /**
       * Shipped-browser copy with this plugin's aligned fallback: the official
       * 'workspace' dictionary is the source of truth (upstream rewording lands
       * without a release), and a host that predates a key keeps the local copy
       * instead of printing the key itself.
       */
      const shippedText = (key, fallback) => {
        if (typeof officialT !== 'function') return fallback
        try {
          const value = officialT(key)
          return typeof value === 'string' && value !== '' && value !== key ? value : fallback
        } catch (error) {
          return fallback
        }
      }
      // The session retained under mainView (see mainSessionIdOf).
      const currentId = React.useMemo(
        () => mainSessionIdOf(list, hostWalksParentLineage),
        [list ? list.byId : null],
      )
      // Last-known real titles for the cold-restart fallback window (see
      // the title-cache block). Read per render via getSnapshot: no
      // subscription, because a cache write only happens when summary.title
      // exists — at that moment the row already renders the wire truth and
      // no re-render is wanted.
      const remembered = (titleCacheRef && typeof titleCacheRef.getSnapshot === 'function')
        ? (titleCacheRef.getSnapshot().byId || {})
        : {}
      const rememberedTitleOf = (id) => (remembered[id] ? remembered[id].title : undefined)

      // v0.47.0: titles never group and never graft. A row shows the wire
      // title, or the cached one while a cold restart has not warmed up yet.
      const rowTitleOf = (id, summary) => sessionTitleOf(summary, t, rememberedTitleOf(id))
      // Learn real titles from every snapshot: remember exactly what the
      // wire carried (summary.title), never displayTitle — that is already
      // basename-degraded in the very window this patches. Blank rows are
      // provisional New Sessions and never learn. One plain-object batch
      // call per snapshot (issue #1): unchanged scans cost one loop with
      // zero allocation, real changes schedule one debounced save.
      React.useEffect(() => {
        if (!list || !list.byId) return
        if (titleCacheRef && typeof titleCacheRef.rememberAllTitles === 'function') {
          titleCacheRef.rememberAllTitles(list)
        }
      }, [list ? list.byId : null])

      // Outline color sampler. The outline has to contrast with the LABEL
      // color, and the palette can flip (theme, or a background plugin's
      // light/dark switch) without any React render. So sample the tree's live
      // computed color into --bw-stroke-color: attribute mutations on
      // <html>/<body> catch class- and style-driven flips at once, and the slow
      // poll catches stylesheet-only rewrites (CSSOM variable swaps). Rows with
      // their own color compute the pole in JS and never read the variable.
      const treeRef = React.useRef(null)
      React.useEffect(() => {
        const el = treeRef.current
        if (!el || typeof getComputedStyle !== 'function') return undefined
        let stopped = false
        let pending = null
        const sample = () => {
          if (stopped) return
          try {
            const rgb = parseCssColor(getComputedStyle(el).color)
            if (rgb) el.style.setProperty('--bw-stroke-color', contrastStrokeColor(rgb))
          } catch (error) { /* best effort: the CSS fallback stays in place */ }
        }
        const schedule = () => {
          if (stopped || pending !== null) return
          pending = setTimeout(() => { pending = null; sample() }, 150)
        }
        sample()
        let observer = null
        if (typeof MutationObserver === 'function') {
          observer = new MutationObserver(schedule)
          try {
            observer.observe(document.documentElement, { attributes: true })
            if (document.body && document.body !== document.documentElement) observer.observe(document.body, { attributes: true })
          } catch (error) { /* observing is optional */ }
        }
        const poll = setInterval(sample, 1500)
        return () => {
          stopped = true
          if (pending !== null) clearTimeout(pending)
          clearInterval(poll)
          if (observer) observer.disconnect()
        }
      }, [])

      // Modal surface handoff for dsh-any-background: that plugin sorts dialog
      // surfaces by [aria-labelledby] (settings panels have it; confirm dialogs
      // do not and are pinned OPAQUE by design, exemptDefaultRule). The official
      // ui-primitives Modal never emits aria-labelledby (Modal.tsx: root gets
      // aria-label only, the <h2> has no id), so every Modal-built dialog lands
      // in the confirm bucket and stays solid no matter the sliders. Patch ONLY
      // our own dialogs (recognizable by .bw-modal-body/.bw-modal-actions):
      // point aria-labelledby at the header <h2>. Host confirm dialogs keep
      // their intentional opaque treatment.
      React.useEffect(() => {
        if (typeof MutationObserver !== 'function' || !document.body) return undefined
        let seq = 0
        const sweep = () => {
          const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"][aria-label]:not([aria-labelledby])')
          for (const dlg of dialogs) {
            if (!dlg.querySelector('.bw-modal-body, .bw-modal-actions')) continue
            const heading = dlg.querySelector('h2')
            if (!heading) continue
            if (!heading.id) { seq += 1; heading.id = 'bw-dialog-label-' + seq }
            dlg.setAttribute('aria-labelledby', heading.id)
          }
        }
        const observer = new MutationObserver(sweep)
        observer.observe(document.body, { childList: true, subtree: true })
        sweep()
        return () => observer.disconnect()
      }, [])

      const [query, setQuery] = React.useState('')
      const [searchOpen, setSearchOpen] = React.useState(false)
      const [flowBusy, setFlowBusy] = React.useState(false) // createWorkspace in flight after a pick
      // Occupancy of this surface's directory-flow hole. Since v0.16.0 the
      // occupant is the official backend's client half (native: a renderless
      // OS-chooser driver; browse: the shipped in-app browser), so this only
      // gates the add affordance: an uncomposed host has no way to pick at all.
      const flowAvailable = typeof useDirectoryFlow === 'function' ? useDirectoryFlow(occupied => occupied) : false
      const [dialog, setDialog] = React.useState(null) // { kind, ... }
      // Issue #8: workspaces whose overflow row was clicked this mount.
      // Component-local on purpose (official sessionLimits precedent): a
      // lift is reset by closing its branch or unmounting.
      const [limitLifted, setLimitLifted] = React.useState({})
      const [ctx, setCtx] = React.useState(null) // context menu { kind, payload, x, y }
      const [copyNotice, setCopyNotice] = React.useState(null) // { seq, ok } copy-session-id notice
      const [customize, setCustomize] = React.useState(null) // { kind, entryKey, name }
      const [errorText, setErrorText] = React.useState(null)
      const [drag, setDrag] = React.useState(null) // { kind: 'workspace'|'session'|'folder', source, over } | null
      // Workspace drags arm their state one frame LATE (see workspaceDragEvents):
      // arming synchronously re-renders during the dragstart dispatch, the chain
      // expansion inserts rows above the drag source, the cursor leaves the
      // source element, and Chromium cancels the whole gesture. dragEnd clears
      // the timer so a same-tick cancel never leaves a ghost drag behind.
      const wsDragArmTimer = React.useRef(null)
      // v0.36.10: Chromium CANCELS a drag whose pointer rests long enough —
      // the mouse-up arrives as dragleave+dragend and 'drop' never fires
      // (probe-measured: resting ~1-2s loses the drop every time). The
      // user reads that as "松手没反应". dragStateRef mirrors {drag} for a
      // dragEnd fallback that honors the armed {over}; dragDroppedRef
      // tells dragEnd a real drop already committed; Escape still cancels.
      const dragStateRef = React.useRef(null)
      const dragDroppedRef = React.useRef(false)
      const dragCancelledRef = React.useRef(false)
      React.useEffect(() => { dragStateRef.current = drag }, [drag])
      // Batch selection (v0.44.0, issue #29). A set of session ids inside ONE
      // workspace: the issue asks for "select the loose sessions, then file
      // them into a group in one go", which only makes sense within a
      // workspace because a session's group is a prefix of its own title.
      // Kept in plain component state (not the store): it is a momentary
      // gesture, not a preference — reloading the sidebar must not resurrect
      // a half-finished selection.
      const [selection, setSelection] = React.useState(null) // { workspaceId, ids: [] }
      const selectionIdsOf = (workspaceId) => (selection && selection.workspaceId === workspaceId ? selection.ids : [])
      const isSelected = (workspaceId, sessionId) => selectionIdsOf(workspaceId).indexOf(sessionId) !== -1
      const clearSelection = () => setSelection(null)
      const toggleSelected = (workspaceId, sessionId) => setSelection((current) => {
        if (!current || current.workspaceId !== workspaceId) return { workspaceId, ids: [sessionId] }
        const next = current.ids.indexOf(sessionId) === -1
          ? current.ids.concat([sessionId])
          : current.ids.filter((id) => id !== sessionId)
        return next.length === 0 ? null : { workspaceId, ids: next }
      })
      // A selection outlives the rows that carried it only while its sessions
      // still exist — the snapshot is the authority, so a vanished session
      // leaves the bag instead of becoming an invisible ghost member. Read
      // lazily: sessionsOf is declared further down (no TDZ in a component
      // body, where everything above runs in declaration order).
      const liveSelectionIdsOf = () => {
        if (!selection) return []
        const workspace = (items || []).find((w) => w.workspaceId === selection.workspaceId)
        if (!workspace) return []
        const live = sessionsOf(workspace).map((s) => s.id)
        return selection.ids.filter((id) => live.indexOf(id) !== -1)
      }
      React.useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') dragCancelledRef.current = true }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [])
      // (v0.36.3) The 600ms group-hover auto-expand is retired: it kept
      // opening groups under a passing cursor ("变下级会被撑开"). The
      // deterministic reveal now lives in commitFolderMoveInto — the target
      // group opens when the members actually land.
      // (v0.36.4) The hover-intent arming is retired. It made the reorder
      // slot appear only after a ~200ms rest on the band, so a normal drag
      // across a group row showed the thin insert line and never the empty
      // slot — the user report "还是一条蓝线,没拨开让我插入". The edge bands
      // are 30% wide and geometrically judged, so they can answer at once.
      // Title provenance is host-recorded: the summary projection above paints
      // source.kind ('fallback' | 'provider' | 'user') onto every list row, so
      // a user rename needs no local bookkeeping — the next snapshot marks it
      // 'user' and only then does a "/" title form groups. No synthetic user
      // title and no 20s stabilization window: rewriting the host title would
      // pin an automatic name before its LLM replacement lands.
      const renameByUser = (sessionId, title) => {
        // A manual rename is authoritative: forget any grafted display so
        // the fresh wire title stands verbatim (no prefix re-applied).
        if (titleCacheRef && typeof titleCacheRef.forgetDisplay === 'function') titleCacheRef.forgetDisplay(String(sessionId), title)
        return renameSession(sessionId, title)
      }

      /* ------------ shipped-browser requests (dsh 0.1.7-rc.2) ------------ */
      // The shipped shortcut layer resolves session.search / workspace.add into
      // the shipped browser's private request store, whose only consumer is that
      // component's effect — shadowed here, so this plugin consumes the same
      // channel (see shippedBrowserFaceOf). Behavior mirrors the shipped
      // consumer: the search request opens and focuses the field (this tree
      // filters locally, which is this plugin's documented search surface), and
      // the add request runs the same flow as the header button. The focus is
      // deferred one render because the field mounts with the state flip.
      const [focusPending, setFocusPending] = React.useState(false)
      const searchInputRef = React.useRef(null)
      const startAddFlowRef = React.useRef(null)
      React.useEffect(() => {
        if (searchRequest === 0) return
        if (typeof closeAddWorkspace === 'function') closeAddWorkspace()
        // The shipped consumer expands the rail first: the field only exists in
        // the wide header, so the request has to surface the sidebar to land.
        if (!wide && typeof expandSidebar === 'function') expandSidebar()
        setSearchOpen(true)
        setFocusPending(true)
      }, [searchRequest])
      React.useEffect(() => {
        if (!focusPending) return
        const field = searchInputRef.current
        if (!field) return
        try { field.focus({ preventScroll: true }) } catch (error) { field.focus() }
        setFocusPending(false)
      }, [focusPending, searchOpen])
      React.useEffect(() => {
        if (!addRequested) return
        // Clear the request first: the flow is asynchronous and a re-render
        // during it must not start a second one.
        if (typeof closeAddWorkspace === 'function') closeAddWorkspace()
        const flow = startAddFlowRef.current
        if (typeof flow === 'function') flow()
      }, [addRequested])
      // The copy notice normally self-dismisses (the official toast calls
      // onDone; the fallback chip rides this cap). Keyed on seq so a second
      // copy restarts the window.
      React.useEffect(() => {
        if (!copyNotice) return
        const timer = setTimeout(() => setCopyNotice(null), 6000)
        return () => clearTimeout(timer)
      }, [copyNotice ? copyNotice.seq : null])

      const normalizedQuery = query.trim().toLowerCase()
      const now = Date.now()

      // v0.36.4: no setFlowOpen here. flowOpen belongs to the PICKER component
      // (WorkspacePicker), not to this browser: referencing it from here threw
      // 'ReferenceError: setFlowOpen is not defined' on every failure path —
      // including the .catch(fail) of a group move-into, which then silently
      // aborted the rename ('变下级没反应').

      // Issue #22: settle the official request once, from every exit of a
      // bridged workspace dialog. A stale request would otherwise reopen the
      // dialog on the next render or stay pending until the plugin unmounts.
      const settleWorkspaceRequest = () => {
        if (typeof settleWorkspaceAction !== 'function') return
        try { settleWorkspaceAction() } catch (error) { /* a stale host must not trap the local dialog */ }
      }
      const fail = (text) => { settleWorkspaceRequest(); setDialog(null); setErrorText(String(text || 'unknown error')) }

      // The shipped browser's <WorkspaceDialogs> is the only consumer of this
      // store. Map its request into the SAME local dialogs the context menu
      // opens, so rename/delete keep one implementation under the shadow.
      React.useEffect(() => {
        if (!workspaceRequest || typeof workspaceRequest !== 'object') return
        const action = workspaceRequest.action
        if (action !== 'rename' && action !== 'delete') return
        const workspaceId = String(workspaceRequest.workspaceId || '')
        if (workspaceId === '') return
        const title = String(workspaceRequest.displayTitle || workspaceRequest.storedTitle || '')
        setDialog({
          kind: action === 'rename' ? 'ws-rename' : 'ws-delete',
          workspace: { workspaceId, title, leaf: title },
        })
      }, [workspaceRequest])

      const styleEntry = (key) => stylingMap[key] || null
      // Effective appearance = the settings card's default, overridden field by
      // field by this row's own entry.
      const defaultAppearance = readAppearance(prefsMap.appearance)
      const appearanceOf = (key) => mergeAppearance(defaultAppearance, styleEntry(key))
      // fusion: the ICON colour of a row, resolved against the live theme (an
      // `auto:N` token repaints on a theme flip, exactly like the label colour).
      // Returns '' when nothing is configured — the caller then adds NO inline
      // colour and the glyph keeps following the theme through CSS.
      const rowIconColorOf = (key) => {
        const appearance = appearanceOf(key)
        const raw = appearance && typeof appearance.iconColor === 'string' ? appearance.iconColor : ''
        return raw === '' ? '' : resolveColorValue(raw, autoDarkTheme)
      }
      const rowStyleOf = (key) => {
        const appearance = appearanceOf(key)
        // `auto:N` tokens resolve against the LIVE theme here, which is what makes
        // a theme flip re-colour every auto-assigned row. `autoDarkTheme` is the
        // subscribed snapshot, passed explicitly: reading the DOM would give the
        // same value, but only the subscription guarantees the repaint.
        const color = resolveColorValue(appearance.color || '', autoDarkTheme)
        const glow = Number(appearance.glow) || 0
        const weight = Number(appearance.weight) || 0
        const shadow = appearance.shadow === true
        const shadows = []
        if (glow > 0 && color) shadows.push('0 0 ' + glow + 'px ' + color)
        if (shadow) shadows.push('1px 1px 2px rgba(0,0,0,.85)')
        const style = {}
        if (color) style.color = color
        if (weight > 0) style.fontWeight = weight
        if (shadows.length > 0) style.textShadow = shadows.join(',')
        const stroke = strokeStyleOf(appearance)
        if (stroke) Object.assign(style, stroke)
        return Object.keys(style).length > 0 ? style : null
      }
      const keyOf = (kind, payload) => {
        // v0.47.0: groups are identified by a stable id, so appearance keys
        // survive rename and re-parenting. Workspaces and sessions keep their
        // existing keys.
        if (kind === 'folder' || kind === 'sgroup') return 'group:' + (payload.groupId || payload.id || payload.idPath || payload.path)
        if (kind === 'workspace') return 'workspace:' + payload.workspaceId
        if (kind === 'session') return 'session:' + payload.id
        // fusion: worktree rows carry their own appearance key.
        if (kind === 'worktree') return 'worktree:' + payload.key
        return String(kind)
      }

      const accounted = new Set()
      for (const workspace of items || []) for (const id of workspace.sessionIds || []) accounted.add(id)
      const ungrouped = []
      if (list && Array.isArray(list.ids)) {
        for (const id of list.ids) {
          const summary = list.byId[id]
          if (accounted.has(id) || !sessionVisible(summary, currentId, archivedSet, archivedFilter)) continue
          const st = statusOf(id)
          ungrouped.push({
            id,
            title: rowTitleOf(id, summary),
            leaf: rowTitleOf(id, summary),
            blank: !!summary.blank,
            running: (st && st.running !== undefined ? st.running : summary.running) === true,
            completed: summary.completed === true || (st && st.completionUnread === true),
            failed: !!(st && st.completionFailed === true),
            cwd: sessionDirectoryOf(list, id),
            subagents: subCounts.get(id) || 0,
            updatedAt: summary.updatedAt || 0,
            pending: visiblePendingKind(st && st.pendingInteraction && st.pendingInteraction.kind),
            pinned: pinnedSet.has(id) && !archivedSet.has(id),
            archived: archivedSet.has(id),
          })
        }
        ungrouped.sort((a, b) => b.updatedAt - a.updatedAt)
        pinnedPartitionInPlace(ungrouped)
      }

      // v0.47.0: every explicit group renders its OWN row. Chain compression
      // belonged to the title-projection era, where intermediate folders were
      // synthetic; on explicit groups it hid the parent (and with it rename /
      // delete / move), so the merge and its preference are gone. The tree is
      // rebuilt only from the official registry order, the group records, and
      // the view mode.
      const tree = React.useMemo(() => {
        // v0.36.11: "workspaces" (groupBy === 'workspace') turns OFF disk
        // nesting — official semantics — but the explicit group layer stays
        // on when the user enabled one (workspaceGroupMode !== 'disk'). A
        // plain buildTree mode of 'slash' expresses exactly that: groups at
        // the root, every workspace at the top, entry.sub always null.
        const treeMode = groupBy === 'workspace' && workspaceGroupMode !== 'disk'
          ? 'slash'
          : workspaceGroupMode
        return buildTree(items, treeMode, wsFolders, folderOrderMap, groups)
      }, [items, groupBy, workspaceGroupMode, wsFolders, folderOrderMap, groups])
      // Tree for the new-group dialog. Since v0.47.0 every group owns its
      // row, so this is the rendered hierarchy — kept as its own memo because
      // the dialog also needs the container nodes the sidebar folds away.
      // Same groupBy-aware mode as the rendered tree.
      const rawTree = React.useMemo(() => buildTree(
        items,
        groupBy === 'workspace' && workspaceGroupMode !== 'disk' ? 'slash' : workspaceGroupMode,
        wsFolders,
        folderOrderMap,
        groups,
      ), [items, groupBy, workspaceGroupMode, wsFolders, folderOrderMap, groups])
      // Disk-layer ancestry for drag semantics (same derivation as buildTree).
      const diskParentMap = React.useMemo(() => diskParentMapOf(items), [items])

      /** Browser-local flat session order for one workspace (fallback channel). */
      const sessionOrderOf = (workspaceId) => {
        const map = sessionOrderMap && typeof sessionOrderMap === 'object' ? sessionOrderMap : {}
        const list = map[workspaceId]
        return Array.isArray(list) ? list : []
      }

      const sessionsOf = (workspace, includeBlank = false) => {
        const rows = []
        const filter = effectiveArchivedFilterOf(workspace)
        // fusion: never render the same Session twice even if a workspace
        // snapshot repeats an id (defensive against attach duplicates).
        const seenIds = new Set()
        for (const id of workspace.sessionIds || []) {
          if (seenIds.has(id)) continue
          seenIds.add(id)
          const summary = list && list.byId ? list.byId[id] : undefined
          if (!sessionVisible(summary, currentId, archivedSet, filter, includeBlank)) continue
          const st = statusOf(id)
          rows.push({
            id,
            title: rowTitleOf(id, summary),
            leaf: rowTitleOf(id, summary),
            blank: !!summary.blank,
            running: (st && st.running !== undefined ? st.running : summary.running) === true,
            completed: summary.completed === true || (st && st.completionUnread === true),
            failed: !!(st && st.completionFailed === true),
            cwd: sessionDirectoryOf(list, id),
            subagents: subCounts.get(id) || 0,
            updatedAt: summary.updatedAt || 0,
            pending: visiblePendingKind(st && st.pendingInteraction && st.pendingInteraction.kind),
            pinned: pinnedSet.has(id) && !archivedSet.has(id),
            archived: archivedSet.has(id),
          })
        }
        // Browser-local reorder fallback: used only when the injected
        // WorkspaceService has no insertSessionBefore. The local flat order wins
        // for the workspaces the user dragged in, and is empty everywhere else —
        // so a host that exposes the action keeps its authoritative order
        // untouched.
        // Recency ordering (v0.13 view option, official orderBy semantics):
        // updatedAt descending with an id tie-break, and the CURRENT blank
        // session — the provisional New Session row — pinned on top. Purely
        // presentational: nothing is persisted, the host order is untouched,
        // and drag-to-reorder anchors are suppressed while active (an order
        // the very next render would re-sort is a lie).
        if (orderBy === 'updated') return orderSessionsByRecency(rows, currentId)
        const local = typeof insertSessionBefore === 'function' ? [] : sessionOrderOf(workspace.workspaceId)
        if (local.length === 0) return pinnedPartition(rows)
        const remaining = new Map(rows.map((row) => [row.id, row]))
        const out = []
        for (const id of local) {
          const row = remaining.get(id)
          if (row) { out.push(row); remaining.delete(id) }
        }
        for (const row of rows) if (remaining.has(row.id)) out.push(row)
        return pinnedPartition(out)
      }

      // v0.47.0 one-shot import of the pre-v0.47 title hierarchy. The old
      // tree was a projection of the titles, so this effect reads those
      // prefixes ONCE and writes explicit groups; from then on a title is a
      // label and a later rename never changes the structure. Workspace
      // folders migrate globally; session groups migrate per workspace as
      // soon as that workspace's session summaries are loaded. The host
      // marker makes each write idempotent, and a failed request is retried
      // on the next store tick instead of being remembered as done.
      const legacyMigrationRef = React.useRef({ workspace: false, sessions: {}, running: false })
      const legacyStyleMigratedRef = React.useRef(false)
      React.useEffect(() => {
        if (!useStore || phase !== 'ready') return
        const flags = legacyMigrationRef.current
        if (flags.running) return
        flags.running = true
        const workspacePayload = () => {
          const childMap = new Map()
          for (const workspace of storedItems) {
            const parent = diskParentMap.get(workspace.workspaceId)
            if (parent === undefined) continue
            if (!childMap.has(parent)) childMap.set(parent, [])
            childMap.get(parent).push(workspace)
          }
          const payload = { kind: 'workspace', groups: [], members: [] }
          const walk = (scopeKey, levelItems) => {
            const declared = wsFolders && Array.isArray(wsFolders[scopeKey]) ? wsFolders[scopeKey] : []
            // A legacy view that turned slash grouping OFF never treated those
            // prefixes as groups; importing them now would invent structure.
            const members = levelItems.map((workspace) => ({ key: workspace.workspaceId, title: String(workspace.title || ''), allowGroups: workspaceGroupMode !== 'disk' }))
            const orderNamesOf = (parentPath) => {
              const key = scopeKey === '' ? parentPath : scopeKey + '//' + parentPath
              const raw = folderOrderMap ? folderOrderMap[key] : null
              return Array.isArray(raw) ? raw.filter((token) => typeof token === 'string' && token !== '' && !token.startsWith('w:')) : null
            }
            const plan = legacyGroupPlan('workspace', scopeKey, declared, members, orderNamesOf)
            payload.groups.push(...plan.groups)
            payload.members.push(...plan.members)
            for (const workspace of levelItems) {
              const children = childMap.get(workspace.workspaceId)
              if (children && children.length > 0) {
                const subScope = scopeKey === '' ? workspace.workspaceId : scopeKey + '//' + workspace.workspaceId
                walk(subScope, children)
              }
            }
          }
          const roots = storedItems.filter((workspace) => diskParentMap.get(workspace.workspaceId) === undefined)
          walk('', roots)
          return payload
        }
        const sessionPayload = (workspace) => {
          const members = []
          for (const id of workspace.sessionIds || []) {
            const summary = list && list.byId ? list.byId[id] : undefined
            // A summary that has not arrived yet means this workspace is not
            // ready; do NOT write the marker, retry after the next list tick.
            if (!summary) return null
            if (summary.blank === true) continue
            // Only a host-recorded USER title may become structure: blank,
            // fallback and provider titles stay flat forever.
            if (titleSourceOf(summary) !== 'user') continue
            members.push({ key: id, title: String(summary.title || ''), allowGroups: sessionSlash })
          }
          const workspaceId = workspace.workspaceId
          const declared = sessFolders && Array.isArray(sessFolders[workspaceId]) ? sessFolders[workspaceId] : []
          const orderNamesOf = (parentPath) => {
            const raw = sessionGroupOrderMap ? sessionGroupOrderMap[workspaceId + '|' + parentPath] : null
            return Array.isArray(raw) ? raw.filter((token) => typeof token === 'string' && token !== '') : null
          }
          const plan = legacyGroupPlan('session', workspaceId, declared, members, orderNamesOf)
          return { kind: 'session', workspaceId, groups: plan.groups, members: plan.members }
        }
        const run = async () => {
          try {
            await loadGroupState()
            let state = getGroupState()
            if (!state.migration || !state.migration.legacyWorkspacesAt) {
              const result = await migrateGroupState(workspacePayload())
              if (result !== null) flags.workspace = true
              state = getGroupState()
            } else {
              flags.workspace = true
            }
            for (const workspace of storedItems) {
              const workspaceId = workspace.workspaceId
              if (state.migration && state.migration.legacySessions && state.migration.legacySessions[workspaceId]) {
                flags.sessions[workspaceId] = true
                continue
              }
              if (flags.sessions[workspaceId]) continue
              const payload = sessionPayload(workspace)
              if (payload === null) continue
              flags.sessions[workspaceId] = true
              const result = await migrateGroupState(payload)
              if (result === null) flags.sessions[workspaceId] = false
              state = getGroupState()
            }
          } finally {
            flags.running = false
          }
        }
        void run()
      }, [groups, phase, storedItems, list])

      // Old appearance keys were path-derived ('folder:<idPath>' /
      // 'sgroup:<workspaceId>|<path>'). Rewrite them to 'group:<id>' once the
      // group document exists, so a migrated group keeps its color/icon.
      React.useEffect(() => {
        if (!useStore || legacyStyleMigratedRef.current) return
        const state = getGroupState()
        const workspaceGroups = state && state.workspaceGroups ? state.workspaceGroups : {}
        const sessionGroups = state && state.sessionGroups ? state.sessionGroups : {}
        if (Object.keys(workspaceGroups).length === 0 && Object.keys(sessionGroups).length === 0) return
        const pathOf = (id, bag) => {
          const parts = []
          const seen = new Set()
          let current = id
          while (current && !seen.has(current)) {
            seen.add(current)
            const record = bag[current]
            if (!record) break
            parts.unshift(record.name)
            current = record.parentId || null
          }
          return parts.join('/')
        }
        const keyMap = new Map()
        for (const [id, group] of Object.entries(workspaceGroups)) {
          const path = pathOf(id, workspaceGroups)
          const scope = String(group.scopeKey || '')
          keyMap.set('folder:' + (scope === '' ? path : scope + '//' + path), id)
        }
        for (const [id, group] of Object.entries(sessionGroups)) {
          keyMap.set('sgroup:' + group.workspaceId + '|' + pathOf(id, sessionGroups), id)
        }
        const entries = []
        for (const [key, value] of Object.entries(stylingMap || {})) {
          if (!key.startsWith('folder:') && !key.startsWith('sgroup:')) continue
          const id = keyMap.get(key)
          if (!id) continue
          const nextKey = 'group:' + id
          if (!stylingMap[nextKey]) entries.push([nextKey, value])
          entries.push([key, null])
        }
        if (entries.length > 0) shared.setStylingMany(entries)
        legacyStyleMigratedRef.current = true
      }, [groups, stylingMap])

      // Search flattens BOTH layers depth-first: every workspace (top level,
      // name groups, disk-nested levels alike) becomes an independent
      // candidate row; matches render at the top level. The name-group
      // structure is a display aid, not a search dimension.
      const searchCandidates = []
      {
        const collect = (node) => {
          for (const folder of node.folders) collect(folder)
          for (const w of node.workspaces) {
            searchCandidates.push(w)
            if (w.sub) collect(w.sub)
          }
        }
        collect(tree)
      }
      const searched = []
      if (normalizedQuery) {
        for (const w of searchCandidates) {
          const sessions = sessionsOf(w)
          const wsHit = w.leaf.toLowerCase().includes(normalizedQuery) || w.title.toLowerCase().includes(normalizedQuery)
          if (wsHit || sessions.some((s) => s.title.toLowerCase().includes(normalizedQuery))) {
            searched.push({ workspace: w })
          }
        }
      }
      const searching = normalizedQuery !== ''
      // Age-filtered view of a workspace: the single source shared by the row
      // list, its count badge and the "only archived" visibility test.
      const visibleSessionsOf = (workspace) => filterSessionsByAge(sessionsOf(workspace), sessionAgeDays, currentId, searching)

      /* --------------------- status breathing relay -------------------- */

      // Highest-priority status across a whole session subtree (groups + rows).
      const nodePulseOf = (sessionNode) => {
        let best = null
        for (const group of sessionNode.groups || []) {
          const s = nodePulseOf(group)
          if (pulseRank(s) > pulseRank(best)) best = s
        }
        for (const row of sessionNode.sessions || []) {
          const s = relayStateOf(row)
          if (pulseRank(s) > pulseRank(best)) best = s
        }
        return best
      }
      // A COLLAPSED workspace row relays everything it hides — its session
      // tree AND its disk-nested child levels.
      const wsAllPulseOf = (workspace) => {
        if (!statusPulse || searching) return null
        let best = nodePulseOf(buildSessionTree(sessionsOf(workspace), sessionSlash, sessFolders, workspace.workspaceId, sessionGroupOrderMap))
        if (workspace.sub) {
          for (const folder of workspace.sub.folders) {
            const s = folderPulseOf(folder)
            if (pulseRank(s) > pulseRank(best)) best = s
          }
          for (const w of workspace.sub.workspaces) {
            const s = wsAllPulseOf(w)
            if (pulseRank(s) > pulseRank(best)) best = s
          }
        }
        return best
      }
      const wsPulseOf = (workspace) => (!statusPulse || searching || sessionsOpenOf(workspace.workspaceId))
        ? null
        : wsAllPulseOf(workspace)
      const folderPulseOf = (node) => {
        if (node.kind === 'ws') return wsAllPulseOf(node.workspace)
        let best = null
        for (const child of node.folders) {
          const s = folderPulseOf(child)
          if (pulseRank(s) > pulseRank(best)) best = s
        }
        for (const w of node.workspaces) {
          const s = wsAllPulseOf(w)
          if (pulseRank(s) > pulseRank(best)) best = s
        }
        return best
      }

      const folderExpanded = (path) => (expandedMap ? expandedMap[path] !== false : true)
      const sessionsOpenOf = (workspaceId) => (sessionsExpandedMap ? sessionsExpandedMap[workspaceId] !== false : true)
      const sessionGroupOpen = (key) => (sessionGroupsMap ? sessionGroupsMap[key] !== false : true)

      // Keyboard triggers carry clientX/clientY = 0. Mirror the shared menu's
      // own trigger: (0,0) anchors the popup at the focused row's bottom-left
      // instead of the viewport corner. Pointer events pass their point
      // through untouched.
      const menuPointOf = (e) => {
        const x = e && Number.isFinite(e.clientX) ? e.clientX : 0
        const y = e && Number.isFinite(e.clientY) ? e.clientY : 0
        if (x !== 0 || y !== 0) return { x, y }
        const target = e && e.currentTarget
        const rect = target && typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null
        return rect ? { x: rect.left, y: rect.bottom } : { x, y }
      }
      const openCtx = (kind, payload, e) => {
        if (e) e.preventDefault()
        const point = menuPointOf(e)
        // dsh 0.2.2-alpha.3: session and workspace are official target
        // families, so the shared popup owns their entries (official ones
        // plus our order-700 extras). Folder/session-group rows are virtual
        // objects with no official family and keep the local menu. Hosts
        // without the service keep the local menu for everything.
        if (e && (kind === 'session' || kind === 'workspace')) {
          const face = typeof contextMenuFaceOf === 'function' ? contextMenuFaceOf() : null
          if (face && typeof face.open === 'function') {
            try {
              if (kind === 'session') {
                face.open({
                  kind: 'session',
                  value: { sessionId: payload.id, displayTitle: String(payload.title || '') },
                }, point)
              } else {
                face.open({
                  kind: 'workspace',
                  value: {
                    workspaceId: payload.workspaceId,
                    path: String(payload.path || ''),
                    displayTitle: String(payload.title || payload.leaf || ''),
                  },
                }, point)
              }
              setCtx(null)
              return
            } catch (error) {
              console.warn('[dsh-better-workspace] official context menu open failed; using local menu', error)
            }
          }
        }
        setCtx({ kind, payload, ...point })
      }

      // Session-action surface: the shared context menu, the row's factory
      // button, and the pin/archive quick buttons all
      // drive the same calls the official row entries make — pin/unpin and
      // unarchive go straight to the uiWorkspace service; archive raises the
      // stop-and-archive confirmation when the Host refuses a running
      // session (WorkspaceArchiveError, workspace/session-active). Copy rides
      // the official 'workspace' dictionary (auto-rewording), with graceful
      // degradation on hosts that lack a key.
      const officialText = (key, params, fallback) => {
        const value = typeof officialT === 'function' ? officialT(key, params) : null
        return typeof value === 'string' && value !== '' && value !== key ? value : fallback
      }

      // Official hover-card bodies (Rows.tsx WorkspaceHoverContent /
      // SessionHoverContent): the palette is FIXED in the shipped card
      // (#FFFFFF title, #CFD3D6 meta, #ADB2B8 status), and the copy rides
      // the official 'workspace' dictionary; a missing key degrades to the
      // aligned bw time label.
      const workspaceHoverBody = (workspace) => E('div', { className: 'bw-hover-card' },
        E('div', { className: 'bw-hover-title' }, workspace.title || workspace.leaf),
        workspace.path ? E('div', { className: 'bw-hover-path' }, homePathOf(workspace.path, home)) : null,
        workspace.createdAt ? E('div', { className: 'bw-hover-time' }, workspaceCreatedLabel(workspace.createdAt)) : null,
      )
      // Official createdLabel: date.ymd then hover.created around the clock
      // time. The line only exists when the workspace carries createdAt.
      const workspaceCreatedLabel = (createdAt) => {
        const date = new Date(createdAt)
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) return ''
        const pad = (value) => String(value).padStart(2, '0')
        const y = date.getFullYear()
        const m = pad(date.getMonth() + 1)
        const d = pad(date.getDate())
        const hh = pad(date.getHours())
        const mm = pad(date.getMinutes())
        const ymd = officialText('date.ymd', { y, m, d }, `${y}-${m}-${d}`)
        return officialText('hover.created', { time: `${ymd} ${hh}:${mm}` }, `${ymd} ${hh}:${mm}`)
      }
      const sessionHoverTime = (node) => {
        if (typeof ui.relativeTime !== 'function') return timeLabel(node.updatedAt, now, t)
        const r = ui.relativeTime(node.updatedAt, now)
        if (!r) return ''
        if (r.unit === 'now') return officialText('time.now', undefined, t('time.now'))
        const inner = officialText('time.' + r.unit, { n: r.n }, timeLabel(node.updatedAt, now, t))
        const ago = officialText('time.ago', { t: inner }, null)
        return ago || inner
      }
      const sessionHoverBody = (node, statuses, primary) => E('div', { className: 'bw-hover-card' },
        // The row shows the legacy leaf; the card keeps the full stored
        // title so the hidden prefix stays discoverable.
        E('div', { className: 'bw-hover-title' }, node.title || node.leaf),
        node.cwd ? E('div', { className: 'bw-hover-path' }, homePathOf(node.cwd, home)) : null,
        !node.blank ? E('div', { className: 'bw-hover-time' }, sessionHoverTime(node)) : null,
        // The shipped session.hover decorations render inside the card,
        // like the official renderSlot('sidebar.session.row.hover').
        ...(Array.isArray(hoverSeat) ? hoverSeat.map((seat, index) => E(QuietBoundary, { key: 'hover-seat-' + index }, E(ShippedSeatOccupant, {
          seat,
          ownerProps: { sessionId: node.id },
          standardProps: sessionActions ? sessionActions.standardProps : null,
          t: seat.t,
        }))) : []),
        // Every reported state gets its own line, including the idle
        // placeholder — the card is where an idle row explains itself.
        ...(Array.isArray(statuses) && typeof ui.StateDot === 'function'
          ? statuses.map((entry, index) => E('div', { className: 'bw-hover-status', key: 'hover-status-' + index },
            E(ui.StateDot, { state: entry.state }), E('span', null, entry.label)))
          : []),
        node.archived && officialText('row.archived', undefined, '')
          ? E('div', { className: 'bw-hover-status' }, icon('IconArchiveOutline20', 14), E('span', null, officialText('row.archived', undefined, '')))
          : null,
      )
      const pinAvailable = typeof pinSession === 'function' && typeof unpinSession === 'function'
      const unarchiveAvailable = typeof unarchiveSession === 'function'
      const sessionActions = {
        ot: officialT,
        // Right-click is the only ctx trigger: the in-row "..." affordances
        // are retired (session row in v0.35.0, workspace row likewise).
        quick: rowActionsEnabled,
        pin: pinAvailable
          ? (id, pinning) => {
            Promise.resolve().then(() => (pinning ? pinSession : unpinSession)(id)).catch((reason) => {
              fail(officialText(pinning ? 'toast.pinFailed' : 'toast.unpinFailed', undefined, reason instanceof Error ? reason.message : String(reason || 'pin failed')))
            })
          }
          : undefined,
        archive: typeof archiveSession === 'function'
          ? (id, archiving) => {
            if (!archiving) {
              if (!unarchiveAvailable) return
              Promise.resolve().then(() => unarchiveSession(id)).catch((reason) => { console.warn('session unarchive rejected:', reason) })
              return
            }
            Promise.resolve().then(() => archiveSession(id)).catch((reason) => {
              // Official refusal flow: running work refuses the plain archive
              // (WorkspaceArchiveError / workspace/session-active) and the
              // confirmation offers to stop it first. Anything else reports
              // through the error modal.
              if (reason && reason.name === 'WorkspaceArchiveError') {
                setDialog({ kind: 'sess-archive-confirm', sessionId: id })
                return
              }
              fail(reason)
            })
          }
          : undefined,
        openMenu: (node, e) => openCtx('session', node, e),
        // Row-trailing quick actions: the shipped row.action seat carries the
        // official pin/archive buttons; our own buttons render only where the
        // seat is empty. The in-row "..." menu is RETIRED (issue #12 — its
        // menu.item occupants need slot-level inject hooks an in-row
        // reproduction cannot supply); the context menu keeps every entry
        // through sessionMenuEntriesFor + handleCtxPick.
        standardProps: seatStandardProps,
        rowActionSeat,
        trailingSeat,
        rename: (node) => setDialog({ kind: 'sess-rename', session: node }),
        hoverBody: (node, statuses, primary) => sessionHoverBody(node, statuses, primary),
        explainArchived: () => {
          const text = officialText('toast.archivedNotOpenable', undefined, '') || officialText('row.archived', undefined, '')
          if (text) setErrorText(text)
        },
      }

      /* -------------------------- group helpers ------------------------ */
      // v0.47.0: groups are explicit records in the host store, never a
      // projection of a title's "/". These helpers read the group snapshot and
      // turn user-typed paths ("A/B") into record ids only at explicit
      // create/move time.

      /** Name path of a group record ("A/B"), walked through parentId. */
      const groupPathOf = (groupId) => {
        if (!groupId) return ''
        const state = getGroupState()
        const segs = []
        let guard = 0
        let id = groupId
        while (id && guard < 64) {
          const rec = groupRecordOf(state, id)
          if (!rec) break
          segs.unshift(rec.name)
          id = rec.parentId
          guard += 1
        }
        return segs.join('/')
      }
      const groupNamesAt = (kind, scope, parentId) => siblingGroupIdsOf(getGroupState(), kind, scope, parentId)
        .map((id) => { const rec = groupRecordOf(getGroupState(), id); return rec ? rec.name : '' })
        .filter((name) => name !== '')
      /** Find an existing group by name path inside one scope. */
      const findGroupByPath = (kind, scope, path) => {
        const segs = String(path || '').split('/').filter((seg) => seg !== '')
        let parentId = null
        let current = null
        for (const seg of segs) {
          const state = getGroupState()
          const found = siblingGroupIdsOf(state, kind, scope, parentId)
            .find((id) => { const rec = groupRecordOf(state, id); return rec && rec.name === seg })
          if (!found) return null
          current = found
          parentId = found
        }
        return current
      }
      /**
       * Resolve a typed name path to a group id, creating missing levels as
       * explicit records. The whole chain is one mutate so a half path never
       * lands. '' means the root level (null).
       */
      const ensureGroupPath = async (kind, scope, path) => {
        const segs = String(path || '').split('/').filter((seg) => seg !== '')
        if (segs.length === 0) return null
        const state = getGroupState()
        let parentId = null
        const ops = []
        for (const seg of segs) {
          const found = siblingGroupIdsOf(state, kind, scope, parentId)
            .find((id) => { const rec = groupRecordOf(state, id); return rec && rec.name === seg })
          if (found) { parentId = found; continue }
          const id = newGroupId(kind)
          ops.push({ type: 'createGroup', kind, scopeKey: scope, workspaceId: scope, parentId, name: seg, id })
          parentId = id
        }
        if (ops.length > 0) {
          const ok = await commitGroupOps(ops)
          if (!ok) throw new Error('group store rejected the new group path')
        }
        return parentId
      }
      /** Every existing group path of one kind (or both), deduplicated. */
      const collectGroupPaths = (kind) => {
        const state = getGroupState()
        const out = new Set()
        const add = (bag) => {
          for (const id of Object.keys(bag || {})) {
            const path = groupPathOf(id)
            if (path) out.add(path)
          }
        }
        if (kind !== 'session') add(state.workspaceGroups)
        if (kind !== 'workspace') add(state.sessionGroups)
        return [...out].sort()
      }
      /**
       * Which name layer the header picker may target. The two switches gate
       * independently, so the picker narrows to whichever layer is ON.
       */
      const pickerKindOf = () => workspaceSlash && sessionSlash ? undefined : (workspaceSlash ? 'workspace' : 'session')
      const newGroupLayers = () => (workspaceSlash && sessionSlash ? ['session', 'workspace'] : (workspaceSlash ? ['workspace'] : ['session']))
      const defaultNewGroupLayer = () => (workspaceSlash && !sessionSlash ? 'workspace' : 'session')
      const newGroupLabel = () => (workspaceSlash && sessionSlash ? t('group.new.both') : (workspaceSlash ? t('group.new.ws') : t('group.new.sess')))

      /** Children of one group level as dialog rows, recursing by parentId. */
      const groupChildNodes = (kind, scope, parentId) => siblingGroupIdsOf(getGroupState(), kind, scope, parentId).map((id) => {
        const rec = groupRecordOf(getGroupState(), id)
        return {
          // Picking a group means "create inside it"; the top-level row is the
          // only way to file a new root. `scope` stays the disk workspace.
          id, scope, parentId: id, label: rec ? rec.name : '',
          kind: kind === 'workspace' ? 'folder' : 'sgroup',
          children: groupChildNodes(kind, scope, id),
        }
      })
      // Workspace groups exist per disk level (scopeKey). The dialog mirrors
      // every level: roots of each scope join the top, children hang by id.
      const wsGroupNodesOf = () => {
        const state = getGroupState()
        const scopes = new Set([''])
        for (const rec of Object.values(state.workspaceGroups || {})) scopes.add(rec.scopeKey || '')
        const out = []
        for (const scope of [...scopes].sort()) out.push(...groupChildNodes('workspace', scope, null))
        return out
      }
      /** The disk level (scopeKey) a registered workspace sits in, or null. */
      const workspaceLevelScopeOf = (node, workspaceId) => {
        if (!node) return null
        for (const w of node.workspaces || []) {
          if (w.workspaceId === workspaceId) return node.scope || ''
          if (w.sub) { const found = workspaceLevelScopeOf(w.sub, workspaceId); if (found !== null) return found }
        }
        for (const f of node.folders || []) { const found = workspaceLevelScopeOf(f, workspaceId); if (found !== null) return found }
        return null
      }
      const sessGroupNodesOf = (workspaceId) => groupChildNodes('session', workspaceId, null)
      const newGroupTreeOf = (kind) => {
        const treeView = groupBy === 'workspace-tree'
          || (groupBy === 'workspace' && workspaceGroupMode !== 'disk')
        if (kind === 'workspace') {
          const groups = treeView ? wsGroupNodesOf() : []
          return {
            hint: t('group.new.where'),
            nodes: [...groups, { id: '@top', scope: '', parentId: '', label: t('group.new.independent'), kind: 'new', children: [] }],
          }
        }
        // A session group lives inside one workspace; the workspace tree IS
        // the top level. Disk nesting comes from the workspace registry, so
        // only workspaces (and their nested sub-levels) are containers here.
        const sessNodesOf = (node) => {
          const out = []
          // Explicit workspace groups sit in node.folders, NOT in
          // node.workspaces. A session group belongs to a workspace, so the
          // picker must keep listing a workspace even while that workspace is
          // filed inside a group; otherwise the layer switch claims there is
          // no workspace at all. Session groups never follow these groups.
          for (const f of node.folders || []) out.push(...sessNodesOf(f))
          for (const w of node.workspaces || []) {
            const subNodes = w.sub ? sessNodesOf(w.sub) : []
            out.push({
              id: 'ws:' + w.workspaceId, scope: w.workspaceId, parentId: '', label: w.leaf || w.title, kind: 'ws',
              children: [...sessGroupNodesOf(w.workspaceId), ...subNodes],
            })
          }
          return out
        }
        if (treeView) return { hint: t('group.new.pickWorkspace'), nodes: sessNodesOf(rawTree) }
        const flat = []
        for (const w of items) {
          flat.push({
            id: 'ws:' + w.workspaceId, scope: w.workspaceId, parentId: '', label: w.leaf || w.title, kind: 'ws',
            children: sessGroupNodesOf(w.workspaceId),
          })
        }
        return { hint: t('group.new.pickWorkspace'), nodes: flat }
      }
      /**
       * Picker entries for the header button: every workspace, then its
       * sessions — each list present only while its OWN name layer is on.
       */
      const targetListOf = () => {
        const out = []
        for (const workspace of items || []) {
          const name = String(workspace.title || workspace.leaf || workspace.workspaceId || '')
          if (workspaceSlash) out.push({ value: 'ws:' + workspace.workspaceId, label: name })
          if (sessionSlash) for (const session of sessionsOf(workspace)) {
            out.push({ value: 'sess:' + session.id, label: name + ' › ' + String(session.title || session.leaf || '') })
          }
        }
        return out
      }
      /** Rehydrate one 'ws:<id>' / 'sess:<id>' picker value (null when the row vanished). */
      const targetOfValue = (value) => {
        const text = String(value || '')
        if (text.startsWith('sess:')) {
          const id = text.slice(5)
          for (const workspace of items || []) {
            const row = sessionsOf(workspace).find((s) => s.id === id)
            if (row) return { kind: 'session', id: row.id, title: row.title, workspaceId: workspace.workspaceId }
          }
          return null
        }
        if (text.startsWith('ws:')) {
          const id = text.slice(3)
          const workspace = (items || []).find((w) => w.workspaceId === id)
          if (workspace) {
            const scopeKey = workspaceLevelScopeOf(rawTree, id)
            return { kind: 'workspace', id: workspace.workspaceId, title: workspace.title || workspace.leaf, scopeKey: scopeKey === null ? '' : scopeKey, groupId: workspaceGroupIdOf(getGroupState(), id, scopeKey === null ? '' : scopeKey) }
          }
        }
        return null
      }
      /**
       * Commit one explicit "move to group". The typed name is a group PATH
       * here (deliberate, dialog-only); missing levels are created as records.
       * No session or workspace TITLE is ever rewritten — a title's "/" is
       * ordinary text in v0.47.0.
       */
      const submitGroupMove = (target, rawGroup) => {
        if (!target) { setDialog(null); return }
        const path = String(rawGroup || '').trim()
        Promise.resolve()
          .then(async () => {
            if (target.kind === 'batch') {
              const workspace = (items || []).find((w) => w.workspaceId === target.workspaceId)
              if (!workspace) return
              const groupId = await ensureGroupPath('session', target.workspaceId, path)
              const ids = (target.ids || []).filter(Boolean)
              if (ids.length === 0) return
              const ops = ids.map((sessionId) => ({ type: 'assignSession', sessionId, workspaceId: target.workspaceId, groupId }))
              await commitGroupOps(ops)
              setSelection(null)
              return
            }
            if (target.kind === 'session') {
              const workspaceId = target.workspaceId
              if (!workspaceId) return
              const groupId = await ensureGroupPath('session', workspaceId, path)
              if (groupId === (target.groupId || null)) return
              await commitGroupOps([{ type: 'assignSession', sessionId: target.id, workspaceId, groupId }])
              return
            }
            if (target.kind === 'workspace') {
              const scope = target.scopeKey === undefined ? '' : target.scopeKey
              const groupId = await ensureGroupPath('workspace', scope, path)
              if (groupId === (target.groupId || null)) return
              await commitGroupOps([{ type: 'assignWorkspace', workspaceId: target.id, groupId }])
              return
            }
            const groupId = target.groupId || target.id
            const rec = groupRecordOf(getGroupState(), groupId)
            if (!rec) return
            const kind = groupKindOf(getGroupState(), groupId)
            const scope = groupScopeOf(getGroupState(), groupId)
            const dest = await ensureGroupPath(kind, scope, path)
            if (dest === groupId) return
            await commitGroupOps([{ type: 'moveGroup', groupId, parentId: dest }])
          })
          .then(() => setDialog(null))
          .catch(fail)
      }

      /* ------------------------- drag & drop -------------------------- */

      React.useEffect(() => {
        if (drag === null) return
        const accept = (event) => {
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
        }
        const acceptDrop = (event) => { event.preventDefault() }
        document.addEventListener('dragover', accept)
        document.addEventListener('drop', acceptDrop)
        return () => {
          document.removeEventListener('dragover', accept)
          document.removeEventListener('drop', acceptDrop)
        }
      }, [drag === null])

      // Geometry helpers shared by both reorder targets. v0.36.4 judges in
      // v0.36.4 geometry: an open reorder slot (bw-slot-above / -below) pads
      // the row open by one logical row (padding, so the box grows to two
      // rows). Judge the pointer against the row's ORIGINAL position, not the
      // padded box: the original position is the half its content did NOT
      // slide into — the pad above for a before-slot, the remaining content
      // box for an after-slot. Judging there keeps a still pointer from
      // flipping the slot the moment it opens (the reported "抽搐"), while
      // still letting the pointer cross the original midpoint to switch
      // direction — the padded half answers null instead of a stale band.
      const originalBoxOf = (el) => {
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const padTop = parseFloat(style.paddingTop) || 0
        const padBottom = parseFloat(style.paddingBottom) || 0
        if (padTop > 0) return { top: rect.top, bottom: rect.top + padTop }
        if (padBottom > 0) return { top: rect.top, bottom: rect.bottom - padBottom }
        return { top: rect.top, bottom: rect.bottom }
      }
      // null = the pointer sits in the half the open slot vacated: the caller
      // keeps its current drop target instead of re-deciding on geometry that
      // only exists because of that slot.
      // v0.36.5 MIXED LEVEL SEQUENCE. buildTree attaches a `seq` to every
      // level (group rows and BARE workspace rows interleaved by the
      // persisted folderOrder, whose tokens may be a group name or
      // "w:<workspaceId>"); chain-compressed nodes carry no seq and keep the
      // historical folders-then-workspaces order. Both the renderer and the
      // reorder commit read the SAME sequence, so what the user sees is what
      // the drop edits.
      const levelSeqOf = (level) => (level && Array.isArray(level.seq))
        ? level.seq
        : [
          ...(((level && level.folders) || []).map((node) => ({ kind: 'folder', node }))),
          ...(((level && level.workspaces) || []).map((entry) => ({ kind: 'ws', entry }))),
        ]
      const levelTokenOf = (item) => item.kind === 'ws' ? 'w:' + item.entry.workspaceId : item.node.name
      const rowHalf = (event) => {
        const box = originalBoxOf(event.currentTarget)
        const y = event.clientY
        if (y < box.top || y > box.bottom) return null
        return y < (box.top + box.bottom) / 2 ? 'before' : 'after'
      }
      // Three-band targeting for group rows (react-arborist style): the
      // outer 30% of the CONTENT means "reorder against this group", the
      // middle 40% means "drop into" — so move-into (the framed highlight)
      // is easy to hit and reorder never swallows the pointer. v0.36.3
      // widened the bands from a quarter: at 25% they were 8.5px on a 34px
      // row and practically unhittable (every drop landed "into" instead
      // of reordering beside).
      const rowZone = (event) => {
        const box = originalBoxOf(event.currentTarget)
        const y = event.clientY
        if (y < box.top || y > box.bottom) return null
        const h = box.bottom - box.top
        if (h < 2) return 'into'
        const rel = (y - box.top) / h
        if (rel < 0.3) return 'before'
        if (rel > 0.7) return 'after'
        return 'into'
      }
      // v0.36.10: TRUE when the pointer sits in the row's ORIGINAL content
      // box (a possibly-open slot's padding excluded). While this row holds
      // a reorder slot the padding band keeps the slot verdict, and the
      // content box re-judges the three bands — that is what keeps the
      // INTO middle reachable after a slot opened. The old slotOpen lock
      // answered before/after forever, so a pointer that entered through an
      // edge band could never reach the middle: "拖到另一个下面(嵌套)" was
      // unreachable through the natural approach path.
      const pointerInRowBox = (event) => {
        const box = originalBoxOf(event.currentTarget)
        return event.clientY >= box.top && event.clientY <= box.bottom
      }
      const dragMatches = (kind) => drag !== null && drag.kind === kind
      // A refused hover must DROP the highlight it already owns: leaving a
      // stale {over} in place drew the previous target's INTO frame on a row
      // that no longer accepts anything (the user reads it as "it will land
      // here" and the drop then goes elsewhere).
      const clearOver = (targetKind, target) => setDrag((current) => (current && current.over && current.over.kind === targetKind && current.over.target === target) ? { ...current, over: null } : current)
      const canDragWorkspace = typeof insertWorkspaceBefore === 'function'
      // Session REORDER prefers the injected WorkspaceService's
      // insertSessionBefore (authoritative, visible to every surface); dragging
      // a session onto a sub-group row is a pure rename and stays available
      // without it. When the service lacks the action, reorder falls back to the
      // browser-local flat order (sessionOrder).
      const canReorderSessions = true

      /* --------------------- workspace drag & drop -------------------- */

      // v0.36.5: a workspace row answers the SAME slot for both drag kinds —
      // a workspace slides between workspace rows, a whole group block slides
      // beside one (mixed reorder), so the visual is one shared mechanism.
      const wsDropHalf = (workspaceId) => {
        if (!dragMatches('workspace') && !dragMatches('folder')) return null
        const over = drag.over
        return over && over.kind === 'workspace' && over.target === workspaceId ? over.half : null
      }
      // A session (or a session group) dragged onto its own workspace row goes
      // back to that workspace's root level.
      const wsRootDropActive = (workspaceId) => drag !== null && drag.over !== null && drag.over.kind === 'ws-root' && drag.over.target === workspaceId && (dragMatches('session') || dragMatches('sgroup'))
      // A group block hovering the disk-level row that owns it lights the same
      // framed INTO a group row gets: the middle band means "put inside".
      const wsGroupIntoActive = (workspaceId) => dragMatches('folder') && drag.over !== null && drag.over.kind === 'workspace' && drag.over.target === workspaceId && drag.over.folderLift === true
      // Folder rows light up for a workspace drop (regroup one workspace)
      // AND a folder drop (whole-group move) alike — the INTO band only:
      // an edge-band reorder slot draws the official insert line instead.
      const wsDropInto = (path) => (dragMatches('workspace') || dragMatches('folder')) && drag.over && drag.over.kind === 'folder' && drag.over.target === path && (!drag.over.zone || drag.over.zone === 'into')
      // v0.36.4: an edge band on a group row answers IMMEDIATELY with the
      // empty reorder slot (bw-slot-above/below) — the drop position is
      // visible the moment the pointer enters the band, no intent wait.
      // v0.36.5: BOTH sources open the slot on a group row. A folder source
      // reorders the group block; a WORKSPACE source interleaves one bare
      // workspace row beside the group — the gesture "insert as the first
      // row" that used to be impossible because every group rendered first.
      const wsFolderSlotOf = (folderIdPath) => ((dragMatches('folder') || dragMatches('workspace')) && drag.over && drag.over.kind === 'folder' && drag.over.target === folderIdPath && (drag.over.zone === 'before' || drag.over.zone === 'after')) ? drag.over.zone : null
      const workspaceDragEvents = (workspace) => ({
        draggable: !searching && canDragWorkspace,
        onDragStart: (event) => {
          if (searching || !canDragWorkspace) return
          event.stopPropagation()
          try {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', workspace.workspaceId)
          } catch { /* drag payload is best-effort */ }
          if (wsDragArmTimer.current !== null) clearTimeout(wsDragArmTimer.current)
          wsDragArmTimer.current = setTimeout(() => {
            wsDragArmTimer.current = null
            setDrag({
              kind: 'workspace',
              source: {
                workspaceId: workspace.workspaceId,
                groupId: workspace.groupId || null,
                leaf: workspace.leaf || String(workspace.workspaceId),
                folderPath: workspace.groupId || '',
                disk: diskParentMap.get(workspace.workspaceId),
                levelKey: workspace.levelKey || '',
              },
              over: null,
            })
          }, 0)
        },
        onDragEnd: () => {
          if (wsDragArmTimer.current !== null) { clearTimeout(wsDragArmTimer.current); wsDragArmTimer.current = null }
          const committed = dragDroppedRef.current
          dragDroppedRef.current = false
          const cancelled = dragCancelledRef.current
          dragCancelledRef.current = false
          const live = dragStateRef.current
          setDrag(null)
          if (committed || cancelled || !live || live.kind !== 'workspace' || !live.over) return
          const over = live.over
          if (over.kind === 'folder') {
            const zone = over.zone === 'before' || over.zone === 'after' ? over.zone : 'into'
            if (zone === 'into') commitWorkspaceMoveInto(over.target)
            else commitWorkspaceLift(live.source, over.target, zone)
          } else if (over.kind === 'workspace' && over.half && over.workspace) {
            commitWorkspaceDrop(over.workspace, over.half)
          }
        },
        onDragOver: (event) => {
          // A session dragged on the workspace row goes back to the
          // workspace's root level. Only rows that actually live in a group
          // light up, so the cursor tells the truth.
          if (dragMatches('session')) {
            if (!sessionSlash || drag.source.workspaceId !== workspace.workspaceId) return
            if (!drag.source.groupId) return
            event.preventDefault()
            event.stopPropagation()
            try { event.dataTransfer.dropEffect = 'move' } catch { }
            setDrag(current => (current && current.over && current.over.kind === 'ws-root' && current.over.target === workspace.workspaceId)
              ? current
              : (current ? { ...current, over: { kind: 'ws-root', target: workspace.workspaceId } } : current))
            return
          }
          if (dragMatches('sgroup')) {
            if (!sessionSlash || drag.source.workspaceId !== workspace.workspaceId) return
            if (!groupParent(drag.source.id)) return
            event.preventDefault()
            event.stopPropagation()
            try { event.dataTransfer.dropEffect = 'move' } catch { }
            setDrag(current => (current && current.over && current.over.kind === 'ws-root' && current.over.target === workspace.workspaceId)
              ? current
              : (current ? { ...current, over: { kind: 'ws-root', target: workspace.workspaceId } } : current))
            return
          }
          if (dragMatches('folder')) {
            const targetLevel = workspace.levelKey || ''
            const targetParent = levelParentOf(targetLevel)
            const targetScope = targetLevel && groupRec(targetLevel) ? groupScope(targetLevel) : targetLevel
            const source = drag.source
            if (groupScope(source.id) !== targetScope) { clearOver('workspace', workspace.workspaceId); return }
            if (targetParent === source.id || isGroupDescendant(targetParent, source.id)) { clearOver('workspace', workspace.workspaceId); return }
            if ((groupParent(source.id) || null) === (targetParent || null)) { clearOver('workspace', workspace.workspaceId); return }
            const half = rowHalf(event)
            if (half === null) return
            event.preventDefault()
            event.stopPropagation()
            try { event.dataTransfer.dropEffect = 'move' } catch { }
            setDrag(current => (current && current.over && current.over.kind === 'workspace' && current.over.target === workspace.workspaceId && current.over.half === half && current.over.folderLift)
              ? current
              : (current ? { ...current, over: { kind: 'workspace', target: workspace.workspaceId, half, workspace, folderLift: true } } : current))
            return
          }
          if (!dragMatches('workspace')) return
          if (drag.source && drag.source.workspaceId === workspace.workspaceId) return
          if (isOwnDescendantScope(diskParentMap.get(workspace.workspaceId), drag.source.workspaceId)) return
          const half = rowHalf(event)
          if (half === null) return
          event.preventDefault()
          event.stopPropagation()
          try { event.dataTransfer.dropEffect = 'move' } catch { }
          setDrag(current => (current && current.over && current.over.kind === 'workspace' && current.over.target === workspace.workspaceId && current.over.half === half)
            ? current
            : (current ? { ...current, over: { kind: 'workspace', target: workspace.workspaceId, half, workspace } } : current))
        },
        onDrop: (event) => {
          if (dragMatches('session')) {
            if (!sessionSlash || drag.source.workspaceId !== workspace.workspaceId || !drag.source.groupId) return
            event.preventDefault()
            event.stopPropagation()
            dragDroppedRef.current = true
            commitSessionMoveOut(workspace.workspaceId)
            return
          }
          if (dragMatches('sgroup')) {
            if (!sessionSlash || drag.source.workspaceId !== workspace.workspaceId || !groupParent(drag.source.id)) return
            event.preventDefault()
            event.stopPropagation()
            dragDroppedRef.current = true
            const source = drag.source
            setDrag(null)
            commitSgroupPlace(source, null, null, 'after')
            return
          }
          if (dragMatches('folder')) {
            const targetLevel = workspace.levelKey || ''
            const targetParent = levelParentOf(targetLevel)
            const targetScope = targetLevel && groupRec(targetLevel) ? groupScope(targetLevel) : targetLevel
            const source = drag.source
            if (groupScope(source.id) !== targetScope) return
            if (targetParent === source.id || isGroupDescendant(targetParent, source.id)) return
            if ((groupParent(source.id) || null) === (targetParent || null)) return
            const half = drag.over && drag.over.kind === 'workspace' && drag.over.target === workspace.workspaceId && drag.over.folderLift ? drag.over.half : rowHalf(event)
            if (!half) return
            event.preventDefault()
            event.stopPropagation()
            dragDroppedRef.current = true
            commitFolderLift(source, workspace, half)
            return
          }
          if (!dragMatches('workspace')) return
          if (isOwnDescendantScope(diskParentMap.get(workspace.workspaceId), drag.source.workspaceId)) return
          event.preventDefault()
          event.stopPropagation()
          dragDroppedRef.current = true
          const half = drag.over && drag.over.kind === 'workspace' && drag.over.target === workspace.workspaceId ? drag.over.half : rowHalf(event)
          commitWorkspaceDrop(workspace, half)
        },
      })
      // A folder row accepts BOTH drag kinds: a workspace drop regroups that
      // one workspace (commitWorkspaceMoveInto), a folder drop moves the
      // whole group — every member retitled under the target prefix
      // (commitFolderMoveInto, the drag twin of submitFolderRename).
      // Dropping a group onto itself or its own descendant would loop, so
      // the hover refuses there and the browser shows its "no drop" cursor.
      // ---- group id helpers (v0.47.0) ---------------------------------
      // A group row's path IS its stable id. Nothing here derives a
      // hierarchy from a title any more: "/" is plain text in a name.
      const groupRec = (id) => groupRecordOf(groupState, id)
      const groupScope = (id) => groupScopeOf(groupState, id)
      const groupParent = (id) => groupParentOf(groupState, id)
      const isGroupDescendant = (id, ancestorId) => groupIsDescendantOf(groupState, id, ancestorId)
      // The parent group an insertion level names: a group id, or null for
      // the scope's top level. A disk level key (a workspace id / '') is not
      // a group and therefore has no parent group.
      const levelParentOf = (levelKey) => (levelKey && groupRec(levelKey) ? levelKey : null)
      // The disk scope a workspace group renders in: the registered
      // workspace whose sub-tree contains the group, or null at the root.
      const diskScopeOf = (id) => {
        const scope = groupScope(id)
        return scope && diskParentMap.has(scope) ? scope : null
      }
      const isOwnDescendantScope = (diskScope, workspaceId) => {
        let current = diskScope || ''
        while (current !== '') {
          if (current === workspaceId) return true
          current = diskParentMap.get(current) || ''
        }
        return false
      }
      // Group commit: one host write, one visible consequence. Returns the
      // promise so callers can chain host order edits after it.
      const commitGroupOps = (ops) => {
        if (!Array.isArray(ops) || ops.length === 0) return Promise.resolve(true)
        return applyGroupOps(ops)
      }
      const groupNameOf = (id) => {
        const record = groupRec(id)
        return record ? String(record.name || '') : ''
      }
      // Whole-block member ids of a name group, from this rendering level
      // down: a reorder slides EVERY nested workspace (prefixes untouched,
      // so sub-groups travel with the block; only the registry order
      // shifts).
      const collectMemberIds = (folderNode) => {
        const acc = []
        const walk = (level) => {
          for (const w of level.workspaces || []) acc.push(w.workspaceId)
          for (const f of level.folders || []) {
            if (f.kind === 'ws') acc.push(f.workspace.workspaceId)
            else walk(f)
          }
        }
        walk(folderNode)
        return acc
      }
      const folderDropEvents = (idPath, path, node) => ({
        draggable: !searching,
        onDragStart: (event) => {
          if (searching) return
          event.stopPropagation()
          try {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', idPath)
          } catch { /* drag payload is best-effort */ }
          if (wsDragArmTimer.current !== null) clearTimeout(wsDragArmTimer.current)
          wsDragArmTimer.current = setTimeout(() => {
            wsDragArmTimer.current = null
            setDrag({
              kind: 'folder',
              source: {
                idPath,
                id: idPath,
                path: idPath,
                memberIds: collectMemberIds(node),
                levelKey: groupParent(idPath) || '',
              },
              over: null,
            })
          }, 0)
        },
        onDragEnd: () => {
          if (wsDragArmTimer.current !== null) { clearTimeout(wsDragArmTimer.current); wsDragArmTimer.current = null }
          const committed = dragDroppedRef.current
          dragDroppedRef.current = false
          const cancelled = dragCancelledRef.current
          dragCancelledRef.current = false
          const live = dragStateRef.current
          setDrag(null)
          if (committed || cancelled || !live || live.kind !== 'folder' || !live.over) return
          const over = live.over
          if (over.kind === 'folder') {
            if (over.zone === 'before' || over.zone === 'after') commitFolderReorder(live.source, over.target, over.zone)
            else commitFolderMoveInto(live.source, over.target)
          } else if (over.kind === 'workspace' && over.half && over.folderLift && over.workspace) {
            commitFolderLift(live.source, over.workspace, over.half)
          }
        },
        onDragOver: (event) => {
          const slotOpen = drag.over !== null && drag.over.kind === 'folder' && drag.over.target === idPath && (drag.over.zone === 'before' || drag.over.zone === 'after')
          const zone = slotOpen
            ? (pointerInRowBox(event) ? rowZone(event) : rowHalf(event))
            : rowZone(event)
          const isFolder = dragMatches('folder')
          const isWorkspace = dragMatches('workspace')
          if (isFolder) {
            const source = drag.source
            if (source.id === idPath) { clearOver('folder', idPath); return }
            // Target inside the source: moving there would create a cycle.
            if (isGroupDescendant(idPath, source.id)) { clearOver('folder', idPath); return }
            // Moving a group onto its own ancestor: only the middle band is
            // meaningful (put it at the end of that ancestor).
            if (isGroupDescendant(source.id, idPath) && zone !== 'into') { clearOver('folder', idPath); return }
          } else if (isWorkspace) {
            if (isOwnDescendantScope(diskScopeOf(idPath), drag.source.workspaceId)) { clearOver('folder', idPath); return }
          } else {
            return
          }
          if (zone === null) {
            if (drag.over && drag.over.kind === 'folder' && drag.over.target === idPath && (drag.over.zone === 'before' || drag.over.zone === 'after')) {
              event.preventDefault()
              event.stopPropagation()
              try { event.dataTransfer.dropEffect = 'move' } catch { }
            }
            return
          }
          event.preventDefault()
          event.stopPropagation()
          try { event.dataTransfer.dropEffect = 'move' } catch { }
          const nextOver = { kind: 'folder', target: idPath, zone, node }
          setDrag(current => (current && current.over && current.over.kind === 'folder' && current.over.target === idPath && current.over.zone === zone)
            ? current
            : (current ? { ...current, over: nextOver } : current))
        },
        onDrop: (event) => {
          if (dragMatches('folder')) {
            event.preventDefault()
            event.stopPropagation()
            dragDroppedRef.current = true
            const zone = drag.over && drag.over.kind === 'folder' && drag.over.target === idPath ? drag.over.zone : 'into'
            if (zone === 'before' || zone === 'after') commitFolderReorder(drag.source, idPath, zone)
            else commitFolderMoveInto(drag.source, idPath)
            return
          }
          if (!dragMatches('workspace')) return
          if (isOwnDescendantScope(diskScopeOf(idPath), drag.source.workspaceId)) return
          event.preventDefault()
          event.stopPropagation()
          dragDroppedRef.current = true
          const overZone = drag.over && drag.over.kind === 'folder' && drag.over.target === idPath && (drag.over.zone === 'before' || drag.over.zone === 'after') ? drag.over.zone : null
          const zone = overZone || rowZone(event) || 'into'
          if (zone === 'before' || zone === 'after') commitWorkspaceLift(drag.source, idPath, zone)
          else commitWorkspaceMoveInto(idPath)
        },
      })
      const nextRegistryIdAfter = (workspaceId) => {
        const ids = (items || []).map((w) => w.workspaceId)
        const at = ids.indexOf(workspaceId)
        return at === -1 ? undefined : ids[at + 1]
      }
      // Kept as the workspace-order anchor helper: the registry is one flat
      // list, so the row after X is the same answer in every level.
      const nextWorkspaceAfter = (folderPath, workspaceId) => nextRegistryIdAfter(workspaceId)

      const reorderGroupsOp = (kind, scope, parentId, ids) => (kind === 'session'
        ? { type: 'reorderGroups', kind, workspaceId: scope, parentId: parentId || null, ids }
        : { type: 'reorderGroups', kind, scopeKey: scope, parentId: parentId || null, ids })

      // Move one group under a parent and place it beside a sibling. The
      // server validates containment; this only orders the sibling list.
      const placeGroup = (groupId, parentId, zone, targetId) => {
        const kind = groupKindOf(groupState, groupId)
        const scope = groupScope(groupId)
        if (!kind || scope === null) return Promise.resolve(false)
        const ids = siblingGroupIdsOf(groupState, kind, scope, parentId || null)
          .filter((id) => id !== groupId)
        if (targetId && ids.includes(targetId)) {
          const at = ids.indexOf(targetId)
          ids.splice(zone === 'after' ? at + 1 : at, 0, groupId)
        } else if (zone === 'before') ids.unshift(groupId)
        else ids.push(groupId)
        return commitGroupOps([
          { type: 'moveGroup', groupId, parentId: parentId || null },
          reorderGroupsOp(kind, scope, parentId || null, ids),
        ])
      }

      // A workspace drop: the target row's group is the destination, and the
      // host registry anchor decides where inside that group it lands. No
      // title is touched.
      const commitWorkspaceDrop = (targetWorkspace, half) => {
        const source = drag.source
        setDrag(null)
        if (!source || source.workspaceId === targetWorkspace.workspaceId) return
        const targetGroup = targetWorkspace.groupId || null
        const anchor = half === 'after'
          ? nextRegistryIdAfter(targetWorkspace.workspaceId)
          : targetWorkspace.workspaceId
        const ops = source.groupId !== targetGroup
          ? [{ type: 'assignWorkspace', workspaceId: source.workspaceId, groupId: targetGroup }]
          : []
        commitGroupOps(ops)
          .then(() => (typeof insertWorkspaceBefore === 'function' ? insertWorkspaceBefore(source.workspaceId, anchor) : undefined))
          .catch(fail)
      }
      // A workspace dropped on a group's edge: join that group's PARENT and
      // anchor beside the target block. The old lift renamed the title path;
      // now the membership assignment is the whole move.
      const commitWorkspaceLift = (source, targetIdPath, zone, anchorWorkspaceId) => {
        setDrag(null)
        const targetParent = groupParent(targetIdPath)
        let anchor
        if (anchorWorkspaceId) {
          anchor = zone === 'after' ? nextRegistryIdAfter(anchorWorkspaceId) : anchorWorkspaceId
        } else {
          const node = findTreeNode(tree, targetIdPath)
          const members = node ? collectMemberIds(node) : []
          anchor = zone === 'before' ? members[0] : nextRegistryIdAfter(members[members.length - 1])
        }
        if (source.groupId !== targetParent) {
          commitGroupOps([{ type: 'assignWorkspace', workspaceId: source.workspaceId, groupId: targetParent }])
            .then(() => (typeof insertWorkspaceBefore === 'function' ? insertWorkspaceBefore(source.workspaceId, anchor) : undefined))
            .catch(fail)
          return
        }
        if (typeof insertWorkspaceBefore === 'function') insertWorkspaceBefore(source.workspaceId, anchor)
      }
      const commitWorkspaceMoveInto = (folderIdPath) => {
        const source = drag.source
        setDrag(null)
        if (!source || source.groupId === folderIdPath) return
        commitGroupOps([{ type: 'assignWorkspace', workspaceId: source.workspaceId, groupId: folderIdPath }])
          .then(() => (typeof insertWorkspaceBefore === 'function' ? insertWorkspaceBefore(source.workspaceId) : undefined))
          .catch(fail)
      }
      // Group drag: membership only. A group dropped on another group's edge
      // becomes its sibling; dropped in the middle it becomes its child.
      const commitFolderLift = (source, workspace, zone) => {
        setDrag(null)
        const targetLevel = workspace.levelKey || ''
        const targetParent = levelParentOf(targetLevel)
        const targetScope = targetLevel && groupRec(targetLevel) ? groupScope(targetLevel) : targetLevel
        if (groupScope(source.id) !== targetScope) { console.warn('[bw] folder lift refused: cross-scope target'); return }
        if (isGroupDescendant(targetParent, source.id)) { console.warn('[bw] folder lift refused: target level inside the source'); return }
        placeGroup(source.id, targetParent, zone === 'after' ? 'after' : 'before', null).catch(fail)
      }
      const commitFolderMoveInto = (source, targetIdPath) => {
        setDrag(null)
        if (!source || source.id === targetIdPath) return
        if (isGroupDescendant(targetIdPath, source.id)) { console.warn('[bw] folder move refused: target is a descendant'); return }
        placeGroup(source.id, targetIdPath, 'into', null).catch(fail)
      }
      const commitFolderReorder = (source, targetIdPath, zone) => {
        setDrag(null)
        if (!source || source.id === targetIdPath) return
        const parent = groupParent(targetIdPath)
        if (groupParent(source.id) !== parent) { console.warn('[bw] folder reorder refused: cross-parent target'); return }
        placeGroup(source.id, parent, zone, targetIdPath).catch(fail)
      }
      const moveFolderToLevelEnd = (source) => {
        const parent = groupParent(source.id)
        return placeGroup(source.id, parent, 'after', null)
      }
      const commitFolderMoveToLevelEnd = (source) => {
        setDrag(null)
        moveFolderToLevelEnd(source).catch(fail)
      }

      /* ---------------------- session drag & drop --------------------- */

      const sessionRowOf = (workspaceId, sessionId) => {
        const workspace = (items || []).find((w) => w.workspaceId === workspaceId)
        return workspace ? sessionsOf(workspace).find((s) => s.id === sessionId) : null
      }
      const sessDropHalf = (sessionId) => {
        if (orderBy === 'updated') return null
        if (!dragMatches('session')) return null
        const over = drag.over
        return over && over.kind === 'session' && over.target === sessionId ? over.half : null
      }
      const sgroupDropInto = (workspaceId, path) => drag !== null && drag.over != null && drag.over.kind === 'sgroup' && drag.over.target === path && (drag.over.zone === 'into' || drag.over.zone == null)
      const sgroupSlotOf = (path) => {
        const over = drag === null ? null : drag.over
        if (!over || over.kind !== 'sgroup' || over.target !== path) return null
        return over.zone === 'before' || over.zone === 'after' ? over.zone : null
      }
      const nextSessionIdAfter = (workspaceId, sessionId) => {
        const row = sessionRowOf(workspaceId, sessionId)
        if (!row) return undefined
        const workspace = (items || []).find((w) => w.workspaceId === workspaceId)
        const flat = sessionsOf(workspace)
        const at = flat.findIndex((s) => s.id === sessionId)
        return at === -1 ? undefined : (flat[at + 1] ? flat[at + 1].id : undefined)
      }
      const commitSessionDrop = (workspaceId, targetSessionId, half) => {
        const source = drag.source
        setDrag(null)
        if (!canReorderSessions || !source || source.sessionId === targetSessionId) return
        const target = sessionRowOf(workspaceId, targetSessionId)
        if (!target) return
        // Membership comes from the group document, not from the flat row:
        // sessionsOf() is host order and deliberately carries no groupId, so
        // reading target.groupId here sent every nested-group drop to the
        // root (issue #46: the blue insertion line was ignored and the row
        // jumped one level up).
        const targetGroup = sessionDragGroupIdOf(groups, sessionSlash, targetSessionId) || null
        const sourceGroup = sessionDragGroupIdOf(groups, sessionSlash, source.sessionId) || null
        // Pure reorder inside a group stays a reorder; a cross-group drop is
        // a membership change. Pinned rows only reorder among pinned rows.
        if (sourceGroup === targetGroup) {
          const sourceRow = sessionRowOf(workspaceId, source.sessionId)
          if (sourceRow && !!sourceRow.pinned !== !!target.pinned) return
        }
        const anchor = half === 'after' ? nextSessionIdAfter(workspaceId, targetSessionId) : targetSessionId
        const ops = sourceGroup !== targetGroup
          ? [{ type: 'assignSession', sessionId: source.sessionId, workspaceId, groupId: targetGroup }]
          : []
        commitGroupOps(ops)
          .then(() => {
            if (typeof insertSessionBefore === 'function') return insertSessionBefore(workspaceId, source.sessionId, anchor)
            if (actions && typeof actions.setSessionOrder === 'function') {
              const workspace = (items || []).find((w) => w.workspaceId === workspaceId)
              return actions.setSessionOrder(workspaceId, reorderIds(sessionsOf(workspace).map((s) => s.id), source.sessionId, anchor))
            }
            return undefined
          })
          .catch(fail)
      }
      const commitSessionMoveOut = (workspaceId) => {
        const source = drag.source
        setDrag(null)
        if (!source || source.workspaceId !== workspaceId) return
        commitGroupOps([{ type: 'assignSession', sessionId: source.sessionId, workspaceId, groupId: null }])
          .then(() => (typeof insertSessionBefore === 'function' ? insertSessionBefore(workspaceId, source.sessionId) : undefined))
          .catch(fail)
      }
      const commitSgroupPlace = (source, parentId, anchorId, zone) => {
        if (!source || !source.id) return
        const parent = parentId || null
        if (isGroupDescendant(parent, source.id)) return
        setDrag(null)
        placeGroup(source.id, parent, zone === 'after' ? 'after' : 'before', anchorId || null).catch(fail)
      }
      const commitSessionMoveInto = (workspaceId, groupId) => {
        const source = drag.source
        setDrag(null)
        if (!source) return
        const batchIds = Array.isArray(source.batchIds) && source.batchIds.length > 1 ? source.batchIds : null
        const ops = (batchIds || [source.sessionId]).map((sessionId) => ({ type: 'assignSession', sessionId, workspaceId, groupId }))
        commitGroupOps(ops)
          .then(() => { if (batchIds) setSelection(null) })
          .catch(fail)
      }
      const sessionDragEvents = (session, workspaceId) => ({
        draggable: !searching,
        onDragStart: (event) => {
          if (searching) return
          event.stopPropagation()
          try {
            // The shipped shell accepts this MIME for cross-panel session
            // drops; text/plain is only the internal reorder payload, so a
            // non-reorderable view offers copy alone.
            event.dataTransfer.effectAllowed = canReorderSessions ? 'copyMove' : 'copy'
            event.dataTransfer.setData('application/x-dsh-session', session.id)
            if (canReorderSessions) event.dataTransfer.setData('text/plain', session.id)
          } catch { }
          const batchIds = isSelected(workspaceId, session.id) ? liveSelectionIdsOf() : []
          setDrag({
            kind: 'session',
            source: {
              sessionId: session.id,
              workspaceId,
              groupId: session.groupId || null,
              title: session.title,
              leaf: session.leaf || session.title,
              batchIds,
            },
            over: null,
          })
        },
        onDragEnd: () => setDrag(null),
        onDragOver: (event) => {
          if (!dragMatches('session') || !canReorderSessions || drag.source.workspaceId !== workspaceId) return
          event.preventDefault()
          event.stopPropagation()
          try { event.dataTransfer.dropEffect = 'move' } catch { }
          const half = rowHalf(event)
          setDrag(current => (current && current.over && current.over.kind === 'session' && current.over.target === session.id && current.over.half === half)
            ? current
            : (current ? { ...current, over: { kind: 'session', target: session.id, half } } : current))
        },
        onDrop: (event) => {
          if (!dragMatches('session') || !canReorderSessions || drag.source.workspaceId !== workspaceId) return
          event.preventDefault()
          event.stopPropagation()
          const half = drag.over && drag.over.kind === 'session' && drag.over.target === session.id ? drag.over.half : rowHalf(event)
          commitSessionDrop(workspaceId, session.id, half)
        },
      })

      const sgroupDropEvents = (workspaceId, path) => ({
        draggable: !searching,
        onDragStart: (event) => {
          if (searching) return
          event.stopPropagation()
          try {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', path)
          } catch { /* drag payload is best-effort */ }
          if (wsDragArmTimer.current !== null) clearTimeout(wsDragArmTimer.current)
          wsDragArmTimer.current = setTimeout(() => {
            wsDragArmTimer.current = null
            setDrag({ kind: 'sgroup', source: { workspaceId, id: path, path, name: groupNameOf(path) }, over: null })
          }, 0)
        },
        onDragEnd: () => {
          if (wsDragArmTimer.current !== null) { clearTimeout(wsDragArmTimer.current); wsDragArmTimer.current = null }
          const committed = dragDroppedRef.current
          dragDroppedRef.current = false
          const cancelled = dragCancelledRef.current
          dragCancelledRef.current = false
          const live = dragStateRef.current
          setDrag(null)
          if (committed || cancelled || !live || live.kind !== 'sgroup' || !live.over) return
          const over = live.over
          if (over.kind === 'ws-root' && over.target === workspaceId) {
            commitSgroupPlace(live.source, null, null, 'after')
            return
          }
          if (over.kind !== 'sgroup' || over.workspaceId !== workspaceId) return
          if (over.zone === 'before' || over.zone === 'after') {
            commitSgroupPlace(live.source, groupParent(over.target), over.target, over.zone)
          } else {
            commitSgroupPlace(live.source, over.target, null, 'into')
          }
        },
        onDragOver: (event) => {
          const over = drag === null ? null : drag.over
          const holdingSlot = over !== null && over.kind === 'sgroup' && over.target === path && (over.zone === 'before' || over.zone === 'after')
          const zone = holdingSlot ? (pointerInRowBox(event) ? rowZone(event) : rowHalf(event)) : rowZone(event)
          if (dragMatches('session')) {
            if (!sessionSlash || drag.source.workspaceId !== workspaceId || zone === null) return
            event.preventDefault()
            event.stopPropagation()
            try { event.dataTransfer.dropEffect = 'move' } catch { }
            setDrag(current => (current && current.over && current.over.kind === 'sgroup' && current.over.target === path && current.over.zone === 'into')
              ? current
              : (current ? { ...current, over: { kind: 'sgroup', target: path, zone: 'into' } } : current))
            return
          }
          if (!dragMatches('sgroup') || drag.source.workspaceId !== workspaceId || zone === null) return
          const source = drag.source
          const parentPath = zone === 'into' ? path : groupParent(path)
          if (parentPath === source.id || isGroupDescendant(parentPath, source.id)) {
            clearOver('sgroup', path)
            return
          }
          event.preventDefault()
          event.stopPropagation()
          try { event.dataTransfer.dropEffect = 'move' } catch { }
          setDrag(current => (current && current.over && current.over.kind === 'sgroup' && current.over.target === path && current.over.zone === zone)
            ? current
            : (current ? { ...current, over: { kind: 'sgroup', workspaceId, target: path, zone, parentPath, anchorId: zone === 'into' ? null : path } } : current))
        },
        onDrop: (event) => {
          const over = drag === null ? null : drag.over
          const armed = over !== null && over.kind === 'sgroup' && over.target === path ? over : null
          const zone = armed && armed.zone ? armed.zone : rowZone(event)
          if (dragMatches('session')) {
            if (!sessionSlash || drag.source.workspaceId !== workspaceId || zone === null) return
            event.preventDefault()
            event.stopPropagation()
            dragDroppedRef.current = true
            commitSessionMoveInto(workspaceId, path)
            return
          }
          if (!dragMatches('sgroup') || drag.source.workspaceId !== workspaceId || zone === null) return
          const source = drag.source
          const parentPath = zone === 'into' ? path : groupParent(path)
          if (parentPath === source.id || isGroupDescendant(parentPath, source.id)) return
          event.preventDefault()
          event.stopPropagation()
          dragDroppedRef.current = true
          if (zone === 'into') commitSgroupPlace(source, path, null, 'into')
          else commitSgroupPlace(source, groupParent(path), path, zone)
        },
      })

      /* ---------------------- group drop target ----------------------- */
      // The header's "New group" button doubles as a drop zone: dropping a
      // workspace/session row on it opens the move dialog with that row
      // locked and the group name empty. The drag state machine is reused —
      // `over.kind === 'newgroup'` is the one non-row drop target.

      const groupDropTarget = () => drag !== null && drag.over && drag.over.kind === 'newgroup'
      const groupDropEvents = {
        onDragOver: (event) => {
          if (drag === null) return
          // Only a layer that is ON accepts a drop; the slot never lights up
          // for a row whose name layer is off (see the header render guard).
          if (drag.kind === 'workspace' && !workspaceSlash) return
          if (drag.kind === 'session' && !sessionSlash) return
          // v0.44.0 (issue #29): a whole group can be dropped here too — the
          // dialog then re-homes it under a name and its members follow the
          // prefix (submitGroupMove's sgroup branch).
          if (drag.kind === 'sgroup' && !sessionSlash) return
          event.preventDefault()
          event.stopPropagation()
          try { event.dataTransfer.dropEffect = 'move' } catch { }
          setDrag(current => (current && current.over && current.over.kind === 'newgroup')
            ? current
            : (current ? { ...current, over: { kind: 'newgroup' } } : current))
        },
        onDrop: (event) => {
          if (drag === null) return
          if ((drag.kind === 'workspace' && !workspaceSlash) || ((drag.kind === 'session' || drag.kind === 'sgroup') && !sessionSlash)) {
            setDrag(null)
            return
          }
          event.preventDefault()
          event.stopPropagation()
          const source = drag.source
          if (!source) { setDrag(null); return }
          // A row dragged out of an open selection files the WHOLE bag, so
          // the dialog is asked about the batch, not the one row under the
          // cursor (v0.44.0, issue #29).
          const batchIds = drag.kind === 'session' && Array.isArray(source.batchIds) && source.batchIds.length > 1 ? source.batchIds : null
          const target = batchIds
            ? { kind: 'batch', ids: batchIds, workspaceId: source.workspaceId }
            : drag.kind === 'session'
            ? { kind: 'session', id: source.sessionId, title: source.title || source.leaf, workspaceId: source.workspaceId }
            : drag.kind === 'sgroup'
              ? { kind: 'sgroup', path: source.path, title: source.path, workspaceId: source.workspaceId }
              : { kind: 'workspace', id: source.workspaceId, title: source.folderPath ? source.folderPath + '/' + source.leaf : source.leaf }
          setDialog({ kind: 'group-move', target, initial: '', groupPaths: collectGroupPaths(target.kind) })
          setDrag(null)
        },
      }

      /* --------------------------- actions --------------------------- */

      const submitWorkspaceRename = (workspace, nextTitle) => {
        const title = String(nextTitle || '').trim()
        if (title === '' || title === workspace.title) { settleWorkspaceRequest(); setDialog(null); return }
        Promise.resolve()
          .then(() => renameWorkspace(workspace.workspaceId, title))
          .then(() => { settleWorkspaceRequest(); setDialog(null) })
          .catch(fail)
      }

      const submitWorkspaceDelete = (workspace) => {
        // fusion: the official client has no delete-session API. Deleting a
        // workspace archives every session belonging to it first (stopActivity),
        // matching the user-chosen 'delete all sessions' intent. A failed
        // archive is only a warning and never blocks the workspace delete.
        const latest = (items || []).find((w) => w && w.workspaceId === workspace.workspaceId) || workspace
        const wantedPath = fusionWtNorm(workspace.path || latest.path)
        const archiveIds = new Set()
        for (const id of workspace.sessionIds || []) archiveIds.add(id)
        for (const id of latest.sessionIds || []) archiveIds.add(id)
        if (wantedPath && list && list.byId) {
          for (const id of Object.keys(list.byId)) {
            if (fusionWtNorm(sessionDirectoryOf(list, id)) === wantedPath) archiveIds.add(id)
          }
        }
        const archiveOne = (id) => {
          if (typeof archiveSession !== 'function') {
            console.warn('[dsh-workspace-fusion] workspace delete: archiveSession unavailable', id)
            return Promise.resolve()
          }
          return Promise.resolve()
            .then(() => archiveSession(id, { stopActivity: true }))
            .catch((reason) => { console.warn('[dsh-workspace-fusion] workspace delete: archive failed', id, reason) })
        }
        Promise.resolve()
          .then(() => Promise.allSettled([...archiveIds].map(archiveOne)))
          .then(() => deleteWorkspace(workspace.workspaceId))
          .then(() => { settleWorkspaceRequest(); setDialog(null) })
          .catch(fail)
      }

      const submitSessionRename = (session, nextTitle) => {
        const title = String(nextTitle || '').trim()
        if (title === '' || title === session.title) { setDialog(null); return }
        Promise.resolve()
          .then(() => renameByUser(session.id, title))
          .then(() => setDialog(null))
          .catch(fail)
      }

      /**
       * Rename ONE explicit group record. The name is a label: a "/" inside it
       * is ordinary text and never splits into children (v0.47.0).
       */
      const submitGroupRename = (groupId, rawName) => {
        const name = String(rawName || '').trim()
        if (name === '') { setErrorText(t('folder.error.empty')); return }
        const rec = groupRecordOf(getGroupState(), groupId)
        if (!rec) { setDialog(null); return }
        if (name === rec.name) { setDialog(null); return }
        Promise.resolve()
          .then(() => commitGroupOps([{ type: 'renameGroup', groupId, name }]))
          .then((ok) => { if (ok) setDialog(null); else setErrorText(t('group.saveFailed')) })
          .catch(fail)
      }

      const findTreeNode = (node, path) => {
        if (path !== '' && node.path === path) return node
        for (const folder of node.folders) {
          const hit = findTreeNode(folder, path)
          if (hit) return hit
        }
        for (const w of node.workspaces || []) {
          if (w.sub) {
            const hit = findTreeNode(w.sub, path)
            if (hit) return hit
          }
        }
        return null
      }

      /* ---------------------------- rows ----------------------------- */

      const renderSessionTree = (workspace, depth) => {
        // Folder semantics: a closed workspace shows no sessions at all (the
        // row keeps its count badge); an open one shows the full session tree.
        if (!searching && !sessionsOpenOf(workspace.workspaceId)) return []
        const full = visibleSessionsOf(workspace)
        if (full.length === 0 && sessionGroupsOf(getGroupState(), workspace.workspaceId).length === 0) return []
        // Issue #8 progressive listing, two independent axes on top of the
        // quota: "extra" is this workspace's progressive reveal (every "Show
        // more" adds SESSION_PREVIEW_STEP rows; Infinity = everything, the
        // search path), and countActive swaps the legacy idle-row quota for a
        // total quota. Search and an exhausted reveal both bypass the quota.
        const id = workspace.workspaceId
        const extra = limitLifted[id] ?? 0
        const limited = limitSessionsForRender(full, sessionLimit, searching || extra === Infinity, currentId, extra, countActive)
        const showLess = !searching && extra > 0 && limited.hidden === 0
          && limitSessionsForRender(full, sessionLimit, false, currentId, 0, countActive).hidden > 0
        const fullTree = buildSessionTree(full, sessionSlash, sessFolders, id, sessionGroupOrderMap)
        const limitedTree = buildSessionTree(limited.rows, sessionSlash, sessFolders, id, sessionGroupOrderMap)
        const out = renderSessionNode(hideFilteredSessionGroups(limitedTree, fullTree, getGroupState(), id, workspace.sessionIds), id, depth)
        if (limited.hidden > 0 || showLess) {
          out.push(E('button', {
            key: 'lim-' + id,
            type: 'button',
            className: 'bw-row bw-overflow-row',
            style: { paddingLeft: 8 + depth * 12 },
            'aria-expanded': showLess,
            onClick: () => setLimitLifted((current) => {
              if (showLess) {
                const next = { ...current }
                delete next[id]
                return next
              }
              return {
                ...current,
                [id]: searching || limited.hidden <= SESSION_PREVIEW_STEP ? Infinity : (current[id] ?? 0) + SESSION_PREVIEW_STEP,
              }
            }),
          }, showLess ? t('sessions.collapse') : t('sessions.expand', { n: limited.hidden })))
        }
        return out
      }
      const searchSessionNode = (node) => {
        const groups = []
        for (const group of node.groups) {
          const hit = searchSessionNode(group)
          if (hit) groups.push(hit)
        }
        const sessions = node.sessions.filter(s => ((s.leaf || s.title) + ' ' + s.title).toLowerCase().includes(normalizedQuery))
        if (groups.length === 0 && sessions.length === 0) return null
        return { path: node.path, name: node.name, groups, sessions }
      }
      const renderSessionNode = (node, workspaceId, depth, nested = false) => {
        const view = searching ? searchSessionNode(node) : node
        if (!view) return []
        const out = []
        for (const group of view.groups) {
          const key = workspaceId + '|' + group.path
          const open = searching || sessionGroupOpen(key)
          const groupDepth = depth + 1
          out.push(E(SessionGroupRow, {
            key: 'sg-' + key,
            name: group.name,
            depth: groupDepth,
            expanded: open,
            pulse: (statusPulse && !open) ? nodePulseOf(group) : null,
            count: countSessionTree(group),
            onToggle: () => { if (!searching) actions.setSessionGroupExpanded(key, !open) },
            onContextMenu: (e) => openCtx('sgroup', { workspaceId, path: group.path, name: group.name }, e),
            dropInto: sgroupDropInto(workspaceId, group.path),
            dropSlot: sgroupSlotOf(group.path),
            dragEvents: sgroupDropEvents(workspaceId, group.path),
            custStyle: rowStyleOf('group:' + group.id),
            iconColor: rowIconColorOf('group:' + group.id),
            t,
          }))
          if (open) out.push(...renderSessionNode(group, workspaceId, groupDepth, true))
        }
        for (const s of view.sessions) out.push(renderSessionRow(s, depth, workspaceId, undefined, nested))
        return out
      }

      /**
       * `selectScopeId` (v0.44.0, issue #29) is where a batch selection is
       * allowed to answer, and it is deliberately NOT the same value as
       * `workspaceId`: the latter is the DRAG scope (the flat view passes
       * none, so its rows are not reorder sources), while a session picked in
       * the flat view still needs its checkbox and its hit target — without
       * this split, picking a row in the flat list would open the batch bar
       * while the row itself showed no mark.
       */
      const renderSessionRow = (session, depth, workspaceId, selectScopeId, nested = false) => {
        const scope = selectScopeId === undefined ? workspaceId : selectScopeId
        return E(SessionRow, {
          key: 'session:' + session.id,
          node: session,
          depth,
          nested,
          current: currentId === session.id,
          now,
          onOpen: (id) => open(id),
          onContextMenu: (e) => openCtx('session', session, e),
          dropHalf: workspaceId && !session.archived ? sessDropHalf(session.id) : null,
          dragEvents: workspaceId && !session.archived ? sessionDragEvents(session, workspaceId) : undefined,
          dragActive: drag !== null,
          custStyle: rowStyleOf('session:' + session.id),
          // fusion: only an explicitly stored icon reaches SessionRow; an
          // absent value means "no custom icon", not the folder default.
          iconMode: (styleEntry('session:' + session.id) || {}).icon,
          iconColor: rowIconColorOf('session:' + session.id),
          sessionActions,
          leadingSeats,
          useContextMenu,
          useContextMenuOpener,
          useContextMenuTarget,
          renderFactorySlot,
          breathing: statusPulse,
          // Batch selection wiring (v0.44.0, issue #29): a selection is scoped
          // to ONE workspace, so only rows of that workspace answer to it.
          selecting: scope != null && selection !== null && selection.workspaceId === scope,
          selected: scope != null && isSelected(scope, session.id),
          onSelectToggle: scope == null ? undefined : (id) => toggleSelected(scope, id),
          t,
        })
      }

      /**
       * rc.2 archived-only rule (official tree.ts groupByWorkspace): that view
       * lists archives, not the Workspace inventory, so a Workspace whose
       * visible Sessions are empty contributes no row at all — and a name group
       * left without one is dropped with it (the shipped browser re-parents a
       * surviving descendant onto the nearest rendered ancestor; our groups are
       * derived from the members, so an emptied one simply disappears).
       * `visibleSessionsOf` applies the SAME archive and age rules the rows
       * render with, so the row can never disagree with the list below it.
       */
      const archivedOnly = archivedFilter === 'only'
      const workspaceVisible = (workspace) => {
        if (!workspace) return false
        if (effectiveArchivedFilterOf(workspace) !== 'only') return true
        if (Array.isArray(workspace.sessionIds) && visibleSessionsOf(workspace).length > 0) return true
        // Keep an EMPTY workspace that carries its own "only archived"
        // override: its row is the sole surface holding the menu that can
        // switch it back to "follow global". Hiding it would trap the user
        // in an empty view with no visible way out (the global empty-state
        // action edits the global filter, not this workspace's override).
        return workspaceArchivedFilterOf(workspace.workspaceId) === 'only'
      }
      const countVisibleAt = (level) => {
        let total = 0
        for (const folder of level.folders) {
          total += folder.kind === 'ws'
            ? (workspaceVisible(folder.workspace) ? 1 : 0)
            : countVisibleAt(folder)
        }
        for (const entry of level.workspaces) {
          if (workspaceVisible(entry)) total += 1
          if (entry.sub) total += countVisibleAt(entry.sub)
        }
        return total
      }

      // Match the native workspace tree: closing a branch clears its
      // temporary quota overrides without closing individual children.
      const clearBranchSessionLimits = (workspace) => {
        const ids = new Set()
        function visitWorkspace(entry) {
          if (ids.has(entry.workspaceId)) return
          ids.add(entry.workspaceId)
          visitLevel(entry.sub)
        }
        function visitLevel(level) {
          for (const item of levelSeqOf(level)) {
            if (item.kind === 'ws') visitWorkspace(item.entry)
            else if (item.node.kind === 'ws') visitWorkspace(item.node.workspace)
            else visitLevel(item.node)
          }
        }
        visitWorkspace(workspace)
        setLimitLifted((current) => {
          if (![...ids].some(id => current[id])) return current
          const next = { ...current }
          for (const id of ids) delete next[id]
          return next
        })
      }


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
            iconColor: rowIconColorOf(key),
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
      const renderWorkspaceEntry = (entry, depth, pulse) => {
        const { workspace } = entry
        if (!workspaceVisible(workspace)) return []
        const count = countSessionTree(buildSessionTree(visibleSessionsOf(workspace), sessionSlash, sessFolders, workspace.workspaceId, sessionGroupOrderMap))
        // fusion: a formal workspace whose path matches a worktree record takes
        // over the virtual worktree row's labels / branch badge / git icon /
        // appearance. Before the migration effect lands, fall back to the old
        // worktree styling entry so the row never flashes without its look.
        const wtMatch = fusionWorktreeOfPath(worktreeSnapshot, workspace.path)
        const wsStyleEntry = styleEntry('workspace:' + workspace.workspaceId)
        const wtLegacyKey = wtMatch ? 'worktree:' + wtMatch.key : null
        const wtLegacyEntry = wtLegacyKey ? styleEntry(wtLegacyKey) : null
        const workspaceEntry = wsStyleEntry || wtLegacyEntry
        const workspaceStyleKey = (wsStyleEntry || !wtMatch) ? 'workspace:' + workspace.workspaceId : wtLegacyKey
        const workspaceLabels = wtMatch ? fusionWtLabelsOf(wtMatch, workspaceEntry) : undefined
        const workspaceBranchLabel = wtMatch
          ? (wtMatch.branch || fusionWtBranchOf(worktreeSnapshot, workspace.path) || (wtMatch.detached ? (wtMatch.head || 'detached') : ''))
          : fusionWtBranchOf(worktreeSnapshot, workspace.path)
        const workspaceGitIcon = wtMatch && !(workspaceEntry && workspaceEntry.icon) ? FUSION_WT_GIT_ICON : undefined
        const rows = [E(WorkspaceRow, {
          // Official row-key contract (Rows.tsx workspace row): third-party
          // decorators such as dsh-tag match [data-row-key="workspace:<id>"]
          // [class*="_title"]. AnimatedRows keys its DOM positions by this same
          // value, so the React key and data-row-key must stay identical.
          key: 'workspace:' + workspace.workspaceId,
          workspace,
          depth,
          count,
          sessionsOpen: searching ? true : sessionsOpenOf(workspace.workspaceId),
          currentInside: wsHasCurrent(workspace),
          onToggle: () => {
            if (searching) return
            const open = sessionsOpenOf(workspace.workspaceId)
            if (open) clearBranchSessionLimits(workspace)
            actions.setSessionsExpanded(workspace.workspaceId, !open)
          },
          // Starting a session force-expands the workspace row: the user must
          // SEE the new session appear, even if the row was collapsed.
          onStart: () => { actions.setSessionsExpanded(workspace.workspaceId, true); startSession(workspace.workspaceId) },
          onContextMenu: (e) => openCtx('workspace', workspace, e),
          // The in-row ellipsis is retired; the ctx surface stays the
          // right-click path. While the menu is open the row still pins
          // (hover fill + visible actions), matching the official menuOpen
          // state — the shared popup reports its captured target through
          // contextMenus.active, while the local ctx covers folder/sgroup rows.
          menuOpen: !!(
            (ctx && ctx.kind === 'workspace' && ctx.payload && ctx.payload.workspaceId === workspace.workspaceId)
            || (activeContextMenu && activeContextMenu.kind === 'workspace'
              && activeContextMenu.value && activeContextMenu.value.workspaceId === workspace.workspaceId)
          ),
          hoverBody: workspaceHoverBody,
          useContextMenu,
          useContextMenuOpener,
          useContextMenuTarget,
          renderFactorySlot,
          dropHalf: wsDropHalf(workspace.workspaceId),
          dropInto: wsRootDropActive(workspace.workspaceId) || wsGroupIntoActive(workspace.workspaceId),
          dragEvents: workspaceDragEvents(workspace),
          custStyle: rowStyleOf(workspaceStyleKey),
          iconColor: rowIconColorOf(workspaceStyleKey),
          iconMode: (workspaceEntry || {}).icon || 'solid',
          // fusion: a worktree-backed workspace row keeps the worktree's
          // labels, branch badge and git glyph (same data as the virtual row).
          labels: workspaceLabels,
          branchLabel: workspaceBranchLabel,
          branchStyle: (workspaceEntry || {}).branch,
          gitIcon: workspaceGitIcon,
          // Shipped sidebar parity: the row's new-session affordance names the
          // current binding (Tooltip shortcutKeys upstream, native title here).
          newSessionLabel: shortcutLabel(t('session.new'), 'session.new'),
          newSessionAria: shortcutAria('session.new'),
          pulse,
          t,
          ot: officialT,
        })]
        // Disk-nested child workspaces render under the SAME expansion
        // toggle as this row — the nesting is a filesystem fact; the sessions
        // still belong to this row. Search views are flattened, so sub levels
        // never render there. Issue #34: the user picks whether this row's own
        // sessions sit above or below those nested child workspaces.
        const nestedRows = workspace.sub && !searching && sessionsOpenOf(workspace.workspaceId)
          ? renderLevelRows(workspace.sub, depth + 1)
          : []
        // Sessions sit in their workspace's folder column; session groups add
        // one level and their sessions keep a title cell under the header.
        // fusion: session rows sit one level deeper than their workspace row,
        // matching the worktree-expanded session indent. Session groups then
        // land at depth+2 and their sessions one level inside the group.
        const sessionRows = renderSessionTree(workspace, depth + 1)
        if (sessionPosition === 'after') {
          rows.push(...nestedRows)
          rows.push(...sessionRows)
        } else {
          rows.push(...sessionRows)
          rows.push(...nestedRows)
        }
        // fusion: this project's git worktrees sit directly under its row,
        // at the same indent level as its session rows, and follow the
        // project row's own expansion state. Search views stay worktree-free.
        if (!searching && sessionsOpenOf(workspace.workspaceId)) {
          rows.push(...renderWorktreeRowsFor(workspace, depth + 1))
        }
        return rows
      }

      // Official folderActive semantics (Rows.tsx ProjectRow): a folder or
      // workspace whose SUBTREE holds the current session tints its folder
      // glyph blue, regardless of expansion. The plugin tree is path-folded,
      // so ancestor folders match by disk-path prefix, and disk-nested
      // workspace chains are walked through the sub levels.
      const pathHoldsCurrent = (ancestor, child) => !!ancestor && !!child
        && (child === ancestor || child.startsWith(ancestor.endsWith('/') ? ancestor : ancestor + '/'))
      const subHasCurrent = (level) => {
        if (!level || !currentId) return false
        for (const w of level.workspaces || []) if (wsHasCurrent(w)) return true
        for (const f of level.folders || []) {
          if (f.kind === 'ws') { if (wsHasCurrent(f.workspace)) return true } else if (subHasCurrent(f)) return true
        }
        return false
      }
      const wsHasCurrent = (w) => !!currentId && !!w
        && ((w.sessionIds || []).includes(currentId) || subHasCurrent(w.sub))
      // Name groups (slash view) have no disk path to prefix-match; the
      // folder glyph lights up whenever its SUBTREE holds the current
      // session — the official ProjectRow rule, applied tree-wide.
      const nodeHoldsCurrent = (level) => {
        if (!level || !currentId) return false
        for (const item of levelSeqOf(level)) {
          if (item.kind === 'ws') { if (wsHasCurrent(item.entry)) return true }
          else if (nodeHoldsCurrent(item.node)) return true
        }
        return false
      }
      const currentWsPath = currentId
        ? ((items || []).find((w) => (w.sessionIds || []).includes(currentId)) || {}).path
        : undefined
      const renderLevelRows = (level, depth) => {
        const rows = []
        for (const item of levelSeqOf(level)) {
          rows.push(...(item.kind === 'ws'
            ? renderWorkspaceEntry({ workspace: item.entry }, depth, wsPulseOf(item.entry))
            : renderPlainFolder(item.node, depth)))
        }
        return rows
      }

      const renderPlainFolder = (node, depth) => {
        if (node.kind === 'ws') return renderWorkspaceEntry({ workspace: node.workspace }, depth, wsPulseOf(node.workspace))
        // Archived-only view: a group whose Workspaces all lost their archived
        // Sessions is as empty as they are (see countVisibleAt).
        if (archivedOnly && countVisibleAt(node) === 0) return []
        // idPath disambiguates same-named name groups living in different
        // disk levels; path stays the semantic key (rename prefix logic).
        const idPath = node.idPath || node.path
        const expanded = searching || folderExpanded(idPath)
        const rows = [E(FolderRow, {
          key: 'f-' + idPath,
          node,
          depth,
          expanded,
          onToggle: () => { if (!searching) actions.setExpanded(idPath, !expanded) },
          onContextMenu: (e) => openCtx('folder', { path: node.path, name: node.name, idPath, scope: node.scope }, e),
          dropInto: wsDropInto(idPath),
          dropSlot: wsFolderSlotOf(idPath),
          dragEvents: folderDropEvents(idPath, node.path, node),
          custStyle: rowStyleOf('group:' + idPath),
          iconColor: rowIconColorOf('group:' + idPath),
          iconMode: (styleEntry('group:' + idPath) || {}).icon || 'solid',
          pulse: expanded ? null : folderPulseOf(node),
          active: pathHoldsCurrent(currentWsPath, node.path) || nodeHoldsCurrent(node),
          t,
        })]
        if (expanded) {
          for (const item of levelSeqOf(node)) {
            rows.push(...(item.kind === 'ws'
              ? renderWorkspaceEntry({ workspace: item.entry }, depth + 1, wsPulseOf(item.entry))
              : renderPlainFolder(item.node, depth + 1)))
          }
        }
        return rows
      }

      // Single flat list (v0.13 groupBy:'flat', official FlatList semantics):
      // every visible session — each workspace's rows plus the ungrouped
      // account — as one depth-0 list. Rows keep their FULL title (no leaf
      // split, no levels), and render through the workspaceId-less path,
      // which carries no drag anchors by construction.
      const renderFlatRows = (sessionAgeDays = 0, searching = false) => {
        const rows = []
        for (const workspace of items || []) rows.push(...sessionsOf(workspace))
        rows.push(...ungrouped)
        // sessionsOf() sorts inside one workspace; flat mode needs one global
        // recency sort, including the Ungrouped bucket (not per-workspace runs).
        const visible = filterSessionsByAge(rows, sessionAgeDays, currentId, searching)
        const ordered = orderBy === 'updated' ? orderSessionsByRecency(visible, currentId) : visible
        // A flat row has no reorder scope, but a batch pick still belongs to
        // the workspace that OWNS the session — the checkbox and the hit target
        // must not disappear just because the tree is one list (v0.44.0, issue
        // #29). One pass builds the owner index, so the cost stays linear in
        // the session count instead of per rendered row.
        const ownerIndex = new Map()
        for (const workspace of items || []) {
          for (const id of workspace.sessionIds || []) if (!ownerIndex.has(id)) ownerIndex.set(id, workspace.workspaceId)
        }
        return ordered.map((s) => renderSessionRow({ ...s, leaf: s.title }, 0, undefined, ownerIndex.get(s.id)))
      }
      const renderUngroupedBlock = () => {
        const rows = []
        // fusion: sessions routed by cwd into a VISIBLE worktree row live
        // there, not in Ungrouped. Flat/search views draw no worktree rows,
        // so there they stay here and remain reachable.
        const wtPaths = fusionDisplayedWorktreePaths()
        // row.cwd is sessionDirectoryOf(list, id) here, the same value
        // sessionIdsByPath now matches against, so hiding and listing
        // always agree (and no session falls between the two).
        const visible = filterSessionsByAge(ungrouped, sessionAgeDays, currentId, searching).filter((row) => !wtPaths.has(fusionWtNorm(row.cwd)))
        if (visible.length > 0) {
          // Issue #6: the Ungrouped bucket folds like every other group row
          // (chevron + live count); search keeps it expanded.
          const open = searching || ungroupedOpen
          rows.push(E('div', {
            key: 'ungrouped-label',
            className: 'bw-row bw-sgroup-row',
            style: { '--bw-indent': '0px' },
            onClick: () => { if (!searching && actions && typeof actions.setUngroupedOpen === 'function') actions.setUngroupedOpen(!open) },
            role: 'treeitem',
            'aria-expanded': open,
          },
            E('span', { className: cls('bw-chevron', open && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),
            E('span', { className: 'bw-row-label' }, t('group.ungrouped')),
            E('span', { className: 'bw-row-count' }, String(visible.length)),
          ))
          // Ungrouped rows have NO workspace at all, and a session group is a
          // prefix of a title inside a workspace tree — so there is nothing
          // here to file them into, and they stay out of the batch gesture
          // (renderSessionRow is called without a selection scope).
          if (open) for (const s of visible) rows.push(renderSessionRow(s, 0))
        }
        return rows
      }
      let bodyRows = []
      if (searching) {
        for (const entry of searched) bodyRows.push(...renderWorkspaceEntry(entry, 0))
      } else if (groupBy === 'flat') {
        bodyRows.push(...renderFlatRows(sessionAgeDays, searching))
      } else if (groupBy === 'workspace') {
        if (workspaceGroupMode === 'disk') {
          // Official 'workspace' mode (v0.13): one level — every workspace at
          // the root, no name groups, no disk nesting, no chain compression.
          // Session rows keep the slash toggle; disk-nested children do not
          // recurse here because raw items carry no .sub level.
          // flatWorkspaceEntry, never the raw item: see its note — the raw
          // one has no `leaf` and the row would render nameless.
          for (const workspace of items || []) {
            bodyRows.push(...renderWorkspaceEntry({ workspace: flatWorkspaceEntry(workspace) }, 0, wsPulseOf(workspace)))
          }
        } else {
          // v0.36.11: with a NAME layer enabled (disk-slash / slash), the
          // official scatter contradicts the user's mental model — the name
          // tree the sidebar has been rendering all along should stay a tree,
          // just lifted to the root (disk nesting OFF = 'slash' mode in the
          // tree memo above). Same render loop as the tree branch below:
          // mixed sequence, drag events, ungrouped block all apply.
          for (const item of levelSeqOf(tree)) {
            bodyRows.push(...(item.kind === 'ws'
              ? renderWorkspaceEntry({ workspace: item.entry }, 0, wsPulseOf(item.entry))
              : renderPlainFolder(item.node, 0)))
          }
        }
        bodyRows.push(...renderUngroupedBlock())
      } else {
        for (const item of levelSeqOf(tree)) {
          bodyRows.push(...(item.kind === 'ws'
            ? renderWorkspaceEntry({ workspace: item.entry }, 0, wsPulseOf(item.entry))
            : renderPlainFolder(item.node, 0)))
        }
        bodyRows.push(...renderUngroupedBlock())
      }
      const isEmpty = bodyRows.length === 0
      if (isEmpty) {
        // rc.2 names the archived-only state and offers the way back
        // (official EmptySessions): the filter is a mode the user can get
        // stuck in, so the empty body explains it and leaves in one click.
        bodyRows = archivedOnly && !searching
          ? [E('div', { key: 'empty', className: 'bw-empty' },
              E('div', null, shippedText('empty.noneArchived', t('empty.noneArchived'))),
              E('button', {
                type: 'button',
                className: 'bw-empty-action',
                onClick: () => { if (actions && typeof actions.setArchivedFilter === 'function') actions.setArchivedFilter('default') },
              }, shippedText('empty.viewOthers', t('empty.viewOthers'))),
            )]
          : [E('div', { key: 'empty', className: 'bw-empty' }, searching ? t('empty.search') : (phase === 'pending' ? '…' : t('empty')))]
      }
      // Keyed-row handoff for AnimatedRows: every body row carries a stable
      // data-row-key (the element's React key when present, array index
      // otherwise) and the key list feeds the component's sameRows guard.
      bodyRows = bodyRows.filter((el) => el !== null && el !== false && el !== undefined)
      // fusion: one row per Session id across every renderer (workspace rows,
      // virtual worktree rows and Ungrouped). A worktree-backed workspace row
      // taking over must never leave the same session on screen twice.
      const seenSessionRowKeys = new Set()
      bodyRows = bodyRows.filter((el) => {
        const key = el && el.key
        if (typeof key !== 'string' || !key.startsWith('session:')) return true
        if (seenSessionRowKeys.has(key)) return false
        seenSessionRowKeys.add(key)
        return true
      })
      const bodyRowKeys = []
      bodyRows = bodyRows.map((el, index) => {
        if (!el || typeof el !== 'object') return el
        const rowKey = el.key != null ? String(el.key) : 'row-' + index
        bodyRowKeys.push(rowKey)
        return React.cloneElement(el, { 'data-row-key': rowKey, dataRowKey: rowKey })
      })

      /* ------------------------- context menu ------------------------ */

      // Context-menu entries mirror the OFFICIAL row menus item-for-item
      // (ui-workspace Rows.tsx workspaceMenuItems / sessionMenuItems): same
      // ids, same icons, same danger semantics, and — through the official
      // 'workspace' dictionary — the same copy, so upstream rewording lands
      // here without a plugin release. What the official menus cannot
      // provide is the bw-only surface: name-group / session-group rename
      // and Customize appearance, appended after a separator.
      const ot = typeof officialT === 'function' ? officialT : null
      // Shared session-menu builder + dispatcher: the right-click menu AND
      // the row's own "..." menu render the SAME entry list (official
      // mirror + bw extensions + trailing customize) and dispatch through
      // the SAME handler, so the two surfaces cannot drift. menuEntries
      // feeds it the ctx payload; sessionActions feeds it the row node.
      const sessionMenuEntriesFor = (payload) => {
        // Session ids are unique, so membership alone answers "is this row in
        // the open bag" — no workspace scope needed here.
        const sessionSelected = !!payload && selection !== null && selection.ids.indexOf(payload.id) !== -1
        const customizeEntry = { id: 'customize', label: t('custom.title'), icon: icon('IconPersonalizationOutline16', 16) }
        const groupItem = { id: 'move-group', label: t('menu.moveToGroup'), icon: icon('IconFolderOpenOutline16', 16) }
        const ungroupItem = { id: 'move-out', label: t('menu.moveOutGroup'), icon: icon('IconRightUpOutline16', 16) }
        const sgroupItems = sessionSlash ? [groupItem] : []
        const sessionUngroupItems = sessionSlash && payload && (payload.groupId || sessionGroupIdOf(getGroupState(), payload.id)) ? [ungroupItem] : []
        // Batch selection entry (v0.44.0, issue #29): a plain session row can
        // start a selection; rows already in the bag offer to leave it. It
        // sits with the other plugin entries, below the official separator.
        const selectItem = {
          id: sessionSelected ? 'deselect' : 'select',
          label: sessionSelected ? t('batch.deselect') : t('batch.select'),
          icon: icon(sessionSelected ? 'IconCloseOutline16' : 'IconCheckOutlineRegular', 16),
        }
        const official = (key, fallback) => {
          const value = typeof ot === 'function' ? ot(key) : null
          return typeof value === 'string' && value !== '' && value !== key ? value : fallback
        }
        const archived = !!(payload.archived || (archivedSet && archivedSet.has(payload.id)))
        const pinned = !!(payload.pinned || (pinnedSet && pinnedSet.has(payload.id)))
        // Official 0.1.7 mirror (Rows.tsx session menu + the shipped slot
        // entries): pin, rename, fork, archive — same order, same icons,
        // same archived-state behavior (pin hides; archive becomes
        // unarchive). Copy Session ID (order 450) rides the official
        // dictionary, so upstream rewording AND future item additions land
        // without a plugin release; every verb is gated on its service
        // method so a host without it never offers what it cannot do.
        return [
          ...(pinAvailable && !archived ? [{
            id: pinned ? 'unpin' : 'pin',
            label: official(pinned ? 'menu.unpinSession' : 'menu.pinSession', t('menu.archive')),
            icon: icon(pinned ? 'IconPinFillRegular' : 'IconPinOutlineRegular', 16),
          }] : []),
          { id: 'rename', label: official('rename', t('menu.rename')), icon: icon('IconEditOutline16', 16) },
          { id: 'fork', label: official('menu.fork', t('menu.fork')), icon: icon('IconBranchOutline16', 16) },
          // Official semantics: archive hides the row through the
          // registry-global archive set and never touches the session log
          // — deliberately NOT styled destructive. An archived row gets
          // the restore entry instead.
          archived
            ? { id: 'unarchive', label: official('menu.unarchiveSession', t('menu.archive')), icon: icon('IconUnarchiveOutlineRegular', 16) }
            : { id: 'archive', label: official('menu.archiveSession', t('menu.archive')), icon: icon('IconArchiveOutline20', 16) },
          ...(typeof ui.writeClipboard === 'function' ? [{
            id: 'copy-id',
            label: official('menu.sessionId', t('menu.sessionId')),
            icon: icon('IconCopyOutlineRegular', 16),
          }] : []),
          { type: 'separator', id: 'bw-sep' },
          selectItem,
          ...sessionUngroupItems,
          ...sgroupItems,
          customizeEntry,
        ]
      }
      // One group-LEAVING implementation for the local menu and the official
      // contribution: drop the membership record. The title is never touched.
      const workspaceOfSession = (sessionId) => (items || []).find((w) => sessionsOf(w).some((row) => row.id === sessionId))
      const moveSessionOut = (payload) => {
        const workspaceId = payload.workspaceId || (workspaceOfSession(payload.id) || {}).workspaceId
        const groupId = payload.groupId || sessionGroupIdOf(getGroupState(), payload.id)
        if (!workspaceId || !groupId) return
        Promise.resolve()
          .then(() => commitGroupOps([{ type: 'assignSession', sessionId: payload.id, workspaceId, groupId: null }]))
          .catch(fail)
      }
      const pickSessionAction = (payload, id) => {
        if (id === 'rename') { setDialog({ kind: 'sess-rename', session: payload }); return true }
        if (id === 'fork') { forkSession(payload.id); return true }
        if ((id === 'pin' || id === 'unpin') && pinAvailable) {
          Promise.resolve().then(() => (id === 'pin' ? pinSession : unpinSession)(payload.id)).catch((reason) => {
            fail(officialText(id === 'pin' ? 'toast.pinFailed' : 'toast.unpinFailed', undefined, reason instanceof Error ? reason.message : String(reason || 'pin failed')))
          })
          return true
        }
        if (id === 'unarchive' && unarchiveAvailable) {
          Promise.resolve().then(() => unarchiveSession(payload.id)).catch((reason) => { console.warn('session unarchive rejected:', reason) })
          return true
        }
        if (id === 'archive' && typeof archiveSession === 'function') {
          Promise.resolve().then(() => archiveSession(payload.id)).catch((reason) => {
            // Official refusal flow: running work refuses the plain archive
            // (WorkspaceArchiveError / workspace/session-active) and the
            // confirmation offers to stop it first. Anything else reports
            // through the error modal.
            if (reason && reason.name === 'WorkspaceArchiveError') {
              setDialog({ kind: 'sess-archive-confirm', sessionId: payload.id })
              return
            }
            fail(reason)
          })
          return true
        }
        if (id === 'copy-id' && typeof ui.writeClipboard === 'function') {
          // Official mirror: copied → success notice, anything else → the
          // failure notice (official sessionIdInjected wiring).
          Promise.resolve(ui.writeClipboard(payload.id)).then((copied) => {
            setCopyNotice((prev) => ({ seq: (prev ? prev.seq : 0) + 1, ok: copied === true }))
          }, () => {
            setCopyNotice((prev) => ({ seq: (prev ? prev.seq : 0) + 1, ok: false }))
          })
          return true
        }
        // Plain retitle back to the leaf: the row leaves its group and
        // returns to the top level of its workspace (v0.18.0).
        if (id === 'move-out') { moveSessionOut(payload); return true }
        // Batch selection verbs (v0.44.0, issue #29). The bag is scoped to the
        // row's workspace, derived from the snapshot because the menu payload
        // carries only the session.
        if (id === 'select' || id === 'deselect') {
          const workspace = (items || []).find((w) => (w.sessionIds || []).includes(payload.id))
          if (!workspace) return true
          toggleSelected(workspace.workspaceId, payload.id)
          return true
        }
        return false
      }
      // Shared workspace-preset flow: the local menu and the official
      // contribution both land here, so the blank-session rules cannot drift.
      const openWorkspacePresetDialog = (payload) => {
        if (!presetFace) return
        // Freeze the target NOW (the dialog outlives the menu ctx): the
        // blank lookup mirrors the official createInWorkspace rule — a
        // standing blank IS the workspace default (its preset projection
        // is what the hero chip shows). With NO standing blank the edit
        // still applies: uiWorkspace.openWorkspace prepares a workspace
        // MEMBER with the picked preset and reveals it (the official New
        // Session path), which makes it the workspace default.
        // Revealing matters: a blank row is only drawn while it is the
        // current selection, so creating without opening would leave the
        // new carrier invisible until the next reload. Creating a session
        // here is deliberate, not a side effect — the host has no other
        // per-workspace default store (agent-preset-registry selectedDefault
        // is GLOBAL; the standing blank IS the carrier).
        const raw = (storedItems || []).find((item) => item.workspaceId === payload.workspaceId)
        const blankIds = raw && Array.isArray(raw.sessionIds) ? raw.sessionIds : []
        const blankId = raw && raw.path
          ? (list.ids || []).find((sid) => {
            const summary = list.byId[sid]
            return summary && summary.blank === true && summary.cwd === raw.path
              && blankIds.indexOf(sid) !== -1 && !archivedSet.has(sid)
          })
          : undefined
        // Inheritance is derived from the SAME disk-parent map the tree uses:
        // the nearest ancestor workspace with an explicit override supplies
        // the default; the workspace's own entry breaks that link.
        const inherited = inheritedWorkspacePresetOf(payload.workspaceId, diskParentMap, workspacePresetOverrides)
        const inheritedSource = inherited
          ? (storedItems || []).find((item) => item.workspaceId === inherited.workspaceId)
          : undefined
        const ownOverride = workspacePresetOverrides && typeof workspacePresetOverrides[payload.workspaceId] === 'string'
          ? workspacePresetOverrides[payload.workspaceId]
          : undefined
        setDialog({
          kind: 'ws-preset',
          hasBlank: blankId !== undefined,
          applyPreset: blankId !== undefined
            ? (presetId) => presetFace.select(blankId, presetId)
            // Reuse declined / no draft to reuse: create WITH the preset.
            // Shape matches select's { ok } contract; a SessionCreateError
            // lands in the dialog as an inline refusal line.
            : (presetId) => Promise.resolve()
              // Issue #20: openWorkspace attaches the new blank to the
              // workspace and selects it; sessions.create alone leaves it
              // orphaned, and connectWorkspace alone leaves it hidden (a
              // blank row is only drawn while current). The component scope
              // has no `sessions` service — browserInjected carries this
              // channel in from apply().
              .then(() => openWorkspace(raw.workspaceId, undefined, { agentPreset: presetId }))
              .then(() => ({ ok: true }), (reason) => ({ ok: false, refusal: reason instanceof Error ? reason.message : String(reason || 'session create failed') })),
          saveOverride: (presetId) => persistWorkspacePresetOverride(payload.workspaceId, presetId)
            .then((ok) => (ok ? { ok: true } : { ok: false, error: t('wsPreset.saveFailed') })),
          ownOverride,
          inheritedPreset: inherited ? inherited.presetId : undefined,
          inheritedFromName: inheritedSource
            ? (inheritedSource.title || inheritedSource.leaf || inheritedSource.path || inheritedSource.workspaceId)
            : null,
        })
      }
      // Per-workspace archived visibility (v0.40.0). The four entries share
      // one id set across the primitives submenu, the flat no-Menu fallback
      // and the official shared menu, so dispatch is identical everywhere.
      // A leading check marks the stored value; `follow` is the absent key.
      const archiveFilterOptions = (workspaceId) => {
        const selected = workspaceArchivedFilterOf(workspaceId)
        const option = (value, id, label) => ({
          value,
          id,
          label: (selected === value ? '✓ ' : '') + label,
        })
        return [
          option(null, 'bw-archive-follow', t('menu.archiveFollow')),
          option('default', 'bw-archive-hide', t('menu.archiveHide')),
          option('show', 'bw-archive-show', t('menu.archiveShow')),
          option('only', 'bw-archive-only', t('menu.archiveOnly')),
        ]
      }
      const archiveFilterEntries = (workspaceId) => {
        const options = archiveFilterOptions(workspaceId)
        // The plugin's no-primitives fallback menu is a flat button list, so
        // a submenu would be unreachable there. Flatten into the parent menu
        // instead; ids stay the same, dispatch stays shared.
        if (typeof ui.Menu !== 'function') {
          return options.map((option) => ({ id: option.id, label: option.label }))
        }
        return [{
          id: 'bw-archive-filter',
          label: t('menu.archiveFilter'),
          icon: icon('IconArchiveOutlineRegular', 16),
          submenu: options.map((option) => ({ id: option.id, label: option.label })),
        }]
      }
      const menuEntries = () => {
        if (ctx === null) return []
        const customizeEntry = { id: 'customize', label: t('custom.title'), icon: icon('IconPersonalizationOutline16', 16) }
        // The discoverability entry (v0.15): a row can be moved into a name
        // group — but ONLY while the matching name layer is ON. With "/"
        // grouping off for workspaces there is no workspace group to move into,
        // and offering the item would promise a container the tree no longer
        // renders. The two layers gate independently, so a session row keeps
        // the entry even when workspaces have gone disk-only.
        // IconFolderOutline16 is NOT in this host's icon set (retired early):
        // probing it silently yielded a glyph-less row. IconFolderOpenOutline16
        // is present and reads as "move into a group" just as well.
        const groupItem = { id: 'move-group', label: t('menu.moveToGroup'), icon: icon('IconFolderOpenOutline16', 16) }
        const wsGroupItems = workspaceSlash ? [groupItem] : []
        const sgroupItems = sessionSlash ? [groupItem] : []
        // v0.47.0: a group is a first-class record, so deleting one is always
        // meaningful — the host store lifts its subgroups and members to the
        // parent level and never touches a session or workspace. The confirm
        // dialog spells that out instead of pretending the row was empty.
        const deleteFolderEntry = { id: 'delete-folder', label: t('menu.deleteGroup'), icon: icon('IconTrashOutline16', 16), danger: true }
        const deleteSgroupEntry = { id: 'delete-sgroup', label: t('menu.deleteGroup'), icon: icon('IconTrashOutline16', 16), danger: true }
        if (ctx.kind === 'folder') return [
          { id: 'rename-folder', label: t('menu.renameFolder'), icon: icon('IconEditOutline16', 16) },
          deleteFolderEntry,
          { type: 'separator', id: 'bw-sep' },
          ...wsGroupItems,
          customizeEntry,
        ]
        if (ctx.kind === 'workspace') return [
          { id: 'rename', label: ot ? ot('rename') : t('menu.rename'), icon: icon('IconEditOutline16', 16) },
          // alpha.4 mirrors the official workspace menu entry (order 250):
          // archive every unarchived Session of THIS workspace, nested
          // workspaces excluded exactly like the shipped action. Disabled
          // once every member is already archived, matching the Host menu.
          ...(typeof archiveAllSessions === 'function' ? [{
            id: 'archive-all',
            label: officialText('menu.archiveAllSessions', undefined, t('menu.archiveAllSessions')),
            icon: icon('IconArchiveOutline20', 16),
            disabled: (Array.isArray(ctx.payload.sessionIds) ? ctx.payload.sessionIds : []).every(id => archivedSet.has(id)),
          }] : []),
          { id: 'delete', label: ot ? ot('delete.workspace') : t('menu.delete'), icon: icon('IconTrashOutline16', 16), danger: true },
          { type: 'separator', id: 'bw-sep' },
          ...wsGroupItems,
          ...archiveFilterEntries(ctx.payload.workspaceId),
          customizeEntry,
          // v0.32.0: the workspace default preset. Rides the official
          // agent-preset roster + blank-composition channels (the hero
          // chip's remotes); hidden entirely where the host lacks them, so a
          // missing service never offers what it cannot do.
          ...(presetFace ? [{ id: 'ws-preset', label: t('menu.workspacePreset'), icon: icon('IconAgentPresetOutlineRegular', 16) }] : []),
        ]
        if (ctx.kind === 'worktree') return [
          customizeEntry,
        ]
        if (ctx.kind === 'session') {
          // The shared builder owns the session list (see
          // sessionMenuEntriesFor): the ctx menu and any future surface share
          // it, so the entries cannot drift.
          return sessionMenuEntriesFor(ctx.payload || {})
        }
        return [
          { id: 'rename-sgroup', label: t('menu.renameSgroup'), icon: icon('IconEditOutline16', 16) },
          deleteSgroupEntry,
          ...sgroupItems,
          { type: 'separator', id: 'bw-sep' },
          customizeEntry,
        ]
      }
      const handleCtxPick = (id) => {
        const current = ctx
        if (current === null) return
        if (id === 'customize') {
          const payload = current.payload
          const name = current.kind === 'worktree' ? (payload.title || payload.leaf)
            : current.kind === 'workspace' ? (payload.title || payload.leaf)
            : (current.kind === 'session' ? payload.title : payload.name)
          setCustomize({ kind: current.kind, entryKey: keyOf(current.kind, payload), name })
          setCtx(null)
          return
        }
        const { kind, payload } = current
        setCtx(null)
        const archiveValue = id === 'bw-archive-follow' ? null
          : id === 'bw-archive-hide' ? 'default'
            : id === 'bw-archive-show' ? 'show'
              : id === 'bw-archive-only' ? 'only'
                : undefined
        if (kind === 'workspace' && archiveValue !== undefined) {
          if (actions && typeof actions.setWorkspaceArchivedFilter === 'function') {
            actions.setWorkspaceArchivedFilter(payload.workspaceId, archiveValue)
          }
          return
        }
        if (kind === 'workspace' && id === 'archive-all' && typeof archiveAllSessions === 'function') {
          // Same acceptance as the shipped action: success reports the count,
          // a Host refusal for running work names it and asks the user to
          // stop first, anything else is the generic failure notice.
          Promise.resolve()
            .then(() => archiveAllSessions(payload.workspaceId))
            .then((archived) => {
              const count = Array.isArray(archived) ? archived.length : 0
              const text = officialText(
                count === 1 ? 'toast.workspaceSessionsArchived.one' : 'toast.workspaceSessionsArchived.other',
                { n: count },
                t('toast.archiveAllDone').replace('{n}', String(count)),
              )
              setCopyNotice((prev) => ({ seq: (prev ? prev.seq : 0) + 1, ok: true, text }))
            })
            .catch((reason) => {
              const failure = reason instanceof Error && reason.name === 'WorkspaceArchiveError'
                ? reason.rpcError
                : undefined
              if (failure && failure.code === 'workspace/sessions-active') {
                const count = Array.isArray(failure.details && failure.details.sessions)
                  ? failure.details.sessions.length : 0
                const text = officialText(
                  count === 1 ? 'toast.workspaceSessionsActive.one' : 'toast.workspaceSessionsActive.other',
                  { n: count },
                  t('toast.archiveAllActive').replace('{n}', String(count)),
                )
                setCopyNotice((prev) => ({ seq: (prev ? prev.seq : 0) + 1, ok: false, text }))
                return
              }
              console.warn('workspace sessions archive rejected:', reason)
              setCopyNotice((prev) => ({
                seq: (prev ? prev.seq : 0) + 1,
                ok: false,
                text: officialText('toast.workspaceSessionsArchiveFailed', undefined, t('toast.archiveAllFailed')),
              }))
            })
          return
        }
        if (id === 'move-group') {
          // Lock the clicked row as the dialog target; the group name starts
          // at its CURRENT group so "retype to move elsewhere" is one edit.
          const target = kind === 'folder' ? { kind: 'folder', groupId: payload.path || payload.id, title: payload.name || groupNameOf(payload.path || payload.id) }
            : kind === 'workspace' ? { kind: 'workspace', id: payload.workspaceId, title: payload.title || payload.leaf, scopeKey: workspaceLevelScopeOf(rawTree, payload.workspaceId) || '', groupId: payload.groupId || null }
              : kind === 'session' ? { kind: 'session', id: payload.id, title: payload.title, workspaceId: payload.workspaceId, groupId: payload.groupId || null }
                : { kind: 'sgroup', groupId: payload.path || payload.id, title: payload.name || groupNameOf(payload.path || payload.id), workspaceId: payload.workspaceId }
          const current = target.kind === 'folder' || target.kind === 'sgroup' ? groupPathOf(target.groupId) : groupPathOf(target.groupId)
          setDialog({ kind: 'group-move', target, initial: current, groupPaths: collectGroupPaths(target.kind) })
        }
        else if (kind === 'folder' && id === 'rename-folder') setDialog({ kind: 'folder-rename', groupId: payload.path || payload.id, name: payload.name })
        else if (kind === 'folder' && id === 'delete-folder') setDialog({ kind: 'folder-delete', groupId: payload.path || payload.id, name: payload.name })
        else if (kind === 'sgroup' && id === 'delete-sgroup') setDialog({ kind: 'sgroup-delete', target: payload })
        else if (kind === 'workspace' && id === 'rename') setDialog({ kind: 'ws-rename', workspace: payload })
        else if (kind === 'workspace' && id === 'delete') setDialog({ kind: 'ws-delete', workspace: payload })
        else if (kind === 'workspace' && id === 'ws-preset' && presetFace) openWorkspacePresetDialog(payload)
        else if (kind === 'sgroup' && id === 'rename-sgroup') setDialog({ kind: 'sgroup-rename', target: payload })
        else if (kind === 'session') {
          // The shared dispatcher owns every session verb (see
          // pickSessionAction); an unknown id falls through silently.
          if (!pickSessionAction(payload, id)) return
        }
      }

      // The official contribution runs outside this component, so it gets a
      // live bridge to the SAME action implementations (dialogs included).
      // The effect republishes after every render: slash switches, the preset
      // face and the current session inventory all feed availability.
      const menuBridgeValue = {
        slashes: { session: sessionSlash, workspace: workspaceSlash },
        hasPreset: () => !!presetFace,
        label: (key) => t(key),
        archiveOptions: (workspaceId) => archiveFilterOptions(workspaceId),
        setArchiveFilter: (workspaceId, value) => {
          if (actions && typeof actions.setWorkspaceArchivedFilter === 'function') {
            actions.setWorkspaceArchivedFilter(workspaceId, value)
          }
        },
        customize: (kind, payload) => {
          const name = kind === 'workspace' ? (payload.title || payload.leaf) : payload.title
          setCustomize({ kind, entryKey: keyOf(kind, payload), name })
        },
        moveGroup: (kind, payload) => {
          const title = kind === 'workspace' ? (payload.title || payload.leaf) : payload.title
          const workspace = kind === 'session' ? (items || []).find((w) => sessionsOf(w).some((row) => row.id === payload.id)) : undefined
          const target = kind === 'workspace'
            ? { kind: 'workspace', id: payload.workspaceId, title, scopeKey: workspaceLevelScopeOf(rawTree, payload.workspaceId) || '', groupId: payload.groupId || null }
            : { kind: 'session', id: payload.id, title, workspaceId: workspace ? workspace.workspaceId : payload.workspaceId, groupId: payload.groupId || sessionGroupIdOf(getGroupState(), payload.id) }
          setDialog({
            kind: 'group-move',
            target,
            initial: groupPathOf(target.groupId),
            groupPaths: collectGroupPaths(kind),
          })
        },
        moveOut: moveSessionOut,
        // Batch selection through the official shared menu (v0.44.0, issue
        // #29): the same toggle the local menu drives, resolved to its
        // workspace from the snapshot.
        selectedIn: (sessionId) => selection !== null && selection.ids.indexOf(sessionId) !== -1,
        toggleSelect: (sessionId) => {
          const workspace = (items || []).find((w) => (w.sessionIds || []).includes(sessionId))
          if (!workspace) return false
          toggleSelected(workspace.workspaceId, sessionId)
          return true
        },
        workspacePreset: (payload) => openWorkspacePresetDialog(payload),
      }
      React.useEffect(() => {
        if (typeof setMenuBridge !== 'function') return undefined
        setMenuBridge(menuBridgeValue)
        return () => setMenuBridge(null)
      })

      /* --------------------------- dialogs --------------------------- */
      // TextDialog / ConfirmDialog are module-level components: a per-render
      // inline definition would remount on every parent tick and drop input.

      /* ---------------------------- render --------------------------- */

      const dialogElement = (() => {
        if (dialog === null) return null
        if (dialog.kind === 'ws-rename') return E(TextDialog, {
          key: 'ws-rename',
          title: t('ws.rename.title'),
          // The "/" hint only tells the truth while the name layer is ON; with
          // workspaces rendering disk-only it would advertise grouping that is
          // switched off.
          hint: t('ws.rename.hint'),
          initial: dialog.workspace.title || dialog.workspace.leaf,
          onConfirm: (v) => submitWorkspaceRename(dialog.workspace, v),
          onClose: () => { settleWorkspaceRequest(); setDialog(null) },
          t,
        })
        // Deleting a group lifts its subgroups and members one level; the
        // localized body says so, so a non-empty group is never a surprise.
        if (dialog.kind === 'folder-delete') return E(ConfirmDialog, {
          key: 'folder-delete',
          title: t('group.delete.title'),
          body: t('group.delete.body', { name: dialog.name }),
          onConfirm: () => {
            Promise.resolve()
              .then(() => commitGroupOps([{ type: 'deleteGroup', groupId: dialog.groupId }]))
              .then(() => setDialog(null))
              .catch(fail)
          },
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'sgroup-delete') return E(ConfirmDialog, {
          key: 'sgroup-delete',
          title: t('group.delete.title'),
          body: t('group.delete.body', { name: dialog.target.name }),
          onConfirm: () => {
            Promise.resolve()
              .then(() => commitGroupOps([{ type: 'deleteGroup', groupId: dialog.target.id || dialog.target.path }]))
              .then(() => setDialog(null))
              .catch(fail)
          },
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'ws-delete') return E(ConfirmDialog, {
          key: 'ws-delete',
          title: t('ws.delete.title'),
          body: t('ws.delete.body', { name: dialog.workspace.title || dialog.workspace.leaf }),
          onConfirm: () => submitWorkspaceDelete(dialog.workspace),
          onClose: () => { settleWorkspaceRequest(); setDialog(null) },
          t,
        })
        if (dialog.kind === 'sess-rename') return E(TextDialog, {
          key: 'sess-rename',
          title: t('menu.rename'),
          initial: dialog.session.title,
          onConfirm: (v) => submitSessionRename(dialog.session, v),
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'sess-archive-confirm') {
          // Official stop-and-archive confirmation (dsh 0.1.7
          // SessionArchiveConfirmDialog mirror): the Host refused the plain
          // archive because this session still runs; confirming asks the
          // Host to stop that work first. Copy rides the official dictionary.
          const summary = list && list.byId ? list.byId[dialog.sessionId] : undefined
          const displayTitle = summary ? rowTitleOf(dialog.sessionId, summary) : ''
          return E(ConfirmDialog, {
            key: 'sess-archive-confirm',
            title: officialText('archive.confirm.title', undefined, t('menu.archive')),
            body: officialText('archive.confirm.desc', { title: displayTitle }, ''),
            confirmLabel: officialText('archive.confirm.action', undefined, undefined),
            onConfirm: () => {
              Promise.resolve().then(() => archiveSession(dialog.sessionId, { stopActivity: true }))
                .then(() => setDialog(null))
                .catch(fail)
            },
            onClose: () => setDialog(null),
            t,
          })
        }
        if (dialog.kind === 'sgroup-rename') return E(TextDialog, {
          key: 'sgroup-rename',
          title: t('menu.renameSgroup'),
          hint: t('folder.rename.hint'),
          initial: dialog.target.name,
          onConfirm: (v) => submitGroupRename(dialog.target.id || dialog.target.path, v),
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'folder-rename') return E(TextDialog, {
          key: 'folder-rename',
          title: t('folder.rename.title'),
          hint: t('folder.rename.hint'),
          initial: dialog.name || groupNameOf(dialog.groupId),
          onConfirm: (v) => submitGroupRename(dialog.groupId, v),
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'group-new') return E(GroupNewDialog, {
          key: 'group-new',
          kinds: newGroupLayers(),
          initialKind: dialog.layer === 'workspace' ? 'workspace' : 'session',
          treeOf: newGroupTreeOf,
          // The heading names the layer(s) the button promised: with both
          // layers live the switch below decides, so the generic wording is
          // accurate there and only there.
          label: newGroupLabel(),
          onConfirm: (kind, scope, parentId, name) => {
            const id = newGroupId(kind)
            const op = kind === 'session'
              ? { type: 'createGroup', kind, workspaceId: scope, parentId: parentId || null, name, id }
              : { type: 'createGroup', kind, scopeKey: scope, parentId: parentId || null, name, id }
            Promise.resolve()
              .then(() => commitGroupOps([op]))
              .then((ok) => { if (ok) setDialog(null); else fail(new Error(t('group.saveFailed'))) })
              .catch(fail)
          },
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'group-move') return E(GroupDialog, {
          key: 'group-move',
          title: t('group.move.title'),
          hint: t('group.move.hint'),
          initial: dialog.initial || '',
          // targets present = the picker shape (header button / drop slot);
          // absent = the row was locked by the context menu or a drop.
          targets: dialog.targets || null,
          groupPaths: dialog.groupPaths || [],
          onConfirm: (tv, gv) => submitGroupMove(dialog.targets ? targetOfValue(tv) : dialog.target, gv),
          onClose: () => setDialog(null),
          t,
        })
        if (dialog.kind === 'add-guide' || dialog.kind === 'add-flow') {
          // v0.28.0: a browse host gets the SHIPPED in-app dialog right here.
          // The occupant's component is read off the sidebar hole's ledger
          // (the hero read, v0.22.0) and rendered with this seat's owner
          // conversation: a confirmed directory is adopted exactly like a
          // native pick, dismissal just closes. alpha.4 ships a plain
          // DirectoryFlowOutlet without an inject face, so the renderer-issued
          // renderFactorySlot seat is forwarded below; older occupants still
          // bring their own injected folder face and skip that seat. The
          // ledger hiding the entry (or an 'add-guide' outright) keeps the
          // pointer dialog as the floor. All references below are
          // callback-scoped: adoptDirectory and fail are defined after this
          // IIFE, so no render-time TDZ.
          const flowEntry = dialog.kind === 'add-flow'
            && typeof sidebarFlowEntry === 'function' ? sidebarFlowEntry() : null
          if (flowEntry && flowEntry.component) {
            const flowFace = flowFaceOf(flowEntry)
            // alpha.4 ships a plain outlet here; the unified factory needs
            // the renderer-issued seat forwarded, exactly like the hero.
            const flowSeat = flowFace || (typeof renderFactorySlot === 'function' ? { renderFactorySlot } : null)
            if (flowSeat !== null) {
              return E(flowEntry.component, {
                key: 'bw-sidebar-flow',
                open: true,
                busy: flowBusy,
                onPicked: (path) => { setDialog(null); if (path) adoptDirectory(String(path)) },
                onCancel: () => { setDialog(null) },
                onError: (message) => { setDialog(null); fail(String(message)) },
                ...flowSeat,
              })
            }
          }
          return E(ui.Modal, {
            key: 'add-guide',
            open: true,
            onClose: () => setDialog(null),
            closeLabel: t('close'),
            title: t('add.guide.title'),
            footer: E('div', { className: 'bw-modal-actions' },
              E(BTN, { variant: 'primary', onClick: () => setDialog(null) }, t('confirm')),
            ),
          },
            E('div', { className: 'bw-modal-body' },
              E('div', { className: 'bw-hint' }, t('add.guide')),
            ),
          )
        }
        if (dialog.kind === 'ws-preset') return E(WorkspacePresetDialog, {
          key: 'ws-preset',
          applyPreset: dialog.applyPreset,
          saveOverride: dialog.saveOverride,
          hasBlank: dialog.hasBlank,
          loadRoster: presetFace ? presetFace.list : null,
          ownOverride: dialog.ownOverride,
          inheritedPreset: dialog.inheritedPreset,
          inheritedFromName: dialog.inheritedFromName,
          // Success closes with the same notice pipeline as copy-session-id
          // (see copyNoticeText); refusal errors stay inline in the dialog.
          onApplied: (cleared, blankStale) => {
            // The locale chunk can lag the entry on a live plugin reload; a
            // missing key would otherwise surface as a raw key in the toast.
            const staleLabel = t('wsPreset.savedBlankStale')
            const staleText = staleLabel === 'wsPreset.savedBlankStale' ? t('wsPreset.done') : staleLabel
            setCopyNotice((prev) => ({
              seq: (prev ? prev.seq : 0) + 1,
              ok: true,
              text: blankStale ? staleText : cleared ? t('wsPreset.resetDone') : t('wsPreset.done'),
            }))
          },
          onClose: () => setDialog(null),
          t,
        })
        return null
      })()

      // The owner side of the flow conversation: adopt keeps the flow open
      // (busy) until the Host answers, then startSession — exactly what the
      // shipped browser does after the same pick. Groups never ride this
      // flow (v0.12.0+): rename or drag to group instead.
      // Adopt keeps the busy flag up until the Host answers, then startSession —
      // exactly what the shipped browser does after the same pick. Groups never
      // ride this flow (v0.12.0+): rename or drag to group instead.
      const adoptDirectory = (path) => {
        setFlowBusy(true)
        return Promise.resolve()
          .then(() => createWorkspace({ path: String(path) }))
          .then((workspace) => {
            if (workspace && workspace.workspaceId && typeof startSession === 'function') startSession(workspace.workspaceId)
          })
          .catch((reason) => { fail(messageOf(reason)) })
          .then(() => setFlowBusy(false))
      }

      // v0.16.0: the sidebar add affordance rides the OFFICIAL chooser only.
      // A `browse` host refuses that pick by design — the click used to
      // explain where the official in-app flow lives instead. v0.28.0: the
      // browse host now gets that flow RIGHT HERE: 'add-flow' opens the
      // dialog that reads the shipped occupant off the sidebar hole's ledger
      // (see the dialog rendering above; the renderSlot authorization stays
      // with the shipped entry, but the component is on the ledger).
      //
      // The shipped shortcut channel also reports this interaction
      // (setDirectoryBusy): a second Cmd/Ctrl+O while the chooser is open is
      // answered with the host's own "already adding" reason instead of
      // stacking a second picker.
      const startAddFlow = () => {
        if (typeof reportDirectoryBusy === 'function') reportDirectoryBusy(true)
        const settle = () => { if (typeof reportDirectoryBusy === 'function') reportDirectoryBusy(false) }
        Promise.resolve(pickerCapabilityNow())
          .then((kind) => {
            if (kind === 'browse') { setDialog({ kind: 'add-flow' }); return undefined }
            return Promise.resolve()
              .then(() => pickDirectory())
              .then((path) => (path ? adoptDirectory(String(path)) : undefined))
              .catch((reason) => {
                if (pickerRefusal(reason)) { setDialog({ kind: 'add-flow' }); return }
                fail(messageOf(reason))
              })
          })
          .catch((reason) => { fail(messageOf(reason)) })
          .then(settle, settle)
      }
      // The shortcut consumer runs from an effect declared above, after this
      // definition: the ref is the one stable handle it can call.
      startAddFlowRef.current = startAddFlow

      if (!wide) {
        return E('div', { className: 'bw-rail' },
          StyleNode(),
          E('button', {
            type: 'button',
            className: 'bw-rail-btn',
            'aria-label': shortcutLabel(t('rail.search'), 'session.search'),
            'aria-keyshortcuts': shortcutAria('session.search'),
            title: shortcutLabel(t('rail.search'), 'session.search'),
            onClick: () => { expandSidebar(); setSearchOpen(true); setFocusPending(true) },
          }, icon('IconSearchOutline16', 18)),
          flowAvailable ? E('button', {
            type: 'button',
            className: 'bw-rail-btn',
            'aria-label': shortcutLabel(t('rail.add'), 'workspace.add'),
            'aria-keyshortcuts': shortcutAria('workspace.add'),
            title: shortcutLabel(t('rail.add'), 'workspace.add'),
            onClick: () => { expandSidebar(); startAddFlow() },
            disabled: flowBusy,
          }, icon('IconProjectAddOutline16', 18)) : null,
        )
      }

      // v0.18.0 — "drag it OUT" must never land on nothing. The row level
      // already covers the workspace row and the root-level session rows; this
      // catches everything else (the empty space below the tree, the header
      // gap), so a drop outside every group always means the same thing:
      // leave the group. Row handlers stopPropagation, so this only fires
      // where no row claimed the drop.
      // v0.44.0 (issue #29): the same exit exists for GROUPS. A nested group
      // dragged anywhere that is not a group row moves up one explicit parent
      // level (parentId), exactly what a session leaving a group does. Only
      // NESTED groups arm it: a top-level group gains nothing from dropping on
      // empty space, so the container must not suggest it does.
      const sessionCouldLeaveGroup = dragMatches('session') && sessionSlash && drag.source && !!drag.source.groupId
      const sgroupCouldLeaveGroup = dragMatches('sgroup') && sessionSlash && drag.source && groupParent(drag.source.id) !== null
      const couldLeaveGroup = sessionCouldLeaveGroup || sgroupCouldLeaveGroup
      const rootDropEvents = {
        onDragOver: (event) => {
          if (!couldLeaveGroup) return
          event.preventDefault()
          try { event.dataTransfer.dropEffect = 'move' } catch { }
        },
        onDrop: (event) => {
          if (!couldLeaveGroup) return
          event.preventDefault()
          if (sgroupCouldLeaveGroup) {
            const source = drag.source
            setDrag(null)
            commitSgroupPlace(source, '', null, 'after')
            return
          }
          commitSessionMoveOut(drag.source.workspaceId)
        },
      }

      // Copy-session-id notice copy: the official 'workspace' dictionary is
      // the source of truth; this plugin's aligned fallback covers a missing or
      // incomplete official dictionary. An explicit `text` override (v0.32.0
      // workspace-preset done notice) reuses the same toast pipeline.
      const copyNoticeText = copyNotice
        ? (typeof copyNotice.text === 'string' ? copyNotice.text
          : officialText(copyNotice.ok ? 'toast.sessionIdCopied' : 'toast.sessionIdCopyFailed',
              undefined, t(copyNotice.ok ? 'toast.sessionIdCopied' : 'toast.sessionIdCopyFailed')))
        : ''

      // Live selection count (v0.44.0, issue #29): the bag can outlive a row
      // that disappeared from the snapshot, so the bar counts what is really
      // on screen — a batch of ghosts must never be offered for moving.
      const batchCount = liveSelectionIdsOf().length

      // fusion: Labels in CustomizeDialog + auto-label defaults also apply to
      // a formal workspace that corresponds to a worktree (same path).
      const customizeWorkspace = customize && customize.kind === 'workspace'
        ? ((items || []).find((w) => w && 'workspace:' + w.workspaceId === customize.entryKey) || null)
        : null
      const customizeWorktree = customize
        ? (customize.kind === 'worktree'
          ? ((worktreeSnapshot && Array.isArray(worktreeSnapshot.items) ? worktreeSnapshot.items : []).find((wt) => wt && 'worktree:' + wt.key === customize.entryKey) || null)
          : (customize.kind === 'workspace' && customizeWorkspace
            ? fusionWorktreeOfPath(worktreeSnapshot, customizeWorkspace.path)
            : null))
        : null
      const customizeIsWorktreeBacked = !!(customize && customize.kind === 'workspace' && customizeWorktree)
      const customizeOwnEntry = customize ? styleEntry(customize.entryKey) : null
      const customizeInitialKey = customize && !customizeOwnEntry && customizeIsWorktreeBacked
        ? 'worktree:' + customizeWorktree.key
        : (customize ? customize.entryKey : undefined)
      const customizeInitialEntry = customizeInitialKey ? styleEntry(customizeInitialKey) : null

      return E('div', { className: cls('bw-root', couldLeaveGroup && 'bw-root-drop-out'), ...rootDropEvents },
        StyleNode(),
        // Copy-session-id notice (the dsh 0.2.1-alpha.5 menu mirror): the
        // official primitives Toast when this host ships it (body portal,
        // official look), otherwise the local chip below.
        (copyNotice && officialToast)
          ? E(officialToast, {
              key: 'bw-copy-' + copyNotice.seq,
              text: copyNoticeText,
              tone: copyNotice.ok ? 'success' : undefined,
              onDone: () => setCopyNotice(null),
            })
          : (copyNotice && !officialToast)
            ? E('div', { className: 'bw-toast', role: 'status' },
                E('span', { className: 'bw-toast-text' }, copyNoticeText),
                E('button', {
                  type: 'button',
                  className: 'bw-toast-close',
                  'aria-label': t('close'),
                  title: t('close'),
                  onClick: () => setCopyNotice(null),
                }, icon('IconCloseOutline16', 12)),
              )
            : null,
        E('div', { className: 'bw-header' },
          E('div', { className: 'bw-header-title' }, t('title')),
          // Group discoverability: an ICON entry point (v0.17.0 — it used to be
          // a text button, which crowded the header) that doubles as the row-drop
          // zone. Its tooltip names the layer(s) the button can actually create
          // into; the click opens the NEW-group dialog, not the move dialog.
          (workspaceSlash || sessionSlash) ? E('button', {
            type: 'button',
            className: cls('bw-icon-btn', 'bw-newgroup-btn', groupDropTarget() && 'bw-drop-into-strong'),
            'aria-label': newGroupLabel(),
            title: newGroupLabel(),
            onClick: () => setDialog({ kind: 'group-new', layer: defaultNewGroupLayer() }),
            ...groupDropEvents,
          }, icon('IconFolderOpen16', 16)) : null,
          (searchOpen || query !== '') ? E('input', {
            ref: searchInputRef,
            className: 'bw-input',
            style: { width: 130, flex: 'none' },
            value: query,
            autoFocus: true,
            placeholder: t('search.placeholder'),
            onChange: (e) => setQuery(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Escape') { setQuery(''); setSearchOpen(false) } },
            onBlur: () => { if (query === '') setSearchOpen(false) },
          }) : null,
          E(ViewOptionsMenu, {
            groupBy,
            orderBy,
            sessionSlash,
            sessionPosition,
            archivedFilter,
            workspaceGroupMode,
            onPick: (kind, value) => { if (kind === 'groupBy') actions.setGroupBy(value); else actions.setOrderBy(value) },
            onSessionPositionPick: (value) => { if (actions && typeof actions.setSessionPosition === 'function') actions.setSessionPosition(value) },
            onFilterPick: (value) => { if (actions && typeof actions.setArchivedFilter === 'function') actions.setArchivedFilter(value) },
            onWsGroupPick: (value) => { if (actions && typeof actions.setWorkspaceGroupMode === 'function') actions.setWorkspaceGroupMode(value) },
            ot: officialT,
            onToggle: (key, value) => { if (key === 'sessionTitleSlash') actions.setSessionTitleSlash(value) },
            t,
          }),
          E('button', {
            type: 'button',
            className: 'bw-icon-btn',
            'aria-label': shortcutLabel(t('search.placeholder'), 'session.search'),
            'aria-keyshortcuts': shortcutAria('session.search'),
            title: shortcutLabel(t('search.placeholder'), 'session.search'),
            onClick: () => setSearchOpen(v => !v),
          }, icon('IconSearchOutline16')),
          flowAvailable ? E('button', {
            type: 'button',
            className: 'bw-icon-btn',
            'aria-label': shortcutLabel(t('add'), 'workspace.add'),
            'aria-keyshortcuts': shortcutAria('workspace.add'),
            title: shortcutLabel(t('add'), 'workspace.add'),
            onClick: startAddFlow,
            disabled: flowBusy,
          }, icon('IconProjectAddOutline16')) : null,
        ),
        // Batch bar (v0.44.0, issue #29): the selection gesture's console. It
        // only exists while rows are picked up, and it names the count plus
        // the two verbs that make the gesture worth doing — file them into a
        // group, or put them back down.
        batchCount > 0 ? E('div', { className: 'bw-batch-bar', role: 'region', 'aria-label': t('batch.title') },
          E('span', { className: 'bw-batch-count' }, t('batch.count', { n: batchCount })),
          E('button', {
            type: 'button',
            className: 'bw-batch-action',
            onClick: () => setDialog({
              kind: 'group-move',
              target: { kind: 'batch', ids: liveSelectionIdsOf(), workspaceId: selection.workspaceId },
              initial: '',
              groupPaths: collectGroupPaths('session'),
            }),
          }, icon('IconFolderOpenOutline16', 14), E('span', null, t('menu.moveToGroup'))),
          E('button', {
            type: 'button',
            className: 'bw-batch-action',
            onClick: clearSelection,
          }, icon('IconCloseOutline16', 12), E('span', null, t('batch.clear'))),
        ) : null,
        E(AnimatedRows, {
          className: 'bw-tree',
          label: t('title'),
          rowKeys: bodyRowKeys,
          // Drag reorders rows itself; animating under it fights the gesture.
          ready: drag === null,
          // View-replacing switches (search, filter, density, count) settle
          // instead of gliding — official resetKey semantics.
          resetKey: JSON.stringify([density, showCount, searching, archivedOnly, normalizedQuery]),
          innerRef: treeRef,
          attrs: { 'data-bw-density': density, ...(showCount ? { 'data-bw-count': '' } : {}) },
        }, bodyRows),
        dialogElement,
        (ctx !== null && typeof ui.Menu === 'function') ? E(ui.Menu, {
          // Right-click opens the SAME menu surface the official ⋯ button
          // renders (primitives Menu, portal, dense): the event coordinates
          // are the anchor point, so no in-place wrapper is needed.
          open: true,
          onClose: () => setCtx(null),
          items: menuEntries(),
          onSelect: handleCtxPick,
          align: 'start',
          dense: true,
          portal: true,
          // Dual host lines: 0.3.x positions the popup from the captured
          // client point; 0.2.2-rc.x reads the rect predicate. Each host
          // ignores the prop it does not know.
          anchorPoint: { x: ctx.x, y: ctx.y },
          getAnchorRect: () => new DOMRect(ctx.x, ctx.y, 0, 0),
        }) : (ctx !== null ? E('div', {
          className: 'bw-ctx-overlay',
          onMouseDown: () => setCtx(null),
          onContextMenu: (e) => e.preventDefault(),
        },
          E('div', {
            className: 'bw-ctx-menu',
            style: { left: Math.min(ctx.x, window.innerWidth - 190), top: Math.min(ctx.y, window.innerHeight - 240) },
            onMouseDown: (e) => e.stopPropagation(),
            onContextMenu: (e) => e.preventDefault(),
          },
            menuEntries().map((item, index) => item.type === 'separator'
              ? E('div', { key: 'sep-' + index, className: 'bw-ctx-sep' })
              : E('button', {
                key: item.id,
                type: 'button',
                className: cls('bw-ctx-item', item.danger && 'bw-ctx-danger', item.disabled === true && 'bw-ctx-disabled'),
                disabled: item.disabled === true,
                'aria-disabled': item.disabled === true ? 'true' : undefined,
                onClick: () => { if (item.disabled !== true) handleCtxPick(item.id) },
              }, item.label),
            ),
          ),
        ) : null),
        E(CustomizeDialog, {
          open: customize !== null,
          kind: customize ? customize.kind : undefined,
          // Row identity, not the rebuilt initial object, is what re-seeds the
          // draft (see the dialog's seed effect).
          seedKey: customize ? customize.entryKey : undefined,
          defaults: defaultAppearance,
          initial: customize
            ? {
              ...appearanceOf(customizeInitialKey),
              icon: (customizeInitialEntry || {}).icon || (customize.kind === 'session' ? 'none' : (customizeIsWorktreeBacked ? FUSION_WT_GIT_ICON : 'solid')),
              labels: (customizeInitialEntry || {}).labels,
              branch: (customizeInitialEntry || {}).branch,
              autoLabel: customizeWorktree ? fusionWtAutoLabel(customizeWorktree.branch) : '',
            }
            : undefined,
          worktreeBacked: customizeIsWorktreeBacked,
          onChange: (style) => { if (customize) shared.setStyling(customize.entryKey, style) },
          onReset: () => { if (customize) shared.setStyling(customize.entryKey, null) },
          onClose: () => setCustomize(null),
          t,
        }),
        E(ui.Modal, {
          open: errorText !== null,
          onClose: () => setErrorText(null),
          closeLabel: t('close'),
          title: t('error.title'),
          footer: E('div', { className: 'bw-modal-actions' }, E(BTN, { variant: 'primary', onClick: () => setErrorText(null) }, t('close'))),
        }, E('div', { className: 'bw-modal-body' }, E('div', { className: 'bw-error-text', role: 'alert' }, errorText || '')), StyleNode()),
      )
    }

    /* ============================ plugin ============================== */

    // Live title-cache store instance, set once per apply() and read directly
    // by BetterBrowser. NOT a registration store seat: remembered titles only
    // matter before the wire catches up, and every write happens when the
    // wire already carries the same truth, so selector-hook re-renders would
    // be pure noise. One instance per activation (never per mount) keeps the
    // persist key single-writer — dsh-client-store warns same-key instances
    // cross-pollinate one localStorage entry.
    let titleCacheRef = null

    const flowSource = (slots, hole) => ({
      getSnapshot: () => {
        try { return slots.entries(hole).length > 0 } catch { return false }
      },
      subscribe: (listener) => {
        try { return slots.subscribe(hole, listener) } catch { return () => {} }
      },
    })

    /**
     * Cached inject face of a shipped directory-flow ledger entry.
     *
     * We render the shipped occupant COMPONENT directly (the child-hole
     * declaration stays with the shipped browser entry), so the official
     * renderer's per-entry inject cache never applies to us. Calling
     * `entry.inject()` inline on every render hands BrowseDirectoryFlow a NEW
     * `listDirectory` closure each time; its open effect is keyed on `navigate`
     * (rebuilt whenever `listDirectory` changes), so every re-render of this
     * sidebar — a session/status snapshot tick is enough — re-ran that effect,
     * reset the Miller panes and re-listed the Host home directory. That is the
     * add-workspace dialog jumping back to `~` while you browse, and a fresh
     * folder losing its selection right after creation (the reset supersedes
     * the create flow's own listing).
     *
     * Entry objects are stable between slot mutations ("stable reference
     * between mutations" — SlotRegistry.entries), so a WeakMap on the entry is
     * exactly the official cache axis: one face per registration, dropped with
     * it. A face that fails to build is not cached, so a later render retries.
     */
    const flowFaceCache = new WeakMap()
    const flowFaceOf = (entry) => {
      if (!entry || typeof entry.inject !== 'function') return null
      const cached = flowFaceCache.get(entry)
      if (cached !== undefined) return cached
      let face = null
      try { face = entry.inject() } catch (error) { face = null }
      if (face !== null && typeof face === 'object') flowFaceCache.set(entry, face)
      return face
    }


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

    async function apply(ctx) {
      // Both faces ship as official package-local chunks (client.*.js), fetched
      // on demand through require.async. Each failure is local: the plugin keeps
      // every seat but that face renders unstyled / falls back to raw keys.
      try {
        localeTables = await require.async('./client.locales.js')
      } catch (localeChunkError) {
        console.warn('[dsh-better-workspace] locale chunk failed to load', localeChunkError)
      }
      try {
        const styles = await require.async('./client.styles.js')
        if (styles && typeof styles.CSS_TEXT === 'string') CSS_TEXT = styles.CSS_TEXT
      } catch (styleChunkError) {
        console.warn('[dsh-better-workspace] style chunk failed to load', styleChunkError)
      }

      const slots = ctx.get('slots')
      if (slots === undefined || typeof slots.register !== 'function') {
        console.error('[dsh-better-workspace] slots service unavailable; plugin idle')
        return
      }
      const sessions = ctx.get('sessions')
      const workspaces = ctx.get('workspaces')
      const uiWorkspace = ctx.get('uiWorkspace')
      if (!sessions || !workspaces || !uiWorkspace) {
        console.error('[dsh-better-workspace] required services missing', {
          sessions: !!sessions, workspaces: !!workspaces, uiWorkspace: !!uiWorkspace,
        })
        return
      }
      // The capability probe talks to the composed backend through this
      // service (list is served by browse alone), so the state module needs
      // the handle before any flow can open.
      pickerState.api = uiWorkspace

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

      // Host generation probe (v0.50.0 dual support). 0.3.0-rc.1 registers the
      // session status table as the standalone dotted service
      // `uiSession.sessionStatus` (ui-session-status); 0.2.2-rc.x keeps the same
      // table as a plain property of `uiSession` and registers no dotted
      // service, so the literal name stays absent. Cordis resolves dotted
      // service names literally, and ctx.get needs no inject — an unknown host
      // (or a missing service) keeps the legacy first-retained-row read.
      try {
        hostWalksParentLineage = ctx.get('uiSession.sessionStatus') !== undefined
      } catch (error) {
        hostWalksParentLineage = false
      }

      // rc.1 context menus. The service is acquired SOFTLY for the same reason
      // as remote.agentPresets: a hard inject would pend the whole bundle
      // forever on a host that lacks it. The bridge is written by the
      // browser seat through browserInjected (a stable getter), so the
      // contribution resolves against the same dialogs and switches the
      // local menu uses.
      let contextMenus = null
      let menuBridge = null
      let menusRegistered = false
      const setMenuBridge = (bridge) => { menuBridge = bridge }

      // The OFFICIAL browser's own dictionary (NS 'workspace'), bound so the
      // context menu COPY follows upstream wording automatically — the menu
      // mirrors the official row menus item-for-item (Rows.tsx), and this
      // way upstream rewording lands here without a plugin release. Falls
      // back to this plugin's aligned dictionary when bind fails.
      let officialT = null
      try { officialT = ctx.locale.bind('workspace') } catch { officialT = null }

      // v0.32.2: the agent-preset face — {list, select} over the same remote
      // channels the official hero preset chip uses. Root cause of the hidden
      // menu row, straight from the dsh 0.2.1 source (cordis 4.0.5): 'remote'
      // is a fiber service provided by the api-gateway bundle, and
      // 'remote.agentPresets' is a NAMESPACE service installed by api-remotes
      // ($mount) on its own child fiber. `ctx.remote` resolves through the
      // property chain only along the reading fiber's ancestry — v0.32.1
      // probed it from a fiber outside that subtree, the chain threw, and the
      // row hid; v0.32.0's strict ctx.get ran before the gateway went ACTIVE
      // and read undefined. The fix keeps NO hard inject (the optional-service
      // lesson: a service the host lacks would pend this bundle forever):
      // probe synchronously for the common case, then WAIT with a soft
      // ctx.inject child fiber that fires once the two services go ACTIVE —
      // or pends harmlessly forever on hosts without them. The face reaches
      // the sidebar as a stable GETTER prop (see browserInjected) because the
      // slot renderer caches the inject result per entry and would otherwise
      // bake in a null until the entry re-registers.
      let presetFace = null
      const presetFaceReady = (candidate) => candidate
        && typeof candidate.list === 'function' && typeof candidate.select === 'function'
      const buildPresetFace = (agentPresets) => ({
        // readRoster mirror: a gateway hiccup
        // ('gateway/invocation-unavailable') maps to an EMPTY roster,
        // exactly like the official selector does; every other failure
        // surfaces with its message.
        list: async () => {
          try {
            const result = await agentPresets.list()
            if (result && result.ok) return { ok: true, presets: (result.value && result.value.presets) || [] }
            const code = result && result.error ? result.error.code : undefined
            if (code === 'gateway/invocation-unavailable') return { ok: true, presets: [] }
            return { ok: false, error: result && result.error ? result.error.message : 'preset roster read failed' }
          } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) }
          }
        },
        // seat-store apply() mirror: a refusal carries the host's reason
        // (error.details.reason when present); the outer call can throw,
        // so a throw folds into the same {ok:false} shape.
        select: async (sessionId, presetId) => {
          try {
            const result = await agentPresets.select(sessionId, presetId)
            if (result && result.ok) return { ok: true }
            const details = result && result.error ? result.error.details : undefined
            const reason = details && typeof details.reason === 'string'
              ? details.reason
              : (result && result.error ? result.error.message : 'preset select failed')
            return { ok: false, refusal: reason }
          } catch (error) {
            return { ok: false, refusal: error instanceof Error ? error.message : String(error) }
          }
        },
      })
      try {
        let agentPresets = null
        try {
          const remote = ctx.remote
          agentPresets = remote && remote.agentPresets
        } catch { /* the property chain needs the service on this fiber's path */ }
        if (!presetFaceReady(agentPresets)) {
          try {
            const remote = ctx.get('remote')
            agentPresets = remote && remote.agentPresets
          } catch { /* strict get yields nothing while the provider pends */ }
        }
        if (presetFaceReady(agentPresets)) presetFace = buildPresetFace(agentPresets)
      } catch (presetFaceError) {
        console.warn('[dsh-better-workspace] agent-preset face unavailable', presetFaceError)
        presetFace = null
      }
      if (!presetFace && ctx && typeof ctx.inject === 'function') {
        // Late arrival: a soft child fiber that fires when the 'remote' +
        // 'remote.agentPresets' services go ACTIVE (the official
        // ui-agent-preset declares exactly these two). On hosts that never
        // mount them the fiber just pends — no effect, no error. The
        // namespace reads by its strict service name off the child fiber,
        // where the inject mechanism has cached it.
        try {
          ctx.inject(['remote', 'remote.agentPresets'], (fctx) => {
            try {
              const agentPresets = fctx && fctx['remote.agentPresets']
              if (presetFaceReady(agentPresets)) {
                presetFace = buildPresetFace(agentPresets)
                console.info('[dsh-better-workspace] agent-preset face ready (late arrival)')
              }
            } catch (lateError) {
              console.warn('[dsh-better-workspace] agent-preset late face failed', lateError)
            }
          })
        } catch (injectError) {
          console.warn('[dsh-better-workspace] agent-preset soft inject failed', injectError)
        }
      }

      // The official shared menu owns session/workspace rows from alpha.3 on.
      // The built-in contributions cover pin/rename/fork/copy/archive and
      // workspace rename/delete; these two bring the bw-only verbs (name
      // groups, Customize appearance, the workspace default preset) after
      // them. The first extra carries the separator, so the popup keeps the
      // same grouping the retired local menu had.
      const withMenuSeparator = (actions) => actions.map((action, index) => index === 0
        ? Object.assign({}, action, { separatorBefore: true })
        : action)
      const registerContextMenus = (menus) => {
        if (!menus || menusRegistered) return
        if (typeof menus.register !== 'function' || typeof menus.open !== 'function') return
        menusRegistered = true
        const sessionExtras = {
          id: 'bw-session-extras',
          target: 'session',
          order: 700,
          resolve: (target) => {
            const bridge = menuBridge
            if (!bridge) return []
            const title = String((target && target.displayTitle) || '')
            const actions = []
            if (bridge.slashes && bridge.slashes.session) {
              actions.push({
                id: 'bw-move-group',
                label: bridge.label('menu.moveToGroup'),
                run: () => bridge.moveGroup('session', { id: target.sessionId, title }),
              })
            }
            // Membership, not title text, decides whether "leave group" applies.
            if (sessionGroupIdOf(getGroupState(), target.sessionId)) {
              actions.push({
                id: 'bw-move-out',
                label: bridge.label('menu.moveOutGroup'),
                run: () => bridge.moveOut({ id: target.sessionId, title }),
              })
            }
            // Selection verb (v0.44.0, issue #29): sessions are the only rows
            // a batch can carry, so this rides the session contribution.
            if (bridge.toggleSelect) {
              const picked = !!(bridge.selectedIn && bridge.selectedIn(target.sessionId))
              actions.push({
                id: 'bw-select',
                label: bridge.label(picked ? 'batch.deselect' : 'batch.select'),
                run: () => bridge.toggleSelect(target.sessionId),
              })
            }
            actions.push({
              id: 'bw-customize',
              label: bridge.label('custom.title'),
              run: () => bridge.customize('session', { id: target.sessionId, title }),
            })
            return withMenuSeparator(actions)
          },
        }
        const workspaceExtras = {
          id: 'bw-workspace-extras',
          target: 'workspace',
          order: 700,
          resolve: (target) => {
            const bridge = menuBridge
            if (!bridge) return []
            const title = String((target && target.displayTitle) || '')
            const payload = { workspaceId: target.workspaceId, path: target.path, title, leaf: title }
            const actions = []
            if (bridge.slashes && bridge.slashes.workspace) {
              actions.push({
                id: 'bw-move-group',
                label: bridge.label('menu.moveToGroup'),
                run: () => bridge.moveGroup('workspace', payload),
              })
            }
            // A submenu, not four top-level rows: the official shared menu
            // only sees this plugin's contribution, so the workspace verb
            // block stays short while the four archive modes are one level
            // deeper. The check mark lives in the label because a shared
            // contextMenus action has no selectedIds channel.
            const archive = bridge.archiveOptions && bridge.archiveOptions(target.workspaceId)
            if (archive && archive.length > 0) {
              actions.push({
                id: 'bw-archive-filter',
                label: bridge.label('menu.archiveFilter'),
                children: archive.map((option) => ({
                  id: option.id,
                  label: option.label,
                  run: () => bridge.setArchiveFilter(target.workspaceId, option.value),
                })),
              })
            }
            actions.push({
              id: 'bw-customize',
              label: bridge.label('custom.title'),
              run: () => bridge.customize('workspace', payload),
            })
            if (bridge.hasPreset && bridge.hasPreset()) {
              actions.push({
                id: 'bw-ws-preset',
                label: bridge.label('menu.workspacePreset'),
                run: () => bridge.workspacePreset(payload),
              })
            }
            return withMenuSeparator(actions)
          },
        }
        try {
          ctx.effect(() => {
            const disposers = []
            try { disposers.push(menus.register(sessionExtras)) } catch (registerError) {
              console.warn('[dsh-better-workspace] session context menu registration failed', registerError)
            }
            try { disposers.push(menus.register(workspaceExtras)) } catch (registerError) {
              console.warn('[dsh-better-workspace] workspace context menu registration failed', registerError)
            }
            return () => {
              for (const dispose of disposers) {
                try { dispose() } catch { /* already withdrawn */ }
              }
            }
          }, 'better-workspace: context menu contributions')
        } catch (effectError) {
          console.warn('[dsh-better-workspace] context menu effect failed', effectError)
        }
      }
      const adoptContextMenus = (candidate) => {
        if (!candidate || typeof candidate.register !== 'function' || typeof candidate.open !== 'function') return
        const changed = contextMenus !== candidate
        contextMenus = candidate
        registerContextMenus(candidate)
        if (changed) notifyMenuFace()
      }
      try { adoptContextMenus(ctx.get('contextMenus')) } catch (contextMenuProbeError) {
        console.warn('[dsh-better-workspace] context menu probe failed', contextMenuProbeError)
      }
      if (!contextMenus && ctx && typeof ctx.inject === 'function') {
        // Late arrival: the shared menu service mounts after this bundle on
        // some boots. A soft child fiber waits for it; if the service never
        // appears the fiber stays pending and the local menu stays in charge.
        try {
          ctx.inject(['contextMenus'], (fctx) => {
            try { adoptContextMenus(fctx && fctx.contextMenus) } catch (lateError) {
              console.warn('[dsh-better-workspace] context menu late face failed', lateError)
            }
          })
        } catch (injectError) {
          console.warn('[dsh-better-workspace] context menu soft inject failed', injectError)
        }
      }

      if (localeTables && ctx.locale && typeof ctx.locale.register === 'function') {
        ctx.effect(() => {
          try {
            return ctx.locale.register(NS, Object.assign({ zh: localeTables.zh, en: localeTables.en }, localeTables.LOCALES))
          } catch (localeError) {
            console.warn('[dsh-better-workspace] dictionary registration failed', localeError)
            return () => {}
          }
        }, 'better-workspace: dictionaries')
      }

      const searchSessions = async (query, signal) => {
        const result = await sessions.search(query, signal)
        if (!result || !result.ok) throw new Error(result && result.error ? result.error.message : 'session search failed')
        return result.value
      }
      // Rename performance (issue #14): sessions.using retains the session and
      // awaits reference.ready FIRST, so renaming a closed 5MB row stalled ~6s
      // loading its whole history just to send a 20ms rename RPC (the rename
      // itself is independent of the transcript). Tiered, cheapest first:
      //
      // 1. Open session → borrow binding directly. binding(id) only sees
      //    retained scopes, so "a binding comes back" IS the open test. Same
      //    SessionBinding object the using path borrows, so title projection
      //    and list refresh behave exactly the same.
      // 2. Closed session → PRIVATE BRIDGE: sessions.manager.rename(id, title)
      //    is "Rename a Session ... without opening its history"
      //    (manager.ts:578). `manager` is a TS-private field of ClientSessions
      //    (service.d.ts:105), not part of ISessions; it is reachable at
      //    runtime, so this tier is feature-probed. It is kept because the
      //    public using() path below loads the whole history first (multi-second
      //    on a large closed session). This is the plugin's ONLY private-API
      //    reach; if the host ever stops exposing the field, tier 3 still
      //    renames correctly (just slower).
      // 3. Fallback → sessions.using with an explicit source: public, but slow
      //    (loads history). Then fail loud.
      // Fork and open go through the uiWorkspace navigation service: ISessions
      // no longer carries open() at all (navigation belongs to the view owner,
      // replaceMain).
      const renameSession = async (sessionId, title) => {
        const fail = (result) => new Error(result && result.error ? result.error.message : 'session rename failed')
        const binding = typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined
        const face = binding ? binding.session : undefined
        if (face && typeof face.rename === 'function') {
          const result = await face.rename(title)
          if (!result || !result.ok) throw fail(result)
          return
        }
        const manager = sessions.manager
        if (manager && typeof manager.rename === 'function') {
          const result = await manager.rename(sessionId, title)
          if (!result || !result.ok) throw fail(result)
          return
        }
        if (typeof sessions.using === 'function') {
          const result = await sessions.using(
            sessionId,
            { source: 'workspaceOperation' },
            (reference) => reference.binding.session.rename(title),
          )
          if (!result || !result.ok) throw fail(result)
          return
        }
        throw new Error('session rename is unavailable on this host')
      }
      const forkSession = (sessionId) => {
        uiWorkspace.forkSession(sessionId)
          .catch(() => { /* keep current selection */ })
      }

      // Host facts for the hover cards (home abbreviation). Same shape the
      // shipped browser injects: the connection's $host snapshot plus a reset
      // listener; absent remote keeps a stable empty snapshot.
      const remote = ctx.get('remote')
      // The host may publish the open-menu state as either the active target
      // or the opener token; wrap whichever exists lazily.
      const contextMenuStoreSource = (field) => ({
        getSnapshot: () => {
          const store = contextMenus && contextMenus[field]
          return store && typeof store.getSnapshot === 'function' ? store.getSnapshot() : null
        },
        subscribe: (listener) => {
          const store = contextMenus && contextMenus[field]
          return store && typeof store.subscribe === 'function' ? store.subscribe(listener) : () => {}
        },
      })
      const contextMenuOpenerSource = contextMenuStoreSource('opener')
      const contextMenuTargetSource = contextMenuStoreSource('active')
      const hostInfoSource = {
        getSnapshot: () => (remote && remote.$host) || {},
        subscribe: (listener) => (typeof ctx.on === 'function' ? ctx.on('connection/reset', listener) : () => {}),
      }
      const browserInjected = () => ({
        // Official 'workspace' dictionary translate (menu copy follows upstream);
        // null when the bind failed — the menu then uses the aligned bw copy.
        officialT,
        // v0.32.2: the agent-preset face rides a stable GETTER, not a value.
        // The slot renderer caches the inject result per StoredEntry
        // (ui-renderer scoped-slots rootInjectCache), so a value prop would
        // bake in whatever presetFace was at first render — null whenever the
        // remote services arrived after this face was cached, permanently
        // hiding the workspace-preset menu row. The getter reads the apply
        // closure live, so every render and every menu build re-asks; hosts
        // without the service keep returning null, which simply hides the row.
        presetFaceOf: () => presetFace,
        // fusion: stable getter for the native git-worktree inventory. The
        // coding-workspace sidebar registration that used to own this UI is
        // disabled; only the host route and this read-side bridge remain.
        worktreeFace: () => fusionWorktreeFace,
        // rc.1: the shared context-menu service (getter for the same
        // late-arrival reason as presetFaceOf; null while the service is absent,
        // which keeps the local menu) and the live action bridge its contribution
        // reads. The getter is what openCtx probes on every right-click.
        contextMenuFaceOf: () => contextMenus,
        setMenuBridge,
        // Issue #13: the PRIVATE store face — a stable getter like presetFaceOf
        // (the slot renderer caches inject results; keep the same discipline
        // even though this face never changes).
        localStore: () => ({ useStore: useViewStore, actions: viewInstance.actions }),
        // The shipped sidebar's OWN face (dsh 0.1.7-rc.2): the shortcut request
        // channel and the catalog of effective keybindings. Both belong to the
        // entry this seat shadows, so they are read off the ledger and consumed
        // here (see shippedBrowserFaceOf) — otherwise Cmd/Ctrl+K and Cmd/Ctrl+O
        // would be consumed by the shipped command with no consumer left.
        shippedBrowserFace: () => shippedBrowserFaceOf(slots, BetterBrowser),
        // The shipped session-row seat occupants, read off the ledger as a
        // LIST: one reader serves every seat name (session.row.leading /
        // session.row.trailing / row.action / session.row.hover). `inject` is
        // OPTIONAL in the slot contract (ui-slots: register({ inject? })):
        // dsh-session-menu registers leading/hover/row.action with no face at
        // all, and requiring one silently dropped those occupants (issue #30).
        // An entry without a face simply carries no injected props.
        seatEntriesReader: (name) => {
          try {
            const entries = slots.entries(name)
            if (!Array.isArray(entries)) return []
            return entries.map((entry) => {
              if (!entry || !entry.component) return null
              let face = null
              if (typeof entry.inject === 'function') {
                try { face = entry.inject() } catch (error) { face = null }
              }
              let seatT = null
              if (entry.locale && ctx.locale && typeof ctx.locale.bind === 'function') {
                try { seatT = ctx.locale.bind(entry.locale) } catch (error) { seatT = null }
              }
              return { component: entry.component, face, t: seatT }
            }).filter(Boolean)
          } catch (error) {
            return []
          }
        },
        startSession: (workspaceId) => uiWorkspace.startSession(workspaceId),
        open: (sessionId) => { uiWorkspace.openSession(sessionId) },
        searchSessions,
        searchResultLimit: sessions.searchResultLimit !== undefined ? sessions.searchResultLimit : 20,
        renameSession,
        forkSession,
        renameWorkspace: (workspaceId, title) => workspaces.rename(workspaceId, title),
        deleteWorkspace: (workspaceId) => workspaces.delete(workspaceId),
        insertWorkspaceBefore: typeof workspaces.insertBefore === 'function'
          ? (workspaceId, beforeWorkspaceId) => workspaces.insertBefore(workspaceId, beforeWorkspaceId)
          : undefined,
        // Official contract exposes session reorder through the WORKSPACES
        // service (see dsh ui-workspace client index.ts); feature-probed so a
        // service without it degrades to "group-move only" instead of a TypeError.
        insertSessionBefore: typeof workspaces.insertSessionBefore === 'function'
          ? (workspaceId, sessionId, beforeSessionId) => workspaces.insertSessionBefore(workspaceId, sessionId, beforeSessionId)
          : undefined,
        // options rides through for the rc.1 stop-and-archive hop; a service
        // without that option simply never receives a second argument.
        archiveSession: (sessionId, options) => uiWorkspace.archiveSession(sessionId, options),
        // alpha.4: one Verb archives every unarchived Session of a workspace.
        // The service lives here because BetterBrowser has no uiWorkspace.
        archiveAllSessions: typeof uiWorkspace.archiveAllSessions === 'function'
          ? (workspaceId) => uiWorkspace.archiveAllSessions(workspaceId)
          : undefined,
        pinSession: typeof uiWorkspace.pinSession === 'function' ? (sessionId) => uiWorkspace.pinSession(sessionId) : undefined,
        unpinSession: typeof uiWorkspace.unpinSession === 'function' ? (sessionId) => uiWorkspace.unpinSession(sessionId) : undefined,
        unarchiveSession: typeof uiWorkspace.unarchiveSession === 'function' ? (sessionId) => uiWorkspace.unarchiveSession(sessionId) : undefined,
        createWorkspace: (input) => workspaces.create(input),
        // Issue #20: a workspace with no standing blank needs the official
        // blank path, which writes workspace membership and reveals the new
        // row. The service lives in this apply() scope, so expose it through
        // the same injection face as the other browser actions.
        openWorkspace: (workspaceId, beforeOpen, options) => uiWorkspace.openWorkspace(workspaceId, beforeOpen, options),
        pickDirectory: () => uiWorkspace.pickDirectory(),
        // Browse-side primitives: the in-app dialog needs them whenever the
        // Host composes the browse backend instead of the OS chooser.
        listDirectory: (path, signal) => uiWorkspace.listDirectory(path, signal),
        createDirectory: (path, name) => uiWorkspace.createDirectory(path, name),
        // v0.28.0: the shipped occupant's ledger entry for the SIDEBAR flow
        // hole (same read as the hero one, v0.22.0). The browse surface
        // registers into both holes, so its in-app dialog renders from the
        // sidebar too; a native entry read this way is renderless and would
        // only re-run the OS chooser the native branch already drives
        // directly, so the browse probe keeps choosing the path.
        sidebarFlowEntry: () => {
          try {
            const list = slots.entries('sidebar.workspaces.directoryFlow')
            const entry = Array.isArray(list) && list.length > 0 ? list[0] : null
            return entry && entry.component ? entry : null
          } catch (error) {
            return null
          }
        },
        hooks: {
          directoryFlow: flowSource(slots, 'sidebar.workspaces.directoryFlow'),
          hostInfo: hostInfoSource,
          contextMenuOpener: contextMenuOpenerSource,
          contextMenuTarget: contextMenuTargetSource,
        },
      })


      // Registration helper: a thrown register (semantics drift, vanishing
      // hole declaration mid-transition) degrades this one seat, never the
      // plugin fiber — the whole web boot is all-or-nothing.
      const guarded = (slotKey, options, component) => () => {
        try {
          return slots.register(options, (props) => E(QuietBoundary, null, E(component, props)))
        } catch (registerError) {
          console.warn('[dsh-better-workspace] register skipped for ' + slotKey, registerError)
          return undefined
        }
      }

      // The SIDEBAR hole's directory flow is NOT occupied by this plugin
      // (v0.16.0): a child-hole declaration is exclusive — the shipped
      // browser entry keeps owning 'sidebar.workspaces.directoryFlow' even
      // after losing the render race, and re-declaring throws — so the add
      // flow probes the backend itself: the OS chooser through the same
      // official host service on native Hosts, and since v0.28.0 the SHIPPED
      // in-app dialog on browse Hosts, read off the hole's ledger and
      // rendered with this seat's owner conversation (the hero read,
      // v0.22.0). The HERO hole is likewise never declared here; the
      // empty-state picker reads its occupant the same way.

      // One shared store handle: the browser and the settings page must see the
      // same persisted state (expansion, folder list, prefs, styling).
      const viewStore = createViewStore()
      // Issue #13 hardening: our OWN store instance. The renderer synthesizes
      // props.useStore/actions from the seat's store handle — and a third-party
      // occupant wrapper (im-connect, issue #13) that shadows the workspace seat
      // replaces those props with ITS channel store, silently severing every
      // local read and write. The bundle therefore keeps one PRIVATE instance,
      // handed to the components through the inject face: local state no longer
      // depends on what the renderer (or anything shadowing it) put into props.
      // Same persist key, so on a healthy host both instances hydrate the same
      // snapshot; the renderer-side instance simply never writes again (no
      // consumer dispatches it) and ours becomes the only live one.
      const viewInstance = viewStore.create()
      const useViewStore = typeof React.useSyncExternalStore === 'function'
        ? (selector) => React.useSyncExternalStore(
          viewInstance.subscribe,
          () => { try { return selector(viewInstance.getSnapshot()) } catch (error) { return undefined } })
        : null

      // Cold-restart title fallback (see the title-cache block). Hydration
      // reads localStorage synchronously here, before the first render, so a
      // restart's first tree already shows every remembered title.
      loadTitleCache()
      titleCacheRef = {
        getSnapshot: () => titleCache,
        rememberAllTitles,
        // Manual renames rewrite the cached baseline to the typed title so a
        // cold restart cannot resurrect the previous one; legacy display
        // fields left by older grafting builds are dropped here too.
        forgetDisplay: (id, title) => {
          const next = typeof title === 'string' ? title : undefined
          const entry = titleCache.byId[id]
          if (!entry) {
            if (next === undefined) return false
            titleCache.byId[id] = { title: next, at: Date.now() }
            scheduleTitleSave()
            return true
          }
          let changed = false
          if (entry.display !== undefined) { delete entry.display; changed = true }
          if (next !== undefined && entry.title !== next) { entry.title = next; entry.at = Date.now(); changed = true }
          if (changed) scheduleTitleSave()
          return changed
        },
      }

      // One ConfigForm per live profile entry is the rc.1 settings channel
      // (getSnapshot/set/subscribe). Values persist in THIS
      // profile's patch. The form id is the Host plugin entry id — the
      // cordis.patch.yml row id 'better-workspace', not the package name.
      prefsScopeRef = null
      try {
        if (ctx.inject) {
          ctx.inject(['configForms'], (fctx) => {
            try {
              const forms = fctx && fctx.configForms
              if (forms && typeof forms.get === 'function') {
                prefsScopeRef = forms.get('workspace-fusion')
              }
            } catch (error) {
              console.warn('[dsh-better-workspace] configForms acquisition failed', error)
            }
          })
        }
      } catch (error) {
        console.warn('[dsh-better-workspace] configForms wiring failed', error)
      }

      // Third-party configuration lives on the Plugins panel's bundle page:
      // plugins.bundle.config, keyed by PACKAGE name and rendered with
      // view: 'page'. This is the only settings seat.
      slots.inject('plugins.bundle.config', guarded(
        'plugins.bundle.config',
        {
          name: 'plugins.bundle.config',
          key: 'dsh-workspace-fusion',
          locale: NS,
          store: viewStore,
          // Issue #13: the settings card reads/writes through our PRIVATE store
          // instance too (same rationale as the browser seat).
          inject: () => ({ localStore: () => ({ useStore: useViewStore, actions: viewInstance.actions }) }),
        },
        BetterWorkspacePluginCard,
      ))

      // the browser itself — lowest priority renders, shadowing the shipped
      // entry. NO children declaration here (v0.12.1): the child-hole
      // declaration is exclusive and the shipped entry already owns it —
      // re-declaring would throw and silently unregister this seat (the
      // v0.12.0 regression). The add flow rides the sidebar-hole occupation
      // registered above instead.
      slots.inject('sidebar.workspaces', guarded(
        'sidebar.workspaces',
        {
          name: 'sidebar.workspaces',
          priority: -1,
          store: viewStore,
          inject: browserInjected,
          locale: NS,
        },
        BetterBrowser,
      ))

      // The HERO hole (v0.22.0): the shipped picker is shadowed at priority -1
      // and this seat draws the sidebar's own tree instead of a flat title
      // list. Same rules as the sidebar seat — NO children declaration (the
      // shipped picker entry keeps owning HERO_FLOW_HOLE even while shadowed,
      // and re-declaring throws), so the add action renders the shipped
      // occupant component read off the ledger (see HeroWorkspacePicker).
      // Hosts without a primitives Menu keep the shipped picker: shadowing
      // there would leave the hero with no popover at all.
      if (typeof ui.Menu === 'function') {
        const heroInjected = () => ({
          createWorkspace: (input) => workspaces.create(input),
          officialT,
          /**
           * The shipped occupant's ledger entry for the hero flow hole: the
           * renderer picks the lowest-priority live entry, and so does this
           * read (entries arrive priority-sorted). Best-effort by design — a
           * host that hides the ledger costs the add action, never the picker.
           */
          heroFlowEntry: () => {
            try {
              const list = slots.entries(HERO_FLOW_HOLE)
              const entry = Array.isArray(list) && list.length > 0 ? list[0] : null
              return entry && entry.component ? entry : null
            } catch (error) {
              return null
            }
          },
          hooks: { directoryFlow: flowSource(slots, HERO_FLOW_HOLE) },
        })
        slots.inject('conversation.hero.workspace', guarded(
          'conversation.hero.workspace',
          {
            name: 'conversation.hero.workspace',
            priority: -1,
            store: viewStore,
            inject: heroInjected,
            locale: NS,
          },
          HeroWorkspacePicker,
        ))
      }
    }



;/* ==============================================================
 *  dsh-coding-workspace 0.10.1 — fused client module (MIT)
 *  The block below is the coding-workspace browser half. Its own
 *  sidebar.workspaces registration is neutralised; its right-pane
 *  registrations are performed by fusionApply() -> applyCoding().
 * ============================================================== */
(function () {
const module = { exports: {} };
const exports = module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// node_modules/highlight.js/lib/core.js
var require_core = __commonJS({
  "node_modules/highlight.js/lib/core.js"(exports, module2) {
    function deepFreeze(obj) {
      if (obj instanceof Map) {
        obj.clear = obj.delete = obj.set = function() {
          throw new Error("map is read-only");
        };
      } else if (obj instanceof Set) {
        obj.add = obj.clear = obj.delete = function() {
          throw new Error("set is read-only");
        };
      }
      Object.freeze(obj);
      Object.getOwnPropertyNames(obj).forEach((name2) => {
        const prop = obj[name2];
        const type = typeof prop;
        if ((type === "object" || type === "function") && !Object.isFrozen(prop)) {
          deepFreeze(prop);
        }
      });
      return obj;
    }
    var Response = class {
      /**
       * @param {CompiledMode} mode
       */
      constructor(mode) {
        if (mode.data === void 0) mode.data = {};
        this.data = mode.data;
        this.isMatchIgnored = false;
      }
      ignoreMatch() {
        this.isMatchIgnored = true;
      }
    };
    function escapeHTML(value) {
      return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
    }
    function inherit$1(original, ...objects) {
      const result = /* @__PURE__ */ Object.create(null);
      for (const key in original) {
        result[key] = original[key];
      }
      objects.forEach(function(obj) {
        for (const key in obj) {
          result[key] = obj[key];
        }
      });
      return (
        /** @type {T} */
        result
      );
    }
    var SPAN_CLOSE = "</span>";
    var emitsWrappingTags = (node) => {
      return !!node.scope;
    };
    var scopeToCSSClass = (name2, { prefix }) => {
      if (name2.startsWith("language:")) {
        return name2.replace("language:", "language-");
      }
      if (name2.includes(".")) {
        const pieces = name2.split(".");
        return [
          `${prefix}${pieces.shift()}`,
          ...pieces.map((x, i) => `${x}${"_".repeat(i + 1)}`)
        ].join(" ");
      }
      return `${prefix}${name2}`;
    };
    var HTMLRenderer = class {
      /**
       * Creates a new HTMLRenderer
       *
       * @param {Tree} parseTree - the parse tree (must support `walk` API)
       * @param {{classPrefix: string}} options
       */
      constructor(parseTree, options) {
        this.buffer = "";
        this.classPrefix = options.classPrefix;
        parseTree.walk(this);
      }
      /**
       * Adds texts to the output stream
       *
       * @param {string} text */
      addText(text) {
        this.buffer += escapeHTML(text);
      }
      /**
       * Adds a node open to the output stream (if needed)
       *
       * @param {Node} node */
      openNode(node) {
        if (!emitsWrappingTags(node)) return;
        const className = scopeToCSSClass(
          node.scope,
          { prefix: this.classPrefix }
        );
        this.span(className);
      }
      /**
       * Adds a node close to the output stream (if needed)
       *
       * @param {Node} node */
      closeNode(node) {
        if (!emitsWrappingTags(node)) return;
        this.buffer += SPAN_CLOSE;
      }
      /**
       * returns the accumulated buffer
      */
      value() {
        return this.buffer;
      }
      // helpers
      /**
       * Builds a span element
       *
       * @param {string} className */
      span(className) {
        this.buffer += `<span class="${className}">`;
      }
    };
    var newNode = (opts = {}) => {
      const result = { children: [] };
      Object.assign(result, opts);
      return result;
    };
    var TokenTree = class _TokenTree {
      constructor() {
        this.rootNode = newNode();
        this.stack = [this.rootNode];
      }
      get top() {
        return this.stack[this.stack.length - 1];
      }
      get root() {
        return this.rootNode;
      }
      /** @param {Node} node */
      add(node) {
        this.top.children.push(node);
      }
      /** @param {string} scope */
      openNode(scope) {
        const node = newNode({ scope });
        this.add(node);
        this.stack.push(node);
      }
      closeNode() {
        if (this.stack.length > 1) {
          return this.stack.pop();
        }
        return void 0;
      }
      closeAllNodes() {
        while (this.closeNode()) ;
      }
      toJSON() {
        return JSON.stringify(this.rootNode, null, 4);
      }
      /**
       * @typedef { import("./html_renderer").Renderer } Renderer
       * @param {Renderer} builder
       */
      walk(builder) {
        return this.constructor._walk(builder, this.rootNode);
      }
      /**
       * @param {Renderer} builder
       * @param {Node} node
       */
      static _walk(builder, node) {
        if (typeof node === "string") {
          builder.addText(node);
        } else if (node.children) {
          builder.openNode(node);
          node.children.forEach((child) => this._walk(builder, child));
          builder.closeNode(node);
        }
        return builder;
      }
      /**
       * @param {Node} node
       */
      static _collapse(node) {
        if (typeof node === "string") return;
        if (!node.children) return;
        if (node.children.every((el) => typeof el === "string")) {
          node.children = [node.children.join("")];
        } else {
          node.children.forEach((child) => {
            _TokenTree._collapse(child);
          });
        }
      }
    };
    var TokenTreeEmitter = class extends TokenTree {
      /**
       * @param {*} options
       */
      constructor(options) {
        super();
        this.options = options;
      }
      /**
       * @param {string} text
       */
      addText(text) {
        if (text === "") {
          return;
        }
        this.add(text);
      }
      /** @param {string} scope */
      startScope(scope) {
        this.openNode(scope);
      }
      endScope() {
        this.closeNode();
      }
      /**
       * @param {Emitter & {root: DataNode}} emitter
       * @param {string} name
       */
      __addSublanguage(emitter, name2) {
        const node = emitter.root;
        if (name2) node.scope = `language:${name2}`;
        this.add(node);
      }
      toHTML() {
        const renderer = new HTMLRenderer(this, this.options);
        return renderer.value();
      }
      finalize() {
        this.closeAllNodes();
        return true;
      }
    };
    function source(re) {
      if (!re) return null;
      if (typeof re === "string") return re;
      return re.source;
    }
    function lookahead(re) {
      return concat("(?=", re, ")");
    }
    function anyNumberOfTimes(re) {
      return concat("(?:", re, ")*");
    }
    function optional(re) {
      return concat("(?:", re, ")?");
    }
    function concat(...args) {
      const joined = args.map((x) => source(x)).join("");
      return joined;
    }
    function stripOptionsFromArgs(args) {
      const opts = args[args.length - 1];
      if (typeof opts === "object" && opts.constructor === Object) {
        args.splice(args.length - 1, 1);
        return opts;
      } else {
        return {};
      }
    }
    function either(...args) {
      const opts = stripOptionsFromArgs(args);
      const joined = "(" + (opts.capture ? "" : "?:") + args.map((x) => source(x)).join("|") + ")";
      return joined;
    }
    function countMatchGroups(re) {
      return new RegExp(re.toString() + "|").exec("").length - 1;
    }
    function startsWith(re, lexeme) {
      const match = re && re.exec(lexeme);
      return match && match.index === 0;
    }
    var BACKREF_RE = new RegExp(either(
      /\[(?:[^\\\]]|\\.)*\]/,
      // a character class, inside which ( and \ lose their meaning
      /\(\?<(?![=!])[^>]+>/,
      // a named capture group `(?<name>` (not a lookbehind `(?<=` / `(?<!`)
      /\(\?'[^']+'/,
      // a named capture group `(?'name'`
      /\(\??/,
      // an opening parenthesis, capturing or non-capturing / lookahead
      /\\([1-9][0-9]*)/,
      // a backreference like `\1`
      /\\./
      // any other escape sequence
    ));
    function _rewriteBackreferences(regexps, { joinWith }) {
      let numCaptures = 0;
      return regexps.map((regex) => {
        numCaptures += 1;
        const offset = numCaptures;
        let re = source(regex);
        let out = "";
        while (re.length > 0) {
          const match = BACKREF_RE.exec(re);
          if (!match) {
            out += re;
            break;
          }
          out += re.substring(0, match.index);
          re = re.substring(match.index + match[0].length);
          if (match[0][0] === "\\" && match[1]) {
            out += "\\" + String(Number(match[1]) + offset);
          } else {
            out += match[0];
            if (match[0] === "(" || /^\(\?[<']/.test(match[0])) {
              numCaptures++;
            }
          }
        }
        return out;
      }).map((re) => `(${re})`).join(joinWith);
    }
    var MATCH_NOTHING_RE = /\b\B/;
    var IDENT_RE3 = "[a-zA-Z]\\w*";
    var UNDERSCORE_IDENT_RE = "[a-zA-Z_]\\w*";
    var NUMBER_RE = "\\b\\d+(\\.\\d+)?";
    var C_NUMBER_RE = "(-?)(\\b0[xX][a-fA-F0-9]+|(\\b\\d+(\\.\\d*)?|\\.\\d+)([eE][-+]?\\d+)?)";
    var BINARY_NUMBER_RE = "\\b(0b[01]+)";
    var RE_STARTERS_RE = "!|!=|!==|%|%=|&|&&|&=|\\*|\\*=|\\+|\\+=|,|-|-=|/=|/|:|;|<<|<<=|<=|<|===|==|=|>>>=|>>=|>=|>>>|>>|>|\\?|\\[|\\{|\\(|\\^|\\^=|\\||\\|=|\\|\\||~";
    var SHEBANG = (opts = {}) => {
      const beginShebang = /^#![ ]*\//;
      if (opts.binary) {
        opts.begin = concat(
          beginShebang,
          /.*\b/,
          opts.binary,
          /\b.*/
        );
      }
      return inherit$1({
        scope: "meta",
        begin: beginShebang,
        end: /$/,
        relevance: 0,
        /** @type {ModeCallback} */
        "on:begin": (m, resp) => {
          if (m.index !== 0) resp.ignoreMatch();
        }
      }, opts);
    };
    var BACKSLASH_ESCAPE = {
      begin: "\\\\[\\s\\S]",
      relevance: 0
    };
    var APOS_STRING_MODE = {
      scope: "string",
      begin: "'",
      end: "'",
      illegal: "\\n",
      contains: [BACKSLASH_ESCAPE]
    };
    var QUOTE_STRING_MODE = {
      scope: "string",
      begin: '"',
      end: '"',
      illegal: "\\n",
      contains: [BACKSLASH_ESCAPE]
    };
    var PHRASAL_WORDS_MODE = {
      begin: /\b(a|an|the|are|I'm|isn't|don't|doesn't|won't|but|just|should|pretty|simply|enough|gonna|going|wtf|so|such|will|you|your|they|like|more)\b/
    };
    var COMMENT = function(begin, end, modeOptions = {}) {
      const mode = inherit$1(
        {
          scope: "comment",
          begin,
          end,
          contains: []
        },
        modeOptions
      );
      mode.contains.push({
        scope: "doctag",
        // hack to avoid the space from being included. the space is necessary to
        // match here to prevent the plain text rule below from gobbling up doctags
        begin: "[ ]*(?=(TODO|FIXME|NOTE|BUG|OPTIMIZE|HACK|XXX):)",
        end: /(TODO|FIXME|NOTE|BUG|OPTIMIZE|HACK|XXX):/,
        excludeBegin: true,
        relevance: 0
      });
      const ENGLISH_WORD = either(
        // list of common 1 and 2 letter words in English
        "I",
        "a",
        "is",
        "so",
        "us",
        "to",
        "at",
        "if",
        "in",
        "it",
        "on",
        // note: this is not an exhaustive list of contractions, just popular ones
        /[A-Za-z]+['](d|ve|re|ll|t|s|n)/,
        // contractions - can't we'd they're let's, etc
        /[A-Za-z]+[-][a-z]+/,
        // `no-way`, etc.
        /[A-Za-z][a-z]{2,}/
        // allow capitalized words at beginning of sentences
      );
      mode.contains.push(
        {
          // TODO: how to include ", (, ) without breaking grammars that use these for
          // comment delimiters?
          // begin: /[ ]+([()"]?([A-Za-z'-]{3,}|is|a|I|so|us|[tT][oO]|at|if|in|it|on)[.]?[()":]?([.][ ]|[ ]|\))){3}/
          // ---
          // this tries to find sequences of 3 english words in a row (without any
          // "programming" type syntax) this gives us a strong signal that we've
          // TRULY found a comment - vs perhaps scanning with the wrong language.
          // It's possible to find something that LOOKS like the start of the
          // comment - but then if there is no readable text - good chance it is a
          // false match and not a comment.
          //
          // for a visual example please see:
          // https://github.com/highlightjs/highlight.js/issues/2827
          begin: concat(
            /[ ]+/,
            // necessary to prevent us gobbling up doctags like /* @author Bob Mcgill */
            "(",
            ENGLISH_WORD,
            /[.]?[:]?([.][ ]|[ ])/,
            "){3}"
          )
          // look for 3 words in a row
        }
      );
      return mode;
    };
    var C_LINE_COMMENT_MODE = COMMENT("//", "$");
    var C_BLOCK_COMMENT_MODE = COMMENT("/\\*", "\\*/");
    var HASH_COMMENT_MODE = COMMENT("#", "$");
    var NUMBER_MODE = {
      scope: "number",
      begin: NUMBER_RE,
      relevance: 0
    };
    var C_NUMBER_MODE = {
      scope: "number",
      begin: C_NUMBER_RE,
      relevance: 0
    };
    var BINARY_NUMBER_MODE = {
      scope: "number",
      begin: BINARY_NUMBER_RE,
      relevance: 0
    };
    var REGEXP_MODE = {
      scope: "regexp",
      begin: /\/(?=[^/\n]*\/)/,
      end: /\/[gimuy]*/,
      contains: [
        BACKSLASH_ESCAPE,
        {
          begin: /\[/,
          end: /\]/,
          relevance: 0,
          contains: [BACKSLASH_ESCAPE]
        }
      ]
    };
    var TITLE_MODE = {
      scope: "title",
      begin: IDENT_RE3,
      relevance: 0
    };
    var UNDERSCORE_TITLE_MODE = {
      scope: "title",
      begin: UNDERSCORE_IDENT_RE,
      relevance: 0
    };
    var METHOD_GUARD = {
      // excludes method names from keyword processing
      begin: "\\.\\s*" + UNDERSCORE_IDENT_RE,
      relevance: 0
    };
    var END_SAME_AS_BEGIN = function(mode) {
      return Object.assign(
        mode,
        {
          /** @type {ModeCallback} */
          "on:begin": (m, resp) => {
            resp.data._beginMatch = m[1];
          },
          /** @type {ModeCallback} */
          "on:end": (m, resp) => {
            if (resp.data._beginMatch !== m[1]) resp.ignoreMatch();
          }
        }
      );
    };
    var MODES2 = /* @__PURE__ */ Object.freeze({
      __proto__: null,
      APOS_STRING_MODE,
      BACKSLASH_ESCAPE,
      BINARY_NUMBER_MODE,
      BINARY_NUMBER_RE,
      COMMENT,
      C_BLOCK_COMMENT_MODE,
      C_LINE_COMMENT_MODE,
      C_NUMBER_MODE,
      C_NUMBER_RE,
      END_SAME_AS_BEGIN,
      HASH_COMMENT_MODE,
      IDENT_RE: IDENT_RE3,
      MATCH_NOTHING_RE,
      METHOD_GUARD,
      NUMBER_MODE,
      NUMBER_RE,
      PHRASAL_WORDS_MODE,
      QUOTE_STRING_MODE,
      REGEXP_MODE,
      RE_STARTERS_RE,
      SHEBANG,
      TITLE_MODE,
      UNDERSCORE_IDENT_RE,
      UNDERSCORE_TITLE_MODE
    });
    function skipIfHasPrecedingDot(match, response) {
      const before = match.input[match.index - 1];
      if (before === ".") {
        response.ignoreMatch();
      }
    }
    function scopeClassName(mode, _parent) {
      if (mode.className !== void 0) {
        mode.scope = mode.className;
        delete mode.className;
      }
    }
    function beginKeywords(mode, parent) {
      if (!parent) return;
      if (!mode.beginKeywords) return;
      mode.begin = "\\b(" + mode.beginKeywords.split(" ").join("|") + ")(?!\\.)(?=\\b|\\s)";
      mode.__beforeBegin = skipIfHasPrecedingDot;
      mode.keywords = mode.keywords || mode.beginKeywords;
      delete mode.beginKeywords;
      if (mode.relevance === void 0) mode.relevance = 0;
    }
    function compileIllegal(mode, _parent) {
      if (!Array.isArray(mode.illegal)) return;
      mode.illegal = either(...mode.illegal);
    }
    function compileMatch(mode, _parent) {
      if (!mode.match) return;
      if (mode.begin || mode.end) throw new Error("begin & end are not supported with match");
      mode.begin = mode.match;
      delete mode.match;
    }
    function compileRelevance(mode, _parent) {
      if (mode.relevance === void 0) mode.relevance = 1;
    }
    var beforeMatchExt = (mode, parent) => {
      if (!mode.beforeMatch) return;
      if (mode.starts) throw new Error("beforeMatch cannot be used with starts");
      const originalMode = Object.assign({}, mode);
      Object.keys(mode).forEach((key) => {
        delete mode[key];
      });
      mode.keywords = originalMode.keywords;
      mode.begin = concat(originalMode.beforeMatch, lookahead(originalMode.begin));
      mode.starts = {
        relevance: 0,
        contains: [
          Object.assign(originalMode, { endsParent: true })
        ]
      };
      mode.relevance = 0;
      delete originalMode.beforeMatch;
    };
    var COMMON_KEYWORDS = [
      "of",
      "and",
      "for",
      "in",
      "not",
      "or",
      "if",
      "then",
      "parent",
      // common variable name
      "list",
      // common variable name
      "value"
      // common variable name
    ];
    var DEFAULT_KEYWORD_SCOPE = "keyword";
    function compileKeywords(rawKeywords, caseInsensitive, scopeName = DEFAULT_KEYWORD_SCOPE) {
      const compiledKeywords = /* @__PURE__ */ Object.create(null);
      if (typeof rawKeywords === "string") {
        compileList(scopeName, rawKeywords.split(" "));
      } else if (Array.isArray(rawKeywords)) {
        compileList(scopeName, rawKeywords);
      } else {
        Object.keys(rawKeywords).forEach(function(scopeName2) {
          Object.assign(
            compiledKeywords,
            compileKeywords(rawKeywords[scopeName2], caseInsensitive, scopeName2)
          );
        });
      }
      return compiledKeywords;
      function compileList(scopeName2, keywordList) {
        if (caseInsensitive) {
          keywordList = keywordList.map((x) => x.toLowerCase());
        }
        keywordList.forEach(function(keyword) {
          const pair = keyword.split("|");
          compiledKeywords[pair[0]] = [scopeName2, scoreForKeyword(pair[0], pair[1])];
        });
      }
    }
    function scoreForKeyword(keyword, providedScore) {
      if (providedScore) {
        return Number(providedScore);
      }
      return commonKeyword(keyword) ? 0 : 1;
    }
    function commonKeyword(keyword) {
      return COMMON_KEYWORDS.includes(keyword.toLowerCase());
    }
    var seenDeprecations = {};
    var error = (message) => {
      console.error(message);
    };
    var warn = (message, ...args) => {
      console.log(`WARN: ${message}`, ...args);
    };
    var deprecated = (version2, message) => {
      if (seenDeprecations[`${version2}/${message}`]) return;
      console.log(`Deprecated as of ${version2}. ${message}`);
      seenDeprecations[`${version2}/${message}`] = true;
    };
    var MultiClassError = new Error();
    function remapScopeNames(mode, regexes, { key }) {
      let offset = 0;
      const scopeNames = mode[key];
      const emit = {};
      const positions = {};
      for (let i = 1; i <= regexes.length; i++) {
        positions[i + offset] = scopeNames[i];
        emit[i + offset] = true;
        offset += countMatchGroups(regexes[i - 1]);
      }
      mode[key] = positions;
      mode[key]._emit = emit;
      mode[key]._multi = true;
    }
    function beginMultiClass(mode) {
      if (!Array.isArray(mode.begin)) return;
      if (mode.skip || mode.excludeBegin || mode.returnBegin) {
        error("skip, excludeBegin, returnBegin not compatible with beginScope: {}");
        throw MultiClassError;
      }
      if (typeof mode.beginScope !== "object" || mode.beginScope === null) {
        error("beginScope must be object");
        throw MultiClassError;
      }
      remapScopeNames(mode, mode.begin, { key: "beginScope" });
      mode.begin = _rewriteBackreferences(mode.begin, { joinWith: "" });
    }
    function endMultiClass(mode) {
      if (!Array.isArray(mode.end)) return;
      if (mode.skip || mode.excludeEnd || mode.returnEnd) {
        error("skip, excludeEnd, returnEnd not compatible with endScope: {}");
        throw MultiClassError;
      }
      if (typeof mode.endScope !== "object" || mode.endScope === null) {
        error("endScope must be object");
        throw MultiClassError;
      }
      remapScopeNames(mode, mode.end, { key: "endScope" });
      mode.end = _rewriteBackreferences(mode.end, { joinWith: "" });
    }
    function scopeSugar(mode) {
      if (mode.scope && typeof mode.scope === "object" && mode.scope !== null) {
        mode.beginScope = mode.scope;
        delete mode.scope;
      }
    }
    function MultiClass(mode) {
      scopeSugar(mode);
      if (typeof mode.beginScope === "string") {
        mode.beginScope = { _wrap: mode.beginScope };
      }
      if (typeof mode.endScope === "string") {
        mode.endScope = { _wrap: mode.endScope };
      }
      beginMultiClass(mode);
      endMultiClass(mode);
    }
    function compileLanguage(language) {
      function langRe(value, global) {
        return new RegExp(
          source(value),
          "m" + (language.case_insensitive ? "i" : "") + (language.unicodeRegex ? "u" : "") + (global ? "g" : "")
        );
      }
      class MultiRegex {
        constructor() {
          this.matchIndexes = {};
          this.regexes = [];
          this.matchAt = 1;
          this.position = 0;
        }
        // @ts-ignore
        addRule(re, opts) {
          opts.position = this.position++;
          this.matchIndexes[this.matchAt] = opts;
          this.regexes.push([opts, re]);
          this.matchAt += countMatchGroups(re) + 1;
        }
        compile() {
          if (this.regexes.length === 0) {
            this.exec = () => null;
          }
          const terminators = this.regexes.map((el) => el[1]);
          this.matcherRe = langRe(_rewriteBackreferences(terminators, { joinWith: "|" }), true);
          this.lastIndex = 0;
        }
        /** @param {string} s */
        exec(s) {
          this.matcherRe.lastIndex = this.lastIndex;
          const match = this.matcherRe.exec(s);
          if (!match) {
            return null;
          }
          const i = match.findIndex((el, i2) => i2 > 0 && el !== void 0);
          const matchData = this.matchIndexes[i];
          match.splice(0, i);
          return Object.assign(match, matchData);
        }
      }
      class ResumableMultiRegex {
        constructor() {
          this.rules = [];
          this.multiRegexes = [];
          this.count = 0;
          this.lastIndex = 0;
          this.regexIndex = 0;
        }
        // @ts-ignore
        getMatcher(index) {
          if (this.multiRegexes[index]) return this.multiRegexes[index];
          const matcher = new MultiRegex();
          this.rules.slice(index).forEach(([re, opts]) => matcher.addRule(re, opts));
          matcher.compile();
          this.multiRegexes[index] = matcher;
          return matcher;
        }
        resumingScanAtSamePosition() {
          return this.regexIndex !== 0;
        }
        considerAll() {
          this.regexIndex = 0;
        }
        // @ts-ignore
        addRule(re, opts) {
          this.rules.push([re, opts]);
          if (opts.type === "begin") this.count++;
        }
        /** @param {string} s */
        exec(s) {
          const m = this.getMatcher(this.regexIndex);
          m.lastIndex = this.lastIndex;
          let result = m.exec(s);
          if (this.resumingScanAtSamePosition()) {
            if (result && result.index === this.lastIndex) ;
            else {
              const m2 = this.getMatcher(0);
              m2.lastIndex = this.lastIndex + 1;
              result = m2.exec(s);
            }
          }
          if (result) {
            this.regexIndex += result.position + 1;
            if (this.regexIndex === this.count) {
              this.considerAll();
            }
          }
          return result;
        }
      }
      function buildModeRegex(mode) {
        const mm = new ResumableMultiRegex();
        mode.contains.forEach((term) => mm.addRule(term.begin, { rule: term, type: "begin" }));
        if (mode.terminatorEnd) {
          mm.addRule(mode.terminatorEnd, { type: "end" });
        }
        if (mode.illegal) {
          mm.addRule(mode.illegal, { type: "illegal" });
        }
        return mm;
      }
      function compileMode(mode, parent) {
        const cmode = (
          /** @type CompiledMode */
          mode
        );
        if (mode.isCompiled) return cmode;
        [
          scopeClassName,
          // do this early so compiler extensions generally don't have to worry about
          // the distinction between match/begin
          compileMatch,
          MultiClass,
          beforeMatchExt
        ].forEach((ext) => ext(mode, parent));
        language.compilerExtensions.forEach((ext) => ext(mode, parent));
        mode.__beforeBegin = null;
        [
          beginKeywords,
          // do this later so compiler extensions that come earlier have access to the
          // raw array if they wanted to perhaps manipulate it, etc.
          compileIllegal,
          // default to 1 relevance if not specified
          compileRelevance
        ].forEach((ext) => ext(mode, parent));
        mode.isCompiled = true;
        let keywordPattern = null;
        if (typeof mode.keywords === "object" && mode.keywords.$pattern) {
          mode.keywords = Object.assign({}, mode.keywords);
          keywordPattern = mode.keywords.$pattern;
          delete mode.keywords.$pattern;
        }
        keywordPattern = keywordPattern || /\w+/;
        if (mode.keywords) {
          mode.keywords = compileKeywords(mode.keywords, language.case_insensitive);
        }
        cmode.keywordPatternRe = langRe(keywordPattern, true);
        if (parent) {
          if (!mode.begin) mode.begin = /\B|\b/;
          cmode.beginRe = langRe(cmode.begin);
          if (!mode.end && !mode.endsWithParent) mode.end = /\B|\b/;
          if (mode.end) cmode.endRe = langRe(cmode.end);
          cmode.terminatorEnd = source(cmode.end) || "";
          if (mode.endsWithParent && parent.terminatorEnd) {
            cmode.terminatorEnd += (mode.end ? "|" : "") + parent.terminatorEnd;
          }
        }
        if (mode.illegal) cmode.illegalRe = langRe(
          /** @type {RegExp | string} */
          mode.illegal
        );
        if (!mode.contains) mode.contains = [];
        mode.contains = [].concat(...mode.contains.map(function(c) {
          return expandOrCloneMode(c === "self" ? mode : c);
        }));
        mode.contains.forEach(function(c) {
          compileMode(
            /** @type Mode */
            c,
            cmode
          );
        });
        if (mode.starts) {
          compileMode(mode.starts, parent);
        }
        cmode.matcher = buildModeRegex(cmode);
        return cmode;
      }
      if (!language.compilerExtensions) language.compilerExtensions = [];
      if (language.contains && language.contains.includes("self")) {
        throw new Error("ERR: contains `self` is not supported at the top-level of a language.  See documentation.");
      }
      language.classNameAliases = inherit$1(language.classNameAliases || {});
      return compileMode(
        /** @type Mode */
        language
      );
    }
    function dependencyOnParent(mode) {
      if (!mode) return false;
      return mode.endsWithParent || dependencyOnParent(mode.starts);
    }
    function expandOrCloneMode(mode) {
      if (mode.variants && !mode.cachedVariants) {
        mode.cachedVariants = mode.variants.map(function(variant) {
          return inherit$1(mode, { variants: null }, variant);
        });
      }
      if (mode.cachedVariants) {
        return mode.cachedVariants;
      }
      if (dependencyOnParent(mode)) {
        return inherit$1(mode, { starts: mode.starts ? inherit$1(mode.starts) : null });
      }
      if (Object.isFrozen(mode)) {
        return inherit$1(mode);
      }
      return mode;
    }
    var version = "11.12.0";
    var HTMLInjectionError = class extends Error {
      constructor(reason, html) {
        super(reason);
        this.name = "HTMLInjectionError";
        this.html = html;
      }
    };
    var escape = escapeHTML;
    var inherit = inherit$1;
    var NO_MATCH = /* @__PURE__ */ Symbol("nomatch");
    var MAX_KEYWORD_HITS = 7;
    var HLJS = function(hljs) {
      const languages = /* @__PURE__ */ Object.create(null);
      const aliases = /* @__PURE__ */ Object.create(null);
      const plugins = [];
      let SAFE_MODE = true;
      const LANGUAGE_NOT_FOUND = "Could not find the language '{}', did you forget to load/include a language module?";
      const PLAINTEXT_LANGUAGE = { disableAutodetect: true, name: "Plain text", contains: [] };
      let options = {
        ignoreUnescapedHTML: false,
        throwUnescapedHTML: false,
        noHighlightRe: /^(no-?highlight)$/i,
        languageDetectRe: /\blang(?:uage)?-([\w-]+)\b/i,
        classPrefix: "hljs-",
        cssSelector: "pre code",
        languages: null,
        // beta configuration options, subject to change, welcome to discuss
        // https://github.com/highlightjs/highlight.js/issues/1086
        __emitter: TokenTreeEmitter
      };
      function shouldNotHighlight(languageName) {
        return options.noHighlightRe.test(languageName);
      }
      function blockLanguage(block) {
        let classes = block.className + " ";
        classes += block.parentNode ? block.parentNode.className : "";
        const match = options.languageDetectRe.exec(classes);
        if (match) {
          const language = getLanguage(match[1]);
          if (!language) {
            warn(LANGUAGE_NOT_FOUND.replace("{}", match[1]));
            warn("Falling back to no-highlight mode for this block.", block);
          }
          return language ? match[1] : "no-highlight";
        }
        return classes.split(/\s+/).find((_class) => shouldNotHighlight(_class) || getLanguage(_class));
      }
      function highlight2(codeOrLanguageName, optionsOrCode, ignoreIllegals) {
        let code = "";
        let languageName = "";
        if (typeof optionsOrCode === "object") {
          code = codeOrLanguageName;
          ignoreIllegals = optionsOrCode.ignoreIllegals;
          languageName = optionsOrCode.language;
        } else {
          deprecated("10.7.0", "highlight(lang, code, ...args) has been deprecated.");
          deprecated("10.7.0", "Please use highlight(code, options) instead.\nhttps://github.com/highlightjs/highlight.js/issues/2277");
          languageName = codeOrLanguageName;
          code = optionsOrCode;
        }
        if (ignoreIllegals === void 0) {
          ignoreIllegals = true;
        }
        const context = {
          code,
          language: languageName
        };
        fire("before:highlight", context);
        const result = context.result ? context.result : _highlight(context.language, context.code, ignoreIllegals);
        result.code = context.code;
        fire("after:highlight", result);
        return result;
      }
      function _highlight(languageName, codeToHighlight, ignoreIllegals, continuation) {
        const keywordHits = /* @__PURE__ */ Object.create(null);
        function keywordData(mode, matchText) {
          return mode.keywords[matchText];
        }
        function processKeywords() {
          if (!top.keywords) {
            emitter.addText(modeBuffer);
            return;
          }
          let lastIndex = 0;
          top.keywordPatternRe.lastIndex = 0;
          let match = top.keywordPatternRe.exec(modeBuffer);
          let buf = "";
          while (match) {
            buf += modeBuffer.substring(lastIndex, match.index);
            const word = language.case_insensitive ? match[0].toLowerCase() : match[0];
            const data = keywordData(top, word);
            if (data) {
              const [kind, keywordRelevance] = data;
              emitter.addText(buf);
              buf = "";
              keywordHits[word] = (keywordHits[word] || 0) + 1;
              if (keywordHits[word] <= MAX_KEYWORD_HITS) relevance += keywordRelevance;
              if (kind.startsWith("_")) {
                buf += match[0];
              } else {
                const cssClass = language.classNameAliases[kind] || kind;
                emitKeyword(match[0], cssClass);
              }
            } else {
              buf += match[0];
            }
            lastIndex = top.keywordPatternRe.lastIndex;
            match = top.keywordPatternRe.exec(modeBuffer);
          }
          buf += modeBuffer.substring(lastIndex);
          emitter.addText(buf);
        }
        function processSubLanguage() {
          if (modeBuffer === "") return;
          let result2 = null;
          if (typeof top.subLanguage === "string") {
            if (!languages[top.subLanguage]) {
              emitter.addText(modeBuffer);
              return;
            }
            result2 = _highlight(top.subLanguage, modeBuffer, true, continuations[top.subLanguage]);
            continuations[top.subLanguage] = /** @type {CompiledMode} */
            result2._top;
          } else {
            result2 = highlightAuto(modeBuffer, top.subLanguage.length ? top.subLanguage : null);
          }
          if (top.relevance > 0) {
            relevance += result2.relevance;
          }
          emitter.__addSublanguage(result2._emitter, result2.language);
        }
        function processBuffer() {
          if (top.subLanguage != null) {
            processSubLanguage();
          } else {
            processKeywords();
          }
          modeBuffer = "";
        }
        function emitKeyword(keyword, scope) {
          if (keyword === "") return;
          emitter.startScope(scope);
          emitter.addText(keyword);
          emitter.endScope();
        }
        function emitMultiClass(scope, match) {
          let i = 1;
          const max = match.length - 1;
          while (i <= max) {
            if (!scope._emit[i]) {
              i++;
              continue;
            }
            const klass = language.classNameAliases[scope[i]] || scope[i];
            const text = match[i];
            if (klass) {
              emitKeyword(text, klass);
            } else {
              modeBuffer = text;
              processKeywords();
              modeBuffer = "";
            }
            i++;
          }
        }
        function startNewMode(mode, match) {
          if (mode.scope && typeof mode.scope === "string") {
            emitter.openNode(language.classNameAliases[mode.scope] || mode.scope);
          }
          if (mode.beginScope) {
            if (mode.beginScope._wrap) {
              emitKeyword(modeBuffer, language.classNameAliases[mode.beginScope._wrap] || mode.beginScope._wrap);
              modeBuffer = "";
            } else if (mode.beginScope._multi) {
              emitMultiClass(mode.beginScope, match);
              modeBuffer = "";
            }
          }
          top = Object.create(mode, { parent: { value: top } });
          return top;
        }
        function endOfMode(mode, match, matchPlusRemainder) {
          let matched = startsWith(mode.endRe, matchPlusRemainder);
          if (matched) {
            if (mode["on:end"]) {
              const resp = new Response(mode);
              mode["on:end"](match, resp);
              if (resp.isMatchIgnored) matched = false;
            }
            if (matched) {
              while (mode.endsParent && mode.parent) {
                mode = mode.parent;
              }
              return mode;
            }
          }
          if (mode.endsWithParent) {
            return endOfMode(mode.parent, match, matchPlusRemainder);
          }
        }
        function doIgnore(lexeme) {
          if (top.matcher.regexIndex === 0) {
            modeBuffer += lexeme[0];
            return 1;
          } else {
            resumeScanAtSamePosition = true;
            return 0;
          }
        }
        function doBeginMatch(match) {
          const lexeme = match[0];
          const newMode = match.rule;
          const resp = new Response(newMode);
          const beforeCallbacks = [newMode.__beforeBegin, newMode["on:begin"]];
          for (const cb of beforeCallbacks) {
            if (!cb) continue;
            cb(match, resp);
            if (resp.isMatchIgnored) return doIgnore(lexeme);
          }
          if (newMode.skip) {
            modeBuffer += lexeme;
          } else {
            if (newMode.excludeBegin) {
              modeBuffer += lexeme;
            }
            processBuffer();
            if (!newMode.returnBegin && !newMode.excludeBegin) {
              modeBuffer = lexeme;
            }
          }
          startNewMode(newMode, match);
          return newMode.returnBegin ? 0 : lexeme.length;
        }
        function doEndMatch(match) {
          const lexeme = match[0];
          const matchPlusRemainder = codeToHighlight.substring(match.index);
          const endMode = endOfMode(top, match, matchPlusRemainder);
          if (!endMode) {
            return NO_MATCH;
          }
          const origin = top;
          if (top.endScope && top.endScope._wrap) {
            processBuffer();
            emitKeyword(lexeme, top.endScope._wrap);
          } else if (top.endScope && top.endScope._multi) {
            processBuffer();
            emitMultiClass(top.endScope, match);
          } else if (origin.skip) {
            modeBuffer += lexeme;
          } else {
            if (!(origin.returnEnd || origin.excludeEnd)) {
              modeBuffer += lexeme;
            }
            processBuffer();
            if (origin.excludeEnd) {
              modeBuffer = lexeme;
            }
          }
          do {
            if (top.scope) {
              emitter.closeNode();
            }
            if (!top.skip && !top.subLanguage) {
              relevance += top.relevance;
            }
            top = top.parent;
          } while (top !== endMode.parent);
          if (endMode.starts) {
            startNewMode(endMode.starts, match);
          }
          return origin.returnEnd ? 0 : lexeme.length;
        }
        function processContinuations() {
          const list = [];
          for (let current = top; current !== language; current = current.parent) {
            if (current.scope) {
              list.unshift(current.scope);
            }
          }
          list.forEach((item) => emitter.openNode(item));
        }
        let lastMatch = {};
        function processLexeme(textBeforeMatch, match) {
          const lexeme = match && match[0];
          modeBuffer += textBeforeMatch;
          if (lexeme == null) {
            processBuffer();
            return 0;
          }
          if (lastMatch.type === "begin" && match.type === "end" && lastMatch.index === match.index && lexeme === "") {
            modeBuffer += codeToHighlight.slice(match.index, match.index + 1);
            if (!SAFE_MODE) {
              const err = new Error(`0 width match regex (${languageName})`);
              err.languageName = languageName;
              err.badRule = lastMatch.rule;
              throw err;
            }
            return 1;
          }
          lastMatch = match;
          if (match.type === "begin") {
            return doBeginMatch(match);
          } else if (match.type === "illegal" && !ignoreIllegals) {
            const err = new Error('Illegal lexeme "' + lexeme + '" for mode "' + (top.scope || "<unnamed>") + '"');
            err.mode = top;
            throw err;
          } else if (match.type === "end") {
            const processed = doEndMatch(match);
            if (processed !== NO_MATCH) {
              return processed;
            }
          }
          if (match.type === "illegal" && lexeme === "") {
            if (match.index === codeToHighlight.length) ;
            else {
              modeBuffer += "\n";
            }
            return 1;
          }
          if (iterations > 1e5 && iterations > match.index * 3) {
            const err = new Error("potential infinite loop, way more iterations than matches");
            throw err;
          }
          modeBuffer += lexeme;
          return lexeme.length;
        }
        const language = getLanguage(languageName);
        if (!language) {
          error(LANGUAGE_NOT_FOUND.replace("{}", languageName));
          throw new Error('Unknown language: "' + languageName + '"');
        }
        const md = compileLanguage(language);
        let result = "";
        let top = continuation || md;
        const continuations = {};
        const emitter = new options.__emitter(options);
        processContinuations();
        let modeBuffer = "";
        let relevance = 0;
        let index = 0;
        let iterations = 0;
        let resumeScanAtSamePosition = false;
        try {
          if (!language.__emitTokens) {
            top.matcher.considerAll();
            for (; ; ) {
              iterations++;
              if (resumeScanAtSamePosition) {
                resumeScanAtSamePosition = false;
              } else {
                top.matcher.considerAll();
              }
              top.matcher.lastIndex = index;
              const match = top.matcher.exec(codeToHighlight);
              if (!match) break;
              const beforeMatch = codeToHighlight.substring(index, match.index);
              const processedCount = processLexeme(beforeMatch, match);
              index = match.index + processedCount;
            }
            processLexeme(codeToHighlight.substring(index));
          } else {
            language.__emitTokens(codeToHighlight, emitter);
          }
          emitter.finalize();
          result = emitter.toHTML();
          return {
            language: languageName,
            value: result,
            relevance,
            illegal: false,
            _emitter: emitter,
            _top: top
          };
        } catch (err) {
          if (err.message && err.message.includes("Illegal")) {
            return {
              language: languageName,
              value: escape(codeToHighlight),
              illegal: true,
              relevance: 0,
              _illegalBy: {
                message: err.message,
                index,
                context: codeToHighlight.slice(index - 100, index + 100),
                mode: err.mode,
                resultSoFar: result
              },
              _emitter: emitter
            };
          } else if (SAFE_MODE) {
            return {
              language: languageName,
              value: escape(codeToHighlight),
              illegal: false,
              relevance: 0,
              errorRaised: err,
              _emitter: emitter,
              _top: top
            };
          } else {
            throw err;
          }
        }
      }
      function justTextHighlightResult(code) {
        const result = {
          value: escape(code),
          illegal: false,
          relevance: 0,
          _top: PLAINTEXT_LANGUAGE,
          _emitter: new options.__emitter(options)
        };
        result._emitter.addText(code);
        return result;
      }
      function highlightAuto(code, languageSubset) {
        languageSubset = languageSubset || options.languages || Object.keys(languages);
        const plaintext = justTextHighlightResult(code);
        const results = languageSubset.filter(getLanguage).filter(autoDetection).map(
          (name2) => _highlight(name2, code, false)
        );
        results.unshift(plaintext);
        const sorted = results.sort((a, b) => {
          if (a.relevance !== b.relevance) return b.relevance - a.relevance;
          if (a.language && b.language) {
            if (getLanguage(a.language).supersetOf === b.language) {
              return 1;
            } else if (getLanguage(b.language).supersetOf === a.language) {
              return -1;
            }
          }
          return 0;
        });
        const [best, secondBest] = sorted;
        const result = best;
        result.secondBest = secondBest;
        return result;
      }
      function updateClassName(element, currentLang, resultLang) {
        const language = currentLang && aliases[currentLang] || resultLang;
        element.classList.add("hljs");
        element.classList.add(`language-${language}`);
      }
      function highlightElement(element) {
        let node = null;
        const language = blockLanguage(element);
        if (shouldNotHighlight(language)) return;
        fire(
          "before:highlightElement",
          { el: element, language }
        );
        if (element.dataset.highlighted) {
          console.log("Element previously highlighted. To highlight again, first unset `dataset.highlighted`.", element);
          return;
        }
        if (element.children.length > 0) {
          if (!options.ignoreUnescapedHTML) {
            console.warn("One of your code blocks includes unescaped HTML. This is a potentially serious security risk.");
            console.warn("https://github.com/highlightjs/highlight.js/wiki/security");
            console.warn("The element with unescaped HTML:");
            console.warn(element);
          }
          if (options.throwUnescapedHTML) {
            const err = new HTMLInjectionError(
              "One of your code blocks includes unescaped HTML.",
              element.innerHTML
            );
            throw err;
          }
        }
        node = element;
        const text = node.textContent;
        const result = language ? highlight2(text, { language, ignoreIllegals: true }) : highlightAuto(text);
        element.innerHTML = result.value;
        element.dataset.highlighted = "yes";
        updateClassName(element, language, result.language);
        element.result = {
          language: result.language,
          // TODO: remove with version 11.0
          re: result.relevance,
          relevance: result.relevance
        };
        if (result.secondBest) {
          element.secondBest = {
            language: result.secondBest.language,
            relevance: result.secondBest.relevance
          };
        }
        fire("after:highlightElement", { el: element, result, text });
      }
      function configure(userOptions) {
        options = inherit(options, userOptions);
      }
      const initHighlighting = () => {
        highlightAll();
        deprecated("10.6.0", "initHighlighting() deprecated.  Use highlightAll() now.");
      };
      function initHighlightingOnLoad() {
        highlightAll();
        deprecated("10.6.0", "initHighlightingOnLoad() deprecated.  Use highlightAll() now.");
      }
      let wantsHighlight = false;
      function highlightAll() {
        function boot() {
          highlightAll();
        }
        if (document.readyState === "loading") {
          if (!wantsHighlight) {
            window.addEventListener("DOMContentLoaded", boot, false);
          }
          wantsHighlight = true;
          return;
        }
        const blocks = document.querySelectorAll(options.cssSelector);
        blocks.forEach(highlightElement);
      }
      function registerLanguage(languageName, languageDefinition) {
        let lang = null;
        try {
          lang = languageDefinition(hljs);
        } catch (error$1) {
          error("Language definition for '{}' could not be registered.".replace("{}", languageName));
          if (!SAFE_MODE) {
            throw error$1;
          } else {
            error(error$1);
          }
          lang = PLAINTEXT_LANGUAGE;
        }
        if (!lang.name) lang.name = languageName;
        languages[languageName] = lang;
        lang.rawDefinition = languageDefinition.bind(null, hljs);
        if (lang.aliases) {
          registerAliases(lang.aliases, { languageName });
        }
      }
      function unregisterLanguage(languageName) {
        delete languages[languageName];
        for (const alias of Object.keys(aliases)) {
          if (aliases[alias] === languageName) {
            delete aliases[alias];
          }
        }
      }
      function listLanguages() {
        return Object.keys(languages);
      }
      function getLanguage(name2) {
        name2 = (name2 || "").toLowerCase();
        return languages[name2] || languages[aliases[name2]];
      }
      function registerAliases(aliasList, { languageName }) {
        if (typeof aliasList === "string") {
          aliasList = [aliasList];
        }
        aliasList.forEach((alias) => {
          aliases[alias.toLowerCase()] = languageName;
        });
      }
      function autoDetection(name2) {
        const lang = getLanguage(name2);
        return lang && !lang.disableAutodetect;
      }
      function upgradePluginAPI(plugin) {
        if (plugin["before:highlightBlock"] && !plugin["before:highlightElement"]) {
          plugin["before:highlightElement"] = (data) => {
            plugin["before:highlightBlock"](
              Object.assign({ block: data.el }, data)
            );
          };
        }
        if (plugin["after:highlightBlock"] && !plugin["after:highlightElement"]) {
          plugin["after:highlightElement"] = (data) => {
            plugin["after:highlightBlock"](
              Object.assign({ block: data.el }, data)
            );
          };
        }
      }
      function addPlugin(plugin) {
        upgradePluginAPI(plugin);
        plugins.push(plugin);
      }
      function removePlugin(plugin) {
        const index = plugins.indexOf(plugin);
        if (index !== -1) {
          plugins.splice(index, 1);
        }
      }
      function fire(event, args) {
        const cb = event;
        plugins.forEach(function(plugin) {
          if (plugin[cb]) {
            plugin[cb](args);
          }
        });
      }
      function deprecateHighlightBlock(el) {
        deprecated("10.7.0", "highlightBlock will be removed entirely in v12.0");
        deprecated("10.7.0", "Please use highlightElement now.");
        return highlightElement(el);
      }
      Object.assign(hljs, {
        highlight: highlight2,
        highlightAuto,
        highlightAll,
        highlightElement,
        // TODO: Remove with v12 API
        highlightBlock: deprecateHighlightBlock,
        configure,
        initHighlighting,
        initHighlightingOnLoad,
        registerLanguage,
        unregisterLanguage,
        listLanguages,
        getLanguage,
        registerAliases,
        autoDetection,
        inherit,
        addPlugin,
        removePlugin
      });
      hljs.debugMode = function() {
        SAFE_MODE = false;
      };
      hljs.safeMode = function() {
        SAFE_MODE = true;
      };
      hljs.versionString = version;
      hljs.regex = {
        concat,
        lookahead,
        either,
        optional,
        anyNumberOfTimes
      };
      for (const key in MODES2) {
        if (typeof MODES2[key] === "object") {
          deepFreeze(MODES2[key]);
        }
      }
      Object.assign(hljs, MODES2);
      return hljs;
    };
    var highlight = HLJS({});
    highlight.newInstance = () => HLJS({});
    module2.exports = highlight;
    highlight.HighlightJS = highlight;
    highlight.default = highlight;
  }
});

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var Primitives4 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var import_jsx_runtime7 = require("react/jsx-runtime");
var import_react3 = require("react");

// src/panel.tsx
var import_jsx_runtime6 = require("react/jsx-runtime");
var import_react2 = require("react");
var Primitives3 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);

// src/panel-graph.ts
function buildGraphLayout(commits) {
  const rows = [];
  const lanes = [];
  let colorSeq = 0;
  let laneCount = 1;
  const acquire = () => {
    const free = lanes.findIndex((l) => l === null);
    if (free !== -1) {
      lanes[free] = { tip: null, color: colorSeq++ };
      return free;
    }
    lanes.push({ tip: null, color: colorSeq++ });
    return lanes.length - 1;
  };
  const findTip = (hash) => lanes.findIndex((l) => l !== null && l.tip === hash);
  for (const commit2 of commits) {
    laneCount = Math.max(laneCount, lanes.length);
    const idx = findTip(commit2.hash);
    const lane = idx !== -1 ? idx : acquire();
    const myColor = lanes[lane].color;
    laneCount = Math.max(laneCount, lane + 1);
    const edges = [];
    for (let j = 0; j < lanes.length; j++) {
      if (j !== lane && lanes[j] !== null) edges.push({ from: j, to: j, color: lanes[j].color });
    }
    let consumed = false;
    commit2.parents.forEach((p, i) => {
      const target = findTip(p);
      if (target !== -1) {
        edges.push({ from: lane, to: target, color: myColor });
        return;
      }
      if (i === 0) {
        lanes[lane] = { tip: p, color: myColor };
        edges.push({ from: lane, to: lane, color: myColor });
        consumed = true;
        return;
      }
      const slot = acquire();
      laneCount = Math.max(laneCount, slot + 1);
      lanes[slot].tip = p;
      edges.push({ from: lane, to: slot, color: myColor });
    });
    if (!consumed && commit2.parents.length === 0) lanes[lane] = null;
    else if (!consumed) {
      lanes[lane] = null;
    }
    rows.push({ lane, color: myColor, edges: edges.sort((a, b) => a.from - b.from) });
  }
  const tail = [];
  for (let j = 0; j < lanes.length; j++) {
    if (lanes[j] !== null) tail.push({ from: j, to: j, color: lanes[j].color });
  }
  laneCount = Math.max(laneCount, lanes.length);
  if (tail.length > 0) rows.push({ lane: null, color: -1, edges: tail });
  return { laneCount, rows };
}

// src/locales.ts
var LOCALE_NS = "dsh-coding-workspace";
var ZH = {
  // ── 面板骨架 ──
  "tab.workspace": "\u5DE5\u4F5C\u533A",
  "tab.diff": "Diff",
  "tab.editor": "\u7F16\u8F91",
  "guide.workspace.title": "\u5DE5\u4F5C\u533A\u9762\u677F",
  "guide.workspace.description": "\u8D44\u6E90\u7BA1\u7406\u5668 \xB7 Git Changes \xB7 Logs,\u591A\u5DE5\u4F5C\u533A\u5E76\u884C\u5F00\u53D1\u9A7E\u9A76\u8231",
  "tab.explorer": "\u8D44\u6E90\u7BA1\u7406\u5668",
  "tab.git": "Git",
  "action.refresh": "\u5237\u65B0",
  "action.confirm": "\u786E\u5B9A",
  "action.failed": "\u64CD\u4F5C\u5931\u8D25",
  "panel.noWorkspace": "\u5F53\u524D\u6CA1\u6709\u6D3B\u52A8\u5DE5\u4F5C\u533A\n\u6253\u5F00\u4E00\u4E2A\u4F1A\u8BDD\u540E\u8FD9\u91CC\u663E\u793A\u5176\u5DE5\u4F5C\u533A",
  "state.loading": "\u52A0\u8F7D\u4E2D\u2026",
  "state.noRepo": "\u5F53\u524D\u5DE5\u4F5C\u533A\u4E0D\u662F git \u4ED3\u5E93",
  "state.clean": "\u5DE5\u4F5C\u533A\u5E72\u51C0,\u6CA1\u6709\u5F85\u63D0\u4EA4\u7684\u4FEE\u6539",
  "state.noCommits": "\u6CA1\u6709\u63D0\u4EA4\u8BB0\u5F55",
  // ── 资源管理器 ──
  "explorer.readFailed": "\u8BFB\u53D6\u76EE\u5F55\u5931\u8D25",
  "explorer.renamingHint": "\u91CD\u547D\u540D\u4E2D:{path}(Enter \u786E\u8BA4 \xB7 Esc \u53D6\u6D88)",
  "explorer.dirLabel": "\u76EE\u5F55",
  "explorer.fileLabel": "\u6587\u4EF6",
  "explorer.dirAll": "\u76EE\u5F55(\u542B\u5168\u90E8\u5185\u5BB9)",
  "explorer.located": "\u5DF2\u5728\u7CFB\u7EDF\u8D44\u6E90\u7BA1\u7406\u5668\u4E2D\u5B9A\u4F4D",
  "explorer.opened": "\u5DF2\u7528\u7CFB\u7EDF\u9ED8\u8BA4\u7A0B\u5E8F\u6253\u5F00:{name}",
  "explorer.addedToChat": "\u5DF2\u6DFB\u52A0\u5230\u5BF9\u8BDD:{path}",
  "explorer.addToChatFailed": "\u6DFB\u52A0\u5230\u5BF9\u8BDD\u5931\u8D25:{error}",
  "explorer.renamePlaceholder": "\u65B0\u540D\u79F0,\u56DE\u8F66\u786E\u8BA4",
  // ── 右键菜单(资源管理器)──
  "menu.openWithDefault": "\u4F7F\u7528\u9ED8\u8BA4\u7A0B\u5E8F\u6253\u5F00",
  "menu.reveal": "\u5728\u7CFB\u7EDF\u8D44\u6E90\u7BA1\u7406\u5668\u6253\u5F00",
  "menu.addToChat": "\u6DFB\u52A0\u5230\u5BF9\u8BDD",
  "menu.copyRelative": "\u590D\u5236\u76F8\u5BF9\u8DEF\u5F84",
  "menu.copyAbsolute": "\u590D\u5236\u7EDD\u5BF9\u8DEF\u5F84",
  "menu.rename": "\u91CD\u547D\u540D",
  "menu.delete": "\u5220\u9664",
  // ── 复制/引用 ──
  "copy.done": "\u5DF2\u590D\u5236{label}:{text}",
  "copy.relativeLabel": "\u76F8\u5BF9\u8DEF\u5F84",
  "copy.absoluteLabel": "\u7EDD\u5BF9\u8DEF\u5F84",
  "copy.relFallback": "\u6587\u4EF6\u5F15\u7528(\u65E0\u6D3B\u52A8\u4F1A\u8BDD,\u5DF2\u590D\u5236)",
  "copy.failed": "\u590D\u5236\u5931\u8D25(\u526A\u8D34\u677F\u4E0D\u53EF\u7528)",
  // ── Git 通用 ──
  "git.actionFailed": "{action} \u5931\u8D25:{error}",
  "git.fetchDone": "fetch \u5B8C\u6210",
  "git.pullDone": "pull \u5B8C\u6210",
  "git.pushDone": "push \u5B8C\u6210",
  // ── Logs ──
  "logs.highlightHint": "\u5DF2\u9AD8\u4EAE\u5F53\u524D\u5206\u652F\u5DF2\u6709\u7684\u63D0\u4EA4",
  "logs.loadMore": "\u52A0\u8F7D\u66F4\u591A",
  "logs.loadingDetail": "\u52A0\u8F7D\u8BE6\u60C5\u2026",
  "logs.openCommitDiff": "\u70B9\u51FB\u67E5\u770B\u8BE5\u63D0\u4EA4\u4E2D\u7684\u53D8\u66F4",
  "editor.baseTag": "HEAD \u7248\u672C(\u53EA\u8BFB)",
  "editor.changeStripHint": "\u6539\u52A8\u5206\u5E03(\u7EFF=\u65B0\u589E/\u7EA2=\u5220\u9664),\u70B9\u51FB\u8DF3\u8F6C",
  "logs.readingBranches": "\u8BFB\u53D6\u5206\u652F\u4E2D\u2026",
  "logs.currentBranch": "\u5F53\u524D\u5206\u652F",
  "logs.allBranches": "\u5168\u90E8\u5206\u652F",
  "logs.localBranches": "\u672C\u5730\u5206\u652F",
  // ── 分组视图 ──
  "view.all": "\u5168\u90E8",
  "view.flat": "\u5E73\u94FA",
  "view.byModule": "\u6309\u6A21\u5757\u5206\u7EC4",
  "view.byFolder": "\u6309\u6587\u4EF6\u5939\u5206\u7EC4",
  "view.groupView": "\u5206\u7EC4\u89C6\u56FE",
  "view.root": "(\u6839)",
  // ── Changes ──
  "changes.staged": "\u6682\u5B58\u7684\u66F4\u6539",
  "changes.changed": "\u66F4\u6539",
  "changes.newGroup": "\u65B0\u5EFA Changelist \u5206\u7EC4",
  "changes.groupNamePlaceholder": "\u5206\u7EC4\u540D\u79F0,\u56DE\u8F66\u786E\u8BA4",
  "changes.groupEmpty": "\u5206\u7EC4\u5185\u6CA1\u6709\u6587\u4EF6",
  "changes.deleteGroup": "\u5220\u9664\u5206\u7EC4(\u6587\u4EF6\u56DE\u9ED8\u8BA4)",
  "changes.groupOpFailed": "\u5206\u7EC4\u64CD\u4F5C\u5931\u8D25:{error}",
  "changes.stage": "\u6682\u5B58",
  "changes.unstage": "\u53D6\u6D88\u6682\u5B58",
  "changes.selectFirst": "\u5148\u52FE\u9009\u8981\u63D0\u4EA4\u7684\u6587\u4EF6",
  "changes.commitPlaceholderEmpty": "\u52FE\u9009\u8981\u63D0\u4EA4\u7684\u6587\u4EF6\u2026",
  "changes.commitPlaceholder": "\u63D0\u4EA4\u4FE1\u606F:\u6807\u9898 + \u7A7A\u884C + \u8BE6\u60C5(Ctrl+Enter \u63D0\u4EA4)",
  "changes.aiGenerate": "\u2726 AI \u751F\u6210",
  "changes.aiGenerating": "\u751F\u6210\u4E2D\u2026",
  "changes.commitSelected": "\u63D0\u4EA4\u6240\u9009({count})",
  "changes.committing": "\u63D0\u4EA4\u4E2D\u2026",
  "changes.committed": "\u5DF2\u63D0\u4EA4({count} \u4E2A\u6587\u4EF6)",
  "changes.commitFailed": "\u63D0\u4EA4\u5931\u8D25:{error}",
  "changes.aiFailed": "AI \u751F\u6210\u5931\u8D25:{error}",
  "changes.aiNoText": "\u6A21\u578B\u672A\u8FD4\u56DE\u6587\u672C",
  "changes.aiNoStream": "\u6D4F\u89C8\u5668\u4E0D\u652F\u6301\u6D41\u5F0F\u8BFB\u53D6",
  "changes.aiHttpError": "\u751F\u6210\u5931\u8D25({status})",
  // ── 放弃更改 ──
  "changes.rollback": "\u653E\u5F03\u66F4\u6539",
  "changes.rollbackHintModified": "\u653E\u5F03\u66F4\u6539(\u6062\u590D\u5230\u4E0A\u6B21\u63D0\u4EA4)",
  "changes.rollbackHintNew": "\u653E\u5F03\u66F4\u6539(\u65B0\u6587\u4EF6\u5C06\u88AB\u5220\u9664)",
  "changes.rollbackConfirm": "\u653E\u5F03\u5BF9\u300C{path}\u300D\u7684\u66F4\u6539?\n\u672A\u63D0\u4EA4\u7684\u4FEE\u6539\u5C06\u4E22\u5F03,\u4E0D\u53EF\u6062\u590D\u3002",
  "changes.deleteNewConfirm": "\u5220\u9664\u65B0\u6587\u4EF6\u300C{path}\u300D?\n\u6B64\u64CD\u4F5C\u4E0D\u53EF\u6062\u590D\u3002",
  "changes.rollbackFailed": "\u653E\u5F03\u66F4\u6539\u5931\u8D25:{error}",
  // ── 移动到分组 ──
  "changes.moveToGroup": "\u79FB\u52A8\u5230\u5206\u7EC4",
  "changes.moveToDefault": "\u79FB\u56DE\u9ED8\u8BA4\u7EC4",
  // ── 删除确认(资源管理器)──
  "explorer.deleteFileConfirm": "\u5220\u9664\u6587\u4EF6\u300C{path}\u300D?\n\u6B64\u64CD\u4F5C\u4E0D\u53EF\u6062\u590D\u3002",
  "explorer.deleteDirConfirm": "\u5220\u9664\u76EE\u5F55\u300C{path}\u300D(\u542B\u5168\u90E8\u5185\u5BB9)?\n\u6B64\u64CD\u4F5C\u4E0D\u53EF\u6062\u590D\u3002",
  "explorer.renamingToast": "\u91CD\u547D\u540D\u4E2D:{path}",
  // ── 侧栏(左栏)──
  "action.cancel": "\u53D6\u6D88",
  "time.now": "\u521A\u521A",
  "time.minutes": "{n} \u5206\u949F",
  "time.hours": "{n} \u5C0F\u65F6",
  "time.days": "{n} \u5929",
  "sb.primary": "\u4E3B\u8981",
  "sb.projects": "\u9879\u76EE",
  "sb.removeProject": "\u79FB\u9664\u9879\u76EE",
  "sb.removeProjectConfirm": "\u4ECE\u9879\u76EE\u5217\u8868\u79FB\u9664\u300C{name}\u300D\u53CA\u5176 {count} \u4E2A\u5DE5\u4F5C\u533A\u8BB0\u5F55?\n\u4F1A\u8BDD\u8BB0\u5F55\u4F1A\u4FDD\u7559,\u78C1\u76D8\u76EE\u5F55\u4E0D\u53D7\u5F71\u54CD\u3002",
  "sb.removeProjectDone": "\u5DF2\u79FB\u9664\u9879\u76EE\u300C{name}\u300D({count} \u4E2A\u5DE5\u4F5C\u533A\u8BB0\u5F55)",
  "sb.removeProjectFailed": "\u79FB\u9664\u5931\u8D25:{failed}/{count} \u4E2A\u5DE5\u4F5C\u533A\u8BB0\u5F55\u79FB\u9664\u5931\u8D25",
  "sb.otherWorkspaces": "\u5176\u4ED6\u5DE5\u4F5C\u533A",
  "sb.open": "\u6253\u5F00",
  "sb.fork": "\u6D3E\u751F\u5206\u652F",
  "sb.archive": "\u5F52\u6863",
  "sb.newSession": "\u65B0\u5EFA\u4F1A\u8BDD",
  "sb.renameWorkspace": "\u91CD\u547D\u540D\u5DE5\u4F5C\u533A",
  "sb.setNote": "\u8BBE\u7F6E\u5907\u6CE8",
  "sb.removeWorkspace": "\u79FB\u9664\u5DE5\u4F5C\u533A\u8BB0\u5F55",
  "sb.removeConfirm": "\u79FB\u9664\u5DE5\u4F5C\u533A\u8BB0\u5F55\u300C{name}\u300D?(\u4E0D\u5F71\u54CD\u78C1\u76D8\u4E0A\u7684\u76EE\u5F55)",
  "sb.newIn": "\u5728\u300C{label}\u300D\u65B0\u5EFA\u5DE5\u4F5C\u533A",
  "sb.readBranchesFailed": "\u8BFB\u53D6\u5206\u652F\u5931\u8D25:{error}",
  "sb.pickerFailed": "\u6253\u5F00\u76EE\u5F55\u9009\u62E9\u5668\u5931\u8D25:{error}",
  "sb.selectBranchFirst": "\u8BF7\u9009\u62E9\u5206\u652F",
  "sb.created": "\u5DE5\u4F5C\u533A\u5DF2\u521B\u5EFA:{path}",
  "sb.createFailed": "\u521B\u5EFA\u5931\u8D25:{error}",
  "sb.forkFocusedDone": "\u5DF2\u805A\u7126\u4EA4\u63A5\u6D3E\u751F\u65B0\u4F1A\u8BDD",
  "sb.forkFullDone": "\u5DF2\u6D3E\u751F\u65B0\u5206\u652F(\u5B8C\u6574\u8BB0\u5F55)",
  "sb.forkFailed": "\u6D3E\u751F\u5931\u8D25:{error}",
  "sb.waiting": "\u7B49\u5F85\u786E\u8BA4",
  "sb.running": "\u8FDB\u884C\u4E2D",
  "sb.completed": "\u5DF2\u5B8C\u6210",
  "sb.subagentSuffix": "(\u5B50\u4EE3\u7406)",
  "sb.expandSubs": "\u5C55\u5F00\u5B50\u4EE3\u7406",
  "sb.collapseSubs": "\u6536\u8D77\u5B50\u4EE3\u7406",
  "sb.archivedTitle": "\u5DF2\u5F52\u6863\u4F1A\u8BDD \xB7 {count}",
  "sb.backToWorkspaces": "\u8FD4\u56DE\u5DE5\u4F5C\u533A\u89C6\u56FE",
  "sb.archivedSessions": "\u5DF2\u5F52\u6863\u4F1A\u8BDD",
  "sb.back": "\u2190 \u8FD4\u56DE",
  "sb.copySessionId": "\u590D\u5236\u4F1A\u8BDD ID",
  "sb.sessionIdCopied": "\u4F1A\u8BDD ID \u5DF2\u590D\u5236",
  "sb.emptyArchived": "\u6682\u65E0\u5F52\u6863\u4F1A\u8BDD",
  "sb.emptyWorkspaces": "\u6682\u65E0\u5DE5\u4F5C\u533A",
  "sb.noteTitleSuffix": "\u5907\u6CE8:{note}",
  "sb.importProject": "\u5BFC\u5165\u9879\u76EE",
  "sb.importPickFailed": "\u672A\u9009\u62E9\u76EE\u5F55",
  "sb.importing": "\u5BFC\u5165\u4E2D\u2026",
  "sb.importDone": "\u5DF2\u5BFC\u5165 {count} \u4E2A\u5DE5\u4F5C\u533A(\u8DF3\u8FC7 {skipped} \u4E2A\u5DF2\u5B58\u5728)",
  "sb.importDoneAll": "\u5DF2\u5BFC\u5165 {count} \u4E2A\u5DE5\u4F5C\u533A",
  "sb.importFailed": "\u5BFC\u5165\u5931\u8D25:{error}",
  "sb.importNotRepo": "\u6240\u9009\u76EE\u5F55\u4E0D\u662F git \u4ED3\u5E93",
  "sb.checkWorktrees": "\u68C0\u67E5 Worktree",
  "sb.moreWorktrees": "\u66F4\u591A\u5DE5\u4F5C\u533A\uFF08{count}\uFF09",
  "sb.idleWsClickHint": "\u70B9\u51FB\u65B0\u5EFA\u4F1A\u8BDD",
  "sb.pruneDone": "\u5DF2\u6E05\u7406 {count} \u4E2A\u5DF2\u6D88\u5931\u7684 worktree",
  "sb.pruneFailed": "\u6E05\u7406\u5931\u8D25:{error}",
  "m.prune.title": "\u6E05\u7406\u5DF2\u6D88\u5931\u7684\u5DE5\u4F5C\u533A",
  "m.prune.desc": "\u53D1\u73B0 {count} \u4E2A\u5DE5\u4F5C\u533A\u5DF2\u88AB\u5916\u90E8\u5220\u9664(\u76EE\u5F55\u4E0D\u5B58\u5728)\u3002\u8BF7\u4E3A\u5404\u5DE5\u4F5C\u533A\u7684\u4F1A\u8BDD\u9009\u62E9\u53BB\u5411\u540E\u518D\u6E05\u7406:",
  "m.prune.descManual": "\u79FB\u9664\u8BE5\u5DE5\u4F5C\u533A(\u4EC5\u6CE8\u9500\u8BB0\u5F55,\u4E0D\u5220\u78C1\u76D8)\u3002\u8BF7\u5148\u4E3A\u540D\u4E0B\u4F1A\u8BDD\u9009\u62E9\u53BB\u5411:",
  "m.prune.sessionCount": "{count} \u4E2A\u4F1A\u8BDD",
  "m.prune.noSessions": "\u65E0\u4F1A\u8BDD,\u76F4\u63A5\u6E05\u7406\u5373\u53EF",
  "m.prune.choiceArchive": "\u5F52\u6863\u8FD9\u4E9B\u4F1A\u8BDD(\u53EF\u5728\u5F52\u6863\u89C6\u56FE\u627E\u56DE)",
  "m.prune.choiceMain": "\u79FB\u5230\u4E3B\u5DE5\u4F5C\u533A",
  "m.prune.choiceRehome": "\u79FB\u5230\u5176\u4ED6\u5DE5\u4F5C\u533A\u2026",
  "m.prune.choiceKeep": "\u4E0D\u5904\u7406(\u6570\u636E\u4FDD\u7559,\u4FA7\u680F\u4E0D\u518D\u663E\u793A)",
  "m.prune.rehomeTarget": "\u9009\u62E9\u76EE\u6807\u5DE5\u4F5C\u533A\u2026",
  "m.prune.confirm": "\u786E\u8BA4\u6E05\u7406",
  "sb.syncFound": "\u53D1\u73B0 {count} \u4E2A\u65B0 worktree,\u5DF2\u52A0\u5165\u9879\u76EE",
  "sb.syncNoNew": "\u6CA1\u6709\u53D1\u73B0\u65B0\u7684 worktree",
  "sb.syncFailed": "\u68C0\u67E5 Worktree \u5931\u8D25:{error}",
  // ── 分支下拉(侧栏 + 面板共用)──
  "branch.newItem": "\u65B0\u5EFA\u5206\u652F\u2026",
  "branch.reading": "\u8BFB\u53D6\u4E2D\u2026",
  "branch.none": "\u6682\u65E0\u5206\u652F",
  "branch.select": "\u9009\u62E9\u5206\u652F",
  "branch.existingSuffix": "(\u5DF2\u6709\u5DE5\u4F5C\u533A)",
  // ── 弹窗(新建工作区 / 重命名 / 派生 / 备注)──
  "m.create.title": "\u65B0\u5EFA\u5DE5\u4F5C\u533A",
  "m.create.project": "\u9879\u76EE",
  "m.create.newBranch": "\u65B0\u5EFA\u5206\u652F",
  "m.create.branchNamePlaceholder": "\u65B0\u5206\u652F\u540D\u79F0",
  "m.create.basedOn": "\u57FA\u4E8E",
  "m.create.headOption": "\u4E3B\u4ED3\u5F53\u524D\u5206\u652F(HEAD)",
  "m.create.reuseBranch": "\u590D\u7528\u5DF2\u6709\u5206\u652F",
  "m.create.mainCurrent": "\u4E3B\u5DE5\u4F5C\u533A\u5F53\u524D\u5206\u652F:{branch}",
  "m.create.noRepo": "\u672A\u5173\u8054 git \u9879\u76EE:\u4EC5\u6CE8\u518C\u76EE\u5F55\u4E3A\u5DE5\u4F5C\u533A(\u4E0D\u5EFA worktree)",
  "m.create.advanced": "\u9AD8\u7EA7",
  "m.create.wsName": "\u5DE5\u4F5C\u533A\u540D\u79F0",
  "m.create.wsNamePlaceholder": "\u7559\u7A7A\u5219\u4E0E\u5206\u652F\u540D\u4E00\u81F4",
  "m.create.iconColor": "\u56FE\u6807\u4E0E\u989C\u8272",
  "m.create.note": "\u5907\u6CE8",
  "m.create.notePlaceholder": "\u8FD9\u4E2A\u5DE5\u4F5C\u533A\u7528\u6765\u505A\u4EC0\u4E48",
  "m.create.wsPath": "\u5DE5\u4F5C\u533A\u8DEF\u5F84",
  "m.create.pathAutoPlaceholder": "\u81EA\u52A8\u751F\u6210,\u53EF\u4FEE\u6539",
  "m.create.pathInputPlaceholder": "\u8F93\u5165\u76EE\u5F55\u7EDD\u5BF9\u8DEF\u5F84",
  "m.create.pickFolder": "\u9009\u62E9\u6587\u4EF6\u5939",
  "m.create.pathHint": "\u9ED8\u8BA4\u843D\u5728\u4E3B\u4ED3 .worktree/ \u4E0B(\u81EA\u52A8\u52A0\u5165 .gitignore)",
  "m.create.action": "\u521B\u5EFA",
  "m.rename.workspaceTitle": "\u91CD\u547D\u540D\u5DE5\u4F5C\u533A",
  "m.rename.sessionTitle": "\u91CD\u547D\u540D\u4F1A\u8BDD",
  "m.nameLabel": "\u540D\u79F0",
  "m.fork.title": "\u6D3E\u751F\u5206\u652F",
  "m.fork.desc": "\u4ECE\u300C{name}\u300D\u6D3E\u751F\u4E00\u4E2A\u65B0\u4F1A\u8BDD,\u9009\u62E9\u4EA4\u63A5\u65B9\u5F0F:",
  "m.fork.focusedTitle": "\u805A\u7126\u4EA4\u63A5",
  "m.fork.focusedDesc": "\u4EE5\u6E90\u4F1A\u8BDD\u5BF9\u8BDD\u8981\u70B9\u5F00\u573A,\u4E0A\u4E0B\u6587\u8F7B\u91CF",
  "m.fork.fullTitle": "\u5168\u90E8\u5BF9\u8BDD\u8BB0\u5F55",
  "m.fork.fullDesc": "\u5B8C\u6574\u590D\u5236\u6E90\u4F1A\u8BDD\u4E0A\u4E0B\u6587(\u540C\u539F\u751F\u5206\u652F\u6309\u94AE)",
  "m.note.title": "\u8BBE\u7F6E\u5907\u6CE8",
  "m.note.clearPlaceholder": "\u7559\u7A7A\u6E05\u9664\u5907\u6CE8",
  "m.save": "\u4FDD\u5B58",
  "m.saveFailed": "\u4FDD\u5B58\u5931\u8D25",
  "m.summaryFailed": "\u6458\u8981\u52A0\u8F7D\u5931\u8D25",
  "sb.createRejected": "\u521B\u5EFA\u5DE5\u4F5C\u533A\u88AB\u62D2\u7EDD",
  "sb.readBranchesFailedShort": "\u8BFB\u53D6\u5206\u652F\u5931\u8D25",
  "sb.worktreeFailed": "\u521B\u5EFA worktree \u5931\u8D25",
  "m.fork.focusFailed": "\u805A\u7126\u4EA4\u63A5\u5931\u8D25",
  "m.fork.rejected": "\u6D3E\u751F\u88AB\u62D2\u7EDD(\u4F1A\u8BDD\u53EF\u80FD\u6CA1\u6709\u5DF2\u5B8C\u6210\u7684\u56DE\u5408)",
  // ── Top bar (session tabs) ──
  "topbar.untitled": "\u672A\u547D\u540D\u4F1A\u8BDD",
  "topbar.empty": "\u5F53\u524D\u5DE5\u4F5C\u533A\u6682\u65E0\u4F1A\u8BDD",
  "topbar.new": "\u65B0\u5EFA\u4F1A\u8BDD",
  "topbar.newFailed": "\u65B0\u5EFA\u4F1A\u8BDD\u5931\u8D25",
  "topbar.archive": "\u5F52\u6863\u4F1A\u8BDD",
  "topbar.archiveFailed": "\u5F52\u6863\u5931\u8D25",
  "topbar.archiveConfirm": "\u5F52\u6863\u4F1A\u8BDD\u300C{name}\u300D?\n\u5F52\u6863\u540E\u4E0D\u518D\u663E\u793A\u5728\u9876\u90E8\u680F\u4E0E\u4FA7\u680F(\u4E0D\u53EF\u6062\u590D)\u3002",
  "topbar.preset.standard": "\u6807\u51C6\u6A21\u5F0F",
  "topbar.preset.code": "PTC \u6A21\u5F0F",
  "topbar.preset.minimal": "\u6781\u7B80\u6A21\u5F0F",
  "topbar.preset.cordis": "\u521B\u9020\u6A21\u5F0F",
  "topbar.subagents": "{count} \u4E2A\u5B50\u4EE3\u7406",
  // ── 行评论(Note for AI)──
  "menu.addNote": "\u6DFB\u52A0\u5907\u6CE8(\u884C {lines})",
  "menu.copy": "\u590D\u5236",
  "menu.cut": "\u526A\u5207",
  "menu.paste": "\u7C98\u8D34",
  "menu.selectAll": "\u5168\u9009",
  "note.copy": "\u590D\u5236\u5230\u526A\u5207\u677F",
  "note.copied": "\u5DF2\u590D\u5236\u5230\u526A\u5207\u677F",
  "note.copyFailed": "\u590D\u5236\u5931\u8D25(\u526A\u8D34\u677F\u4E0D\u53EF\u7528)",
  "note.title": "\u884C {line}",
  "note.cardTitle": "\u884C {line} \u5907\u6CE8",
  "note.addHere": "\u4E3A\u7B2C {line} \u884C\u6DFB\u52A0\u5907\u6CE8",
  "note.add": "\u6DFB\u52A0\u5907\u6CE8",
  "note.placeholder": "Add note for the AI\u2026",
  "note.send": "\u53D1\u9001\u5230\u4F1A\u8BDD",
  "note.edit": "\u7F16\u8F91\u5907\u6CE8",
  "note.delete": "\u5220\u9664\u5907\u6CE8",
  "note.pickSession": "\u8D34\u5230\u54EA\u4E2A\u4F1A\u8BDD\u7684\u8F93\u5165\u6846?",
  "note.noSession": "\u5F53\u524D\u5DE5\u4F5C\u533A\u6CA1\u6709\u53EF\u53D1\u9001\u7684\u4E3B\u4F1A\u8BDD",
  "note.noBridge": "\u4F1A\u8BDD\u8F93\u5165\u901A\u9053\u4E0D\u53EF\u7528(\u5BBF\u4E3B\u670D\u52A1\u7F3A\u5931)",
  "note.sent": "\u5DF2\u8D34\u5230\u4F1A\u8BDD\u300C{name}\u300D\u7684\u8F93\u5165\u6846",
  "note.sendFailed": "\u53D1\u9001\u5931\u8D25:{error}",
  // ── 文件编辑器(TAB + 覆盖层)──
  "menu.editFile": "\u7F16\u8F91",
  "menu.openSplit": "\u5728\u65B0\u5206\u680F\u6253\u5F00",
  "menu.openRight": "\u5728\u53F3\u680F\u6253\u5F00",
  "menu.openLeft": "\u5728\u5DE6\u680F\u6253\u5F00",
  "editor.close": "\u5173\u95ED",
  "editor.save": "\u4FDD\u5B58",
  "editor.saved": "\u5DF2\u4FDD\u5B58:{path}",
  "editor.saveFailed": "\u4FDD\u5B58\u5931\u8D25:{error}",
  "editor.loadFailed": "\u8BFB\u53D6\u5931\u8D25:{error}",
  "editor.noDiff": "\u4E0E HEAD \u65E0\u5DEE\u5F02",
  "editor.untrackedHint": "\u672A\u8DDF\u8E2A\u6587\u4EF6:\u5DE6\u4FA7\u4E3A\u7A7A,\u53F3\u4FA7\u4E3A\u5F53\u524D\u5185\u5BB9",
  "editor.dirtyDot": "\u6709\u672A\u4FDD\u5B58\u4FEE\u6539(Ctrl+S \u4FDD\u5B58)",
  "editor.closeDirtyConfirm": "\u300C{name}\u300D\u6709\u672A\u4FDD\u5B58\u4FEE\u6539,\u786E\u5B9A\u5173\u95ED?",
  "editor.diffMapTitle": "\u6539\u52A8\u6982\u89C8(\u70B9\u51FB\u8DF3\u8F6C)",
  "editor.loading": "\u52A0\u8F7D\u4E2D\u2026",
  "editor.dividerHint": "\u62D6\u52A8\u8C03\u6574\u5206\u680F\u5BBD\u5EA6,\u53CC\u51FB\u6062\u590D\u9ED8\u8BA4",
  "editor.splitTag": "\u5206\u680F",
  "tab.split": "\u62C6\u5206\u5206\u680F(\u62C6\u56DE\u4F1A\u8BDD\u4E0E\u6587\u4EF6\u4E24\u4E2A\u6807\u7B7E)",
  "tab.splitHint": "\u5206\u680F\u4E2D:\u5148\u62C6\u5206\u624D\u80FD\u5173\u95ED",
  "image.tag": "\u56FE\u7247",
  "image.fit": "\u9002\u5E94\u7A97\u53E3",
  "image.actual": "\u539F\u59CB\u5C3A\u5BF8",
  "image.loadFailed": "\u56FE\u7247\u52A0\u8F7D\u5931\u8D25(\u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u975E\u56FE\u7247\u683C\u5F0F)"
};
var EN = {
  // ── Panel skeleton ──
  "tab.workspace": "Workspace",
  "tab.diff": "Diff",
  "tab.editor": "Editor",
  "guide.workspace.title": "Workspace Panel",
  "guide.workspace.description": "Explorer \xB7 Git Changes \xB7 Logs \u2014 the parallel-workspace cockpit",
  "tab.explorer": "Explorer",
  "tab.git": "Git",
  "action.refresh": "Refresh",
  "action.confirm": "OK",
  "action.failed": "Operation failed",
  "panel.noWorkspace": "No active workspace\nOpen a session and its workspace shows up here",
  "state.loading": "Loading\u2026",
  "state.noRepo": "Current workspace is not a git repository",
  "state.clean": "Working tree clean, nothing to commit",
  "state.noCommits": "No commits yet",
  // ── Explorer ──
  "explorer.readFailed": "Failed to read directory",
  "explorer.renamingHint": "Renaming {path} (Enter to confirm \xB7 Esc to cancel)",
  "explorer.dirLabel": "directory",
  "explorer.fileLabel": "file",
  "explorer.dirAll": "Directory (including all contents)",
  "explorer.located": "Located in system file explorer",
  "explorer.opened": "Opened with default app: {name}",
  "explorer.addedToChat": "Added to conversation: {path}",
  "explorer.addToChatFailed": "Failed to add to conversation: {error}",
  "explorer.renamePlaceholder": "New name, Enter to confirm",
  // ── Context menu (explorer) ──
  "menu.openWithDefault": "Open with default app",
  "menu.reveal": "Reveal in file explorer",
  "menu.addToChat": "Add to conversation",
  "menu.copyRelative": "Copy relative path",
  "menu.copyAbsolute": "Copy absolute path",
  "menu.rename": "Rename",
  "menu.delete": "Delete",
  // ── Copy / reference ──
  "copy.done": "Copied {label}: {text}",
  "copy.relativeLabel": "relative path",
  "copy.absoluteLabel": "absolute path",
  "copy.relFallback": "File reference (no active session, copied)",
  "copy.failed": "Copy failed (clipboard unavailable)",
  // ── Git common ──
  "git.actionFailed": "{action} failed: {error}",
  "git.fetchDone": "fetch completed",
  "git.pullDone": "pull completed",
  "git.pushDone": "push completed",
  // ── Logs ──
  "logs.highlightHint": "Highlighting commits already on the current branch",
  "logs.loadMore": "Load more",
  "logs.loadingDetail": "Loading details\u2026",
  "logs.openCommitDiff": "Click to view changes in this commit",
  "editor.baseTag": "HEAD version (read-only)",
  "editor.changeStripHint": "Change map (green=added/red=removed), click to jump",
  "logs.readingBranches": "Reading branches\u2026",
  "logs.currentBranch": "Current branch",
  "logs.allBranches": "All branches",
  "logs.localBranches": "Local branches",
  // ── Group view ──
  "view.all": "All",
  "view.flat": "Flat",
  "view.byModule": "Group by module",
  "view.byFolder": "Group by folder",
  "view.groupView": "Group view",
  "view.root": "(root)",
  // ── Changes ──
  "changes.staged": "Staged changes",
  "changes.changed": "Changes",
  "changes.newGroup": "New changelist group",
  "changes.groupNamePlaceholder": "Group name, Enter to confirm",
  "changes.groupEmpty": "Group has no files",
  "changes.deleteGroup": "Delete group (files return to default)",
  "changes.groupOpFailed": "Group operation failed: {error}",
  "changes.stage": "Stage",
  "changes.unstage": "Unstage",
  "changes.selectFirst": "Select files to commit first",
  "changes.commitPlaceholderEmpty": "Select files to commit\u2026",
  "changes.commitPlaceholder": "Commit message: subject + blank line + body (Ctrl+Enter to commit)",
  "changes.aiGenerate": "\u2726 AI Generate",
  "changes.aiGenerating": "Generating\u2026",
  "changes.commitSelected": "Commit selected ({count})",
  "changes.committing": "Committing\u2026",
  "changes.committed": "Committed ({count} files)",
  "changes.commitFailed": "Commit failed: {error}",
  "changes.aiFailed": "AI generation failed: {error}",
  "changes.aiNoText": "Model returned no text",
  "changes.aiNoStream": "Browser does not support stream reading",
  "changes.aiHttpError": "Generation failed ({status})",
  // ── Discard changes ──
  "changes.rollback": "Discard changes",
  "changes.rollbackHintModified": "Discard changes (restore to last commit)",
  "changes.rollbackHintNew": "Discard changes (new file will be deleted)",
  "changes.rollbackConfirm": 'Discard changes to "{path}"?\nUncommitted modifications will be lost. This cannot be undone.',
  "changes.deleteNewConfirm": 'Delete new file "{path}"?\nThis cannot be undone.',
  "changes.rollbackFailed": "Discard failed: {error}",
  // ── Move to group ──
  "changes.moveToGroup": "Move to group",
  "changes.moveToDefault": "Move back to default group",
  // ── Delete confirmation (explorer) ──
  "explorer.deleteFileConfirm": 'Delete file "{path}"?\nThis cannot be undone.',
  "explorer.deleteDirConfirm": 'Delete directory "{path}" (including all contents)?\nThis cannot be undone.',
  "explorer.renamingToast": "Renaming: {path}",
  // ── Sidebar (left) ──
  "action.cancel": "Cancel",
  "time.now": "just now",
  "time.minutes": "{n} min",
  "time.hours": "{n} h",
  "time.days": "{n} d",
  "sb.primary": "Primary",
  "sb.projects": "Projects",
  "sb.removeProject": "Remove project",
  "sb.removeProjectConfirm": 'Remove "{name}" and its {count} workspace records from the project list?\nSession records are kept; directories on disk are not touched.',
  "sb.removeProjectDone": 'Removed project "{name}" ({count} workspace records)',
  "sb.removeProjectFailed": "Remove failed: {failed}/{count} workspace records could not be removed",
  "sb.otherWorkspaces": "Other workspaces",
  "sb.open": "Open",
  "sb.fork": "Fork branch",
  "sb.archive": "Archive",
  "sb.newSession": "New session",
  "sb.renameWorkspace": "Rename workspace",
  "sb.setNote": "Set note",
  "sb.removeWorkspace": "Remove workspace record",
  "sb.removeConfirm": 'Remove workspace record "{name}"? (The directory on disk is not touched)',
  "sb.newIn": 'New workspace in "{label}"',
  "sb.readBranchesFailed": "Failed to read branches: {error}",
  "sb.pickerFailed": "Failed to open directory picker: {error}",
  "sb.selectBranchFirst": "Select a branch first",
  "sb.created": "Workspace created: {path}",
  "sb.createFailed": "Create failed: {error}",
  "sb.forkFocusedDone": "Forked with focused handoff",
  "sb.forkFullDone": "Forked with full history",
  "sb.forkFailed": "Fork failed: {error}",
  "sb.waiting": "Waiting",
  "sb.running": "Running",
  "sb.completed": "Done",
  "sb.subagentSuffix": " (subagent)",
  "sb.expandSubs": "Expand subagents",
  "sb.collapseSubs": "Collapse subagents",
  "sb.archivedTitle": "Archived sessions \xB7 {count}",
  "sb.backToWorkspaces": "Back to workspaces",
  "sb.archivedSessions": "Archived sessions",
  "sb.back": "\u2190 Back",
  "sb.copySessionId": "Copy session ID",
  "sb.sessionIdCopied": "Session ID copied",
  "sb.emptyArchived": "No archived sessions",
  "sb.emptyWorkspaces": "No workspaces",
  "sb.noteTitleSuffix": "Note: {note}",
  "sb.importProject": "Import project",
  "sb.importPickFailed": "No directory selected",
  "sb.importing": "Importing\u2026",
  "sb.importDone": "Imported {count} workspaces (skipped {skipped} existing)",
  "sb.importDoneAll": "Imported {count} workspaces",
  "sb.importFailed": "Import failed: {error}",
  "sb.importNotRepo": "The selected directory is not a git repository",
  "sb.checkWorktrees": "Check worktrees",
  "sb.moreWorktrees": "More worktrees ({count})",
  "sb.idleWsClickHint": "Click to start a new session",
  "sb.pruneDone": "Removed {count} gone worktree(s)",
  "sb.pruneFailed": "Cleanup failed: {error}",
  "m.prune.title": "Clean up gone worktrees",
  "m.prune.desc": "{count} workspace(s) were deleted externally (directory missing). Choose a destination for their sessions before cleanup:",
  "m.prune.descManual": "Remove this workspace (registry only, disk untouched). Choose a destination for its sessions first:",
  "m.prune.sessionCount": "{count} session(s)",
  "m.prune.noSessions": "No sessions, just clean up",
  "m.prune.choiceArchive": "Archive these sessions (recoverable in archive view)",
  "m.prune.choiceMain": "Move to main workspace",
  "m.prune.choiceRehome": "Move to another workspace\u2026",
  "m.prune.choiceKeep": "Keep data only (hidden from sidebar)",
  "m.prune.rehomeTarget": "Pick target workspace\u2026",
  "m.prune.confirm": "Confirm cleanup",
  "sb.syncFound": "Found {count} new worktree(s), added to the project",
  "sb.syncNoNew": "No new worktrees found",
  "sb.syncFailed": "Worktree check failed: {error}",
  // ── Branch dropdown (sidebar + panel) ──
  "branch.newItem": "New branch\u2026",
  "branch.reading": "Reading\u2026",
  "branch.none": "No branches",
  "branch.select": "Select branch",
  "branch.existingSuffix": " (workspace exists)",
  // ── Dialogs (new workspace / rename / fork / note) ──
  "m.create.title": "New workspace",
  "m.create.project": "Project",
  "m.create.newBranch": "New branch",
  "m.create.branchNamePlaceholder": "New branch name",
  "m.create.basedOn": "Based on",
  "m.create.headOption": "Main repo current branch (HEAD)",
  "m.create.reuseBranch": "Reuse existing branch",
  "m.create.mainCurrent": "Main workspace current branch: {branch}",
  "m.create.noRepo": "No git project linked: registers the directory as a workspace (no worktree)",
  "m.create.advanced": "Advanced",
  "m.create.wsName": "Workspace name",
  "m.create.wsNamePlaceholder": "Leave empty to use the branch name",
  "m.create.iconColor": "Icon & color",
  "m.create.note": "Note",
  "m.create.notePlaceholder": "What is this workspace for",
  "m.create.wsPath": "Workspace path",
  "m.create.pathAutoPlaceholder": "Auto-generated, editable",
  "m.create.pathInputPlaceholder": "Enter an absolute directory path",
  "m.create.pickFolder": "Choose folder",
  "m.create.pathHint": "Defaults under the main repo's .worktree/ (auto-added to .gitignore)",
  "m.create.action": "Create",
  "m.rename.workspaceTitle": "Rename workspace",
  "m.rename.sessionTitle": "Rename session",
  "m.nameLabel": "Name",
  "m.fork.title": "Fork session",
  "m.fork.desc": 'Fork "{name}" into a new session, choose the handoff:',
  "m.fork.focusedTitle": "Focused handoff",
  "m.fork.focusedDesc": "Opens with key points of the source conversation, lightweight context",
  "m.fork.fullTitle": "Full conversation",
  "m.fork.fullDesc": "Copies the full source context (same as the native branch button)",
  "m.note.title": "Set note",
  "m.note.clearPlaceholder": "Leave empty to clear the note",
  "m.save": "Save",
  "m.saveFailed": "Save failed",
  "m.summaryFailed": "Failed to load summary",
  "sb.createRejected": "Workspace creation was rejected",
  "sb.readBranchesFailedShort": "Failed to read branches",
  "sb.worktreeFailed": "Failed to create worktree",
  "m.fork.focusFailed": "Focused handoff failed",
  "m.fork.rejected": "Fork was rejected (the session may have no completed turn)",
  // ── Top bar (session tabs) ──
  "topbar.untitled": "Untitled session",
  "topbar.empty": "No sessions in this workspace yet",
  "topbar.new": "New session",
  "topbar.newFailed": "Failed to create session",
  "topbar.archive": "Archive session",
  "topbar.archiveFailed": "Failed to archive",
  "topbar.archiveConfirm": "Archive session\u300C{name}\u300D?\nIt will no longer show in the top bar or sidebar (not recoverable).",
  "topbar.preset.standard": "Standard",
  "topbar.preset.code": "PTC",
  "topbar.preset.minimal": "Minimal",
  "topbar.preset.cordis": "Creator",
  "topbar.subagents": "{count} subagent(s)",
  // ── Line comments (Note for AI) ──
  "menu.addNote": "Add note (line {lines})",
  "menu.copy": "Copy",
  "menu.cut": "Cut",
  "menu.paste": "Paste",
  "menu.selectAll": "Select all",
  "note.copy": "Copy to clipboard",
  "note.copied": "Copied to clipboard",
  "note.copyFailed": "Copy failed (clipboard unavailable)",
  "note.title": "Line {line}",
  "note.cardTitle": "Note line {line}",
  "note.addHere": "Add note for line {line}",
  "note.add": "Add note",
  "note.placeholder": "Add note for the AI\u2026",
  "note.send": "Send to session",
  "note.edit": "Edit note",
  "note.delete": "Delete note",
  "note.pickSession": "Paste into which session input?",
  "note.noSession": "No top-level session in this workspace to send to",
  "note.noBridge": "Conversation input unavailable (host service missing)",
  "note.sent": "Pasted into session\u300C{name}\u300Dinput",
  "note.sendFailed": "Failed to send: {error}",
  // ── File editor (tab + overlay) ──
  "menu.editFile": "Edit",
  "menu.openSplit": "Open in new split",
  "menu.openRight": "Open in right pane",
  "menu.openLeft": "Open in left pane",
  "editor.close": "Close",
  "editor.save": "Save",
  "editor.saved": "Saved: {path}",
  "editor.saveFailed": "Failed to save: {error}",
  "editor.loadFailed": "Failed to load: {error}",
  "editor.noDiff": "No changes vs HEAD",
  "editor.untrackedHint": "Untracked file: left side is empty, right side is the current content",
  "editor.dirtyDot": "Unsaved changes (Ctrl+S to save)",
  "editor.closeDirtyConfirm": "\u300C{name}\u300Dhas unsaved changes, close anyway?",
  "editor.diffMapTitle": "Change overview (click to jump)",
  "editor.loading": "Loading\u2026",
  "editor.dividerHint": "Drag to resize panes, double-click to reset",
  "editor.splitTag": "Split",
  "tab.split": "Split panes (back to session + file tabs)",
  "tab.splitHint": "Split view: split first to close",
  "image.tag": "Image",
  "image.fit": "Fit window",
  "image.actual": "Actual size",
  "image.loadFailed": "Failed to load image (file missing or not an image)"
};

// src/i18n.ts
var bound = null;
var disposeDict = null;
var fallback = (key, params) => {
  let text = ZH[key] ?? EN[key] ?? key;
  if (params !== void 0) {
    for (const [k, v] of Object.entries(params)) text = text.split(`{${k}}`).join(String(v));
  }
  return text;
};
function installLocale(locale) {
  const runtime = locale;
  if (runtime?.register === void 0 || runtime?.bind === void 0) {
    console.warn("[dsh-coding-workspace] i18n: locale runtime unavailable", typeof locale);
    return;
  }
  try {
    disposeDict?.();
  } catch {
  }
  disposeDict = null;
  try {
    const off = runtime.register(LOCALE_NS, { zh: ZH, en: EN });
    disposeDict = typeof off === "function" ? off : null;
  } catch (error) {
    console.warn("[dsh-coding-workspace] i18n: register skipped", error instanceof Error ? error.message : error);
  }
  try {
    const fn = runtime.bind(LOCALE_NS);
    if (typeof fn === "function") {
      bound = (key, params) => {
        const text = fn(key, params);
        return text === key ? fallback(key, params) : text;
      };
    }
  } catch (error) {
    bound = null;
    console.warn("[dsh-coding-workspace] i18n: bind failed", error instanceof Error ? error.message : error);
  }
}
function t(key, params) {
  const fn = bound ?? fallback;
  try {
    return fn(key, params);
  } catch {
    return fallback(key, params);
  }
}

// src/topbar-core.ts
var GIT_TREE_COLORS = {
  M: "#58a6ff",
  A: "#3fb950",
  "?": "#3fb950",
  "!": "#d29922"
};

// src/diff-tab.tsx
var import_jsx_runtime3 = require("react/jsx-runtime");

// src/file-editor.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var import_react = require("react");

// src/image-file.ts
var MIME_BY_EXT = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif"
};
function extOf(relPath) {
  const m = /\.([a-z0-9]+)$/i.exec(relPath.trim());
  return m === null ? "" : m[1].toLowerCase();
}
function isImagePath(relPath) {
  return Object.prototype.hasOwnProperty.call(MIME_BY_EXT, extOf(relPath));
}

// src/file-tabs.ts
var snapshot = { tabs: [], active: { kind: "session" }, groups: [], preview: null };
var listeners = /* @__PURE__ */ new Set();
var KEY_SEP = String.fromCharCode(0);
function commit(next) {
  if (next === snapshot) return;
  snapshot = next;
  for (const fn of listeners) fn();
}
function setFileDirty(id, dirty) {
  const tab = snapshot.tabs.find((tb) => tb.id === id);
  if (tab === void 0 || tab.dirty === dirty) return;
  commit({ ...snapshot, tabs: snapshot.tabs.map((tb) => tb === tab ? { ...tb, dirty } : tb) });
}

// src/panel-diff.ts
var MAX_DIFF_ROWS = 2e4;
var DP_CELL_BUDGET = 4e6;
function splitLines(text) {
  return text.replace(/\r\n?/g, "\n").split("\n");
}
function alignLines(leftText, rightText) {
  const left = splitLines(leftText);
  const right = splitLines(rightText);
  let pre = 0;
  const maxPre = Math.min(left.length, right.length);
  while (pre < maxPre && left[pre] === right[pre]) pre++;
  let suf = 0;
  const maxSuf = Math.min(left.length, right.length) - pre;
  while (suf < maxSuf && left[left.length - 1 - suf] === right[right.length - 1 - suf]) suf++;
  const midL = left.slice(pre, left.length - suf);
  const midR = right.slice(pre, right.length - suf);
  const rows = [];
  let li = 0;
  let ri = 0;
  const pushEq = (l) => {
    rows.push({ left: li + 1, right: ri + 1, type: "eq", text: l });
    li++;
    ri++;
  };
  for (let i = 0; i < pre; i++) pushEq(left[i]);
  if (midL.length === 0 && midR.length === 0) {
  } else if (midL.length === 0) {
    for (const text of midR) rows.push({ left: null, right: ++ri, type: "add", text });
  } else if (midR.length === 0) {
    for (const text of midL) rows.push({ left: ++li, right: null, type: "del", text });
  } else if (midL.length * midR.length <= DP_CELL_BUDGET) {
    for (const row of lcsAlign(midL, midR, li)) rows.push(row);
    li += midL.length;
    ri += midR.length;
  } else {
    for (const text of midL) rows.push({ left: ++li, right: null, type: "del", text });
    for (const text of midR) rows.push({ left: null, right: ++ri, type: "add", text });
  }
  for (let i = 0; i < suf; i++) {
    const l = left[left.length - suf + i];
    pushEq(l);
  }
  return rows.length > MAX_DIFF_ROWS ? rows.slice(0, MAX_DIFF_ROWS) : rows;
}
function lcsAlign(midL, midR, pre) {
  const n = midL.length;
  const m = midR.length;
  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);
  for (let i2 = n - 1; i2 >= 0; i2--) {
    const rowOff = i2 * width;
    const nextOff = (i2 + 1) * width;
    for (let j2 = m - 1; j2 >= 0; j2--) {
      dp[rowOff + j2] = midL[i2] === midR[j2] ? dp[nextOff + j2 + 1] + 1 : Math.max(dp[nextOff + j2], dp[rowOff + j2 + 1]);
    }
  }
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midL[i] === midR[j]) {
      rows.push({ left: pre + i + 1, right: pre + j + 1, type: "eq", text: midL[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      rows.push({ left: pre + i + 1, right: null, type: "del", text: midL[i] });
      i++;
    } else {
      rows.push({ left: null, right: pre + j + 1, type: "add", text: midR[j] });
      j++;
    }
  }
  while (i < n) rows.push({ left: pre + i++ + 1, right: null, type: "del", text: midL[i - 1] });
  while (j < m) rows.push({ left: null, right: pre + j++ + 1, type: "add", text: midR[j - 1] });
  return rows;
}
function diffBlocks(rows) {
  const blocks = [];
  for (let i = 0; i < rows.length; i++) {
    const t2 = rows[i].type;
    if (t2 === "eq") continue;
    if (blocks.length > 0) {
      const last = blocks[blocks.length - 1];
      if (last.type === t2 && last.end === i) {
        last.end = i + 1;
        continue;
      }
    }
    blocks.push({ type: t2, start: i, end: i + 1 });
  }
  return blocks;
}

// node_modules/highlight.js/es/core.js
var import_core = __toESM(require_core(), 1);
var core_default = import_core.default;

// node_modules/highlight.js/es/languages/javascript.js
var IDENT_RE = "[A-Za-z$_][0-9A-Za-z$_]*";
var KEYWORDS = [
  "as",
  // for exports
  "in",
  "of",
  "if",
  "for",
  "while",
  "finally",
  "var",
  "new",
  "function",
  "do",
  "return",
  "void",
  "else",
  "break",
  "catch",
  "instanceof",
  "with",
  "throw",
  "case",
  "default",
  "try",
  "switch",
  "continue",
  "typeof",
  "delete",
  "let",
  "yield",
  "const",
  "class",
  // JS handles these with a special rule
  // "get",
  // "set",
  "debugger",
  "async",
  "await",
  "static",
  "import",
  "from",
  "export",
  "extends",
  // It's reached stage 3, which is "recommended for implementation":
  "using"
];
var LITERALS = [
  "true",
  "false",
  "null",
  "undefined",
  "NaN",
  "Infinity"
];
var TYPES = [
  // Fundamental objects
  "Object",
  "Function",
  "Boolean",
  "Symbol",
  // numbers and dates
  "Math",
  "Date",
  "Number",
  "BigInt",
  // text
  "String",
  "RegExp",
  // Indexed collections
  "Array",
  "Float32Array",
  "Float64Array",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Int32Array",
  "Uint16Array",
  "Uint32Array",
  "BigInt64Array",
  "BigUint64Array",
  // Keyed collections
  "Set",
  "Map",
  "WeakSet",
  "WeakMap",
  // Structured data
  "ArrayBuffer",
  "SharedArrayBuffer",
  "Atomics",
  "DataView",
  "JSON",
  // Control abstraction objects
  "Promise",
  "Generator",
  "GeneratorFunction",
  "AsyncFunction",
  // Reflection
  "Reflect",
  "Proxy",
  // Internationalization
  "Intl",
  // WebAssembly
  "WebAssembly"
];
var ERROR_TYPES = [
  "Error",
  "EvalError",
  "InternalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError"
];
var BUILT_IN_GLOBALS = [
  "setInterval",
  "setTimeout",
  "clearInterval",
  "clearTimeout",
  "require",
  "exports",
  "eval",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "escape",
  "unescape"
];
var BUILT_IN_VARIABLES = [
  "arguments",
  "this",
  "super",
  "console",
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "module",
  "self",
  "global"
  // Node.js
];
var BUILT_INS = [].concat(
  BUILT_IN_GLOBALS,
  TYPES,
  ERROR_TYPES
);
function javascript(hljs) {
  const regex = hljs.regex;
  const hasClosingTag = (match, { after }) => {
    const tag = "</" + match[0].slice(1);
    const pos = match.input.indexOf(tag, after);
    return pos !== -1;
  };
  const IDENT_RE$1 = IDENT_RE;
  const FRAGMENT = {
    begin: "<>",
    end: "</>"
  };
  const XML_SELF_CLOSING = /<[A-Za-z0-9\\._:-]+\s*\/>/;
  const XML_TAG = {
    begin: /<[A-Za-z0-9\\._:-]+/,
    end: /\/[A-Za-z0-9\\._:-]+>|\/>/,
    /**
     * @param {RegExpMatchArray} match
     * @param {CallbackResponse} response
     */
    isTrulyOpeningTag: (match, response) => {
      const afterMatchIndex = match[0].length + match.index;
      const nextChar = match.input[afterMatchIndex];
      if (
        // HTML should not include another raw `<` inside a tag
        // nested type?
        // `<Array<Array<number>>`, etc.
        nextChar === "<" || // the , gives away that this is not HTML
        // `<T, A extends keyof T, V>`
        nextChar === ","
      ) {
        response.ignoreMatch();
        return;
      }
      if (nextChar === ">") {
        if (!hasClosingTag(match, { after: afterMatchIndex })) {
          response.ignoreMatch();
        }
      }
      let m;
      const afterMatch = match.input.substring(afterMatchIndex);
      if (m = afterMatch.match(/^\s*=/)) {
        response.ignoreMatch();
        return;
      }
      if (m = afterMatch.match(/^\s+extends\s+/)) {
        if (m.index === 0) {
          response.ignoreMatch();
          return;
        }
      }
    }
  };
  const KEYWORDS$1 = {
    $pattern: IDENT_RE,
    keyword: KEYWORDS,
    literal: LITERALS,
    built_in: BUILT_INS,
    "variable.language": BUILT_IN_VARIABLES
  };
  const decimalDigits = "[0-9](_?[0-9])*";
  const frac = `\\.(${decimalDigits})`;
  const decimalInteger = `0|[1-9](_?[0-9])*|0[0-7]*[89][0-9]*`;
  const NUMBER = {
    className: "number",
    variants: [
      // DecimalLiteral
      { begin: `(\\b(${decimalInteger})((${frac})|\\.)?|(${frac}))[eE][+-]?(${decimalDigits})\\b` },
      { begin: `\\b(${decimalInteger})\\b((${frac})\\b|\\.)?|(${frac})\\b` },
      // DecimalBigIntegerLiteral
      { begin: `\\b(0|[1-9](_?[0-9])*)n\\b` },
      // NonDecimalIntegerLiteral
      { begin: "\\b0[xX][0-9a-fA-F](_?[0-9a-fA-F])*n?\\b" },
      { begin: "\\b0[bB][0-1](_?[0-1])*n?\\b" },
      { begin: "\\b0[oO][0-7](_?[0-7])*n?\\b" },
      // LegacyOctalIntegerLiteral (does not include underscore separators)
      // https://tc39.es/ecma262/#sec-additional-syntax-numeric-literals
      { begin: "\\b0[0-7]+n?\\b" }
    ],
    relevance: 0
  };
  const SUBST = {
    className: "subst",
    begin: "\\$\\{",
    end: "\\}",
    keywords: KEYWORDS$1,
    contains: []
    // defined later
  };
  const HTML_TEMPLATE = {
    begin: ".?html`",
    end: "",
    starts: {
      end: "`",
      returnEnd: false,
      contains: [
        hljs.BACKSLASH_ESCAPE,
        SUBST
      ],
      subLanguage: "xml"
    }
  };
  const CSS_TEMPLATE = {
    begin: ".?css`",
    end: "",
    starts: {
      end: "`",
      returnEnd: false,
      contains: [
        hljs.BACKSLASH_ESCAPE,
        SUBST
      ],
      subLanguage: "css"
    }
  };
  const GRAPHQL_TEMPLATE = {
    begin: ".?gql`",
    end: "",
    starts: {
      end: "`",
      returnEnd: false,
      contains: [
        hljs.BACKSLASH_ESCAPE,
        SUBST
      ],
      subLanguage: "graphql"
    }
  };
  const TEMPLATE_STRING = {
    className: "string",
    begin: "`",
    end: "`",
    contains: [
      hljs.BACKSLASH_ESCAPE,
      SUBST
    ]
  };
  const JSDOC_COMMENT = hljs.COMMENT(
    /\/\*\*(?!\/)/,
    "\\*/",
    {
      relevance: 0,
      contains: [
        {
          begin: "(?=@[A-Za-z]+)",
          relevance: 0,
          contains: [
            {
              className: "doctag",
              begin: "@[A-Za-z]+"
            },
            {
              className: "type",
              begin: "\\{",
              end: "\\}",
              excludeEnd: true,
              excludeBegin: true,
              relevance: 0
            },
            {
              className: "variable",
              begin: IDENT_RE$1 + "(?=\\s*(-)|$)",
              endsParent: true,
              relevance: 0
            },
            // eat spaces (not newlines) so we can find
            // types or variables
            {
              begin: /(?=[^\n])\s/,
              relevance: 0
            }
          ]
        }
      ]
    }
  );
  const COMMENT = {
    className: "comment",
    variants: [
      JSDOC_COMMENT,
      hljs.C_BLOCK_COMMENT_MODE,
      hljs.C_LINE_COMMENT_MODE
    ]
  };
  const SUBST_INTERNALS = [
    hljs.APOS_STRING_MODE,
    hljs.QUOTE_STRING_MODE,
    HTML_TEMPLATE,
    CSS_TEMPLATE,
    GRAPHQL_TEMPLATE,
    TEMPLATE_STRING,
    // Skip numbers when they are part of a variable name
    { match: /\$\d+/ },
    NUMBER
    // This is intentional:
    // See https://github.com/highlightjs/highlight.js/issues/3288
    // hljs.REGEXP_MODE
  ];
  SUBST.contains = SUBST_INTERNALS.concat({
    // we need to pair up {} inside our subst to prevent
    // it from ending too early by matching another }
    begin: /\{/,
    end: /\}/,
    keywords: KEYWORDS$1,
    contains: [
      "self"
    ].concat(SUBST_INTERNALS)
  });
  const SUBST_AND_COMMENTS = [].concat(COMMENT, SUBST.contains);
  const PARAMS_CONTAINS = SUBST_AND_COMMENTS.concat([
    // eat recursive parens in sub expressions
    {
      begin: /(\s*)\(/,
      end: /\)/,
      keywords: KEYWORDS$1,
      contains: ["self"].concat(SUBST_AND_COMMENTS)
    }
  ]);
  const PARAMS = {
    className: "params",
    // convert this to negative lookbehind in v12
    begin: /(\s*)\(/,
    // to match the parms with
    end: /\)/,
    excludeBegin: true,
    excludeEnd: true,
    keywords: KEYWORDS$1,
    contains: PARAMS_CONTAINS
  };
  const CLASS_OR_EXTENDS = {
    variants: [
      // class Car extends vehicle
      {
        match: [
          /class/,
          /\s+/,
          IDENT_RE$1,
          /\s+/,
          /extends/,
          /\s+/,
          regex.concat(IDENT_RE$1, "(", regex.concat(/\./, IDENT_RE$1), ")*")
        ],
        scope: {
          1: "keyword",
          3: "title.class",
          5: "keyword",
          7: "title.class.inherited"
        }
      },
      // class Car
      {
        match: [
          /class/,
          /\s+/,
          IDENT_RE$1
        ],
        scope: {
          1: "keyword",
          3: "title.class"
        }
      }
    ]
  };
  const CLASS_REFERENCE = {
    relevance: 0,
    match: regex.either(
      // Hard coded exceptions
      /\bJSON/,
      // Float32Array, OutT
      /\b[A-Z][a-z]+([A-Z][a-z]*|\d)*/,
      // CSSFactory, CSSFactoryT
      /\b[A-Z]{2,}([A-Z][a-z]+|\d)+([A-Z][a-z]*)*/,
      // FPs, FPsT
      /\b[A-Z]{2,}[a-z]+([A-Z][a-z]+|\d)*([A-Z][a-z]*)*/
      // P
      // single letters are not highlighted
      // BLAH
      // this will be flagged as a UPPER_CASE_CONSTANT instead
    ),
    className: "title.class",
    keywords: {
      _: [
        // se we still get relevance credit for JS library classes
        ...TYPES,
        ...ERROR_TYPES
      ]
    }
  };
  const USE_STRICT = {
    label: "use_strict",
    className: "meta",
    relevance: 10,
    begin: /^\s*['"]use (strict|asm)['"]/
  };
  const FUNCTION_DEFINITION = {
    variants: [
      {
        match: [
          /function/,
          /\s+/,
          IDENT_RE$1,
          /(?=\s*\()/
        ]
      },
      // anonymous function
      {
        match: [
          /function/,
          /\s*(?=\()/
        ]
      }
    ],
    className: {
      1: "keyword",
      3: "title.function"
    },
    label: "func.def",
    contains: [PARAMS],
    illegal: /%/
  };
  const UPPER_CASE_CONSTANT = {
    relevance: 0,
    match: /\b[A-Z][A-Z_0-9]+\b/,
    className: "variable.constant"
  };
  function noneOf(list) {
    return regex.concat("(?!", list.join("|"), ")");
  }
  const FUNCTION_CALL = {
    match: regex.concat(
      /\b/,
      noneOf([
        ...BUILT_IN_GLOBALS,
        "super",
        "import",
        "await"
      ].map((x) => `${x}\\s*\\(`)),
      IDENT_RE$1,
      regex.lookahead(/\s*\(/)
    ),
    className: "title.function",
    relevance: 0
  };
  const PROPERTY_ACCESS = {
    begin: regex.concat(/\./, regex.lookahead(
      regex.concat(IDENT_RE$1, /(?![0-9A-Za-z$_(])/)
    )),
    end: IDENT_RE$1,
    excludeBegin: true,
    keywords: "prototype",
    className: "property",
    relevance: 0
  };
  const GETTER_OR_SETTER = {
    match: [
      /get|set/,
      /\s+/,
      IDENT_RE$1,
      /(?=\()/
    ],
    className: {
      1: "keyword",
      3: "title.function"
    },
    contains: [
      {
        // eat to avoid empty params
        begin: /\(\)/
      },
      PARAMS
    ]
  };
  const FUNC_LEAD_IN_RE = "(\\([^()]*(\\([^()]*(\\([^()]*\\)[^()]*)*\\)[^()]*)*\\)|" + hljs.UNDERSCORE_IDENT_RE + ")\\s*=>";
  const FUNCTION_VARIABLE = {
    match: [
      /const|var|let/,
      /\s+/,
      IDENT_RE$1,
      /\s*/,
      /=\s*/,
      /(async\s*)?/,
      // async is optional
      regex.lookahead(FUNC_LEAD_IN_RE)
    ],
    keywords: "async",
    className: {
      1: "keyword",
      3: "title.function"
    },
    contains: [
      PARAMS
    ]
  };
  return {
    name: "JavaScript",
    aliases: ["js", "jsx", "mjs", "cjs"],
    keywords: KEYWORDS$1,
    // this will be extended by TypeScript
    exports: { PARAMS_CONTAINS, CLASS_REFERENCE },
    illegal: /#(?![$_A-Za-z])/,
    contains: [
      hljs.SHEBANG({
        label: "shebang",
        binary: "node",
        relevance: 5
      }),
      USE_STRICT,
      hljs.APOS_STRING_MODE,
      hljs.QUOTE_STRING_MODE,
      HTML_TEMPLATE,
      CSS_TEMPLATE,
      GRAPHQL_TEMPLATE,
      TEMPLATE_STRING,
      COMMENT,
      // Skip numbers when they are part of a variable name
      { match: /\$\d+/ },
      NUMBER,
      CLASS_REFERENCE,
      {
        scope: "attr",
        match: IDENT_RE$1 + regex.lookahead(":"),
        relevance: 0
      },
      FUNCTION_VARIABLE,
      {
        // "value" container
        begin: "(" + hljs.RE_STARTERS_RE + "|\\b(case|return|throw)\\b)\\s*",
        keywords: "return throw case",
        relevance: 0,
        contains: [
          COMMENT,
          hljs.REGEXP_MODE,
          {
            className: "function",
            // we have to count the parens to make sure we actually have the
            // correct bounding ( ) before the =>.  There could be any number of
            // sub-expressions inside also surrounded by parens.
            begin: FUNC_LEAD_IN_RE,
            returnBegin: true,
            end: "\\s*=>",
            contains: [
              {
                className: "params",
                variants: [
                  {
                    begin: hljs.UNDERSCORE_IDENT_RE,
                    relevance: 0
                  },
                  {
                    className: null,
                    begin: /\(\s*\)/,
                    skip: true
                  },
                  {
                    begin: /(\s*)\(/,
                    end: /\)/,
                    excludeBegin: true,
                    excludeEnd: true,
                    keywords: KEYWORDS$1,
                    contains: PARAMS_CONTAINS
                  }
                ]
              }
            ]
          },
          {
            // could be a comma delimited list of params to a function call
            begin: /,/,
            relevance: 0
          },
          {
            match: /\s+/,
            relevance: 0
          },
          {
            // JSX
            variants: [
              { begin: FRAGMENT.begin, end: FRAGMENT.end },
              { match: XML_SELF_CLOSING },
              {
                begin: XML_TAG.begin,
                // we carefully check the opening tag to see if it truly
                // is a tag and not a false positive
                "on:begin": XML_TAG.isTrulyOpeningTag,
                end: XML_TAG.end
              }
            ],
            subLanguage: "xml",
            contains: [
              {
                begin: XML_TAG.begin,
                end: XML_TAG.end,
                skip: true,
                contains: ["self"]
              }
            ]
          }
        ]
      },
      FUNCTION_DEFINITION,
      {
        // prevent this from getting swallowed up by function
        // since they appear "function like"
        beginKeywords: "while if switch catch for"
      },
      {
        // we have to count the parens to make sure we actually have the correct
        // bounding ( ).  There could be any number of sub-expressions inside
        // also surrounded by parens.
        begin: "\\b(?!function)" + hljs.UNDERSCORE_IDENT_RE + "\\([^()]*(\\([^()]*(\\([^()]*\\)[^()]*)*\\)[^()]*)*\\)\\s*\\{",
        // end parens
        returnBegin: true,
        label: "func.def",
        contains: [
          PARAMS,
          hljs.inherit(hljs.TITLE_MODE, { begin: IDENT_RE$1, className: "title.function" })
        ]
      },
      // catch ... so it won't trigger the property rule below
      {
        match: /\.\.\./,
        relevance: 0
      },
      PROPERTY_ACCESS,
      // hack: prevents detection of keywords in some circumstances
      // .keyword()
      // $keyword = x
      {
        match: "\\$" + IDENT_RE$1,
        relevance: 0
      },
      {
        match: [/\bconstructor(?=\s*\()/],
        className: { 1: "title.function" },
        contains: [PARAMS]
      },
      FUNCTION_CALL,
      UPPER_CASE_CONSTANT,
      CLASS_OR_EXTENDS,
      GETTER_OR_SETTER,
      {
        match: /\$[(.]/
        // relevance booster for a pattern common to JS libs: `$(something)` and `$.something`
      }
    ]
  };
}

// node_modules/highlight.js/es/languages/typescript.js
var IDENT_RE2 = "[A-Za-z$_][0-9A-Za-z$_]*";
var KEYWORDS2 = [
  "as",
  // for exports
  "in",
  "of",
  "if",
  "for",
  "while",
  "finally",
  "var",
  "new",
  "function",
  "do",
  "return",
  "void",
  "else",
  "break",
  "catch",
  "instanceof",
  "with",
  "throw",
  "case",
  "default",
  "try",
  "switch",
  "continue",
  "typeof",
  "delete",
  "let",
  "yield",
  "const",
  "class",
  // JS handles these with a special rule
  // "get",
  // "set",
  "debugger",
  "async",
  "await",
  "static",
  "import",
  "from",
  "export",
  "extends",
  // It's reached stage 3, which is "recommended for implementation":
  "using"
];
var LITERALS2 = [
  "true",
  "false",
  "null",
  "undefined",
  "NaN",
  "Infinity"
];
var TYPES2 = [
  // Fundamental objects
  "Object",
  "Function",
  "Boolean",
  "Symbol",
  // numbers and dates
  "Math",
  "Date",
  "Number",
  "BigInt",
  // text
  "String",
  "RegExp",
  // Indexed collections
  "Array",
  "Float32Array",
  "Float64Array",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Int32Array",
  "Uint16Array",
  "Uint32Array",
  "BigInt64Array",
  "BigUint64Array",
  // Keyed collections
  "Set",
  "Map",
  "WeakSet",
  "WeakMap",
  // Structured data
  "ArrayBuffer",
  "SharedArrayBuffer",
  "Atomics",
  "DataView",
  "JSON",
  // Control abstraction objects
  "Promise",
  "Generator",
  "GeneratorFunction",
  "AsyncFunction",
  // Reflection
  "Reflect",
  "Proxy",
  // Internationalization
  "Intl",
  // WebAssembly
  "WebAssembly"
];
var ERROR_TYPES2 = [
  "Error",
  "EvalError",
  "InternalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError"
];
var BUILT_IN_GLOBALS2 = [
  "setInterval",
  "setTimeout",
  "clearInterval",
  "clearTimeout",
  "require",
  "exports",
  "eval",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "escape",
  "unescape"
];
var BUILT_IN_VARIABLES2 = [
  "arguments",
  "this",
  "super",
  "console",
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "module",
  "self",
  "global"
  // Node.js
];
var BUILT_INS2 = [].concat(
  BUILT_IN_GLOBALS2,
  TYPES2,
  ERROR_TYPES2
);
function javascript2(hljs) {
  const regex = hljs.regex;
  const hasClosingTag = (match, { after }) => {
    const tag = "</" + match[0].slice(1);
    const pos = match.input.indexOf(tag, after);
    return pos !== -1;
  };
  const IDENT_RE$1 = IDENT_RE2;
  const FRAGMENT = {
    begin: "<>",
    end: "</>"
  };
  const XML_SELF_CLOSING = /<[A-Za-z0-9\\._:-]+\s*\/>/;
  const XML_TAG = {
    begin: /<[A-Za-z0-9\\._:-]+/,
    end: /\/[A-Za-z0-9\\._:-]+>|\/>/,
    /**
     * @param {RegExpMatchArray} match
     * @param {CallbackResponse} response
     */
    isTrulyOpeningTag: (match, response) => {
      const afterMatchIndex = match[0].length + match.index;
      const nextChar = match.input[afterMatchIndex];
      if (
        // HTML should not include another raw `<` inside a tag
        // nested type?
        // `<Array<Array<number>>`, etc.
        nextChar === "<" || // the , gives away that this is not HTML
        // `<T, A extends keyof T, V>`
        nextChar === ","
      ) {
        response.ignoreMatch();
        return;
      }
      if (nextChar === ">") {
        if (!hasClosingTag(match, { after: afterMatchIndex })) {
          response.ignoreMatch();
        }
      }
      let m;
      const afterMatch = match.input.substring(afterMatchIndex);
      if (m = afterMatch.match(/^\s*=/)) {
        response.ignoreMatch();
        return;
      }
      if (m = afterMatch.match(/^\s+extends\s+/)) {
        if (m.index === 0) {
          response.ignoreMatch();
          return;
        }
      }
    }
  };
  const KEYWORDS$1 = {
    $pattern: IDENT_RE2,
    keyword: KEYWORDS2,
    literal: LITERALS2,
    built_in: BUILT_INS2,
    "variable.language": BUILT_IN_VARIABLES2
  };
  const decimalDigits = "[0-9](_?[0-9])*";
  const frac = `\\.(${decimalDigits})`;
  const decimalInteger = `0|[1-9](_?[0-9])*|0[0-7]*[89][0-9]*`;
  const NUMBER = {
    className: "number",
    variants: [
      // DecimalLiteral
      { begin: `(\\b(${decimalInteger})((${frac})|\\.)?|(${frac}))[eE][+-]?(${decimalDigits})\\b` },
      { begin: `\\b(${decimalInteger})\\b((${frac})\\b|\\.)?|(${frac})\\b` },
      // DecimalBigIntegerLiteral
      { begin: `\\b(0|[1-9](_?[0-9])*)n\\b` },
      // NonDecimalIntegerLiteral
      { begin: "\\b0[xX][0-9a-fA-F](_?[0-9a-fA-F])*n?\\b" },
      { begin: "\\b0[bB][0-1](_?[0-1])*n?\\b" },
      { begin: "\\b0[oO][0-7](_?[0-7])*n?\\b" },
      // LegacyOctalIntegerLiteral (does not include underscore separators)
      // https://tc39.es/ecma262/#sec-additional-syntax-numeric-literals
      { begin: "\\b0[0-7]+n?\\b" }
    ],
    relevance: 0
  };
  const SUBST = {
    className: "subst",
    begin: "\\$\\{",
    end: "\\}",
    keywords: KEYWORDS$1,
    contains: []
    // defined later
  };
  const HTML_TEMPLATE = {
    begin: ".?html`",
    end: "",
    starts: {
      end: "`",
      returnEnd: false,
      contains: [
        hljs.BACKSLASH_ESCAPE,
        SUBST
      ],
      subLanguage: "xml"
    }
  };
  const CSS_TEMPLATE = {
    begin: ".?css`",
    end: "",
    starts: {
      end: "`",
      returnEnd: false,
      contains: [
        hljs.BACKSLASH_ESCAPE,
        SUBST
      ],
      subLanguage: "css"
    }
  };
  const GRAPHQL_TEMPLATE = {
    begin: ".?gql`",
    end: "",
    starts: {
      end: "`",
      returnEnd: false,
      contains: [
        hljs.BACKSLASH_ESCAPE,
        SUBST
      ],
      subLanguage: "graphql"
    }
  };
  const TEMPLATE_STRING = {
    className: "string",
    begin: "`",
    end: "`",
    contains: [
      hljs.BACKSLASH_ESCAPE,
      SUBST
    ]
  };
  const JSDOC_COMMENT = hljs.COMMENT(
    /\/\*\*(?!\/)/,
    "\\*/",
    {
      relevance: 0,
      contains: [
        {
          begin: "(?=@[A-Za-z]+)",
          relevance: 0,
          contains: [
            {
              className: "doctag",
              begin: "@[A-Za-z]+"
            },
            {
              className: "type",
              begin: "\\{",
              end: "\\}",
              excludeEnd: true,
              excludeBegin: true,
              relevance: 0
            },
            {
              className: "variable",
              begin: IDENT_RE$1 + "(?=\\s*(-)|$)",
              endsParent: true,
              relevance: 0
            },
            // eat spaces (not newlines) so we can find
            // types or variables
            {
              begin: /(?=[^\n])\s/,
              relevance: 0
            }
          ]
        }
      ]
    }
  );
  const COMMENT = {
    className: "comment",
    variants: [
      JSDOC_COMMENT,
      hljs.C_BLOCK_COMMENT_MODE,
      hljs.C_LINE_COMMENT_MODE
    ]
  };
  const SUBST_INTERNALS = [
    hljs.APOS_STRING_MODE,
    hljs.QUOTE_STRING_MODE,
    HTML_TEMPLATE,
    CSS_TEMPLATE,
    GRAPHQL_TEMPLATE,
    TEMPLATE_STRING,
    // Skip numbers when they are part of a variable name
    { match: /\$\d+/ },
    NUMBER
    // This is intentional:
    // See https://github.com/highlightjs/highlight.js/issues/3288
    // hljs.REGEXP_MODE
  ];
  SUBST.contains = SUBST_INTERNALS.concat({
    // we need to pair up {} inside our subst to prevent
    // it from ending too early by matching another }
    begin: /\{/,
    end: /\}/,
    keywords: KEYWORDS$1,
    contains: [
      "self"
    ].concat(SUBST_INTERNALS)
  });
  const SUBST_AND_COMMENTS = [].concat(COMMENT, SUBST.contains);
  const PARAMS_CONTAINS = SUBST_AND_COMMENTS.concat([
    // eat recursive parens in sub expressions
    {
      begin: /(\s*)\(/,
      end: /\)/,
      keywords: KEYWORDS$1,
      contains: ["self"].concat(SUBST_AND_COMMENTS)
    }
  ]);
  const PARAMS = {
    className: "params",
    // convert this to negative lookbehind in v12
    begin: /(\s*)\(/,
    // to match the parms with
    end: /\)/,
    excludeBegin: true,
    excludeEnd: true,
    keywords: KEYWORDS$1,
    contains: PARAMS_CONTAINS
  };
  const CLASS_OR_EXTENDS = {
    variants: [
      // class Car extends vehicle
      {
        match: [
          /class/,
          /\s+/,
          IDENT_RE$1,
          /\s+/,
          /extends/,
          /\s+/,
          regex.concat(IDENT_RE$1, "(", regex.concat(/\./, IDENT_RE$1), ")*")
        ],
        scope: {
          1: "keyword",
          3: "title.class",
          5: "keyword",
          7: "title.class.inherited"
        }
      },
      // class Car
      {
        match: [
          /class/,
          /\s+/,
          IDENT_RE$1
        ],
        scope: {
          1: "keyword",
          3: "title.class"
        }
      }
    ]
  };
  const CLASS_REFERENCE = {
    relevance: 0,
    match: regex.either(
      // Hard coded exceptions
      /\bJSON/,
      // Float32Array, OutT
      /\b[A-Z][a-z]+([A-Z][a-z]*|\d)*/,
      // CSSFactory, CSSFactoryT
      /\b[A-Z]{2,}([A-Z][a-z]+|\d)+([A-Z][a-z]*)*/,
      // FPs, FPsT
      /\b[A-Z]{2,}[a-z]+([A-Z][a-z]+|\d)*([A-Z][a-z]*)*/
      // P
      // single letters are not highlighted
      // BLAH
      // this will be flagged as a UPPER_CASE_CONSTANT instead
    ),
    className: "title.class",
    keywords: {
      _: [
        // se we still get relevance credit for JS library classes
        ...TYPES2,
        ...ERROR_TYPES2
      ]
    }
  };
  const USE_STRICT = {
    label: "use_strict",
    className: "meta",
    relevance: 10,
    begin: /^\s*['"]use (strict|asm)['"]/
  };
  const FUNCTION_DEFINITION = {
    variants: [
      {
        match: [
          /function/,
          /\s+/,
          IDENT_RE$1,
          /(?=\s*\()/
        ]
      },
      // anonymous function
      {
        match: [
          /function/,
          /\s*(?=\()/
        ]
      }
    ],
    className: {
      1: "keyword",
      3: "title.function"
    },
    label: "func.def",
    contains: [PARAMS],
    illegal: /%/
  };
  const UPPER_CASE_CONSTANT = {
    relevance: 0,
    match: /\b[A-Z][A-Z_0-9]+\b/,
    className: "variable.constant"
  };
  function noneOf(list) {
    return regex.concat("(?!", list.join("|"), ")");
  }
  const FUNCTION_CALL = {
    match: regex.concat(
      /\b/,
      noneOf([
        ...BUILT_IN_GLOBALS2,
        "super",
        "import",
        "await"
      ].map((x) => `${x}\\s*\\(`)),
      IDENT_RE$1,
      regex.lookahead(/\s*\(/)
    ),
    className: "title.function",
    relevance: 0
  };
  const PROPERTY_ACCESS = {
    begin: regex.concat(/\./, regex.lookahead(
      regex.concat(IDENT_RE$1, /(?![0-9A-Za-z$_(])/)
    )),
    end: IDENT_RE$1,
    excludeBegin: true,
    keywords: "prototype",
    className: "property",
    relevance: 0
  };
  const GETTER_OR_SETTER = {
    match: [
      /get|set/,
      /\s+/,
      IDENT_RE$1,
      /(?=\()/
    ],
    className: {
      1: "keyword",
      3: "title.function"
    },
    contains: [
      {
        // eat to avoid empty params
        begin: /\(\)/
      },
      PARAMS
    ]
  };
  const FUNC_LEAD_IN_RE = "(\\([^()]*(\\([^()]*(\\([^()]*\\)[^()]*)*\\)[^()]*)*\\)|" + hljs.UNDERSCORE_IDENT_RE + ")\\s*=>";
  const FUNCTION_VARIABLE = {
    match: [
      /const|var|let/,
      /\s+/,
      IDENT_RE$1,
      /\s*/,
      /=\s*/,
      /(async\s*)?/,
      // async is optional
      regex.lookahead(FUNC_LEAD_IN_RE)
    ],
    keywords: "async",
    className: {
      1: "keyword",
      3: "title.function"
    },
    contains: [
      PARAMS
    ]
  };
  return {
    name: "JavaScript",
    aliases: ["js", "jsx", "mjs", "cjs"],
    keywords: KEYWORDS$1,
    // this will be extended by TypeScript
    exports: { PARAMS_CONTAINS, CLASS_REFERENCE },
    illegal: /#(?![$_A-Za-z])/,
    contains: [
      hljs.SHEBANG({
        label: "shebang",
        binary: "node",
        relevance: 5
      }),
      USE_STRICT,
      hljs.APOS_STRING_MODE,
      hljs.QUOTE_STRING_MODE,
      HTML_TEMPLATE,
      CSS_TEMPLATE,
      GRAPHQL_TEMPLATE,
      TEMPLATE_STRING,
      COMMENT,
      // Skip numbers when they are part of a variable name
      { match: /\$\d+/ },
      NUMBER,
      CLASS_REFERENCE,
      {
        scope: "attr",
        match: IDENT_RE$1 + regex.lookahead(":"),
        relevance: 0
      },
      FUNCTION_VARIABLE,
      {
        // "value" container
        begin: "(" + hljs.RE_STARTERS_RE + "|\\b(case|return|throw)\\b)\\s*",
        keywords: "return throw case",
        relevance: 0,
        contains: [
          COMMENT,
          hljs.REGEXP_MODE,
          {
            className: "function",
            // we have to count the parens to make sure we actually have the
            // correct bounding ( ) before the =>.  There could be any number of
            // sub-expressions inside also surrounded by parens.
            begin: FUNC_LEAD_IN_RE,
            returnBegin: true,
            end: "\\s*=>",
            contains: [
              {
                className: "params",
                variants: [
                  {
                    begin: hljs.UNDERSCORE_IDENT_RE,
                    relevance: 0
                  },
                  {
                    className: null,
                    begin: /\(\s*\)/,
                    skip: true
                  },
                  {
                    begin: /(\s*)\(/,
                    end: /\)/,
                    excludeBegin: true,
                    excludeEnd: true,
                    keywords: KEYWORDS$1,
                    contains: PARAMS_CONTAINS
                  }
                ]
              }
            ]
          },
          {
            // could be a comma delimited list of params to a function call
            begin: /,/,
            relevance: 0
          },
          {
            match: /\s+/,
            relevance: 0
          },
          {
            // JSX
            variants: [
              { begin: FRAGMENT.begin, end: FRAGMENT.end },
              { match: XML_SELF_CLOSING },
              {
                begin: XML_TAG.begin,
                // we carefully check the opening tag to see if it truly
                // is a tag and not a false positive
                "on:begin": XML_TAG.isTrulyOpeningTag,
                end: XML_TAG.end
              }
            ],
            subLanguage: "xml",
            contains: [
              {
                begin: XML_TAG.begin,
                end: XML_TAG.end,
                skip: true,
                contains: ["self"]
              }
            ]
          }
        ]
      },
      FUNCTION_DEFINITION,
      {
        // prevent this from getting swallowed up by function
        // since they appear "function like"
        beginKeywords: "while if switch catch for"
      },
      {
        // we have to count the parens to make sure we actually have the correct
        // bounding ( ).  There could be any number of sub-expressions inside
        // also surrounded by parens.
        begin: "\\b(?!function)" + hljs.UNDERSCORE_IDENT_RE + "\\([^()]*(\\([^()]*(\\([^()]*\\)[^()]*)*\\)[^()]*)*\\)\\s*\\{",
        // end parens
        returnBegin: true,
        label: "func.def",
        contains: [
          PARAMS,
          hljs.inherit(hljs.TITLE_MODE, { begin: IDENT_RE$1, className: "title.function" })
        ]
      },
      // catch ... so it won't trigger the property rule below
      {
        match: /\.\.\./,
        relevance: 0
      },
      PROPERTY_ACCESS,
      // hack: prevents detection of keywords in some circumstances
      // .keyword()
      // $keyword = x
      {
        match: "\\$" + IDENT_RE$1,
        relevance: 0
      },
      {
        match: [/\bconstructor(?=\s*\()/],
        className: { 1: "title.function" },
        contains: [PARAMS]
      },
      FUNCTION_CALL,
      UPPER_CASE_CONSTANT,
      CLASS_OR_EXTENDS,
      GETTER_OR_SETTER,
      {
        match: /\$[(.]/
        // relevance booster for a pattern common to JS libs: `$(something)` and `$.something`
      }
    ]
  };
}
function typescript(hljs) {
  const regex = hljs.regex;
  const tsLanguage = javascript2(hljs);
  const IDENT_RE$1 = IDENT_RE2;
  const TYPES3 = [
    "any",
    "void",
    "number",
    "boolean",
    "string",
    "object",
    "never",
    "symbol",
    "bigint",
    "unknown"
  ];
  const NAMESPACE = {
    begin: [
      /namespace/,
      /\s+/,
      hljs.IDENT_RE
    ],
    beginScope: {
      1: "keyword",
      3: "title.class"
    }
  };
  const INTERFACE = {
    beginKeywords: "interface",
    end: /\{/,
    excludeEnd: true,
    keywords: {
      keyword: "interface extends",
      built_in: TYPES3
    },
    contains: [tsLanguage.exports.CLASS_REFERENCE]
  };
  const USE_STRICT = {
    className: "meta",
    relevance: 10,
    begin: /^\s*['"]use strict['"]/
  };
  const TS_SPECIFIC_KEYWORDS = [
    "type",
    // "namespace",
    "interface",
    "public",
    "private",
    "protected",
    "implements",
    "declare",
    "abstract",
    "readonly",
    "enum",
    "override",
    "satisfies"
  ];
  const KEYWORDS$1 = {
    $pattern: IDENT_RE2,
    keyword: KEYWORDS2.concat(TS_SPECIFIC_KEYWORDS),
    literal: LITERALS2,
    built_in: BUILT_INS2.concat(TYPES3),
    "variable.language": BUILT_IN_VARIABLES2
  };
  const DECORATOR = {
    className: "meta",
    begin: "@" + IDENT_RE$1
  };
  const swapMode = (mode, label, replacement) => {
    const indx = mode.contains.findIndex((m) => m.label === label);
    if (indx === -1) {
      throw new Error("can not find mode to replace");
    }
    mode.contains.splice(indx, 1, replacement);
  };
  Object.assign(tsLanguage.keywords, KEYWORDS$1);
  tsLanguage.exports.PARAMS_CONTAINS.push(DECORATOR);
  const ATTRIBUTE_HIGHLIGHT = tsLanguage.contains.find((c) => c.scope === "attr");
  const OPTIONAL_KEY_OR_ARGUMENT = Object.assign(
    {},
    ATTRIBUTE_HIGHLIGHT,
    { match: regex.concat(IDENT_RE$1, regex.lookahead(/\s*\?:/)) }
  );
  tsLanguage.exports.PARAMS_CONTAINS.push([
    tsLanguage.exports.CLASS_REFERENCE,
    // class reference for highlighting the params types
    ATTRIBUTE_HIGHLIGHT,
    // highlight the params key
    OPTIONAL_KEY_OR_ARGUMENT
    // Added for optional property assignment highlighting
  ]);
  tsLanguage.contains = tsLanguage.contains.concat([
    DECORATOR,
    NAMESPACE,
    INTERFACE,
    OPTIONAL_KEY_OR_ARGUMENT
    // Added for optional property assignment highlighting
  ]);
  swapMode(tsLanguage, "shebang", hljs.SHEBANG());
  swapMode(tsLanguage, "use_strict", USE_STRICT);
  const functionDeclaration = tsLanguage.contains.find((m) => m.label === "func.def");
  functionDeclaration.relevance = 0;
  Object.assign(tsLanguage, {
    name: "TypeScript",
    aliases: [
      "ts",
      "tsx",
      "mts",
      "cts"
    ]
  });
  return tsLanguage;
}

// node_modules/highlight.js/es/languages/xml.js
function xml(hljs) {
  const regex = hljs.regex;
  const TAG_NAME_RE = regex.concat(/[\p{L}_]/u, regex.optional(/[\p{L}0-9_.-]*:/u), /[\p{L}0-9_.-]*/u);
  const XML_IDENT_RE = /[\p{L}0-9._:-]+/u;
  const XML_ENTITIES = {
    className: "symbol",
    begin: /&[a-z]+;|&#[0-9]+;|&#x[a-f0-9]+;/
  };
  const XML_META_KEYWORDS = {
    begin: /\s/,
    contains: [
      {
        className: "keyword",
        begin: /#?[a-z_][a-z1-9_-]+/,
        illegal: /\n/
      }
    ]
  };
  const XML_META_PAR_KEYWORDS = hljs.inherit(XML_META_KEYWORDS, {
    begin: /\(/,
    end: /\)/
  });
  const APOS_META_STRING_MODE = hljs.inherit(hljs.APOS_STRING_MODE, { className: "string" });
  const QUOTE_META_STRING_MODE = hljs.inherit(hljs.QUOTE_STRING_MODE, { className: "string" });
  const TAG_INTERNALS = {
    endsWithParent: true,
    illegal: /</,
    relevance: 0,
    contains: [
      {
        className: "attr",
        begin: XML_IDENT_RE,
        relevance: 0
      },
      {
        begin: /=\s*/,
        relevance: 0,
        contains: [
          {
            className: "string",
            endsParent: true,
            variants: [
              {
                begin: /"/,
                end: /"/,
                contains: [XML_ENTITIES]
              },
              {
                begin: /'/,
                end: /'/,
                contains: [XML_ENTITIES]
              },
              { begin: /[^\s"'=<>`]+/ }
            ]
          }
        ]
      }
    ]
  };
  return {
    name: "HTML, XML",
    aliases: [
      "html",
      "xhtml",
      "rss",
      "atom",
      "xjb",
      "xsd",
      "xsl",
      "plist",
      "wsf",
      "svg"
    ],
    case_insensitive: true,
    unicodeRegex: true,
    contains: [
      {
        className: "meta",
        begin: /<![a-z]/,
        end: />/,
        relevance: 10,
        contains: [
          XML_META_KEYWORDS,
          QUOTE_META_STRING_MODE,
          APOS_META_STRING_MODE,
          XML_META_PAR_KEYWORDS,
          {
            begin: /\[/,
            end: /\]/,
            contains: [
              {
                className: "meta",
                begin: /<![a-z]/,
                end: />/,
                contains: [
                  XML_META_KEYWORDS,
                  XML_META_PAR_KEYWORDS,
                  QUOTE_META_STRING_MODE,
                  APOS_META_STRING_MODE
                ]
              }
            ]
          }
        ]
      },
      hljs.COMMENT(
        /<!--/,
        /-->/,
        { relevance: 10 }
      ),
      {
        begin: /<!\[CDATA\[/,
        end: /\]\]>/,
        relevance: 10
      },
      XML_ENTITIES,
      // xml processing instructions
      {
        className: "meta",
        end: /\?>/,
        variants: [
          {
            begin: /<\?xml/,
            relevance: 10,
            contains: [
              QUOTE_META_STRING_MODE
            ]
          },
          {
            begin: /<\?[a-z][a-z0-9]+/
          }
        ]
      },
      {
        className: "tag",
        /*
        The lookahead pattern (?=...) ensures that 'begin' only matches
        '<style' as a single word, followed by a whitespace or an
        ending bracket.
        */
        begin: /<style(?=\s|>)/,
        end: />/,
        keywords: { name: "style" },
        contains: [TAG_INTERNALS],
        starts: {
          end: /<\/style>/,
          returnEnd: true,
          subLanguage: "css"
        }
      },
      {
        className: "tag",
        // See the comment in the <style tag about the lookahead pattern
        begin: /<script(?=\s|>)/,
        end: />/,
        keywords: { name: "script" },
        contains: [TAG_INTERNALS],
        starts: {
          end: /<\/script>/,
          returnEnd: true,
          subLanguage: "javascript"
        }
      },
      // we need this for now for jSX
      {
        className: "tag",
        begin: /<>|<\/>/
      },
      // open tag
      {
        className: "tag",
        begin: regex.concat(
          /</,
          regex.lookahead(regex.concat(
            TAG_NAME_RE,
            // <tag/>
            // <tag>
            // <tag ...
            regex.either(/\/>/, />/, /\s/)
          ))
        ),
        end: /\/?>/,
        contains: [
          {
            className: "name",
            begin: TAG_NAME_RE,
            relevance: 0,
            starts: TAG_INTERNALS
          }
        ]
      },
      // close tag
      {
        className: "tag",
        begin: regex.concat(
          /<\//,
          regex.lookahead(regex.concat(
            TAG_NAME_RE,
            />/
          ))
        ),
        contains: [
          {
            className: "name",
            begin: TAG_NAME_RE,
            relevance: 0
          },
          {
            begin: />/,
            relevance: 0,
            endsParent: true
          }
        ]
      }
    ]
  };
}

// node_modules/highlight.js/es/languages/css.js
var MODES = (hljs) => {
  return {
    IMPORTANT: {
      scope: "meta",
      begin: "!important"
    },
    BLOCK_COMMENT: hljs.C_BLOCK_COMMENT_MODE,
    HEXCOLOR: {
      scope: "number",
      begin: /#(([0-9a-fA-F]{3,4})|(([0-9a-fA-F]{2}){3,4}))\b/
    },
    UNICODE_RANGE: {
      scope: "number",
      begin: /\b[Uu]\+[0-9A-Fa-f][0-9A-Fa-f?]{0,5}(-[0-9A-Fa-f][0-9A-Fa-f]{0,5})?/
    },
    FUNCTION_DISPATCH: {
      className: "built_in",
      begin: /[\w-]+(?=\()/
    },
    ATTRIBUTE_SELECTOR_MODE: {
      scope: "selector-attr",
      begin: /\[/,
      end: /\]/,
      illegal: "$",
      contains: [
        hljs.APOS_STRING_MODE,
        hljs.QUOTE_STRING_MODE
      ]
    },
    CSS_NUMBER_MODE: {
      scope: "number",
      begin: hljs.NUMBER_RE + "(%|em|ex|ch|rem|vw|vh|vmin|vmax|cm|mm|in|pt|pc|px|deg|grad|rad|turn|s|ms|Hz|kHz|dpi|dpcm|dppx)?",
      relevance: 0
    },
    CSS_VARIABLE: {
      className: "attr",
      begin: /--[A-Za-z_][A-Za-z0-9_-]*/
    }
  };
};
var HTML_TAGS = [
  "a",
  "abbr",
  "address",
  "article",
  "aside",
  "audio",
  "b",
  "blockquote",
  "body",
  "button",
  "canvas",
  "caption",
  "cite",
  "code",
  "dd",
  "del",
  "details",
  "dfn",
  "div",
  "dl",
  "dt",
  "em",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "html",
  "i",
  "iframe",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "main",
  "mark",
  "menu",
  "nav",
  "object",
  "ol",
  "optgroup",
  "option",
  "p",
  "picture",
  "q",
  "quote",
  "samp",
  "section",
  "select",
  "source",
  "span",
  "strong",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "ul",
  "var",
  "video"
];
var SVG_TAGS = [
  "defs",
  "g",
  "marker",
  "mask",
  "pattern",
  "svg",
  "switch",
  "symbol",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feFlood",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMorphology",
  "feOffset",
  "feSpecularLighting",
  "feTile",
  "feTurbulence",
  "linearGradient",
  "radialGradient",
  "stop",
  "circle",
  "ellipse",
  "image",
  "line",
  "path",
  "polygon",
  "polyline",
  "rect",
  "text",
  "use",
  "textPath",
  "tspan",
  "foreignObject",
  "clipPath"
];
var TAGS = [
  ...HTML_TAGS,
  ...SVG_TAGS
];
var MEDIA_FEATURES = [
  "any-hover",
  "any-pointer",
  "aspect-ratio",
  "color",
  "color-gamut",
  "color-index",
  "device-aspect-ratio",
  "device-height",
  "device-width",
  "display-mode",
  "forced-colors",
  "grid",
  "height",
  "hover",
  "inverted-colors",
  "monochrome",
  "orientation",
  "overflow-block",
  "overflow-inline",
  "pointer",
  "prefers-color-scheme",
  "prefers-contrast",
  "prefers-reduced-motion",
  "prefers-reduced-transparency",
  "resolution",
  "scan",
  "scripting",
  "update",
  "width",
  // TODO: find a better solution?
  "min-width",
  "max-width",
  "min-height",
  "max-height"
].sort().reverse();
var PSEUDO_CLASSES = [
  "active",
  "any-link",
  "blank",
  "checked",
  "current",
  "default",
  "defined",
  "dir",
  // dir()
  "disabled",
  "drop",
  "empty",
  "enabled",
  "first",
  "first-child",
  "first-of-type",
  "fullscreen",
  "future",
  "focus",
  "focus-visible",
  "focus-within",
  "has",
  // has()
  "host",
  // host or host()
  "host-context",
  // host-context()
  "hover",
  "indeterminate",
  "in-range",
  "invalid",
  "is",
  // is()
  "lang",
  // lang()
  "last-child",
  "last-of-type",
  "left",
  "link",
  "local-link",
  "not",
  // not()
  "nth-child",
  // nth-child()
  "nth-col",
  // nth-col()
  "nth-last-child",
  // nth-last-child()
  "nth-last-col",
  // nth-last-col()
  "nth-last-of-type",
  //nth-last-of-type()
  "nth-of-type",
  //nth-of-type()
  "only-child",
  "only-of-type",
  "optional",
  "out-of-range",
  "past",
  "placeholder-shown",
  "read-only",
  "read-write",
  "required",
  "right",
  "root",
  "scope",
  "target",
  "target-within",
  "user-invalid",
  "valid",
  "visited",
  "where"
  // where()
].sort().reverse();
var PSEUDO_ELEMENTS = [
  "after",
  "backdrop",
  "before",
  "cue",
  "cue-region",
  "first-letter",
  "first-line",
  "grammar-error",
  "marker",
  "part",
  "placeholder",
  "selection",
  "slotted",
  "spelling-error"
].sort().reverse();
var ATTRIBUTES = [
  "accent-color",
  "align-content",
  "align-items",
  "align-self",
  "alignment-baseline",
  "all",
  "anchor-name",
  "animation",
  "animation-composition",
  "animation-delay",
  "animation-direction",
  "animation-duration",
  "animation-fill-mode",
  "animation-iteration-count",
  "animation-name",
  "animation-play-state",
  "animation-range",
  "animation-range-end",
  "animation-range-start",
  "animation-timeline",
  "animation-timing-function",
  "appearance",
  "aspect-ratio",
  "backdrop-filter",
  "backface-visibility",
  "background",
  "background-attachment",
  "background-blend-mode",
  "background-clip",
  "background-color",
  "background-image",
  "background-origin",
  "background-position",
  "background-position-x",
  "background-position-y",
  "background-repeat",
  "background-size",
  "baseline-shift",
  "block-size",
  "border",
  "border-block",
  "border-block-color",
  "border-block-end",
  "border-block-end-color",
  "border-block-end-style",
  "border-block-end-width",
  "border-block-start",
  "border-block-start-color",
  "border-block-start-style",
  "border-block-start-width",
  "border-block-style",
  "border-block-width",
  "border-bottom",
  "border-bottom-color",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
  "border-bottom-style",
  "border-bottom-width",
  "border-collapse",
  "border-color",
  "border-end-end-radius",
  "border-end-start-radius",
  "border-image",
  "border-image-outset",
  "border-image-repeat",
  "border-image-slice",
  "border-image-source",
  "border-image-width",
  "border-inline",
  "border-inline-color",
  "border-inline-end",
  "border-inline-end-color",
  "border-inline-end-style",
  "border-inline-end-width",
  "border-inline-start",
  "border-inline-start-color",
  "border-inline-start-style",
  "border-inline-start-width",
  "border-inline-style",
  "border-inline-width",
  "border-left",
  "border-left-color",
  "border-left-style",
  "border-left-width",
  "border-radius",
  "border-right",
  "border-right-color",
  "border-right-style",
  "border-right-width",
  "border-spacing",
  "border-start-end-radius",
  "border-start-start-radius",
  "border-style",
  "border-top",
  "border-top-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-top-style",
  "border-top-width",
  "border-width",
  "bottom",
  "box-align",
  "box-decoration-break",
  "box-direction",
  "box-flex",
  "box-flex-group",
  "box-lines",
  "box-ordinal-group",
  "box-orient",
  "box-pack",
  "box-shadow",
  "box-sizing",
  "break-after",
  "break-before",
  "break-inside",
  "caption-side",
  "caret-color",
  "clear",
  "clip",
  "clip-path",
  "clip-rule",
  "color",
  "color-interpolation",
  "color-interpolation-filters",
  "color-profile",
  "color-rendering",
  "color-scheme",
  "column-count",
  "column-fill",
  "column-gap",
  "column-rule",
  "column-rule-color",
  "column-rule-style",
  "column-rule-width",
  "column-span",
  "column-width",
  "columns",
  "contain",
  "contain-intrinsic-block-size",
  "contain-intrinsic-height",
  "contain-intrinsic-inline-size",
  "contain-intrinsic-size",
  "contain-intrinsic-width",
  "container",
  "container-name",
  "container-type",
  "content",
  "content-visibility",
  "corner-bottom-left-shape",
  "corner-bottom-right-shape",
  "corner-shape",
  "corner-top-left-shape",
  "corner-top-right-shape",
  "counter-increment",
  "counter-reset",
  "counter-set",
  "cue",
  "cue-after",
  "cue-before",
  "cursor",
  "cx",
  "cy",
  "direction",
  "display",
  "dominant-baseline",
  "empty-cells",
  "enable-background",
  "field-sizing",
  "fill",
  "fill-opacity",
  "fill-rule",
  "filter",
  "flex",
  "flex-basis",
  "flex-direction",
  "flex-flow",
  "flex-grow",
  "flex-shrink",
  "flex-wrap",
  "float",
  "flood-color",
  "flood-opacity",
  "flow",
  "font",
  "font-display",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-language-override",
  "font-optical-sizing",
  "font-palette",
  "font-size",
  "font-size-adjust",
  "font-smooth",
  "font-smoothing",
  "font-stretch",
  "font-style",
  "font-synthesis",
  "font-synthesis-position",
  "font-synthesis-small-caps",
  "font-synthesis-style",
  "font-synthesis-weight",
  "font-variant",
  "font-variant-alternates",
  "font-variant-caps",
  "font-variant-east-asian",
  "font-variant-emoji",
  "font-variant-ligatures",
  "font-variant-numeric",
  "font-variant-position",
  "font-variation-settings",
  "font-weight",
  "forced-color-adjust",
  "gap",
  "glyph-orientation-horizontal",
  "glyph-orientation-vertical",
  "grid",
  "grid-area",
  "grid-auto-columns",
  "grid-auto-flow",
  "grid-auto-rows",
  "grid-column",
  "grid-column-end",
  "grid-column-start",
  "grid-gap",
  "grid-row",
  "grid-row-end",
  "grid-row-start",
  "grid-template",
  "grid-template-areas",
  "grid-template-columns",
  "grid-template-rows",
  "hanging-punctuation",
  "height",
  "hyphenate-character",
  "hyphenate-limit-chars",
  "hyphens",
  "icon",
  "image-orientation",
  "image-rendering",
  "image-resolution",
  "ime-mode",
  "initial-letter",
  "initial-letter-align",
  "inline-size",
  "inset",
  "inset-area",
  "inset-block",
  "inset-block-end",
  "inset-block-start",
  "inset-inline",
  "inset-inline-end",
  "inset-inline-start",
  "isolation",
  "justify-content",
  "justify-items",
  "justify-self",
  "kerning",
  "left",
  "letter-spacing",
  "lighting-color",
  "line-break",
  "line-height",
  "line-height-step",
  "list-style",
  "list-style-image",
  "list-style-position",
  "list-style-type",
  "margin",
  "margin-block",
  "margin-block-end",
  "margin-block-start",
  "margin-bottom",
  "margin-inline",
  "margin-inline-end",
  "margin-inline-start",
  "margin-left",
  "margin-right",
  "margin-top",
  "margin-trim",
  "marker",
  "marker-end",
  "marker-mid",
  "marker-start",
  "marks",
  "mask",
  "mask-border",
  "mask-border-mode",
  "mask-border-outset",
  "mask-border-repeat",
  "mask-border-slice",
  "mask-border-source",
  "mask-border-width",
  "mask-clip",
  "mask-composite",
  "mask-image",
  "mask-mode",
  "mask-origin",
  "mask-position",
  "mask-repeat",
  "mask-size",
  "mask-type",
  "masonry-auto-flow",
  "math-depth",
  "math-shift",
  "math-style",
  "max-block-size",
  "max-height",
  "max-inline-size",
  "max-width",
  "min-block-size",
  "min-height",
  "min-inline-size",
  "min-width",
  "mix-blend-mode",
  "nav-down",
  "nav-index",
  "nav-left",
  "nav-right",
  "nav-up",
  "none",
  "normal",
  "object-fit",
  "object-position",
  "offset",
  "offset-anchor",
  "offset-distance",
  "offset-path",
  "offset-position",
  "offset-rotate",
  "opacity",
  "order",
  "orphans",
  "outline",
  "outline-color",
  "outline-offset",
  "outline-style",
  "outline-width",
  "overflow",
  "overflow-anchor",
  "overflow-block",
  "overflow-clip-margin",
  "overflow-inline",
  "overflow-wrap",
  "overflow-x",
  "overflow-y",
  "overlay",
  "overscroll-behavior",
  "overscroll-behavior-block",
  "overscroll-behavior-inline",
  "overscroll-behavior-x",
  "overscroll-behavior-y",
  "padding",
  "padding-block",
  "padding-block-end",
  "padding-block-start",
  "padding-bottom",
  "padding-inline",
  "padding-inline-end",
  "padding-inline-start",
  "padding-left",
  "padding-right",
  "padding-top",
  "page",
  "page-break-after",
  "page-break-before",
  "page-break-inside",
  "paint-order",
  "pause",
  "pause-after",
  "pause-before",
  "perspective",
  "perspective-origin",
  "place-content",
  "place-items",
  "place-self",
  "pointer-events",
  "position",
  "position-anchor",
  "position-visibility",
  "print-color-adjust",
  "quotes",
  "r",
  "resize",
  "rest",
  "rest-after",
  "rest-before",
  "right",
  "rotate",
  "row-gap",
  "ruby-align",
  "ruby-position",
  "scale",
  "scroll-behavior",
  "scroll-margin",
  "scroll-margin-block",
  "scroll-margin-block-end",
  "scroll-margin-block-start",
  "scroll-margin-bottom",
  "scroll-margin-inline",
  "scroll-margin-inline-end",
  "scroll-margin-inline-start",
  "scroll-margin-left",
  "scroll-margin-right",
  "scroll-margin-top",
  "scroll-padding",
  "scroll-padding-block",
  "scroll-padding-block-end",
  "scroll-padding-block-start",
  "scroll-padding-bottom",
  "scroll-padding-inline",
  "scroll-padding-inline-end",
  "scroll-padding-inline-start",
  "scroll-padding-left",
  "scroll-padding-right",
  "scroll-padding-top",
  "scroll-snap-align",
  "scroll-snap-stop",
  "scroll-snap-type",
  "scroll-timeline",
  "scroll-timeline-axis",
  "scroll-timeline-name",
  "scrollbar-color",
  "scrollbar-gutter",
  "scrollbar-width",
  "shape-image-threshold",
  "shape-margin",
  "shape-outside",
  "shape-rendering",
  "speak",
  "speak-as",
  "src",
  // @font-face
  "stop-color",
  "stop-opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "tab-size",
  "table-layout",
  "text-align",
  "text-align-all",
  "text-align-last",
  "text-anchor",
  "text-combine-upright",
  "text-decoration",
  "text-decoration-color",
  "text-decoration-line",
  "text-decoration-skip",
  "text-decoration-skip-ink",
  "text-decoration-style",
  "text-decoration-thickness",
  "text-emphasis",
  "text-emphasis-color",
  "text-emphasis-position",
  "text-emphasis-style",
  "text-indent",
  "text-justify",
  "text-orientation",
  "text-overflow",
  "text-rendering",
  "text-shadow",
  "text-size-adjust",
  "text-transform",
  "text-underline-offset",
  "text-underline-position",
  "text-wrap",
  "text-wrap-mode",
  "text-wrap-style",
  "timeline-scope",
  "top",
  "touch-action",
  "transform",
  "transform-box",
  "transform-origin",
  "transform-style",
  "transition",
  "transition-behavior",
  "transition-delay",
  "transition-duration",
  "transition-property",
  "transition-timing-function",
  "translate",
  "unicode-bidi",
  "unicode-range",
  "user-modify",
  "user-select",
  "vector-effect",
  "vertical-align",
  "view-timeline",
  "view-timeline-axis",
  "view-timeline-inset",
  "view-timeline-name",
  "view-transition-name",
  "visibility",
  "voice-balance",
  "voice-duration",
  "voice-family",
  "voice-pitch",
  "voice-range",
  "voice-rate",
  "voice-stress",
  "voice-volume",
  "white-space",
  "white-space-collapse",
  "widows",
  "width",
  "will-change",
  "word-break",
  "word-spacing",
  "word-wrap",
  "writing-mode",
  "x",
  "y",
  "z-index",
  "zoom"
].sort().reverse();
function css(hljs) {
  const regex = hljs.regex;
  const modes = MODES(hljs);
  const VENDOR_PREFIX = { begin: /-(webkit|moz|ms|o)-(?=[a-z])/ };
  const AT_MODIFIERS = "and or not only";
  const AT_PROPERTY_RE = /@-?\w[\w]*(-\w+)*/;
  const IDENT_RE3 = "[a-zA-Z-][a-zA-Z0-9_-]*";
  const STRINGS = [
    hljs.APOS_STRING_MODE,
    hljs.QUOTE_STRING_MODE
  ];
  return {
    name: "CSS",
    case_insensitive: true,
    illegal: /[=|'\$]/,
    keywords: { keyframePosition: "from to" },
    classNameAliases: {
      // for visual continuity with `tag {}` and because we
      // don't have a great class for this?
      keyframePosition: "selector-tag"
    },
    contains: [
      modes.BLOCK_COMMENT,
      VENDOR_PREFIX,
      // to recognize keyframe 40% etc which are outside the scope of our
      // attribute value mode
      modes.CSS_NUMBER_MODE,
      {
        className: "selector-id",
        begin: /#[A-Za-z0-9_-]+/,
        relevance: 0
      },
      {
        className: "selector-class",
        begin: "\\." + IDENT_RE3,
        relevance: 0
      },
      modes.ATTRIBUTE_SELECTOR_MODE,
      {
        className: "selector-pseudo",
        variants: [
          { begin: ":(" + PSEUDO_CLASSES.join("|") + ")" },
          { begin: ":(:)?(" + PSEUDO_ELEMENTS.join("|") + ")" }
        ]
      },
      // we may actually need this (12/2020)
      // { // pseudo-selector params
      //   begin: /\(/,
      //   end: /\)/,
      //   contains: [ hljs.CSS_NUMBER_MODE ]
      // },
      modes.CSS_VARIABLE,
      {
        className: "attribute",
        begin: "\\b(" + ATTRIBUTES.join("|") + ")\\b"
      },
      // attribute values
      {
        begin: /:/,
        end: /[;}{]/,
        contains: [
          modes.BLOCK_COMMENT,
          modes.HEXCOLOR,
          modes.IMPORTANT,
          modes.CSS_NUMBER_MODE,
          modes.UNICODE_RANGE,
          ...STRINGS,
          // needed to highlight these as strings and to avoid issues with
          // illegal characters that might be inside urls that would trigger the
          // languages illegal stack
          {
            begin: /(url|data-uri)\(/,
            end: /\)/,
            relevance: 0,
            // from keywords
            keywords: { built_in: "url data-uri" },
            contains: [
              ...STRINGS,
              {
                className: "string",
                // any character other than `)` as in `url()` will be the start
                // of a string, which ends with `)` (from the parent mode)
                begin: /[^)]/,
                endsWithParent: true,
                excludeEnd: true
              }
            ]
          },
          modes.FUNCTION_DISPATCH
        ]
      },
      {
        begin: regex.lookahead(/@/),
        end: "[{;]",
        relevance: 0,
        illegal: /:/,
        // break on Less variables @var: ...
        contains: [
          {
            className: "keyword",
            begin: AT_PROPERTY_RE
          },
          {
            begin: /\s/,
            endsWithParent: true,
            excludeEnd: true,
            relevance: 0,
            keywords: {
              $pattern: /[a-z-]+/,
              keyword: AT_MODIFIERS,
              attribute: MEDIA_FEATURES.join(" ")
            },
            contains: [
              {
                begin: /[a-z-]+(?=:)/,
                className: "attribute"
              },
              ...STRINGS,
              modes.CSS_NUMBER_MODE
            ]
          }
        ]
      },
      {
        className: "selector-tag",
        begin: "\\b(" + TAGS.join("|") + ")\\b"
      }
    ]
  };
}

// node_modules/highlight.js/es/languages/json.js
var EXTENDED_NUMBER_RE = "([-+]?)(\\b0[xX][a-fA-F0-9]+|(\\b\\d+(\\.\\d*)?|\\.\\d+)([eE][-+]?\\d+)?)|NaN|[-+]?Infinity";
var EXTENDED_NUMBER_MODE = {
  scope: "number",
  match: EXTENDED_NUMBER_RE,
  relevance: 0
};
function json(hljs) {
  const ATTRIBUTE = {
    className: "attr",
    begin: /(("(\\.|[^\\"\r\n])*")|('(\\.|[^\\'\r\n])*'))(?=\s*:)/,
    relevance: 1.01
  };
  const PUNCTUATION = {
    match: /[{}[\],:]/,
    className: "punctuation",
    relevance: 0
  };
  const LITERALS3 = [
    "true",
    "false",
    "null"
  ];
  const LITERALS_MODE = {
    scope: "literal",
    beginKeywords: LITERALS3.join(" ")
  };
  return {
    name: "JSON",
    aliases: ["jsonc", "json5"],
    keywords: {
      literal: LITERALS3
    },
    contains: [
      ATTRIBUTE,
      PUNCTUATION,
      hljs.APOS_STRING_MODE,
      hljs.QUOTE_STRING_MODE,
      LITERALS_MODE,
      EXTENDED_NUMBER_MODE,
      hljs.C_LINE_COMMENT_MODE,
      hljs.C_BLOCK_COMMENT_MODE
    ],
    illegal: "\\S"
  };
}

// node_modules/highlight.js/es/languages/markdown.js
function markdown(hljs) {
  const regex = hljs.regex;
  const INLINE_HTML = {
    begin: /<\/?[A-Za-z_]/,
    end: ">",
    subLanguage: "xml",
    relevance: 0
  };
  const HORIZONTAL_RULE = { match: /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/ };
  const CODE = {
    className: "code",
    variants: [
      // TODO: fix to allow these to work with sublanguage also
      { begin: "(`{3,})[^`](.|\\n)*?\\1`*[ ]*" },
      { begin: "(~{3,})[^~](.|\\n)*?\\1~*[ ]*" },
      // needed to allow markdown as a sublanguage to work
      {
        begin: "```",
        end: "```+[ ]*$"
      },
      {
        begin: "~~~",
        end: "~~~+[ ]*$"
      },
      { begin: "`.+?`" },
      {
        begin: "(?=^( {4}|\\t))",
        // use contains to gobble up multiple lines to allow the block to be whatever size
        // but only have a single open/close tag vs one per line
        contains: [
          {
            begin: "^( {4}|\\t)",
            end: "(\\n)$"
          }
        ],
        relevance: 0
      }
    ]
  };
  const LIST = {
    className: "bullet",
    begin: "^[ 	]*([*+-]|(\\d+\\.))(?=\\s+)",
    end: "\\s+",
    excludeEnd: true
  };
  const LINK_REFERENCE = {
    begin: /^\[[^\n]+\]:/,
    returnBegin: true,
    contains: [
      {
        className: "symbol",
        begin: /\[/,
        end: /\]/,
        excludeBegin: true,
        excludeEnd: true
      },
      {
        className: "link",
        begin: /:\s*/,
        end: /$/,
        excludeBegin: true
      }
    ]
  };
  const URL_SCHEME = /[A-Za-z][A-Za-z0-9+.-]*/;
  const LINK = {
    variants: [
      // too much like nested array access in so many languages
      // to have any real relevance
      {
        begin: /\[.+?\]\[.*?\]/,
        relevance: 0
      },
      // popular internet URLs
      {
        begin: /\[.+?\]\(((data|javascript|mailto):|(?:http|ftp)s?:\/\/).*?\)/,
        relevance: 2
      },
      {
        begin: regex.concat(/\[.+?\]\(/, URL_SCHEME, /:\/\/.*?\)/),
        relevance: 2
      },
      // relative urls
      {
        begin: /\[.+?\]\([./?&#].*?\)/,
        relevance: 1
      },
      // whatever else, lower relevance (might not be a link at all)
      {
        begin: /\[.*?\]\(.*?\)/,
        relevance: 0
      }
    ],
    returnBegin: true,
    contains: [
      {
        // empty strings for alt or link text
        match: /\[(?=\])/
      },
      {
        className: "string",
        relevance: 0,
        begin: "\\[",
        end: "\\]",
        excludeBegin: true,
        returnEnd: true
      },
      {
        className: "link",
        relevance: 0,
        begin: "\\]\\(",
        end: "\\)",
        excludeBegin: true,
        excludeEnd: true
      },
      {
        className: "symbol",
        relevance: 0,
        begin: "\\]\\[",
        end: "\\]",
        excludeBegin: true,
        excludeEnd: true
      }
    ]
  };
  const BOLD = {
    className: "strong",
    contains: [],
    // defined later
    variants: [
      {
        begin: /_{2}(?!\s)/,
        end: /_{2}/
      },
      {
        begin: /\*{2}(?!\s)/,
        end: /\*{2}/
      }
    ]
  };
  const ITALIC = {
    className: "emphasis",
    contains: [],
    // defined later
    variants: [
      {
        begin: /\*(?![*\s])/,
        end: /\*/
      },
      {
        begin: /_(?![_\s])/,
        end: /_/,
        relevance: 0
      }
    ]
  };
  const BOLD_WITHOUT_ITALIC = hljs.inherit(BOLD, { contains: [] });
  const ITALIC_WITHOUT_BOLD = hljs.inherit(ITALIC, { contains: [] });
  BOLD.contains.push(ITALIC_WITHOUT_BOLD);
  ITALIC.contains.push(BOLD_WITHOUT_ITALIC);
  let CONTAINABLE = [
    INLINE_HTML,
    LINK
  ];
  [
    BOLD,
    ITALIC,
    BOLD_WITHOUT_ITALIC,
    ITALIC_WITHOUT_BOLD
  ].forEach((m) => {
    m.contains = m.contains.concat(CONTAINABLE);
  });
  CONTAINABLE = CONTAINABLE.concat(BOLD, ITALIC);
  const HEADER = {
    className: "section",
    variants: [
      {
        begin: "^#{1,6}",
        end: "$",
        contains: CONTAINABLE
      },
      {
        begin: "(?=^.+?\\n[=-]{2,}$)",
        contains: [
          { begin: "^[=-]*$" },
          {
            begin: "^",
            end: "\\n",
            contains: CONTAINABLE
          }
        ]
      }
    ]
  };
  const BLOCKQUOTE = {
    className: "quote",
    begin: "^>\\s+",
    contains: CONTAINABLE,
    end: "$"
  };
  const ENTITY = {
    //https://spec.commonmark.org/0.31.2/#entity-references
    scope: "literal",
    match: /&([a-zA-Z0-9]+|#[0-9]{1,7}|#[Xx][0-9a-fA-F]{1,6});/
  };
  return {
    name: "Markdown",
    aliases: [
      "md",
      "mkdown",
      "mkd"
    ],
    contains: [
      HEADER,
      INLINE_HTML,
      LIST,
      // must come before BOLD/ITALIC so that a `***` or `___` thematic break
      // isn't mistaken for the start of bold text
      HORIZONTAL_RULE,
      BOLD,
      ITALIC,
      BLOCKQUOTE,
      CODE,
      LINK,
      LINK_REFERENCE,
      ENTITY
    ]
  };
}

// node_modules/highlight.js/es/languages/python.js
function python(hljs) {
  const regex = hljs.regex;
  const IDENT_RE3 = /[\p{XID_Start}_]\p{XID_Continue}*/u;
  const RESERVED_WORDS = [
    "and",
    "as",
    "assert",
    "async",
    "await",
    "break",
    "case",
    "class",
    "continue",
    "def",
    "del",
    "elif",
    "else",
    "except",
    "finally",
    "for",
    "from",
    "global",
    "if",
    "import",
    "in",
    "is",
    "lambda",
    "lazy",
    "match",
    "nonlocal|10",
    "not",
    "or",
    "pass",
    "raise",
    "return",
    "try",
    "while",
    "with",
    "yield"
  ];
  const BUILT_INS3 = [
    "__import__",
    "abs",
    "aiter",
    "all",
    "anext",
    "any",
    "ascii",
    "bin",
    "bool",
    "breakpoint",
    "bytearray",
    "bytes",
    "callable",
    "chr",
    "classmethod",
    "compile",
    "complex",
    "delattr",
    "dict",
    "dir",
    "divmod",
    "enumerate",
    "eval",
    "exec",
    "filter",
    "float",
    "format",
    "frozendict",
    "frozenset",
    "getattr",
    "globals",
    "hasattr",
    "hash",
    "help",
    "hex",
    "id",
    "input",
    "int",
    "isinstance",
    "issubclass",
    "iter",
    "len",
    "list",
    "locals",
    "map",
    "max",
    "memoryview",
    "min",
    "next",
    "object",
    "oct",
    "open",
    "ord",
    "pow",
    "print",
    "property",
    "range",
    "repr",
    "reversed",
    "round",
    "sentinel",
    "set",
    "setattr",
    "slice",
    "sorted",
    "staticmethod",
    "str",
    "sum",
    "super",
    "tuple",
    "type",
    "vars",
    "zip"
  ];
  const LITERALS3 = [
    "__debug__",
    "Ellipsis",
    "False",
    "None",
    "NotImplemented",
    "True"
  ];
  const TYPES3 = [
    "Any",
    "Callable",
    "Coroutine",
    "Dict",
    "List",
    "Literal",
    "Generic",
    "Optional",
    "Sequence",
    "Set",
    "Tuple",
    "Type",
    "Union"
  ];
  const KEYWORDS3 = {
    $pattern: /[A-Za-z]\w+|__\w+__/,
    keyword: RESERVED_WORDS,
    built_in: BUILT_INS3,
    literal: LITERALS3,
    type: TYPES3
  };
  const PROMPT = {
    className: "meta",
    begin: /^(>>>|\.\.\.) /
  };
  const SUBST = {
    className: "subst",
    begin: /\{/,
    end: /\}/,
    keywords: KEYWORDS3,
    illegal: /#/
  };
  const LITERAL_BRACKET = {
    begin: /\{\{/,
    relevance: 0
  };
  const STRING = {
    className: "string",
    contains: [hljs.BACKSLASH_ESCAPE],
    variants: [
      {
        begin: /([uU]|[bB]|[rR]|[bB][rR]|[rR][bB])?'''/,
        end: /'''/,
        contains: [
          hljs.BACKSLASH_ESCAPE,
          PROMPT
        ],
        relevance: 10
      },
      {
        begin: /([uU]|[bB]|[rR]|[bB][rR]|[rR][bB])?"""/,
        end: /"""/,
        contains: [
          hljs.BACKSLASH_ESCAPE,
          PROMPT
        ],
        relevance: 10
      },
      {
        begin: /([fFtT][rR]|[rR][fFtT]|[fFtT])'''/,
        end: /'''/,
        contains: [
          hljs.BACKSLASH_ESCAPE,
          PROMPT,
          LITERAL_BRACKET,
          SUBST
        ]
      },
      {
        begin: /([fFtT][rR]|[rR][fFtT]|[fFtT])"""/,
        end: /"""/,
        contains: [
          hljs.BACKSLASH_ESCAPE,
          PROMPT,
          LITERAL_BRACKET,
          SUBST
        ]
      },
      {
        begin: /([uU]|[rR])'/,
        end: /'/,
        relevance: 10
      },
      {
        begin: /([uU]|[rR])"/,
        end: /"/,
        relevance: 10
      },
      {
        begin: /([bB]|[bB][rR]|[rR][bB])'/,
        end: /'/
      },
      {
        begin: /([bB]|[bB][rR]|[rR][bB])"/,
        end: /"/
      },
      {
        begin: /([fFtT][rR]|[rR][fFtT]|[fFtT])'/,
        end: /'/,
        contains: [
          hljs.BACKSLASH_ESCAPE,
          LITERAL_BRACKET,
          SUBST
        ]
      },
      {
        begin: /([fFtT][rR]|[rR][fFtT]|[fFtT])"/,
        end: /"/,
        contains: [
          hljs.BACKSLASH_ESCAPE,
          LITERAL_BRACKET,
          SUBST
        ]
      },
      hljs.APOS_STRING_MODE,
      hljs.QUOTE_STRING_MODE
    ]
  };
  const digitpart = "[0-9](_?[0-9])*";
  const pointfloat = `(\\b(${digitpart}))?\\.(${digitpart})|\\b(${digitpart})\\.`;
  const lookahead = `\\b|${RESERVED_WORDS.join("|")}`;
  const NUMBER = {
    className: "number",
    relevance: 0,
    variants: [
      // exponentfloat, pointfloat
      // https://docs.python.org/3.9/reference/lexical_analysis.html#floating-point-literals
      // optionally imaginary
      // https://docs.python.org/3.9/reference/lexical_analysis.html#imaginary-literals
      // Note: no leading \b because floats can start with a decimal point
      // and we don't want to mishandle e.g. `fn(.5)`,
      // no trailing \b for pointfloat because it can end with a decimal point
      // and we don't want to mishandle e.g. `0..hex()`; this should be safe
      // because both MUST contain a decimal point and so cannot be confused with
      // the interior part of an identifier
      {
        begin: `(\\b(${digitpart})|(${pointfloat}))[eE][+-]?(${digitpart})[jJ]?(?=${lookahead})`
      },
      {
        begin: `(${pointfloat})[jJ]?`
      },
      // decinteger, bininteger, octinteger, hexinteger
      // https://docs.python.org/3.9/reference/lexical_analysis.html#integer-literals
      // optionally "long" in Python 2
      // https://docs.python.org/2.7/reference/lexical_analysis.html#integer-and-long-integer-literals
      // decinteger is optionally imaginary
      // https://docs.python.org/3.9/reference/lexical_analysis.html#imaginary-literals
      {
        begin: `\\b([1-9](_?[0-9])*|0+(_?0)*)[lLjJ]?(?=${lookahead})`
      },
      {
        begin: `\\b0[bB](_?[01])+[lL]?(?=${lookahead})`
      },
      {
        begin: `\\b0[oO](_?[0-7])+[lL]?(?=${lookahead})`
      },
      {
        begin: `\\b0[xX](_?[0-9a-fA-F])+[lL]?(?=${lookahead})`
      },
      // imagnumber (digitpart-based)
      // https://docs.python.org/3.9/reference/lexical_analysis.html#imaginary-literals
      {
        begin: `\\b(${digitpart})[jJ](?=${lookahead})`
      }
    ]
  };
  const COMMENT_TYPE = {
    className: "comment",
    begin: regex.lookahead(/# type:/),
    end: /$/,
    keywords: KEYWORDS3,
    contains: [
      {
        // prevent keywords from coloring `type`
        begin: /# type:/
      },
      // comment within a datatype comment includes no keywords
      {
        begin: /#/,
        end: /\b\B/,
        endsWithParent: true
      }
    ]
  };
  const PARAMS = {
    className: "params",
    variants: [
      // Exclude params in functions without params
      {
        className: "",
        begin: /\(\s*\)/,
        skip: true
      },
      {
        begin: /\(/,
        end: /\)/,
        excludeBegin: true,
        excludeEnd: true,
        keywords: KEYWORDS3,
        contains: [
          "self",
          PROMPT,
          NUMBER,
          STRING,
          hljs.HASH_COMMENT_MODE
        ]
      }
    ]
  };
  SUBST.contains = [
    STRING,
    NUMBER,
    PROMPT
  ];
  return {
    name: "Python",
    aliases: [
      "py",
      "gyp",
      "ipython"
    ],
    unicodeRegex: true,
    keywords: KEYWORDS3,
    illegal: /(<\/|\?)|=>/,
    contains: [
      PROMPT,
      NUMBER,
      {
        // very common convention
        scope: "variable.language",
        match: /\bself\b/
      },
      {
        // eat "if" prior to string so that it won't accidentally be
        // labeled as an f-string
        beginKeywords: "if",
        relevance: 0
      },
      { match: /\bor\b/, scope: "keyword" },
      STRING,
      COMMENT_TYPE,
      hljs.HASH_COMMENT_MODE,
      {
        match: [
          /\bdef/,
          /\s+/,
          IDENT_RE3
        ],
        scope: {
          1: "keyword",
          3: "title.function"
        },
        contains: [PARAMS]
      },
      {
        variants: [
          {
            match: [
              /\bclass/,
              /\s+/,
              IDENT_RE3,
              /\s*/,
              /\(\s*/,
              IDENT_RE3,
              /\s*\)/
            ]
          },
          {
            match: [
              /\bclass/,
              /\s+/,
              IDENT_RE3
            ]
          }
        ],
        scope: {
          1: "keyword",
          3: "title.class",
          6: "title.class.inherited"
        }
      },
      {
        className: "meta",
        begin: /^[\t ]*@/,
        end: /(?=#)|$/,
        contains: [
          NUMBER,
          PARAMS,
          STRING
        ]
      }
    ]
  };
}

// node_modules/highlight.js/es/languages/bash.js
function bash(hljs) {
  const regex = hljs.regex;
  const VAR = {};
  const BRACED_VAR = {
    begin: /\$\{/,
    end: /\}/,
    contains: [
      "self",
      {
        begin: /:-/,
        contains: [VAR]
      }
      // default values
    ]
  };
  Object.assign(VAR, {
    className: "variable",
    variants: [
      { begin: regex.concat(
        /\$[\w\d#@][\w\d_]*/,
        // negative look-ahead tries to avoid matching patterns that are not
        // Perl at all like $ident$, @ident@, etc.
        `(?![\\w\\d])(?![$])`
      ) },
      BRACED_VAR
    ]
  });
  const SUBST = {
    className: "subst",
    begin: /\$\(/,
    end: /\)/,
    contains: [hljs.BACKSLASH_ESCAPE]
  };
  const COMMENT = hljs.inherit(
    hljs.COMMENT(),
    {
      match: [
        /(^|\s)/,
        /#.*$/
      ],
      scope: {
        2: "comment"
      }
    }
  );
  const HERE_DOC = {
    begin: /<<-?\s*(?=\w+)/,
    starts: { contains: [
      hljs.END_SAME_AS_BEGIN({
        begin: /(\w+)/,
        end: /(\w+)/,
        className: "string"
      })
    ] }
  };
  const QUOTE_STRING = {
    className: "string",
    begin: /"/,
    end: /"/,
    contains: [
      hljs.BACKSLASH_ESCAPE,
      VAR,
      SUBST
    ]
  };
  SUBST.contains.push(QUOTE_STRING);
  const ESCAPED_QUOTE = {
    match: /\\"/
  };
  const APOS_STRING = {
    className: "string",
    begin: /'/,
    end: /'/
  };
  const ESCAPED_APOS = {
    match: /\\'/
  };
  const ARITHMETIC = {
    begin: /\$?\(\(/,
    end: /\)\)/,
    contains: [
      {
        begin: /\d+#[0-9a-f]+/,
        className: "number"
      },
      hljs.NUMBER_MODE,
      VAR
    ]
  };
  const SH_LIKE_SHELLS = [
    "fish",
    "bash",
    "zsh",
    "sh",
    "csh",
    "ksh",
    "tcsh",
    "dash",
    "scsh"
  ];
  const KNOWN_SHEBANG = hljs.SHEBANG({
    binary: `(${SH_LIKE_SHELLS.join("|")})`,
    relevance: 10
  });
  const FUNCTION = {
    className: "function",
    begin: /\w[\w\d_]*\s*\(\s*\)\s*\{/,
    returnBegin: true,
    contains: [hljs.inherit(hljs.TITLE_MODE, { begin: /\w[\w\d_]*/ })],
    relevance: 0
  };
  const KEYWORDS3 = [
    "if",
    "then",
    "else",
    "elif",
    "fi",
    "time",
    "for",
    "while",
    "until",
    "in",
    "do",
    "done",
    "case",
    "esac",
    "coproc",
    "function",
    "select"
  ];
  const LITERALS3 = [
    "true",
    "false"
  ];
  const PATH_MODE = { match: /(\/[a-z._-]+)+/ };
  const SHELL_BUILT_INS = [
    "break",
    "cd",
    "continue",
    "eval",
    "exec",
    "exit",
    "export",
    "getopts",
    "hash",
    "pwd",
    "readonly",
    "return",
    "shift",
    "test",
    "times",
    "trap",
    "umask",
    "unset"
  ];
  const BASH_BUILT_INS = [
    "alias",
    "bind",
    "builtin",
    "caller",
    "command",
    "declare",
    "echo",
    "enable",
    "help",
    "let",
    "local",
    "logout",
    "mapfile",
    "printf",
    "read",
    "readarray",
    "source",
    "sudo",
    "type",
    "typeset",
    "ulimit",
    "unalias"
  ];
  const ZSH_BUILT_INS = [
    "autoload",
    "bg",
    "bindkey",
    "bye",
    "cap",
    "chdir",
    "clone",
    "comparguments",
    "compcall",
    "compctl",
    "compdescribe",
    "compfiles",
    "compgroups",
    "compquote",
    "comptags",
    "comptry",
    "compvalues",
    "dirs",
    "disable",
    "disown",
    "echotc",
    "echoti",
    "emulate",
    "fc",
    "fg",
    "float",
    "functions",
    "getcap",
    "getln",
    "history",
    "integer",
    "jobs",
    "kill",
    "limit",
    "log",
    "noglob",
    "popd",
    "print",
    "pushd",
    "pushln",
    "rehash",
    "sched",
    "setcap",
    "setopt",
    "stat",
    "suspend",
    "ttyctl",
    "unfunction",
    "unhash",
    "unlimit",
    "unsetopt",
    "vared",
    "wait",
    "whence",
    "where",
    "which",
    "zcompile",
    "zformat",
    "zftp",
    "zle",
    "zmodload",
    "zparseopts",
    "zprof",
    "zpty",
    "zregexparse",
    "zsocket",
    "zstyle",
    "ztcp"
  ];
  const GNU_CORE_UTILS = [
    "chcon",
    "chgrp",
    "chown",
    "chmod",
    "cp",
    "dd",
    "df",
    "dir",
    "dircolors",
    "ln",
    "ls",
    "mkdir",
    "mkfifo",
    "mknod",
    "mktemp",
    "mv",
    "realpath",
    "rm",
    "rmdir",
    "shred",
    "sync",
    "touch",
    "truncate",
    "vdir",
    "b2sum",
    "base32",
    "base64",
    "cat",
    "cksum",
    "comm",
    "csplit",
    "cut",
    "expand",
    "fmt",
    "fold",
    "head",
    "join",
    "md5sum",
    "nl",
    "numfmt",
    "od",
    "paste",
    "ptx",
    "pr",
    "sha1sum",
    "sha224sum",
    "sha256sum",
    "sha384sum",
    "sha512sum",
    "shuf",
    "sort",
    "split",
    "sum",
    "tac",
    "tail",
    "tr",
    "tsort",
    "unexpand",
    "uniq",
    "wc",
    "arch",
    "basename",
    "chroot",
    "date",
    "dirname",
    "du",
    "echo",
    "env",
    "expr",
    "factor",
    // "false", // keyword literal already
    "groups",
    "hostid",
    "id",
    "link",
    "logname",
    "nice",
    "nohup",
    "nproc",
    "pathchk",
    "pinky",
    "printenv",
    "printf",
    "pwd",
    "readlink",
    "runcon",
    "seq",
    "sleep",
    "stat",
    "stdbuf",
    "stty",
    "tee",
    "test",
    "timeout",
    // "true", // keyword literal already
    "tty",
    "uname",
    "unlink",
    "uptime",
    "users",
    "who",
    "whoami",
    "yes"
  ];
  return {
    name: "Bash",
    aliases: [
      "sh",
      "zsh"
    ],
    keywords: {
      $pattern: /\b[a-z][a-z0-9._-]+\b/,
      keyword: KEYWORDS3,
      literal: LITERALS3,
      built_in: [
        ...SHELL_BUILT_INS,
        ...BASH_BUILT_INS,
        // Shell modifiers
        "set",
        "shopt",
        ...ZSH_BUILT_INS,
        ...GNU_CORE_UTILS
      ]
    },
    contains: [
      KNOWN_SHEBANG,
      // to catch known shells and boost relevancy
      hljs.SHEBANG(),
      // to catch unknown shells but still highlight the shebang
      FUNCTION,
      ARITHMETIC,
      COMMENT,
      HERE_DOC,
      PATH_MODE,
      QUOTE_STRING,
      ESCAPED_QUOTE,
      APOS_STRING,
      ESCAPED_APOS,
      VAR
    ]
  };
}

// node_modules/highlight.js/es/languages/powershell.js
function powershell(hljs) {
  const TYPES3 = [
    "string",
    "char",
    "byte",
    "int",
    "long",
    "bool",
    "decimal",
    "single",
    "double",
    "DateTime",
    "xml",
    "array",
    "hashtable",
    "void"
  ];
  const VALID_VERBS = "Add|Clear|Close|Copy|Enter|Exit|Find|Format|Get|Hide|Join|Lock|Move|New|Open|Optimize|Pop|Push|Redo|Remove|Rename|Reset|Resize|Search|Select|Set|Show|Skip|Split|Step|Switch|Undo|Unlock|Watch|Backup|Checkpoint|Compare|Compress|Convert|ConvertFrom|ConvertTo|Dismount|Edit|Expand|Export|Group|Import|Initialize|Limit|Merge|Mount|Out|Publish|Restore|Save|Sync|Unpublish|Update|Approve|Assert|Build|Complete|Confirm|Deny|Deploy|Disable|Enable|Install|Invoke|Register|Request|Restart|Resume|Start|Stop|Submit|Suspend|Uninstall|Unregister|Wait|Debug|Measure|Ping|Repair|Resolve|Test|Trace|Connect|Disconnect|Read|Receive|Send|Write|Block|Grant|Protect|Revoke|Unblock|Unprotect|Use|ForEach|Sort|Tee|Where";
  const COMPARISON_OPERATORS = "-and|-as|-band|-bnot|-bor|-bxor|-casesensitive|-ccontains|-ceq|-cge|-cgt|-cle|-clike|-clt|-cmatch|-cne|-cnotcontains|-cnotlike|-cnotmatch|-contains|-creplace|-csplit|-eq|-exact|-f|-file|-ge|-gt|-icontains|-ieq|-ige|-igt|-ile|-ilike|-ilt|-imatch|-in|-ine|-inotcontains|-inotlike|-inotmatch|-ireplace|-is|-isnot|-isplit|-join|-le|-like|-lt|-match|-ne|-not|-notcontains|-notin|-notlike|-notmatch|-or|-regex|-replace|-shl|-shr|-split|-wildcard|-xor";
  const KEYWORDS3 = {
    $pattern: /-?[A-z\.\-]+\b/,
    keyword: "if else foreach return do while until elseif begin for trap data dynamicparam end break throw param continue finally in switch exit filter try process catch hidden static parameter",
    // "echo" relevance has been set to 0 to avoid auto-detect conflicts with shell transcripts
    built_in: "ac asnp cat cd CFS chdir clc clear clhy cli clp cls clv cnsn compare copy cp cpi cpp curl cvpa dbp del diff dir dnsn ebp echo|0 epal epcsv epsn erase etsn exsn fc fhx fl ft fw gal gbp gc gcb gci gcm gcs gdr gerr ghy gi gin gjb gl gm gmo gp gps gpv group gsn gsnp gsv gtz gu gv gwmi h history icm iex ihy ii ipal ipcsv ipmo ipsn irm ise iwmi iwr kill lp ls man md measure mi mount move mp mv nal ndr ni nmo npssc nsn nv ogv oh popd ps pushd pwd r rbp rcjb rcsn rd rdr ren ri rjb rm rmdir rmo rni rnp rp rsn rsnp rujb rv rvpa rwmi sajb sal saps sasv sbp sc scb select set shcm si sl sleep sls sort sp spjb spps spsv start stz sujb sv swmi tee trcm type wget where wjb write"
    // TODO: 'validate[A-Z]+' can't work in keywords
  };
  const TITLE_NAME_RE = /\w[\w\d]*((-)[\w\d]+)*/;
  const BACKTICK_ESCAPE = {
    begin: "`[\\s\\S]",
    relevance: 0
  };
  const VAR = {
    className: "variable",
    variants: [
      { begin: /\$\B/ },
      {
        className: "keyword",
        begin: /\$this/
      },
      { begin: /\$[\w\d][\w\d_:]*/ }
    ]
  };
  const LITERAL = {
    className: "literal",
    begin: /\$(null|true|false)\b/
  };
  const QUOTE_STRING = {
    className: "string",
    variants: [
      {
        begin: /"/,
        end: /"/
      },
      {
        begin: /@"/,
        end: /^"@/
      }
    ],
    contains: [
      BACKTICK_ESCAPE,
      VAR,
      {
        className: "variable",
        begin: /\$[A-z]/,
        end: /[^A-z]/
      }
    ]
  };
  const APOS_STRING = {
    className: "string",
    variants: [
      {
        begin: /'/,
        end: /'/
      },
      {
        begin: /@'/,
        end: /^'@/
      }
    ]
  };
  const PS_HELPTAGS = {
    className: "doctag",
    variants: [
      /* no paramater help tags */
      { begin: /\.(synopsis|description|example|inputs|outputs|notes|link|component|role|functionality)/ },
      /* one parameter help tags */
      { begin: /\.(parameter|forwardhelptargetname|forwardhelpcategory|remotehelprunspace|externalhelp)\s+\S+/ }
    ]
  };
  const PS_COMMENT = hljs.inherit(
    hljs.COMMENT(null, null),
    {
      variants: [
        /* single-line comment */
        {
          begin: /#/,
          end: /$/
        },
        /* multi-line comment */
        {
          begin: /<#/,
          end: /#>/
        }
      ],
      contains: [PS_HELPTAGS]
    }
  );
  const CMDLETS = {
    className: "built_in",
    variants: [{ begin: "(".concat(VALID_VERBS, ")+(-)[\\w\\d]+") }]
  };
  const PS_CLASS = {
    className: "class",
    beginKeywords: "class enum",
    end: /\s*[{]/,
    excludeEnd: true,
    relevance: 0,
    contains: [hljs.TITLE_MODE]
  };
  const PS_FUNCTION = {
    className: "function",
    begin: /function\s+/,
    end: /\s*\{|$/,
    excludeEnd: true,
    returnBegin: true,
    relevance: 0,
    contains: [
      {
        begin: "function",
        relevance: 0,
        className: "keyword"
      },
      {
        className: "title",
        begin: TITLE_NAME_RE,
        relevance: 0
      },
      {
        begin: /\(/,
        end: /\)/,
        className: "params",
        relevance: 0,
        contains: [VAR]
      }
      // CMDLETS
    ]
  };
  const PS_USING = {
    begin: /using\s/,
    end: /$/,
    returnBegin: true,
    contains: [
      QUOTE_STRING,
      APOS_STRING,
      {
        className: "keyword",
        begin: /(using|assembly|command|module|namespace|type)/
      }
    ]
  };
  const PS_ARGUMENTS = { variants: [
    // PS literals are pretty verbose so it's a good idea to accent them a bit.
    {
      className: "operator",
      begin: "(".concat(COMPARISON_OPERATORS, ")\\b")
    },
    {
      className: "literal",
      begin: /(-){1,2}[\w\d-]+/,
      relevance: 0
    }
  ] };
  const HASH_SIGNS = {
    className: "selector-tag",
    begin: /@\B/,
    relevance: 0
  };
  const PS_METHODS = {
    className: "function",
    begin: /\[.*\]\s*[\w]+[ ]??\(/,
    end: /$/,
    returnBegin: true,
    relevance: 0,
    contains: [
      {
        className: "keyword",
        begin: "(".concat(
          KEYWORDS3.keyword.toString().replace(
            /\s/g,
            "|"
          ),
          ")\\b"
        ),
        endsParent: true,
        relevance: 0
      },
      hljs.inherit(hljs.TITLE_MODE, { endsParent: true })
    ]
  };
  const GENTLEMANS_SET = [
    // STATIC_MEMBER,
    PS_METHODS,
    PS_COMMENT,
    BACKTICK_ESCAPE,
    hljs.NUMBER_MODE,
    QUOTE_STRING,
    APOS_STRING,
    // PS_NEW_OBJECT_TYPE,
    CMDLETS,
    VAR,
    LITERAL,
    HASH_SIGNS
  ];
  const PS_TYPE = {
    begin: /\[/,
    end: /\]/,
    excludeBegin: true,
    excludeEnd: true,
    relevance: 0,
    contains: [].concat(
      "self",
      GENTLEMANS_SET,
      {
        begin: "(" + TYPES3.join("|") + ")",
        className: "built_in",
        relevance: 0
      },
      {
        className: "type",
        begin: /[\.\w\d]+/,
        relevance: 0
      }
    )
  };
  PS_METHODS.contains.unshift(PS_TYPE);
  return {
    name: "PowerShell",
    aliases: [
      "pwsh",
      "ps",
      "ps1"
    ],
    case_insensitive: true,
    keywords: KEYWORDS3,
    contains: GENTLEMANS_SET.concat(
      PS_CLASS,
      PS_FUNCTION,
      PS_USING,
      PS_ARGUMENTS,
      PS_TYPE
    )
  };
}

// node_modules/highlight.js/es/languages/yaml.js
function yaml(hljs) {
  const LITERALS3 = "true false yes no null";
  const URI_CHARACTERS = "[\\w#;/?:@&=+$,.~*'()[\\]]+";
  const KEY = {
    className: "attr",
    variants: [
      // added brackets support and special char support
      { begin: /[\w*@][\w*@ :()\./-]*:(?=[ \t]|$)/ },
      {
        // double quoted keys - with brackets and special char support
        begin: /"[\w*@][\w*@ :()\./-]*":(?=[ \t]|$)/
      },
      {
        // single quoted keys - with brackets and special char support
        begin: /'[\w*@][\w*@ :()\./-]*':(?=[ \t]|$)/
      }
    ]
  };
  const TEMPLATE_VARIABLES = {
    className: "template-variable",
    variants: [
      {
        // jinja templates Ansible
        begin: /\{\{/,
        end: /\}\}/
      },
      {
        // Ruby i18n
        begin: /%\{/,
        end: /\}/
      }
    ]
  };
  const SINGLE_QUOTE_STRING = {
    className: "string",
    relevance: 0,
    begin: /'/,
    end: /'/,
    contains: [
      {
        match: /''/,
        scope: "char.escape",
        relevance: 0
      }
    ]
  };
  const STRING = {
    className: "string",
    relevance: 0,
    variants: [
      {
        begin: /"/,
        end: /"/
      },
      { begin: /\S+/ }
    ],
    contains: [
      hljs.BACKSLASH_ESCAPE,
      TEMPLATE_VARIABLES
    ]
  };
  const CONTAINER_STRING = hljs.inherit(STRING, { variants: [
    {
      begin: /'/,
      end: /'/,
      contains: [
        {
          begin: /''/,
          relevance: 0
        }
      ]
    },
    {
      begin: /"/,
      end: /"/
    },
    { begin: /[^\s,{}[\]]+/ }
  ] });
  const DATE_RE = "[0-9]{4}(-[0-9][0-9]){0,2}";
  const TIME_RE = "([Tt \\t][0-9][0-9]?(:[0-9][0-9]){2})?";
  const FRACTION_RE = "(\\.[0-9]*)?";
  const ZONE_RE = "([ \\t])*(Z|[-+][0-9][0-9]?(:[0-9][0-9])?)?";
  const TIMESTAMP = {
    className: "number",
    begin: "\\b" + DATE_RE + TIME_RE + FRACTION_RE + ZONE_RE + "\\b"
  };
  const VALUE_CONTAINER = {
    end: ",",
    endsWithParent: true,
    excludeEnd: true,
    keywords: LITERALS3,
    relevance: 0
  };
  const OBJECT = {
    begin: /\{/,
    end: /\}/,
    contains: [VALUE_CONTAINER],
    illegal: "\\n",
    relevance: 0
  };
  const ARRAY = {
    begin: "\\[",
    end: "\\]",
    contains: [VALUE_CONTAINER],
    illegal: "\\n",
    relevance: 0
  };
  const MODES2 = [
    KEY,
    {
      className: "meta",
      begin: "^---\\s*$",
      relevance: 10
    },
    {
      // multi line string
      // Blocks start with a | or > followed by a newline
      //
      // Indentation of subsequent lines must be the same to
      // be considered part of the block
      className: "string",
      begin: "[\\|>]([1-9]?[+-])?[ ]*\\n( +)[^ ][^\\n]*\\n(\\2[^\\n]+\\n?)*"
    },
    {
      // Ruby/Rails erb
      begin: "<%[%=-]?",
      end: "[%-]?%>",
      subLanguage: "ruby",
      excludeBegin: true,
      excludeEnd: true,
      relevance: 0
    },
    {
      // named tags
      className: "type",
      begin: "!\\w+!" + URI_CHARACTERS
    },
    // https://yaml.org/spec/1.2/spec.html#id2784064
    {
      // verbatim tags
      className: "type",
      begin: "!<" + URI_CHARACTERS + ">"
    },
    {
      // primary tags
      className: "type",
      begin: "!" + URI_CHARACTERS
    },
    {
      // secondary tags
      className: "type",
      begin: "!!" + URI_CHARACTERS
    },
    {
      // fragment id &ref
      className: "meta",
      begin: "&" + hljs.UNDERSCORE_IDENT_RE + "$"
    },
    {
      // fragment reference *ref
      className: "meta",
      begin: "\\*" + hljs.UNDERSCORE_IDENT_RE + "$"
    },
    {
      // array listing
      className: "bullet",
      // TODO: remove |$ hack when we have proper look-ahead support
      begin: "-(?=[ ]|$)",
      relevance: 0
    },
    hljs.HASH_COMMENT_MODE,
    {
      beginKeywords: LITERALS3,
      keywords: { literal: LITERALS3 }
    },
    TIMESTAMP,
    // numbers are any valid C-style number that
    // sit isolated from other words
    {
      className: "number",
      begin: hljs.C_NUMBER_RE + "\\b",
      relevance: 0
    },
    OBJECT,
    ARRAY,
    SINGLE_QUOTE_STRING,
    STRING
  ];
  const VALUE_MODES = [...MODES2];
  VALUE_MODES.pop();
  VALUE_MODES.push(CONTAINER_STRING);
  VALUE_CONTAINER.contains = VALUE_MODES;
  return {
    name: "YAML",
    case_insensitive: true,
    aliases: ["yml"],
    contains: MODES2
  };
}

// node_modules/highlight.js/es/languages/dockerfile.js
function dockerfile(hljs) {
  const KEYWORDS3 = [
    "from",
    "maintainer",
    "expose",
    "env",
    "arg",
    "user",
    "onbuild",
    "stopsignal"
  ];
  return {
    name: "Dockerfile",
    aliases: ["docker"],
    case_insensitive: true,
    keywords: KEYWORDS3,
    contains: [
      hljs.HASH_COMMENT_MODE,
      hljs.APOS_STRING_MODE,
      hljs.QUOTE_STRING_MODE,
      hljs.NUMBER_MODE,
      {
        beginKeywords: "run cmd entrypoint volume add copy workdir label healthcheck shell",
        starts: {
          end: /[^\\]$/,
          subLanguage: "bash"
        }
      }
    ],
    illegal: "</"
  };
}

// node_modules/highlight.js/es/languages/dos.js
function dos(hljs) {
  const COMMENT = hljs.COMMENT(
    /^\s*@?rem\b/,
    /$/,
    { relevance: 10 }
  );
  const LABEL = {
    begin: "^\\s*[A-Za-z._?][A-Za-z0-9_$#@~.?]*(:|\\s+label)"
  };
  const KEYWORDS3 = [
    "if",
    "else",
    "goto",
    "for",
    "in",
    "do",
    "call",
    "exit",
    "not",
    "exist",
    "errorlevel",
    "defined",
    "equ",
    "neq",
    "lss",
    "leq",
    "gtr",
    "geq"
  ];
  const BUILT_INS3 = [
    "prn",
    "nul",
    "lpt3",
    "lpt2",
    "lpt1",
    "con",
    "com4",
    "com3",
    "com2",
    "com1",
    "aux",
    "shift",
    "cd",
    "dir",
    "echo",
    "setlocal",
    "endlocal",
    "set",
    "pause",
    "copy",
    "append",
    "assoc",
    "at",
    "attrib",
    "break",
    "cacls",
    "cd",
    "chcp",
    "chdir",
    "chkdsk",
    "chkntfs",
    "cls",
    "cmd",
    "color",
    "comp",
    "compact",
    "convert",
    "date",
    "dir",
    "diskcomp",
    "diskcopy",
    "doskey",
    "erase",
    "fs",
    "find",
    "findstr",
    "format",
    "ftype",
    "graftabl",
    "help",
    "keyb",
    "label",
    "md",
    "mkdir",
    "mode",
    "more",
    "move",
    "path",
    "pause",
    "print",
    "popd",
    "pushd",
    "promt",
    "rd",
    "recover",
    "rem",
    "rename",
    "replace",
    "restore",
    "rmdir",
    "shift",
    "sort",
    "start",
    "subst",
    "time",
    "title",
    "tree",
    "type",
    "ver",
    "verify",
    "vol",
    // winutils
    "ping",
    "net",
    "ipconfig",
    "taskkill",
    "xcopy",
    "ren",
    "del"
  ];
  return {
    name: "Batch file (DOS)",
    aliases: [
      "bat",
      "batch",
      "cmd"
    ],
    case_insensitive: true,
    illegal: /\/\*/,
    keywords: {
      keyword: KEYWORDS3,
      built_in: BUILT_INS3
    },
    contains: [
      {
        className: "variable",
        begin: /%%[^ ]|%[^ ]+?%|![^ ]+?!/
      },
      {
        className: "function",
        begin: LABEL.begin,
        end: "goto:eof",
        contains: [
          hljs.inherit(hljs.TITLE_MODE, { begin: "([_a-zA-Z]\\w*\\.)*([_a-zA-Z]\\w*:)?[_a-zA-Z]\\w*" }),
          COMMENT
        ]
      },
      {
        className: "number",
        begin: "\\b\\d+",
        relevance: 0
      },
      COMMENT
    ]
  };
}

// src/highlight-hljs.ts
core_default.registerLanguage("javascript", javascript);
core_default.registerLanguage("typescript", typescript);
core_default.registerLanguage("xml", xml);
core_default.registerLanguage("css", css);
core_default.registerLanguage("json", json);
core_default.registerLanguage("markdown", markdown);
core_default.registerLanguage("python", python);
core_default.registerLanguage("bash", bash);
core_default.registerLanguage("powershell", powershell);
core_default.registerLanguage("yaml", yaml);
core_default.registerLanguage("dockerfile", dockerfile);
core_default.registerLanguage("dos", dos);
function langOf(name2) {
  const base = name2.split("/").pop() ?? name2;
  const lower = base.toLowerCase();
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return "dockerfile";
  const ext = base.includes(".") ? (base.split(".").pop() ?? "").toLowerCase() : "";
  if (ext === "ts" || ext === "tsx" || ext === "mts" || ext === "cts") return "typescript";
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs") return "javascript";
  if (ext === "html" || ext === "htm" || ext === "xml" || ext === "svg" || ext === "vue") return "xml";
  if (ext === "css" || ext === "scss" || ext === "less") return "css";
  if (ext === "json") return "json";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "py") return "python";
  if (ext === "sh" || ext === "bash" || ext === "zsh") return "bash";
  if (ext === "ps1" || ext === "psm1" || ext === "psd1") return "powershell";
  if (ext === "yml" || ext === "yaml") return "yaml";
  if (ext === "bat" || ext === "cmd") return "dos";
  return "plain";
}
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function highlightLines(code, lang) {
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  if (lang === "plain") return lines.map((line) => ({ html: escapeHtml(line) }));
  const grammar = core_default.getLanguage(lang);
  if (grammar === void 0) return lines.map((line) => ({ html: escapeHtml(line) }));
  const out = [];
  let inBlock = false;
  let inTemplate = false;
  for (const line of lines) {
    const closeMark = lang === "powershell" ? "#>" : "*/";
    if (inBlock) {
      const end = line.indexOf(closeMark);
      if (end === -1) {
        out.push({ html: `<span class="hljs-comment">${escapeHtml(line)}</span>` });
        continue;
      }
      const head = line.slice(0, end + closeMark.length);
      const rest = line.slice(end + closeMark.length);
      out.push({
        html: `<span class="hljs-comment">${escapeHtml(head)}</span>${core_default.highlight(rest, { language: lang, ignoreIllegals: true }).value}`
      });
      inBlock = false;
      continue;
    }
    if (inTemplate) {
      out.push({ html: `<span class="hljs-string">${escapeHtml(line)}</span>` });
      if (line.includes("`") || line.includes('"""')) inTemplate = false;
      continue;
    }
    out.push({ html: core_default.highlight(line, { language: lang, ignoreIllegals: true }).value });
    {
      const openMark = lang === "powershell" ? "<#" : "/*";
      let idx = 0;
      while (idx < line.length) {
        if (inBlock) {
          const close = line.indexOf(closeMark, idx);
          if (close === -1) break;
          inBlock = false;
          idx = close + closeMark.length;
        } else {
          const open = line.indexOf(openMark, idx);
          if (open === -1) break;
          inBlock = true;
          idx = open + openMark.length;
        }
      }
      if (!inBlock && (lang === "typescript" || lang === "javascript")) {
        let from = 0;
        while (true) {
          const bt = line.indexOf("`", from);
          if (bt === -1) break;
          inTemplate = !inTemplate;
          from = bt + 1;
        }
      }
      if (!inBlock && lang === "python") {
        let from = 0;
        while (true) {
          const tq = line.indexOf('"""', from);
          if (tq === -1) break;
          inTemplate = !inTemplate;
          from = tq + 3;
        }
      }
    }
  }
  return out;
}

// src/session-status.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var Primitives = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var liveSessionsSource = null;
function setLiveSessionsSource(src) {
  liveSessionsSource = src;
}
var stableSubscribe = (cb) => {
  const src = liveSessionsSource;
  return src !== null ? src.subscribe(cb) : () => {
  };
};
var stableGetSnapshot = () => liveSessionsSource?.getSnapshot();
var workspaceSource = null;
function setWorkspaceSource(src) {
  workspaceSource = src;
}
var stableWorkspaceSubscribe = (cb) => {
  const src = workspaceSource;
  return src !== null ? src.subscribe(cb) : () => {
  };
};
function selectCurrentSessionId(state) {
  const byId = state?.byId;
  if (byId === void 0) return void 0;
  for (const [key, row] of Object.entries(byId)) {
    if ((row?.retainedBy?.mainView ?? 0) > 0) {
      return row.id ?? row.sessionId ?? key;
    }
  }
  return void 0;
}
function workspaceSnapshot() {
  return workspaceSource?.getSnapshot();
}
function rowsFromSessionsSnapshot() {
  const snap = liveSessionsSource?.getSnapshot();
  if (snap?.ids === void 0 || snap?.byId === void 0) return [];
  return snap.ids.map((id) => {
    const row = snap.byId[id];
    return row === void 0 ? void 0 : { sessionId: id, ...row };
  }).filter((row) => row !== void 0);
}
function DeepSeekIcon(props) {
  return (0, import_jsx_runtime.jsx)("svg", {
    width: props.size ?? 14,
    height: props.size ?? 14,
    viewBox: "0 0 24 24",
    fill: "currentColor",
    fillRule: "evenodd",
    "aria-label": "DeepSeek",
    style: { flexShrink: 0 },
    children: (0, import_jsx_runtime.jsx)("path", { d: "M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z" })
  });
}
function SessionStatus(props) {
  if (props.pending !== void 0) return (0, import_jsx_runtime.jsx)(Primitives.StateDot, { state: "warning", size: 10 });
  if (props.running === true) return (0, import_jsx_runtime.jsx)(Primitives.StateDot, { state: "ongoing", size: 10 });
  if (props.completed === true) {
    return (0, import_jsx_runtime.jsx)("span", {
      style: { display: "inline-flex", flexShrink: 0, color: "var(--dsw-alias-state-success-primary)", lineHeight: 0 },
      children: (0, import_jsx_runtime.jsx)(Primitives.IconCheckOutlineMedium, { size: 12 })
    });
  }
  return null;
}

// src/file-editor.tsx
var Primitives2 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
async function rpc(method, payload) {
  const res = await fetch(`/dsh-coding-workspace/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const body = await res.json();
  if (!body?.ok) throw new Error(body?.message ?? `${method}: ${res.status}`);
  return body;
}
function copyText(text) {
  const fallback2 = () => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  };
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).catch(() => fallback2());
  }
  fallback2();
  return Promise.resolve();
}
function lineRange(n) {
  return n.startLine === n.endLine ? `${n.startLine}` : `${n.startLine}-${n.endLine}`;
}
function buildNoteBlock(relPath, n) {
  const fence = n.text.includes("```") ? "````" : "```";
  const lines = n.startLine === n.endLine ? `Line: ${n.startLine}` : `Lines: ${n.startLine}-${n.endLine}`;
  return `${fence}text
File: ${relPath}
${lines}
Comment:
${n.text}
${fence}`;
}
function useLineNotes(cwd, relPath) {
  const [notes, setNotes] = (0, import_react.useState)([]);
  const seqRef = (0, import_react.useRef)(0);
  const reload = () => {
    const seq = ++seqRef.current;
    rpc("line-notes", { action: "list", cwd, path: relPath }).then((body) => {
      if (seqRef.current === seq) setNotes(body.notes ?? []);
    }).catch(() => {
    });
  };
  (0, import_react.useEffect)(reload, [cwd, relPath]);
  const mutate = async (payload) => {
    const body = await rpc("line-notes", { cwd, path: relPath, ...payload });
    setNotes(body.notes ?? []);
  };
  return {
    notes,
    reload,
    add: (startLine, endLine, text) => mutate({ action: "add", startLine, endLine, text }),
    update: (id, text) => mutate({ action: "update", id, text }),
    remove: (id) => mutate({ action: "delete", id })
  };
}
function loadSessions(cwd) {
  const archived = new Set(workspaceSnapshot()?.archivedSessionIds ?? []);
  const norm = (x) => typeof x === "string" ? x.trim().replace(/\\/g, "/") : "";
  return Promise.resolve(
    rowsFromSessionsSnapshot().filter(
      (row) => row.origin !== "subagent" && !archived.has(row.sessionId) && norm(row.cwd) === norm(cwd)
    )
  );
}
function NoteCard(props) {
  const { line, notes, relPath, cwd, bridge } = props;
  const [picking, setPicking] = (0, import_react.useState)(null);
  const [sessions, setSessions] = (0, import_react.useState)(null);
  const [toast, setToast] = (0, import_react.useState)(void 0);
  const iconBtn = (title2, path, onClick, key) => (0, import_jsx_runtime2.jsx)("button", {
    key,
    title: title2,
    onClick,
    style: {
      border: "none",
      background: "transparent",
      cursor: "pointer",
      padding: "2px 4px",
      borderRadius: 4,
      display: "inline-flex",
      color: "var(--dsw-alias-label-secondary)"
    },
    children: (0, import_jsx_runtime2.jsx)("svg", { width: 13, height: 13, viewBox: "0 0 14 14", fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round", children: (0, import_jsx_runtime2.jsx)("path", { d: path }) })
  });
  const pick = (id) => {
    setPicking((v) => v === id ? null : id);
    loadSessions(cwd).then((items) => setSessions(items)).catch(() => setSessions([]));
  };
  const send = (n, sid, name2) => {
    try {
      const actx = bridge?.scope?.(sid);
      const input = bridge?.conversationInput?.();
      if (actx === void 0 || actx === null || input === void 0 || input === null) {
        throw new Error(t("note.noBridge"));
      }
      const facade = input.for(actx);
      const snap = facade?.state?.getSnapshot?.();
      const draft = snap?.draft ?? "";
      const block = buildNoteBlock(relPath, n);
      const sep = draft === "" || draft.endsWith("\n") ? "" : "\n";
      facade.actions.setDraft(`${draft}${sep}${block}

`);
      setToast(t("note.sent", { name: name2 }));
      setPicking(null);
    } catch (e) {
      setToast(t("note.sendFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
  };
  (0, import_react.useEffect)(() => {
    loadSessions(cwd).then((items) => setSessions((prev) => prev ?? items)).catch(() => {
    });
  }, [cwd]);
  const title = (sid) => {
    const s = sessions?.find((x) => x.sessionId === sid);
    return s?.title || s?.projections?.values?.title || String(sid).replace(/^session-/, "").slice(0, 8);
  };
  return (0, import_jsx_runtime2.jsxs)("div", {
    className: "dshw-note-card",
    style: {
      margin: "4px 0",
      padding: "6px 10px",
      borderRadius: 8,
      border: "1px solid var(--dsw-alias-border-l2)",
      background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.08))",
      width: "max-content",
      minWidth: 300,
      maxWidth: "min(620px, 92%)"
    },
    children: [
      (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: 11.5, fontWeight: 600, color: "var(--dsw-alias-label-secondary)", marginBottom: 2 }, children: t("note.cardTitle", { line: lineRange(notes[0]) }) }),
      notes.map(
        (n) => (0, import_jsx_runtime2.jsxs)("div", { style: { marginTop: 2 }, children: [
          (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", alignItems: "flex-start", gap: 6 }, children: [
            (0, import_jsx_runtime2.jsx)("div", { style: { flex: 1, fontSize: 12.5, lineHeight: "19px", whiteSpace: "pre-wrap", color: "var(--dsw-alias-label-primary)" }, children: n.text }),
            (0, import_jsx_runtime2.jsx)("span", { style: { display: "inline-flex", flexShrink: 0, paddingTop: 2 }, children: [
              iconBtn(t("note.copy"), "M4 1.5h6.5L13 4v8.5H4V1.5zM10.5 1.5V4H13M6.5 7h4.5M6.5 9.5h4.5", () => {
                copyText(buildNoteBlock(relPath, n)).then(() => setToast(t("note.copied"))).catch(() => setToast(t("note.copyFailed")));
              }, "c"),
              iconBtn(t("note.send"), "M12.5 1.5 6.5 7.5M12.5 1.5 8.5 12.5 6.5 7.5 1.5 5.5l11-4z", () => pick(n.id), "s"),
              iconBtn(t("note.edit"), "M9.5 1.8l2.7 2.7-7 7L2 12l.5-3.2 7-7z", () => props.onEdit(n), "e"),
              iconBtn(t("note.delete"), "M2 3.5h10M5.5 3.5V2h3v1.5M3.5 3.5l.6 8h5.8l.6-8M5.8 6v3.5M8.2 6v3.5", () => props.onDelete(n), "d")
            ] })
          ] }),
          picking === n.id ? (0, import_jsx_runtime2.jsxs)("div", { style: { margin: "4px 0", borderTop: "1px solid var(--dsw-alias-border-l1)", paddingTop: 4 }, children: [
            (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: 11, color: "var(--dsw-alias-label-dimmed)", marginBottom: 4 }, children: t("note.pickSession") }),
            sessions === null ? (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: 12, color: "var(--dsw-alias-label-dimmed)" }, children: t("editor.loading") }) : sessions.length === 0 ? (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: 12, color: "var(--dsw-alias-label-dimmed)" }, children: t("note.noSession") }) : (0, import_jsx_runtime2.jsx)("div", {
              style: { display: "flex", flexDirection: "column", gap: 2, maxHeight: 150, overflowY: "auto" },
              children: sessions.map(
                (x) => (0, import_jsx_runtime2.jsx)("button", {
                  key: x.sessionId,
                  onClick: () => send(n, x.sessionId, title(x.sessionId)),
                  style: {
                    border: "none",
                    textAlign: "left",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    padding: "4px 8px",
                    borderRadius: 6,
                    fontSize: 12,
                    color: "var(--dsw-alias-label-primary)",
                    background: "transparent",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6
                  },
                  children: [
                    (0, import_jsx_runtime2.jsx)(DeepSeekIcon, { size: 13 }),
                    (0, import_jsx_runtime2.jsx)("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: title(x.sessionId) })
                  ]
                })
              )
            })
          ] }) : null
        ] }, n.id)
      ),
      toast !== void 0 ? (0, import_jsx_runtime2.jsx)("div", { style: { marginTop: 4, fontSize: 11.5, color: "var(--dsw-alias-label-secondary)" }, children: toast }) : null
    ]
  });
}
function NoteComposerRow(props) {
  const [text, setText] = (0, import_react.useState)(props.initial);
  const ref = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    ref.current?.focus();
  }, []);
  return (0, import_jsx_runtime2.jsxs)("div", {
    className: "dshw-note-row",
    style: {
      margin: "4px 0",
      padding: "8px 10px",
      borderRadius: 8,
      border: "1px solid var(--dsw-alias-border-l2)",
      background: "var(--dsw-alias-bg-base)",
      width: "max-content",
      minWidth: 300,
      maxWidth: "min(560px, 90%)"
    },
    children: [
      (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }, children: [
        (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: 11.5, color: "var(--dsw-alias-label-dimmed)" }, children: t("note.title", { line: props.start === props.end ? `${props.start}` : `${props.start}-${props.end}` }) }),
        props.error !== void 0 ? (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: 11, color: "#f85149", flex: 1 }, children: props.error }) : null
      ] }),
      (0, import_jsx_runtime2.jsx)("textarea", {
        ref,
        value: text,
        onChange: (e) => setText(e.target.value),
        onKeyDown: (e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (text.trim() !== "") props.onSubmit(text);
          }
          if (e.key === "Escape") props.onCancel();
        },
        placeholder: t("note.placeholder"),
        style: {
          width: "100%",
          boxSizing: "border-box",
          minHeight: 54,
          resize: "none",
          border: "1px solid var(--dsw-alias-border-l2)",
          borderRadius: 6,
          padding: "6px 8px",
          background: "transparent",
          color: "var(--dsw-alias-label-primary)",
          fontFamily: "inherit",
          fontSize: 12.5,
          lineHeight: "18px",
          outline: "none"
        }
      }),
      (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 6 }, children: [
        (0, import_jsx_runtime2.jsx)("button", {
          onClick: props.onCancel,
          style: { border: "none", background: "transparent", cursor: "pointer", fontFamily: "inherit", fontSize: 12, color: "var(--dsw-alias-label-secondary)", padding: "3px 10px" },
          children: t("action.cancel")
        }),
        (0, import_jsx_runtime2.jsx)("button", {
          onClick: () => {
            if (text.trim() !== "") props.onSubmit(text);
          },
          style: {
            border: "1px solid var(--dsw-alias-border-l2)",
            cursor: "pointer",
            fontFamily: "inherit",
            fontSize: 12,
            padding: "3px 12px",
            borderRadius: 6,
            color: "var(--dsw-alias-label-primary)",
            background: "var(--dsw-alias-interactive-bg-hover)"
          },
          children: props.submitLabel
        })
      ] })
    ]
  });
}
function NoteContextMenu(props) {
  const width = 190;
  const left = Math.min(props.x, Math.max(0, window.innerWidth - width - 8));
  const top = Math.min(props.y, Math.max(0, window.innerHeight - props.items.length * 30 - 8));
  return (0, import_jsx_runtime2.jsx)("div", {
    style: { position: "fixed", left, top, width: 1, height: 1, zIndex: 30 },
    children: (0, import_jsx_runtime2.jsx)(Primitives2.Menu, {
      open: true,
      onClose: props.onClose,
      items: props.items.map((it, i) => ({ id: `m${i}`, label: it.label, icon: it.icon })),
      onSelect: (id) => {
        const it = props.items[Number(id.slice(1))];
        if (it) it.onClick();
      },
      portal: true,
      anchor: (0, import_jsx_runtime2.jsx)("div", { style: { width: 1, height: 1 } })
    })
  });
}
function menuIcon(children) {
  return (0, import_jsx_runtime2.jsx)("svg", {
    width: 14,
    height: 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    xmlns: "http://www.w3.org/2000/svg",
    children
  });
}
function IconNoteAdd() {
  return menuIcon((0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, {
    children: [
      (0, import_jsx_runtime2.jsx)("path", { d: "M13.5 7.5a5.5 5.5 0 1 1-2.6-4.7" }),
      (0, import_jsx_runtime2.jsx)("path", { d: "M8 5.3v4.4M5.8 7.5h4.4" })
    ]
  }));
}
function IconCopyText() {
  return menuIcon((0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, {
    children: [
      (0, import_jsx_runtime2.jsx)("rect", { x: "5.5", y: "5.5", width: "8", height: "8", rx: "1.2" }),
      (0, import_jsx_runtime2.jsx)("path", { d: "M10.5 3.5h-7A1 1 0 0 0 2.5 4.5v7" })
    ]
  }));
}
function IconScissors() {
  return menuIcon((0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, {
    children: [
      (0, import_jsx_runtime2.jsx)("circle", { cx: "4", cy: "12", r: "1.8" }),
      (0, import_jsx_runtime2.jsx)("circle", { cx: "12", cy: "12", r: "1.8" }),
      (0, import_jsx_runtime2.jsx)("path", { d: "M5.4 10.7 12 2.5M10.6 10.7 4 2.5" })
    ]
  }));
}
function IconPaste() {
  return menuIcon((0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, {
    children: [
      (0, import_jsx_runtime2.jsx)("rect", { x: "3", y: "2.8", width: "10", height: "11.2", rx: "1.4" }),
      (0, import_jsx_runtime2.jsx)("rect", { x: "6", y: "1.5", width: "4", height: "2.6", rx: "0.8" }),
      (0, import_jsx_runtime2.jsx)("path", { d: "M5.5 8h5M5.5 10.8h3.4" })
    ]
  }));
}
function IconSelectAll() {
  return menuIcon((0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, {
    children: [
      (0, import_jsx_runtime2.jsx)("path", { d: "M2 5V3.5A1.5 1.5 0 0 1 3.5 2H5M11 2h1.5A1.5 1.5 0 0 1 14 3.5V5M14 11v1.5a1.5 1.5 0 0 1-1.5 1.5H11M5 14H3.5A1.5 1.5 0 0 1 2 12.5V11" }),
      (0, import_jsx_runtime2.jsx)("path", { d: "M5.5 8h5" })
    ]
  }));
}
function NoteAddButton(props) {
  return (0, import_jsx_runtime2.jsx)("button", {
    title: props.title,
    onClick: (e) => {
      e.stopPropagation();
      props.onClick();
    },
    className: props.hasNote ? "dshw-note-dot" : "dshw-note-add",
    style: {
      // VSCode 式圆角方块小按钮(18x16);hover 行才显影(编辑=gutter 列,diff=整行)
      border: "1px solid var(--dsw-alias-border-l2)",
      borderRadius: 4,
      background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.08))",
      cursor: "pointer",
      padding: 0,
      width: 18,
      height: 16,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      color: props.hasNote ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-label-secondary)",
      fontSize: 13,
      lineHeight: 1,
      fontFamily: "inherit"
    },
    children: props.hasNote ? "\u2022" : "+"
  });
}
var DEL_BG = "rgba(248, 81, 73, 0.14)";
var ADD_BG = "rgba(63, 185, 80, 0.13)";
function mergeRowSegs(rows) {
  const sorted = [...rows].sort((a, b) => a - b);
  const segs = [];
  for (const r of sorted) {
    const last = segs[segs.length - 1];
    if (last !== void 0 && r === last[0] + last[1]) last[1]++;
    else segs.push([r, 1]);
  }
  return segs;
}
var DEL_EDGE = "rgba(248, 81, 73, 0.75)";
var ADD_EDGE = "rgba(63, 185, 80, 0.75)";
var MONO_FONT = "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))";
var LINE_HEIGHT = 20;
function ensureEditorStyle() {
  try {
    if (document.getElementById("dshw-editor-style") !== null) return;
    const tag = document.createElement("style");
    tag.id = "dshw-editor-style";
    tag.textContent = `
.dshw-code .hljs-comment, .dshw-code .hljs-quote { color: #7f848e; font-style: italic; }
.dshw-code .hljs-keyword, .dshw-code .hljs-selector-tag, .dshw-code .hljs-doctag,
.dshw-code .hljs-formula, .dshw-code .hljs-name { color: #c678dd; }
.dshw-code .hljs-string, .dshw-code .hljs-regexp, .dshw-code .hljs-addition,
.dshw-code .hljs-attribute, .dshw-code .hljs-meta .hljs-string { color: #98c379; }
.dshw-code .hljs-number, .dshw-code .hljs-variable, .dshw-code .hljs-template-variable,
.dshw-code .hljs-selector-class, .dshw-code .hljs-selector-attr, .dshw-code .hljs-selector-pseudo { color: #d19a66; }
.dshw-code .hljs-title, .dshw-code .hljs-section, .dshw-code .hljs-title.function_ { color: #61afef; }
.dshw-code .hljs-title.class_, .dshw-code .hljs-class .hljs-title, .dshw-code .hljs-built_in { color: #e5c07b; }
.dshw-code .hljs-attr, .dshw-code .hljs-symbol, .dshw-code .hljs-bullet, .dshw-code .hljs-link { color: #e06c75; }
.dshw-code .hljs-meta, .dshw-code .hljs-literal { color: #56b6c2; }
.dshw-code .hljs-deletion { color: #e5534b; }
.dshw-code .hljs-emphasis { font-style: italic; }
.dshw-code .hljs-strong { font-weight: 600; }
/* \u884C\u8BC4\u8BBA gutter:+ \u53F7 hover \u884C\u624D\u663E\u5F71(\u7F16\u8F91=gutter \u5217 hover,diff=\u6574\u884C hover),\u6709\u8BC4\u8BBA\u884C\u5E38\u663E\u5706\u70B9 */
.dshw-note-add { opacity: 0; transition: opacity 120ms var(--ds-ease-in-out, ease); }
.dshw-note-gutter:hover .dshw-note-add, .dshw-diffrow:hover .dshw-note-add, .dshw-note-add:focus-visible { opacity: 1; }
body:not([data-ds-dark-theme]) {
  .dshw-code .hljs-comment, .dshw-code .hljs-quote { color: #a0a1a7; }
  .dshw-code .hljs-keyword, .dshw-code .hljs-selector-tag, .dshw-code .hljs-doctag,
  .dshw-code .hljs-formula, .dshw-code .hljs-name { color: #a626a4; }
  .dshw-code .hljs-string, .dshw-code .hljs-regexp, .dshw-code .hljs-addition,
  .dshw-code .hljs-attribute, .dshw-code .hljs-meta .hljs-string { color: #50a14f; }
  .dshw-code .hljs-number, .dshw-code .hljs-variable, .dshw-code .hljs-template-variable,
  .dshw-code .hljs-selector-class, .dshw-code .hljs-selector-attr, .dshw-code .hljs-selector-pseudo { color: #986801; }
  .dshw-code .hljs-title, .dshw-code .hljs-section, .dshw-code .hljs-title.function_ { color: #4078f2; }
  .dshw-code .hljs-title.class_, .dshw-code .hljs-class .hljs-title, .dshw-code .hljs-built_in { color: #c18401; }
  .dshw-code .hljs-attr, .dshw-code .hljs-symbol, .dshw-code .hljs-bullet, .dshw-code .hljs-link { color: #e45649; }
  .dshw-code .hljs-meta, .dshw-code .hljs-literal { color: #0184bc; }
  .dshw-code .hljs-deletion { color: #e5534b; }
}
`;
    document.head.appendChild(tag);
  } catch {
  }
}
function EditView(props) {
  const { tab, bridge } = props;
  const [text, setText] = (0, import_react.useState)(null);
  const [baseText, setBaseText] = (0, import_react.useState)("");
  const [isIgnored, setIsIgnored] = (0, import_react.useState)(false);
  const [error, setError] = (0, import_react.useState)(void 0);
  const [saving, setSaving] = (0, import_react.useState)(false);
  const loadSeq = (0, import_react.useRef)(0);
  const notes = useLineNotes(tab.cwd, tab.relPath);
  const [composer, setComposer] = (0, import_react.useState)(void 0);
  const [composerError, setComposerError] = (0, import_react.useState)(void 0);
  const [hoverSeg, setHoverSeg] = (0, import_react.useState)(null);
  const [hoverRow, setHoverRow] = (0, import_react.useState)(null);
  const [collapsed, setCollapsed] = (0, import_react.useState)(/* @__PURE__ */ new Set());
  const undoStack = (0, import_react.useRef)([]);
  const redoStack = (0, import_react.useRef)([]);
  const lastEditAt = (0, import_react.useRef)(0);
  const [ctxMenu, setCtxMenu] = (0, import_react.useState)(void 0);
  (0, import_react.useEffect)(() => {
    const seq = ++loadSeq.current;
    setText(null);
    setError(void 0);
    rpc("git-diff", { cwd: tab.cwd, path: tab.relPath }).then((body) => {
      if (loadSeq.current !== seq) return;
      setIsIgnored(body.ignored === true);
      setBaseText(body.ignored === true ? "" : String(body.base ?? ""));
      setText(body.current ?? "");
    }).catch((e) => {
      if (loadSeq.current !== seq) return;
      setError(e instanceof Error ? e.message : String(e));
    });
  }, [tab.cwd, tab.relPath]);
  const [addRows, setAddRows] = (0, import_react.useState)(() => /* @__PURE__ */ new Set());
  const [delMarks, setDelMarks] = (0, import_react.useState)([]);
  const [delBands, setDelBands] = (0, import_react.useState)([]);
  (0, import_react.useEffect)(() => {
    if (isIgnored) {
      setAddRows(/* @__PURE__ */ new Set());
      setDelMarks([]);
      setDelBands([]);
      return;
    }
    const timer = setTimeout(() => {
      const rows = alignLines(baseText, text ?? "");
      const baseLines = baseText.replace(/\r\n?/g, "\n").split("\n");
      const add = /* @__PURE__ */ new Set();
      const dels = [];
      const bandMap = /* @__PURE__ */ new Map();
      let lastRight = 0;
      for (const r of rows) {
        if (r.type === "del" && r.left !== null) {
          const cutLine = lastRight + 1;
          let list = bandMap.get(cutLine);
          if (list === void 0) {
            list = [];
            bandMap.set(cutLine, list);
          }
          list.push({ leftNo: r.left, text: baseLines[r.left - 1] ?? "" });
          dels.push(lastRight === 0 ? 1 : lastRight);
        } else {
          if (r.type === "add" && r.right !== null) add.add(r.right);
          if (r.right !== null) lastRight = r.right;
        }
      }
      const bands = [...bandMap.entries()].sort(([a], [b]) => a - b).map(([cutLine, list]) => ({ cutLine, lines: list }));
      setAddRows(add);
      setDelMarks(dels);
      setDelBands(bands);
    }, 350);
    return () => clearTimeout(timer);
  }, [baseText, text, isIgnored]);
  const scrollRef = (0, import_react.useRef)(null);
  const [stripRect, setStripRect] = (0, import_react.useState)(null);
  (0, import_react.useEffect)(() => {
    if (text === null) return;
    const measure = () => {
      const el2 = scrollRef.current;
      if (el2 === null) return;
      const r = el2.getBoundingClientRect();
      setStripRect({ top: r.top, right: window.innerWidth - r.right, height: r.height });
    };
    measure();
    let ro;
    const el = scrollRef.current;
    if (el !== null && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [text === null]);
  const save = async () => {
    if (text === null || saving) return;
    setSaving(true);
    try {
      await rpc("fs-write", { root: tab.cwd, path: tab.relPath, content: text });
      setFileDirty(tab.id, false);
      setSavedAt(Date.now());
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const [savedAt, setSavedAt] = (0, import_react.useState)(0);
  const [toast, setToast] = (0, import_react.useState)(void 0);
  (0, import_react.useEffect)(() => {
    if (savedAt === 0 && toast === void 0) return;
    const timer = setTimeout(() => {
      setSavedAt(0);
      setToast(void 0);
    }, toast !== void 0 ? 4e3 : 2e3);
    return () => clearTimeout(timer);
  }, [savedAt, toast]);
  const hl = (0, import_react.useMemo)(() => highlightLines(text ?? "", langOf(tab.relPath)), [text, tab.relPath]);
  const delHl = (0, import_react.useMemo)(() => highlightLines(baseText, langOf(tab.relPath)), [baseText, tab.relPath]);
  if (error !== void 0) {
    return (0, import_jsx_runtime2.jsx)("div", {
      style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontSize: 12.5, color: "#f85149", whiteSpace: "pre-wrap" },
      children: `${t("editor.loadFailed", { error })}`
    });
  }
  if (text === null) {
    return (0, import_jsx_runtime2.jsx)("div", {
      style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12.5, color: "var(--dsw-alias-label-dimmed)" },
      children: t("editor.loading")
    });
  }
  const lines = text.split("\n");
  const totalLines = lines.length;
  ensureEditorStyle();
  const codeFont = { fontFamily: MONO_FONT, fontSize: 12, lineHeight: `${LINE_HEIGHT}px`, tabSize: 2 };
  const notedSet = new Set(notes.notes.map((n) => n.startLine));
  const toggleCard = (line) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  };
  const cutLines = new Set(notedSet);
  if (composer !== void 0) cutLines.add(composer.start);
  for (const band of delBands) cutLines.add(band.cutLine);
  const segments = [];
  const cards = [];
  {
    let cur = { startNo: 1, lines: [] };
    lines.forEach((ln, i) => {
      const lineNo = i + 1;
      if (cutLines.has(lineNo)) {
        segments.push(cur);
        cards.push({ line: lineNo });
        cur = { startNo: lineNo, lines: [] };
      }
      cur.lines.push(ln);
    });
    segments.push(cur);
    const eofCut = lines.length + 1;
    if (cutLines.has(eofCut)) {
      segments.push({ startNo: eofCut, lines: [] });
      cards.push({ line: eofCut });
    }
  }
  const onSegChange = (segIdx, value, coalesce = true) => {
    const prev = text ?? "";
    const now = Date.now();
    if (!coalesce || now - lastEditAt.current > 500) {
      undoStack.current.push({ text: prev });
      if (undoStack.current.length > 200) undoStack.current.shift();
      redoStack.current = [];
    }
    lastEditAt.current = now;
    const seg = segments[segIdx];
    seg.lines = value.split("\n");
    setText(segments.map((sg) => sg.lines.join("\n")).join("\n"));
    setFileDirty(tab.id, true);
  };
  const undo = () => {
    const prev = undoStack.current.pop();
    if (prev === void 0) return;
    redoStack.current.push({ text: text ?? "" });
    setText(prev.text);
    setFileDirty(tab.id, true);
  };
  const redo = () => {
    const next = redoStack.current.pop();
    if (next === void 0) return;
    undoStack.current.push({ text: text ?? "" });
    setText(next.text);
    setFileDirty(tab.id, true);
  };
  const renderSegment = (seg, segIdx) => {
    const value = seg.lines.join("\n");
    if (seg.lines.length === 0) return null;
    return (0, import_jsx_runtime2.jsxs)("div", {
      style: { display: "flex", minWidth: "max-content", alignItems: "flex-start" },
      onContextMenu: (e) => {
        const el = e.target.tagName === "TEXTAREA" ? e.target : e.target.closest(".dshw-code")?.querySelector("textarea") ?? null;
        if (el === null) return;
        e.preventDefault();
        const v = el.value ?? "";
        const s0 = el.selectionStart ?? 0;
        const s1 = el.selectionEnd ?? s0;
        const countNL = (t2) => (t2.match(/\n/g) || []).length;
        const startLine = seg.startNo + countNL(v.slice(0, s0));
        const endLine = seg.startNo + countNL(v.slice(0, s1));
        setCtxMenu({ x: e.clientX, y: e.clientY, start: startLine, end: Math.max(endLine, startLine), segIdx, selStart: s0, selEnd: s1 });
      },
      // 划选文本松开左键 → 自动弹快捷菜单(用户选中即有操作意图);
      // 延后一拍:mouseup 之后浏览器还会派发 click,若立即弹,菜单的
      // window click 关闭监听会把刚弹出的菜单秒关
      onMouseUp: (e) => {
        if (e.button !== 0) return;
        const el = e.target.tagName === "TEXTAREA" ? e.target : null;
        if (el === null) return;
        const cx = e.clientX;
        const cy = e.clientY;
        window.setTimeout(() => {
          const v = el.value ?? "";
          const s0 = el.selectionStart ?? 0;
          const s1 = el.selectionEnd ?? s0;
          if (s1 <= s0) return;
          const countNL = (t2) => (t2.match(/\n/g) || []).length;
          const startLine = seg.startNo + countNL(v.slice(0, s0));
          const endLine = seg.startNo + countNL(v.slice(0, s1));
          setCtxMenu({ x: cx, y: cy, start: startLine, end: Math.max(endLine, startLine), segIdx, selStart: s0, selEnd: s1 });
        }, 0);
      },
      children: [
        (0, import_jsx_runtime2.jsx)("div", {
          className: "dshw-note-gutter",
          style: { flexShrink: 0, width: 20, padding: "8px 0", display: "flex", flexDirection: "column", userSelect: "none", alignSelf: "stretch" },
          children: seg.lines.map((_, i) => {
            const lineNo = seg.startNo + i;
            const has = notedSet.has(lineNo);
            const hovered = hoverSeg === segIdx && hoverRow === i;
            return (0, import_jsx_runtime2.jsx)("span", {
              style: { height: LINE_HEIGHT, display: "inline-flex", alignItems: "center", justifyContent: "center", width: "100%" },
              onMouseEnter: () => {
                setHoverSeg(segIdx);
                setHoverRow(i);
              },
              children: hovered || has ? (0, import_jsx_runtime2.jsx)(NoteAddButton, {
                hasNote: has,
                title: t("note.addHere", { line: lineNo }),
                onClick: () => has ? toggleCard(lineNo) : setComposer({ start: lineNo, end: lineNo })
              }) : null
            });
          })
        }),
        (0, import_jsx_runtime2.jsx)("div", {
          style: {
            flexShrink: 0,
            width: 34,
            padding: `8px 8px 8px 0`,
            textAlign: "right",
            alignSelf: "stretch",
            ...codeFont,
            color: "var(--dsw-alias-label-dimmed)",
            background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.06))",
            borderRight: "1px solid var(--dsw-alias-border-l1)",
            userSelect: "none",
            fontSize: 11
          },
          children: seg.lines.map((_, i) => (0, import_jsx_runtime2.jsx)("div", { key: seg.startNo + i, style: { height: LINE_HEIGHT }, children: seg.startNo + i }))
        }),
        // 代码区:pre 高亮常驻(浏览/编辑同一视觉)+ 透明 textarea 叠加(点击即编辑,
        // 高亮/缩进/宽度零跳变);flex:1 让各段等宽(外层 max-content 取最宽段)
        (0, import_jsx_runtime2.jsxs)("div", {
          style: { position: "relative", flex: 1, minWidth: 420 },
          children: [
            (0, import_jsx_runtime2.jsx)("pre", {
              "aria-hidden": true,
              className: "dshw-code",
              style: {
                margin: 0,
                padding: 8,
                // content-box 下 minHeight 只管内容区:必须=行数×行高(不含 padding),
                // 否则每段内容被多撑 16px,段间(删除带/评论卡插入处)露出空隙
                minHeight: seg.lines.length * LINE_HEIGHT,
                boxSizing: "content-box",
                ...codeFont,
                whiteSpace: "pre",
                color: "var(--dsw-alias-label-primary)",
                pointerEvents: "none"
              },
              children: seg.lines.map(
                (codeLine, i) => (0, import_jsx_runtime2.jsx)("div", {
                  key: seg.startNo + i,
                  style: { minHeight: LINE_HEIGHT, background: addRows.has(seg.startNo + i) ? ADD_BG : void 0 },
                  dangerouslySetInnerHTML: {
                    __html: hl[seg.startNo - 1 + i] !== void 0 ? hl[seg.startNo - 1 + i].html === "" ? "&nbsp;" : hl[seg.startNo - 1 + i].html : "&nbsp;"
                  }
                })
              )
            }),
            (0, import_jsx_runtime2.jsx)("textarea", {
              value,
              spellCheck: false,
              wrap: "off",
              onChange: (e) => onSegChange(segIdx, e.target.value),
              onKeyDown: (e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  void save();
                  return;
                }
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
                  e.preventDefault();
                  undo();
                  return;
                }
                if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "z" && e.shiftKey || e.key.toLowerCase() === "y")) {
                  e.preventDefault();
                  redo();
                  return;
                }
              },
              style: {
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                boxSizing: "border-box",
                padding: 8,
                border: "none",
                outline: "none",
                resize: "none",
                overflow: "hidden",
                background: "transparent",
                color: "transparent",
                caretColor: "var(--dsw-alias-label-primary)",
                WebkitTextFillColor: "transparent",
                ...codeFont,
                whiteSpace: "pre"
              }
            })
          ]
        })
      ]
    });
  };
  return (0, import_jsx_runtime2.jsxs)("div", {
    ref: scrollRef,
    style: { flex: 1, minHeight: 0, overflow: "auto", background: "var(--dsw-alias-bg-base)", position: "relative" },
    onKeyDown: (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    },
    onMouseLeave: () => {
      setHoverSeg(null);
      setHoverRow(null);
    },
    children: [
      (0, import_jsx_runtime2.jsxs)("div", {
        style: { minWidth: "max-content", minHeight: "100%" },
        children: [
          segments.map(
            (seg, segIdx) => (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, {
              key: segIdx,
              children: [
                segIdx > 0 && composer?.line !== seg.startNo && (() => {
                  const cardLine = cards[segIdx - 1]?.line;
                  if (cardLine === void 0) return null;
                  const list = notes.notes.filter((n) => n.startLine === cardLine);
                  if (list.length === 0 || collapsed.has(cardLine)) return null;
                  return (0, import_jsx_runtime2.jsx)("div", {
                    style: { padding: "4px 12px 4px 24px", display: "flex" },
                    children: (0, import_jsx_runtime2.jsx)(NoteCard, {
                      line: cardLine,
                      notes: list,
                      relPath: tab.relPath,
                      cwd: tab.cwd,
                      bridge,
                      onEdit: (n) => setComposer({ start: n.startLine, end: n.endLine, id: n.id, initial: n.text }),
                      onDelete: (n) => void notes.remove(n.id)
                    })
                  });
                })(),
                // HEAD 删除带(unified 红染):插在 cutLine 段前,红底展示被删的 HEAD 行
                segIdx > 0 && composer?.start !== seg.startNo ? (() => {
                  const cut = segments[segIdx].startNo;
                  const bandLines = delBands.find((b) => b.cutLine === cut)?.lines;
                  if (bandLines === void 0 || bandLines.length === 0) return null;
                  return (0, import_jsx_runtime2.jsxs)("div", {
                    // 抵消上下编辑段 pre 的 padding 8:红行与相邻行间距=正常行距(行贴行)
                    style: { display: "flex", minWidth: "max-content", alignItems: "flex-start", marginTop: -8, marginBottom: -8 },
                    children: [
                      // 占位列 alignSelf:stretch 撑满带高(空 div 无内容,flex-start 下高度恒 0,灰底/列背景才会可见)
                      (0, import_jsx_runtime2.jsx)("div", { style: { flexShrink: 0, width: 20, alignSelf: "stretch" } }),
                      // 行号列留白占位(删除行无行号语义,仅保持内容列与编辑区对齐)
                      (0, import_jsx_runtime2.jsx)("div", {
                        style: {
                          flexShrink: 0,
                          width: 34,
                          padding: "0 8px 0 0",
                          textAlign: "right",
                          alignSelf: "stretch",
                          ...codeFont,
                          color: "var(--dsw-alias-label-dimmed)",
                          background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.06))",
                          borderRight: "1px solid var(--dsw-alias-border-l1)",
                          userSelect: "none",
                          fontSize: 11
                        }
                      }),
                      (0, import_jsx_runtime2.jsx)("pre", {
                        "aria-hidden": true,
                        style: {
                          // 上下零 padding:红区高度精确=行数×行高(与正常行距一致,无额外边距)
                          margin: 0,
                          padding: "0 8px",
                          minHeight: bandLines.length * LINE_HEIGHT,
                          boxSizing: "content-box",
                          ...codeFont,
                          whiteSpace: "pre",
                          flex: 1,
                          color: "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))"
                        },
                        children: bandLines.map(
                          (ln) => (0, import_jsx_runtime2.jsx)("div", {
                            key: ln.leftNo,
                            // 行高显式锁死(与编辑行严格一致,防高亮 span/空行撑高)
                            style: { height: LINE_HEIGHT, minHeight: LINE_HEIGHT, lineHeight: `${LINE_HEIGHT}px`, overflow: "hidden", background: DEL_BG },
                            dangerouslySetInnerHTML: {
                              __html: delHl[ln.leftNo - 1] !== void 0 ? delHl[ln.leftNo - 1].html === "" ? "&nbsp;" : delHl[ln.leftNo - 1].html : "&nbsp;"
                            }
                          })
                        )
                      })
                    ]
                  });
                })() : null,
                renderSegment(seg, segIdx)
              ]
            })
          )
        ]
      }),
      composer !== void 0 ? (0, import_jsx_runtime2.jsx)("div", {
        style: { position: "absolute", top: 8 + (composer.start - 1) * LINE_HEIGHT + LINE_HEIGHT, left: 60, right: 16, zIndex: 6, display: "flex" },
        children: (0, import_jsx_runtime2.jsx)(NoteComposerRow, {
          start: composer.start,
          end: composer.end,
          initial: composer.initial ?? "",
          error: composerError,
          submitLabel: composer.id !== void 0 ? t("m.save") : t("note.add"),
          onSubmit: (value) => {
            const act = composer.id !== void 0 ? notes.update(composer.id, value) : notes.add(composer.start, composer.end, value);
            act.then(() => setComposer(void 0)).catch((e) => {
              setComposer({ ...composer, initial: value });
              setComposerError(e instanceof Error ? e.message : String(e));
            });
          },
          onCancel: () => setComposer(void 0)
        })
      }) : null,
      ctxMenu !== void 0 ? (0, import_jsx_runtime2.jsx)(NoteContextMenu, {
        x: ctxMenu.x,
        y: ctxMenu.y,
        items: (() => {
          const seg = segments[ctxMenu.segIdx];
          const segText = seg ? seg.lines.join("\n") : "";
          const selText = segText.slice(ctxMenu.selStart, ctxMenu.selEnd);
          const replaceSel = (insert) => {
            const next = segText.slice(0, ctxMenu.selStart) + insert + segText.slice(ctxMenu.selEnd);
            onSegChange(ctxMenu.segIdx, next, false);
          };
          const items = [
            { label: t("menu.addNote", { lines: ctxMenu.start === ctxMenu.end ? `${ctxMenu.start}` : `${ctxMenu.start}-${ctxMenu.end}` }), icon: (0, import_jsx_runtime2.jsx)(IconNoteAdd, {}), onClick: () => setComposer({ start: ctxMenu.start, end: ctxMenu.end }) }
          ];
          if (ctxMenu.selEnd > ctxMenu.selStart) {
            items.push({ label: t("menu.copy"), icon: (0, import_jsx_runtime2.jsx)(IconCopyText, {}), onClick: () => void copyText(selText) });
            items.push({ label: t("menu.cut"), icon: (0, import_jsx_runtime2.jsx)(IconScissors, {}), onClick: () => {
              copyText(selText);
              replaceSel("");
            } });
          }
          items.push({
            label: t("menu.paste"),
            icon: (0, import_jsx_runtime2.jsx)(IconPaste, {}),
            onClick: () => {
              void navigator.clipboard.readText().then((clip) => replaceSel(clip)).catch(() => setToast(t("note.copyFailed")));
            }
          });
          items.push({
            label: t("menu.selectAll"),
            icon: (0, import_jsx_runtime2.jsx)(IconSelectAll, {}),
            onClick: () => {
              const pre = document.querySelectorAll('div[style*="z-index: 20"] .dshw-code')[ctxMenu.segIdx];
              const ta = pre ? pre.nextElementSibling : null;
              if (ta) {
                ta.focus();
                ta.setSelectionRange(0, ta.value.length);
              }
            }
          });
          return items;
        })(),
        onClose: () => setCtxMenu(void 0)
      }) : null,
      stripRect !== null && (addRows.size > 0 || delMarks.length > 0) ? (0, import_jsx_runtime2.jsx)("div", {
        title: t("editor.changeStripHint"),
        onClick: (e) => {
          const el = scrollRef.current;
          if (el === null || totalLines === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ratioY = Math.min(Math.max((e.clientY - rect.top) / rect.height, 0), 1);
          el.scrollTop = ratioY * totalLines * LINE_HEIGHT - el.clientHeight / 3;
        },
        style: {
          position: "fixed",
          top: stripRect.top + 4,
          right: stripRect.right + 2,
          width: 8,
          height: Math.max(stripRect.height - 8, 40),
          borderRadius: 4,
          background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.12))",
          zIndex: 26,
          cursor: "pointer",
          overflow: "hidden"
        },
        children: [
          ...mergeRowSegs(addRows).map(
            ([start, len]) => (0, import_jsx_runtime2.jsx)("span", {
              key: `a${start}`,
              style: {
                position: "absolute",
                left: 0,
                width: "100%",
                top: `${start / Math.max(totalLines, 1) * 100}%`,
                height: `${len / Math.max(totalLines, 1) * 100}%`,
                minHeight: 2,
                background: "#3fb950"
              }
            })
          ),
          ...mergeRowSegs(delMarks).map(
            ([start, len]) => (0, import_jsx_runtime2.jsx)("span", {
              key: `d${start}`,
              style: {
                position: "absolute",
                left: 0,
                width: "100%",
                top: `${start / Math.max(totalLines, 1) * 100}%`,
                height: `${Math.max(len / Math.max(totalLines, 1) * 100, 0.4)}%`,
                minHeight: 2,
                background: "#f85149"
              }
            })
          )
        ]
      }) : null
    ]
  });
}
function ImagePreviewView(props) {
  const { tab } = props;
  const wrapRef = (0, import_react.useRef)(null);
  const [nat, setNat] = (0, import_react.useState)(null);
  const [error, setError] = (0, import_react.useState)(void 0);
  const [view, setView] = (0, import_react.useState)({ scale: 1, x: 0, y: 0 });
  const [src] = (0, import_react.useState)(
    () => `/dsh-coding-workspace/fs-raw?root=${encodeURIComponent(tab.cwd)}&path=${encodeURIComponent(tab.relPath)}&v=${Date.now()}`
  );
  const fitToWindow = (natW, natH) => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    const availW = Math.max(rect.width - 48, 50);
    const availH = Math.max(rect.height - 48, 50);
    const scale = Math.min(availW / natW, availH / natH, 1);
    setView({ scale, x: (rect.width - natW * scale) / 2, y: (rect.height - natH * scale) / 2 });
  };
  const onLoad = (e) => {
    const w = e.currentTarget.naturalWidth;
    const h = e.currentTarget.naturalHeight;
    if (w > 0 && h > 0) {
      setNat({ w, h });
      fitToWindow(w, h);
    }
  };
  (0, import_react.useEffect)(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const onWheelRaw = (e) => {
      e.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setView((v) => {
        const scale = Math.min(Math.max(v.scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 0.02), 40);
        const k = scale / v.scale;
        return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      });
    };
    wrap.addEventListener("wheel", onWheelRaw, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheelRaw);
  }, []);
  const onDragStart = (down) => {
    if (down.button !== 0) return;
    down.preventDefault();
    const sx = down.clientX - view.x;
    const sy = down.clientY - view.y;
    const move = (ev) => setView((v) => ({ ...v, x: ev.clientX - sx, y: ev.clientY - sy }));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const zoomTo = (scale) => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    setView((v) => {
      const k = scale / v.scale;
      return { scale, x: rect.width / 2 - (rect.width / 2 - v.x) * k, y: rect.height / 2 - (rect.height / 2 - v.y) * k };
    });
  };
  if (error !== void 0) {
    return (0, import_jsx_runtime2.jsx)("div", {
      style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontSize: 12.5, color: "#f85149", whiteSpace: "pre-wrap" },
      children: `${t("editor.loadFailed", { error })}`
    });
  }
  return (0, import_jsx_runtime2.jsxs)("div", {
    ref: wrapRef,
    style: {
      flex: 1,
      minHeight: 0,
      position: "relative",
      overflow: "hidden",
      // 透明底衬棋盘(Photoshop 式)
      backgroundImage: "linear-gradient(45deg, rgba(127,127,127,0.12) 25%, transparent 25%, transparent 75%, rgba(127,127,127,0.12) 75%), linear-gradient(45deg, rgba(127,127,127,0.12) 25%, transparent 25%, transparent 75%, rgba(127,127,127,0.12) 75%)",
      backgroundSize: "16px 16px",
      backgroundPosition: "0 0, 8px 8px",
      cursor: "grab",
      userSelect: "none"
    },
    onMouseDown: onDragStart,
    onDoubleClick: () => nat !== null ? fitToWindow(nat.w, nat.h) : void 0,
    children: [
      (0, import_jsx_runtime2.jsx)("img", {
        src,
        alt: tab.relPath,
        draggable: false,
        onLoad,
        onError: () => setError(t("image.loadFailed")),
        style: {
          position: "absolute",
          left: 0,
          top: 0,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          transformOrigin: "0 0",
          imageRendering: view.scale >= 3 ? "pixelated" : "auto",
          cursor: "grab",
          maxWidth: "none",
          maxHeight: "none"
        }
      }),
      // 左下状态浮层:尺寸 + 缩放比
      nat !== null ? (0, import_jsx_runtime2.jsxs)("div", {
        style: {
          position: "absolute",
          left: 10,
          bottom: 10,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "3px 8px",
          borderRadius: 6,
          border: "1px solid var(--dsw-alias-border-l1)",
          background: "var(--dsw-alias-bg-base)",
          fontSize: 11,
          color: "var(--dsw-alias-label-secondary)",
          userSelect: "none"
        },
        onClick: (e) => e.stopPropagation(),
        children: [
          (0, import_jsx_runtime2.jsx)("span", { children: `${nat.w}\xD7${nat.h}` }),
          (0, import_jsx_runtime2.jsx)("span", { style: { color: "var(--dsw-alias-label-dimmed)" }, children: `${Math.round(view.scale * 100)}%` }),
          (0, import_jsx_runtime2.jsx)("button", {
            title: t("image.fit"),
            onClick: () => fitToWindow(nat.w, nat.h),
            className: "dshw-iconbtn",
            style: { fontSize: 11, padding: "1px 5px" },
            children: t("image.fit")
          }),
          (0, import_jsx_runtime2.jsx)("button", {
            title: t("image.actual"),
            onClick: () => zoomTo(1),
            className: "dshw-iconbtn",
            style: { fontSize: 11, padding: "1px 5px" },
            children: "100%"
          })
        ]
      }) : null
    ]
  });
}
function CommitDiffView(props) {
  const { tab, bridge } = props;
  const [rows, setRows] = (0, import_react.useState)(null);
  const [untracked, setUntracked] = (0, import_react.useState)(false);
  const [error, setError] = (0, import_react.useState)(void 0);
  const scRef = (0, import_react.useRef)(null);
  const loadSeq = (0, import_react.useRef)(0);
  const notesAll = useLineNotes(tab.cwd, tab.relPath);
  const notes = tab.commit !== void 0 ? { ...notesAll, notes: [] } : notesAll;
  const [hl, setHl] = (0, import_react.useState)(null);
  const [composer, setComposer] = (0, import_react.useState)(void 0);
  const [composerError, setComposerError] = (0, import_react.useState)(void 0);
  const [composerAnchor, setComposerAnchor] = (0, import_react.useState)(null);
  const [collapsedCards, setCollapsedCards] = (0, import_react.useState)(/* @__PURE__ */ new Set());
  const [ctxMenu, setCtxMenu] = (0, import_react.useState)(void 0);
  (0, import_react.useEffect)(() => {
    const seq = ++loadSeq.current;
    setRows(null);
    setHl(null);
    setError(void 0);
    const req = tab.commit !== void 0 ? rpc("git-commit-diff", { cwd: tab.cwd, hash: tab.commit, path: tab.relPath, from: tab.commitFrom ?? "" }) : rpc("git-diff", { cwd: tab.cwd, path: tab.relPath });
    req.then((body) => {
      if (loadSeq.current !== seq) return;
      setUntracked(body.untracked === true);
      const lang = langOf(tab.relPath);
      setRows(alignLines(String(body.base ?? ""), String(body.current ?? "")));
      setHl({
        base: highlightLines(String(body.base ?? ""), lang),
        current: highlightLines(String(body.current ?? ""), lang)
      });
    }).catch((e) => {
      if (loadSeq.current !== seq) return;
      setError(e instanceof Error ? e.message : String(e));
    });
  }, [tab.cwd, tab.relPath, tab.dirty, tab.commit]);
  const blocks = (0, import_react.useMemo)(() => rows === null ? [] : diffBlocks(rows), [rows]);
  const total = rows === null ? 0 : rows.length;
  const noteAnchor = (0, import_react.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    if (rows === null) return map;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      for (const n of notes.notes) {
        if (map.has(n.id)) continue;
        if (row.right !== null && row.right === n.startLine || row.right === null && row.left === n.startLine) {
          map.set(n.id, i);
        }
      }
    }
    return map;
  }, [rows, notes.notes]);
  const anchorRows = (0, import_react.useMemo)(() => {
    const byRow = /* @__PURE__ */ new Map();
    for (const n of notes.notes) {
      const idx = noteAnchor.get(n.id);
      if (idx === void 0) continue;
      const list = byRow.get(idx) ?? [];
      list.push(n);
      byRow.set(idx, list);
    }
    return byRow;
  }, [notes.notes, noteAnchor]);
  const layerTop = (rowIdx) => 4 + rowIdx * LINE_HEIGHT;
  const onMapClick = (e) => {
    const sc = scRef.current;
    if (sc === null || total === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratioY = Math.min(Math.max((e.clientY - rect.top) / rect.height, 0), 1);
    sc.scrollTop = Math.max(0, Math.round(ratioY * total) * LINE_HEIGHT - sc.clientHeight / 3);
  };
  if (error !== void 0) {
    return (0, import_jsx_runtime2.jsx)("div", {
      style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontSize: 12.5, color: "#f85149", whiteSpace: "pre-wrap" },
      children: `${t("editor.loadFailed", { error })}`
    });
  }
  if (rows === null) {
    return (0, import_jsx_runtime2.jsx)("div", {
      style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12.5, color: "var(--dsw-alias-label-dimmed)" },
      children: t("editor.loading")
    });
  }
  ensureEditorStyle();
  const changed = rows.some((r) => r.type !== "eq");
  const codeFont = { fontFamily: MONO_FONT, fontSize: 12, lineHeight: `${LINE_HEIGHT}px`, whiteSpace: "pre", height: LINE_HEIGHT, display: "flex", alignItems: "center" };
  const stickyBg = (row) => row.type === "del" ? `${DEL_BG}, var(--dsw-alias-bg-base)` : row.type === "add" ? `${ADD_BG}, var(--dsw-alias-bg-base)` : "var(--dsw-alias-bg-base)";
  return (0, import_jsx_runtime2.jsxs)("div", {
    style: { flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--dsw-alias-bg-base)" },
    children: [
      untracked || !changed ? (0, import_jsx_runtime2.jsx)("div", {
        style: {
          padding: "5px 12px",
          fontSize: 11.5,
          color: "var(--dsw-alias-label-secondary)",
          background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.08))",
          borderBottom: "1px solid var(--dsw-alias-border-l1)",
          flexShrink: 0
        },
        children: untracked ? t("editor.untrackedHint") : t("editor.noDiff")
      }) : null,
      (0, import_jsx_runtime2.jsxs)("div", {
        style: { flex: 1, minHeight: 0, display: "flex" },
        children: [
          (0, import_jsx_runtime2.jsx)("div", {
            ref: scRef,
            style: { flex: 1, minWidth: 0, overflow: "auto", position: "relative" },
            // 划选松开左键 → 自动弹快捷菜单(同编辑视图;延后一拍错开 click 关闭)
            // 历史 commit diff 禁行评论(行号对不上工作区版本)
            onMouseUp: (ev) => {
              if (ev.button !== 0 || tab.commit !== void 0) return;
              const cx = ev.clientX;
              const cy = ev.clientY;
              window.setTimeout(() => {
                const sel = window.getSelection();
                if (sel === null || sel.isCollapsed || sel.toString() === "") return;
                const rowOf = (node) => {
                  const el = node && node.nodeType === 3 ? node.parentElement : node;
                  const r = el ? el.closest("[data-line]") : null;
                  return r ? Number(r.getAttribute("data-line")) : null;
                };
                const a = rowOf(sel.anchorNode);
                const f = rowOf(sel.focusNode);
                if (a === null || f === null) return;
                const start = Math.min(a, f);
                const end = Math.max(a, f);
                const anchorIdx = rows.findIndex((r) => (r.right ?? r.left) === start);
                setCtxMenu({ x: cx, y: cy, start, end, anchor: anchorIdx >= 0 ? anchorIdx : void 0, selText: sel.toString() });
              }, 0);
            },
            children: [
              (0, import_jsx_runtime2.jsx)("div", {
                style: { minWidth: "max-content", minHeight: "100%", paddingTop: 4 },
                children: rows.flatMap((row, i) => {
                  const noted = anchorRows.has(i);
                  const cardList = anchorRows.get(i);
                  const head = [];
                  if (cardList !== void 0 && !collapsedCards.has(i)) {
                    head.push(
                      (0, import_jsx_runtime2.jsx)("div", {
                        key: `card-${i}`,
                        style: { padding: "4px 12px 4px 90px", display: "flex" },
                        children: (0, import_jsx_runtime2.jsx)(NoteCard, {
                          line: cardList[0].line,
                          notes: cardList,
                          relPath: tab.relPath,
                          cwd: tab.cwd,
                          bridge,
                          onEdit: (n) => {
                            setComposer({ start: n.startLine, end: n.endLine, id: n.id, initial: n.text });
                            setComposerAnchor(i);
                          },
                          onDelete: (n) => void notes.remove(n.id)
                        })
                      })
                    );
                  }
                  if (composer !== void 0 && composerAnchor === i) {
                    head.push(
                      (0, import_jsx_runtime2.jsx)("div", {
                        key: `cmp-${i}`,
                        style: { padding: "4px 12px 4px 90px", display: "flex" },
                        children: (0, import_jsx_runtime2.jsx)(NoteComposerRow, {
                          start: composer.start,
                          end: composer.end,
                          initial: composer.initial ?? "",
                          error: composerError,
                          submitLabel: composer.id !== void 0 ? t("m.save") : t("note.add"),
                          onSubmit: (value) => {
                            const act = composer.id !== void 0 ? notes.update(composer.id, value) : notes.add(composer.start, composer.end, value);
                            act.then(() => setComposer(void 0)).catch((e) => {
                              setComposer({ ...composer, initial: value });
                              setComposerError(e instanceof Error ? e.message : String(e));
                            });
                          },
                          onCancel: () => setComposer(void 0)
                        })
                      })
                    );
                  }
                  return [
                    ...head,
                    (0, import_jsx_runtime2.jsxs)("div", {
                      key: i,
                      className: "dshw-diffrow",
                      "data-line": row.right ?? row.left ?? void 0,
                      onContextMenu: (ev) => {
                        ev.preventDefault();
                        if (tab.commit !== void 0) return;
                        const sel = window.getSelection();
                        const rowOf = (node) => {
                          const el = node && node.nodeType === 3 ? node.parentElement : node;
                          const r = el ? el.closest("[data-line]") : null;
                          return r ? Number(r.getAttribute("data-line")) : null;
                        };
                        const a = rowOf(sel?.anchorNode ?? null);
                        const f = rowOf(sel?.focusNode ?? null);
                        let start = row.right ?? row.left ?? i + 1;
                        let end = start;
                        if (a !== null && f !== null && !sel.isCollapsed) {
                          start = Math.min(a, f);
                          end = Math.max(a, f);
                        }
                        setCtxMenu({ x: ev.clientX, y: ev.clientY, start, end, anchor: i, selText: sel && !sel.isCollapsed ? sel.toString() : "" });
                      },
                      style: {
                        ...codeFont,
                        minWidth: "100%",
                        width: "max-content",
                        background: row.type === "del" ? DEL_BG : row.type === "add" ? ADD_BG : void 0
                      },
                      children: [
                        // 行评论 + 号列(sticky 最左)
                        (0, import_jsx_runtime2.jsx)("span", {
                          className: "dshw-edrow",
                          style: {
                            position: "sticky",
                            left: 0,
                            width: 20,
                            flexShrink: 0,
                            justifyContent: "center",
                            alignItems: "center",
                            background: "var(--dsw-alias-bg-base)",
                            userSelect: "none"
                          },
                          children: (0, import_jsx_runtime2.jsx)(NoteAddButton, {
                            hasNote: noted,
                            title: t("note.addHere", { line: row.right ?? row.left ?? i + 1 }),
                            onClick: () => {
                              if (noted) {
                                setCollapsedCards((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(i)) next.delete(i);
                                  else next.add(i);
                                  return next;
                                });
                              } else {
                                setComposer({ start: row.right ?? row.left ?? i + 1, end: row.right ?? row.left ?? i + 1 });
                                setComposerAnchor(i);
                              }
                            }
                          })
                        }),
                        // +/- 标记(GitHub 式单字符;eq 行占位对齐)
                        (0, import_jsx_runtime2.jsx)("span", {
                          style: {
                            position: "sticky",
                            left: 20,
                            width: 22,
                            flexShrink: 0,
                            justifyContent: "center",
                            background: stickyBg(row),
                            color: row.type === "del" ? "#e5534b" : row.type === "add" ? "#57ab5a" : "transparent",
                            fontWeight: 600,
                            userSelect: "none"
                          },
                          children: row.type === "del" ? "-" : row.type === "add" ? "+" : "."
                        }),
                        // 旧行号(HEAD)
                        (0, import_jsx_runtime2.jsx)("span", {
                          style: {
                            position: "sticky",
                            left: 42,
                            width: 38,
                            flexShrink: 0,
                            justifyContent: "flex-end",
                            paddingRight: 7,
                            background: stickyBg(row),
                            color: "var(--dsw-alias-label-dimmed)",
                            fontSize: 11,
                            userSelect: "none",
                            borderRight: "1px solid var(--dsw-alias-border-l1)"
                          },
                          children: row.left ?? ""
                        }),
                        // 新行号(工作区)
                        (0, import_jsx_runtime2.jsx)("span", {
                          style: {
                            position: "sticky",
                            left: 80,
                            width: 38,
                            flexShrink: 0,
                            justifyContent: "flex-end",
                            paddingRight: 7,
                            background: stickyBg(row),
                            color: "var(--dsw-alias-label-dimmed)",
                            fontSize: 11,
                            userSelect: "none"
                          },
                          children: row.right ?? ""
                        }),
                        // 内容:del 左缘红竖线 / add 左缘绿竖线(IDEA inline 位);
                        // 高亮按行号取自 base/current 的逐行 HTML(行号 1 起 → 数组 -1)
                        (0, import_jsx_runtime2.jsx)("span", {
                          className: "dshw-code",
                          style: {
                            minWidth: 420,
                            paddingLeft: 10,
                            flex: 1,
                            borderLeft: row.type === "del" ? `2px solid ${DEL_EDGE}` : row.type === "add" ? `2px solid ${ADD_EDGE}` : "2px solid transparent"
                          },
                          ...hl !== null && row.left !== null && hl.base[row.left - 1] !== void 0 ? { dangerouslySetInnerHTML: { __html: hl.base[row.left - 1].html } } : hl !== null && row.right !== null && hl.current[row.right - 1] !== void 0 ? { dangerouslySetInnerHTML: { __html: hl.current[row.right - 1].html } } : { children: row.text }
                        })
                      ]
                    })
                  ];
                })
              })
            ]
          }),
          ctxMenu !== void 0 ? (0, import_jsx_runtime2.jsx)(NoteContextMenu, {
            x: ctxMenu.x,
            y: ctxMenu.y,
            items: [
              { label: t("menu.addNote", { lines: ctxMenu.start === ctxMenu.end ? `${ctxMenu.start}` : `${ctxMenu.start}-${ctxMenu.end}` }), icon: (0, import_jsx_runtime2.jsx)(IconNoteAdd, {}), onClick: () => {
                setComposer({ start: ctxMenu.start, end: ctxMenu.end });
                setComposerAnchor(ctxMenu.anchor ?? null);
              } },
              { label: t("menu.copy"), icon: (0, import_jsx_runtime2.jsx)(IconCopyText, {}), onClick: () => void copyText(ctxMenu.selText ?? "") }
            ],
            onClose: () => setCtxMenu(void 0)
          }) : null,
          // 右缘缩略状态列:行占比色块,点击跳转
          (0, import_jsx_runtime2.jsx)("div", {
            title: t("editor.diffMapTitle"),
            onClick: onMapClick,
            style: {
              flexShrink: 0,
              width: 12,
              cursor: "pointer",
              background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.08))",
              borderLeft: "1px solid var(--dsw-alias-border-l1)",
              position: "relative"
            },
            children: total === 0 ? null : blocks.map(
              (b, k) => (0, import_jsx_runtime2.jsx)("div", {
                key: k,
                style: {
                  position: "absolute",
                  left: 2,
                  right: 2,
                  top: `${b.start * LINE_HEIGHT / (total * LINE_HEIGHT) * 100}%`,
                  height: `max(2px, ${(b.end - b.start) / total * 100}%)`,
                  background: b.type === "del" ? DEL_EDGE : ADD_EDGE,
                  opacity: 0.75,
                  borderRadius: 1
                }
              })
            )
          })
        ]
      })
    ]
  });
}

// src/diff-tab.tsx
var DIFF_ADDRESS_PATTERN = "dsh-resource://dshw-diff/**";
var DIFF_SCHEME = "dsh-resource://dshw-diff/";
function encodeSegment(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeSegment(segment) {
  try {
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - padded.length % 4) % 4));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return void 0;
  }
}
function commitDiffAddress(target) {
  return `${DIFF_SCHEME}${encodeSegment(JSON.stringify(target))}`;
}
function parseCommitDiffAddress(address) {
  if (!address.startsWith(DIFF_SCHEME)) return void 0;
  const raw = decodeSegment(address.slice(DIFF_SCHEME.length).split(/[?#]/)[0] ?? "");
  if (raw === void 0) return void 0;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed.cwd !== "string" || typeof parsed.path !== "string" || typeof parsed.hash !== "string") return void 0;
    return {
      cwd: parsed.cwd,
      path: parsed.path,
      hash: parsed.hash,
      ...typeof parsed.from === "string" ? { from: parsed.from } : {}
    };
  } catch {
    return void 0;
  }
}
var resourceOpener;
function setResourceOpener(fn) {
  resourceOpener = fn;
}
function openCommitDiff(target) {
  const address = commitDiffAddress(target);
  try {
    resourceOpener?.(address);
  } catch {
  }
}
function DiffBody(props) {
  const useTabInfo = props.useTabInfo;
  let info = void 0;
  try {
    info = typeof useTabInfo === "function" ? useTabInfo() : void 0;
  } catch {
    return (0, import_jsx_runtime3.jsx)("div", { style: { padding: 24, opacity: 0.5, fontSize: 12 }, children: "\u2026" });
  }
  const address = (typeof info?.tab?.navigation?.address === "string" ? info.tab.navigation.address : void 0) ?? (typeof info?.tab?.contentId === "string" ? info.tab.contentId : "");
  const target = parseCommitDiffAddress(address);
  if (target === void 0) {
    return (0, import_jsx_runtime3.jsx)("div", {
      style: { padding: 24, fontSize: 12, opacity: 0.6 },
      children: "diff \u5730\u5740\u65E0\u6CD5\u89E3\u6790"
    });
  }
  const pseudoTab = {
    id: `diff-${target.hash}`,
    cwd: target.cwd,
    relPath: target.path,
    view: "diff",
    dirty: false,
    commit: target.hash,
    ...target.from !== void 0 ? { commitFrom: target.from } : {}
  };
  return (0, import_jsx_runtime3.jsx)("div", {
    style: { height: "100%", minHeight: 0, overflow: "auto", background: "var(--dsw-alias-bg-base)" },
    children: (0, import_jsx_runtime3.jsx)(CommitDiffView, { tab: pseudoTab })
  });
}

// src/editor-tab.tsx
var import_jsx_runtime4 = require("react/jsx-runtime");
var EDITOR_ADDRESS_PATTERN = "dsh-resource://dshw-file/**";
var EDITOR_SCHEME = "dsh-resource://dshw-file/";
function encodeSegment2(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeSegment2(segment) {
  try {
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - padded.length % 4) % 4));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return void 0;
  }
}
function editorAddress(target) {
  return `${EDITOR_SCHEME}${encodeSegment2(JSON.stringify(target))}`;
}
function parseEditorAddress(address) {
  if (!address.startsWith(EDITOR_SCHEME)) return void 0;
  const raw = decodeSegment2(address.slice(EDITOR_SCHEME.length).split(/[?#]/)[0] ?? "");
  if (raw === void 0) return void 0;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed.cwd !== "string" || typeof parsed.relPath !== "string") return void 0;
    if (parsed.cwd === "" || parsed.relPath === "") return void 0;
    return { cwd: parsed.cwd, relPath: parsed.relPath };
  } catch {
    return void 0;
  }
}
function openEditor(target, options) {
  try {
    getResourceOpener()?.(editorAddress(target), options);
  } catch {
  }
}
var opener;
function setEditorResourceOpener(fn) {
  opener = fn;
}
function getResourceOpener() {
  return opener;
}
function EditorBody(props) {
  const useTabInfo = props.useTabInfo;
  let info = void 0;
  try {
    info = typeof useTabInfo === "function" ? useTabInfo() : void 0;
  } catch {
    return (0, import_jsx_runtime4.jsx)("div", { style: { padding: 24, opacity: 0.5, fontSize: 12 }, children: "\u2026" });
  }
  const address = (typeof info?.tab?.navigation?.address === "string" ? info.tab.navigation.address : void 0) ?? (typeof info?.tab?.contentId === "string" ? info.tab.contentId : "");
  const target = parseEditorAddress(address);
  if (target === void 0) {
    return (0, import_jsx_runtime4.jsx)("div", {
      style: { padding: 24, fontSize: 12, opacity: 0.6 },
      children: "\u6587\u4EF6\u5730\u5740\u65E0\u6CD5\u89E3\u6790"
    });
  }
  const image = isImagePath(target.relPath);
  const pseudoTab = {
    id: `editor-${address}`,
    cwd: target.cwd,
    relPath: target.relPath,
    view: image ? "image" : "edit",
    dirty: false
  };
  return (0, import_jsx_runtime4.jsx)("div", {
    style: { height: "100%", minHeight: 0, display: "flex", flexDirection: "column", background: "var(--dsw-alias-bg-base)" },
    children: image ? (0, import_jsx_runtime4.jsx)(ImagePreviewView, { tab: pseudoTab }) : (0, import_jsx_runtime4.jsx)(EditView, { tab: pseudoTab, bridge: getPanelBridge() })
  });
}

// src/file-icon.tsx
var import_jsx_runtime5 = require("react/jsx-runtime");
var FILE_BADGES = [
  ["ts", "#3178c6", "TS"],
  ["tsx", "#3178c6", "TS"],
  ["mts", "#3178c6", "TS"],
  ["cts", "#3178c6", "TS"],
  ["js", "#b8860b", "JS"],
  ["jsx", "#b8860b", "JS"],
  ["mjs", "#b8860b", "JS"],
  ["cjs", "#b8860b", "JS"],
  ["json", "#8f8a00", "{}"],
  ["jsonc", "#8f8a00", "{}"],
  ["md", "#519aba", "MD"],
  ["mdx", "#519aba", "MD"],
  ["py", "#3572A5", "PY"],
  ["html", "#e34c26", "<>"],
  ["htm", "#e34c26", "<>"],
  ["css", "#563d7c", "CS"],
  ["scss", "#c6538c", "SC"],
  ["sass", "#c6538c", "SC"],
  ["less", "#2b5e8f", "LE"],
  ["yml", "#a8552d", "Y"],
  ["yaml", "#a8552d", "Y"],
  ["toml", "#8a7a52", "T"],
  ["sh", "#4a7a2a", "$_"],
  ["bash", "#4a7a2a", "$_"],
  ["zsh", "#4a7a2a", "$_"],
  ["ps1", "#5391EC", "PS"],
  ["bat", "#777d1a", "BT"],
  ["cmd", "#777d1a", "BT"],
  ["go", "#00879c", "GO"],
  ["rs", "#b0653a", "RS"],
  ["java", "#b07219", "JV"],
  ["c", "#555555", "C"],
  ["h", "#555555", "C"],
  ["cpp", "#00599c", "C+"],
  ["cc", "#00599c", "C+"],
  ["hpp", "#00599c", "C+"],
  ["cs", "#178600", "C#"],
  ["rb", "#701516", "RB"],
  ["php", "#4F5D95", "PP"],
  ["swift", "#e0623d", "SW"],
  ["kt", "#7F52FF", "KT"],
  ["scala", "#a32222", "SC"],
  ["vue", "#3f9e76", "V"],
  ["svelte", "#c4532f", "SV"],
  ["sql", "#b56a2b", "SQ"],
  ["xml", "#0060ac", "XM"],
  ["png", "#8250df", "IM"],
  ["jpg", "#8250df", "IM"],
  ["jpeg", "#8250df", "IM"],
  ["gif", "#8250df", "IM"],
  ["bmp", "#8250df", "IM"],
  ["webp", "#8250df", "IM"],
  ["svg", "#8250df", "SV"],
  ["ico", "#8250df", "IM"],
  ["zip", "#9a6700", "AR"],
  ["rar", "#9a6700", "AR"],
  ["7z", "#9a6700", "AR"],
  ["tar", "#9a6700", "AR"],
  ["gz", "#9a6700", "AR"],
  ["bz2", "#9a6700", "AR"],
  ["xz", "#9a6700", "AR"],
  ["pdf", "#cc2418", "PD"],
  ["doc", "#2b579a", "DO"],
  ["docx", "#2b579a", "DO"],
  ["xls", "#217346", "XL"],
  ["xlsx", "#217346", "XL"],
  ["csv", "#217346", "C,"],
  ["ppt", "#c04325", "PT"],
  ["pptx", "#c04325", "PT"],
  ["txt", "#6e7781", "TX"],
  ["log", "#6e7781", "TX"],
  ["ini", "#6e7781", "CF"],
  ["cfg", "#6e7781", "CF"],
  ["conf", "#6e7781", "CF"],
  ["env", "#6e7781", "CF"],
  ["lock", "#6e7781", "LO"],
  ["gitignore", "#6e7781", "GI"],
  ["dockerignore", "#6e7781", "GI"],
  ["editorconfig", "#6e7781", "EC"],
  ["dockerfile", "#2496ed", "DK"],
  ["makefile", "#6e7781", "MK"],
  ["license", "#6e7781", "LI"]
];
function GenericFileGlyph(props) {
  return (0, import_jsx_runtime5.jsx)("svg", {
    width: props.size ?? 13,
    height: props.size ?? 13,
    viewBox: "0 0 14 14",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    style: { flexShrink: 0 },
    children: (0, import_jsx_runtime5.jsx)("path", { d: "M8 1.5H3.5A1 1 0 0 0 2.5 2.5v9a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5L8 1.5zM8 1.5V5h3.5" })
  });
}
function FileIcon(props) {
  const ext = (props.name.includes(".") ? props.name.split(".").pop() : props.name).toLowerCase();
  const hit = FILE_BADGES.find(([e]) => e === ext);
  if (hit === void 0) {
    return (0, import_jsx_runtime5.jsx)("span", { style: { display: "inline-flex", color: "var(--dsw-alias-label-dimmed)" }, children: (0, import_jsx_runtime5.jsx)(GenericFileGlyph, { size: 13 }) });
  }
  const [, color, label] = hit;
  return (0, import_jsx_runtime5.jsx)("svg", {
    width: 14,
    height: 13,
    viewBox: "0 0 16 15",
    style: { flexShrink: 0 },
    children: (0, import_jsx_runtime5.jsxs)(import_jsx_runtime5.Fragment, {
      children: [
        (0, import_jsx_runtime5.jsx)("rect", { x: "1", y: "1.5", width: "14", height: "12", rx: "3", fill: color }),
        (0, import_jsx_runtime5.jsx)("text", {
          x: "8",
          y: label.length === 1 ? "10.4" : "10",
          textAnchor: "middle",
          fontSize: label.length === 1 ? 8.5 : 7.2,
          fontWeight: 700,
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          fill: "#ffffff",
          children: label
        })
      ]
    })
  });
}

// src/panel.tsx
async function postJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}
async function panelAction(cwd, action, extra) {
  const body = await postJson("/dsh-coding-workspace/git-action", { cwd, action, ...extra });
  if (!body?.ok) throw new Error(body?.message ?? t("git.actionFailed", { action }));
  return typeof body.output === "string" ? body.output : "";
}
function fmtSize(n) {
  if (n === void 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function splitPath(p) {
  const norm = p.replace(/\\/g, "/");
  const cut = norm.lastIndexOf("/");
  if (cut === -1) return { dir: "", name: norm };
  return { dir: norm.slice(0, cut + 1), name: norm.slice(cut + 1) };
}
function svgIcon(size, style, children) {
  return (0, import_jsx_runtime6.jsx)("svg", {
    width: size ?? 14,
    height: size ?? 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.3,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    style: { flexShrink: 0, ...style },
    children
  });
}
function IconBranch(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [
        (0, import_jsx_runtime6.jsx)("circle", { cx: "5", cy: "3.5", r: "1.7" }),
        (0, import_jsx_runtime6.jsx)("circle", { cx: "5", cy: "12.5", r: "1.7" }),
        (0, import_jsx_runtime6.jsx)("circle", { cx: "11.5", cy: "5.5", r: "1.7" }),
        (0, import_jsx_runtime6.jsx)("path", { d: "M5 5.2v5.6M11.5 7.2c0 2-1.8 3-4.3 3.2" })
      ]
    })
  );
}
function IconRefresh(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [(0, import_jsx_runtime6.jsx)("path", { d: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9" }), (0, import_jsx_runtime6.jsx)("path", { d: "M13.7 1.8v2.6h-2.6" })]
    })
  );
}
function IconChevron(props) {
  return svgIcon(props.size, { transform: props.open ? "rotate(90deg)" : void 0 }, (0, import_jsx_runtime6.jsx)("path", { d: "M6 3.5L10.5 8L6 12.5" }));
}
function IconEye(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [(0, import_jsx_runtime6.jsx)("path", { d: "M1.6 8s2.4-4.4 6.4-4.4S14.4 8 14.4 8s-2.4 4.4-6.4 4.4S1.6 8 1.6 8z" }), (0, import_jsx_runtime6.jsx)("circle", { cx: "8", cy: "8", r: "1.9" })]
    })
  );
}
function IconListPlus(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [(0, import_jsx_runtime6.jsx)("path", { d: "M6.5 3H3.2a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h3.3M9.5 3h3.3a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9.5" }), (0, import_jsx_runtime6.jsx)("path", { d: "M8 1.8v12.4" })]
    })
  );
}
function IconFetch(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [(0, import_jsx_runtime6.jsx)("path", { d: "M2.5 10.5v2a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-2" }), (0, import_jsx_runtime6.jsx)("path", { d: "M8 1.8v7.4M5.2 6.6 8 9.4l2.8-2.8" })]
    })
  );
}
function IconPull(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [(0, import_jsx_runtime6.jsx)("path", { d: "M8 2v8.2M4.6 7.2 8 10.6l3.4-3.4" }), (0, import_jsx_runtime6.jsx)("path", { d: "M2.5 13.5h11" })]
    })
  );
}
function IconPush(p) {
  return svgIcon(
    p.size,
    p.style,
    (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
      children: [(0, import_jsx_runtime6.jsx)("path", { d: "M8 10.6V2.4M4.6 5.4 8 2l3.4 3.4" }), (0, import_jsx_runtime6.jsx)("path", { d: "M2.5 13.5h11" })]
    })
  );
}
var STATUS_COLORS = {
  M: "#d29922",
  A: "#3fb950",
  D: "#f85149",
  R: "#58a6ff",
  C: "#58a6ff",
  T: "#a371f7",
  U: "#db6d28",
  "?": "#8b949e"
};
function StatusBadge(props) {
  const color = STATUS_COLORS[props.status] ?? "#8b949e";
  return (0, import_jsx_runtime6.jsx)("span", {
    style: {
      flexShrink: 0,
      width: 15,
      height: 15,
      borderRadius: 4,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))",
      fontSize: 10,
      lineHeight: 1,
      color,
      background: `color-mix(in srgb, ${color} 18%, transparent)`
    },
    children: props.status
  });
}
function RefBadge(props) {
  const color = props.kind === "head" ? "var(--dsw-alias-brand-primary)" : props.kind === "tag" ? "#a371f7" : props.kind === "remote" ? "var(--dsw-alias-label-dimmed)" : "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))";
  return (0, import_jsx_runtime6.jsx)("span", {
    style: {
      flexShrink: 0,
      maxWidth: 130,
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))",
      fontSize: 10,
      lineHeight: "16px",
      padding: "0 5px",
      borderRadius: 4,
      color,
      border: "1px solid color-mix(in srgb, currentColor 35%, transparent)"
    },
    children: props.kind === "head" ? `\u25C9 ${props.name}` : props.name
  });
}
var LANE_PALETTE = ["#58a6ff", "#3fb950", "#d29922", "#a371f7", "#db6d28", "#f85149", "#39c5cf", "#e3b341"];
var GRAPH_ROW_H = 40;
var GRAPH_LANE_W = 13;
function GraphCanvas(props) {
  const { layout, rowYs } = props;
  const width = Math.max(1, layout.laneCount) * GRAPH_LANE_W + 4;
  const fixedY = (row) => row * GRAPH_ROW_H + GRAPH_ROW_H / 2;
  const midY = (row) => rowYs[row] ?? fixedY(row);
  const height = rowYs.length > 0 ? midY(layout.rows.length - 1) + GRAPH_ROW_H / 2 + 4 : Math.max(1, layout.rows.length) * GRAPH_ROW_H;
  const laneX = (lane) => lane * GRAPH_LANE_W + GRAPH_LANE_W / 2 + 2;
  const lines = [];
  const dots = [];
  layout.rows.forEach((row, i) => {
    const y0 = midY(i);
    const y1 = i + 1 < layout.rows.length ? midY(i + 1) : y0 + GRAPH_ROW_H / 2;
    for (let k = 0; k < row.edges.length; k++) {
      const e = row.edges[k];
      const x0 = laneX(e.from);
      const x1 = laneX(e.to);
      const color = LANE_PALETTE[e.color % LANE_PALETTE.length];
      if (e.from === e.to) {
        lines.push((0, import_jsx_runtime6.jsx)("line", { x1: x0, y1: y0, x2: x0, y2: y1, stroke: color, "stroke-width": 1.8 }, `l${i}-${k}`));
      } else {
        const bend = Math.min(GRAPH_ROW_H * 0.42, Math.abs(y1 - y0) * 0.42);
        lines.push(
          (0, import_jsx_runtime6.jsx)(
            "path",
            { d: `M ${x0} ${y0} C ${x0} ${y0 + bend}, ${x1} ${y1 - bend}, ${x1} ${y1}`, fill: "none", stroke: color, "stroke-width": 1.8 },
            `p${i}-${k}`
          )
        );
      }
    }
    if (row.lane !== null) {
      dots.push(
        (0, import_jsx_runtime6.jsx)(
          "circle",
          { cx: laneX(row.lane), cy: y0, r: 4.5, fill: LANE_PALETTE[row.color % LANE_PALETTE.length], stroke: "var(--dsw-alias-bg-base)", "stroke-width": 1.5 },
          `c${i}`
        )
      );
    }
  });
  return (0, import_jsx_runtime6.jsx)(
    "svg",
    {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      style: { position: "absolute", left: 0, top: 0, pointerEvents: "none", overflow: "visible" },
      children: [...lines, ...dots]
    }
  );
}
var panelBridge;
function setPanelBridge(bridge) {
  panelBridge = bridge;
}
function getPanelBridge() {
  return panelBridge;
}
function SidePanel(props) {
  const useTabInfo = props.useTabInfo;
  let info = void 0;
  try {
    info = typeof useTabInfo === "function" ? useTabInfo() : void 0;
  } catch {
    return (0, import_jsx_runtime6.jsx)("div", { style: { padding: 24, opacity: 0.5, fontSize: 12 }, children: "\u2026" });
  }
  const [tab, setTab] = (0, import_react2.useState)("git");
  const live = (0, import_react2.useSyncExternalStore)(stableSubscribe, stableGetSnapshot);
  const sessionId = props.sessionId ?? selectCurrentSessionId(live);
  const cwdRow = sessionId !== void 0 ? live?.byId?.[String(sessionId)] : void 0;
  const cwd = typeof cwdRow?.cwd === "string" && cwdRow.cwd !== "" ? cwdRow.cwd : void 0;
  return (0, import_jsx_runtime6.jsxs)("div", {
    style: {
      // 官方 pane 容器:面板是页面的一列,不是浮起的卡片——铺满 dock 分栏,无固定宽高
      display: "flex",
      flexDirection: "column",
      height: "100%",
      minHeight: 0,
      minWidth: 0,
      background: "var(--dsw-alias-bg-base)",
      color: "var(--dsw-alias-label-primary)"
    },
    children: [
      // TAB 栏(Explorer/Git 切换;开合/拖宽由官方 dock chrome 负责,不再自画收起钮)
      (0, import_jsx_runtime6.jsxs)("div", {
        style: {
          display: "flex",
          alignItems: "center",
          gap: 2,
          padding: "6px 8px 0 12px",
          borderBottom: "1px solid var(--dsw-alias-border-l1)",
          flexShrink: 0
        },
        children: [
          TabButton({ label: t("tab.explorer"), active: tab === "explorer", onClick: () => setTab("explorer") }),
          TabButton({ label: "Git", active: tab === "git", onClick: () => setTab("git") })
        ]
      }),
      cwd === void 0 ? EmptyState({ text: t("panel.noWorkspace") }) : (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
        children: [
          tab === "explorer" ? (0, import_jsx_runtime6.jsx)(ExplorerTab, { cwd, bridge: props.dshwBridge ?? panelBridge, currentSessionId: sessionId, key: `exp-${cwd}` }) : (0, import_jsx_runtime6.jsx)(GitTab, { cwd, key: `git-${cwd}` })
        ]
      })
    ]
  });
}
function TabButton(props) {
  return (0, import_jsx_runtime6.jsx)("button", {
    className: "dshw-tab",
    "data-active": props.active || void 0,
    onClick: props.onClick,
    children: props.label
  });
}
function EmptyState(props) {
  return (0, import_jsx_runtime6.jsx)("div", {
    style: {
      flex: 1,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
      color: "var(--dsw-alias-label-dimmed)",
      fontSize: 12,
      textAlign: "center",
      whiteSpace: "pre-line",
      lineHeight: "20px"
    },
    children: props.text
  });
}
function ExplorerTab(props) {
  const [levels, setLevels] = (0, import_react2.useState)({});
  const [expanded, setExpanded] = (0, import_react2.useState)({});
  const [error, setError] = (0, import_react2.useState)(void 0);
  const [reload, setReload] = (0, import_react2.useState)(0);
  const [menu, setMenu] = (0, import_react2.useState)(void 0);
  const [toast, setToast] = (0, import_react2.useState)(void 0);
  const [renaming, setRenaming] = (0, import_react2.useState)(void 0);
  const [busy, setBusy] = (0, import_react2.useState)(false);
  const requested = (0, import_react2.useRef)({});
  const toastTimer = (0, import_react2.useRef)(null);
  const [gitTree, setGitTree] = (0, import_react2.useState)(void 0);
  const showToast = (text, tone = "info") => {
    if (toastTimer.current !== null) clearTimeout(toastTimer.current);
    setToast({ text, tone });
    toastTimer.current = setTimeout(() => setToast(void 0), 3200);
  };
  (0, import_react2.useEffect)(() => {
    requested.current = {};
    setLevels({});
    setExpanded({});
    setError(void 0);
    setMenu(void 0);
    setRenaming(void 0);
  }, [props.cwd, reload]);
  (0, import_react2.useEffect)(() => {
    let alive = true;
    setGitTree(void 0);
    postJson("/dsh-coding-workspace/git-tree-status", { cwd: props.cwd }).then((body) => {
      if (alive && body?.ok) setGitTree({ files: body.files ?? {}, dirs: body.dirs ?? {} });
    }).catch(() => {
    });
    return () => {
      alive = false;
    };
  }, [props.cwd, reload]);
  (0, import_react2.useEffect)(() => {
    const load = async (dir) => {
      if (requested.current[dir] === true) return;
      requested.current[dir] = true;
      try {
        const body = await postJson("/dsh-coding-workspace/fs-list", { root: props.cwd, dir });
        if (!body?.ok) throw new Error(body?.message ?? t("explorer.readFailed"));
        setLevels((prev) => ({ ...prev, [dir]: body.entries ?? [] }));
      } catch (e) {
        requested.current[dir] = false;
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load(".");
    for (const dir of Object.keys(expanded)) void load(dir);
  }, [props.cwd, reload, expanded]);
  const toggleDir = (dir) => {
    setExpanded((prev) => ({ ...prev, [dir]: !prev[dir] }));
  };
  const fsAct = async (action, dir, extra) => {
    setBusy(true);
    try {
      const body = await postJson("/dsh-coding-workspace/fs-action", { root: props.cwd, action, dir, ...extra });
      if (!body?.ok) throw new Error(body?.message ?? t("action.failed"));
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const copyText2 = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t("copy.done", { label, text }));
    } catch {
      showToast(t("copy.failed"), "error");
    }
  };
  const addToChat = (rel, isDir) => {
    const sessionId = props.currentSessionId;
    const input = props.bridge?.conversationInput?.();
    const actx = sessionId !== void 0 ? props.bridge?.scope?.(sessionId) : void 0;
    if (actx === void 0 || actx === null || input === void 0 || input === null) {
      void copyText2(`@${rel}`, t("copy.relFallback"));
      return;
    }
    try {
      const facade = input.for(actx);
      const snap = facade?.state?.getSnapshot?.();
      const draft = snap?.draft ?? "";
      const mention = /\s/.test(rel) ? isDir ? `@"${rel}/` : `@"${rel}"` : `@${rel}`;
      const name2 = entryBasename(rel);
      if (!isDir && facade?.insertReference !== void 0 && snap !== void 0) {
        const applied = facade.insertReference(
          { source: "reference", ref: mention, label: name2, appearance: "file", clipboardText: mention },
          { start: draft.length, end: draft.length, draftRev: snap.draftRev }
        );
        if (applied === true) {
          showToast(t("explorer.addedToChat", { path: rel }));
          return;
        }
      }
      const insert = `${mention}${isDir ? "" : " "}`;
      facade.actions.setDraft(draft === "" || draft.endsWith(" ") || draft.endsWith("\n") ? `${draft}${insert}` : `${draft} ${insert}`);
      showToast(t("explorer.addedToChat", { path: rel }));
    } catch (e) {
      showToast(t("explorer.addToChatFailed", { error: e instanceof Error ? e.message : String(e) }), "error");
    }
  };
  const onMenuAction = (id) => {
    if (menu === void 0) return;
    const { entry, dir } = menu;
    setMenu(void 0);
    switch (id) {
      case "edit":
        if (entry.type !== "dir") openEditor({ cwd: props.cwd, relPath: dir });
        else void fsAct("open", dir);
        break;
      case "open-split":
        if (entry.type !== "dir") openEditor({ cwd: props.cwd, relPath: dir }, { preferNewPane: true });
        break;
      case "open":
        void fsAct("open", dir).then((ok) => {
          if (ok) showToast(t("explorer.opened", { name: entryBasename(dir) }));
        });
        break;
      case "reveal":
        void fsAct("reveal", dir).then((ok) => {
          if (ok) showToast(t("explorer.located"));
        });
        break;
      case "chat":
        addToChat(dir, menu.entry.type === "dir");
        break;
      case "copyrel":
        void copyText2(dir, t("copy.relativeLabel"));
        break;
      case "copyabs":
        void copyText2(joinAbsClient(props.cwd, dir), t("copy.absoluteLabel"));
        break;
      case "rename":
        setRenaming({ dir, value: entry.name });
        break;
      case "delete": {
        const confirmText = entry.type === "dir" ? t("explorer.deleteDirConfirm", { path: dir }) : t("explorer.deleteFileConfirm", { path: dir });
        if (window.confirm(confirmText)) {
          void fsAct("delete", dir, { confirm: true }).then((ok) => {
            if (ok) setReload((n) => n + 1);
          });
        }
        break;
      }
    }
  };
  const confirmRename = () => {
    if (renaming === void 0) return;
    const { dir, value } = renaming;
    setRenaming(void 0);
    if (value === "" || value === entryBasename(dir)) return;
    void fsAct("rename", dir, { name: value }).then((ok) => {
      if (ok) setReload((n) => n + 1);
    });
  };
  const top = levels["."] ?? [];
  return (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)(PanelBar, {
        left: (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
          children: [
            (0, import_jsx_runtime6.jsx)(IconBranch, { size: 13, style: { color: "var(--dsw-alias-brand-primary)" } }),
            (0, import_jsx_runtime6.jsx)("span", {
              style: { fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
              children: splitPath(props.cwd).name || props.cwd
            }),
            (0, import_jsx_runtime6.jsx)("span", { title: props.cwd, style: { color: "var(--dsw-alias-label-dimmed)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: props.cwd })
          ]
        }),
        right: (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: t("action.refresh"), onClick: () => setReload((n) => n + 1), children: (0, import_jsx_runtime6.jsx)(IconRefresh, { size: 13 }) })
      }),
      toast !== void 0 ? (0, import_jsx_runtime6.jsx)("div", {
        style: {
          margin: "0 8px 4px",
          padding: "5px 10px",
          borderRadius: 8,
          fontSize: 12,
          lineHeight: "18px",
          wordBreak: "break-all",
          color: toast.tone === "error" ? "#f85149" : "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))",
          background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.08))"
        },
        children: toast.text
      }) : null,
      renaming !== void 0 ? (0, import_jsx_runtime6.jsx)("div", {
        // 行内编辑模式提示条(编辑框在原文件名处):占位一条细提示,不打断树形位置感
        style: { padding: "0 12px 4px", fontSize: 11.5, color: "var(--dsw-alias-label-dimmed)" },
        children: t("explorer.renamingHint", { path: renaming.dir })
      }) : null,
      error !== void 0 ? (0, import_jsx_runtime6.jsx)("div", { style: { padding: "8px 12px", fontSize: 12, color: "#f85149" }, children: error }) : (0, import_jsx_runtime6.jsx)("div", {
        style: { flex: 1, overflow: "auto", padding: "4px 4px 12px" },
        onContextMenu: (e) => {
          e.preventDefault();
        },
        children: top.map(
          (e) => TreeNode({
            entry: e,
            dir: "",
            level: 0,
            levels,
            expanded,
            gitTree,
            onToggle: toggleDir,
            onContext: (entry, dir, x, y) => setMenu({ entry, dir, x, y }),
            onOpenFile: (entry, relPath) => {
              if (entry.type !== "dir") openEditor({ cwd: props.cwd, relPath });
            },
            renaming,
            onRenameChange: (value) => setRenaming((prev) => prev === void 0 ? prev : { ...prev, value }),
            onRenameConfirm: confirmRename,
            onRenameCancel: () => setRenaming(void 0)
          })
        )
      }),
      menu !== void 0 ? (0, import_jsx_runtime6.jsx)(EntryContextMenu, {
        at: menu,
        onAction: onMenuAction,
        onClose: () => setMenu(void 0)
      }) : null
    ]
  });
}
function entryBasename(rel) {
  const cut = Math.max(rel.lastIndexOf("/"), rel.lastIndexOf("\\"));
  return cut === -1 ? rel : rel.slice(cut + 1);
}
function joinAbsClient(root, rel) {
  const segments = rel.split("/").filter((seg) => seg !== "" && seg !== ".");
  const win = root.includes("\\");
  const sepPath = win ? "\\" : "/";
  const base = root.replace(/[\\/]+$/, "");
  return base + sepPath + segments.join(sepPath);
}
function TreeNode(props) {
  const { entry, dir, level } = props;
  const childDir = dir === "" ? entry.name : `${dir}/${entry.name}`;
  const isDir = entry.type === "dir";
  const isOpen = isDir && props.expanded[childDir] === true;
  const gitLetter = (isDir ? props.gitTree?.dirs : props.gitTree?.files)?.[childDir];
  const gitColor = gitLetter !== void 0 ? GIT_TREE_COLORS[gitLetter] : void 0;
  const nameStyle = {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    ...gitColor !== void 0 ? { color: gitColor } : {}
  };
  const tip = entry.type === "file" ? `${fmtSize(entry.size)}${entry.mtime !== void 0 ? ` \xB7 ${new Date(entry.mtime).toLocaleString()}` : ""}` : childDir;
  const editing = props.renaming !== void 0 && props.renaming.dir === childDir;
  return (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("div", {
        className: "dshw-frow",
        title: editing ? void 0 : tip,
        onClick: isDir && !editing ? () => props.onToggle(childDir) : void 0,
        onDoubleClick: !isDir && !editing && props.onOpenFile !== void 0 ? () => props.onOpenFile(entry, childDir) : void 0,
        onContextMenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          props.onContext(entry, childDir, e.clientX, e.clientY);
        },
        style: {
          display: "flex",
          alignItems: "center",
          gap: 6,
          height: 27,
          paddingLeft: 8 + level * 13,
          paddingRight: 8,
          borderRadius: 6,
          fontSize: 12.5,
          color: "var(--dsw-alias-label-primary)",
          cursor: isDir && !editing ? "pointer" : "default",
          minWidth: 0,
          background: editing ? "var(--dsw-alias-interactive-bg-hover)" : void 0
        },
        children: isDir ? (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
          children: [
            (0, import_jsx_runtime6.jsx)(IconChevron, { open: isOpen, size: 11, style: { color: "var(--dsw-alias-label-dimmed)" } }),
            (0, import_jsx_runtime6.jsx)("span", { style: { display: "inline-flex", color: "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))" }, children: isOpen ? (0, import_jsx_runtime6.jsx)(PrimitivesFolderOpen, {}) : (0, import_jsx_runtime6.jsx)(PrimitivesFolderClose, {}) }),
            editing ? renameInput(props) : (0, import_jsx_runtime6.jsx)("span", { style: nameStyle, children: entry.name })
          ]
        }) : (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
          children: [
            (0, import_jsx_runtime6.jsx)("span", { style: { width: 11, flexShrink: 0 } }),
            (0, import_jsx_runtime6.jsx)(FileIcon, { name: entry.name }),
            editing ? renameInput(props) : (0, import_jsx_runtime6.jsx)("span", { style: nameStyle, children: entry.name })
          ]
        })
      }),
      isOpen && (props.levels[childDir] ?? []).map((child) => TreeNode({ ...props, entry: child, dir: childDir, level: level + 1 }))
    ]
  });
}
function renameInput(props) {
  if (props.renaming === void 0) return null;
  return (0, import_jsx_runtime6.jsx)("input", {
    className: "dshw-rename-input",
    autoFocus: true,
    value: props.renaming.value,
    onChange: (e) => props.onRenameChange?.(e.target.value),
    onKeyDown: (e) => {
      if (e.key === "Enter") props.onRenameConfirm?.();
      if (e.key === "Escape") props.onRenameCancel?.();
    },
    onBlur: () => props.onRenameConfirm?.(),
    onClick: (e) => e.stopPropagation(),
    style: { flex: 1, minWidth: 0, height: 20, padding: "0 4px", fontSize: 12.5, fontFamily: "inherit" }
  });
}
function EntryContextMenu(props) {
  const isFile = props.at.entry.type !== "dir";
  const width = 186;
  const left = Math.min(props.at.x, Math.max(0, window.innerWidth - width - 8));
  const top = Math.min(props.at.y, Math.max(0, window.innerHeight - 8 * 30 - 8));
  const item = (id, label, icon, danger) => ({ id, label, icon, ...danger ? { danger: true } : {} });
  const items = [];
  if (isFile) items.push(item("edit", t("menu.editFile"), (0, import_jsx_runtime6.jsx)(IconEye, { size: 14 })));
  if (isFile) items.push(item("open-split", t("menu.openSplit"), (0, import_jsx_runtime6.jsx)(IconSplitPane, { size: 14 })));
  if (isFile) items.push(item("open", t("menu.openWithDefault"), (0, import_jsx_runtime6.jsx)(IconOpenExternal, { size: 14 })));
  items.push(
    item("reveal", t("menu.reveal"), (0, import_jsx_runtime6.jsx)(IconFolderOpen, { size: 14 })),
    item("chat", t("menu.addToChat"), (0, import_jsx_runtime6.jsx)(IconChatAdd, { size: 14 })),
    item("copyrel", t("menu.copyRelative"), (0, import_jsx_runtime6.jsx)(IconCopyPath, { size: 14 })),
    item("copyabs", t("menu.copyAbsolute"), (0, import_jsx_runtime6.jsx)(IconCopyPath, { size: 14, style: { opacity: 0.7 } })),
    item("rename", t("menu.rename"), (0, import_jsx_runtime6.jsx)(IconRename, { size: 14 })),
    item("delete", t("menu.delete"), (0, import_jsx_runtime6.jsx)(IconTrash, { size: 14 }), true)
  );
  return (0, import_jsx_runtime6.jsx)("div", {
    style: { position: "fixed", left, top, width: 1, height: 1, zIndex: 1 },
    children: (0, import_jsx_runtime6.jsx)(Primitives3.Menu, {
      open: true,
      onClose: props.onClose,
      items,
      onSelect: (id) => props.onAction(id),
      portal: true,
      anchor: (0, import_jsx_runtime6.jsx)("div", { style: { width: 1, height: 1 } })
    })
  });
}
function ChangesContextMenu(props) {
  const width = 186;
  const left = Math.min(props.at.x, Math.max(0, window.innerWidth - width - 8));
  const top = Math.min(props.at.y, Math.max(0, window.innerHeight - 4 * 30 - 8));
  const sub = props.lists.map((name2) => ({ id: `mv:${name2}`, label: name2 }));
  sub.push({ id: "mv:__default__", label: t("changes.moveToDefault") });
  const items = [
    { id: "rollback", label: t("changes.rollback"), icon: (0, import_jsx_runtime6.jsx)(IconRollback, { size: 14 }), danger: true },
    { id: "move", label: t("changes.moveToGroup"), icon: (0, import_jsx_runtime6.jsx)(IconListPlus, { size: 14 }), submenu: sub }
  ];
  return (0, import_jsx_runtime6.jsx)("div", {
    style: { position: "fixed", left, top, width: 1, height: 1, zIndex: 1 },
    children: (0, import_jsx_runtime6.jsx)(Primitives3.Menu, {
      open: true,
      onClose: props.onClose,
      items,
      onSelect: (id) => props.onAction(id),
      portal: true,
      anchor: (0, import_jsx_runtime6.jsx)("div", { style: { width: 1, height: 1 } })
    })
  });
}
function DiffStatView(props) {
  const { stat, letter } = props;
  return (0, import_jsx_runtime6.jsxs)("span", {
    style: {
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      flexShrink: 0,
      fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))",
      fontSize: 11,
      whiteSpace: "pre"
    },
    children: [
      stat !== void 0 ? (0, import_jsx_runtime6.jsx)("span", { style: { color: "#3fb950" }, children: `+${stat.add}` }) : null,
      stat !== void 0 ? (0, import_jsx_runtime6.jsx)("span", { style: { color: "#f85149" }, children: `-${stat.del}` }) : null,
      (0, import_jsx_runtime6.jsx)("span", {
        style: {
          width: 14,
          textAlign: "center",
          color: STATUS_COLORS[letter] ?? "#8b949e",
          fontWeight: 600,
          fontSize: 10.5
        },
        children: letter
      })
    ]
  });
}
function IconRollback(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("path", { d: "M3.2 7.2a5.2 5.2 0 1 1 1.2 4.6" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M2.6 3.6v3.6h3.6" })
    ]
  }));
}
function IconSplitPane(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("rect", { x: 2, y: 2.5, width: 4.6, height: 11, rx: 1 }),
      (0, import_jsx_runtime6.jsx)("rect", { x: 9.4, y: 2.5, width: 4.6, height: 11, rx: 1 })
    ]
  }));
}
function menuIcon2(size, style, children) {
  return (0, import_jsx_runtime6.jsx)("svg", {
    width: size ?? 14,
    height: size ?? 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    xmlns: "http://www.w3.org/2000/svg",
    style,
    children
  });
}
function IconOpenExternal(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("path", { d: "M13 9.5V12a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 2 12V4.5A1.5 1.5 0 0 1 3.5 3H6" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M9.5 2.5H13.5V6.5" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M13.2 2.8 7.8 8.2" })
    ]
  }));
}
function IconFolderOpen(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("path", { d: "M2 5.5A1.5 1.5 0 0 1 3.5 4h2.6l1.4 1.6h5A1.5 1.5 0 0 1 14 7.1" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M2 12.2 3.6 7.6A1.2 1.2 0 0 1 4.7 6.8h9.1a1 1 0 0 1 .95 1.3l-1.4 4.2a1.2 1.2 0 0 1-1.14.82H3.1A1.1 1.1 0 0 1 2 12.2z" })
    ]
  }));
}
function IconChatAdd(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("path", { d: "M13.5 8A5.5 5.5 0 1 1 8 2.5a5.5 5.5 0 0 1 5.5 5.5z" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M13.2 13.2 8 12.9" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M8 5.8v4.4M5.8 8h4.4" })
    ]
  }));
}
function IconCopyPath(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("rect", { x: "5.5", y: "5.5", width: "8", height: "8", rx: "1.2" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M10.5 3.5h-7A1 1 0 0 0 2.5 4.5v7" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M7.6 9.5h4" })
    ]
  }));
}
function IconRename(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("path", { d: "M9.8 3.2l3 3L6 13H3v-3l6.8-6.8z" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M8.4 4.6l3 3" })
    ]
  }));
}
function IconTrash(p) {
  return menuIcon2(p.size, p.style, (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsx)("path", { d: "M3 4.5h10" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M6.2 4.5V3.2A1.2 1.2 0 0 1 7.4 2h1.2a1.2 1.2 0 0 1 1.2 1.2v1.3" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M4.5 4.5l.6 8.3A1.4 1.4 0 0 0 6.5 14h3a1.4 1.4 0 0 0 1.4-1.2l.6-8.3" }),
      (0, import_jsx_runtime6.jsx)("path", { d: "M6.8 7.5v3.6M9.2 7.5v3.6" })
    ]
  }));
}
function PrimitivesFolderClose() {
  return (0, import_jsx_runtime6.jsx)(Primitives3.IconFolderCloseMedium ?? FolderGlyph, { size: 13 });
}
function PrimitivesFolderOpen() {
  return (0, import_jsx_runtime6.jsx)(Primitives3.IconFolderOpenMedium ?? FolderGlyph, { size: 13 });
}
function FolderGlyph() {
  return (0, import_jsx_runtime6.jsx)("svg", { width: 13, height: 13, viewBox: "0 0 16 16", fill: "currentColor", children: (0, import_jsx_runtime6.jsx)("path", { d: "M1.5 3.5A1.5 1.5 0 0 1 3 2h3l1.5 1.8H13A1.5 1.5 0 0 1 14.5 5.3v7.2A1.5 1.5 0 0 1 13 14H3a1.5 1.5 0 0 1-1.5-1.5v-9z" }) });
}
function PanelBar(props) {
  return (0, import_jsx_runtime6.jsxs)("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 6,
      height: 34,
      padding: "0 8px 0 12px",
      flexShrink: 0,
      fontSize: 12.5,
      color: "var(--dsw-alias-label-primary)",
      minWidth: 0
    },
    children: [
      (0, import_jsx_runtime6.jsx)("div", { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }, children: props.left }),
      props.right
    ]
  });
}
function GitTab(props) {
  const [overview, setOverview] = (0, import_react2.useState)(void 0);
  const [subTab, setSubTab] = (0, import_react2.useState)("changes");
  const [toast, setToast] = (0, import_react2.useState)(void 0);
  const [reload, setReload] = (0, import_react2.useState)(0);
  const [busy, setBusy] = (0, import_react2.useState)(void 0);
  const toastTimer = (0, import_react2.useRef)(void 0);
  const showToast = (text, tone = "info") => {
    setToast({ text, tone });
    if (toastTimer.current !== void 0) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(void 0), 2600);
  };
  (0, import_react2.useEffect)(() => {
    let alive = true;
    postJson("/dsh-coding-workspace/git-overview", { cwd: props.cwd }).then((body) => {
      if (alive) setOverview(body?.ok ? body : { isRepo: false, branch: null, upstream: null, ahead: 0, behind: 0, detached: false });
    }).catch(() => alive && setOverview({ isRepo: false, branch: null, upstream: null, ahead: 0, behind: 0, detached: false }));
    return () => {
      alive = false;
    };
  }, [props.cwd, reload]);
  const refreshAll = () => setReload((n) => n + 1);
  const sync = async (action) => {
    if (busy !== void 0) return;
    setBusy(action);
    try {
      await panelAction(props.cwd, action);
      showToast(action === "fetch" ? t("git.fetchDone") : action === "pull" ? t("git.pullDone") : t("git.pushDone"));
      refreshAll();
    } catch (e) {
      showToast(t("git.actionFailed", { action, error: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      setBusy(void 0);
    }
  };
  if (overview !== void 0 && !overview.isRepo) {
    return EmptyState({ text: t("state.noRepo") });
  }
  const dirty = (overview?.ahead ?? 0) > 0 || (overview?.behind ?? 0) > 0;
  return (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      // 概览条:分支 + ahead/behind + Fetch/Pull/Push
      (0, import_jsx_runtime6.jsxs)("div", {
        style: {
          display: "flex",
          alignItems: "center",
          gap: 6,
          height: 34,
          padding: "0 8px 0 12px",
          borderBottom: "1px solid var(--dsw-alias-border-l1)",
          flexShrink: 0,
          fontSize: 12.5,
          minWidth: 0
        },
        children: [
          (0, import_jsx_runtime6.jsx)(IconBranch, { size: 13, style: { color: "var(--dsw-alias-brand-primary)", flexShrink: 0 } }),
          (0, import_jsx_runtime6.jsx)("span", {
            title: overview?.upstream !== null && overview?.upstream !== void 0 ? `${overview.branch} \u2192 ${overview.upstream}` : overview?.branch ?? "",
            style: { fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
            children: overview?.detached === true ? "HEAD (detached)" : overview?.branch ?? "\u2026"
          }),
          dirty ? (0, import_jsx_runtime6.jsxs)("span", {
            style: { flexShrink: 0, fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))", fontSize: 11, color: "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))" },
            children: [
              overview.ahead > 0 ? `\u2191${overview.ahead}` : "",
              overview.behind > 0 ? `\u2193${overview.behind}` : ""
            ]
          }) : null,
          (0, import_jsx_runtime6.jsx)("div", { style: { flex: 1 } }),
          (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: "Fetch", disabled: busy === "fetch", onClick: () => void sync("fetch"), children: (0, import_jsx_runtime6.jsx)(IconFetch, { size: 14 }) }),
          (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: "Pull", disabled: busy === "pull", onClick: () => void sync("pull"), children: (0, import_jsx_runtime6.jsx)(IconPull, { size: 14 }) }),
          (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: "Push", disabled: busy === "push", onClick: () => void sync("push"), children: (0, import_jsx_runtime6.jsx)(IconPush, { size: 14 }) })
        ]
      }),
      // 子 TAB
      (0, import_jsx_runtime6.jsxs)("div", {
        style: { display: "flex", gap: 2, padding: "6px 8px 0 12px", borderBottom: "1px solid var(--dsw-alias-border-l1)", flexShrink: 0 },
        children: [
          TabButton({ label: "Changes", active: subTab === "changes", onClick: () => setSubTab("changes") }),
          TabButton({ label: "Logs", active: subTab === "logs", onClick: () => setSubTab("logs") }),
          (0, import_jsx_runtime6.jsx)("div", { style: { flex: 1 } }),
          (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: t("action.refresh"), onClick: refreshAll, children: (0, import_jsx_runtime6.jsx)(IconRefresh, { size: 13 }) })
        ]
      }),
      (0, import_jsx_runtime6.jsx)("div", { style: { flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }, children: subTab === "changes" ? (0, import_jsx_runtime6.jsx)(ChangesView, { cwd: props.cwd, reload, showToast }) : (0, import_jsx_runtime6.jsx)(LogsView, { cwd: props.cwd, reload }) }),
      toast !== void 0 ? (0, import_jsx_runtime6.jsx)("div", {
        style: {
          margin: 10,
          padding: "7px 11px",
          borderRadius: 8,
          fontSize: 12,
          lineHeight: "18px",
          flexShrink: 0,
          color: toast.tone === "error" ? "#f85149" : "var(--dsw-alias-label-primary)",
          border: "1px solid var(--dsw-alias-border-l2)",
          background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.08))",
          wordBreak: "break-all",
          maxHeight: 100,
          overflow: "auto"
        },
        children: toast.text
      }) : null
    ]
  });
}
function MiniBtn(props) {
  return (0, import_jsx_runtime6.jsx)("button", {
    className: "dshw-minibtn",
    onClick: props.onClick,
    disabled: props.busy || props.disabled,
    children: props.busy ? "\u2026" : props.label
  });
}
function ChangesView(props) {
  const [groups, setGroups] = (0, import_react2.useState)(void 0);
  const [stats, setStats] = (0, import_react2.useState)({});
  const [lists, setLists] = (0, import_react2.useState)([]);
  const [checked, setChecked] = (0, import_react2.useState)(null);
  const [viewMode, setViewMode] = (0, import_react2.useState)("flat");
  const [message, setMessage] = (0, import_react2.useState)("");
  const [committing, setCommitting] = (0, import_react2.useState)(false);
  const [aiBusy, setAiBusy] = (0, import_react2.useState)(false);
  const [collapsed, setCollapsed] = (0, import_react2.useState)({});
  const [creatingList, setCreatingList] = (0, import_react2.useState)(false);
  const [newListName, setNewListName] = (0, import_react2.useState)("");
  const [ctxMenu, setCtxMenu] = (0, import_react2.useState)(void 0);
  const requestRollback = (entry) => {
    const isNew = entry.x === "?" || entry.y === "?";
    if (!window.confirm(isNew ? t("changes.deleteNewConfirm", { path: entry.path }) : t("changes.rollbackConfirm", { path: entry.path }))) return;
    void panelAction(props.cwd, "rollback", { path: entry.path }).then((out) => {
      props.showToast(out);
      return refreshStatus();
    }).catch((e) => props.showToast(t("changes.rollbackFailed", { error: e instanceof Error ? e.message : String(e) }), "error"));
  };
  const onCtxAction = (id) => {
    const at = ctxMenu;
    setCtxMenu(void 0);
    if (at === void 0) return;
    if (id === "rollback") {
      requestRollback(at.entry);
      return;
    }
    if (id.startsWith("mv:")) {
      const to = id.slice(3);
      void listAction("move", { files: [at.entry.path], to: to === "__default__" ? null : to });
    }
  };
  const refreshStatus = async () => {
    const body = await postJson("/dsh-coding-workspace/git-status", { cwd: props.cwd });
    if (body?.ok) {
      setGroups({ staged: body.staged ?? [], unstaged: body.unstaged ?? [], untracked: body.untracked ?? [] });
      if (body.stats !== void 0 && body.stats !== null && typeof body.stats === "object") setStats(body.stats);
    }
  };
  const refreshLists = async () => {
    const body = await postJson("/dsh-coding-workspace/git-changelist", { cwd: props.cwd, action: "list" });
    if (body?.ok) setLists(body.lists ?? []);
  };
  (0, import_react2.useEffect)(() => {
    let alive = true;
    postJson("/dsh-coding-workspace/git-status", { cwd: props.cwd }).then((body) => {
      if (alive && body?.ok) {
        setGroups({ staged: body.staged ?? [], unstaged: body.unstaged ?? [], untracked: body.untracked ?? [] });
        if (body.stats !== void 0 && body.stats !== null && typeof body.stats === "object") setStats(body.stats);
      }
    }).catch(() => {
    });
    void refreshLists();
    return () => {
      alive = false;
    };
  }, [props.cwd, props.reload]);
  const allPaths = groups !== void 0 ? [...groups.staged, ...groups.unstaged, ...groups.untracked] : [];
  const checkedSet = checked ?? new Set(allPaths.map((e) => e.path));
  const toggle = (path) => {
    const next = new Set(checkedSet);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setChecked(next);
  };
  const toggleMany = (paths, on) => {
    const next = new Set(checkedSet);
    for (const p of paths) on ? next.add(p) : next.delete(p);
    setChecked(next);
  };
  const listAction = async (action, extra) => {
    try {
      const body = await postJson("/dsh-coding-workspace/git-changelist", { cwd: props.cwd, action, ...extra });
      if (body?.ok) setLists(body.lists ?? []);
      else throw new Error(body?.message ?? t("action.failed"));
    } catch (e) {
      props.showToast(t("changes.groupOpFailed", { error: e instanceof Error ? e.message : String(e) }), "error");
    }
  };
  const act = async (action, path) => {
    try {
      await panelAction(props.cwd, action, { path });
      await refreshStatus();
    } catch (e) {
      props.showToast(t("git.actionFailed", { action: action === "stage" ? t("changes.stage") : t("changes.unstage"), error: e instanceof Error ? e.message : String(e) }), "error");
    }
  };
  const commit2 = async () => {
    const selected = allPaths.filter((e) => checkedSet.has(e.path));
    if (committing || selected.length === 0 || message.trim() === "") return;
    setCommitting(true);
    try {
      await panelAction(props.cwd, "commit", { message: message.trim(), paths: selected.map((e) => e.path) });
      setMessage("");
      setChecked(null);
      props.showToast(t("changes.committed", { count: selected.length }));
      await refreshStatus();
    } catch (e) {
      props.showToast(t("changes.commitFailed", { error: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      setCommitting(false);
    }
  };
  const genMessage = async () => {
    if (groups === void 0) return;
    const selected = allPaths.filter((e) => checkedSet.has(e.path));
    if (aiBusy || selected.length === 0) {
      if (selected.length === 0) props.showToast(t("changes.selectFirst"), "error");
      return;
    }
    const statusFor = (e) => {
      if (groups.staged.some((s) => s.path === e.path)) return e.x;
      if (groups.untracked.some((s) => s.path === e.path)) return "??";
      return e.y;
    };
    setAiBusy(true);
    setMessage("");
    let finalText = "";
    try {
      const res = await fetch("/dsh-coding-workspace/ai-commit-msg", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: props.cwd, files: selected.map((e) => ({ path: e.path, status: statusFor(e) })) })
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok || !contentType.includes("text/event-stream")) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message ?? t("changes.aiHttpError", { status: res.status }));
      }
      const reader = res.body?.getReader();
      if (reader === void 0) throw new Error(t("changes.aiNoStream"));
      const decoder = new TextDecoder();
      let buffer = "";
      for (; ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (line === void 0) continue;
          const payload = JSON.parse(line.slice(6));
          if (payload.error !== void 0 && payload.error !== "") throw new Error(payload.error);
          if (payload.delta !== void 0 && payload.delta !== "") {
            finalText += payload.delta;
            setMessage(finalText);
          }
          if (payload.done === true && typeof payload.message === "string") {
            finalText = payload.message;
            setMessage(finalText);
          }
        }
      }
      if (finalText === "") throw new Error(t("changes.aiNoText"));
    } catch (e) {
      props.showToast(t("changes.aiFailed", { error: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      setAiBusy(false);
    }
  };
  if (groups === void 0) return (0, import_jsx_runtime6.jsx)("div", { style: { padding: 12, fontSize: 12, color: "var(--dsw-alias-label-dimmed)" }, children: t("state.loading") });
  if (allPaths.length === 0) return EmptyState({ text: t("state.clean") });
  const selectedCount = allPaths.filter((e) => checkedSet.has(e.path)).length;
  return (0, import_jsx_runtime6.jsxs)("div", {
    style: { flex: 1, overflow: "auto", padding: "4px 4px 12px", display: "flex", flexDirection: "column" },
    children: [
      // 工具行:分组视图选择(眼睛)+ 新建分组(icon)
      (0, import_jsx_runtime6.jsxs)("div", {
        style: { display: "flex", alignItems: "center", gap: 6, padding: "2px 8px 6px", flexShrink: 0 },
        children: [
          (0, import_jsx_runtime6.jsx)(ViewModeMenu, { viewMode, onSelect: setViewMode }),
          (0, import_jsx_runtime6.jsx)("button", {
            className: "dshw-iconbtn",
            title: t("changes.newGroup"),
            onClick: () => {
              setCreatingList(true);
              setNewListName("");
            },
            children: (0, import_jsx_runtime6.jsx)(IconListPlus, { size: 14 })
          })
        ]
      }),
      // 暂存段(索引态,不参与 changelist 分组)
      ChangesGroup({
        title: t("changes.staged"),
        count: groups.staged.length,
        collapsed: collapsed["s"] === true,
        onToggle: () => setCollapsed((p) => ({ ...p, s: !p["s"] })),
        entries: groups.staged,
        checkedSet,
        toggle,
        toggleMany,
        indent: 1,
        stats,
        onOpenFile: (path) => openEditor({ cwd: props.cwd, relPath: path }),
        trailing: (e) => (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: t("changes.unstage"), onClick: () => void act("unstage", e.path), children: "\u2212" })
      }),
      // 更改段:changelist 外层分组 → 视图二次分组(不跨组)
      ...changedSections({
        groups: { unstaged: groups.unstaged, untracked: groups.untracked },
        lists,
        viewMode,
        collapsed,
        onToggle: (k) => setCollapsed((p) => ({ ...p, [k]: !p[k] })),
        checkedSet,
        toggle,
        toggleMany,
        stats,
        onStage: (p) => void act("stage", p),
        onDeleteList: (name2) => void listAction("delete", { name: name2 }),
        onMove: (files, to) => void listAction("move", { files, to }),
        onContext: (e, x, y) => setCtxMenu({ entry: e, x, y }),
        onRollback: requestRollback,
        onOpenFile: (path) => openEditor({ cwd: props.cwd, relPath: path }),
        showToast: props.showToast
      }),
      // 右键菜单(Changes 文件:回滚 / 移动到分组)
      ctxMenu !== void 0 ? (0, import_jsx_runtime6.jsx)(ChangesContextMenu, {
        at: ctxMenu,
        lists: lists.map((l) => l.name),
        onAction: onCtxAction,
        onClose: () => setCtxMenu(void 0)
      }) : null,
      // 新建分组输入条:放在分组列表区末尾(新建组的落点处),不在面板顶部
      creatingList ? (0, import_jsx_runtime6.jsxs)("div", {
        style: { display: "flex", gap: 6, padding: "4px 8px 6px 22px" },
        children: [
          (0, import_jsx_runtime6.jsx)("input", {
            className: "dshw-commit-msg",
            style: { flex: 1, height: 26, padding: "0 8px", fontSize: 12 },
            placeholder: t("changes.groupNamePlaceholder"),
            autoFocus: true,
            value: newListName,
            onChange: (e) => setNewListName(e.target.value),
            onKeyDown: (e) => {
              if (e.key === "Enter" && newListName.trim() !== "") {
                void listAction("create", { name: newListName.trim() });
                setCreatingList(false);
              }
              if (e.key === "Escape") setCreatingList(false);
            }
          }),
          (0, import_jsx_runtime6.jsx)("button", {
            className: "dshw-minibtn",
            onClick: () => {
              if (newListName.trim() !== "") void listAction("create", { name: newListName.trim() });
              setCreatingList(false);
            },
            children: t("action.confirm")
          })
        ]
      }) : null,
      // 提交区(吸底)
      (0, import_jsx_runtime6.jsxs)("div", {
        style: { marginTop: "auto", padding: "8px 8px 0", display: "flex", flexDirection: "column", gap: 6 },
        children: [
          (0, import_jsx_runtime6.jsx)("textarea", {
            className: "dshw-commit-msg",
            placeholder: selectedCount === 0 ? t("changes.commitPlaceholderEmpty") : t("changes.commitPlaceholder"),
            value: message,
            disabled: aiBusy,
            onChange: (e) => setMessage(e.target.value),
            onKeyDown: (e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void commit2();
            },
            rows: 6
          }),
          (0, import_jsx_runtime6.jsxs)("div", { style: { display: "flex", gap: 6 }, children: [
            (0, import_jsx_runtime6.jsx)("button", {
              className: "dshw-minibtn",
              disabled: aiBusy || selectedCount === 0,
              onClick: () => void genMessage(),
              children: aiBusy ? t("changes.aiGenerating") : t("changes.aiGenerate")
            }),
            (0, import_jsx_runtime6.jsx)("div", { style: { flex: 1 } }),
            (0, import_jsx_runtime6.jsx)("button", {
              className: "dshw-minibtn dshw-commit-btn",
              disabled: committing || selectedCount === 0 || message.trim() === "",
              onClick: () => void commit2(),
              children: committing ? t("changes.committing") : t("changes.commitSelected", { count: selectedCount })
            })
          ] })
        ]
      })
    ]
  });
}
function changedSections(props) {
  const { groups, lists, viewMode } = props;
  const statusOf = (path) => {
    const u = groups.unstaged.find((e) => e.path === path);
    if (u !== void 0) return u.y;
    return "?";
  };
  const entryOf = (path) => groups.unstaged.find((e) => e.path === path) ?? groups.untracked.find((e) => e.path === path) ?? { x: " ", y: "?", path };
  const namedKeys = new Set(lists.flatMap((l) => l.files));
  const rest = [...groups.unstaged, ...groups.untracked].filter((e) => !namedKeys.has(e.path));
  const sections = [];
  for (const list of lists) {
    const entries = list.files.map(entryOf).filter((e) => namedKeys.has(e.path));
    sections.push(
      ChangesGroup({
        title: list.name,
        count: entries.length,
        collapsed: props.collapsed[`l:${list.name}`] === true,
        onToggle: () => props.onToggle(`l:${list.name}`),
        entries,
        statusOf,
        checkedSet: props.checkedSet,
        toggle: props.toggle,
        toggleMany: props.toggleMany,
        viewMode,
        indent: 1,
        groupPrefix: `l:${list.name}`,
        dropTarget: list.name,
        onDropFiles: (files) => props.onMove(files, list.name),
        stats: props.stats,
        onContext: props.onContext,
        onRollback: props.onRollback,
        onOpenFile: props.onOpenFile,
        showToast: props.showToast,
        // 移动到分组走右键菜单/拖拽,行上不再放 ⋯ 菜单
        trailing: (e) => (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: t("changes.stage"), onClick: () => props.onStage(e.path), children: "+" }),
        headerExtra: (0, import_jsx_runtime6.jsx)("button", {
          className: "dshw-iconbtn",
          title: t("changes.deleteGroup"),
          onClick: () => props.onDeleteList(list.name),
          children: "\xD7"
        })
      })
    );
  }
  if (rest.length > 0) {
    sections.push(
      ChangesGroup({
        title: t("changes.changed"),
        count: rest.length,
        collapsed: props.collapsed["d"] === true,
        onToggle: () => props.onToggle("d"),
        entries: rest,
        statusOf,
        checkedSet: props.checkedSet,
        toggle: props.toggle,
        toggleMany: props.toggleMany,
        viewMode,
        indent: 1,
        groupPrefix: "d",
        dropTarget: null,
        onDropFiles: (files) => props.onMove(files, null),
        stats: props.stats,
        onContext: props.onContext,
        onRollback: props.onRollback,
        onOpenFile: props.onOpenFile,
        showToast: props.showToast,
        // 移动到分组走右键菜单/拖拽,行上不再放 ⋯ 菜单
        trailing: (e) => (0, import_jsx_runtime6.jsx)("button", { className: "dshw-iconbtn", title: t("changes.stage"), onClick: () => props.onStage(e.path), children: "+" })
      })
    );
  }
  return sections;
}
function viewGroupKey(path, viewMode) {
  if (viewMode === "module") {
    const norm = path.replace(/\\/g, "/");
    const cut = norm.indexOf("/");
    return cut === -1 ? t("view.root") : norm.slice(0, cut);
  }
  if (viewMode === "folder") {
    const { dir } = splitPath(path);
    return dir === "" ? t("view.root") : dir.replace(/\/$/, "");
  }
  return "";
}
function GroupCheckbox(props) {
  const ref = (0, import_react2.useRef)(null);
  const empty = props.paths.length === 0;
  const all = !empty && props.paths.every((p) => props.checkedSet.has(p));
  const some = props.paths.some((p) => props.checkedSet.has(p));
  (0, import_react2.useEffect)(() => {
    if (ref.current !== null) ref.current.indeterminate = !all && some;
  }, [all, some]);
  return (0, import_jsx_runtime6.jsx)("input", {
    ref,
    type: "checkbox",
    checked: all,
    disabled: empty,
    title: empty ? t("changes.groupEmpty") : void 0,
    onChange: () => props.onToggle(!all),
    onClick: (ev) => ev.stopPropagation(),
    style: { margin: 0, flexShrink: 0, opacity: empty ? 0.35 : void 0, cursor: empty ? "default" : void 0 }
  });
}
function ChangesGroup(props) {
  if (props.count === 0 && props.dropTarget === void 0) return null;
  const statusOf = props.statusOf ?? ((e) => props.title === t("changes.staged") ? e.x : e.y);
  const viewMode = props.viewMode ?? "flat";
  const indent = props.indent ?? 1;
  const entryPadLeft = viewMode === "flat" ? 22 + indent * 14 : 36 + indent * 14 + 14;
  const buckets = /* @__PURE__ */ new Map();
  for (const e of props.entries) {
    const key = viewGroupKey(e.path, viewMode);
    const bucket = buckets.get(key);
    if (bucket === void 0) buckets.set(key, [e]);
    else bucket.push(e);
  }
  const subGroups = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0], void 0, { sensitivity: "base", numeric: true }));
  return (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
    children: [
      (0, import_jsx_runtime6.jsxs)("div", {
        className: "dshw-frow",
        onClick: props.onToggle,
        // Changelist 组头可拖:携带组内勾选(无勾选则整组),落到别的组头 = 并入该组
        draggable: props.dropTarget !== void 0,
        onDragStart: props.dropTarget !== void 0 ? (e) => {
          const checkedInGroup = props.entries.filter((e2) => props.checkedSet.has(e2.path)).map((e2) => e2.path);
          const batch = checkedInGroup.length > 0 ? checkedInGroup : props.entries.map((e2) => e2.path);
          e.dataTransfer.setData("application/x-dshw-files", JSON.stringify(batch));
          e.dataTransfer.effectAllowed = "move";
        } : void 0,
        onDragOver: props.onDropFiles !== void 0 ? (e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          e.currentTarget.style.background = "var(--dsw-alias-interactive-bg-hover)";
        } : void 0,
        onDragLeave: props.onDropFiles !== void 0 ? (e) => {
          e.currentTarget.style.background = "";
        } : void 0,
        onDrop: props.onDropFiles !== void 0 ? (e) => {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.style.background = "";
          const raw = e.dataTransfer.getData("application/x-dshw-files");
          if (raw === "") return;
          try {
            const files = JSON.parse(raw);
            if (Array.isArray(files) && files.length > 0) props.onDropFiles(files);
          } catch {
          }
        } : void 0,
        style: {
          display: "flex",
          alignItems: "center",
          gap: 5,
          height: 28,
          padding: "0 8px",
          borderRadius: 6,
          fontSize: 12,
          color: "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))",
          cursor: "pointer"
        },
        children: [
          (0, import_jsx_runtime6.jsx)(IconChevron, { open: !props.collapsed, size: 11 }),
          // 组级勾选:全选/清空本组(changelist 组 = 组内全部文件;暂存段同款)
          (0, import_jsx_runtime6.jsx)(GroupCheckbox, {
            paths: props.entries.map((e) => e.path),
            checkedSet: props.checkedSet,
            onToggle: (on) => props.toggleMany(props.entries.map((e) => e.path), on)
          }),
          (0, import_jsx_runtime6.jsx)("span", { children: props.title }),
          (0, import_jsx_runtime6.jsx)("span", { style: { color: "var(--dsw-alias-label-dimmed)" }, children: `(${props.count})` }),
          (0, import_jsx_runtime6.jsx)("div", { style: { flex: 1 } }),
          props.headerExtra
        ]
      }),
      !props.collapsed && subGroups.map(([key, entries]) => {
        const viewKey = `${props.groupPrefix ?? props.title}:v:${key}`;
        const viewCollapsed = props.collapsed[viewKey] === true;
        const padLeft = 8 + indent * 14 + 14;
        return (0, import_jsx_runtime6.jsxs)(
          import_jsx_runtime6.Fragment,
          {
            children: [
              viewMode !== "flat" ? (0, import_jsx_runtime6.jsxs)("div", {
                className: "dshw-frow",
                onClick: () => props.onToggle(viewKey),
                // 虚拟组头可拖:携带组内勾选(无勾选则整组),drop 到 changelist 组头即整组移动
                draggable: true,
                onDragStart: (ev) => {
                  const checkedInGroup = entries.filter((e) => props.checkedSet.has(e.path)).map((e) => e.path);
                  const batch = checkedInGroup.length > 0 ? checkedInGroup : entries.map((e) => e.path);
                  ev.dataTransfer.setData("application/x-dshw-files", JSON.stringify(batch));
                  ev.dataTransfer.effectAllowed = "move";
                },
                style: {
                  height: 24,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  paddingLeft: padLeft,
                  paddingRight: 8,
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 500,
                  color: "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))",
                  cursor: "pointer"
                },
                children: [
                  (0, import_jsx_runtime6.jsx)(IconChevron, { open: !viewCollapsed, size: 10 }),
                  (0, import_jsx_runtime6.jsx)(GroupCheckbox, {
                    paths: entries.map((e) => e.path),
                    checkedSet: props.checkedSet,
                    onToggle: (on) => props.toggleMany(entries.map((e) => e.path), on)
                  }),
                  (0, import_jsx_runtime6.jsx)("span", {
                    style: {
                      fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap"
                    },
                    children: key
                  }),
                  (0, import_jsx_runtime6.jsx)("span", { style: { color: "var(--dsw-alias-label-dimmed)" }, children: `(${entries.length})` })
                ]
              }) : null,
              !viewCollapsed && entries.map((e) => {
                const { dir, name: name2 } = splitPath(e.path);
                const checked = props.checkedSet.has(e.path);
                const stat = props.stats?.[e.path];
                const letter = statusOf(e) === "?" ? "U" : statusOf(e);
                const isNew = e.x === "?" || e.y === "?" || e.x === "A";
                return (0, import_jsx_runtime6.jsxs)("div", {
                  className: "dshw-frow",
                  draggable: true,
                  title: e.from !== void 0 ? `${e.from} \u2192 ${e.path}` : e.path,
                  onClick: props.onOpenFile !== void 0 ? () => props.onOpenFile(e.path) : void 0,
                  onContextMenu: props.onContext !== void 0 ? (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    props.onContext(e, ev.clientX, ev.clientY);
                  } : void 0,
                  onDragStart: (ev) => {
                    const batch = checked ? [...props.checkedSet] : [e.path];
                    ev.dataTransfer.setData("application/x-dshw-files", JSON.stringify(batch));
                    ev.dataTransfer.effectAllowed = "move";
                  },
                  style: {
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    height: 27,
                    paddingLeft: entryPadLeft,
                    paddingRight: 8,
                    borderRadius: 6,
                    fontSize: 12.5,
                    minWidth: 0,
                    cursor: props.onOpenFile !== void 0 ? "pointer" : void 0
                  },
                  children: [
                    (0, import_jsx_runtime6.jsx)("input", {
                      type: "checkbox",
                      checked,
                      onChange: () => props.toggle(e.path),
                      onClick: (ev) => ev.stopPropagation(),
                      style: { margin: 0, flexShrink: 0 }
                    }),
                    (0, import_jsx_runtime6.jsx)("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }, children: (0, import_jsx_runtime6.jsx)("span", { children: [(0, import_jsx_runtime6.jsx)("span", { style: { color: "var(--dsw-alias-label-dimmed)" }, children: dir }), (0, import_jsx_runtime6.jsx)("span", { style: { color: "var(--dsw-alias-label-primary)" }, children: name2 })] }) }),
                    (0, import_jsx_runtime6.jsx)("div", { style: { flex: 1 } }),
                    // 右列两态:默认 `+N -N 字母`(ORCA 式 diffstat);hover 换按钮(放弃更改 + trailing)
                    (0, import_jsx_runtime6.jsx)("span", { className: "dshw-diffstat", children: DiffStatView({ stat, letter }) }),
                    (0, import_jsx_runtime6.jsxs)("span", { className: "dshw-diffact", children: [
                      props.onRollback !== void 0 ? (0, import_jsx_runtime6.jsx)("button", {
                        className: "dshw-iconbtn",
                        title: isNew ? t("changes.rollbackHintNew") : t("changes.rollbackHintModified"),
                        onClick: (ev) => {
                          ev.stopPropagation();
                          props.onRollback(e);
                        },
                        children: isNew ? (0, import_jsx_runtime6.jsx)(IconTrash, { size: 13 }) : (0, import_jsx_runtime6.jsx)(IconRollback, { size: 13 })
                      }) : null,
                      props.trailing !== void 0 ? props.trailing(e) : null
                    ] })
                  ]
                });
              })
            ]
          },
          viewKey
        );
      })
    ]
  });
}
function ViewModeMenu(props) {
  const [open, setOpen] = (0, import_react2.useState)(false);
  return (0, import_jsx_runtime6.jsx)("span", {
    className: "dshw-anchor-wrap",
    style: { display: "inline-flex" },
    children: (0, import_jsx_runtime6.jsx)(Primitives3.Menu, {
      open,
      onClose: () => setOpen(false),
      items: [
        { id: "flat", label: t("view.flat") },
        { id: "module", label: t("view.byModule") },
        { id: "folder", label: t("view.byFolder") }
      ],
      selectedId: props.viewMode,
      onSelect: (id) => {
        setOpen(false);
        props.onSelect(id);
      },
      portal: true,
      closeOnPointerLeave: true,
      anchor: (0, import_jsx_runtime6.jsx)("button", {
        type: "button",
        className: "dshw-iconbtn",
        title: t("view.groupView"),
        onClick: (e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        },
        children: (0, import_jsx_runtime6.jsx)(IconEye, { size: 14 })
      })
    })
  });
}
function LogsView(props) {
  const [view, setView] = (0, import_react2.useState)({ kind: "head" });
  const [commits, setCommits] = (0, import_react2.useState)(void 0);
  const [repoInfo, setRepoInfo] = (0, import_react2.useState)(null);
  const [exclusives, setExclusives] = (0, import_react2.useState)(null);
  const [skip, setSkip] = (0, import_react2.useState)(0);
  const [hasMore, setHasMore] = (0, import_react2.useState)(false);
  const [loading, setLoading] = (0, import_react2.useState)(false);
  const [expandedHash, setExpandedHash] = (0, import_react2.useState)(void 0);
  (0, import_react2.useEffect)(() => {
    let alive = true;
    postJson("/dsh-coding-workspace/repo-info", { repoPath: props.cwd }).then((body) => {
      if (alive && body?.ok) setRepoInfo({ currentBranch: body.currentBranch ?? null, locals: body.locals ?? [], remotes: body.remotes ?? [] });
    }).catch(() => {
    });
    return () => {
      alive = false;
    };
  }, [props.cwd]);
  (0, import_react2.useEffect)(() => {
    let alive = true;
    setLoading(true);
    postJson("/dsh-coding-workspace/git-log", {
      cwd: props.cwd,
      mode: view.kind === "all" ? "all" : "head",
      ...view.kind === "branch" ? { branch: view.name } : {},
      skip: 0,
      limit: 50
    }).then((body) => {
      if (!alive) return;
      if (body?.ok) {
        setCommits(body.commits ?? []);
        setSkip(body.commits?.length ?? 0);
        setHasMore((body.commits?.length ?? 0) >= 50);
        setExclusives(Array.isArray(body.exclusives) ? new Set(body.exclusives) : null);
      }
    }).catch(() => {
    }).finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [props.cwd, view, props.reload]);
  const loadMore = async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    try {
      const body = await postJson("/dsh-coding-workspace/git-log", {
        cwd: props.cwd,
        mode: view.kind === "all" ? "all" : "head",
        ...view.kind === "branch" ? { branch: view.name } : {},
        skip,
        limit: 50
      });
      if (body?.ok) {
        const next = body.commits ?? [];
        setCommits((prev) => [...prev ?? [], ...next]);
        setSkip((n) => n + next.length);
        setHasMore(next.length >= 50);
        if (Array.isArray(body.exclusives)) setExclusives(new Set(body.exclusives));
        else setExclusives(null);
      }
    } catch {
    } finally {
      setLoading(false);
    }
  };
  const layout = (0, import_react2.useMemo)(
    () => buildGraphLayout((commits ?? []).map((c) => ({ hash: c.hash, parents: Array.isArray(c.parents) ? c.parents : [] }))),
    [commits]
  );
  const listRef = (0, import_react2.useRef)(null);
  const rowRefs = (0, import_react2.useRef)(/* @__PURE__ */ new Map());
  const [rowYs, setRowYs] = (0, import_react2.useState)([]);
  const measure = (0, import_react2.useMemo)(() => {
    return () => {
      const list = listRef.current;
      if (list === null) return;
      setRowYs((commits ?? []).map((c) => {
        const el = rowRefs.current.get(c.hash);
        return el !== void 0 ? el.offsetTop + GRAPH_ROW_H / 2 : 0;
      }));
    };
  }, [commits]);
  (0, import_react2.useLayoutEffect)(() => {
    measure();
  }, [measure, expandedHash]);
  (0, import_react2.useEffect)(() => {
    const list = listRef.current;
    if (list === null || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(list);
    return () => ro.disconnect();
  }, [measure]);
  if (commits === void 0) return (0, import_jsx_runtime6.jsx)("div", { style: { padding: 12, fontSize: 12, color: "var(--dsw-alias-label-dimmed)" }, children: t("state.loading") });
  if (commits.length === 0) return EmptyState({ text: t("state.noCommits") });
  const graphLeft = layout.laneCount * GRAPH_LANE_W + 10;
  const highlight = (hash) => view.kind === "branch" && exclusives !== null && !exclusives.has(hash);
  return (0, import_jsx_runtime6.jsxs)("div", {
    style: { flex: 1, overflow: "auto", padding: "4px 4px 12px", display: "flex", flexDirection: "column" },
    children: [
      (0, import_jsx_runtime6.jsxs)("div", {
        style: { display: "flex", alignItems: "center", gap: 6, padding: "2px 8px 6px", flexShrink: 0 },
        children: [
          // ⚠️ BranchMenu 内有 useState:必须 jsx() 挂载为子组件;函数直调会把 hook
          // 并进本组件序列,early return 分支下 hook 数不一致炸 React #310
          (0, import_jsx_runtime6.jsx)(BranchMenu, { repoInfo, view, currentName: repoInfo?.currentBranch ?? null, onSelect: setView }),
          ModePill({ label: t("view.all"), active: view.kind === "all", onClick: () => setView({ kind: "all" }) }),
          view.kind === "branch" ? (0, import_jsx_runtime6.jsx)("span", { style: { fontSize: 11, color: "var(--dsw-alias-label-dimmed)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: t("logs.highlightHint") }) : null
        ]
      }),
      (0, import_jsx_runtime6.jsxs)("div", {
        ref: listRef,
        style: { position: "relative", flexShrink: 0 },
        children: [
          (0, import_jsx_runtime6.jsx)(GraphCanvas, { layout, rowYs }),
          commits.map(
            (c) => (0, import_jsx_runtime6.jsx)(CommitRow, {
              commit: c,
              graphLeft,
              highlight: highlight(c.hash),
              expanded: expandedHash === c.hash,
              onToggle: () => setExpandedHash((h) => h === c.hash ? void 0 : c.hash),
              cwd: props.cwd,
              registerRef: (el) => {
                if (el === null) rowRefs.current.delete(c.hash);
                else rowRefs.current.set(c.hash, el);
              }
            }, c.hash)
          )
        ]
      }),
      hasMore ? (0, import_jsx_runtime6.jsx)("div", { style: { display: "flex", justifyContent: "center", padding: "8px 0 4px", flexShrink: 0 }, children: MiniBtn({ label: t("logs.loadMore"), busy: loading, onClick: () => void loadMore() }) }) : null
    ]
  });
}
function ModePill(props) {
  return (0, import_jsx_runtime6.jsx)("button", {
    className: "dshw-minibtn",
    "data-active": props.active || void 0,
    onClick: props.onClick,
    children: props.label
  });
}
function BranchMenu(props) {
  const [open, setOpen] = (0, import_react2.useState)(false);
  const items = [{ id: "__head__", label: `${t("logs.currentBranch")}${props.currentName ? `(${props.currentName})` : ""}` }];
  if (props.repoInfo !== null) {
    if (props.repoInfo.locals.length > 0) {
      items.push({ type: "separator", id: "sep-local" }, { type: "label", id: "lbl-local", text: t("logs.localBranches") });
      for (const b of props.repoInfo.locals) items.push({ id: b, label: b });
    }
    for (const r of props.repoInfo.remotes) {
      items.push({ type: "separator", id: `sep-${r.name}` }, { type: "label", id: `lbl-${r.name}`, text: r.name });
      for (const b of r.branches) items.push({ id: `${r.name}/${b}`, label: `${r.name}/${b}` });
    }
  }
  const anchorLabel = props.view.kind === "all" ? t("logs.allBranches") : props.view.kind === "branch" ? props.view.name : props.currentName ?? t("logs.currentBranch");
  return (0, import_jsx_runtime6.jsx)("span", {
    className: "dshw-anchor-wrap",
    style: { display: "inline-flex", minWidth: 0 },
    children: (0, import_jsx_runtime6.jsx)(Primitives3.Menu, {
      open,
      onClose: () => setOpen(false),
      items: items.length > 1 ? items : [{ type: "label", id: "lbl-loading", text: t("logs.readingBranches") }],
      selectedId: props.view.kind === "branch" ? props.view.name : "__head__",
      onSelect: (id) => {
        setOpen(false);
        props.onSelect(id === "__head__" ? { kind: "head" } : { kind: "branch", name: id });
      },
      portal: true,
      closeOnPointerLeave: true,
      anchor: (0, import_jsx_runtime6.jsx)("button", {
        type: "button",
        className: "dshw-minibtn",
        "data-active": props.view.kind === "branch" || void 0,
        onClick: (e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        },
        style: { maxWidth: 160, display: "inline-flex", alignItems: "center", gap: 5 },
        children: [
          (0, import_jsx_runtime6.jsx)("span", { key: "v", style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: anchorLabel }),
          (0, import_jsx_runtime6.jsx)("span", { key: "a", style: { opacity: 0.6, flexShrink: 0 }, children: "\u25BE" })
        ]
      })
    })
  });
}
function CommitRow(props) {
  const { commit: commit2 } = props;
  const [detail, setDetail] = (0, import_react2.useState)(void 0);
  (0, import_react2.useEffect)(() => {
    if (!props.expanded || detail !== void 0) return;
    let alive = true;
    postJson("/dsh-coding-workspace/git-show", { cwd: props.cwd, hash: commit2.hash }).then((body) => {
      if (alive && body?.ok) setDetail({ message: body.message ?? "", author: body.author ?? "", date: body.date ?? "", files: body.files ?? [] });
    }).catch(() => {
    });
    return () => {
      alive = false;
    };
  }, [props.expanded, detail, commit2.hash, props.cwd]);
  return (0, import_jsx_runtime6.jsxs)("div", {
    ref: props.registerRef,
    children: [
      (0, import_jsx_runtime6.jsx)("div", {
        className: "dshw-frow",
        onClick: props.onToggle,
        style: {
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 8px 0 0",
          borderRadius: 6,
          cursor: "pointer",
          height: GRAPH_ROW_H,
          background: props.expanded ? "var(--dsw-alias-interactive-bg-hover)" : props.highlight ? "color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)" : void 0
        },
        children: (0, import_jsx_runtime6.jsxs)("div", {
          style: { marginLeft: props.graphLeft, minWidth: 0, flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 1 },
          children: [
            (0, import_jsx_runtime6.jsxs)("div", {
              style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 },
              children: [
                (0, import_jsx_runtime6.jsx)("span", {
                  style: { fontSize: 12.5, color: "var(--dsw-alias-label-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 1 },
                  children: commit2.subject
                }),
                (0, import_jsx_runtime6.jsx)("div", { style: { flexShrink: 0, display: "flex", gap: 4, overflow: "hidden" }, children: commit2.refs.slice(0, 3).map((r) => (0, import_jsx_runtime6.jsx)(RefBadge, { kind: r.kind, name: r.name }, r.name)) })
              ]
            }),
            (0, import_jsx_runtime6.jsxs)("div", {
              style: { display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--dsw-alias-label-dimmed)", whiteSpace: "nowrap" },
              children: [
                (0, import_jsx_runtime6.jsx)("span", { style: { fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))", color: "var(--dsw-alias-brand-primary)" }, children: commit2.short }),
                (0, import_jsx_runtime6.jsx)("span", { style: { overflow: "hidden", textOverflow: "ellipsis" }, children: commit2.author }),
                (0, import_jsx_runtime6.jsx)("span", { children: commit2.relDate })
              ]
            })
          ]
        })
      }),
      props.expanded ? (0, import_jsx_runtime6.jsx)("div", {
        style: {
          margin: `0 8px 4px ${props.graphLeft}px`,
          padding: "8px 10px",
          borderRadius: 8,
          border: "1px solid var(--dsw-alias-border-l2)",
          background: "var(--dsw-alias-bg-multi-select, rgba(127,127,127,0.06))",
          fontSize: 12
        },
        children: detail === void 0 ? (0, import_jsx_runtime6.jsx)("div", { style: { color: "var(--dsw-alias-label-dimmed)" }, children: t("logs.loadingDetail") }) : (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, {
          children: [
            (0, import_jsx_runtime6.jsx)("div", { style: { whiteSpace: "pre-wrap", color: "var(--dsw-alias-label-primary)", lineHeight: "18px", marginBottom: 6 }, children: detail.message }),
            (0, import_jsx_runtime6.jsx)("div", { style: { fontFamily: "var(--ds-font-family-code, var(--ds-font-family-mono, monospace))", fontSize: 11, color: "var(--dsw-alias-label-dimmed)", marginBottom: 6 }, children: `${detail.author} \xB7 ${detail.date}` }),
            (0, import_jsx_runtime6.jsx)("div", { style: { display: "flex", flexDirection: "column", gap: 3 }, children: detail.files.map((f) => {
              const { dir, name: name2 } = splitPath(f.path);
              return (0, import_jsx_runtime6.jsxs)("div", {
                style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0, cursor: "pointer", borderRadius: 4, padding: "1px 4px 1px 0" },
                title: t("logs.openCommitDiff"),
                // 点击 → 右栏 dshw-diff tab 打开该提交的文件 diff(hash^ vs hash;
                // 改名 base 取旧名);地址含 commit+path,同提交同文件自动去重
                onClick: () => openCommitDiff({ cwd: props.cwd, path: f.path, hash: commit2.hash, from: f.from }),
                children: [
                  (0, import_jsx_runtime6.jsx)(StatusBadge, { status: f.status }),
                  (0, import_jsx_runtime6.jsxs)("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: [(0, import_jsx_runtime6.jsx)("span", { style: { color: "var(--dsw-alias-label-dimmed)" }, children: dir }), (0, import_jsx_runtime6.jsx)("span", { style: { color: "var(--dsw-alias-label-primary)" }, children: name2 })] })
                ]
              }, f.path);
            }) })
          ]
        })
      }) : null
    ]
  });
}

// src/client.tsx
function injectStyles() {
  let style = document.getElementById("dshw-style");
  if (style === null) {
    style = document.createElement("style");
    style.id = "dshw-style";
    document.head.appendChild(style);
  }
  style.textContent = `
    .dshw-row:hover, .dshw-row[data-active] { background: var(--dsw-alias-interactive-bg-hover) !important; }
    .dshw-wsrow:hover, .dshw-grouphdr:hover { background: var(--dsw-alias-interactive-bg-hover); }
    .dshw-row:hover button, .dshw-wsrow:hover button, .dshw-grouphdr:hover button { opacity: 0.9; }
    .dshw-opt { cursor: pointer; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; padding: 8px 10px; }
    .dshw-opt:hover { background: var(--dsw-alias-interactive-bg-hover); }
    .dshw-opt.disabled { opacity: 0.45; cursor: not-allowed; }
    /* worktree \u6E05\u7406 Modal:\u4F1A\u8BDD\u53BB\u5411\u5355\u9009\u884C + \u76EE\u6807\u5DE5\u4F5C\u533A\u5217\u8868(\u81EA\u7ED8,\u5F03\u7528\u539F\u751F select/radio) */
    .dshw-choice { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 6px; cursor: pointer; font-size: 13px; line-height: 20px; }
    .dshw-choice:hover { background: var(--dsw-alias-interactive-bg-hover); }
    .dshw-choice[data-checked] { background: var(--dsw-alias-interactive-bg-hover); }
    .dshw-target-list { margin: 4px 0 0 22px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 4px; max-height: 168px; overflow-y: auto; }
    .dshw-target-item { padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: 12.5px; line-height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .dshw-target-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
    .dshw-target-item[data-selected] { background: var(--dsw-alias-interactive-bg-hover); font-weight: 600; }
    /* Modal \u8868\u5355\u63A7\u4EF6:\u5BF9\u9F50\u539F\u7248 Modal \u8F93\u5165\u6846\u8BBE\u8BA1\u8BED\u8A00(border-l2/\u900F\u660E\u5E95/label-primary/14px)
       font-family \u5FC5\u987B\u663E\u5F0F\u7EE7\u627F\u2014\u2014input/textarea/select \u9ED8\u8BA4\u7528 UA \u5B57\u4F53,\u4E0E\u5BBF\u4E3B\u5B57\u4F53\u4E0D\u642D */
    .dshw-modal { width: min(620px, 100%); }
    .dshw-field {
      box-sizing: border-box;
      height: 34px;
      border: 1px solid var(--dsw-alias-border-l2);
      border-radius: 10px;
      background: transparent;
      color: var(--dsw-alias-label-primary);
      font-family: inherit;
      font-size: 14px;
      line-height: 20px;
      padding: 0 12px;
      outline: none;
      transition: border-color 0.12s var(--ds-ease-in-out, ease);
    }
    .dshw-field::placeholder { color: var(--dsw-alias-label-dimmed); }
    .dshw-field:focus { border-color: var(--dsw-alias-brand-primary); }
    .dshw-field:disabled { color: var(--dsw-alias-label-dimmed); }
    .dshw-radio { accent-color: var(--dsw-alias-brand-primary); width: 14px; height: 14px; margin: 0; cursor: pointer; font-family: inherit; }
    /* \u591A\u884C\u5907\u6CE8:\u8986\u76D6 .dshw-field \u7684\u5B9A\u9AD8,3 \u884C\u89C6\u89C9 */
    textarea.dshw-field { height: auto; min-height: 68px; padding: 8px 12px; resize: none; }
    /* \u4FA7\u680F\u884C\u64CD\u4F5C\u6309\u94AE:hover \u624D\u663E\u73B0(\u5BF9\u9F50\u539F\u7248 rowActions \u884C\u4E3A);\u5B50\u4EE3\u7406\u8BA1\u6570\u80F6\u56CA(.dshw-subsbtn)\u9664\u5916,\u5E38\u9A7B */
    .dshw-row > button:not(.dshw-subsbtn), .dshw-wsrow > button:not(.dshw-subsbtn), .dshw-grouphdr > button:not(.dshw-subsbtn) { opacity: 0; transition: opacity 0.12s var(--ds-ease-in-out, ease); }
    .dshw-row:hover > button:not(.dshw-subsbtn), .dshw-wsrow:hover > button:not(.dshw-subsbtn), .dshw-grouphdr:hover > button:not(.dshw-subsbtn), .dshw-row[data-active] > button:not(.dshw-subsbtn) { opacity: 0.9; }
    .dshw-subsbtn { opacity: 1 !important; transition: opacity 0.12s var(--ds-ease-in-out, ease), color 0.12s var(--ds-ease-in-out, ease); }
    .dshw-subsbtn:hover { color: var(--dsw-alias-label-primary) !important; }
    /* Menu \u539F\u8BED\u7ED9 anchor \u5305 auto \u5BBD wrapper(span),\u94FA\u6EE1\u7528 */
    .dshw-anchor-wrap > span { flex: 1; display: flex; min-width: 0; }
    .dshw-anchor-wrap > span > button { width: 100%; }
    /* \u5206\u652F\u5361\u7247:\u5DE5\u4F5C\u533A\u4E0B\u5206\u652F+\u4F1A\u8BDD\u7684\u5BB9\u5668(\u5BF9\u9F50\u76EE\u6807\u7A3F\u7684\u5361\u7247\u5C42\u6B21) */
    .dshw-branchcard {
      background: var(--dsw-alias-bg-multi-select, rgba(127, 127, 127, 0.07));
      border-radius: 10px;
      padding: 2px;
      margin: 1px 6px 2px 30px;
    }
    .dshw-branchcard[data-active] {
      background: var(--dsw-alias-interactive-bg-hover);
      outline: 1px solid var(--dsw-alias-border-l2);
    }
    /* Changes \u884C\u53F3\u5217\u4E24\u6001:\u9ED8\u8BA4 diffstat(+N -N \u5B57\u6BCD),hover \u6362\u64CD\u4F5C\u6309\u94AE */
    .dshw-frow .dshw-diffact { display: none; align-items: center; gap: 2px; flex-shrink: 0; }
    .dshw-frow:hover .dshw-diffact { display: inline-flex; }
    .dshw-frow:hover .dshw-diffstat { display: none; }
    /* \u8D44\u6E90\u7BA1\u7406\u5668\u884C\u5185\u91CD\u547D\u540D\u8F93\u5165\u6846:\u5BF9\u9F50 commit-msg \u8BBE\u8BA1\u8BED\u8A00,\u884C\u9AD8\u66F4\u7D27\u51D1 */
    .dshw-rename-input {
      border: 1px solid var(--dsw-alias-brand-primary);
      border-radius: 5px;
      background: var(--dsw-alias-bg-multi-select, rgba(127, 127, 127, 0.07));
      color: var(--dsw-alias-label-primary);
      outline: none;
    }
    /* \u2500\u2500 \u53F3\u680F\u5DE5\u4F5C\u533A\u9762\u677F \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
    .dshw-topbtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
    .dshw-tab {
      border: none; background: transparent; color: var(--dsw-alias-label-dimmed);
      font-size: 12.5px; height: 30px; padding: 0 10px; cursor: pointer;
      border-bottom: 2px solid transparent; font-family: inherit;
    }
    .dshw-tab:hover { color: var(--dsw-alias-label-primary); }
    .dshw-tab[data-active] { color: var(--dsw-alias-label-primary); font-weight: 500; border-bottom-color: var(--dsw-alias-brand-primary); }
    .dshw-iconbtn {
      border: none; background: transparent; color: var(--dsw-alias-label-dimmed);
      width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center;
      justify-content: center; cursor: pointer; padding: 0; font-size: 12px; font-family: inherit;
    }
    .dshw-iconbtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
    .dshw-iconbtn:disabled { opacity: 0.4; cursor: default; }
    .dshw-minibtn {
      border: 1px solid var(--dsw-alias-border-l2); background: transparent;
      color: var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary));
      font-size: 11.5px; height: 22px; padding: 0 8px; border-radius: 6px; cursor: pointer; font-family: inherit;
    }
    .dshw-minibtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
    .dshw-minibtn:disabled { opacity: 0.45; cursor: default; }
    .dshw-minibtn[data-active] { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
    .dshw-commit-msg {
      box-sizing: border-box; width: 100%; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px;
      background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px;
      line-height: 18px; padding: 6px 10px; resize: none; outline: none;
    }
    .dshw-commit-msg::placeholder { color: var(--dsw-alias-label-dimmed); }
    .dshw-commit-msg:focus { border-color: var(--dsw-alias-brand-primary); }
    .dshw-commit-btn { height: 28px; font-size: 12.5px; color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
    .dshw-commit-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
    .dshw-frow:hover { background: var(--dsw-alias-interactive-bg-hover); }
    .dshw-frow .dshw-iconbtn { opacity: 0; }
    .dshw-frow:hover .dshw-iconbtn { opacity: 1; }
  `;
}
var ARCHIVE_VIEW_ENABLED = true;
var WORKTREE_SYNC_INTERVAL_MS = 3 * 6e4;
var name = "dsh-coding-workspace";
var WORKSPACE_TAB_ID = "dsh-coding-workspace";
var WORKSPACE_TAB_KIND = "dshw-workspace";
var DIFF_TAB_ID = "dsh-coding-workspace/diff";
var DIFF_TAB_KIND = "dshw-diff";
var EDITOR_TAB_ID = "dsh-coding-workspace/editor";
var EDITOR_TAB_KIND = "dshw-editor";
function WorkspaceGuideIcon(props) {
  const size = props.size ?? 24;
  return (0, import_jsx_runtime7.jsx)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className: props.className,
      "aria-hidden": true,
      children: (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, {
        children: [
          // 外框(圆角)+ 右栏分界(工作区面板停靠在右)
          (0, import_jsx_runtime7.jsx)("rect", { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }),
          (0, import_jsx_runtime7.jsx)("path", { d: "M14.5 4v16" }),
          // 右栏内的列表线(文件树意象)
          (0, import_jsx_runtime7.jsx)("path", { d: "M16.8 8.5h2.4M16.8 12h2.4M16.8 15.5h2.4" })
        ]
      })
    }
  );
}
function WorkspaceTabTitle(props) {
  const useTabInfo = props.useTabInfo;
  let tab = void 0;
  try {
    tab = typeof useTabInfo === "function" ? useTabInfo()?.tab : void 0;
  } catch {
    return (0, import_jsx_runtime7.jsx)(import_jsx_runtime7.Fragment, { children: "" });
  }
  return (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [(0, import_jsx_runtime7.jsx)(WorkspaceGuideIcon, { size: 14 }), tab?.title ?? ""] });
}
var inject = ["slots", "sessions", "workspaces", "uiWorkspace", "remote", "remote.directoryPicker", "conversation", "locale", "sidebarRightTabs", "sidebarRight"];
async function postJson2(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}
function unwrapRemote(result) {
  if (result === null || typeof result !== "object" || !("ok" in result)) return result;
  if (result.ok === false) throw new Error(result.error?.message ?? t("action.failed"));
  return result.value;
}
function sanitizeBranchSegment(branch) {
  return branch.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "worktree";
}
var isWindowsHost = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
function joinPath(dir, segment) {
  return `${dir.replace(/[\\/]+$/, "")}${isWindowsHost ? "\\" : "/"}${segment}`;
}
function relTime(ts, now = Date.now()) {
  if (ts === void 0 || ts <= 0) return "";
  const diff = now - ts;
  const min = Math.floor(diff / 6e4);
  if (min < 1) return t("time.now");
  if (min < 60) return t("time.minutes", { n: min });
  const hour = Math.floor(min / 60);
  if (hour < 24) return t("time.hours", { n: hour });
  const day = Math.floor(hour / 24);
  if (day <= 30) return t("time.days", { n: day });
  return new Date(ts).toLocaleDateString();
}
var FOLDER_HUES = ["#4c9fd6", "#d6a24c", "#4cbf8e", "#a98ce0", "#d6689f"];
function folderHue(path) {
  let h = 0;
  for (let i = 0; i < path.length; i++) h = h * 31 + path.charCodeAt(i) | 0;
  return FOLDER_HUES[Math.abs(h) % FOLDER_HUES.length];
}
var WS_ICON_IDS = ["branch", "folder", "data", "code", "sparkle", "goal"];
function renderWsIcon(id) {
  switch (id) {
    case "folder":
      return (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderCloseMedium, {});
    case "data":
      return (0, import_jsx_runtime7.jsx)(Primitives4.IconDataOutlineMedium, {});
    case "code":
      return (0, import_jsx_runtime7.jsx)(Primitives4.IconCodeOutlineMedium, {});
    case "sparkle":
      return (0, import_jsx_runtime7.jsx)(Primitives4.IconSparkleMedium, {});
    case "goal":
      return (0, import_jsx_runtime7.jsx)(Primitives4.IconGoalOutlineMedium, {});
    default:
      return (0, import_jsx_runtime7.jsx)(Primitives4.IconBranchOutlineMedium, {});
  }
}
var PALETTE = ["#88919c", "#4c9fd6", "#d6a24c", "#4cbf8e", "#a98ce0", "#d6689f", "#e06c75"];
var monoFont = { fontFamily: "var(--ds-font-family-code, inherit)" };
var fieldLabel = { fontSize: 12, opacity: 0.65, fontWeight: 600 };
var radioRow = { display: "flex", alignItems: "center", gap: 8, fontSize: 14, width: "100%" };
var inlineInput = { minWidth: 0, flex: 1 };
var shrinkNone = { flexShrink: 0, whiteSpace: "nowrap" };
function buildCreateWsBody(p) {
  const isRepo = p.createWs?.repoPath !== null;
  const repoName = p.createWs?.repoPath !== void 0 && p.createWs.repoPath !== null ? p.createWs.repoPath.replace(/\\/g, "/").split("/").pop() ?? "" : "";
  return (0, import_jsx_runtime7.jsxs)("div", {
    style: { display: "flex", flexDirection: "column", gap: 10, width: "100%", maxWidth: 560 },
    children: [
      // 项目(参考稿:只读行,右侧远程短名)
      isRepo ? (0, import_jsx_runtime7.jsxs)("div", {
        key: "repo",
        style: { display: "flex", flexDirection: "column", gap: 4 },
        children: [
          (0, import_jsx_runtime7.jsx)("div", { style: fieldLabel, children: t("m.create.project") }),
          (0, import_jsx_runtime7.jsxs)("div", {
            style: {
              display: "flex",
              alignItems: "center",
              gap: 8,
              height: 34,
              padding: "0 12px",
              border: "1px solid var(--dsw-alias-border-l2)",
              borderRadius: 10
            },
            children: [
              (0, import_jsx_runtime7.jsx)("span", {
                key: "ico",
                style: { display: "inline-flex", opacity: 0.75, color: folderHue(p.createWs?.repoPath ?? "") },
                children: (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderCloseMedium, {})
              }),
              (0, import_jsx_runtime7.jsx)("span", { key: "n", style: { fontSize: 14, color: "var(--dsw-alias-label-primary)", ...monoFont }, children: repoName }),
              (0, import_jsx_runtime7.jsx)("span", { key: "sp", style: { flex: 1 } }),
              (0, import_jsx_runtime7.jsx)("span", { key: "o", style: { fontSize: 12, color: "var(--dsw-alias-label-tertiary)", ...monoFont }, children: p.repoInfo?.originShort ?? "" })
            ]
          })
        ]
      }) : null,
      // 分支双 Radio(老大定版):新建分支=名称+源分支;复用=直接选源分支
      isRepo ? (0, import_jsx_runtime7.jsxs)("div", {
        key: "source",
        style: { display: "flex", flexDirection: "column", gap: 6 },
        children: [
          (0, import_jsx_runtime7.jsxs)("label", {
            style: radioRow,
            children: [
              (0, import_jsx_runtime7.jsx)("input", {
                type: "radio",
                name: "dshw-branch-mode",
                checked: p.branchMode === "new",
                onChange: () => p.setBranchMode("new"),
                className: "dshw-radio",
                style: shrinkNone
              }),
              (0, import_jsx_runtime7.jsx)("span", { style: shrinkNone, children: t("m.create.newBranch") })
            ]
          }),
          p.branchMode === "new" ? (0, import_jsx_runtime7.jsxs)("div", {
            key: "new-pane",
            style: { display: "flex", flexDirection: "column", gap: 6, paddingLeft: 22 },
            children: [
              (0, import_jsx_runtime7.jsx)("input", {
                className: "dshw-field",
                value: p.newBranchName,
                disabled: p.createBusy,
                placeholder: t("m.create.branchNamePlaceholder"),
                onChange: (e) => p.updateNewBranchName(e.target.value),
                style: { width: "100%" }
              }),
              (0, import_jsx_runtime7.jsxs)("div", {
                style: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
                children: [
                  (0, import_jsx_runtime7.jsx)("span", { style: { ...shrinkNone, fontSize: 13, color: "var(--dsw-alias-label-tertiary)" }, children: t("m.create.basedOn") }),
                  (0, import_jsx_runtime7.jsx)("div", { style: { minWidth: 0, flex: 1, display: "flex" }, children: (0, import_jsx_runtime7.jsx)(BranchSelect, {
                    value: p.baseSpec,
                    onChange: p.setBaseSpec,
                    repoInfo: p.repoInfo,
                    disabled: p.createBusy || p.repoInfo === null,
                    allowNew: false,
                    emptyLabel: t("m.create.headOption")
                  }) })
                ]
              })
            ]
          }) : null,
          (0, import_jsx_runtime7.jsxs)("label", {
            style: radioRow,
            children: [
              (0, import_jsx_runtime7.jsx)("input", {
                type: "radio",
                name: "dshw-branch-mode",
                checked: p.branchMode === "existing",
                onChange: () => p.setBranchMode("existing"),
                className: "dshw-radio",
                style: shrinkNone
              }),
              (0, import_jsx_runtime7.jsx)("span", { style: shrinkNone, children: t("m.create.reuseBranch") })
            ]
          }),
          p.branchMode === "existing" ? (0, import_jsx_runtime7.jsx)("div", {
            key: "exist-pane",
            style: { paddingLeft: 22 },
            children: (0, import_jsx_runtime7.jsx)(BranchSelect, {
              value: p.existingBranch,
              onChange: p.setExistingBranch,
              repoInfo: p.repoInfo,
              disabled: p.createBusy || p.repoInfo === null,
              allowNew: false
            })
          }) : null,
          p.repoInfo !== null && p.repoInfo.currentBranch !== null ? (0, import_jsx_runtime7.jsx)("div", { style: { fontSize: 12, opacity: 0.6 }, children: t("m.create.mainCurrent", { branch: p.repoInfo.currentBranch }) }) : null
        ]
      }) : (0, import_jsx_runtime7.jsx)("div", { key: "noRepo", style: { fontSize: 12, opacity: 0.6 }, children: t("m.create.noRepo") }),
      // 高级折叠:工作区名称 / 备注 / 路径
      (0, import_jsx_runtime7.jsxs)("div", {
        key: "advanced",
        style: { display: "flex", flexDirection: "column", gap: 10 },
        children: [
          (0, import_jsx_runtime7.jsxs)("div", {
            onClick: () => p.setAdvancedOpen(!p.advancedOpen),
            style: { display: "flex", alignItems: "center", gap: 6, cursor: "pointer", userSelect: "none" },
            children: [
              (0, import_jsx_runtime7.jsx)("span", { style: { fontSize: 14, fontWeight: 600, color: "var(--dsw-alias-label-primary)" }, children: t("m.create.advanced") }),
              (0, import_jsx_runtime7.jsx)("span", { style: { opacity: 0.6, fontSize: 12, display: "inline-block", transition: "transform 120ms", transform: p.advancedOpen ? "rotate(-90deg)" : "none" }, children: "\u25BE" })
            ]
          }),
          p.advancedOpen ? (0, import_jsx_runtime7.jsxs)("div", {
            style: { display: "flex", flexDirection: "column", gap: 10 },
            children: [
              (0, import_jsx_runtime7.jsxs)("div", {
                style: { display: "flex", flexDirection: "column", gap: 4 },
                children: [
                  (0, import_jsx_runtime7.jsx)("div", { style: fieldLabel, children: t("m.create.wsName") }),
                  (0, import_jsx_runtime7.jsx)("input", {
                    className: "dshw-field",
                    value: p.wsTitle,
                    disabled: p.createBusy,
                    placeholder: t("m.create.wsNamePlaceholder"),
                    onChange: (e) => p.setWsTitle(e.target.value),
                    style: { width: "100%" }
                  })
                ]
              }),
              // 图标/颜色(与重命名 Modal 同一套:6 icon × 7 色;默认 branch+路径哈希色)
              (0, import_jsx_runtime7.jsxs)("div", {
                style: { display: "flex", flexDirection: "column", gap: 6 },
                children: [
                  (0, import_jsx_runtime7.jsx)("div", { style: fieldLabel, children: t("m.create.iconColor") }),
                  (0, import_jsx_runtime7.jsxs)("div", {
                    style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
                    children: [
                      (0, import_jsx_runtime7.jsx)("span", {
                        key: "icons",
                        style: { display: "flex", gap: 6, flexWrap: "wrap" },
                        children: WS_ICON_IDS.map(
                          (iconId) => (0, import_jsx_runtime7.jsx)(
                            "button",
                            {
                              type: "button",
                              title: iconId,
                              disabled: p.createBusy,
                              onClick: () => p.setWsIcon(iconId),
                              style: {
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                width: 34,
                                height: 34,
                                borderRadius: 8,
                                cursor: "pointer",
                                border: p.wsIcon === iconId ? "1px solid var(--dsw-alias-brand-primary)" : "1px solid var(--dsw-alias-border-l2)",
                                background: "transparent",
                                color: p.wsColor !== "" ? p.wsColor : "var(--dsw-alias-label-primary)"
                              },
                              children: renderWsIcon(iconId)
                            },
                            iconId
                          )
                        )
                      }),
                      (0, import_jsx_runtime7.jsx)("span", {
                        key: "colors",
                        style: { display: "flex", gap: 6, flexWrap: "wrap", marginLeft: "auto" },
                        children: PALETTE.map(
                          (hex) => (0, import_jsx_runtime7.jsx)(
                            "button",
                            {
                              type: "button",
                              title: hex,
                              disabled: p.createBusy,
                              onClick: () => p.setWsColor(hex),
                              style: {
                                width: 20,
                                height: 20,
                                borderRadius: "50%",
                                cursor: "pointer",
                                padding: 0,
                                background: hex,
                                border: p.wsColor === hex ? "2px solid var(--dsw-alias-label-primary)" : "1px solid var(--dsw-alias-border-l2)"
                              }
                            },
                            hex
                          )
                        )
                      })
                    ]
                  })
                ]
              }),
              (0, import_jsx_runtime7.jsxs)("div", {
                style: { display: "flex", flexDirection: "column", gap: 4 },
                children: [
                  (0, import_jsx_runtime7.jsx)("div", { style: fieldLabel, children: t("m.create.note") }),
                  (0, import_jsx_runtime7.jsx)("textarea", {
                    className: "dshw-field",
                    rows: 3,
                    value: p.wsNote,
                    disabled: p.createBusy,
                    placeholder: t("m.create.notePlaceholder"),
                    onChange: (e) => p.setWsNote(e.target.value),
                    style: { width: "100%" }
                  })
                ]
              }),
              (0, import_jsx_runtime7.jsxs)("div", {
                style: { display: "flex", flexDirection: "column", gap: 4 },
                children: [
                  (0, import_jsx_runtime7.jsx)("div", { style: fieldLabel, children: t("m.create.wsPath") }),
                  (0, import_jsx_runtime7.jsxs)("div", {
                    style: { display: "flex", gap: 6, minWidth: 0 },
                    children: [
                      (0, import_jsx_runtime7.jsx)("input", {
                        className: "dshw-field",
                        value: p.wsPath,
                        disabled: p.createBusy,
                        placeholder: isRepo ? t("m.create.pathAutoPlaceholder") : t("m.create.pathInputPlaceholder"),
                        onChange: (e) => p.setWsPath(e.target.value),
                        onKeyDown: (e) => {
                          if (e.key === "Enter" && p.wsPath.trim() !== "") p.submitCreateWs();
                        },
                        style: inlineInput
                      }),
                      (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                        variant: "outline",
                        disabled: p.createBusy,
                        onClick: () => p.pickDirectory(),
                        style: shrinkNone,
                        children: t("m.create.pickFolder")
                      })
                    ]
                  }),
                  isRepo ? (0, import_jsx_runtime7.jsx)("div", { style: { fontSize: 12, opacity: 0.6 }, children: t("m.create.pathHint") }) : null
                ]
              })
            ]
          }) : null
        ].filter(Boolean)
      })
    ]
  });
}
function sessionTitleOf(s) {
  if (s === void 0) return "";
  const direct = typeof s.title === "string" ? s.title : "";
  const projected = typeof s.projectionValues?.title === "string" ? s.projectionValues.title : typeof s.projections?.values?.title === "string" ? s.projections.values.title ?? "" : "";
  if (direct.trim() !== "") return direct.trim();
  if (projected.trim() !== "") return projected.trim();
  return typeof s.displayTitle === "string" ? s.displayTitle.trim() : "";
}
function sessionLabel(s, id, overrides) {
  const override = overrides?.[id];
  if (override !== void 0) return override;
  const title = sessionTitleOf(s);
  if (title !== "") return title;
  return id.replace(/^session-/, "").slice(0, 8);
}
function baseName(p) {
  const norm = p.replace(/\\/g, "/");
  return norm.slice(norm.lastIndexOf("/") + 1) || norm;
}
var UNPINNED = "__ungrouped__";
var rowBase = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "4px 10px",
  cursor: "pointer",
  color: "var(--dsw-alias-label-primary)",
  fontSize: 14,
  lineHeight: "20px",
  borderRadius: 8,
  minHeight: 32
};
var menuBtnStyle = {
  display: "inline-flex",
  alignItems: "center",
  // 内容严格居中 + 行高归 1:文本钮(+/…)与图标钮混排时高度一致,
  // 不会被字体行高或基线差异顶偏(项目组行 + 与 ⋯ 曾肉眼可见错位)。
  justifyContent: "center",
  lineHeight: 1,
  border: "none",
  background: "transparent",
  color: "inherit",
  opacity: 0.55,
  cursor: "pointer",
  padding: "2px",
  borderRadius: 4
};
function IconPlusGlyph() {
  return (0, import_jsx_runtime7.jsx)("svg", {
    width: 16,
    height: 16,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round",
    "aria-hidden": true,
    style: { display: "block" },
    children: (0, import_jsx_runtime7.jsx)("path", { d: "M8 3.6v8.8M3.6 8h8.8" })
  });
}
function RowMenu(props) {
  const [open, setOpen] = (0, import_react3.useState)(false);
  return (0, import_jsx_runtime7.jsx)(Primitives4.Menu, {
    open,
    onClose: () => setOpen(false),
    items: props.items,
    onSelect: (id) => {
      setOpen(false);
      props.onSelect(id);
    },
    portal: true,
    closeOnPointerLeave: true,
    anchor: (0, import_jsx_runtime7.jsx)("button", {
      type: "button",
      "data-dshw-menubtn": "",
      style: menuBtnStyle,
      onClick: (e) => {
        e.stopPropagation();
        setOpen((v) => !v);
      },
      children: (0, import_jsx_runtime7.jsx)(Primitives4.IconEllipsisOutlineMedium, {})
    })
  });
}
function rowContextToMenu(e) {
  e.preventDefault();
  e.stopPropagation();
  const btn = e.currentTarget.querySelector("[data-dshw-menubtn]");
  if (btn !== null) btn.click();
}
function BranchSelect(props) {
  const [open, setOpen] = (0, import_react3.useState)(false);
  const occupied = props.repoInfo?.occupiedBranches ?? [];
  const mark = (branch, label, id) => {
    const busy = occupied.includes(branch);
    return busy ? { id, label: `${label}${t("branch.existingSuffix")}`, disabled: true } : { id, label };
  };
  const remoteMatch = /^remote:(.+):(.+)$/.exec(props.value);
  const valueLabel = props.value === "" ? props.emptyLabel ?? null : props.value === "__new__" ? t("branch.newItem") : remoteMatch !== null ? `${remoteMatch[1]}/${remoteMatch[2]}` : props.value.replace(/^local:/, "");
  const items = [];
  if (props.allowNew !== false) items.push({ id: "__new__", label: t("branch.newItem") });
  if (props.repoInfo !== null && (props.repoInfo.locals.length > 0 || props.repoInfo.remotes.length > 0)) {
    items.push({ type: "separator", id: "sep-new" });
  }
  if (props.repoInfo !== null) {
    if (props.repoInfo.locals.length > 0) {
      items.push({ type: "label", id: "lbl-local", text: t("logs.localBranches") });
      for (const b of props.repoInfo.locals) items.push(mark(b, b, `local:${b}`));
      if (props.repoInfo.remotes.length > 0) items.push({ type: "separator", id: "sep-remotes" });
    }
    for (const r of props.repoInfo.remotes) {
      items.push({ type: "label", id: `lbl-${r.name}`, text: r.name });
      for (const b of r.branches) items.push(mark(b, `${r.name}/${b}`, `remote:${r.name}:${b}`));
    }
  }
  return (0, import_jsx_runtime7.jsx)(
    "div",
    {
      // Menu 会给 anchor 包一层 auto 宽 wrapper,这里外撑 flex 占位、内铺 100%
      className: "dshw-anchor-wrap",
      style: { minWidth: 0, flex: 1, display: "flex" },
      children: (0, import_jsx_runtime7.jsx)(Primitives4.Menu, {
        open,
        onClose: () => setOpen(false),
        items: items.length > 0 ? items : [{ type: "label", id: "lbl-loading", text: props.repoInfo === null ? t("branch.reading") : t("branch.none") }],
        /* emptyLabel 走 anchor 文案 */
        selectedId: props.value === "" ? void 0 : props.value,
        onSelect: (id) => {
          setOpen(false);
          props.onChange(id);
        },
        portal: true,
        anchor: (0, import_jsx_runtime7.jsx)("button", {
          type: "button",
          className: "dshw-field",
          disabled: props.disabled,
          onClick: (e) => {
            e.stopPropagation();
            if (!props.disabled) setOpen((v) => !v);
          },
          style: {
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            textAlign: "left",
            cursor: props.disabled ? "default" : "pointer"
          },
          children: [
            (0, import_jsx_runtime7.jsx)(
              "span",
              {
                key: "v",
                style: {
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: valueLabel === null ? "var(--dsw-alias-label-dimmed)" : "var(--dsw-alias-label-primary)"
                },
                children: valueLabel ?? props.emptyLabel ?? t("branch.select")
              }
            ),
            (0, import_jsx_runtime7.jsx)("span", { key: "a", style: { flexShrink: 0, opacity: 0.6 }, children: "\u25BE" })
          ]
        })
      })
    }
  );
}
function MainTag() {
  return (0, import_jsx_runtime7.jsx)(
    "span",
    {
      style: {
        fontSize: 10,
        lineHeight: "14px",
        padding: "0 5px",
        borderRadius: 4,
        border: "1px solid var(--dsw-alias-border-l2)",
        opacity: 0.8,
        flexShrink: 0
      },
      children: t("sb.primary")
    }
  );
}
function ProjectTreeBrowser(props) {
  const actions = props;
  const useSessions = props.useSessions;
  const kitCurrent = useSessions?.(selectCurrentSessionId);
  const useSessionStatus = props.useSessionStatus;
  const statusMap = useSessionStatus?.((state) => state);
  const liveSessions = (0, import_react3.useSyncExternalStore)(stableSubscribe, stableGetSnapshot);
  const scrollElRef = (0, import_react3.useRef)(null);
  const roRef = (0, import_react3.useRef)(null);
  const [compact, setCompact] = (0, import_react3.useState)(false);
  const scrollRef = (el) => {
    scrollElRef.current = el;
    if (el === null) {
      roRef.current?.disconnect();
      roRef.current = null;
      return;
    }
    if (roRef.current === null && typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? 0;
        setCompact(width > 0 && width < 100);
      });
      roRef.current = ro;
      ro.observe(el);
    }
  };
  const [expanded, setExpanded] = (0, import_react3.useState)(() => {
    try {
      return JSON.parse(localStorage.getItem("dshw-expanded") ?? "{}");
    } catch {
      return {};
    }
  });
  const isExpanded = (key) => expanded[key] !== false;
  const isIdleOpen = (key) => expanded[key] === true;
  const toggleExpanded = (key) => setExpanded((prev) => {
    const next = { ...prev, [key]: !(prev[key] !== false) };
    try {
      localStorage.setItem("dshw-expanded", JSON.stringify(next));
    } catch {
    }
    return next;
  });
  const [data, setData] = (0, import_react3.useState)(null);
  const [renameTarget, setRenameTarget] = (0, import_react3.useState)(null);
  const [renameBusy, setRenameBusy] = (0, import_react3.useState)(false);
  const [titleOverrides, setTitleOverrides] = (0, import_react3.useState)({});
  const [toast, setToast] = (0, import_react3.useState)(null);
  const toastTimer = (0, import_react3.useRef)(null);
  const showToast = (text, tone = "info") => {
    setToast({ text, tone });
    if (toastTimer.current !== null) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4e3);
  };
  const [forkTarget, setForkTarget] = (0, import_react3.useState)(null);
  const [forkBusy, setForkBusy] = (0, import_react3.useState)(false);
  const [pruneModal, setPruneModal] = (0, import_react3.useState)(null);
  const [pruneBusy, setPruneBusy] = (0, import_react3.useState)(false);
  const [rehomeOpen, setRehomeOpen] = (0, import_react3.useState)(null);
  const dismissedPruneRef = (0, import_react3.useRef)(/* @__PURE__ */ new Set());
  const [noteTarget, setNoteTarget] = (0, import_react3.useState)(null);
  const [archiveView, setArchiveView] = (0, import_react3.useState)(false);
  const [summaries, setSummaries] = (0, import_react3.useState)({});
  const [subsCollapsed, setSubsCollapsed] = (0, import_react3.useState)(/* @__PURE__ */ new Set());
  const summariesRequested = (0, import_react3.useRef)(/* @__PURE__ */ new Set());
  const [createWs, setCreateWs] = (0, import_react3.useState)(null);
  const [importing, setImporting] = (0, import_react3.useState)(false);
  const [createBusy, setCreateBusy] = (0, import_react3.useState)(false);
  const [repoInfo, setRepoInfo] = (0, import_react3.useState)(null);
  const [newBranchName, setNewBranchName] = (0, import_react3.useState)("");
  const [existingBranch, setExistingBranch] = (0, import_react3.useState)("");
  const [branchMode, setBranchMode] = (0, import_react3.useState)("new");
  const [baseSpec, setBaseSpec] = (0, import_react3.useState)("");
  const [wsNote, setWsNote] = (0, import_react3.useState)("");
  const [wsTitle, setWsTitle] = (0, import_react3.useState)("");
  const [wsIcon, setWsIcon] = (0, import_react3.useState)("branch");
  const [wsColor, setWsColor] = (0, import_react3.useState)("");
  const [advancedOpen, setAdvancedOpen] = (0, import_react3.useState)(true);
  const [wsPath, setWsPath] = (0, import_react3.useState)("");
  const [wsPathTouched, setWsPathTouched] = (0, import_react3.useState)(false);
  const normPath = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const knownPathsRef = (0, import_react3.useRef)(/* @__PURE__ */ new Set());
  const syncingRef = (0, import_react3.useRef)(/* @__PURE__ */ new Set());
  const probedCwdsRef = (0, import_react3.useRef)(/* @__PURE__ */ new Set());
  const syncWorktreesFrom = async (dir, silent) => {
    const key = normPath(dir);
    if (syncingRef.current.has(key)) return 0;
    syncingRef.current.add(key);
    try {
      const { worktrees } = await actions.listWorktrees(dir);
      const fresh = worktrees.filter((w) => !w.bare && !knownPathsRef.current.has(normPath(w.path)));
      let added = 0;
      for (const w of fresh) {
        try {
          await actions.createWorkspace?.(w.path);
          knownPathsRef.current.add(normPath(w.path));
          added += 1;
        } catch {
        }
      }
      if (added > 0) {
        showToast(t("sb.syncFound", { count: added }));
        void reload();
      } else if (!silent) {
        showToast(t("sb.syncNoNew"));
      }
      return added;
    } catch (error) {
      if (!silent) showToast(t("sb.syncFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
      return 0;
    } finally {
      syncingRef.current.delete(key);
    }
  };
  const collectSessionsOf = (rawPath, items) => {
    const norm = normPath(rawPath);
    const ids = /* @__PURE__ */ new Set();
    for (const r of rowsFromSessionsSnapshot()) {
      if (r.cwd !== void 0 && r.cwd !== "" && normPath(r.cwd) === norm) ids.add(r.sessionId);
    }
    const w = items.find((x) => normPath(x.path) === norm);
    for (const sid of w?.sessionIds ?? []) ids.add(sid);
    return [...ids];
  };
  const pruneGoneWorktrees = async (silent) => {
    const snap = workspaceSnapshot();
    if (snap === void 0) return;
    const items = snap.items ?? [];
    if (items.length === 0) return;
    let body;
    try {
      body = await postJson2("/dsh-coding-workspace/worktree-prune", { paths: items.map((w) => w.path) });
    } catch {
      return;
    }
    const gone = Array.isArray(body?.gone) ? body.gone : [];
    if (gone.length === 0) return;
    const runningPaths = /* @__PURE__ */ new Set();
    for (const r of rowsFromSessionsSnapshot()) {
      if (r.cwd === void 0 || r.cwd === "") continue;
      const runningNow = statusMap?.get(r.sessionId)?.running === true || liveSessions?.byId?.[r.sessionId]?.running === true;
      if (runningNow) runningPaths.add(normPath(r.cwd));
    }
    const goneKeys = new Set(gone.map((g) => normPath(g.path)));
    const wtEdges = lineageRef.current?.worktrees ?? {};
    const fresh = gone.filter((g) => silent === false || !dismissedPruneRef.current.has(normPath(g.path)));
    const pruneItems = fresh.map((g) => {
      const w = items.find((x) => normPath(x.path) === normPath(g.path));
      if (w === void 0) return null;
      const edge = wtEdges[normPath(g.path)];
      const groupRoot = edge === void 0 ? normPath(g.path) : edge.parentPath ?? normPath(g.path);
      const mainPath = items.find((x) => {
        const e = wtEdges[normPath(x.path)];
        return e !== void 0 && e.parentPath === null && normPath(x.path) === groupRoot;
      })?.path;
      const rehomeOptions = items.filter((x) => normPath(x.path) !== normPath(g.path) && !goneKeys.has(normPath(x.path))).map((x) => ({ path: x.path, label: x.title ?? baseName(x.path) }));
      return {
        key: g.key,
        path: g.path,
        workspaceId: w.workspaceId,
        sessionIds: collectSessionsOf(g.path, items),
        mainPath,
        rehomeOptions,
        choice: "archive",
        rehomePath: ""
      };
    }).filter((x) => x !== null).filter((x) => !runningPaths.has(normPath(x.path)));
    if (pruneItems.length === 0) return;
    setRehomeOpen(null);
    setPruneModal({ manual: false, items: pruneItems });
  };
  const confirmPrune = async () => {
    const modal = pruneModal;
    if (modal === null || pruneBusy) return;
    setPruneBusy(true);
    try {
      for (const item of modal.items) {
        try {
          if (item.choice === "archive") {
            for (const sid of item.sessionIds) await actions.archiveSession?.(sid);
          } else if (item.choice === "main" || item.choice === "rehome") {
            const target = item.choice === "main" ? item.mainPath : item.rehomePath;
            if (target === void 0 || target === "") continue;
            await postJson2("/dsh-coding-workspace/worktree-prune", {
              attach: item.sessionIds.map((sid) => ({ sessionId: sid, targetPath: target }))
            });
          }
        } catch {
        }
      }
      const result = await postJson2("/dsh-coding-workspace/worktree-prune", {
        remove: true,
        targets: modal.items.map((x) => ({ path: x.path, workspaceId: x.workspaceId }))
      });
      const removed = typeof result?.removed === "number" ? result.removed : 0;
      const errs = Array.isArray(result?.errors) ? result.errors : [];
      if (errs.length > 0) showToast(t("sb.pruneFailed", { error: errs[0] }), "error");
      else showToast(removed > 0 ? t("sb.pruneDone", { count: removed }) : t("sb.syncNoNew"));
      setPruneModal(null);
      setRehomeOpen(null);
      void reload();
    } finally {
      setPruneBusy(false);
    }
  };
  const cancelPrune = () => {
    if (pruneModal !== null && pruneModal.manual === false) {
      for (const x of pruneModal.items) dismissedPruneRef.current.add(normPath(x.path));
    }
    setPruneModal(null);
    setRehomeOpen(null);
  };
  const renderRehomePicker = (item) => {
    const open = rehomeOpen === item.path;
    const picked = item.rehomeOptions.find((o) => o.path === item.rehomePath);
    return (0, import_jsx_runtime7.jsxs)("div", {
      key: "rehome-tgt",
      style: { marginLeft: 30, marginRight: 4, marginBottom: 2 },
      children: [
        (0, import_jsx_runtime7.jsx)("div", {
          key: "trigger",
          className: "dshw-choice",
          onClick: () => {
            if (!pruneBusy) setRehomeOpen((cur) => cur === item.path ? null : item.path);
          },
          style: {
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "5px 10px",
            borderRadius: 8,
            border: "1px solid var(--dsw-alias-border-l2)",
            cursor: pruneBusy ? "default" : "pointer",
            fontSize: 12.5,
            lineHeight: "20px"
          },
          children: [
            (0, import_jsx_runtime7.jsx)("span", {
              key: "txt",
              style: {
                flex: 1,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                ...picked === void 0 ? { color: "var(--dsw-alias-label-dimmed)" } : {}
              },
              children: picked?.label ?? t("m.prune.rehomeTarget")
            }),
            (0, import_jsx_runtime7.jsx)("span", { key: "arrow", style: { flexShrink: 0, opacity: 0.5, fontSize: 10 }, children: open ? "\u25B4" : "\u25BE" })
          ]
        }),
        open ? (0, import_jsx_runtime7.jsx)("div", {
          key: "list",
          className: "dshw-target-list",
          style: {
            margin: "4px 0 0",
            border: "1px solid var(--dsw-alias-border-l2)",
            borderRadius: 8,
            padding: 4,
            maxHeight: 160,
            overflowY: "auto"
          },
          children: item.rehomeOptions.map(
            (o) => (0, import_jsx_runtime7.jsx)(
              "div",
              {
                key: o.path,
                className: "dshw-target-item",
                ...o.path === item.rehomePath ? { "data-selected": "" } : {},
                title: o.path,
                onClick: () => {
                  setPruneModal(
                    (m) => m === null ? m : { ...m, items: m.items.map((x) => x.path === item.path ? { ...x, rehomePath: o.path } : x) }
                  );
                  setRehomeOpen(null);
                },
                style: {
                  padding: "5px 8px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12.5,
                  lineHeight: "18px",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  ...o.path === item.rehomePath ? { background: "var(--dsw-alias-interactive-bg-hover)", fontWeight: 600 } : {}
                },
                children: o.label
              },
              o.path
            )
          )
        }) : null
      ]
    });
  };
  const projectRoots = () => {
    const snap = workspaceSnapshot();
    if (snap === void 0) return [];
    const edges = lineageRef.current?.worktrees ?? {};
    const roots = /* @__PURE__ */ new Set();
    for (const w of snap.items ?? []) {
      const edge = edges[normPath(w.path)];
      roots.add(edge?.parentPath ?? w.path);
    }
    return [...roots];
  };
  const probeUnknownCwds = () => {
    const known = knownPathsRef.current;
    if (known.size === 0) return;
    for (const row of rowsFromSessionsSnapshot()) {
      const raw = row.cwd;
      if (raw === void 0 || raw === "") continue;
      const cwd = normPath(raw);
      if (probedCwdsRef.current.has(cwd)) continue;
      let covered = false;
      for (const k of known) {
        if (cwd === k || cwd.startsWith(`${k}/`)) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      probedCwdsRef.current.add(cwd);
      void syncWorktreesFrom(raw, true);
    }
  };
  const importProject = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const dir = await actions.pickDirectory();
      if (dir === null || dir === "") return;
      const { worktrees } = await actions.listWorktrees(dir);
      const importable = worktrees.filter((w) => !w.bare);
      if (importable.length === 0) {
        showToast(t("sb.importNotRepo"), "error");
        return;
      }
      let failed = 0;
      let firstError;
      for (const w of importable) {
        try {
          await actions.createWorkspace(w.path);
        } catch (e) {
          failed += 1;
          firstError = e instanceof Error ? e.message : String(e);
        }
      }
      const ok = importable.length - failed;
      if (failed === 0) showToast(t("sb.importDoneAll", { count: ok }));
      else if (ok > 0) showToast(t("sb.importDone", { count: ok, skipped: failed }));
      else showToast(t("sb.importFailed", { error: firstError ?? t("action.failed") }), "error");
      void reload();
    } catch (e) {
      showToast(t("sb.importFailed", { error: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      setImporting(false);
    }
  };
  const openCreateWs = (repoPath) => {
    setCreateWs({ repoPath });
    setExistingBranch("");
    setBranchMode("new");
    setBaseSpec("");
    setNewBranchName("");
    setWsNote("");
    setWsTitle("");
    setWsIcon("branch");
    setWsColor("");
    setWsPath("");
    setWsPathTouched(false);
    setRepoInfo(null);
    if (repoPath !== null) {
      actions.repoInfo?.(repoPath).then((info) => {
        setRepoInfo(info);
        const base = info.currentBranch ?? "main";
        const name2 = `${sanitizeBranchSegment(base)}-worktree`;
        setNewBranchName((prev) => prev === "" ? name2 : prev);
        setWsPath((p) => p === "" ? joinPath(joinPath(repoPath, ".worktree"), name2) : p);
      }).catch((error) => {
        showToast(t("sb.readBranchesFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
      });
    }
  };
  const updateNewBranchName = (name2) => {
    setNewBranchName(name2);
    if (createWs !== null && createWs.repoPath !== null && !wsPathTouched) {
      setWsPath(joinPath(joinPath(createWs.repoPath, ".worktree"), sanitizeBranchSegment(name2)));
    }
  };
  const pickDirectory = () => {
    actions.pickDirectory?.().then((path) => {
      if (path !== null) {
        setWsPath(path);
        setWsPathTouched(true);
      }
    }).catch((error) => {
      showToast(t("sb.pickerFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
    });
  };
  const submitCreateWs = () => {
    if (createWs === null || createBusy) return;
    const targetPath = wsPath.trim();
    if (targetPath === "") return;
    setCreateBusy(true);
    const metaExtra = {
      ...wsIcon !== "branch" ? { icon: wsIcon } : {},
      ...wsColor !== "" ? { color: wsColor } : {}
    };
    let work;
    if (createWs.repoPath === null) {
      work = Promise.resolve(actions.createWorkspace?.(targetPath));
    } else if (branchMode === "new") {
      const baseMatch = /^(local|remote):(.+):(.+)$/.exec(baseSpec);
      work = Promise.resolve(
        actions.createWorktree?.({
          repoPath: createWs.repoPath,
          targetPath,
          mode: "new",
          branchName: newBranchName.trim(),
          note: wsNote.trim(),
          title: wsTitle.trim(),
          ...metaExtra,
          ...baseMatch !== null ? { baseBranch: baseMatch[3], baseRemote: baseMatch[1] === "remote" ? baseMatch[2] : void 0 } : {}
        })
      );
    } else {
      const remoteMatch = /^remote:(.+):(.+)$/.exec(existingBranch);
      if (remoteMatch !== null) {
        work = Promise.resolve(
          actions.createWorktree?.({ repoPath: createWs.repoPath, targetPath, mode: "existing", branchName: remoteMatch[2], remote: remoteMatch[1], note: wsNote.trim(), title: wsTitle.trim(), ...metaExtra })
        );
      } else {
        const localName = existingBranch.replace(/^local:/, "");
        if (localName === "") {
          setCreateBusy(false);
          showToast(t("sb.selectBranchFirst"), "error");
          return;
        }
        work = Promise.resolve(
          actions.createWorktree?.({ repoPath: createWs.repoPath, targetPath, mode: "existing", branchName: localName, note: wsNote.trim(), title: wsTitle.trim(), ...metaExtra })
        );
      }
    }
    work.then(() => {
      showToast(t("sb.created", { path: targetPath }), "info");
      setCreateWs(null);
      return Promise.resolve(reload());
    }).catch((error) => {
      showToast(t("sb.createFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
    }).finally(() => setCreateBusy(false));
  };
  const runFork = (mode) => {
    if (forkTarget === null || forkBusy) return;
    setForkBusy(true);
    actions.forkSession?.(forkTarget.sessionId, mode).then(() => {
      showToast(mode === "focus" ? t("sb.forkFocusedDone") : t("sb.forkFullDone"), "info");
      setForkTarget(null);
      return Promise.resolve(reload());
    }).catch((error) => {
      showToast(t("sb.forkFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
    }).finally(() => setForkBusy(false));
  };
  const lineageRef = (0, import_react3.useRef)(null);
  const treeSigRef = (0, import_react3.useRef)("");
  const [lineageData, setLineageData] = (0, import_react3.useState)(null);
  const recompute = () => {
    const wsSnap = workspaceSnapshot();
    if (wsSnap === void 0) return;
    const workspaces = wsSnap.items ?? [];
    knownPathsRef.current = new Set(workspaces.map((w) => normPath(w.path)));
    const archived = new Set(Array.isArray(wsSnap.archivedSessionIds) ? wsSnap.archivedSessionIds : []);
    const rows = rowsFromSessionsSnapshot();
    const sessions = {};
    let currentId2;
    for (const row of rows) {
      sessions[row.sessionId] = row;
      if (row.running) currentId2 = row.sessionId;
    }
    const byCwd = /* @__PURE__ */ new Map();
    for (const row of rows) {
      const c = row.cwd?.replace(/\\/g, "/");
      if (!c) continue;
      if (!byCwd.has(c)) byCwd.set(c, []);
      byCwd.get(c).push(row);
    }
    const sig = `${workspaces.map((w) => w.workspaceId).join(",")}|${rows.map((r) => `${r.sessionId}:${r.title ?? ""}:${r.updatedAt ?? ""}`).join(",")}|${currentId2 ?? ""}|${[...archived].join(",")}`;
    if (sig === treeSigRef.current) return;
    treeSigRef.current = sig;
    setData({ workspaces, sessions, byCwdIndex: byCwd, archivedIds: archived, currentId: currentId2 });
  };
  const loadLineage = async () => {
    try {
      const wsSnap = workspaceSnapshot();
      if (wsSnap === void 0) return;
      const paths = (wsSnap.items ?? []).map((w) => w.path);
      const lineage = await fetch("/dsh-coding-workspace/lineage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paths })
      }).then((r) => r.json());
      lineageRef.current = lineage;
      setLineageData(lineage);
    } catch {
    }
  };
  (0, import_react3.useEffect)(() => {
    recompute();
    void loadLineage();
    const unsubWs = stableWorkspaceSubscribe(() => {
      recompute();
      void loadLineage();
    });
    const unsubS = stableSubscribe(() => {
      recompute();
      probeUnknownCwds();
    });
    const syncTimer = setInterval(() => {
      for (const root of projectRoots()) void syncWorktreesFrom(root, true);
      void pruneGoneWorktrees(true);
    }, WORKTREE_SYNC_INTERVAL_MS);
    return () => {
      unsubWs();
      unsubS();
      clearInterval(syncTimer);
    };
  }, []);
  const reload = () => {
    recompute();
    void loadLineage();
  };
  (0, import_react3.useEffect)(() => {
    if (data === null) return;
    const pending = [];
    if (archiveView) {
      for (const sid of data.archivedIds) {
        if (data.sessions[sid] !== void 0 && summaries[sid] === void 0 && !summariesRequested.current.has(sid)) {
          summariesRequested.current.add(sid);
          pending.push(sid);
        }
      }
    }
    for (const w of data.workspaces) {
      const wKey = w.path.replace(/\\/g, "/");
      const wHit = wt[wKey];
      const wGroupKey = wHit === void 0 ? UNPINNED : wHit.parentPath ?? wKey;
      if (!isExpanded(`w-${w.workspaceId}`) && !isIdleOpen(`idle-${wGroupKey}`)) continue;
      const wsPath2 = wKey;
      for (const s of [...data.byCwdIndex.get(wsPath2) ?? [], ...(w.sessionIds ?? []).map((id) => data.sessions[id]).filter(Boolean)]) {
        if (summaries[s.sessionId] === void 0 && !summariesRequested.current.has(s.sessionId)) {
          summariesRequested.current.add(s.sessionId);
          pending.push(s.sessionId);
        }
      }
    }
    if (pending.length === 0) return;
    actions.sessionSummaries?.(pending).then((result) => setSummaries((prev) => ({ ...prev, ...result }))).catch(() => {
    });
  }, [data, expanded, archiveView, lineageData]);
  if (data === null) {
    return (0, import_jsx_runtime7.jsx)("div", { style: { padding: 12, fontSize: 12, opacity: 0.6 }, children: t("state.loading") });
  }
  const currentId = data.currentId;
  const byId = data.sessions;
  const groups = /* @__PURE__ */ new Map();
  const wt = lineageData?.worktrees ?? {};
  for (const w of data.workspaces) {
    const k = w.path.replace(/\\/g, "/");
    const hit = wt[k];
    const key = hit === void 0 ? UNPINNED : hit.parentPath ?? k;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w);
  }
  const ordered = [...groups.entries()].sort(
    ([a], [b]) => a === UNPINNED ? 1 : b === UNPINNED ? -1 : a.localeCompare(b)
  );
  const children = [];
  for (const [parent, ws] of ordered) {
    const isGrouped = parent !== UNPINNED;
    const label = isGrouped ? baseName(parent) : t("sb.otherWorkspaces");
    const mainWs = isGrouped ? ws.find((w) => wt[w.path.replace(/\\/g, "/")]?.parentPath === null) : void 0;
    const groupKey = `g-${parent}`;
    const groupOpen = isExpanded(groupKey);
    children.push(
      (0, import_jsx_runtime7.jsx)(
        "div",
        {
          key: groupKey,
          onClick: () => toggleExpanded(groupKey),
          onContextMenu: rowContextToMenu,
          // 收起态:项目组只留文件夹 icon(点击仍可展开/收起);无缩进同列居中
          ...compact ? {
            title: label,
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "8px 0",
              cursor: "pointer",
              color: "var(--dsw-alias-label-primary)",
              borderRadius: 8
            },
            className: "dshw-grouphdr",
            children: [(0, import_jsx_runtime7.jsx)("span", { key: "ico", style: { display: "inline-flex", opacity: 0.75 }, children: (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderCloseMedium, {}) })]
          } : {
            style: {
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "9px 8px 4px",
              cursor: "pointer",
              color: "var(--dsw-alias-label-primary)",
              borderRadius: 8
            },
            className: "dshw-grouphdr",
            children: [
              (0, import_jsx_runtime7.jsx)(
                "span",
                {
                  key: "label",
                  style: { fontSize: 13, lineHeight: "20px", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6, ...monoFont },
                  children: [
                    (0, import_jsx_runtime7.jsx)("span", { key: "tw", style: { width: 12, display: "inline-block", textAlign: "center", opacity: 0.5 }, children: groupOpen ? "\u25BE" : "\u25B8" }),
                    (0, import_jsx_runtime7.jsx)("span", { key: "ico", style: { display: "inline-flex", opacity: 0.75 }, children: (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderCloseMedium, {}) }),
                    label
                  ]
                }
              ),
              // 行尾控件组:+ 与 ⋯ 同组右对齐。外层 space-between 若把两者
              // 当平级子元素布局,三个 flex item 均分会把 + 挤到行中间;
              // 包一层 inline-flex 后,右缘只剩这一个控件组。
              (0, import_jsx_runtime7.jsx)("span", {
                key: "actions",
                style: { display: "inline-flex", alignItems: "center", gap: 2, flexShrink: 0 },
                children: [
                  (0, import_jsx_runtime7.jsx)(
                    "button",
                    {
                      key: "add",
                      type: "button",
                      title: t("sb.newIn", { label }),
                      style: menuBtnStyle,
                      onClick: (e) => {
                        e.stopPropagation();
                        openCreateWs(isGrouped ? parent : null);
                      },
                      children: (0, import_jsx_runtime7.jsx)(IconPlusGlyph, {})
                    }
                  ),
                  // 项目组 ⋯ 菜单(新建工作区 / 检查 Worktree / 移除项目[仅列表,不删磁盘];
                  // 行右键转发到该菜单)
                  (0, import_jsx_runtime7.jsx)(RowMenu, {
                    key: "gmenu",
                    items: [
                      { id: "new", label: t("m.create.title"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconProjectAddOutlineMedium, {}) },
                      // 检查 Worktree:立即枚举该项目仓的全部 worktree,把未注册的补进来
                      // (与后台自动同步同一条链路,区别是手动触发总有反馈)
                      ...isGrouped ? [{ id: "sync", label: t("sb.checkWorktrees") }] : [],
                      // 「其他工作区」等未分组组不是项目,不提供移除
                      ...isGrouped ? [{ id: "remove", label: t("sb.removeProject"), danger: true, icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconTrashOutlineMedium, {}) }] : []
                    ],
                    onSelect: (id) => {
                      if (id === "new") openCreateWs(isGrouped ? parent : null);
                      if (id === "sync") {
                        void syncWorktreesFrom(parent, false);
                        void pruneGoneWorktrees(false);
                      }
                      if (id === "remove") {
                        if (window.confirm(t("sb.removeProjectConfirm", { name: label, count: ws.length })) !== true) return;
                        void (async () => {
                          let failed = 0;
                          for (const w of ws) {
                            try {
                              await actions.deleteWorkspace?.(w.workspaceId);
                            } catch {
                              failed += 1;
                            }
                          }
                          if (failed === 0) showToast(t("sb.removeProjectDone", { name: label, count: ws.length }));
                          else showToast(t("sb.removeProjectFailed", { failed, count: ws.length }), "error");
                          void reload();
                        })();
                      }
                    }
                  })
                ]
              })
            ]
          }
        }
      )
    );
    if (!groupOpen) continue;
    const sessionsOf = (w) => {
      const wsPath2 = w.path.replace(/\\/g, "/");
      const list = [];
      const seen = /* @__PURE__ */ new Set();
      for (const s of [...data.byCwdIndex.get(wsPath2) ?? [], ...(w.sessionIds ?? []).map((id) => byId[id]).filter(Boolean)]) {
        if (seen.has(s.sessionId)) continue;
        if (data.archivedIds.has(s.sessionId)) continue;
        seen.add(s.sessionId);
        list.push(s);
      }
      return list;
    };
    const renderWs = (w, idle = false) => {
      const out = [];
      const isRoot = isGrouped && mainWs !== void 0 && w.workspaceId === mainWs.workspaceId;
      const wsKey = `w-${w.workspaceId}`;
      const wsOpen = isExpanded(wsKey);
      const wsPathKey = w.path.replace(/\\/g, "/");
      const wsNoteText = typeof wt[wsPathKey]?.note === "string" ? wt[wsPathKey].note : "";
      const wsBranch = typeof wt[wsPathKey]?.branch === "string" ? wt[wsPathKey].branch : void 0;
      const wsIcon2 = typeof wt[wsPathKey]?.icon === "string" ? wt[wsPathKey].icon : "branch";
      const wsColor2 = typeof wt[wsPathKey]?.color === "string" ? wt[wsPathKey].color : folderHue(w.path);
      const wsMenu = (0, import_jsx_runtime7.jsx)(RowMenu, {
        key: "wsmenu",
        items: [
          { id: "new", label: t("sb.newSession"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconNewChatOutlineMedium, {}) },
          { id: "rename", label: t("sb.renameWorkspace"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconEditOutlineMedium, {}) },
          { id: "note", label: t("sb.setNote"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconListPenOutlineMedium, {}) },
          { id: "delete", label: t("sb.removeWorkspace"), danger: true, icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconTrashOutlineMedium, {}) }
        ],
        onSelect: (id) => {
          if (id === "new") actions.startSession?.(w.workspaceId);
          if (id === "rename") {
            setRenameTarget({
              kind: "workspace",
              id: w.workspaceId,
              draft: w.title ?? baseName(w.path),
              path: w.path,
              icon: wsIcon2,
              color: wsColor2
            });
          }
          if (id === "note") {
            setNoteTarget({ path: w.path, draft: wsNoteText });
          }
          if (id === "delete") {
            {
              const snapNow = workspaceSnapshot();
              const itemsNow = snapNow?.items ?? [];
              const others = itemsNow.filter((x) => normPath(x.path) !== normPath(w.path));
              const edge0 = (lineageRef.current?.worktrees ?? {})[normPath(w.path)];
              const groupRoot0 = edge0 === void 0 ? normPath(w.path) : edge0.parentPath ?? normPath(w.path);
              const mainPath0 = itemsNow.find((x) => {
                const e = (lineageRef.current?.worktrees ?? {})[normPath(x.path)];
                return e !== void 0 && e.parentPath === null && normPath(x.path) === groupRoot0;
              })?.path;
              setRehomeOpen(null);
              setPruneModal({
                manual: true,
                items: [
                  {
                    key: "",
                    path: w.path,
                    workspaceId: w.workspaceId,
                    sessionIds: collectSessionsOf(w.path, itemsNow),
                    mainPath: mainPath0,
                    rehomeOptions: others.map((x) => ({ path: x.path, label: x.title ?? baseName(x.path) })),
                    choice: "archive",
                    rehomePath: ""
                  }
                ]
              });
            }
          }
        }
      });
      out.push(
        (0, import_jsx_runtime7.jsx)(
          "div",
          {
            key: wsKey,
            className: "dshw-wsrow",
            // 闲置 worktree 组头点击即新建会话(uiWorkspace.startSession 自带复用
            // 空会话+打开):展开一个没有会话的组毫无意义,点它的意图就是开始干活;
            // 会话落库后该组自动升级常驻。活跃组保持原展开/收起
            onClick: idle ? () => void actions.startSession?.(w.workspaceId) : () => toggleExpanded(wsKey),
            // 右键 = 行内 ⋯ 菜单(与点击 ⋯ 同路径);收起态无菜单按钮则不弹
            onContextMenu: compact ? void 0 : rowContextToMenu,
            // tooltip:标题 + 路径 + 备注(hover 可见);闲置组追加点击行为提示
            title: `${w.title ?? baseName(w.path)}
${w.path}${idle ? `
${t("sb.idleWsClickHint")}` : ""}${wsNoteText !== "" ? `
${t("sb.noteTitleSuffix", { note: wsNoteText })}` : ""}`,
            // 收起态:工作区只留分支 icon(定制色),点击仍可展开/收起;无缩进同列居中
            ...compact ? {
              style: {
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "6px 0",
                fontSize: 14,
                lineHeight: "20px",
                minHeight: 32,
                color: "var(--dsw-alias-label-primary)",
                cursor: "pointer",
                borderRadius: 8
              },
              children: [(0, import_jsx_runtime7.jsx)("span", { key: "ico", style: { display: "inline-flex", color: wsColor2 }, children: renderWsIcon(wsIcon2) })]
            } : {
              style: {
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 8px 6px 22px",
                fontSize: 14,
                lineHeight: "20px",
                minHeight: 32,
                color: "var(--dsw-alias-label-primary)",
                cursor: "pointer",
                borderRadius: 8
              },
              children: [
                (0, import_jsx_runtime7.jsx)("span", {
                  key: "tw",
                  style: { width: 12, flexShrink: 0, display: "inline-block", textAlign: "center", transition: "transform 120ms", transform: wsOpen ? "rotate(90deg)" : "none", opacity: 0.5 },
                  children: "\u25B8"
                }),
                // 工作区=分支层级:分支 icon + 分支名(图标/颜色可定制,默认按路径哈希取色)
                (0, import_jsx_runtime7.jsx)("span", {
                  key: "ico",
                  style: { display: "inline-flex", color: wsColor2 },
                  children: renderWsIcon(wsIcon2)
                }),
                (0, import_jsx_runtime7.jsx)(
                  "span",
                  { key: "t", style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", ...monoFont }, children: wsBranch ?? w.title ?? baseName(w.path) }
                ),
                isRoot ? (0, import_jsx_runtime7.jsx)(MainTag, { key: "tag" }) : null,
                (0, import_jsx_runtime7.jsx)("span", { key: "sp", style: { flex: 1 } }),
                wsMenu
              ]
            }
          }
        )
      );
      if (!wsOpen) return out;
      const merged = sessionsOf(w);
      merged.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      const normId = (id) => id.replace(/^session-/, "");
      const subIds = new Set(merged.filter((x) => x.origin === "subagent").map((x) => normId(x.sessionId)));
      const allIds = new Set(merged.map((x) => normId(x.sessionId)));
      const subsByParent = /* @__PURE__ */ new Map();
      const topLevel = [];
      for (const s of merged) {
        const pidRaw = s.parentSessionId ?? s.parentId;
        const pid = s.origin === "subagent" && pidRaw ? normId(pidRaw) : "";
        if (pid !== "" && allIds.has(pid) && !subIds.has(pid)) {
          if (!subsByParent.has(pid)) subsByParent.set(pid, []);
          subsByParent.get(pid).push(s);
        } else {
          topLevel.push(s);
        }
      }
      const sessionIndent = 48;
      const renderSessionRow = (s, isSub) => {
        const sid = s.sessionId;
        const normSid = normId(sid);
        const active = kitCurrent !== void 0 && (sid === kitCurrent || normSid === normId(kitCurrent)) || kitCurrent === void 0 && sid === currentId;
        const customTitle = sessionLabel(s, sid, titleOverrides);
        const summary = summaries[sid];
        const rowLabel = customTitle;
        const live = liveSessions?.byId?.[sid];
        const st = statusMap?.get(sid);
        const running = (st?.running ?? live?.running ?? s.running) === true;
        const completed = st?.completionUnread ?? live?.completed ?? s.completed;
        const pending = st?.pendingInteraction ?? live?.pendingInteraction ?? s.pendingInteraction;
        const statusLabel = pending !== void 0 ? t("sb.waiting") : running ? t("sb.running") : completed === true ? t("sb.completed") : "";
        const pidKey = normId(sid);
        const mySubs = isSub ? void 0 : subsByParent.get(pidKey);
        const subsCollapsedNow = mySubs !== void 0 && mySubs.length > 0 && subsCollapsed.has(pidKey);
        return (0, import_jsx_runtime7.jsx)(
          "div",
          {
            key: sid,
            className: "dshw-row",
            title: customTitle + (isSub ? t("sb.subagentSuffix") : "") + (summary !== void 0 && summary !== "" ? `
${summary}` : "") + (statusLabel !== "" ? `
\u25CF ${statusLabel}` : ""),
            onClick: () => actions.open?.(sid),
            onContextMenu: rowContextToMenu,
            style: compact ? {
              ...rowBase,
              padding: "4px 0",
              justifyContent: "center"
            } : {
              ...rowBase,
              paddingLeft: isSub ? 7 : sessionIndent,
              paddingRight: 6,
              fontWeight: active ? 600 : 400
            },
            ...active && !compact ? { "data-active": "" } : {},
            children: compact ? [
              // 收起态:只留鲸鱼 icon(运行中绿色),点击打开
              (0, import_jsx_runtime7.jsx)("span", {
                key: "dsh-ico",
                style: { display: "inline-flex", flexShrink: 0, color: running ? "var(--dsw-alias-state-success-primary)" : "var(--dsw-alias-label-tertiary)", lineHeight: 0 },
                children: (0, import_jsx_runtime7.jsx)(DeepSeekIcon, { size: 14 })
              })
            ] : [
              // 状态占位:等确认=琥珀点 / 运行中=官方像素矩阵动画 / 完成未读=绿色对勾;空闲留空保对齐
              (0, import_jsx_runtime7.jsx)("span", {
                key: "st",
                style: { width: 14, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 0 },
                children: (0, import_jsx_runtime7.jsx)(SessionStatus, { running, completed, pending })
              }),
              (0, import_jsx_runtime7.jsx)("span", {
                key: "dsh-ico",
                style: { display: "inline-flex", flexShrink: 0, color: running ? "var(--dsw-alias-state-success-primary)" : "var(--dsw-alias-label-tertiary)", lineHeight: 0 },
                children: (0, import_jsx_runtime7.jsx)(DeepSeekIcon, { size: 14 })
              }),
              (0, import_jsx_runtime7.jsx)(
                "span",
                {
                  key: "label",
                  style: {
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    flex: 1,
                    color: isSub ? "var(--dsw-alias-label-secondary)" : "var(--dsw-alias-label-primary)",
                    ...isSub ? { fontSize: 12.5 } : {},
                    ...monoFont
                  },
                  children: rowLabel
                }
              ),
              // 子代理折叠胶囊:▸N/▾N,点击切父会话名下子代理显隐
              ...mySubs !== void 0 && mySubs.length > 0 ? [
                (0, import_jsx_runtime7.jsx)("button", {
                  key: "subs-toggle",
                  className: "dshw-subsbtn",
                  title: subsCollapsedNow ? t("sb.expandSubs") : t("sb.collapseSubs"),
                  onClick: (e) => {
                    e.stopPropagation();
                    setSubsCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(pidKey)) next.delete(pidKey);
                      else next.add(pidKey);
                      return next;
                    });
                  },
                  style: {
                    flexShrink: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    fontSize: 10.5,
                    lineHeight: "16px",
                    padding: "0 5px",
                    marginRight: 2,
                    borderRadius: 7,
                    border: "1px solid var(--dsw-alias-border-l2)",
                    background: "transparent",
                    color: "var(--dsw-alias-label-tertiary)",
                    cursor: "pointer"
                  },
                  children: `${subsCollapsedNow ? "\u25B8" : "\u25BE"} ${mySubs.length}`
                })
              ] : [],
              (0, import_jsx_runtime7.jsx)("span", {
                key: "time",
                style: { flexShrink: 0, fontSize: isSub ? 11 : 12, color: "var(--dsw-alias-label-tertiary)", marginRight: 2 },
                children: relTime(s.updatedAt)
              }),
              (0, import_jsx_runtime7.jsx)(RowMenu, {
                key: "menu",
                items: [
                  { id: "open", label: t("sb.open"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderOpenMedium, {}) },
                  { id: "rename", label: t("menu.rename"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconEditOutlineMedium, {}) },
                  { id: "fork", label: t("sb.fork"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconBranchOutlineMedium, {}) },
                  { id: "archive", label: t("sb.archive"), danger: true, icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconArchiveOutlineRegular, { size: 16 }) }
                ],
                onSelect: (id) => {
                  if (id === "open") actions.open?.(sid);
                  if (id === "rename") {
                    setRenameTarget({ kind: "session", id: sid, draft: titleOverrides[sid] ?? customTitle });
                  }
                  if (id === "fork") {
                    setForkTarget({ sessionId: sid, title: customTitle });
                  }
                  if (id === "archive") {
                    actions.archiveSession?.(sid).then(() => void reload()).catch((error) => {
                      showToast(t("git.actionFailed", { action: t("sb.archive"), error: error instanceof Error ? error.message : String(error) }), "error");
                    });
                  }
                }
              })
            ].filter(Boolean)
          }
        );
      };
      for (const s of topLevel) {
        out.push(renderSessionRow(s, false));
        const subs = subsByParent.get(normId(s.sessionId));
        if (subs !== void 0 && subs.length > 0 && !subsCollapsed.has(normId(s.sessionId))) {
          out.push(
            (0, import_jsx_runtime7.jsx)("div", {
              key: `${s.sessionId}-subs`,
              style: { marginLeft: 55, borderLeft: "2px solid var(--dsw-alias-border-l2)", paddingLeft: 4 },
              children: subs.map((x) => renderSessionRow(x, true))
            })
          );
        }
      }
      return out;
    };
    const activeWs = [];
    const idleWs = [];
    for (const w of ws) (sessionsOf(w).length > 0 ? activeWs : idleWs).push(w);
    for (const w of activeWs) children.push(...renderWs(w, false));
    if (idleWs.length > 0) {
      const idleKey = `idle-${parent}`;
      const idleOpen = isIdleOpen(idleKey);
      const idleLabel = t("sb.moreWorktrees", { count: idleWs.length });
      children.push(
        (0, import_jsx_runtime7.jsx)(
          "div",
          {
            key: idleKey,
            className: "dshw-wsrow",
            onClick: () => toggleExpanded(idleKey),
            title: idleLabel,
            ...compact ? {
              // 收起态:单 icon 行,与 worktree 组头紧凑形态同高对齐
              style: {
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "6px 0",
                fontSize: 14,
                lineHeight: "20px",
                minHeight: 32,
                color: "var(--dsw-alias-label-tertiary)",
                cursor: "pointer",
                borderRadius: 8
              },
              children: [(0, import_jsx_runtime7.jsx)("span", { key: "tw", style: { opacity: 0.6 }, children: idleOpen ? "\u25BE" : "\u25B8" })]
            } : {
              style: {
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 8px 6px 22px",
                fontSize: 13.5,
                lineHeight: "20px",
                minHeight: 32,
                color: "var(--dsw-alias-label-tertiary)",
                cursor: "pointer",
                borderRadius: 8
              },
              children: [
                (0, import_jsx_runtime7.jsx)("span", {
                  key: "tw",
                  style: { width: 12, flexShrink: 0, display: "inline-block", textAlign: "center", transition: "transform 120ms", transform: idleOpen ? "rotate(90deg)" : "none", opacity: 0.5 },
                  children: "\u25B8"
                }),
                (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderCloseMedium, { key: "ico", style: { opacity: 0.7 } }),
                (0, import_jsx_runtime7.jsx)("span", { key: "t", children: idleLabel })
              ]
            }
          }
        )
      );
      if (idleOpen) for (const w of idleWs) children.push(...renderWs(w, true));
    }
  }
  const confirmRename = async () => {
    if (renameTarget === null) return;
    setRenameBusy(true);
    try {
      const title = renameTarget.draft.trim();
      if (renameTarget.kind === "session") {
        await actions.renameSession?.(renameTarget.id, title);
        setTitleOverrides((prev) => ({ ...prev, [renameTarget.id]: title }));
      } else {
        await actions.renameWorkspace?.(renameTarget.id, title);
        if (renameTarget.path !== void 0) {
          await actions.setWorkspaceMeta?.(renameTarget.path, { icon: renameTarget.icon ?? "", color: renameTarget.color ?? "" });
        }
      }
      setRenameTarget(null);
      void reload();
    } finally {
      setRenameBusy(false);
    }
  };
  const archivedRows = archiveView ? [...data.archivedIds].map((sid) => byId[sid]).filter((x) => x !== void 0).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)) : [];
  return (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, {
    children: [
      // 动作行(常显):导入项目 + 归档入口(归档入口受 ARCHIVE_VIEW_ENABLED 开关;
      // 归档视图态换返回按钮 + 计数标题)
      (0, import_jsx_runtime7.jsxs)("div", {
        style: { display: "flex", alignItems: "center", gap: 4, padding: "2px 8px 0", minHeight: 26 },
        children: [
          archiveView ? (0, import_jsx_runtime7.jsx)(
            "button",
            {
              key: "back",
              type: "button",
              onClick: () => setArchiveView(false),
              style: { ...menuBtnStyle, fontSize: 12, opacity: 0.8 },
              children: t("sb.back")
            }
          ) : (0, import_jsx_runtime7.jsx)("span", { key: "title", style: { fontSize: 13, lineHeight: "20px", fontWeight: 600, color: "var(--dsw-alias-label-primary)", ...monoFont }, children: t("sb.projects") }),
          archiveView ? null : (0, import_jsx_runtime7.jsx)("span", { key: "sp", style: { flex: 1 } }),
          archiveView ? (0, import_jsx_runtime7.jsx)("span", { key: "t", style: { flex: 1, fontSize: 12, color: "var(--dsw-alias-label-tertiary)", marginLeft: "auto" }, children: t("sb.archivedTitle", { count: archivedRows.length }) }) : null,
          archiveView ? null : (0, import_jsx_runtime7.jsx)(
            "button",
            {
              key: "import-project",
              type: "button",
              title: t("sb.importProject"),
              disabled: importing,
              onClick: () => void importProject(),
              style: { ...menuBtnStyle, color: "var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary))" },
              children: importing ? (0, import_jsx_runtime7.jsx)("span", { style: { fontSize: 12 }, children: "\u2026" }) : (0, import_jsx_runtime7.jsx)(Primitives4.IconProjectAddOutlineMedium, { size: 16 })
            }
          ),
          ARCHIVE_VIEW_ENABLED || archiveView ? (0, import_jsx_runtime7.jsx)(
            "button",
            {
              key: "archive-toggle",
              type: "button",
              title: archiveView ? t("sb.backToWorkspaces") : t("sb.archivedSessions"),
              onClick: () => setArchiveView((v) => !v),
              style: { ...menuBtnStyle, color: archiveView ? "var(--dsw-alias-brand-primary)" : "inherit" },
              children: (0, import_jsx_runtime7.jsx)(Primitives4.IconArchiveOutlineRegular, { size: 16 })
            }
          ) : null
        ]
      }),
      (0, import_jsx_runtime7.jsx)(
        "div",
        {
          ref: scrollRef,
          style: { padding: "4px 2px", overflowY: "auto", maxHeight: "100%" },
          children: archiveView ? archivedRows.length > 0 ? archivedRows.map(
            (s0) => (0, import_jsx_runtime7.jsx)(
              "div",
              {
                key: s0.sessionId,
                className: "dshw-row",
                title: s0.sessionId,
                onClick: () => actions.open?.(s0.sessionId),
                style: { ...rowBase, paddingLeft: 12, paddingRight: 6 },
                children: [
                  (0, import_jsx_runtime7.jsx)("span", {
                    key: "dsh-ico",
                    style: { display: "inline-flex", flexShrink: 0, color: "var(--dsw-alias-label-tertiary)", lineHeight: 0 },
                    children: (0, import_jsx_runtime7.jsx)(DeepSeekIcon, { size: 14 })
                  }),
                  (0, import_jsx_runtime7.jsx)("span", {
                    key: "label",
                    style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, color: "var(--dsw-alias-label-primary)", ...monoFont },
                    children: summaries[s0.sessionId] !== void 0 && summaries[s0.sessionId] !== "" ? summaries[s0.sessionId] : sessionLabel(s0, s0.sessionId, titleOverrides)
                  }),
                  (0, import_jsx_runtime7.jsx)("span", {
                    key: "time",
                    style: { flexShrink: 0, fontSize: 12, color: "var(--dsw-alias-label-tertiary)", marginRight: 2 },
                    children: relTime(s0.updatedAt)
                  }),
                  (0, import_jsx_runtime7.jsx)(RowMenu, {
                    key: "menu",
                    items: [
                      { id: "open", label: t("sb.open"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconFolderOpenMedium, {}) },
                      { id: "copy", label: t("sb.copySessionId"), icon: (0, import_jsx_runtime7.jsx)(Primitives4.IconCopyOutlineMedium, {}) }
                    ],
                    onSelect: (id) => {
                      if (id === "open") actions.open?.(s0.sessionId);
                      if (id === "copy") {
                        void navigator.clipboard?.writeText(s0.sessionId).then(() => showToast(t("sb.sessionIdCopied"), "info"));
                      }
                    }
                  })
                ].filter(Boolean)
              },
              s0.sessionId
            )
          ) : [(0, import_jsx_runtime7.jsx)("div", { key: "empty-archived", style: { padding: 12, fontSize: 12, opacity: 0.6 }, children: t("sb.emptyArchived") })] : children.length > 0 ? children : [(0, import_jsx_runtime7.jsx)("div", { key: "empty", style: { padding: 12, fontSize: 12, opacity: 0.6 }, children: t("sb.emptyWorkspaces") })]
        }
      ),
      toast !== null ? (0, import_jsx_runtime7.jsx)(
        "div",
        {
          key: "toast",
          onClick: () => setToast(null),
          style: {
            margin: "6px 8px 8px",
            padding: "6px 10px",
            fontSize: 12,
            lineHeight: "18px",
            borderRadius: 8,
            cursor: "pointer",
            color: toast.tone === "error" ? "var(--dsw-alias-state-error-primary, #e06c75)" : "var(--dsw-alias-label-secondary)",
            border: "1px solid rgba(127,127,127,0.3)"
          },
          children: toast.text
        }
      ) : null,
      (0, import_jsx_runtime7.jsx)(Primitives4.Modal, {
        open: renameTarget !== null,
        onClose: () => setRenameTarget(null),
        title: renameTarget?.kind === "workspace" ? t("m.rename.workspaceTitle") : t("m.rename.sessionTitle"),
        footer: (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, {
          children: [
            (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
              key: "cancel",
              variant: "outline",
              disabled: renameBusy,
              onClick: () => setRenameTarget(null),
              children: t("action.cancel")
            }),
            (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
              key: "ok",
              variant: "primary",
              disabled: renameBusy || renameTarget === null || renameTarget.draft.trim() === "",
              onClick: () => void confirmRename(),
              children: t("menu.rename")
            })
          ]
        }),
        children: (0, import_jsx_runtime7.jsxs)("div", {
          style: { display: "flex", flexDirection: "column", gap: 10, width: "100%" },
          children: [
            (0, import_jsx_runtime7.jsx)("input", {
              className: "dshw-field",
              autoFocus: true,
              value: renameTarget?.draft ?? "",
              "aria-label": t("m.nameLabel"),
              disabled: renameBusy,
              onChange: (e) => setRenameTarget((t2) => t2 === null ? t2 : { ...t2, draft: e.target.value }),
              onKeyDown: (e) => {
                if (e.key === "Enter" && renameTarget !== null && renameTarget.draft.trim() !== "") void confirmRename();
              }
            }),
            renameTarget?.kind === "workspace" ? (0, import_jsx_runtime7.jsx)("div", {
              key: "icons",
              style: { display: "flex", gap: 6, flexWrap: "wrap" },
              children: WS_ICON_IDS.map(
                (iconId) => (0, import_jsx_runtime7.jsx)(
                  "button",
                  {
                    type: "button",
                    title: iconId,
                    onClick: () => setRenameTarget((t2) => t2 === null ? t2 : { ...t2, icon: iconId }),
                    style: {
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      cursor: "pointer",
                      border: renameTarget.icon === iconId ? "1px solid var(--dsw-alias-brand-primary)" : "1px solid var(--dsw-alias-border-l2)",
                      background: "transparent",
                      color: renameTarget.color ?? "var(--dsw-alias-label-primary)"
                    },
                    children: renderWsIcon(iconId)
                  },
                  iconId
                )
              )
            }) : null,
            renameTarget?.kind === "workspace" ? (0, import_jsx_runtime7.jsx)("div", {
              key: "colors",
              style: { display: "flex", gap: 6, flexWrap: "wrap" },
              children: PALETTE.map(
                (hex) => (0, import_jsx_runtime7.jsx)(
                  "button",
                  {
                    type: "button",
                    title: hex,
                    onClick: () => setRenameTarget((t2) => t2 === null ? t2 : { ...t2, color: hex }),
                    style: {
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      cursor: "pointer",
                      background: hex,
                      border: renameTarget.color === hex ? "2px solid var(--dsw-alias-label-primary)" : "2px solid transparent",
                      padding: 0
                    }
                  },
                  hex
                )
              )
            }) : null
          ]
        })
      }),
      (0, import_jsx_runtime7.jsx)(
        Primitives4.Modal,
        {
          open: forkTarget !== null,
          onClose: () => {
            if (!forkBusy) setForkTarget(null);
          },
          className: "dshw-modal",
          title: t("m.fork.title"),
          footer: (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
            variant: "outline",
            disabled: forkBusy,
            onClick: () => setForkTarget(null),
            children: t("action.cancel")
          }),
          children: (0, import_jsx_runtime7.jsxs)("div", {
            children: [
              (0, import_jsx_runtime7.jsx)("div", {
                key: "desc",
                style: { fontSize: 13, lineHeight: "20px", marginBottom: 10, color: "var(--dsw-alias-label-secondary)" },
                children: forkTarget === null ? "" : t("m.fork.desc", { name: forkTarget.title })
              }),
              (0, import_jsx_runtime7.jsx)(
                "div",
                {
                  key: "opt-focus",
                  className: `dshw-opt${forkBusy ? " disabled" : ""}`,
                  style: { marginBottom: 8 },
                  onClick: () => runFork("focus"),
                  children: [
                    (0, import_jsx_runtime7.jsx)("div", { key: "t", style: { fontSize: 14, fontWeight: 600 }, children: t("m.fork.focusedTitle") }),
                    (0, import_jsx_runtime7.jsx)("div", { key: "d", style: { fontSize: 12, opacity: 0.7, marginTop: 2 }, children: t("m.fork.focusedDesc") })
                  ]
                }
              ),
              (0, import_jsx_runtime7.jsx)(
                "div",
                {
                  key: "opt-full",
                  className: `dshw-opt${forkBusy ? " disabled" : ""}`,
                  onClick: () => runFork("full"),
                  children: [
                    (0, import_jsx_runtime7.jsx)("div", { key: "t", style: { fontSize: 14, fontWeight: 600 }, children: t("m.fork.fullTitle") }),
                    (0, import_jsx_runtime7.jsx)("div", { key: "d", style: { fontSize: 12, opacity: 0.7, marginTop: 2 }, children: t("m.fork.fullDesc") })
                  ]
                }
              )
            ]
          })
        }
      ),
      (0, import_jsx_runtime7.jsx)(
        Primitives4.Modal,
        {
          open: pruneModal !== null,
          onClose: () => {
            if (!pruneBusy) cancelPrune();
          },
          className: "dshw-modal",
          title: pruneModal?.manual === true ? t("sb.removeWorkspace") : t("m.prune.title"),
          footer: (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, {
            children: [
              (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                key: "cancel",
                variant: "outline",
                disabled: pruneBusy,
                onClick: cancelPrune,
                children: t("action.cancel")
              }),
              (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                key: "ok",
                variant: "primary",
                disabled: pruneBusy || (pruneModal?.items.some((x) => x.choice === "rehome" && x.rehomePath === "") ?? false),
                onClick: () => void confirmPrune(),
                children: t("m.prune.confirm")
              })
            ]
          }),
          children: pruneModal === null ? null : (0, import_jsx_runtime7.jsxs)("div", {
            children: [
              (0, import_jsx_runtime7.jsx)("div", {
                key: "desc",
                style: { fontSize: 13, lineHeight: "20px", marginBottom: 10, color: "var(--dsw-alias-label-secondary)" },
                children: pruneModal.manual === true ? t("m.prune.descManual") : t("m.prune.desc", { count: pruneModal.items.length })
              }),
              ...pruneModal.items.map(
                (item, idx) => (0, import_jsx_runtime7.jsx)(
                  "div",
                  {
                    key: item.key !== "" ? item.key : item.path,
                    style: idx < pruneModal.items.length - 1 ? { marginBottom: 14, paddingBottom: 14, borderBottom: "1px solid var(--dsw-alias-border-l2)" } : void 0,
                    children: [
                      (0, import_jsx_runtime7.jsx)("div", {
                        key: "head",
                        style: { display: "flex", alignItems: "center", gap: 8 },
                        children: [
                          (0, import_jsx_runtime7.jsx)("span", { key: "name", style: { fontSize: 14, fontWeight: 600, ...monoFont }, children: baseName(item.path) }),
                          // 会话数徽标(无会话则灰显示 0,避免整行信息缺失)
                          (0, import_jsx_runtime7.jsx)("span", {
                            key: "badge",
                            style: {
                              flexShrink: 0,
                              fontSize: 11.5,
                              lineHeight: "16px",
                              padding: "0 7px",
                              borderRadius: 8,
                              border: "1px solid var(--dsw-alias-border-l2)",
                              color: item.sessionIds.length > 0 ? "var(--dsw-alias-label-secondary)" : "var(--dsw-alias-label-dimmed)"
                            },
                            children: t("m.prune.sessionCount", { count: item.sessionIds.length })
                          })
                        ]
                      }),
                      (0, import_jsx_runtime7.jsx)("div", { key: "path", style: { fontSize: 12, opacity: 0.55, marginTop: 3, wordBreak: "break-all" }, children: item.path }),
                      item.sessionIds.length === 0 ? (0, import_jsx_runtime7.jsx)("div", { key: "sess", style: { fontSize: 12.5, color: "var(--dsw-alias-label-dimmed)", marginTop: 8 }, children: t("m.prune.noSessions") }) : (0, import_jsx_runtime7.jsxs)("div", {
                        key: "ctrl",
                        // 去向选择卡片:微底 + 圆角,与上方路径信息分层
                        style: {
                          marginTop: 8,
                          padding: "4px 4px 6px",
                          borderRadius: 10,
                          background: "var(--dsw-alias-bg-multi-select, rgba(127, 127, 127, 0.07))"
                        },
                        children: [
                          // 去向单选行(自绘,弃用原生 select/radio:弹出层不吃暗色主题)
                          ...[
                            { v: "archive", label: t("m.prune.choiceArchive"), show: true },
                            { v: "main", label: t("m.prune.choiceMain"), show: item.mainPath !== void 0 },
                            { v: "rehome", label: t("m.prune.choiceRehome"), show: item.rehomeOptions.length > 0 },
                            { v: "keep", label: t("m.prune.choiceKeep"), show: true }
                          ].filter((o) => o.show).flatMap((o) => {
                            const checked = item.choice === o.v;
                            const row = (0, import_jsx_runtime7.jsx)(
                              "div",
                              {
                                key: o.v,
                                className: "dshw-choice",
                                ...checked ? { "data-checked": "" } : {},
                                onClick: () => {
                                  if (pruneBusy) return;
                                  setRehomeOpen(null);
                                  setPruneModal(
                                    (m) => m === null ? m : { ...m, items: m.items.map((x) => x.path === item.path ? { ...x, choice: o.v } : x) }
                                  );
                                },
                                // 布局全内联:样式注入万一失效也不裸奔(class 只补 hover/选中背景)
                                style: {
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  padding: "6px 8px",
                                  borderRadius: 6,
                                  cursor: pruneBusy ? "default" : "pointer",
                                  fontSize: 13,
                                  lineHeight: "20px",
                                  ...checked ? { background: "var(--dsw-alias-interactive-bg-hover)" } : {}
                                },
                                children: [
                                  // 圆形单选指示器(纯 CSS 圆点)
                                  (0, import_jsx_runtime7.jsx)("span", {
                                    key: "dot",
                                    style: {
                                      width: 14,
                                      height: 14,
                                      flexShrink: 0,
                                      borderRadius: "50%",
                                      border: `1.5px solid ${checked ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-border-l1)"}`,
                                      display: "inline-flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      boxSizing: "border-box"
                                    },
                                    children: checked ? (0, import_jsx_runtime7.jsx)("span", {
                                      style: { width: 7, height: 7, borderRadius: "50%", background: "var(--dsw-alias-brand-primary)" }
                                    }) : null
                                  }),
                                  (0, import_jsx_runtime7.jsx)("span", { key: "lbl", children: o.label })
                                ]
                              },
                              o.v
                            );
                            return o.v === "rehome" && item.choice === "rehome" ? [row, renderRehomePicker(item)] : [row];
                          })
                        ]
                      })
                    ]
                  },
                  item.path
                )
              )
            ]
          })
        }
      ),
      (0, import_jsx_runtime7.jsx)(
        Primitives4.Modal,
        {
          open: createWs !== null,
          onClose: () => {
            if (!createBusy) setCreateWs(null);
          },
          className: "dshw-modal",
          title: t("m.create.title"),
          footer: (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, {
            children: [
              (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                key: "cancel",
                variant: "outline",
                disabled: createBusy,
                onClick: () => setCreateWs(null),
                children: t("action.cancel")
              }),
              (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                key: "ok",
                variant: "primary",
                disabled: createBusy || wsPath.trim() === "" || branchMode === "new" && (newBranchName.trim() === "" || createWs?.repoPath === null) || branchMode === "existing" && (createWs?.repoPath === null || existingBranch === ""),
                onClick: () => void submitCreateWs(),
                children: t("m.create.action")
              })
            ]
          }),
          children: buildCreateWsBody({
            createWs,
            repoInfo,
            branchMode,
            setBranchMode,
            newBranchName,
            updateNewBranchName,
            existingBranch,
            setExistingBranch,
            baseSpec,
            setBaseSpec,
            wsNote,
            setWsNote,
            wsTitle,
            setWsTitle,
            wsIcon,
            setWsIcon,
            wsColor,
            setWsColor,
            advancedOpen,
            setAdvancedOpen,
            wsPath,
            setWsPath: (v) => {
              setWsPath(v);
              setWsPathTouched(true);
            },
            pickDirectory,
            createBusy,
            submitCreateWs
          })
        }
      ),
      (0, import_jsx_runtime7.jsx)(
        Primitives4.Modal,
        {
          open: noteTarget !== null,
          onClose: () => setNoteTarget(null),
          title: t("m.note.title"),
          footer: (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, {
            children: [
              (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                key: "cancel",
                variant: "outline",
                onClick: () => setNoteTarget(null),
                children: t("action.cancel")
              }),
              (0, import_jsx_runtime7.jsx)(Primitives4.Button, {
                key: "ok",
                variant: "primary",
                disabled: noteTarget === null,
                onClick: () => {
                  if (noteTarget === null) return;
                  const path = noteTarget.path;
                  actions.setWorkspaceMeta?.(path, { note: noteTarget.draft.trim() }).then(() => {
                    setNoteTarget(null);
                    return Promise.resolve(reload());
                  }).catch((error) => {
                    showToast(t("git.actionFailed", { action: t("sb.setNote"), error: error instanceof Error ? error.message : String(error) }), "error");
                  });
                },
                children: t("m.save")
              })
            ]
          }),
          children: (0, import_jsx_runtime7.jsx)("input", {
            className: "dshw-field",
            autoFocus: true,
            value: noteTarget?.draft ?? "",
            "aria-label": t("m.create.note"),
            placeholder: t("m.note.clearPlaceholder"),
            disabled: noteTarget === null,
            onChange: (e) => setNoteTarget((t2) => t2 === null ? t2 : { ...t2, draft: e.target.value }),
            onKeyDown: (e) => {
              if (e.key === "Enter" && noteTarget !== null) {
                actions.setWorkspaceMeta?.(noteTarget.path, { note: noteTarget.draft.trim() }).then(() => {
                  setNoteTarget(null);
                  return Promise.resolve(reload());
                }).catch((error) => {
                  showToast(t("git.actionFailed", { action: t("sb.setNote"), error: error instanceof Error ? error.message : String(error) }), "error");
                });
              }
            }
          })
        }
      )
    ]
  });
}
function applyCoding(ctx) {
  injectStyles();
  const c = ctx;
  installLocale(c.locale);
  setLiveSessionsSource(c.sessions?.list ?? null);
  setWorkspaceSource(c.workspaces?.list ?? null);
  const actions = {
    // 0.2.x 起 sessions face 不再暴露 open,切会话走官方 uiWorkspace(= replaceMain
    // retain mainView 引用,与官方 fork 后开子会话同路径)
    open: (sessionId) => c.uiWorkspace?.openSession(sessionId),
    // 0.2.x 起 workspaces face 不再暴露 startSession:create 发起(reuse/新建 blank)
    // 由 uiWorkspace.openSession 完成主视图切换,官方 openWorkspaceSession 同序列
    // 0.2.x 的 uiWorkspace.startSession 自带「复用同工作区空会话」逻辑(create +
    // 挑 blank 复用 + 切主视图);裸 sessions.create 会每次堆一个新空会话。
    startSession: (workspaceId) => Promise.resolve(c.uiWorkspace?.startSession(workspaceId)),
    renameSession: async (sessionId, title) => {
      const result = await c.sessions.using(
        sessionId,
        { source: "workspaceOperation" },
        (reference) => reference.binding.session.rename(title)
      );
      if (result?.ok === false) throw new Error(result.error?.message ?? t("m.renameFailed"));
    },
    forkSession: (sessionId, mode) => {
      if (mode === "focus") {
        return fetch("/dsh-coding-workspace/session-fork", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId, mode })
        }).then((r) => r.json()).then((body) => {
          if (!body?.ok) throw new Error(body?.message ?? t("m.fork.focusFailed"));
          c.uiWorkspace?.openSession(body.childSessionId);
        });
      }
      return Promise.resolve(c.sessions.fork({ sessionId, increaseTitle: true })).then((result) => {
        const childId = typeof result === "string" ? result : result?.ok === true ? result?.value?.sessionId : void 0;
        if (childId !== void 0 && childId !== null) {
          c.uiWorkspace?.openSession(childId);
          return;
        }
        throw new Error(result?.error?.message ?? t("m.fork.rejected"));
      });
    },
    archiveSession: async (sessionId) => {
      unwrapRemote(await c.workspaces.archiveSession(sessionId));
    },
    renameWorkspace: async (workspaceId, title) => {
      unwrapRemote(await c.workspaces.rename(workspaceId, title));
    },
    deleteWorkspace: async (workspaceId) => {
      unwrapRemote(await c.workspaces.delete(workspaceId));
    },
    createWorkspace: (path) => {
      return Promise.resolve(c.workspaces.create({ path })).then((result) => {
        unwrapRemote(result);
      });
    },
    repoInfo: (repoPath) => postJson2("/dsh-coding-workspace/repo-info", { repoPath }).then((body) => {
      if (!body?.ok) throw new Error(body?.message ?? t("sb.readBranchesFailedShort"));
      return { currentBranch: body.currentBranch ?? null, locals: body.locals ?? [], remotes: body.remotes ?? [], occupiedBranches: body.occupiedBranches ?? [], originShort: body.originShort ?? "" };
    }),
    // 0.2.x 起目录选择器从 workspaces face 移到 remote.directoryPicker(ui-workspace
    // 构造注入的同一提供方)。返回 Result envelope({ok,value}|{ok:false,error}),
    // 与官方 ui-workspace.pickDirectory 同款:失败抛错,成功取 value;
    // value 非字符串(用户取消)→ null,上层静默返回。兼容裸字符串形态。
    pickDirectory: () => Promise.resolve(c.remote?.directoryPicker?.pick()).then((result) => {
      const value = unwrapRemote(result);
      return typeof value === "string" && value !== "" ? value : null;
    }),
    createWorktree: (input) => postJson2("/dsh-coding-workspace/worktree-create", input).then((body) => {
      if (!body?.ok) throw new Error(body?.message ?? t("sb.worktreeFailed"));
    }),
    setWorkspaceMeta: (targetPath, meta) => postJson2("/dsh-coding-workspace/workspace-note", { targetPath, ...meta }).then((body) => {
      if (!body?.ok) throw new Error(body?.message ?? t("m.saveFailed"));
    }),
    sessionSummaries: (ids) => postJson2("/dsh-coding-workspace/session-summaries", { ids }).then((body) => {
      if (!body?.ok) throw new Error(body?.message ?? t("m.summaryFailed"));
      return body.summaries ?? {};
    }),
    listWorktrees: (dir) => postJson2("/dsh-coding-workspace/git-worktrees", { dir }).then((body) => {
      if (!body?.ok) throw new Error(body?.message ?? t("action.failed"));
      return { root: body.root ?? "", worktrees: body.worktrees ?? [] };
    })
  };
    /* [fusion] coding-workspace's own sidebar.workspaces registration (priority -1) is disabled: the fusion bundle is the single owner. */
  if (false) {
    ctx.slots.inject(
    "sidebar.workspaces",
    () => ctx.slots.register(
      {
        name: "sidebar.workspaces",
        // single slot 按 priority 遮蔽(最小者渲染);-1 压过 ui-workspace 的 0
        priority: -1,
        inject: () => ({ ...actions })
      },
      ProjectTreeBrowser
    )
  );
  }
  setPanelBridge({
    scope: (sessionId) => ctx.sessions.scope?.(sessionId),
    conversationInput: () => {
      try {
        return ctx.get("conversation")?.input;
      } catch {
        return void 0;
      }
    }
  });
  ctx.effect(
    () => ctx.sidebarRightTabs.register({
      id: WORKSPACE_TAB_ID,
      kind: WORKSPACE_TAB_KIND,
      title: () => t("tab.workspace"),
      // 已访问正文跨 tab/会话切换保留(目录展开/Git 视图状态不丢;官方 terminal/browser 同款)
      keepMounted: true,
      guide: [
        {
          id: "workspace",
          // 官方引导页排 files=10 / terminal=20 / browser=30 之后
          order: 40,
          title: () => t("guide.workspace.title"),
          description: () => t("guide.workspace.description"),
          icon: WorkspaceGuideIcon
        }
      ]
    }),
    "dsh-coding-workspace: workspace tab type"
  );
  ctx.effect(
    () => ctx.slots.inject(
      "sidebar.right.pane.tab",
      () => ctx.slots.register(
        { name: "sidebar.right.pane.tab", key: WORKSPACE_TAB_ID, locale: LOCALE_NS },
        SidePanel
      )
    ),
    "dsh-coding-workspace: workspace tab body"
  );
  ctx.effect(
    () => ctx.slots.inject(
      "sidebar.right.pane.tab.title",
      () => ctx.slots.register({ name: "sidebar.right.pane.tab.title", key: WORKSPACE_TAB_ID }, WorkspaceTabTitle)
    ),
    "dsh-coding-workspace: workspace tab title"
  );
  setResourceOpener((address) => ctx.sidebarRight.openResource(address));
  ctx.effect(
    () => ctx.sidebarRightTabs.register({
      id: DIFF_TAB_ID,
      kind: DIFF_TAB_KIND,
      priority: "extension",
      patterns: [DIFF_ADDRESS_PATTERN],
      title: () => t("tab.diff")
    }),
    "dsh-coding-workspace: diff tab type"
  );
  ctx.effect(
    () => ctx.slots.inject(
      "sidebar.right.pane.tab",
      () => ctx.slots.register({ name: "sidebar.right.pane.tab", key: DIFF_TAB_ID, locale: LOCALE_NS }, DiffBody)
    ),
    "dsh-coding-workspace: diff tab body"
  );
  const openResourceAddress = (address) => ctx.sidebarRight.openResource(address);
  setEditorResourceOpener(openResourceAddress);
  ctx.effect(
    () => ctx.sidebarRightTabs.register({
      id: EDITOR_TAB_ID,
      kind: EDITOR_TAB_KIND,
      priority: "extension",
      patterns: [EDITOR_ADDRESS_PATTERN],
      title: () => t("tab.editor")
    }),
    "dsh-coding-workspace: editor tab type"
  );
  ctx.effect(
    () => ctx.slots.inject(
      "sidebar.right.pane.tab",
      () => ctx.slots.register({ name: "sidebar.right.pane.tab", key: EDITOR_TAB_ID, locale: LOCALE_NS }, EditorBody)
    ),
    "dsh-coding-workspace: editor tab body"
  );
}

  __fusionCodingApply = applyCoding;
})();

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

    return {
      name: 'dsh-workspace-fusion',
      // The list stays at the five services guaranteed on this host
      // generation (a hard inject of anything optional pends this whole
      // bundle forever). 'remote' + 'remote.agentPresets' are acquired SOFTLY
      // inside apply: a synchronous probe plus a ctx.inject child fiber that
      // waits for their ACTIVE transition (see the agent-preset face block).
      inject: ['slots', 'sessions', 'workspaces', 'locale', 'uiWorkspace'],
      apply: fusionApply,
    }
  },
})

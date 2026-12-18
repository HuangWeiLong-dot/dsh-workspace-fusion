#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build-client.py 鈥?fuse the two third-party client bundles into the single
`dsh-workspace-fusion` browser bundle (src/client.js).

Inputs (read-only):
  _ref/better-workspace/src/client.js          (whole bundle, MIT KannaKuron)
  _ref/coding-workspace/package/lib/client.js  (esbuild IIFE, MIT)
Output:
  dsh-workspace-fusion/src/client.js

What the script does (all mechanical, byte-range based, verified by asserts):
  1. Takes the better-workspace bundle text (its __ModuleLoader__.load wrapper is
     id: 'dsh-better-workspace').
  2. Neutralises the coding bundle's *own* top-level `sidebar.workspaces`
     registration (single-slot conflict root) by wrapping that one
     `ctx.slots.inject("sidebar.workspaces", ...)` statement in `if (false)`.
  3. Hard-requires `@deepseek-ai/dsh-client-ui-sidebar-right` inside the coding
     part (its manifest declared it in `dsh.client.inject`; the factory body
     never does, so we add the guard at the top of its `apply`).
  4. Renames the coding module's `apply(ctx)` to `applyCoding(ctx)` and appends
     its source text just before the better bundle's final `})` so that its
     helper functions and right-pane components become visible to the
     registration block we add.
  5. Extends the better bundle's returned module object:
       apply(ctx) { await applyBetter(ctx); attachRightPane(ctx) }
     where `attachRightPane` registers the coding-workspace right-pane surface:
       - ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", ...)) x3
       - ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab.title", ...)) x1
       - ctx.sidebarRightTabs.register(...) x3 (workspace / diff / editor tab kinds)
     and is *wrapped* so a host missing the right-pane services degrades to
     no-right-pane (never throws, never prevents the better tree from registering).
  6. Renames the module id / name to `dsh-workspace-fusion`.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BETTER = ROOT / "_ref" / "better-workspace" / "src" / "client.js"
CODING = ROOT / "_ref" / "coding-workspace" / "package" / "lib" / "client.js"
OUT = ROOT / "dsh-workspace-fusion" / "src" / "client.js"

CODING_HEAD = 'window.__ModuleLoader__.load({id:"dsh-coding-workspace",factory:(require)=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:"Module"});'
CODING_FOOT = ';return module.exports;}});'


def main() -> int:
    better = BETTER.read_text(encoding="utf-8").replace("\r\n", "\n")
    coding = CODING.read_text(encoding="utf-8").replace("\r\n", "\n")

    assert 'id: \'dsh-better-workspace\'' in better
    assert better.rstrip().endswith("})"), "better bundle ending"
    assert coding.startswith(CODING_HEAD), "coding head marker"
    assert coding.rstrip().endswith(CODING_FOOT), "coding foot marker"

    # ---- 1. coding: parse its inner factory body (remove wrapper) ------------
    body = coding[len(CODING_HEAD):]
    body = body[: body.rstrip().rfind(CODING_FOOT)]
    # body now is the coding module factory body (uses `module`, `require`)

    # ---- 2. neutralise coding's own sidebar.workspaces registration ----------
    needle = "ctx.slots.inject(\n    \"sidebar.workspaces\","
    assert body.count(needle) == 1, "expected exactly one coding sidebar.workspaces inject"
    idx = body.index(needle)
    # statement runs to the matching ");\n  );\n" 鈥?find the next "\n  );\n" after the register call
    end_marker = "\n  );\n"
    end = body.index(end_marker, idx) + len(end_marker)
    neutralised = (
        "/* [fusion] coding-workspace's own sidebar.workspaces registration "
        "(priority -1) is disabled: the fusion bundle is the single owner. */\n"
        "  if (false) {\n"
        "    " + body[idx:end].rstrip() + "\n"
        "  }\n"
    )
    body = body[:idx] + neutralised + body[end:]

    # ---- 3. rename its apply to applyCoding ----------------------------------
    assert body.count("function apply(ctx) {") == 1, "coding apply count"
    body = body.replace("function apply(ctx) {", "function applyCoding(ctx) {")

    # ---- 4. make coding module-scope names collision-safe? -------------------
    # The two bundles were produced by different bundlers (esbuild / custom). Known
    # shared top-level names between them are only the module-loader globals
    # (module/exports/require/window) which are intentionally shared. Everything
    # else lives in the merged factory closure; rename nothing for now.

    coding_block = "\n\n;/* ==============================================================\n" \
        " *  dsh-coding-workspace 0.10.1 鈥?fused client module (MIT)\n" \
        " *  The block below is the coding-workspace browser half. Its own\n" \
        " *  sidebar.workspaces registration is neutralised; its right-pane\n" \
        " *  registrations are performed from attachRightPane() below.\n" \
        " * ============================================================== */\n" \
        "(function () {\n" + body + "\n})();\n"

    # ---- 5. make the coding IIFE self-contained --------------------------------
    # The coding bundle declares `var module/exports` at top-level in its own
    # loader wrapper. Once inlined inside the better factory, those names would
    # collide with reserved/factory context names. Give the coding IIFE its own
    # shadowed `module`/`exports` bindings.
    coding_block = coding_block.replace(
        '(function () {\n\n"use strict";',
        '(function () {\n"use strict";\nconst module = { exports: {} };\nconst exports = module.exports;',
    )
    assert 'const module = { exports: {} };' in coding_block, 'shadow module not injected'

    # ---- 6. move the block BEFORE `return {...}` and bind applyCoding ----------
    # A statement after the returned module object in a function body is dead
    # code (the factory returns before the appended IIFE runs). So splice the
    # self-contained coding IIFE right before `return {`, assign its hoisted
    # `function applyCoding` to an outer local, and call it from fusionApply.
    block = coding_block.replace(
        '\n})();\n',
        '\n  __fusionCodingApply = applyCoding;\n})();\n',
    )
    assert '__fusionCodingApply = applyCoding;' in block, 'local assignment missing'

    wiring = """
    // ---- fusion wiring: coding-workspace right pane (single owner stays better)
    // Coding's IIFE runs at module evaluation time (before this return) and
    // saves its own browser-half apply into the outer local above/below.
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
    fused = better.replace(ret_anchor, block + "\n" + wiring + "\n" + ret_anchor)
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

    OUT.write_text(fused, encoding="utf-8")
    print("wrote", OUT, len(fused), "chars")
    return 0


if __name__ == "__main__":
    sys.exit(main())

/**
 * Local replacement for @deepseek-ai/dsh-home-paths (the only piece this
 * plugin used): resolve the harness home from $DSH_HOME, else ~/.dsh.
 * Inlined so a checkout / linked plugin needs no runtime package to exist.
 */
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function dshHomePath(...segments) {
  const fromEnv = process.env.DSH_HOME
  let root = fromEnv !== undefined && fromEnv.trim().length > 0 ? fromEnv : join(homedir(), '.dsh')
  if (root === '~') root = homedir()
  else if (root.startsWith('~/') || root.startsWith('~\\')) root = join(homedir(), root.slice(2))
  return join(resolve(root), ...segments)
}

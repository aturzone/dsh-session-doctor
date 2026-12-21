/** Canonical filename matching and generation selection for one directory. */

import type { Dirent } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

// Match the versioned names from session-format/src/filename.ts. The unversioned
// legacy format is outside this scanner's scope.
const SESSION_FILE = /^session\.v([1-9]\d*)\.jsonl(\.zstd)?$/

export interface Generation {
  readonly name: string
  readonly version: number
  readonly compressed: boolean
}

/** Return the generations to audit, or undefined if this isn't a session directory. */
export function selectSession(dir: string, entries: readonly Dirent[], allGenerations = false) {
  const candidates: Generation[] = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const match = SESSION_FILE.exec(entry.name)
    if (!match) continue
    const version = Number(match[1])
    if (Number.isSafeInteger(version)) {
      candidates.push({ name: entry.name, version, compressed: match[2] !== undefined })
    }
  }
  if (candidates.length === 0) return undefined
  candidates.sort((left, right) => right.version - left.version)

  // Resolve only for the labels so a relative input still gives relative file paths.
  const absolute = resolve(dir)
  return {
    workspace: basename(dirname(absolute)),
    sessionDir: basename(absolute),
    generations: allGenerations ? candidates : candidates.slice(0, 1),
  }
}

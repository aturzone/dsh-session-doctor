#!/usr/bin/env node
/**
 * `session-doctor` CLI: read-only report of stored Harness session generations that
 * violate the current reader's turn/step/scope rules.
 * @module dsh-session-doctor/cli
 */

import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultHome, formatReport, isDirectory, scanSessions } from './scan.ts'

function usage(): string {
  return [
    'Usage: session-doctor [--home <DSH_HOME>] [--sessions-root <dir>] [--json] [--all-generations]',
    '',
    'Scans <DSH_HOME>/sessions (default $DSH_HOME or ~/.dsh) and reports session',
    'generations whose stored events violate the reader turn/step/scope rules.',
    'By default only the highest generation per session is audited; --all-generations',
    'also validates every retained predecessor.',
    'Root priority: --sessions-root, --home, $DSH_HOME, then ~/.dsh.',
    'Exit codes: 0 clean, 1 suspect generations found, 2 usage or I/O failure.',
    '',
  ].join('\n')
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      home: { type: 'string' },
      'sessions-root': { type: 'string' },
      'all-generations': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    process.stdout.write(usage())
    return
  }
  if (values.home === '') throw new Error('--home requires a non-empty directory path')
  if (values['sessions-root'] === '') throw new Error('--sessions-root requires a non-empty directory path')

  const sessionsRoot = values['sessions-root'] ?? join(values.home ?? defaultHome(), 'sessions')
  if (!await isDirectory(sessionsRoot)) throw new Error(`not a sessions directory: ${sessionsRoot}`)

  const result = await scanSessions({ sessionsRoot, allGenerations: values['all-generations'] })
  const report = values.json ? JSON.stringify(result, undefined, 2) : formatReport(result)
  process.stdout.write(`${report}\n`)
  // Let stdout drain even when a large report is piped to another process.
  process.exitCode = result.sessions.some(session => session.issues.length > 0) ? 1 : 0
}

try {
  await main()
} catch (error) {
  process.stderr.write(`session-doctor: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 2
}

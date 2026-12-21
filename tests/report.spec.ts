/** Regression tests for the human-readable preview, not the structured report. */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { formatReport, type SessionIssue, type SessionReport } from '../src/scan.ts'

function report(name: string, codes: SessionIssue['code'][]): SessionReport {
  return {
    workspace: '--work--', sessionDir: name, file: `${name}/session.v4.jsonl`,
    compressed: false, readable: true, eventCount: codes.length,
    issues: codes.map((code, seq) => ({ code, seq, detail: `detail ${seq}` })),
  }
}

const preview = Array<SessionIssue['code']>(8).fill('turn-scope')

it('keeps short reports unchanged at the preview limit', () => {
  const text = formatReport({ sessionsRoot: '.', sessions: [report('one', preview)] })
  expect(text).toContain('detail 7')
  expect(text).not.toContain('more')
})

it('counts only omitted issues, grouped in first-seen order, without changing the input', () => {
  const session = report('one', [...preview, 'step-numbering', 'invalid-row', 'step-numbering', 'turn-scope'])
  const result = { sessionsRoot: '.', sessions: [session] }
  const before = JSON.stringify(result)
  const text = formatReport(result)
  expect(text).toContain('… 4 more (step-numbering: 2, invalid-row: 1, turn-scope: 1)')
  expect(text).not.toContain('detail 8')
  expect(JSON.stringify(result)).toBe(before)
})

it('keeps counts separate by generation and does not enumerate every repeated issue', () => {
  const sessions = [
    report('one', [...preview, 'missing-header']),
    report('two', Array<SessionIssue['code']>(10_008).fill('turn-scope')),
  ]
  const text = formatReport({ sessionsRoot: '.', sessions })
  expect(text).toContain('… 1 more (missing-header: 1)')
  expect(text).toContain('… 10000 more (turn-scope: 10000)')
  expect(text.match(/detail /g)).toHaveLength(16)
})

it('keeps the CLI preview compact while --json still returns every issue', () => {
  const root = mkdtempSync(join(tmpdir(), 'session-doctor-report-'))
  try {
    const dir = join(root, '--demo--', 'broken')
    mkdirSync(dir, { recursive: true })
    const events = Array.from({ length: 11 }, (_, seq) => JSON.stringify({
      type: seq < 10 ? 'tool/call' : 'step/end', seq,
    }))
    writeFileSync(join(dir, 'session.v4.jsonl'), ['{"type":"session","version":4}', ...events].join('\n'))
    const args = [join(import.meta.dirname, '../src/cli.ts'), '--sessions-root', root]
    const compact = spawnSync(process.execPath, args, { encoding: 'utf8' })
    const json = spawnSync(process.execPath, [...args, '--json'], { encoding: 'utf8' })
    expect(compact.status).toBe(1)
    expect(compact.stdout).toContain('… 3 more (turn-scope: 2, step-end-mismatch: 1)')
    expect(json.status).toBe(1)
    const [session] = JSON.parse(json.stdout).sessions
    expect(session.issues).toHaveLength(11)
    expect(session.issues.at(-1)).toMatchObject({ code: 'step-end-mismatch', seq: 10 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

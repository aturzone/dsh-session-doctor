/** The V4 reader requires event.seq to equal its zero-based event index. */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { analyzeEvents, scanSessions } from '../src/scan.ts'

function replay(...numbers: number[]) {
  return analyzeEvents(numbers.map(seq => ({ type: 'custom/event', seq })))
}

describe('dense event sequence', () => {
  it('accepts empty logs and consecutive events, including unknown types', () => {
    expect(replay()).toEqual([])
    expect(replay(0, 1, 2, 3)).toEqual([])
  })

  it.each([
    { reason: 'a nonzero start', seqs: [3, 4], expected: 0 },
    { reason: 'a gap', seqs: [0, 1, 3, 4], expected: 2 },
    { reason: 'a duplicate', seqs: [0, 1, 1, 2], expected: 2 },
    { reason: 'a restart', seqs: [0, 1, 2, 0], expected: 3 },
    { reason: 'a negative index', seqs: [-1, 0], expected: 0 },
    { reason: 'a fractional index', seqs: [0, 1.5], expected: 1 },
  ])('reports only the first divergence for $reason', ({ seqs, expected }) => {
    const issues = replay(...seqs)
    expect(issues).toMatchObject([{ code: 'event-sequence', seq: seqs[expected], type: 'custom/event' }])
    expect(issues[0].detail).toContain(`expected seq ${expected}`)
  })

  it('continues checking scopes after a gap without renumbering the events', () => {
    const events = [
      { type: 'turn/start', seq: 0 },
      { type: 'turn/end', seq: 3 },
      { type: 'tool/call', seq: 4 },
    ]
    expect(analyzeEvents(events)).toMatchObject([
      { code: 'event-sequence', seq: 3 },
      { code: 'turn-scope', seq: 4 },
    ])
    expect(events.map(event => event.seq)).toEqual([0, 3, 4])
  })
})

it('resets numbering between generations and reports a sequence-only defect to CLI callers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'session-doctor-sequence-'))
  try {
    const session = join(root, '--demo--', 'one')
    mkdirSync(session, { recursive: true })
    writeFileSync(join(session, 'session.v3.jsonl'), [
      '{"type":"session","version":3}',
      '{"type":"turn/start","seq":0}',
      '{"type":"turn/end","seq":1}',
    ].join('\n'))
    const latest = [
      '{"type":"session","version":4}',
      '{"type":"turn/start","seq":0}',
      '',
      '{"type":"turn/end","seq":2}',
    ].join('\r\n')
    writeFileSync(join(session, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(latest)))

    const { sessions } = await scanSessions({ sessionsRoot: root, allGenerations: true })
    expect(sessions).toMatchObject([
      { version: 4, eventCount: 2, issues: [{ code: 'event-sequence', seq: 2 }] },
      { version: 3, eventCount: 2, issues: [] },
    ])
    const cli = join(import.meta.dirname, '../src/cli.ts')
    const result = spawnSync(process.execPath, [cli, '--sessions-root', root, '--json'], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    const [report] = JSON.parse(result.stdout).sessions
    expect(report.issues[0].detail).toContain('expected seq 1')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

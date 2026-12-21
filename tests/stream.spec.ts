/** Incremental JSONL scanning, physical row locations and read-only behavior. */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeEvents, decodeSessionFile, formatReport, scanSessions } from '../src/scan.ts'

let root: string
let dir: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'session-doctor-stream-'))
  dir = join(root, '--demo--', 'target')
  mkdirSync(dir, { recursive: true })
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe.each(['session.v4.jsonl', 'session.v4.jsonl.zstd'])('%s', name => {
  function store(text: string) {
    const file = join(dir, name)
    const decoded = Buffer.from(text)
    const bytes = name.endsWith('.zstd') ? zstdCompressSync(decoded) : decoded
    writeFileSync(file, bytes)
    return { file, bytes }
  }

  it('numbers malformed and scoped rows in physical order, including blank lines and CRLF', async () => {
    const { file, bytes } = store([
      '{"type":"session","version":4}',
      '',
      '{"type":"tool/call","seq":0,"line":99}',
      'bad json',
      '  ',
      '{"type":"step/start"}',
      '{"type":"turn/end","seq":1}',
    ].join('\r\n'))
    const result = await scanSessions({ sessionsRoot: root })
    const [session] = result.sessions
    expect(session.eventCount).toBe(2)
    expect(session.issues).toMatchObject([
      { code: 'turn-scope', line: 3, seq: 0 },
      { code: 'invalid-row', line: 4 },
      { code: 'invalid-row', line: 6, type: 'step/start' },
      { code: 'turn-end-without-turn', line: 7, seq: 1 },
    ])
    const report = formatReport(result)
    expect(report).toContain('line 3 seq 0 tool/call: turn-scope')
    expect(report).toContain('line 4: invalid-row: row is not valid JSON')
    expect(readFileSync(file).equals(bytes)).toBe(true)

    const decoded = decodeSessionFile(file, bytes)
    expect(decoded.issues).toEqual(session.issues.slice(1, 3))
    for (const issue of analyzeEvents(decoded.events)) expect(issue).not.toHaveProperty('line')
  })

  it('locates repeated sequence numbers by row, not by looking up the event sequence', async () => {
    store([
      '{"type":"session","version":4}',
      '{"type":"tool/call","seq":0}',
      '',
      '{"type":"tool/call","seq":0}',
    ].join('\n'))
    const { sessions } = await scanSessions({ sessionsRoot: root })
    const scoped = sessions[0].issues.filter(issue => issue.code === 'turn-scope')
    expect(scoped.map(issue => issue.line)).toEqual([2, 4])
  })

  it('reports the first missing header once rather than once per event', async () => {
    store('\n{"type":"turn/start","seq":0}\n{"type":"turn/end","seq":1}\n')
    const { sessions } = await scanSessions({ sessionsRoot: root })
    expect(sessions[0].readable).toBe(false)
    expect(sessions[0].issues).toMatchObject([{ code: 'missing-header', line: 2 }])
  })

  it('preserves split UTF-8, an open step across large rows, and the unterminated last row', async () => {
    // Put a four-byte character across a 64 KiB boundary in the decoded header.
    const prefix = '{"type":"session","version":4,"id":"'
    const id = 'x'.repeat(64 * 1024 - prefix.length - 1) + '🧭'
    store([
      `${prefix}${id}"}`,
      '{"type":"turn/start","seq":0}',
      '{"type":"step/start","seq":1,"turn":1,"step":1}',
      JSON.stringify({ type: 'assistant/message', seq: 2, data: 'あ'.repeat(100_000) }),
      '{"type":"step/end","seq":3}',
      '{"type":"turn/end","seq":4}',
      '{"type":"tool/call","seq":5}',
    ].join('\n'))
    const result = await scanSessions({ sessionsRoot: root })
    const [session] = result.sessions
    expect(session.sessionId).toBe(id)
    expect(session.eventCount).toBe(6)
    expect(session.issues).toMatchObject([{ code: 'turn-scope', line: 7, seq: 5 }])
  })
})

it('reports a bad frame without inventing a line number or losing the next session', async () => {
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), 'not a zstd frame')
  const other = join(root, '--demo--', 'unaffected')
  mkdirSync(other)
  writeFileSync(join(other, 'session.v4.jsonl'), '{"type":"session","version":4}\n')
  const result = await scanSessions({ sessionsRoot: root })
  expect(result.sessions[0]).toMatchObject({
    readable: false, eventCount: 0,
    issues: [{ code: 'invalid-row', detail: 'compressed generation is not decodable' }],
  })
  expect(result.sessions[0].issues[0]).not.toHaveProperty('line')
  expect(result.sessions[1]).toMatchObject({ readable: true, issues: [] })
})

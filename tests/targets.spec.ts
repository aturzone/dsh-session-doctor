/** Discovery must not widen a diagnostic request beyond its selected directory. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { apply } from '../src/plugin.ts'
import { formatReport, scanSessions } from '../src/scan.ts'

let root: string
let workspace: string
let target: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'session-doctor-targets-'))
  workspace = join(root, '--demo--')
  target = join(workspace, 'selected')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'session.v3.jsonl'), 'bad predecessor\n')
  writeFileSync(join(target, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from('{"type":"session","version":4}\n')))
  mkdirSync(join(workspace, 'sibling'))
  writeFileSync(join(workspace, 'sibling', 'session.v4.jsonl'), 'not JSON\n')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

it('uses a session directory directly, not its siblings, nested copies or lookalike names', async () => {
  mkdirSync(join(target, 'session.v99.jsonl'))
  mkdirSync(join(target, 'backup'))
  writeFileSync(join(target, 'backup', 'session.v5.jsonl'), 'bad backup\n')
  writeFileSync(join(target, 'session.v5.jsonl.tmp'), 'not canonical\n')
  const result = await scanSessions({ sessionsRoot: target + sep })
  expect(result.sessions).toHaveLength(1)
  expect(result.sessions[0]).toMatchObject({
    file: join(target, 'session.v4.jsonl.zstd'), workspace: '--demo--', sessionDir: 'selected',
    compressed: true, version: 4, issues: [],
  })
})

it('does not let padded or unsafe version numbers shadow the latest canonical file', async () => {
  for (const label of ['0', '09', '9007199254740992']) {
    writeFileSync(join(target, `session.v${label}.jsonl`), 'not a generation\n')
  }
  writeFileSync(join(target, 'session.v10.jsonl'), '{"type":"session","version":10}\n')
  const latest = await scanSessions({ sessionsRoot: target })
  expect(latest.sessions.map(session => session.version)).toEqual([10])
  const all = await scanSessions({ sessionsRoot: target, allGenerations: true })
  expect(all.sessions.map(session => session.version)).toEqual([10, 4, 3])
})

it('keeps relative paths and audits retained generations newest first', async () => {
  const sessionsRoot = relative(process.cwd(), target)
  const result = await scanSessions({ sessionsRoot, allGenerations: true })
  expect(result.sessionsRoot).toBe(sessionsRoot)
  expect(result.sessions.map(session => session.file)).toEqual([
    join(sessionsRoot, 'session.v4.jsonl.zstd'), join(sessionsRoot, 'session.v3.jsonl'),
  ])
  expect(formatReport(result)).toContain('generations: 2 scanned, 1 with reader-incompatible signatures')
})

it('still discovers the same sessions from a root or a workspace, without going past two levels', async () => {
  const nested = join(workspace, 'extra', 'nested')
  mkdirSync(nested, { recursive: true })
  writeFileSync(join(nested, 'session.v4.jsonl'), 'not a direct session\n')
  const fromRoot = await scanSessions({ sessionsRoot: root })
  const fromWorkspace = await scanSessions({ sessionsRoot: workspace })
  expect(fromRoot.sessions.map(session => session.sessionDir)).toEqual(['selected', 'sibling'])
  expect(fromWorkspace.sessions).toEqual(fromRoot.sessions)
})

it('distinguishes an empty selection from a clean generation', async () => {
  const empty = join(root, 'empty')
  mkdirSync(empty)
  const result = await scanSessions({ sessionsRoot: empty })
  expect(formatReport(result)).toContain('no canonical session generations found')
  expect(formatReport(result)).not.toContain('match the supported reader rules')
})

it('exposes the same optional generation selection through the registered tool', async () => {
  const registered: ToolDefinition[] = []
  const tools = { register: (tool: ToolDefinition) => registered.push(tool) }
  apply({ tools } as unknown as Context)
  const [tool] = registered
  expect(tool.name).toBe('session_doctor')
  expect(tool.parameters).toMatchObject({ properties: { allGenerations: { type: 'boolean' } } })
  const exec = { signal: new AbortController().signal } as ToolRunContext
  const latest = await tool.execute({ sessionsRoot: target }, exec)
  expect(latest).toContain('sessions: 1 scanned, 0 with reader-incompatible signatures')
  const all = await tool.execute({ sessionsRoot: target, allGenerations: true }, exec)
  expect(all).toContain('✗ --demo--/selected/session.v3.jsonl')
  expect(all).not.toContain('sibling')
})

/** Exercise the command through real stdout/stderr pipes, isolated from the user's sessions. */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultHome } from '../src/scan.ts'

let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'session-doctor-cli-'))
  mkdirSync(join(home, 'sessions'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

function cli(...args: string[]) {
  return spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], {
    cwd: home,
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  })
}

it('resolves the OS home instead of the working directory when HOME is unset', () => {
  vi.stubEnv('DSH_HOME', undefined)
  vi.stubEnv('HOME', undefined)
  expect(defaultHome()).toBe(join(homedir(), '.dsh'))
})

it('prints help without scanning', () => {
  const result = cli('-h')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('Usage: session-doctor')
  expect(result.stdout).not.toContain('session root:')
})

it.each([
  { args: ['--home', ''] },
  { args: ['--home'] },
  { args: ['--sessions-root'] },
  { args: ['--home', '--all-generations'] },
  { args: ['--sessions-root', '--json'] },
  { args: ['--sessions-root', ''] },
  { args: ['--unknown'] },
])('rejects $args without starting a scan', ({ args }) => {
  const result = cli(...args)
  expect(result.status).toBe(2)
  expect(result.stderr).toContain(args[0])
  expect(result.stdout).toBe('')
})

it('does not report a missing or non-directory root as clean', () => {
  const file = join(home, 'not a directory')
  writeFileSync(file, '')
  for (const args of [['--sessions-root', file], ['--home', join(home, 'missing')]]) {
    const result = cli(...args)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain(args[1])
    expect(result.stdout).toBe('')
  }
  expect(cli('--home', home).status).toBe(0)
})

it('honors explicit roots and homes ahead of the ambient DSH_HOME', () => {
  const otherHome = join(home, 'other home')
  const otherRoot = join(otherHome, 'sessions')
  const explicit = join(home, 'selected root')
  mkdirSync(otherRoot, { recursive: true })
  mkdirSync(explicit)
  const fromHome = cli('--home', otherHome, '--json')
  expect(JSON.parse(fromHome.stdout).sessionsRoot).toBe(otherRoot)
  const fromRoot = cli('--sessions-root', explicit, '--home', otherHome, '--json')
  expect(JSON.parse(fromRoot.stdout).sessionsRoot).toBe(explicit)
  const missing = cli('--home', otherHome, '--sessions-root', join(home, 'missing'))
  expect(missing.status).toBe(2)
  expect(missing.stdout).toBe('')
})

it('accepts a dash-prefixed path after an equals sign', () => {
  const workspace = '--work--'
  mkdirSync(join(home, workspace))
  const result = cli(`--sessions-root=${workspace}`, '--json')
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({ sessionsRoot: workspace, sessions: [] })
})

it('writes the complete JSON report before returning a suspect exit code', () => {
  const workspace = join(home, 'sessions', '--work--')
  const dir = join(workspace, 'one')
  mkdirSync(dir, { recursive: true })
  const events = Array.from({ length: 3000 }, (_, seq) => JSON.stringify({ seq, type: 'tool/call' }))
  writeFileSync(join(dir, 'session.v3.jsonl'), ['{"type":"session","version":3}', ...events].join('\n'))
  writeFileSync(join(dir, 'session.v4.jsonl'), '{"type":"session","version":4}\n')

  expect(cli().status).toBe(0)
  const result = cli('--sessions-root', workspace, '--all-generations', '--json')
  expect(result.status).toBe(1)
  const report = JSON.parse(result.stdout)
  expect(report.sessionsRoot).toBe(workspace)
  expect(report.sessions).toHaveLength(2)
  expect(report.sessions[1].issues).toHaveLength(events.length)
  expect(report.sessions[1].issues.at(-1).seq).toBe(events.length - 1)
})

/** Exercise the packed artifact as a local consumer, not the source checkout. */

import assert from 'node:assert/strict'
import { execSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Use the checkout's installed peers, but require an actual tarball install for
// session-doctor. A separate package scope avoids resolving a self-reference.
const consumer = mkdtempSync(join(import.meta.dirname, '..', '.package-test-'))
const sessions = join(consumer, 'sessions')
const options = { cwd: consumer, encoding: 'utf8', env: { ...process.env, DSH_HOME: consumer } }

after(() => rmSync(consumer, { recursive: true, force: true }))

before(() => {
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'doctor-consumer', private: true }))
  execSync('npm pack .. --offline --ignore-scripts --silent', options)
  const archives = readdirSync(consumer).filter(name => name.endsWith('.tgz'))
  assert.equal(archives.length, 1, 'expected one local tarball')
  renameSync(join(consumer, archives[0]), join(consumer, 'plugin.tgz'))
  execSync('npm install ./plugin.tgz --offline --ignore-scripts --legacy-peer-deps --no-audit --no-fund --no-package-lock', options)

  const dir = join(sessions, '--fixture--', 'one')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v4.jsonl'), '{"type":"session","version":4}\n{"seq":0,"type":"tool/call"}\n')
})

test('the installed bin runs a scan with its bundled chunks', () => {
  const cmd = process.platform === 'win32'
    ? '.\\node_modules\\.bin\\session-doctor.cmd --json'
    : './node_modules/.bin/session-doctor --json'
  const result = spawnSync(cmd, { ...options, shell: true })
  assert.equal(result.status, 1, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.sessionsRoot, sessions)
  assert.equal(report.sessions.length, 1)
  assert.equal(report.sessions[0].issues[0].code, 'turn-scope')
})

test('the bundled row names the installed plugin and the tool can execute', async () => {
  const plugin = join(consumer, 'node_modules', '@aturdana', 'dsh-session-doctor')
  const manifest = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8'))
  const patch = readFileSync(join(plugin, manifest.dsh.bundle.patch), 'utf8')
  // Check this bundle's single literal name, not the full Cordis patch language.
  const name = patch.match(/^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/m)?.[1]
  assert.equal(name, manifest.name, 'the bundle must load this scoped package')

  const fromConsumer = createRequire(join(consumer, 'package.json'))
  const entry = fromConsumer.resolve(name)
  const { apply } = await import(pathToFileURL(entry).href)
  const tools = []
  apply({ tools: { register: tool => tools.push(tool) } })
  assert.deepEqual(tools.map(tool => tool.name), ['session_doctor'])
  const text = await tools[0].execute({ sessionsRoot: sessions }, { signal: new AbortController().signal })
  assert.match(text, /turn-scope/)
  assert.match(text, /--fixture--\/one/)
})

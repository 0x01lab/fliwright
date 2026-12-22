import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from './dev.mjs'

function fixture() {
  const events = []
  const session = createSession({
    async patch(previous, next) {
      events.push(`patch ${previous} -> ${next}`)
      if (next === 'unsupported') throw new Error('cannot load')
      return next.startsWith('view')
    },
    async build(next) {
      events.push(`build ${next}`)
      if (next === 'broken') throw new Error('invalid Swift')
    },
    async launch() {
      events.push('launch')
      return { alive: () => true, stop: async () => events.push('stop') }
    },
    warn() {},
  })
  return { session, events }
}

test('consecutive view edits keep the running process and compare against the last applied edit', async () => {
  const { session, events } = fixture()
  await session.update('initial')
  await session.update('view1')
  await session.update('view2')
  assert.deepEqual(events, ['build initial', 'launch', 'patch initial -> view1', 'patch view1 -> view2'])
})

test('build failure keeps the working app, next incompatible edit rebuilds before stopping it', async () => {
  const { session, events } = fixture()
  await session.update('initial')
  await assert.rejects(session.update('broken'), /invalid Swift/)
  await session.update('unsupported')
  assert.deepEqual(events, ['build initial', 'launch', 'patch initial -> broken', 'build broken',
    'patch initial -> unsupported', 'build unsupported', 'stop', 'launch'])
})

test('Xcode helper accepts body and helper edits but rejects structural or mixed edits', {
  skip: process.platform !== 'darwin',
}, async t => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const { prepareHelper } = await import('./dev.mjs')
  const dir = mkdtempSync(`${tmpdir()}/studio-views-`)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const tool = `${dir}/views`
  await prepareHelper(tool)
  const source = `import SwiftUI
struct Example: View {
    @State private var count = 1
    var body: some View { label.padding(5) }
    private var label: some View { Text("First") }
}`
  const old = `${dir}/Example.swift`
  const next = `${dir}/Next.swift`
  writeFileSync(old, source)
  function generate(value) {
    writeFileSync(next, value)
    return execFileSync(tool, ['patch', old, next], { encoding: 'utf8' })
  }
  assert.match(generate(source.replace('First', 'Second')), /Text\("Second"\)/)
  assert.match(generate(source.replace('padding(5)', 'padding(10)')), /padding\(10\)/)
  assert.throws(() => generate(source.replace('1', '2').replace('First', 'Second')), { status: 2 })
  assert.throws(() => generate(source + '\nstruct Other {}'), { status: 2 })
})

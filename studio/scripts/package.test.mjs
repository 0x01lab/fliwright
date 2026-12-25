import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('packaging replaces one release and archive only after verification', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = mkdtempSync(join(tmpdir(), 'studio package-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const scripts = join(root, 'studio/scripts')
  const build = join(root, 'studio/build')
  const app = join(build, 'Release/Studio.app')
  const archive = join(build, 'Studio-macOS-arm64.zip')
  mkdirSync(scripts, { recursive: true })
  copyFileSync(new URL('./package.sh', import.meta.url), join(scripts, 'package.sh'))
  mkdirSync(join(root, 'packages/fliwright-client/dist'), { recursive: true })
  writeFileSync(join(root, 'packages/fliwright-client/dist/runtime.js'), 'export async function installServer() {}')
  for (const tool of ['pnpm', 'xcrun', 'codesign']) {
    writeFileSync(join(scripts, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  }
  writeFileSync(join(scripts, 'xcodebuild'), `#!/bin/bash
set -eu
while [[ "$1" != -derivedDataPath ]]; do shift; done
[[ "$2" == "$PWD/studio/build/DerivedData" ]]
app="$2/Build/Products/Release/Studio.app"
mkdir -p "$app/Contents/Resources"
printf %s "$VERSION" > "$app/version"
`, { mode: 0o755 })

  writeFileSync(join(scripts, 'smoke-server.mjs'), `
    import { readFileSync } from 'node:fs'
    if (readFileSync(process.argv[2] + '/version', 'utf8') === 'broken') process.exit(42)
  `)
  function pack(version) {
    execFileSync('/bin/bash', [join(scripts, 'package.sh')], {
      env: { ...process.env, PATH: `${scripts}:${process.env.PATH}`, VERSION: version },
    })
  }
  pack('first')
  assert.equal(readFileSync(join(app, 'version'), 'utf8'), 'first')
  writeFileSync(join(app, 'obsolete'), '')
  pack('second')
  assert.throws(() => pack('broken'), { status: 42 })
  assert.deepEqual(readdirSync(build).sort(), ['DerivedData', 'Release', 'Studio-macOS-arm64.zip'])
  assert.deepEqual(readdirSync(join(build, 'Release')), ['Studio.app'])
  assert.deepEqual(readdirSync(join(app, 'Contents/Resources')), ['InstallServer.mjs'])
  assert.equal(readFileSync(join(app, 'version'), 'utf8'), 'second')
  assert.equal(execFileSync('unzip', ['-p', archive, 'Studio.app/version'], { encoding: 'utf8' }), 'second')
})

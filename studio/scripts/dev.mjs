import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const studio = resolve(import.meta.dirname, '..')
const root = dirname(studio)
const cache = join(studio, 'build/dev')
const data = join(cache, 'Data')
const products = join(data, 'Build/Products/Debug')
const helper = join(cache, 'views')
const project = 'macos/Studio.xcodeproj'
const cli = process.env.FLIWRIGHT_SERVER_CLI ?? process.env.STUDIO_SERVER_CLI ?? join(root, 'packages/fliwright-cli/dist/index.js')

export function createSession({ patch, build, launch, warn }) {
  let applied, app
  return {
    async update(next) {
      if (app?.alive()) {
        try {
          if (await patch(applied, next, app)) {
            applied = next
            return
          }
        } catch (error) {
          warn(`Hot reload failed, rebuilding. ${error.message}`)
        }
      }
      await build(next)
      await app?.stop()
      app = await launch()
      applied = next
    },
    async stop() { await app?.stop() },
  }
}

function snapshot() {
  const files = new Map()
  for (const dir of ['macos/Sources', project, 'contracts']) {
    for (const path of readdirSync(join(studio, dir), { recursive: true, withFileTypes: true })) {
      if (!path.isFile() || path.name.startsWith('.') || path.parentPath.includes('/xcuserdata')) continue
      const full = join(path.parentPath, path.name)
      files.set(full.slice(studio.length + 1), readFileSync(full))
    }
  }
  return files
}

function changes(old, next) {
  return [...new Set([...old.keys(), ...next.keys()])].filter(file => !next.has(file) || !old.get(file)?.equals(next.get(file)))
}

function write(file, contents) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, contents)
}

export async function prepareHelper(output = helper) {
  const { stdout } = await exec('xcrun', ['--find', 'swiftc'])
  const host = resolve(dirname(stdout.trim()), '../lib/swift/host')
  await exec('xcrun', ['swiftc', '-I', host, '-L', host, '-Xlinker', '-rpath', '-Xlinker', host,
    join(studio, 'scripts/DevViews.swift'), '-o', output])
}

let hot = true
let staged = new Map()
async function build(next) {
  console.log('[studio] Building Debug…')
  const changed = changes(staged, next)
  const swift = []
  for (const path of changed) {
    const file = join(cache, path)
    if (!next.has(path)) rmSync(file, { force: true })
    else {
      write(file, next.get(path))
      if (file.endsWith('.swift')) swift.push(file)
    }
  }
  staged = next
  if (hot && swift.length) {
    try { await exec(helper, ['prepare', ...swift]) }
    catch (error) { return rebuildPlain(next, error.message) }
  }
  const log = join(cache, 'build.log')
  try {
    const result = await exec('xcodebuild', ['-quiet', '-project', join(cache, project), '-scheme', 'Studio',
      '-configuration', 'Debug', '-destination', 'platform=macOS,arch=arm64', '-derivedDataPath', data,
      '-onlyUsePackageVersionsFromResolvedFile', '-skipPackagePluginValidation',
      ...(hot ? ['OTHER_SWIFT_FLAGS=$(inherited) -Xfrontend -enable-private-imports', 'ENABLE_DEBUG_DYLIB=NO'] : []), 'build'],
    { maxBuffer: 32 * 1024 * 1024 })
    write(log, result.stdout + result.stderr)
  } catch (error) {
    const output = error.stdout + error.stderr
    write(log, output)
    if (hot && /StudioDev.swift:.*error:|unknown argument.*enable-private-imports/.test(output)) {
      return rebuildPlain(next, output.slice(-500))
    }
    const errors = output.split('\n').filter(line => line.includes('error:')).slice(0, 12)
    throw new Error(`${errors.join('\n') || output.slice(-1200)}\nSee ${log}`)
  }
}

function rebuildPlain(next, message) {
  console.warn('[studio] Switching to rebuild on save.', message)
  hot = false
  rmSync(join(cache, 'macos/Sources/StudioDev.swift'), { force: true })
  staged = new Map()
  return build(next)
}

let generation = 0
async function patch(previous, next, app) {
  const paths = changes(previous, next)
  if (!paths.length) return true
  if (!hot || paths.some(file => !file.endsWith('.swift') || !previous.has(file) || !next.has(file))) return false
  const args = ['patch']
  for (const path of paths) {
    for (const [dir, files] of [['old', previous], ['new', next]]) {
      const file = join(cache, dir, path)
      write(file, files.get(path))
      args.push(file)
    }
  }
  const source = await exec(helper, args).catch(error => {
    if (error.code !== 2) throw error
  })
  if (!source) return false
  const name = `StudioPatch${++generation}`
  const library = join(cache, 'patches', `${name}.dylib`)
  const file = join(cache, 'patches', 'Patch.swift')
  write(file, source.stdout)
  const maps = join(data, 'Build/Intermediates.noindex/GeneratedModuleMaps')
  await exec('xcrun', ['swiftc', '-swift-version', '6', '-D', 'DEBUG', '-target', 'arm64-apple-macos14.0',
    '-I', products, '-F', products, '-I', join(data, 'SourcePackages/checkouts/CodeEditTextView/Sources/CodeEditTextViewObjC/include'),
    ...['TreeSitter', 'Internal'].flatMap(module => ['-Xcc', `-fmodule-map-file=${maps}/${module}.modulemap`]),
    '-emit-library', '-Xlinker', '-undefined', '-Xlinker', 'dynamic_lookup', '-module-name', name, '-o', library, file])
  await app.apply(library)
  console.log(`[studio] Hot reloaded ${paths.join(', ')}`)
  return true
}

function launch() {
  const child = spawn(join(products, 'Studio.app/Contents/MacOS/Studio'), [], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, STUDIO_NODE: process.env.STUDIO_NODE ?? process.execPath, STUDIO_SERVER_CLI: cli },
  })
  console.log(`[studio] Started PID ${child.pid}. Watching for changes. Ctrl+C to quit.`)
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => { if (!line.startsWith('studio-')) console.log(line) })
  child.stdin.on('error', () => {}) // The app can quit while a patch is in flight.
  const alive = () => child.exitCode === null && child.signalCode === null
  return {
    alive,
    apply(library) {
      return new Promise((resolve, reject) => {
        const finish = line => {
          if (line && !['studio-applied', 'studio-failed'].includes(line)) return
          clearTimeout(timer)
          lines.off('line', finish)
          lines.off('close', finish)
          if (line === 'studio-applied') resolve()
          else reject(new Error('Studio did not accept the patch'))
        }
        const timer = setTimeout(finish, 5000)
        lines.on('line', finish)
        lines.on('close', finish)
        child.stdin.write(`${library}\n`)
      })
    },
    async stop() {
      if (!alive()) return
      const exited = once(child, 'exit')
      if (hot) child.stdin.end('quit\n')
      else child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 2500)
      await exited
      clearTimeout(timer)
    },
  }
}

function acquireLock() {
  const lock = join(cache, 'watcher.pid')
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'))
    try { process.kill(pid, 0) }
    catch (error) {
      if (error.code !== 'ESRCH') throw error
      rmSync(lock, { force: true })
    }
    if (existsSync(lock)) throw new Error(`Studio dev is already running (PID ${pid}).`)
  }
  writeFileSync(lock, String(process.pid), { flag: 'wx' })
  process.once('exit', () => rmSync(lock, { force: true }))
}

async function main() {
  mkdirSync(cache, { recursive: true })
  acquireLock()
  if (!process.env.FLIWRIGHT_SERVER_CLI && !process.env.STUDIO_SERVER_CLI) {
    await exec('pnpm', ['--filter', '@fliwright/cli...', 'build'], { cwd: root })
  }
  try { await prepareHelper() }
  catch (error) {
    hot = false
    console.warn('[studio] Hot reload unavailable. Rebuilding on save.', error.message)
  }
  for (const dir of ['macos', 'contracts', 'patches']) rmSync(join(cache, dir), { force: true, recursive: true })
  if (hot) write(join(cache, 'macos/Sources/StudioDev.swift'), readFileSync(join(studio, 'scripts/StudioDev.swift')))
  const session = createSession({ patch, build, launch, warn: console.warn })
  let timer, pending = false, running = false, stopping = false
  async function refresh() {
    pending = true
    if (running || stopping) return
    running = true
    while (pending && !stopping) {
      pending = false
      try { await session.update(snapshot()) }
      catch (error) { console.error(`[studio] ${error.message}\nWaiting for the next save.`) }
    }
    running = false
    if (stopping) await session.stop()
  }
  const watchers = ['macos', 'contracts'].map(dir => watch(join(studio, dir), { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(refresh, 250)
  }))
  async function stop() {
    stopping = true
    clearTimeout(timer)
    for (const watcher of watchers) watcher.close()
    if (!running) await session.stop()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  await refresh()
}

if (import.meta.main) await main()

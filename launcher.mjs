import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const output = 'dist/index.html'
const local = 'http://127.0.0.1:4188/'
const upgradePreview = 'http://127.0.0.1:4191/'
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name)
    return item.isDirectory() ? sources(path) : item.isFile() ? [path] : []
  })
}
// A previous version may already have Vite installed but lack the new speech runtime.
function dependenciesReady() {
  try {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies }
    return (
      existsSync(join('node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite')) &&
      Object.keys(dependencies).every((name) => {
        const folder = 'node_modules/' + name
        const installed = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
        return installed.version === lock.packages[folder]?.version
      })
    )
  } catch {
    return false
  }
}
function upToDate() {
  const required = [
    'index.html',
    'sw.js',
    'manifest.webmanifest',
    'cat-192.png',
    'cat-512.png',
    'cat-touch.png',
    'cat-maskable.png',
    'green-cat.svg',
    'mark.svg',
    'fonts/tripkeep-sc.woff2',
    'voice/mic.js',
    'voice/zh-0.22.tar.gz',
    'voice/en-0.15.tar.gz',
  ]
  if (!required.every((f) => existsSync(join('dist', f)) && statSync(join('dist', f)).size > 0))
    return false
  for (const name of ['zh-0.22.tar.gz', 'en-0.15.tar.gz']) {
    if (statSync(join('dist', 'voice', name)).size !== statSync(join('public', 'voice', name)).size)
      return false
  }
  const assets = join('dist', 'assets')
  if (!existsSync(assets)) return false
  const names = readdirSync(assets)
  for (const name of ['melbourne-pois.bin', 'melbourne-details.bin', 'venue-icons.svg']) {
    const [stem, ext] = name.split('.')
    const size = statSync(join('src', 'data', name)).size
    if (
      !names.some(
        (file) =>
          file.startsWith(stem + '-') &&
          file.endsWith('.' + ext) &&
          statSync(join(assets, file)).size === size,
      )
    )
      return false
  }
  const built = statSync(output).mtimeMs
  return [
    'package.json',
    'package-lock.json',
    'index.html',
    'vite.config.ts',
    '.env',
    '.env.local',
    '.env.production',
    '.env.production.local',
    ...sources('src'),
    ...sources('server'),
    ...sources('public'),
  ].every((p) => !existsSync(p) || statSync(p).mtimeMs <= built)
}
// Do not send a passenger to an unrelated process or a different build on the same port.
async function previewState(origin) {
  const expected = readFileSync(output, 'utf8').replaceAll('\r', '').trim()
  try {
    const res = await fetch(origin, { redirect: 'manual', signal: AbortSignal.timeout(2500) })
    if (!res.ok || (await res.text()).replaceAll('\r', '').trim() !== expected) return 2
    // Updating dist/ does not change the already running in-memory connection service.
    const status = await fetch(origin + 'api/tripkeep/connect/state', {
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    })
    if (!status.ok || !status.headers.get('content-type')?.includes('application/json')) return 2
    const state = await status.json()
    return status.headers.get('x-tripkeep-bridge') === '3' &&
      state.setupVersion === 2 &&
      typeof state.victoria === 'boolean' &&
      typeof state.fixedAI === 'boolean'
      ? 0
      : 2
  } catch {
    return 1
  }
}
if (process.argv[2] === 'deps') process.exitCode = dependenciesReady() ? 0 : 1
else if (process.argv[2] === 'ready') process.exitCode = upToDate() ? 0 : 1
else if (process.argv[2] === 'preview') {
  // A temporary upgrade can coexist with an existing transport session. Only
  // reopen a known preview whose exact HTML and bridge match this release.
  if (existsSync('.tripkeep-4191.local')) {
    const preferred = await previewState(upgradePreview)
    process.exitCode = preferred === 0 ? 3 : preferred
  } else {
    const original = await previewState(local)
    process.exitCode = original !== 0 && (await previewState(upgradePreview)) === 0 ? 3 : original
  }
} else process.exitCode = 2

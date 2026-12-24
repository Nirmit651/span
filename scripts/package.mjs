import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join, basename } from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const mac = process.platform === 'darwin'
const out = mac ? 'out/Span.app' : 'out/Span'
const runtime = 'node_modules/electron/dist'
if (!existsSync(runtime))
  execFileSync(process.execPath, ['node_modules/electron/install.js'], { stdio: 'inherit' })
const staging = out + '.build-' + process.pid
mkdirSync('out', { recursive: true })
cpSync(mac ? join(runtime, 'Electron.app') : runtime, staging, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (p) => basename(p) !== 'default_app.asar',
})
const res = join(staging, mac ? 'Contents/Resources' : 'resources')
const app = join(res, 'app')
mkdirSync(app, { recursive: true })
for (const f of readdirSync('dist')) {
  if (!f.endsWith('.obj') && !f.startsWith('check-')) cpSync(join('dist', f), join(app, 'dist', f))
}
const { name, productName, version, main } = pkg
writeFileSync(join(app, 'package.json'), JSON.stringify({ name, productName, version, main }))
const notices = []
for (const [path, info] of Object.entries(require('../package-lock.json').packages)) {
  if (!path || info.dev) continue
  const file = readdirSync(path).find((f) => /^license|^copying/i.test(f))
  if (!file) throw Error('License missing for ' + path)
  notices.push(path + ' ' + info.version + '\n' + readFileSync(join(path, file), 'utf8'))
}
writeFileSync(join(res, 'Third-party notices.txt'), notices.join('\n\n'))
if (mac) {
  for (const file of ['LICENSE', 'LICENSES.chromium.html'])
    cpSync(join(runtime, file), join(res, file))
  const plist = join(staging, 'Contents/Info.plist')
  const set = (key, value) => execFileSync('plutil', ['-replace', key, '-string', value, plist])
  set('CFBundleName', 'Span')
  set('CFBundleDisplayName', 'Span')
  set('CFBundleIdentifier', 'dev.span.workspace')
  set('CFBundleVersion', version)
  set('CFBundleShortVersionString', version)
  set(
    'NSLocalNetworkUsageDescription',
    'Discover and connect to your paired computer on this network.',
  )
  set(
    'NSAudioCaptureUsageDescription',
    'Send system audio only when you explicitly select audio sharing.',
  )
  function sign(target) {
    execFileSync('codesign', ['--force', '--sign', '-', target], { stdio: 'inherit' })
  }
  const frameworks = join(staging, 'Contents/Frameworks')
  for (const component of readdirSync(frameworks)) {
    if (/\.(app|framework)$/.test(component)) sign(join(frameworks, component))
  }
  sign(staging)
  execFileSync('codesign', ['--verify', '--deep', '--strict', staging])
} else renameSync(join(staging, 'electron.exe'), join(staging, 'Span.exe'))
if (existsSync(out)) renameSync(out, out + '.previous-' + Date.now())
renameSync(staging, out)
console.log('Development bundle:', out)

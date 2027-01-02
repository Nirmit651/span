import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, basename, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { recordBuild } from './build-record.mjs'
const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const mac = process.platform === 'darwin'
const refresh = process.argv[2] === '--refresh'
const portable = process.argv.includes('--portable')
const msi = process.argv.includes('--msi')
const preview = process.argv.includes('--preview')
const store = process.argv.includes('--store')
const installer = portable || msi || process.argv.includes('--installer')
const stage = process.argv.includes('--stage')
const signed = process.argv.includes('--signed')
const notarize = process.argv.includes('--notarize')
if (
  (refresh &&
    (process.platform !== 'win32' ||
      process.argv.length > 4 ||
      process.argv[3]?.startsWith('-'))) ||
  (!refresh &&
    process.argv
      .slice(2)
      .some(
        (a) =>
          ![
            '--stage',
            '--installer',
            '--portable',
            '--msi',
            '--signed',
            '--notarize',
            '--preview',
            '--store',
          ].includes(a),
      )) ||
  ((portable || msi) && (process.platform !== 'win32' || process.argv.length !== 3)) ||
  (preview && (!mac || process.arch !== 'arm64')) ||
  (store && process.platform !== 'win32') ||
  ((preview || store) && (!installer || signed || refresh)) ||
  (stage && installer) ||
  (signed && !installer) ||
  (notarize && (!signed || !mac))
)
  throw Error('Invalid installer flags')
const { signMac, macDevelopmentIdentity, makeInstaller, validate, archiveApp, lockRuntime } =
  await import('./installer.mjs')
if (installer) validate(signed, notarize)
// Public previews must never embed the builder's personal development certificate.
const devIdentity = mac && !signed && !preview ? macDevelopmentIdentity() : '-'
// Never ship local diagnostics, test logs or stale files from a different build.
const helpers = mac ? ['input', 'service.node', 'playback-display'] : ['input.exe']
const appFiles = [
  'main.cjs',
  'preload.cjs',
  'desk.js',
  'media.js',
  'portal.js',
  'desk.html',
  'media.html',
  'fixture.html',
  'portal.html',
  'drop.html',
  'drop.js',
  'tab.html',
  'tab.js',
  'stereo.js',
  'pcm.js',
  'style.css',
  'ridge.svg',
  'tide.svg',
  'span.png',
  ...helpers,
]
const prefix = mac ? 'Contents/Resources/app/' : 'resources/app/'
const inventory = [
  mac ? 'Contents/MacOS/Span' : 'Span.exe',
  prefix + 'package.json',
  ...appFiles.map((file) => prefix + 'dist/' + file),
]
const buildInfo = [
  process.platform,
  pkg.version,
  require('electron/package.json').version,
  inventory,
]
if (refresh) {
  const { refreshWindows } = await import('./windows-refresh.mjs')
  await refreshWindows(resolve(process.argv[3] || 'out/Span'), appFiles, buildInfo)
  process.exit(0)
}
mkdirSync('out', { recursive: true })
const root = installer
  ? mkdtempSync(resolve('out/installer-'))
  : stage
    ? mkdtempSync(resolve('out/check-'))
    : 'out'
const out = join(root, mac ? 'Span.app' : 'Span')
const runtime = 'node_modules/electron/dist'
if (!existsSync(runtime))
  execFileSync(process.execPath, ['node_modules/electron/install.js'], { stdio: 'inherit' })
const staging = out + '.build-' + process.pid
cpSync(mac ? join(runtime, 'Electron.app') : runtime, staging, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (p) => basename(p) !== 'default_app.asar',
})
const res = join(staging, mac ? 'Contents/Resources' : 'resources')
const app = installer ? join(root, 'payload') : join(res, 'app')
mkdirSync(app, { recursive: true })
for (const file of appFiles) {
  const dest = installer && helpers.includes(file) ? join(res, 'native') : join(app, 'dist')
  cpSync(join('dist', file), join(dest, file))
}
const { name, productName, version, main, license } = pkg
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify({ name, productName, version, main, license }),
)
cpSync('LICENSE.md', join(app, 'LICENSE.md'))
const hash = installer ? await archiveApp(app, res) : undefined
const notices = []
for (const [path, info] of Object.entries(require('../package-lock.json').packages)) {
  if (!path || info.dev) continue
  const file = readdirSync(path).find((f) => /^license|^copying/i.test(f))
  if (!file) throw Error('License missing for ' + path)
  notices.push(path + ' ' + info.version + '\n' + readFileSync(join(path, file), 'utf8'))
}
writeFileSync(join(res, 'Third-party notices.txt'), notices.join('\n\n'))
if (mac) {
  const icons = join(staging, 'Span.iconset')
  mkdirSync(icons)
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const file = join(icons, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)
      execFileSync('sips', ['-Z', String(size * scale), 'assets/mac.png', '--out', file])
    }
  }
  execFileSync('iconutil', ['-c', 'icns', icons, '-o', join(res, 'electron.icns')])
  rmSync(icons, { recursive: true })
  for (const file of ['LICENSE', 'LICENSES.chromium.html'])
    cpSync(join(runtime, file), join(res, file))
  const plist = join(staging, 'Contents/Info.plist')
  const set = (key, value) => execFileSync('plutil', ['-replace', key, '-string', value, plist])
  // Electron ships descriptions for hardware inputs that Span never requests.
  const defaults = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plist]))
  for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription'])
    if (Object.hasOwn(defaults, key)) execFileSync('plutil', ['-remove', key, plist])
  // Renaming Electron preserves the stock Mach-O UUID shared by unrelated apps.
  const bin = join(staging, 'Contents/MacOS')
  const launcher = join(bin, 'Span')
  const stock = join(bin, 'Electron')
  execFileSync('clang', [
    '-O2',
    '-arch',
    process.arch === 'arm64' ? 'arm64' : 'x86_64',
    '-mmacosx-version-min=14.0',
    'native/span-main.c',
    '-F',
    join(staging, 'Contents/Frameworks'),
    '-framework',
    'Electron Framework',
    '-Wl,-rpath,@executable_path/../Frameworks',
    '-o',
    launcher,
  ])
  const uuid = (file) =>
    execFileSync('dwarfdump', ['--uuid', file], { encoding: 'utf8' }).match(
      /^UUID: ([\da-f-]+)/i,
    )?.[1]
  const id = uuid(launcher)
  if (!id || id === uuid(stock)) throw Error('Missing unique Span launcher UUID')
  rmSync(stock)
  set('CFBundleExecutable', 'Span')
  set('CFBundleName', 'Span')
  set('CFBundleDisplayName', 'Span')
  set('CFBundleIdentifier', 'dev.span.workspace')
  set('LSMinimumSystemVersion', '14.0')
  execFileSync('plutil', [
    '-insert',
    'NSServices',
    '-json',
    JSON.stringify([
      {
        NSMenuItem: { default: 'Send with Span' },
        NSMessage: 'sendWithSpan',
        NSPortName: 'Span',
        NSSendTypes: ['public.file-url', 'NSFilenamesPboardType'],
        NSRequiredContext: { NSApplicationIdentifier: 'com.apple.finder' },
      },
    ]),
    plist,
  ])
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
  if (installer) {
    execFileSync('plutil', [
      '-replace',
      'ElectronAsarIntegrity',
      '-json',
      JSON.stringify({ 'Resources/app.asar': { algorithm: 'SHA256', hash } }),
      plist,
    ])
    await lockRuntime(
      join(
        staging,
        'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework',
      ),
    )
  } else
    console.log(
      devIdentity === '-'
        ? 'Ad hoc signing: permissions can reset on rebuild'
        : 'Using pinned Mac development identity',
    )
  signMac(staging, signed, devIdentity)
  execFileSync('codesign', ['--verify', '--deep', '--strict', staging])
  if (preview) {
    for (const binary of [launcher, ...helpers.map((name) => join(res, 'native', name))]) {
      const loadCommands = execFileSync('otool', ['-l', binary], { encoding: 'utf8' })
      if (!/^\s+minos 14\.0$/m.test(loadCommands))
        throw Error('Expected a macOS 14 deployment target for ' + basename(binary))
    }
    const details = spawnSync('codesign', ['-dv', staging], { encoding: 'utf8' })
    if (details.status !== 0 || !/^Signature=adhoc$/m.test(details.stderr))
      throw Error('A preview must have an ad hoc signature')
  }
} else {
  const { Data, Resource, NtExecutable, NtExecutableResource } = await import('resedit')
  const exe = join(staging, 'electron.exe')
  const binary = NtExecutable.from(readFileSync(exe))
  const resources = NtExecutableResource.from(binary)
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries)
  if (!groups.length) throw Error('Missing Windows application icon group')
  const icons = [16, 24, 32, 48, 64, 128, 256].map((n) =>
    Data.RawIconItem.from(readFileSync(`assets/span-${n}.png`), n, n, 32),
  )
  if (msi) {
    // Using Span.exe as an MSI icon embeds the entire runtime a second time.
    const icon = new Data.IconFile()
    icon.icons = icons.map((data) => ({ data }))
    writeFileSync(join(root, 'Span.ico'), Buffer.from(icon.generate()))
  }
  for (const group of groups)
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons)
  if (installer) {
    const integrity = JSON.stringify([{ file: 'resources\\app.asar', alg: 'sha256', value: hash }])
    // The Electron distribution can already describe default_app.asar.
    resources.entries = resources.entries.filter(
      (r) => r.type !== 'INTEGRITY' || r.id !== 'ELECTRONASAR',
    )
    resources.entries.push({
      type: 'INTEGRITY',
      id: 'ELECTRONASAR',
      lang: groups[0].lang,
      codepage: 0,
      bin: new TextEncoder().encode(integrity).buffer,
    })
  }
  resources.outputResource(binary)
  const span = join(staging, 'Span.exe')
  writeFileSync(span, Buffer.from(binary.generate()))
  const saved = NtExecutableResource.from(NtExecutable.from(readFileSync(span)))
  const [group] = Resource.IconGroupEntry.fromEntries(saved.entries)
  if (group.getIconItemsFromEntries(saved.entries).length !== icons.length)
    throw Error('Incomplete Windows app icon')
  if (installer) await lockRuntime(span)
  rmSync(exe)
}
if (existsSync(out)) renameSync(out, out + '.previous-' + Date.now())
renameSync(staging, out)
if (installer) {
  // Check the runtime before signing or sending a build for notarization.
  const exe = join(out, mac ? 'Contents/MacOS/Span' : 'Span.exe')
  execFileSync(exe, ['--user-data-dir=' + join(root, 'probe'), '--span-test', '--permissions'], {
    stdio: 'inherit',
    timeout: 90000,
  })
  await makeInstaller(root, out, version, { signed, notarize, portable, msi, preview, store })
  rmSync(root, { recursive: true })
} else {
  const record = await recordBuild(out, 'out/build-records', ...buildInfo)
  console.log('Development bundle', out, '• Local SHA-256 record', record)
}

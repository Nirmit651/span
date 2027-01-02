import { resolve, dirname } from 'node:path'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync } from 'node:fs'
let revision = 'dev'
try {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  revision =
    git('rev-parse', 'HEAD').slice(0, 9) +
    (git('status', '--porcelain', '--', 'native', 'ui', 'src', 'scripts', 'package*.json')
      ? '-dirty'
      : '')
} catch {
  /* Source archives have no Git metadata. */
}
mkdirSync('dist', { recursive: true })
cpSync('assets/span-256.png', 'dist/span.png')
for (const file of ['main', 'preload', 'desk', 'media', 'portal', 'drop', 'tab']) {
  const browser = file !== 'main' && file !== 'preload'
  await build({
    entryPoints: [file === 'tab' ? 'ui/tab.js' : (browser ? 'ui/' : 'src/') + file + '.ts'],
    bundle: true,
    define: { SPAN_BUILD: JSON.stringify(revision) },
    platform: browser ? 'browser' : 'node',
    external: ['electron', '*.node'],
    target: 'es2023',
    outfile: 'dist/' + file + (browser ? '.js' : '.cjs'),
  })
}
for (const file of [
  'desk.html',
  'media.html',
  'style.css',
  'fixture.html',
  'portal.html',
  'drop.html',
  'tab.html',
  'stereo.js',
  'pcm.js',
  'ridge.svg',
  'tide.svg',
])
  cpSync('ui/' + file, 'dist/' + file)
if (process.argv.includes('--media-only')) process.exit(0)
if (process.platform === 'darwin') {
  // Otherwise clang uses the build Mac's OS as the minimum for all three helpers.
  process.env.MACOSX_DEPLOYMENT_TARGET = '14.0'
  execFileSync(
    'clang++',
    [
      '-std=c++20',
      '-fobjc-arc',
      '-O2',
      '-framework',
      'AppKit',
      'native/playback-display.mm',
      '-o',
      'dist/playback-display',
    ],
    { stdio: 'inherit' },
  )
  execFileSync(
    'clang++',
    [
      '-std=c++20',
      '-fobjc-arc',
      '-O2',
      '-framework',
      'AppKit',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-I',
      resolve(dirname(process.execPath), '../include/node'),
      'native/service.mm',
      '-o',
      'dist/service.node',
    ],
    { stdio: 'inherit' },
  )
  execFileSync(
    'clang++',
    [
      '-std=c++20',
      '-fobjc-arc',
      '-O2',
      '-framework',
      'AppKit',
      '-framework',
      'ApplicationServices',
      '-DSPAN_AUDIO',
      '-framework',
      'ScreenCaptureKit',
      '-framework',
      'CoreMedia',
      '-framework',
      'CoreAudio',
      'native/mac.mm',
      '-o',
      'dist/input',
    ],
    { stdio: 'inherit' },
  )
} else if (process.platform === 'win32') {
  const force = process.argv.includes('--force-native') ? ['--force-native'] : []
  execFileSync('cmd.exe', ['/d', '/c', 'scripts\\windows.cmd', ...force], { stdio: 'inherit' })
} else throw Error('Span supports macOS and Windows')

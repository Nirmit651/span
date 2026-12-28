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
for (const file of ['main', 'preload', 'desk', 'media', 'portal', 'drop']) {
  const browser = file === 'desk' || file === 'media' || file === 'portal' || file === 'drop'
  await build({
    entryPoints: [(browser ? 'ui/' : 'src/') + file + '.ts'],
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
  'tab.js',
  'stereo.js',
  'pcm.js',
  'ridge.svg',
  'tide.svg',
])
  cpSync('ui/' + file, 'dist/' + file)
if (process.argv.includes('--media-only')) process.exit(0)
if (process.platform === 'darwin') {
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
      'native/mac.mm',
      '-o',
      'dist/input',
    ],
    { stdio: 'inherit' },
  )
} else if (process.platform === 'win32') {
  if (process.env.SPAN_ZIG) {
    execFileSync(
      process.env.SPAN_ZIG,
      [
        'c++',
        '-target',
        'x86_64-windows-gnu',
        '-std=c++20',
        '-O2',
        '-DSPAN_AUDIO',
        'native/windows.cpp',
        '-o',
        'dist/input.exe',
        '-luser32',
        '-ldwmapi',
        '-lshell32',
        '-lole32',
        '-loleacc',
        '-loleaut32',
        '-luuid',
      ],
      { stdio: 'inherit' },
    )
  } else execFileSync('cmd.exe', ['/d', '/c', 'scripts\\windows.cmd'], { stdio: 'inherit' })
} else throw Error('Span supports macOS and Windows')

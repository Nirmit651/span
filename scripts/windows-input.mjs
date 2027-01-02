import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

// The stamp is local to this checkout. Never use a path supplied by the stamp.
export function buildInput(root, toolchain, compile, force = false) {
  const native = join(root, 'native')
  const inputs = readdirSync(native)
    .filter((name) => /\.(cpp|h|hpp)$/.test(name) && !name.startsWith('mac-'))
    .sort()
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        toolchain,
        digest(join(root, 'scripts/windows.cmd')),
        digest(join(root, 'scripts/windows-input.mjs')),
        inputs.map((name) => [name, digest(join(native, name))]),
      ]),
    )
    .digest('hex')
  const exe = join(root, 'dist/input.exe')
  const stamp = join(root, 'dist/input.build')
  for (const file of [exe, stamp]) {
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (stat && !stat.isFile()) throw Error('Expected a regular file: ' + file)
  }
  if (
    !force &&
    existsSync(stamp) &&
    existsSync(exe) &&
    readFileSync(stamp, 'utf8') === key + ':' + digest(exe)
  ) {
    console.log('Reusing unchanged Windows input.exe')
    return
  }
  compile()
  writeFileSync(stamp, key + ':' + digest(exe))
}

if (import.meta.main) {
  const env = process.env
  const zig = env.SPAN_ZIG
  const compiler = realpathSync(
    zig || execFileSync('where.exe', ['cl.exe'], { encoding: 'utf8' }).split(/\r?\n/)[0],
  )
  const { size, mtimeMs } = lstatSync(compiler)
  const toolchain = [
    compiler,
    size,
    mtimeMs,
    process.arch,
    ...(zig
      ? [
          execFileSync(compiler, ['version'], { encoding: 'utf8' }),
          env.ZIG_LIB_DIR,
          env.CPATH,
          env.CPLUS_INCLUDE_PATH,
        ]
      : [
          env.VCToolsVersion,
          env.WindowsSDKVersion,
          env.INCLUDE,
          env.LIB,
          env.CL,
          env._CL_,
          env.LINK,
          env._LINK_,
        ]),
  ]
  const libs = [
    'user32',
    'dwmapi',
    'shell32',
    'ole32',
    'oleacc',
    'oleaut32',
    'uuid',
    ...(zig
      ? ['api-ms-win-core-winrt-l1-1-0', 'api-ms-win-core-winrt-string-l1-1-0']
      : ['runtimeobject']),
  ]
  const args = zig
    ? [
        'c++',
        '-target',
        'x86_64-windows-gnu',
        '-std=c++20',
        '-O2',
        '-DSPAN_AUDIO',
        'native/windows.cpp',
        '-o',
        'dist/input.exe',
        ...libs.map((name) => '-l' + name),
      ]
    : [
        '/nologo',
        '/EHsc',
        '/std:c++20',
        '/O2',
        '/DSPAN_AUDIO',
        'native\\windows.cpp',
        '/Fo:dist\\input.obj',
        '/Fe:dist\\input.exe',
        ...libs.map((name) => name + '.lib'),
      ]
  buildInput(
    '.',
    toolchain,
    () => execFileSync(compiler, args, { stdio: 'inherit' }),
    process.argv.includes('--force-native'),
  )
}

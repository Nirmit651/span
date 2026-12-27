import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createReadStream } from 'node:fs'

const mac = process.platform === 'darwin'
const env = process.env
const identity = env.SPAN_MAC_IDENTITY
const profile = env.SPAN_NOTARY_PROFILE
const thumb = env.SPAN_WIN_THUMBPRINT
const run = (tool, ...args) => execFileSync(tool, args, { stdio: 'inherit' })
function sdk(name) {
  const bin = join(env['ProgramFiles(x86)'], 'Windows Kits', '10', 'bin')
  const path = readdirSync(bin)
    .filter((v) => /^10\.0\.\d+\.0$/.test(v))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((v) => join(bin, v, 'x64', name + '.exe'))
    .find((p) => existsSync(p))
  if (!path) throw Error('Install the Windows SDK for ' + name)
  return path
}

export function validate(signed, notarize) {
  if (!mac && (process.platform !== 'win32' || process.arch !== 'x64'))
    throw Error('Windows installer requires Windows x64')
  if (!signed) return
  if (mac) {
    if (
      !/^Developer ID Application: .+ \([A-Z0-9]{10}\)$/.test(identity ?? '') ||
      !execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
        encoding: 'utf8',
      }).includes('"' + identity + '"')
    )
      throw Error(
        'SPAN_MAC_IDENTITY must match a valid Developer ID Application identity in Keychain',
      )
    if (notarize && !profile)
      throw Error('Set SPAN_NOTARY_PROFILE to a notarytool Keychain profile')
  } else if (
    !/^[a-f0-9]{40}$/i.test(thumb ?? '') ||
    !env.SPAN_WIN_PUBLISHER ||
    !/^https?:\/\//.test(env.SPAN_TIMESTAMP_URL ?? '')
  )
    throw Error('Set SPAN_WIN_THUMBPRINT, SPAN_WIN_PUBLISHER and SPAN_TIMESTAMP_URL for signing')
}

function sign(target, signed, jit = false) {
  run(
    'codesign',
    '--force',
    '--sign',
    signed ? identity : '-',
    ...(signed ? ['--timestamp', '--options', 'runtime'] : []),
    ...(signed && jit ? ['--entitlements', 'packaging/entitlements.plist'] : []),
    target,
  )
}
export function signMac(app, signed) {
  const playback = join(app, 'Contents/Resources/app/dist/playback-display')
  if (existsSync(playback)) sign(playback, signed)
  sign(join(app, 'Contents/Resources/app/dist/input'), signed)
  sign(join(app, 'Contents/Resources/app/dist/service.node'), signed)
  const frameworks = join(app, 'Contents/Frameworks')
  const electron = join(frameworks, 'Electron Framework.framework/Versions/A')
  for (const folder of ['Helpers', 'Libraries']) {
    const path = join(electron, folder)
    for (const file of readdirSync(path)) sign(join(path, file), signed)
  }
  sign(join(frameworks, 'Squirrel.framework/Versions/A/Resources/ShipIt'), signed)
  for (const file of readdirSync(frameworks)) {
    if (/\.(app|framework)$/.test(file)) sign(join(frameworks, file), signed, file.endsWith('.app'))
  }
  sign(app, signed, true)
}

function dmg(root, file, signed, notarize) {
  const folder = join(root, 'image')
  mkdirSync(folder)
  renameSync(join(root, 'Span.app'), join(folder, 'Span.app'))
  symlinkSync('/Applications', join(folder, 'Applications'))
  run(
    'hdiutil',
    'create',
    '-volname',
    'Span',
    '-srcfolder',
    folder,
    '-format',
    'UDZO',
    '-fs',
    'HFS+',
    file,
  )
  if (signed) {
    run('codesign', '--sign', identity, '--timestamp', file)
    run('codesign', '--verify', '--strict', file)
  }
  if (notarize) {
    run('xcrun', 'notarytool', 'submit', file, '--keychain-profile', profile, '--wait')
    run('xcrun', 'stapler', 'staple', file)
    run('xcrun', 'stapler', 'validate', file)
    run('spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', file)
  }
  run('hdiutil', 'verify', file)
}

function msix(root, app, file, version, signed) {
  const makeappx = sdk('makeappx')
  const publisher = signed ? env.SPAN_WIN_PUBLISHER : 'CN=Span Development'
  const xml = readFileSync('packaging/AppxManifest.xml', 'utf8')
    .replace('@VERSION@', version + '.0')
    .replace('@PUBLISHER@', () =>
      publisher.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'),
    )
  writeFileSync(join(app, 'AppxManifest.xml'), xml)
  for (const size of [44, 50, 150])
    cpSync('assets/span-' + size + '.png', join(app, 'Assets', 'span-' + size + '.png'))
  function signWindows(path) {
    const tool = sdk('signtool')
    run(
      tool,
      'sign',
      '/sha1',
      thumb,
      '/fd',
      'SHA256',
      '/tr',
      env.SPAN_TIMESTAMP_URL,
      '/td',
      'SHA256',
      path,
    )
    run(tool, 'verify', '/pa', '/all', '/v', path)
  }
  const executables = ['Span.exe', 'resources/app/dist/input.exe']
  if (signed) for (const name of executables) signWindows(join(app, name))
  run(makeappx, 'pack', '/d', app, '/p', file, '/h', 'SHA256')
  if (signed) signWindows(file)
  const check = join(root, 'unpacked')
  run(makeappx, 'unpack', '/p', file, '/d', check)
  for (const name of [...executables, 'resources/app/dist/main.cjs']) {
    if (!readFileSync(join(app, name)).equals(readFileSync(join(check, name))))
      throw Error('Installer payload changed: ' + name)
  }
}

export async function makeInstaller(root, app, version, signed, notarize) {
  const status = !signed ? 'development' : mac && !notarize ? 'unnotarized' : 'signed'
  const name =
    ['Span', version, mac ? 'macOS' : 'Windows', process.arch, status].join('-') +
    (mac ? '.dmg' : '.msix')
  const file = join(root, name)
  if (mac) dmg(root, file, signed, notarize)
  else msix(root, app, file, version, signed)
  const hash = createHash('sha256')
  for await (const data of createReadStream(file)) hash.update(data)
  const dest = resolve('out/installers', basename(file))
  mkdirSync('out/installers', { recursive: true })
  renameSync(file, dest)
  writeFileSync(dest + '.sha256', hash.digest('hex') + '  ' + name + '\n')
  console.log('Verified package and wrote SHA-256 checksum', dest)
}

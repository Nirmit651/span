import { execFileSync, spawnSync } from 'node:child_process'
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
import { basename, join, relative, resolve } from 'node:path'
import { createReadStream } from 'node:fs'
import { createPackage, extractFile, getRawHeader } from '@electron/asar'
import {
  flipFuses,
  getCurrentFuseWire,
  FuseState,
  FuseVersion,
  FuseV1Options,
} from '@electron/fuses'

const mac = process.platform === 'darwin'
const env = process.env
const identity = env.SPAN_MAC_IDENTITY
const profile = env.SPAN_NOTARY_PROFILE
const thumb = env.SPAN_WIN_THUMBPRINT
const run = (tool, ...args) => execFileSync(tool, args, { stdio: 'inherit' })

// Electron checks the header against the executable, then each file against
// the header. Keep native helpers outside the archive and sign them separately.
export async function archiveApp(source, resources) {
  const archive = join(resources, 'app.asar')
  await createPackage(source, archive)
  for (const file of readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const path = join(file.parentPath, file.name)
    if (!extractFile(archive, relative(source, path)).equals(readFileSync(path)))
      throw Error('Installer archive changed: ' + file.name)
  }
  return createHash('sha256').update(getRawHeader(archive).headerString).digest('hex')
}

export async function lockRuntime(binary) {
  const settings = {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  }
  await flipFuses(binary, { version: FuseVersion.V1, ...settings })
  const wire = await getCurrentFuseWire(binary)
  for (const [key, enabled] of Object.entries(settings)) {
    if (wire[key] !== (enabled ? FuseState.ENABLE : FuseState.DISABLE))
      throw Error('Could not set Electron fuse ' + key)
  }
}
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

// Pin the certificate, not its display name. A missing configured key must
// fail the build instead of silently switching the app back to ad hoc signing.
export function macDevelopmentIdentity() {
  let id = env.SPAN_MAC_DEV_IDENTITY
  if (id === undefined && existsSync('.git')) {
    const result = spawnSync('git', ['config', '--local', '--get', 'span.macSigningIdentity'], {
      encoding: 'utf8',
    })
    if (result.status === 0) id = result.stdout.trim()
    else if (result.status !== 1) throw Error('Cannot read span.macSigningIdentity')
  }
  if (id === undefined) return '-'
  if (!/^[a-f0-9]{40}$/i.test(id))
    throw Error('Expected a 40-digit certificate fingerprint for Span development signing')
  return id
}

export function signMac(app, signed, developmentIdentity = '-') {
  function sign(target, jit = false, identifier) {
    run(
      'codesign',
      '--force',
      '--sign',
      signed ? identity : developmentIdentity,
      ...(identifier ? ['--identifier', identifier] : []),
      ...(signed ? ['--timestamp', '--options', 'runtime'] : ['--timestamp=none']),
      ...(signed && jit ? ['--entitlements', 'packaging/entitlements.plist'] : []),
      target,
    )
  }
  const resources = join(app, 'Contents/Resources')
  const dist = join(resources, existsSync(join(resources, 'app.asar')) ? 'native' : 'app/dist')
  const playback = join(dist, 'playback-display')
  if (existsSync(playback)) sign(playback, false, 'dev.span.workspace.playback-display')
  sign(join(dist, 'input'), false, 'dev.span.workspace.input')
  sign(join(dist, 'service.node'), false, 'dev.span.workspace.service')
  const frameworks = join(app, 'Contents/Frameworks')
  const electron = join(frameworks, 'Electron Framework.framework/Versions/A')
  for (const folder of ['Helpers', 'Libraries']) {
    const path = join(electron, folder)
    for (const file of readdirSync(path)) sign(join(path, file))
  }
  sign(join(frameworks, 'Squirrel.framework/Versions/A/Resources/ShipIt'))
  for (const file of readdirSync(frameworks)) {
    if (/\.(app|framework)$/.test(file)) sign(join(frameworks, file), file.endsWith('.app'))
  }
  sign(app, true)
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
  const executables = ['Span.exe', 'resources/native/input.exe']
  if (signed) for (const name of executables) signWindows(join(app, name))
  run(makeappx, 'pack', '/d', app, '/p', file, '/h', 'SHA256')
  if (signed) signWindows(file)
  const check = join(root, 'unpacked')
  run(makeappx, 'unpack', '/p', file, '/d', check)
  for (const name of [...executables, 'resources/app.asar']) {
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

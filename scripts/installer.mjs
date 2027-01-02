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
  const base = env['ProgramFiles(x86)']
  const bin = base && join(base, 'Windows Kits', '10', 'bin')
  const path =
    bin &&
    existsSync(bin) &&
    readdirSync(bin)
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
  const problems = []
  if (mac) {
    if (
      !/^Developer ID Application: .+ \([A-Z0-9]{10}\)$/.test(identity ?? '') ||
      !execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
        encoding: 'utf8',
      }).includes('"' + identity + '"')
    )
      problems.push(
        'SPAN_MAC_IDENTITY must match a valid Developer ID Application identity in Keychain',
      )
    if (notarize) {
      if (!profile?.trim())
        problems.push('Set SPAN_NOTARY_PROFILE to a notarytool Keychain profile')
      for (const command of ['notarytool', 'stapler'])
        if (spawnSync('xcrun', ['--find', command]).status !== 0)
          problems.push('Install the Apple developer tools for ' + command)
    }
  } else {
    if (!/^[a-f0-9]{40}$/i.test(thumb ?? '') || !env.SPAN_WIN_PUBLISHER?.trim())
      problems.push('Set SPAN_WIN_THUMBPRINT and SPAN_WIN_PUBLISHER for signing')
    else {
      // Check the same user store SignTool uses. Never interpolate a publisher in shell code.
      const check = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
          $ErrorActionPreference = 'Stop'
          $now = Get-Date
          $cert = Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert |
            Where-Object { $_.Thumbprint -eq $env:SPAN_WIN_THUMBPRINT }
          if (!$cert -or !$cert.HasPrivateKey -or $cert.NotBefore -gt $now -or $cert.NotAfter -le $now) { exit 1 }
          if ($cert.Subject -cne $env:SPAN_WIN_PUBLISHER) { exit 2 }
        `,
        ],
        { windowsHide: true, timeout: 15000 },
      )
      if (check.status === 2)
        problems.push('SPAN_WIN_PUBLISHER must exactly match the certificate subject')
      else if (check.status !== 0)
        problems.push('Check the current user’s code-signing certificate, dates and private key')
    }
    const url = env.SPAN_TIMESTAMP_URL
    if (!url || !URL.canParse(url) || !/^https?:\/\//.test(url))
      problems.push('Set SPAN_TIMESTAMP_URL to the publisher’s RFC 3161 endpoint')
    for (const name of ['signtool', 'makeappx']) {
      try {
        sdk(name)
      } catch (error) {
        problems.push(error.message)
      }
    }
  }
  if (problems.length) throw Error(problems.join('\n'))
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
  sign(join(dist, 'playback-display'), false, 'dev.span.workspace.playback-display')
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

export function windowsManifest(version, signed, store, settings = env) {
  const fields = {
    NAME: 'Span.Workspace',
    PUBLISHER: signed ? settings.SPAN_WIN_PUBLISHER : 'CN=Span Development',
    DISPLAY_NAME: 'Span',
    TITLE: 'Span',
    VERSION: version + '.0',
  }
  if (store) {
    if (signed) throw Error('Store builds use Microsoft signing')
    for (const field of Object.keys(fields)) {
      const key = 'SPAN_STORE_' + field
      const value = settings[key]
      if (!value?.trim() || value !== value.trim() || /[\p{Cc}]/u.test(value))
        throw Error('Check ' + key + ' against Partner Center')
      fields[field] = value
    }
    if (!/^[A-Za-z0-9.-]{3,50}$/.test(fields.NAME) || !/^CN=.+/.test(fields.PUBLISHER))
      throw Error('Check SPAN_STORE_NAME and SPAN_STORE_PUBLISHER against Partner Center')
    if (
      !/^[1-9]\d{0,4}\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.0$/.test(fields.VERSION) ||
      fields.VERSION.split('.').some((n) => Number(n) > 65535)
    )
      throw Error('Use a Store version such as 1.0.0.0 with the fourth part reserved for Microsoft')
  }
  return readFileSync('packaging/AppxManifest.xml', 'utf8').replace(/@([A-Z_]+)@/g, (_, key) =>
    fields[key]
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;'),
  )
}

function msix(root, app, file, version, signed, store) {
  const xml = windowsManifest(version, signed, store)
  const makeappx = sdk('makeappx')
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
  run(makeappx, 'unpack', '/p', file, '/d', join(root, 'unpacked'))
}

// Windows 11 includes bsdtar. Archive only the freshly staged app, never the
// sibling probe profile, unpacked source or an existing install.
function portableZip(root, app, file) {
  const tar = join(env.SystemRoot, 'System32', 'tar.exe')
  const check = join(root, 'unpacked')
  mkdirSync(check)
  // Explorer can reject the "./" entry that bsdtar writes for a directory named ".".
  run(tar, '-a', '-cf', file, '-C', app, '--', ...readdirSync(app))
  const entries = execFileSync(tar, ['-tf', file], { encoding: 'utf8' })
  if (/^\.([/\\]|$)/m.test(entries)) throw Error('Portable ZIP contains a dot directory')
  run(tar, '-xf', file, '-C', check)
}

function checkWindowsPayload(app, check) {
  for (const name of ['Span.exe', 'resources/native/input.exe', 'resources/app.asar']) {
    if (!readFileSync(join(app, name)).equals(readFileSync(join(check, name))))
      throw Error('Installer payload changed: ' + name)
  }
}

// Exercise the files a user receives. Never register the test MSIX, write to
// Applications or touch the real profile. The second launch reuses the first.
function checkPayload(root, file) {
  const folder = join(root, 'unpacked')
  if (mac) {
    const mount = join(root, 'mounted')
    mkdirSync(mount)
    run('hdiutil', 'attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, file)
    try {
      run('ditto', join(mount, 'Span.app'), join(folder, 'Span.app'))
    } finally {
      run('hdiutil', 'detach', mount)
    }
    run('codesign', '--verify', '--deep', '--strict', join(folder, 'Span.app'))
    const display = join(folder, 'Span.app/Contents/Resources/native/playback-display')
    run('codesign', '--verify', '--strict', display)
    run(display, '--probe')
  }
  const exe = join(folder, mac ? 'Span.app/Contents/MacOS/Span' : 'Span.exe')
  const args = ['--user-data-dir=' + join(root, 'clean-profile'), '--span-test']
  for (const flags of [['--permissions'], ['--av-test', '--switch-test', '--background']])
    execFileSync(exe, [...args, ...flags], { stdio: 'inherit', timeout: 90000 })
  console.log('Verified clean launch and sound restart from the extracted package')
}

export async function makeInstaller(
  root,
  app,
  version,
  { signed, notarize, portable, msi, preview, store },
) {
  let status = 'development'
  if (store) status = 'store-submission'
  else if (preview) status = 'preview'
  else if (portable) status = 'portable-unsigned'
  else if (msi) status = 'setup-unsigned'
  else if (signed) status = mac && !notarize ? 'unnotarized' : 'signed'
  const name =
    ['Span', version, mac ? 'macOS' : 'Windows', process.arch, status].join('-') +
    (mac ? '.dmg' : portable ? '.zip' : msi ? '.msi' : '.msix')
  const file = join(root, name)
  if (mac) dmg(root, file, signed, notarize)
  else {
    if (portable) portableZip(root, app, file)
    else if (msi) {
      const { makeMsi } = await import('./windows-msi.mjs')
      makeMsi(root, app, file, version)
    } else msix(root, app, file, version, signed, store)
    checkWindowsPayload(app, join(root, 'unpacked'))
  }
  if (
    preview ||
    store ||
    portable ||
    msi ||
    env.GITHUB_ACTIONS === 'true' ||
    env.SPAN_CHECK_INSTALLER === '1'
  )
    checkPayload(root, file)
  const hash = createHash('sha256')
  for await (const data of createReadStream(file)) hash.update(data)
  const dest = resolve('out/installers', basename(file))
  mkdirSync('out/installers', { recursive: true })
  renameSync(file, dest)
  writeFileSync(dest + '.sha256', hash.digest('hex') + '  ' + name + '\n')
  console.log('Verified package and wrote SHA-256 checksum', dest)
}

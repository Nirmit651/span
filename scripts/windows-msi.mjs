import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

// Per-user components need HKCU key paths. Keep IDs stable across upgrades
// and use only relative paths in the MSI, including the generated file table.
export function msiSource(app, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid MSI version')
  const files = new Map()
  const components = []
  function directory(path, id, name) {
    const key = createHash('sha256')
      .update('Span/' + path)
      .digest('hex')
      .slice(0, 32)
    const guid = key.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
    const entries = []
    const children = []
    for (const f of readdirSync(join(app, path), { withFileTypes: true })) {
      if (!/^[a-z0-9_. -]+$/i.test(f.name)) throw Error('Unexpected MSI filename')
      const rel = path + f.name
      const tag = createHash('sha256').update(rel).digest('hex').slice(0, 32)
      if (f.isDirectory()) children.push(directory(rel + '/', 'D' + tag, f.name))
      else if (f.isFile()) {
        files.set('F' + tag, rel)
        entries.push(`<File Id="F${tag}" Source="Span\\${rel.replaceAll('/', '\\')}" />`)
      } else throw Error('Refusing an MSI link')
    }
    components.push(`<ComponentRef Id="C${key}" />`)
    return `<Directory Id="${id}" Name="${name}">
      <Component Id="C${key}" Guid="${guid}" Win64="yes">
        <RegistryValue Root="HKCU" Key="Software\\Span\\Installer" Name="${key}" Type="integer" Value="1" KeyPath="yes" />
        ${entries.join('\n')}
        <RemoveFolder Id="R${key}" On="uninstall" />
      </Component>
      ${children.join('\n')}
    </Directory>`
  }
  const tree = directory('', 'APPDIR', 'Span')
  if (![...files.values()].includes('Span.exe')) throw Error('Missing Span.exe')
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
  <Product Id="*" Name="Span" Manufacturer="Span" Language="1033" Version="${version}" UpgradeCode="0AEA9658-83CD-4BD3-9EDE-4B6D38700E84">
    <Package InstallerVersion="500" Compressed="yes" InstallScope="perUser" InstallPrivileges="limited" Platform="x64" />
    <MajorUpgrade AllowSameVersionUpgrades="yes" DowngradeErrorMessage="A newer version of Span is already installed." />
    <MediaTemplate EmbedCab="yes" CompressionLevel="medium" />
    <Icon Id="SpanIcon.ico" SourceFile="Span.ico" />
    <Property Id="ARPPRODUCTICON" Value="SpanIcon.ico" />
    <Directory Id="TARGETDIR" Name="SourceDir">
      <Directory Id="LocalAppDataFolder">${tree}</Directory>
      <Directory Id="DesktopFolder" />
      <Directory Id="ProgramMenuFolder" />
    </Directory>
    <DirectoryRef Id="APPDIR">
      <Component Id="Shortcuts" Guid="E5FAEC37-A1AF-4E7B-9E08-A954C833D3D5" Win64="yes">
        <RegistryValue Root="HKCU" Key="Software\\Span\\Installer" Name="Shortcuts" Type="integer" Value="1" KeyPath="yes" />
        <Shortcut Id="DesktopSpan" Directory="DesktopFolder" Name="Span" Target="[APPDIR]Span.exe" WorkingDirectory="APPDIR" />
        <Shortcut Id="MenuSpan" Directory="ProgramMenuFolder" Name="Span" Target="[APPDIR]Span.exe" WorkingDirectory="APPDIR" />
      </Component>
    </DirectoryRef>
    <Feature Id="Span" Title="Span" Level="1">
      <ComponentRef Id="Shortcuts" />
      ${components.join('\n')}
    </Feature>
  </Product>
</Wix>`
  return { xml, files }
}

export function makeMsi(root, app, file, version) {
  const { xml, files } = msiSource(app, version)
  writeFileSync(join(root, 'Span.wxs'), xml)
  const wix = (name, ...args) =>
    execFileSync(join(process.env.SPAN_WIX_BIN || '', name + '.exe'), ['-nologo', ...args], {
      cwd: root,
      stdio: 'inherit',
    })
  wix('candle', '-arch', 'x64', 'Span.wxs')
  wix('light', '-out', file, 'Span.wixobj')
  // Extract the CAB without registering or starting the installer on the build PC.
  wix('dark', '-x', 'extracted', file, '-o', 'check.wxs')
  for (const [id, rel] of files) {
    const extracted = join(root, 'extracted', 'File', id)
    if (!readFileSync(extracted).equals(readFileSync(join(app, rel))))
      throw Error('MSI changed ' + rel)
    const dest = join(root, 'unpacked', rel)
    mkdirSync(join(dest, '..'), { recursive: true })
    copyFileSync(extracted, dest)
  }
}

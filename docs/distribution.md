# Releasing Span

The [Mac preview](#mac-preview-on-github) and [Windows Store package](#windows-microsoft-store) are separate builds. Start with a clean checkout of one reviewed commit, install the [toolchain](../README.md#build) and run `npm ci`, `npm run build` and `npm test`. Check [security](security.md) and [desktop behavior](verification.md) before publishing. Keep credentials, device profiles, test reports and build logs out of Git.

## Mac preview on GitHub

Use an Apple silicon Mac with Xcode Command Line Tools.

```sh
git status --short
git rev-parse HEAD
npm run installer -- --preview
cd out/installers
shasum -a 256 -c Span-0.1.1-macOS-arm64-preview.dmg.sha256
```

Update the filename when changing versions. The command ignores any private development signing identity, uses ad hoc signing and checks the installed payload in a temporary directory. It doesn't submit anything to Apple. The preview can't establish a verified publisher. A local test launch doesn't reproduce Gatekeeper's first launch after a browser download.

1. Confirm the tree was clean and both CI jobs passed for the intended commit. Review the DMG, its Applications shortcut, notices, app version, architecture and checksum. Check that the archive has no local profiles or development certificates.
2. In [GitHub Releases](https://github.com/Nirmit651/span/releases) choose **Draft a new release**. Select a new tag such as `v0.1.1-preview.1` at the exact tested commit. Use a new version and tag for each future release.
3. Attach the DMG, [Windows setup](#windows-setup-on-github) and their `.sha256` files. Mark **pre-release**. List one download per platform, installation and first-launch warnings, then pairing, controls, sound options and limitations. Review the draft before publishing. See [GitHub's release guide](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).
4. Download the published files and compare the checksum. Test the browser download on a clean Mac. Use the specific tag link for a preview, since GitHub's latest stable release link can skip it. Update the [website](#website) separately.

## Windows setup on GitHub

Build on Windows 11 x64 with WiX Toolset 3.14.1. Set `SPAN_WIX_BIN` to the folder containing `candle.exe`, `light.exe` and `dark.exe` or put it on PATH. Run `npm run installer:windows`. WiX validates the MSI. Span extracts it, compares every file with the staged app and checks launch and audio with a disposable profile.

Use the `-setup-unsigned.msi` and its checksum from `out/installers`. Check that the installer places the app in `%LOCALAPPDATA%\Span`, creates Desktop and Start shortcuts for the current user and supports removal from Installed apps. Quit Span before testing an upgrade. Test both shortcuts. Check that the app can share a test window without any optional drivers. The installer doesn't contain a display driver or audio cable. Leave the Store submission package, build records, WiX intermediates and local profiles off the release.

## Windows Microsoft Store

Use the **MSIX** route. [Microsoft signs the Store package after certification](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options). There is no need to buy a code-signing certificate for this route. Submitting an EXE or MSI has different signing rules.

### 1. Create the listing

- Start at [storedeveloper.microsoft.com](https://storedeveloper.microsoft.com/). Complete identity verification privately. Microsoft's [account guide](https://learn.microsoft.com/en-us/windows/apps/publish/prepare-developer-account) explains which account types are free. Individual is for independent personal publishing. Use Company when publishing for a business, trade or profession. You can't convert an Individual account to a Company account. Check the public publisher details before continuing.
- In [Partner Center](https://partner.microsoft.com/dashboard), open **Apps and games**, create an **MSIX or PWA app** and [reserve an available name](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/reserve-your-apps-name). Keep the exact reserved title.
- In **Product management → Product identity**, copy **Package/Identity/Name**, **Package/Identity/Publisher** and **Package/Properties/PublisherDisplayName**. Keep the punctuation and capitalization. The package name is different from the friendly title.

### 2. Build on Windows 11 x64

Install the Windows SDK including MakeAppx and the C++ build tools. In PowerShell, from the checkout, run this and paste the values at the prompts. They stay out of the source files, but publisher information is part of the package.

```powershell
$env:SPAN_STORE_NAME = Read-Host 'Package/Identity/Name'
$env:SPAN_STORE_PUBLISHER = Read-Host 'Package/Identity/Publisher including CN='
$env:SPAN_STORE_DISPLAY_NAME = Read-Host 'Package/Properties/PublisherDisplayName'
$env:SPAN_STORE_TITLE = Read-Host 'Reserved product title'
$env:SPAN_STORE_VERSION = '1.0.0.0'
npm run installer -- --store
```

The Store version is separate from Span's preview version. Start with `1.0.0.0` for a first submission and increase one of the first three parts for updates. The first part must be positive. Leave the fourth at zero for the Store. See [Microsoft's package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements).

Look for the file ending in `-store-submission.msix` under `out/installers`. Packaging unpacks the MSIX, compares the payload and runs it with a disposable profile. The unsigned file is for Partner Center only. Running extracted files doesn't verify Store installation. Test an installed copy through a limited audience or a separately signed test package. Run the Windows App Certification Kit and check update, removal, local discovery and the native helper.

### 3. Submit for review

1. Start a [new submission](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/create-app-submission). Choose free pricing, availability, category, properties and age ratings. Upload the Store MSIX under **Packages**.
2. Describe the second-computer requirement and local network. Provide real screenshots made with the test pattern, a support contact, and the [privacy notice](https://github.com/Nirmit651/span/blob/main/docs/privacy.md). Review the notice against the shipping build. Add the [PolyForm Noncommercial license](https://github.com/Nirmit651/span/blob/main/LICENSE.md) under [Additional license terms](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-additional-information) and check the final listing.
3. Explain the restricted `runFullTrust` capability. Span is an Electron desktop app with a Win32 helper. It needs desktop window placement and capture, local network communication and user-authorized input control across applications. It runs at normal user integrity. The optional Windows virtual display requires a previously enabled driver. Span does not install that driver.
4. Give reviewers a reproducible path. Use two computers with compatible Span versions on one private network. Pair by comparing codes. Choose **Settings → Open test pattern**, share the pattern, then return it. Control, sound and extra displays are optional. Include instructions for getting the matching peer build.
5. Follow the [Store readiness checklist](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist). Review contact information, release timing and rights before selecting **Submit for certification**. Only replace the website's Windows build link once the public Store listing works.

## Development updates

### macOS

For repeat builds, select a local Keychain code-signing identity with `security find-identity -p codesigning`. Pin its 40-character fingerprint with `git config --local span.macSigningIdentity <fingerprint>`. For one build `SPAN_MAC_DEV_IDENTITY` overrides it. Missing configuration uses an ad hoc signature. An invalid configured identity fails the build. Keep the same install path and check screen, input, Keychain and local network access after updates. The public preview ignores this identity.

### Windows

Repeat builds reuse an unchanged native helper. With the development copy closed, `npm run package -- --refresh` updates app files in `out/Span` without replacing either executable. Native or runtime changes require full packaging. To build a development ZIP after compiling, use `node scripts/package.mjs --portable`. This is separate from Store distribution.

### Local installers

`npm run installer` builds a development DMG or MSIX. `SPAN_CHECK_INSTALLER=1` enables the extraction checks for local development packages. Preview and Store builds already perform those checks. The packager uses an application file allowlist, Electron ASAR integrity, runtime fuses and separate native helpers. It includes license notices. Copy a tested build aside before rebuilding the same version.

## Optional publisher signing

- **Mac** — Set `SPAN_MAC_IDENTITY` to a Developer ID Application identity and `SPAN_NOTARY_PROFILE` to a local notarytool Keychain profile. Run `npm run release:check`. When authorized to send the build to Apple, `npm run installer -- --signed --notarize` signs nested code, submits the DMG, staples the ticket and checks it. Follow [Apple's notarization guidance](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/). The experimental virtual display helper uses private APIs. Confirm acceptance on each supported OS.
- **Windows outside the Store** — Use SignTool with a certificate in the current user's Personal store. Set `SPAN_WIN_THUMBPRINT`, `SPAN_WIN_PUBLISHER` and `SPAN_TIMESTAMP_URL`, run `npm run release:check`, then `npm run installer -- --signed`. Verify the timestamp and publisher on a clean machine.

## Website

Run `npm run site:test -- --preview` to check the demo and layout at five sizes. Review the local images in `out`. Verify the published release tag before running **Actions → Publish Span website → Run workflow** on main. The [manual workflow](../.github/workflows/pages.yml) exports only `site/`. It never uploads local builds.

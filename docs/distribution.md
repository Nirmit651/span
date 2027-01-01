# Packaging and the download site

Run all commands from a clean checkout at the exact revision approved for testing. Follow the [build instructions](../README.md#build) first. Use a private signing machine with the native tools and credentials for each platform. Do not put signing keys, certificates with private keys, passwords, or notarization credentials in the repository or in chat.

## Development updates

### macOS

Use one Keychain code-signing identity for development, preferably Apple Development. Run `security find-identity -p codesigning` locally. Choose the exact 40-character certificate fingerprint for your own identity. Pin it in the checkout with `git config --local span.macSigningIdentity <fingerprint>` (replace the placeholder). Only the public fingerprint goes in Git's local configuration. For a single build, `SPAN_MAC_DEV_IDENTITY` takes precedence. An invalid or unavailable configured identity stops packaging. Without a setting, development builds use ad hoc signing.

Local builds from `npm run package`, `npm run package -- --stage` and `npm run installer` sign the app and its helpers with the configured identity. Keep using the same installed path. A new checkout needs its own setting. Switching from an ad hoc build can require one more Keychain approval and new Accessibility and Screen Recording grants. A stable [designated requirement](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements/) lets macOS recognize the app across rebuilds. It cannot grant permissions. A local self-signed certificate is for development on this Mac only. It does not establish publisher trust. The publisher build (`--signed`) always requires Developer ID and ignores this setting.

Span links a Mac launcher against the bundled Electron framework. Packaging checks that its build UUID differs from stock Electron because [macOS uses that UUID for Local Network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy). Keep the same signing identity and check discovery and reconnection after replacing an installed build.

### Windows

Use the same checkout for repeat builds. The build checks the native sources, build recipe, compiler settings and existing helper digest before reusing `dist/input.exe`. After changing SDK files or other tools in place, force a rebuild with `npm run build -- --force-native`. Antivirus can still scan any file.

For app code and UI changes, quit the target development copy and run `npm run package -- --refresh`. The default target is `out/Span`. For another development folder use `npm run package -- --refresh "C:\path\to\Span"`. The target must match a local record in `out/build-records` with the same Electron version and app version. Only changed app assets are replaced. Both executables stay in place. Use a full package for a changed helper, runtime, executable icon, licensing files or package metadata. Fresh packages, including `--stage`, always contain independent copies of the executables.

## Development installers

Run `npm ci`, `npm run build`, `npm test`, then `npm run installer`. This builds in a fresh temporary folder under `out`, separate from any installed development app. The packager copies an explicit list of application assets. It emits a versioned file and a SHA-256 sidecar in `out/installers`. The same version, architecture and status replace an earlier local output. To preserve a candidate, save it separately before rebuilding.

- **Mac** requires Xcode Command Line Tools. The development DMG uses the pinned local identity or an ad hoc signature. Both check bundle integrity. Neither establishes a trusted publisher. The DMG contains Span.app and an Applications shortcut. The signed `native/playback-display` helper uses private macOS classes. Test it on each supported macOS version. A failed start leaves sharing available on the physical display. Run `hdiutil verify` on the image. From the output directory run `shasum -a 256 -c <filename>.sha256`.
- **Windows** requires the x64 Windows SDK with MakeAppx, including when using Zig. The Windows 11 package uses the packaged desktop app model at normal user integrity. Packaging unpacks the MSIX and compares the two executables and the complete app archive with the inputs. Use `Get-FileHash -Algorithm SHA256` and compare the result with the sidecar. An unsigned development MSIX is a packaging test. Do not install an untrusted certificate to open it. Use the unpackaged development build for local testing.

- **Windows portable ZIP** runs without MSIX registration or an SDK. On Windows 11 x64, run `npm run build` and `node scripts/package.mjs --portable`. The packager extracts the ZIP, compares both executables and the app archive, then launches the extracted copy with a disposable profile. Verify the sidecar and extract the entire ZIP into its own directory before launching `Span.exe`. It is unsigned. A checksum alone cannot identify the publisher. Keep OS and antivirus protections enabled.

All three packages use [Electron ASAR integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity) for the application code and UI. Packaging compares each archived file with its source and embeds the header hash in the Mac bundle or Windows executable before signing. The [runtime fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) restrict loading to the archive and disable RunAsNode, NODE_OPTIONS and Node inspector arguments. Helpers live in the separate `native` resources directory so launching them needs no temporary extraction. Keep publisher signature checks for the runtime and helpers. Unpackaged development copies still support the separate refresh workflow.

The desktop CI workflow extracts each installer, launches the extracted app with an empty profile and restarts it with the same profile to check audio. For the same checks locally, set `SPAN_CHECK_INSTALLER=1` when running `npm run installer`. The test neither registers the MSIX nor replaces the installed app. CI has read-only repository permissions and does not upload installers. A checksum identifies the file tested. Use the publisher signature to authenticate a download.

## Check a signing machine

After configuring the variables for your platform below, run `npm run release:check`. It lists missing prerequisites without building, signing or sending anything. macOS checks the local Developer ID identity, the presence of a notarization profile name and the Apple tools. Windows checks the current user's code signing certificate, validity dates, private key, exact publisher, timestamp URL format and SDK tools. The check cannot verify the notarization account, the timestamp service or publisher trust. Test those on the authorized signed build.

## Apple Developer ID

Use an [Apple Developer ID Application certificate](https://developer.apple.com/help/glossary/developer-id-certificate/) with the private key in Keychain. A DMG uses the Application identity. An Installer identity is for a signed PKG. Check the available identities locally with `security find-identity -v -p codesigning`.

```sh
export SPAN_MAC_IDENTITY="Developer ID Application: Your Organization (TEAMID1234)"
npm run installer -- --signed
```

The signing path uses a secure timestamp, hardened runtime and inside-out signatures for input, framework libraries and tools, helper apps, frameworks and Span. Only the Electron applications get the JIT entitlement. The first image is marked unnotarized. Test the signed app's launch, capture and helper permissions before submission. Reuse the same certificate identity, bundle ID and installation location across updates.

**Only after authorization to send the build to Apple**, create a local Keychain profile using `xcrun notarytool store-credentials` and follow Apple's [notarization instructions](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). The following command builds a fresh signed DMG, submits it to Apple, waits, staples the ticket and checks Gatekeeper. This does not publish a GitHub release.

```sh
export SPAN_NOTARY_PROFILE="span-notary"
npm run installer -- --signed --notarize
```

On a clean Mac, open the downloaded image, drag Span into Applications and launch it. Verify the publisher, permissions, pairing and helper after an upgrade. Remove Span by quitting it and moving the app to Trash. Forget paired devices first if also removing trust.

## Windows Authenticode

Use a trusted code signing certificate accessible to SignTool through the current user's Personal store. Confirm the subject and thumbprint locally with `Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert`. Set the publisher to the exact subject of your certificate. Confirm the timestamp endpoint with your certificate provider. The following are placeholders.

```powershell
$env:SPAN_WIN_THUMBPRINT = '<certificate thumbprint without spaces>'
$env:SPAN_WIN_PUBLISHER = '<exact subject including CN=>'
$env:SPAN_TIMESTAMP_URL = '<provider RFC 3161 endpoint>'
npm run installer -- --signed
```

[SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) uses the thumbprint to select a certificate. Both file and timestamp digests are SHA-256. The app and helper are signed before packaging. The final MSIX is signed and verified too. Preserve the package identity and publisher on upgrades and increment the version. Review the [MSIX manifest](../packaging/AppxManifest.xml) before the first release. On a clean Windows 11 PC, open the signed MSIX with App Installer and check the publisher. Test install, launch, local networking, helper control, upgrade and removal from Settings → Apps → Installed apps.

## Website

Open [site/index.html](../site/index.html) locally or run `npm run site:test -- --preview` to check five viewport sizes and generate local PNG previews in `out`. The demo uses static files, including two original generated landscape images. It never requests device access. No external fonts, tracking or API keys are needed.

The site links to the repository and [GitHub Releases](https://github.com/Nirmit651/span/releases). When the first signed installers are available, update the availability message and verify the download links. The site and desktop releases are independent.

After approval to publish the website, choose **Settings → Pages → Source → GitHub Actions** in GitHub and run **Actions → Publish Span website → Run workflow** on main. The [manual workflow](../.github/workflows/pages.yml) exports only `site/` and uses the GitHub Pages environment. See [GitHub's Pages documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). Changes to main alone never trigger it.

Before distributing any desktop release, complete the [security checklist](security.md), run the [physical tests](verification.md), review licenses, and obtain release approval. A valid signature or a passing CI job alone does not establish release readiness.

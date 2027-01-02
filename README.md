# Span

Drag a live window between a Mac and a Windows PC on the same private network. The app keeps running on the original computer. You can work in the viewer, send a window back the other way and choose which computer plays the sound.

[Website](https://nirmit651.github.io/span/) · [How it works](docs/design.md) · [FAQ](docs/faq.md) · [Privacy](docs/privacy.md) · [Security](docs/security.md)

## Get Span

Span is a **preview** for two computers you trust. Install the same version on both. It’s free for noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Third-party components retain their own licenses.

| Computer | How to get it |
| --- | --- |
| Apple silicon Mac with macOS 14 or later | [Mac preview (.dmg)](https://github.com/Nirmit651/span/releases/download/v0.1.1-preview.1/Span-0.1.1-macOS-arm64-preview.dmg) |
| Windows 11 x64 PC | [Unsigned Windows setup (.msi)](https://github.com/Nirmit651/span/releases/download/v0.1.1-preview.1/Span-0.1.1-Windows-x64-setup-unsigned.msi) |

On Windows, quit older copies and open the MSI once. Start **Span** from the desktop or Start menu. Windows may warn about the unsigned installer. The [release guide](https://github.com/Nirmit651/span/releases/tag/v0.1.1-preview.1) covers setup, optional checksums and limitations of the downloadable builds.

**Before opening the Mac preview** — Apple hasn't notarized this build. It uses an ad hoc signature and macOS may block the first launch. Read the [installation and verification steps](docs/faq.md#how-do-i-install-the-mac-preview). If macOS can’t verify Span, go to **System Settings → Privacy & Security**, scroll down to **Security** and click **Open Anyway** next to Span.

## First share

1. Start Span on both computers. Allow local network access on your trusted network. Choose **Pair** on one computer. Check that all three groups of characters match on both screens, then select **Codes match** on each.
2. Open **Settings → Open test pattern**. Choose **Share a window**, select the test pattern and click **Share**. Start with **Keep here** for sound and leave control off.
3. To interact, enable **Allow keyboard and mouse control** on the sender and click inside the viewer. Remote input can affect other apps on the source. Only grant it to someone you trust to operate the whole computer.
4. Choose **Return window** to bring the original back. **Ctrl + Shift + F12** releases control and stops sharing. **Esc** brings the pointer back during desktop control.

On Mac, grant **Screen & System Audio Recording** to share other apps and **Accessibility** for input control. Local Network and Keychain prompts are separate. Span doesn't need camera or microphone access.

## Work across both screens

- **Move windows.** Use **Arrange** to match the edges on your desk. Enable **Window dragging**, then drag a restored window by its title bar to the shared edge and release. For view-only sharing, use the picker and leave control off.
- **Move one tab’s sound.** Click **Request sound** in the viewer. On the sender choose the playing tab in the browser and enable **Share tab audio**. Use **Return sound** to send audio back while keeping the viewer open.
- **Move a desktop app’s sound.** Start playback and open Span on the sender. Under **Play sound on**, choose a computer next to the player. This affects the whole app. It requires [compatible playback and setup](docs/faq.md#how-do-i-play-a-desktop-app-on-just-one-computer).
- **Cross with the pointer.** Enable **Keyboard & mouse** on both computers. With no mouse button down, pause at the shared edge and keep moving across.
- **Send files.** Drop selected files into Workspace or choose **Send files**. Accept them on the receiver. **Shared clipboard** is a separate opt-in on both computers. Turn it off before copying sensitive content.

For more help, see the [FAQ](docs/faq.md) on background video, display flashes, permissions, file delivery and reconnecting.

## Build

Use Git with SHA-256 repository support, Node.js 24 LTS and npm. On Mac install Xcode Command Line Tools. On Windows install Visual Studio Build Tools with **Desktop development with C++**, MSVC and the Windows SDK. Use the x64 Native Tools Command Prompt if the compiler isn't detected.

```sh
git clone https://github.com/Nirmit651/span.git
cd span
git switch --detach v0.1.1-preview.1
npm ci
npm run build
npm test
npm run package
```

Open `out/Span.app` or `out\Span\Span.exe`. Keep the Windows folder together. For development on main, omit the tag checkout. Check `git rev-parse HEAD` on both computers before comparing builds. Quit one copy before starting another.

See [developer checks](docs/verification.md) and [Mac releases, Microsoft Store submission and development builds](docs/distribution.md). If you [report a bug](https://github.com/Nirmit651/span/issues), include the version and steps using disposable content. Public issues are visible to everyone. Leave out pairing codes, network addresses, personal files and private screenshots.

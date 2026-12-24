# Span

Development prototype for two computers on one private IPv4 LAN. Either end can send one window. The application remains running at its source. The receiver uses a regular resizable window alongside local apps. There is no account, relay, driver, virtual monitor or URL handoff.

**Use disposable content and a trusted peer.** In two-computer tests, both viewers sent a click and typed `Span42` into an external native counter on the other machine. A Mac focus change interrupted an earlier attempt and a click after resizing missed the button. Reliable title-bar transfer remains under test. See [the roadmap](ROADMAP.md), [architecture and source review](docs/design.md), [two-machine procedure](docs/verification.md) and [security and distribution](docs/security.md).

## Build

Use Git with SHA-256 repository support, Node.js 24 LTS with npm, and the native toolchain. Run commands from a normal user terminal.

- macOS 14 or later on Apple silicon is the main development target. Install Xcode Command Line Tools if needed. Check with `xcrun --find clang++`.
- On Windows 11 x64, use Visual Studio 2022 or newer Build Tools with Desktop development with C++, MSVC and the Windows SDK. Use the x64 Native Tools Command Prompt if automatic discovery through vswhere fails.
- Alternatively, extract a verified [portable Zig build](https://ziglang.org/download/) on Windows x64. We tested 0.17.1. In PowerShell, set `$env:SPAN_ZIG = 'C:\path\to\zig.exe'` for the current shell before building. Use the actual absolute path. This compiles the same C++ helper without a system installation. The first build can take several minutes.

For a new checkout on either computer run these commands.

```sh
git clone https://github.com/Nirmit651/span.git
cd span
npm ci
npm run build
npm test
npm run smoke
npm run package
```

For an existing checkout use `git pull --ff-only origin main` in the span folder instead of cloning. Rebuild both from the same commit. Compare `git rev-parse HEAD` on the machines. A recent Git is important here because this repository uses 64-character object IDs.

Open `out/Span.app` on macOS or run `.\out\Span\Span.exe` on Windows. Keep the complete directory together. These are development builds. Use `npm start` for a rebuild and launch under Electron during development. Development and packaged apps can have different OS permission and keychain identities. Quit one before starting another. Builds do not install system services.

For disposable testing, launch `out/Span.app/Contents/MacOS/Electron --temporary` or `.\out\Span\Span.exe --temporary`. The session ignores any saved identity, generates a new one and never saves trust or arrangement changes. Use this mode on both ends. The settings window should say **Temporary session**. Close via the tray or menu bar to end the session. Electron can still write ordinary cache files.

## Connect and share

1. Put both computers on the same trusted private network. Use the OS prompts for local network access. Allow only the intended development app on a private network. Never disable the firewall or security scanner.
2. Launch Span on both computers. Select **Pair** on one side only. Compare all three groups of characters on both screens. Click **Codes match** on each only when identical. Decline unexpected prompts. No keyboard, clipboard or window is shared by pairing alone.
3. On the source, choose **Settings → Open test pattern**. Click **Share a window**, select **Span test pattern**, then **Share**. Only a selected window is captured. For an external app use a non-sensitive editor with disposable text first. Keep it restored. An authorized primary click can request focus on the source. A keystroke alone never requests focus. On macOS, Screen & System Audio Recording permission is necessary for external windows. If denied, use System Settings → Privacy & Security and restart the app. Rebuilding an ad hoc bundle can change its permission identity.
4. To interact, check **Allow keyboard and mouse control** in the picker or under **Sharing controls** on the sender. This is powerful OS-level input. Use it only with someone you would permit to use the entire computer. Mac input requires Accessibility permission for the responsible app or helper. Do not run as administrator. Check for **Control enabled** and click inside the received picture before typing. Choose **Return window** in the viewer or **Sharing controls → Stop sharing** on the sender. Closing the viewer also ends capture. The original stays open. The viewer normally scales the image. To change the actual window size, separately enable **Allow resizing the original window** on the source. Keep the original in front and drag a corner of the viewer. The new source size remains after return. Fixed-size, maximized, off-screen or obscured windows may refuse to resize.
5. Click **Arrange** and select a local display on each machine. Drag the green display or choose a side. Use opposite sides and matching alignment on the other computer. **Map full edges** scales the entire edge proportionally. The other options only connect the overlapping region in logical pixels. Turn on **Window dragging** on the sending computer. Choose **Ask each time** for individual approvals or **Share and allow control** to authorize future edge drops until disconnect, emergency release or switching dragging off. Direct sharing leaves audio and resizing off. Drag a normal title bar at least 24 logical pixels toward the chosen edge and release the pointer within 24 logical pixels of it. Aim just inside the screen before the half-screen tiling preview. Capture starts on release. Span tries to move the original back to its starting location and opens the viewer along the receiving edge. Click a field in the picture to type. Return by dragging the viewer's title bar to the joining edge, even if outgoing dragging is off there. Snapping, fast gestures or custom title bars can defeat detection. Use **Share a window** or **Return window** if needed.
6. For desktop control without streaming, enable **Keyboard & mouse** on both computers. Set opposite edges. Rest the pointer against the edge briefly. A small focused panel receives input. Move back over the joining edge or press Escape. **Ctrl + Shift + F12** releases control and ends sharing on either machine. Use Fn on keyboards where F12 is a media key. The tray also has **Release control**. A failed shortcut registration disables input controls.
7. Enable **Shared clipboard** on both ends only for non-sensitive data. Copy new text or a PNG-compatible image after enabling. File clipboard is explicit. Copy in Finder or Explorer, select **Send files → Offer copied files**, then **Receive** and **Copy files** on the destination. Paste before clearing or disconnecting.
8. Alternatively, use **Send files → Choose files** or drop files or folders into Span. Accept on the other computer, then **Drag out** into Finder, Explorer or a compatible application. This requires a second drag. Originals remain untouched. Staging is temporary and cleared after 30 minutes, cancellation, disconnect or normal exit. Do not treat this as persistent storage. A crash can leave staging data behind.
9. Closing the workspace leaves the app running in the menu bar or notification area. **Disconnect** pauses discovery and terminates active sessions. In normal mode, **Settings → Forget device** removes the local saved profile, including pairing and display preferences. Forget on both sides before re-pairing. Locking the screen pauses networking until you reconnect.

## Limits and troubleshooting

- Discovery uses UDP broadcast on 47621. Signaling and data use TCP 47621. Media uses direct WebRTC UDP candidates. Use the same local subnet without guest isolation. A VPN or a managed network can interfere. If discovery fails, check Local Network permission and private network rules, confirm both apps are open and run the paired diagnostic. Do not forward these ports to the Internet.
- When pairing from Windows, Span first asks the Mac to open the connection. Either computer can send a live window over that connection. Decline mismatched codes. A certificate mismatch means the connection was refused. Verify device identities before retrying. Never install a certificate or turn off inspection to make a test pass.
- If a window is blank, missing or freezes, check permissions and restore the original. DRM video, protected desktops, UAC and elevated windows are unsupported. Menus, dialogs, overlays and additional windows may be separate OS surfaces. Handle them locally. The app cannot reliably detect protected black frames.
- If the viewer says **Input blocked**, bring the original to the front on the source and check Accessibility on macOS. Click the remote field and retry using disposable text. Blocked keys are discarded. The test pattern reports whether a local keystroke supplies a physical code or only a key value.
- Audio is off by default. Opting in requests all system audio, including unrelated applications. Platform support varies. Audio can be absent, duplicated or silent. Do not enable it with private audio playing. No application-specific isolation or measured lip-sync guarantee.
- One trusted peer, one selected display edge per machine and one stream at a time. Span suspends desktop crossing during streaming. Local and remote input can compete for the same system pointer and focus. No seamless cross-edge transfer of an existing mouse-down, IME composition or secure attention keys. US physical key mappings cover common shortcuts. Scaling, focus and app-specific shortcuts require hardware checks.
- File limits are 256 entries, 512 MiB total and 200 characters per relative path. Avoid symlinks, device names, invalid Windows characters and case collisions. A failed transfer must be offered again. Clipboard limits are 512 KiB for text and about 3.7 MiB for PNG. Sensitivity markers are best effort.
- Open **Settings** to check permissions. **Diagnostics** shows local addresses, CPU and memory. During a stream it shows video bitrate, codec, available engine, fps, drops, ICE RTT and capture-to-display estimates when exposed by Chromium. A low static fps can be normal.

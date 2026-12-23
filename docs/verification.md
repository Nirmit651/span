# Verification protocol

Record commit, OS builds, CPU and GPU models, network medium, refresh rates, logical and physical display sizes and scale factors. Use disposable profiles, non-sensitive applications and test files. Keep the source keyboard accessible. Stop immediately if input goes to an unintended target. No public artifact or screen recording is needed.

## Repeatable checks

From each checkout run `npm ci`, then `npm run build` before any tests. Node 24 runs TypeScript test imports through type stripping. A built helper is necessary for native checks.

| Command | Observable result |
|---|---|
| `npm test` | TLS peers refuse data before confirmation, reject a wrong identity, reconnect and expire a silent connection. Other tests cover framing, coordinate mapping, invalid input, clipboard conflicts, file cancellation, path safety and helper EOF. Hosted runners alone exercise the actual file clipboard to avoid replacing local contents. |
| `npm run smoke` | Two isolated local peers pair over TLS and negotiate WebRTC. Receiver samples show 1920×1080 synthetic video with changing stripe positions. |
| `npm run av` | Local WebRTC test with synthetic motion, flashes and tones. Requires at least five matching audio and video markers. Repeat with `npm run av -- --delay-audio` for a 200 ms sender audio delay. Compare medians and retain startup outliers. |
| `npm run frame` | Captures the moving test application's WebFrame and a frame audio track through the display media handler. Verify the receiver sees motion. Audio packet counts can represent silence. |
| `npm run native` | Captures only the visible test window by OS window ID. macOS exits with code 2 if permission is missing. Tested separately from frame capture. |
| `npm run pair` on both machines | Quit all Span instances first. Both disposable peers discover one another. Verify identical codes and type yes at each terminal. One side reports p50 and p95 for 50 TLS round trips. Each side must report a verified 512 KiB random file. The utility uses temporary identities, does not inspect real clipboards and times out after two minutes. |

For a deliberate disconnect, run `npm run pair -- --reconnect` on both computers. Expect automatic reconnection with the same fingerprint before the round trips and file checks. This closes a test socket without changing the network adapter. It does not test suspend or loss of Wi-Fi.

If both local TLS tests fail on Windows, rerun `node --test tests/link.test.mjs` and inspect the first connection error. A certificate mismatch means the peer identity did not match the disposable server. Keep pin checks and OS protections enabled. Report the failure separately from the two-computer test. The physical Windows PC built successfully but both localhost TLS checks timed out at `12e8b6c`. The outbound connection from the Mac to that PC succeeded during the LAN trial.

For the packaged version run `out/Span.app/Contents/MacOS/Electron --span-test --native-test` in macOS Terminal or `.\out\Span\Span.exe --span-test --native-test` on Windows. Tests inspect pixels only on the generated pattern. The normal application does not sample or log image data for metrics.

## Physical two-computer matrix

### Independent native window

Run `xcrun swift scripts/counter.swift` on macOS or `pwsh -NoProfile -STA -File scripts/counter.ps1` on Windows. Use the existing execution policy. Both open a standalone native app with disposable state and no network code. The Mac version requires the Swift toolchain. Windows needs PowerShell with Windows Forms. Use `--check` on Mac or `-Check` on Windows for a local button self-test.

1. Locally verify Select All and type a single letter. Pair both copies of Span in temporary mode. Leave audio and clipboard off.
2. Click **Share a window** and filter for **Span external test counter**. Check the control and audio boxes, press Escape, then reopen the picker. Verify both are off and search again. Confirm the exact selection before sharing. Restore focus to the original. Verify **View only** on the other machine and confirm that clicking Count there leaves it at zero.
3. Open **Sharing controls** and grant control and resizing on the sender. Bring the original back to the front. Verify **Control enabled**. Focus a local app on the receiver, then click Count once in the viewer. Verify the first click increments the counter exactly once. Select the text with Command-A or Ctrl+A, and type a capital followed by lowercase letters. Verify the exact string and count on both screens.
4. Resize the viewer and check the source dimensions change. Click Count again. Use **Return window**. Re-share to confirm the unsaved state survived. Re-enable control and use Ctrl + Shift + F12. Confirm both source options turn off and the original stays open. Close the counter after testing. These checks do not need real documents.

For Windows-to-Mac typing, first open **Settings → Open test pattern** locally on Windows. Click its field, press a single x and record the diagnostic above the stripe. Repeat separately with a physical keyboard and Computer Use. In the Mac window viewed on Windows, try Ctrl+A and individual keys for `Span42` without pasting. Verify both ends. With only disposable windows open, bring a different test window forward on the Mac and try a single x from the viewer. Neither field should change. Check for **Typing blocked**, refocus the original, and confirm the next accepted key clears that message without replaying the rejected key. Repeat in a new disposable TextEdit document. Both builds must include the rejection status for this check.

### Acceptance matrix

Perform each row twice, reversing sender and receiver. Use the same commit. Record pass, fail or blocked separately for each direction. A failed or skipped item stays open even if CI is green.

| Exercise | Procedure and pass condition |
|---|---|
| Discovery and pin | Start both. Decline once. Confirm no input or content flows. Reconnect, compare codes and approve on both. Restart both, verify automatic connection and disabled control toggles. Forget on both and verify re-pairing is required. |
| First live window | Use **Settings → Open test pattern**. Share only it with keyboard and mouse control enabled. Verify the moving stripe, type a disposable phrase, click the button and confirm the original changes. Verify closing the viewer preserves that state and stops transmission. Repeat with TextEdit and Notepad. |
| Edge window offer | Move a title bar slowly to the selected edge. Decline once and verify no capture. Accept the next offer. Resize and minimize the viewer. Bring it back, then drag to the return edge. Confirm original unsaved text survives. Check source visibility and focus requirements. |
| Arrangement | Open **Arrange** and drag the peer tile to each side. Verify the mismatch hint, then set the opposite side and same alignment on the peer. With unequal logical heights, choose centered left and right edges. Confirm the extreme ends of the larger display stay local and the midpoint crosses and returns at the same height. Switch to full edges and repeat at the ends. |
| Coexistence and pop-ups | Switch to a local app on each machine. Confirm no desktop takeover. Open a menu, dialog and separate window. Record omitted surfaces and blocked input. Check remote keystrokes never reach a different foreground app. |
| Pointer and keys | With no active stream enable desktop control on both ends. Enter and return through all four edges, left and right click, scroll, drag within a test drawing, hold Shift and test Cmd/Ctrl+A, C, V, Z. Try local input at the same time. Document losses, especially a button already down when crossing. |
| Scale | Repeat on a secondary monitor with a negative origin, Retina and 100%, 125%, 150% or 200% Windows scale where already configured. Test all four picture corners after resizing to a different aspect ratio. Check letterbox clicks are ignored. |
| Clipboard | Enable on both. Copy fresh Unicode text and a small test PNG. Confirm paste each way without repeated changes. Copy different text nearly simultaneously. Confirm a newer local copy survives. Disable, then verify subsequent copies remain local. |
| Files and folders | Offer a nested folder with a zero-byte file and a small PNG. Decline, cancel midway and retry. Verify source bytes remain intact. Compare `shasum -a 256` with `Get-FileHash -Algorithm SHA256`. Drop a staged copy in Finder, Explorer and a local HTML file input without submitting it. Test explicit file copy and paste too. A two-stage interaction does not pass continuous native drag acceptance. |
| Public video | Use a public unprotected YouTube video with an on-screen timer or clap marker in a disposable browser profile. Record the timestamp and playback settings. Transfer while playing, seek, switch to another local app and return. Check no tab reload or restart and no unrelated window is visible. Test optional audio with other apps silent, assess duplicate sound and verify the connection does not expose unrelated content. |
| Recovery | Release with Ctrl + Shift + F12 during a drag and while a modifier is down. With disposable apps only, quit one peer, interrupt the test connection, sleep and wake, then terminate just the test instance. Check local typing and pointer recovery, blocked stale inputs, cleanup and re-pair behavior. Do not alter system security settings. |

## Measurements

For the synthetic LAN measurement, compare the sender's generated and encoded counts to the other machine's decoded frames. After five valid samples, five consecutive samples with fewer than 24 new decoded frames each fail this diagnostic. The stall check is independent of the 60 fps product target. A measured run needs 65 valid video samples for the summary.

For a bidirectional audio transport trial add `--av-test` to both LAN test commands below, optionally with `--measure`. This replaces capture and input with a moving generated 1920 × 1080 pattern. Use the same options on both sides. Expect eight matched markers per receiver or at least fifty in measurement mode. No microphone, system loopback or audible output is required. With `--delay-audio`, each sender schedules each tone 200 ms late.

The receiver pairs four flash colors with distinct frequencies. It subtracts the [expected video display time](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback) from the observed onset through a [silent Web Audio output](https://developer.chrome.com/blog/audiocontext-setsinkid/). Positive values mean audio was observed later. The analyser polls every 5 ms with a 512-sample window. Browser scheduling, startup and separate processing paths affect results. Missing markers and pairs a second or more apart do not yield offsets. Passing confirms detection only. Test real speakers and source sound separately.

Collect at least 60 one-second samples after warm-up for static text, scrolling and 1080p60 motion, in both directions. Use **Settings → Diagnostics** plus Activity Monitor or Task Manager. Record frame size, codec, implementation when reported, decoded fps, drops, bitrate, RTT, CPU and memory. Compute median and p95 from sorted samples. Compare idle, shared, minimized and returned states. Packaged development tests print JSON statistics to stdout. Short fixture runs are functional checks only.

WebRTC's estimated capture-to-display duration uses expectedDisplayTime minus captureTime, where available. RTT is a network measurement. Neither measures click-to-photon latency. For a true latency trial film a disposable input marker and both screens in the same high-speed shot, count frames and divide by camera frame rate. Measure audio offset from a known synchronized flash and clap with the sender acoustically isolated, at the start and end of a long clip. Record offset and drift, without assuming that transport synchronization proves playback quality.

### Isolated two-computer streaming check

Quit Span on both hosts. For this check only, Node and Electron suffice without the native build tools. Run `npm ci` and `npm run build:media` from the same commit on each computer. Use a trusted private subnet and a separate trusted channel for comparing public certificate fingerprints.

1. Use the Mac as listener and run `npm run lan` in an interactive terminal. Keep the terminal open. Copy its full public test fingerprint. With remote Windows terminals the listener twice failed to read standard input. The Windows connector takes its pin as an argument instead.
2. On the other computer run `npm run lan -- --connect=LISTENER_IPV4 --pin=LISTENER_FINGERPRINT`. Replace the placeholders with the listener's private LAN address and full fingerprint including colons.
3. Type the connecting computer's public test fingerprint into the listener terminal. Confirm the fingerprints directly from the two terminals. Close the test if uncertain. The test uses fresh identities each run and saves no trust.
4. Expect motion measurements in both terminals, a test field response, and a PASS on each side. The Windows source is the test window. On a Mac without Screen Recording permission, only the built-in fixture's own application frame is used. Add `--frame-test` to force this narrower check. The receiver requests a fixed click and character on the source fixture via TLS. The application sends them only to its own test field. This does not exercise OS-wide input injection. Neither real clipboard nor system audio is used.

The test reports beacon observations separately. A Windows pairing request can ask the Mac to initiate TLS. If the invitation receives no response, the requester tries a direct connection. Failure to exchange video after successful TLS can indicate blocked WebRTC UDP. Keep OS protections enabled.

### Measured fixture and native input

Use the same isolated test with `--measure` on both ends. With a packaged build, replace `npm run lan --` with `out/Span.app/Contents/MacOS/Electron --span-test --lan-test` or `.\out\Span\Span.exe --span-test --lan-test`. Retain the connector's address and fingerprint arguments. This mode uses a frameless 960 × 540 logical window, caps capture at 1920 × 1080 and requests 60 fps. Check the actual decoded size on each device. The test samples moving content for at least 65 seconds and expects each remote fixture to turn magenta after input. A visible response must be decoded at the other end.

For an optional native check, add `--check-input` only on the machine where you permit a real OS click and letter X. Build the native helper first. Leave the test pattern in front and avoid touching the keyboard and mouse. The peer can request only the fixed exercise, once. The helper checks the local fixture window ID, foreground window and pointer target. Close the fixture to cancel. This test cannot establish free-form keyboard or pointer control.

To collect statistics, pipe each terminal's output through `tee span.log` on macOS or `Tee-Object -FilePath span.log` in PowerShell. Keep fingerprints private to the test. After completion run `node scripts/metrics.mjs < span.log` in a POSIX shell or `Get-Content span.log | node scripts/metrics.mjs` in PowerShell. The tool summarizes the last 60 valid samples before the exercise. Counts of frames and drops include warm-up. The audio offset summary uses every detected pair, including startup. It reports the signed median and p95 as well as the p95 absolute error. CPU and working set cover the Electron processes on the receiving computer, including its simultaneous outbound stream. Shared memory can be counted more than once.

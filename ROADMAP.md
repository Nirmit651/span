# Span milestones

A check records only the stated verification. Physical acceptance requires both directions on two computers. [Test procedure](docs/verification.md) · [source review](docs/design.md)

## Completed checks

- [x] Review the reference implementations, licensing and supported capture and drag APIs. R-ShareMouse review was limited to available indexed source.
- [x] Launch the Mac development app, inspect diagnostics, disconnect and reconnect discovery, click the disposable fixture and quit.
- [x] Test confirmation, peer pinning, rejection, reconnection and failure detection with real TLS sockets on one host.
- [x] Exercise clipboard conflict logic, input mapping, file validation, cancellation and multi-chunk transfers in automated tests.
- [x] Build and package on hosted macOS and Windows. Check the OS file clipboard and verify a moving 1080p synthetic stream on each.
- [x] Verify decoded movement from a selected Windows fixture window and a macOS application-owned WebFrame on hosted runners.

[CI evidence for 7740e8f](https://github.com/Nirmit651/span/actions/runs/51231084498) includes 11 passing tests per OS. Windows reported 214 decoded frames at 784 × 500, 55–58 fps and 30–32 ms estimated capture-to-display in the last two samples. Hosted macOS frame capture reached 221 frames at 1600 × 1016, with estimates of 101–118 ms. The physical Mac also ran a short local application-frame trial at 3200 × 2032 with VideoToolbox, 243 decoded frames, 59–60 fps after warm-up and 50–68 ms estimates. These are same-machine samples, not a sustained LAN benchmark. Audio packets alone do not establish audible playback or sync.

## Next acceptance gates

1. **Interactive Windows and Mac capture.** Verify a native click and typing on a live fixture, then physical cross-OS control of an ordinary editor. Keep another app usable, return the viewer and preserve unsaved text. Check protected content and focus rejection.
2. **Two-machine networking and safety.** Run the pair diagnostic both ways. Test unequal DPI and real external displays, sleep, lock, lost network, simultaneous input, cancellation, app termination and emergency release. Verify new permissions are never inferred from previous sessions.
3. **Window behavior.** Test the title-bar heuristic against snapping, custom browser frames and drag-back. Improve automatic restoration, resize propagation and input isolation. Add separate consent for child surfaces and check dialogs and menus.
4. **Clipboard and drag.** Verify fresh text and image copies across hosts and native drop into Finder, Explorer and a browser field. Implement single-gesture edge transfer using AppKit promises and Windows virtual objects, with staged compatibility for path-only receivers. Test cancellation before first read.
5. **Media.** Measure 60-second and long-running 1080p60 trials in both directions, including YouTube playback without reload. Verify resolution, audio offset, drift, duplicate sound, CPU, GPU, bandwidth, dropped frames and click-to-display latency. Investigate app-specific loopback and static capture cost.
6. **Distribution.** Independently review trust boundaries and recovery, sign, notarize, test clean installation and upgrades, then request approval for any release. [Release checklist](docs/security.md)

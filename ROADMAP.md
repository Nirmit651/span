# Span milestones

A check records only the stated verification. Physical acceptance requires both directions on two computers. [Test procedure](docs/verification.md) · [source review](docs/design.md)

## Release checks · 31 December 2026

- [x] [Windows and Mac builds](https://github.com/Nirmit651/span/actions/runs/53012244864) exercised covered Windows controls, full-screen Chrome coverage, minimization, a viewer crash, and development installers. Repeated restored and maximized edge gestures have automated coverage. Separate tests cover lock and unlock with a trusted peer, preserving manual disconnect and clearing the old session.
- [x] Five hidden Windows windows streamed to the physical Mac over Wi-Fi for five minutes on `a4968a761`. The Mac decoded 35,988 frames at 1888 × 950, about 24 fps per source, with 13 drops by the first sample and zero freezes. All 1,500 frequency probes matched including ten seconds of independent mute. No sender drains or receiver audio packet loss were reported. The receiver counted 20 concealments. These were generated patterns and silent sinks.
- [x] The opt-in receiver can save completed edge drops in separate new Downloads folders. Automated checks cover collisions, consent, quotas and retention after disconnect. A drop into a specific application still needs a receiving drag.
- [x] On `87ca561df`, the physical pair sent three Windows and two Mac sources simultaneously over Wi-Fi. Both passed five minutes at about 24 fps per stream. The Mac measured two startup pauses (222 and 245 ms), Windows none. Neither reported further freezes, drops or packet loss. All 1,500 frequency probes matched. The receivers reported 11 audio concealment events in total. Both peers verified cancellation, duplicate names, nested files and consent reset in temporary folders.
- [x] The existing MikeTheTech driver accepted a [temporary virtual display](docs/verification.md#windows-temporary-display) using the Windows display configuration API. The physical primary remained at 2560 × 1440. Chrome kept playing under a topmost full-screen app and after minimizing. Returning the window left the virtual output disconnected.
- [x] Both [hosted builds](https://github.com/Nirmit651/span/actions/runs/53025339679) verified the packaged audio switch test and built development installers with [archive integrity checks](docs/distribution.md#development-installers). The local Mac DMG passed a read-only launch, signature check and playback test.
- [x] On [`cedac7308`](https://github.com/Nirmit651/span/actions/runs/53032267774), the Mac forwarded all 15,332 packets from a 44.1 kHz test tab over five minutes with no measured waveform jumps or gaps. Both machines passed simulated delivery bursts at 44.1 and 48 kHz. The physical PC passed Chrome full-screen and minimize recovery with the virtual display. Corner mode stalled under the topmost full-screen fixture on this PC.
- [x] The full-screen window held focus while a different surface covered the original. Checking the focused window’s bounds fixed the stall in two physical PC trials with a disposable Chrome profile. Both passed full-screen playback, a separate overlay, minimize recovery and reopening the sound chooser.
- [x] On the Mac, a silent track switched to a selected output and back to the default. A [simulated lock](docs/verification.md#recovery-checks) revoked control, audio and file permissions and rejected stale input after unlock.
- [ ] Repeat title-bar drops, browser choices and speaker playback on the pair. Verify the new Downloads option with Finder and Explorer, test physical output-device changes and confirm that locking either computer ends the control grant.
- [ ] Complete the [distribution checks](docs/security.md#before-distribution), including publisher signing, notarization, clean installs and upgrades.

## Two-way sharing and daily use

- [x] Exercise simultaneous offers, independent returns, desktop control during streaming and encoder budgets with local WebRTC sessions. Cover clipboard contention, delayed pointer ticks and Windows drag cancellation in regression checks.
- [x] On `17331a8e9`, the paired Mac and PC decoded moving 960 × 540 test patterns in both directions. Across 60 one-second samples after warmup the Mac received a median 59 fps with no reported drops or freezes. Estimated capture-to-display time was 53 ms at the median and 61 ms at p95. A separate input step failed when a different window covered the unparked Windows test field.
- [x] The Mac retained both permissions across a second build with the same signing identity. The Windows refresh reused both executables. On the PC the parked WinForms test passed click, drag, cancellation and restore checks. Two standalone Windows loopback tests stopped on a certificate mismatch before input. The paired connection passed fingerprint verification.
- [x] In Workspace both devices sent and received one pattern at once on `17331a8e9`. The user confirmed smooth pointer crossing and continued video. Both fields showed Y. After returning the Windows pattern the Mac still reported 58 fps at 1600 × 1080 with zero drops. Both windows then returned independently.
- [x] The Mac pointer stopped at the display edge when the field was partly off screen. Centering the original restored remote access. A Mac drag selected text in the parked Windows window, but the next click failed twice. AppKit and renderer checks cover clipped clicks and interrupted drags respectively.
- [x] On the same pair, Windows received the last of three rapid text copies from the Mac. The Mac received multiline Unicode text from Windows. Both machines received a test image. Clipboard sharing was switched off on both afterward.
- [x] On `e95cceeff`, the signed Mac test reached a clipped field and received X. The user selected text in the Windows pattern, released, clicked once and typed Q from the Mac. Both macOS privacy grants survived rebuilding. Keychain approval was separate.

## Shared browser sound panel

- [x] The user confirmed all five live streams played on the physical pair with build `db3aa0d36`. The Mac had one temporary display and all five sender ports in use.
- [x] One disposable Chrome panel authenticated five requests. The Mac playback check verified panel placement, closure on final return, motion, input and display cleanup. An offscreen test used simulated picker results and five real audio worklets to check independent returns.
- [ ] Verify a second real browser selection in the same panel on paired machines, cancellation, independent mute and restoration after closing the panel. Browser indicators and the per-tab picker remain required.

## Windows background playback and Workspace audio

- [x] [Windows checks on `b6d1cfaf8`](https://github.com/Nirmit651/span/actions/runs/52215524089/job/161469119045) verified decoded motion in a disposable Chrome profile playing a local WebM under a topmost full-screen app. Minimizing Chrome while covered recovered in the same viewer. The covering app retained focus. Separate checks verified early minimization, automatic and manual restore, maximized picker sharing, normal bounds on return and closing the source.
- [ ] Repeat the final build on the physical Windows-to-Mac pair with a live Chrome video. Verify long playback, foreground focus and the selected sound route before and after minimizing. An earlier Windows PC test reproduced a hidden source with one frame per second and no detected motion.
- [x] A [Windows runner](https://github.com/Nirmit651/span/actions/runs/52209554269) reproduced a frozen stripe with Chromium reporting a hidden window. On [the next run](https://github.com/Nirmit651/span/actions/runs/52209936693) the same viewer decoded motion after placement, foreground coverage and both automatic and manual restoration. The covering app kept focus. Windows uses a small visible corner, with no monitor driver.
- [x] On the Mac, a real Chrome panel minimized and reopened with video still moving, then closed after return. Automated Workspace checks target the correct window for sound changes. The browser picker still requires local selection.
- [ ] On the physical pair, check a Windows Chrome video behind another maximized app and verify two real tab selections from Workspace. Exclusive full-screen apps may prevent window rendering.

## Explorer, edge offers and reconnects

- [x] The Windows app enables Send with Span by default and repairs a shortcut with the known name, arguments, description and executable name. The opt-out survives a temporary pairing. Disposable Windows shortcut checks cover setup, replacement, opt-out and an unrelated link.
- [x] The edge gesture has one setting under Files. A detected drag always shows its drop box when enabled. Local Mac checks cover an early cue, release, cancellation, multiple offers and receiving after a second drag.
- [x] A local TLS test reconnected trusted peers after connection loss and verified a manual pause prevented retries.
- [x] On paired build `1992520be`, the user verified that Explorer’s Send with Span shortcut and a subsequent edge drop arrived as separate offers on the Mac.
- [x] On the physical pair running `bffd1b13a`, the Mac sent a view-only test pattern with local sound. Pausing the Mac Span process for 8.58 seconds interrupted heartbeats. Windows closed the old socket at 5.06 seconds. A new TCP connection was visible 0.86 seconds after resume. The workspace showed Connected, zero live windows and control, window dragging and clipboard off. A new share of the same pattern worked. Network adapters stayed on.
- [x] A loopback TLS relay discarded traffic in both directions, then refused the first retry. The peers reconnected without manual confirmation and only a fresh message arrived. Simulated suspend, locked resume, unlock and duplicate wake calls exercised the link layer separately.
- [x] The physical pair stayed disconnected after manual Disconnect until Reconnect was selected. Both apps returned to Connected without another code.
- [x] macOS recorded 23 seconds between entering sleep and waking from deep idle. The idle pair on `bffd1b13a` reconnected with zero windows and with desktop input, window dragging and clipboard off. A new Mac test-pattern share then reported H.264 at 1600 × 1080, 58 fps, 7 ms RTT and zero drops in one sender sample. Both apps stayed paired after cleanup.
- [x] During the Mac-to-Windows Wi-Fi interruption the user saw the Windows frame freeze and the original return to the Mac. The sound had stayed local throughout. The Mac subsequently had an established connection and no temporary screen. Windows showed Connected and no active share. Reconnect latency was not measured.
- [x] With Windows sending, the user confirmed Wi-Fi reconnection, stream teardown and return of the original to Windows on `f26428aa2`.
- [x] On the same pair, Windows slept for about 37 seconds during a silent view-only pattern share. The Mac saw 59 seconds between connection loss and reconnection, including sleep and unlock. Both workspaces showed the old share stopped and the three sharing switches off. The user confirmed motion and return on a new Windows share.
- [x] During a Mac-to-Windows view-only pattern share on `f26428aa2`, macOS recorded 18 seconds from sleep to full wake. The connection returned a second after wake with no media sockets, zero live windows and all three switches off. A new stream reached 57 fps at 1600 × 1080 with 6 ms RTT and zero reported drops in one sender sample. The pair stayed connected after return.

## Up to five windows on one temporary display

- [x] Mac Chrome playback fixture reproduced a stranded pointer without an input event. With the display guard, two entries returned automatically in 102 and 113 ms on the five-window run. A held press, click, hover and Space reached Chrome after the other viewers closed. The cursor was local at all 24 hover samples. Physical cross-device pointer retesting is pending.

- [x] Mac loopback accepted five TLS-signaled WebRTC streams, rejected a sixth offer, replaced the third stream and ignored a stale stop.
- [x] Five disposable Chrome videos moved together on one 1672 × 1206 point display at 2×. A simultaneous sample showed 29–30 fps per 1520 × 1000 viewer. Span’s summed Electron working sets were about 678 MB with one, 937 MB with two and 2311 MB with five. Both ends ran on the Mac. Chrome and WindowServer are outside that measurement. A second run returned the first of the final two windows and verified motion in the survivor. Viewer counters reached 57 fps with a 30 fps source, so repeated frames are included.
- [ ] Verify five live videos and independent audio routes across the physical pair. Check sustained performance, thermal load and recovery. Test the capacity estimates on smaller machines.

### Earlier two-window checks

- [x] Removed the single-window restriction and queued placement while the second input helper starts. Unit checks cover shared startup, reuse, failed placement, independent return and display process failure.
- [x] Two Mac loopback runs with separate Chrome windows on one 3120 × 1078 point display at 2× verified simultaneous motion, both return orders, independent clicks and cleanup. WebRTC samples showed 54–58 fps per 1520 × 1000 stream for a simple 30 fps test pattern. These include repeated frames. Electron working set totals were 716–725 MB with one stream and 1051–1068 MB with two. Both sender and receiver ran locally. These figures exclude Chrome and WindowServer.
- [x] On paired build `76372e069`, the user confirmed that two Mac Chrome video windows and their separate sound routes worked on Windows. Span reported two shares, and macOS reported one Span Playback display alongside the physical screen.
- [ ] Repeat from Windows, switch Spaces with both videos running, test recovery and measure sustained performance with real content.

## Independent browser tab audio

- [x] User confirmed a Mac-to-Windows YouTube stream continued unfocused and the selected Windows speaker worked. App audio was audible at both ends.
- [x] In the separate Mac Chrome picker test the user heard the lower tone disappear and return while the higher one continued. All 210 local packets contained the chosen 500 Hz tone and none contained the other 850 Hz tone. No external peer received this test.
- [x] Reproduced Chrome ignoring placement flags for a new window. A Mac test with a disposable Chrome profile verified chooser placement on a physical display, continued video motion and restoration of the original display layout.
- [x] Physical Mac Chrome → Windows YouTube check on `a2e65f2c3`. The chooser appeared automatically and the selected tab played only on Windows. Mute silenced it at both ends, Unmute restored Windows playback and Return sound restored Mac playback. A second Mac tab stayed local throughout.
- [ ] Test changing output devices during isolated tab playback, canceling the browser picker and disconnecting mid-stream on paired hardware. Check Edge, Brave and Windows as sender separately.

## Finder delivery and file dragging

- [x] Reproduced a macOS Services port timeout on the live development package. Two isolated bundles confirmed that the executable name determined whether Electron treated Span as packaged. A corrected package with a separate test identity received both disposable file URLs through the macOS Services dispatcher. No network transfer was part of that check.
- [x] The user confirmed a physical edge transfer after enabling the target. Moved it into Settings → Files and made it default on after pairing. Tested a diagonal entry into a partially aligned edge. File offers still require acceptance on the other computer.
- [x] User confirmed interactive control and reported occasional Windows-to-Mac pointer jumps. Replayed the previous 2,000-sample Windows timing trace. In the simulated 1,500 px/s sweep, the largest step fell from 22.4 to 21.0 px. Median relative lag stayed 14.1 ms and p95 went from 84.5 to 84.6 ms. The longest output gap remained 89.2 ms. This does not establish a physical improvement.
- [x] On paired build `186d244eb`, the user invoked Send with Span in Finder. Windows received one 44-byte test file. Its SHA-256 matched the Mac original.
- [x] In a muted Chromium test on the Mac, an unfocused window with an 8 × 180 strip exposed presented 60 frames in two seconds. Covering the exposed corner or minimizing the window yielded zero frames. Restoring it without focus yielded 61. This measures local frame callbacks only.
- [ ] Verify the Explorer shortcut, multiple simultaneous Finder items, repeated edge offers and physical pointer movement. Minimized playback and audio switching were deferred after the user reported both failed. While the source is unavailable, control remains suspended.

## First clipboard update

- [x] Reproduced the identical-content startup case with simulated clipboards. Local TLS tests verify the first re-copy from either side, a delayed receiving session, a second copy without reversing direction, and no reflection. The native helper reports only a local change counter.
- [ ] Confirm on the physical pair by copying the same public URL before and immediately after both computers report Ready. Repeat with the Windows clipboard as the first sender. The new counter path needs the matching native helper.

## Repeated gestures, file selection and playback

- [x] User confirmed Windows-to-Mac window dragging and nearly jitter-free mouse movement. The exact running versions could not be established after exit.
- [x] Mac Electron accepted 20 individual files and a repeated 21st offer, showed multiple cues, switched a silent output and recovered after a planned video pause. A private Finder pasteboard check accepted two file URLs.
- [ ] On the physical pair verify repeated gestures during live shares, multi-file shortcuts in both directions, actual headphone sound, YouTube lip sync and repeated Mac desktop changes. No guarantee that a hidden third-party app renders.

## Two live windows and background playback

- [x] Mac development builds start the temporary display on a local edge drop by default. Offscreen UI checks cover changing the preference before a share and with a hidden source. A synthetic drop with real Chrome capture, two full-screen entries and exits, and a local WebRTC viewer produced 154–162 decoded frames per three-second interval. Clicks, Space and return passed. A separate Chromium check returned the original without ending the stream after switching the display off. Physical edge detection and Windows playback together remain unverified for this path.

- [x] [Mac extended display](docs/design.md#mac-background-playback-experiment) on macOS 26.7.3. On a single Mac, Chrome, Brave, Edge and a WebKit test window each passed two full-screen entries and exits with a local H.264 clip, native click and Space checks, pointer return and display removal. The last Chrome test showed 41–49 distinct stripe positions per three-second interval and a longest stationary interval of 317 ms. Edge briefly reached 998 ms. A looping four-second clip sometimes stalled in WebKit for up to 2.88 seconds. The longer clip passed, with an 850 ms maximum interval in WebKit. These are motion checks, not 60 FPS or latency benchmarks.
- [x] Forced termination of the test display helper returned the disposable Chromium window to its saved position. The same local viewer kept decoding motion. Ordinary two-window streaming and the original corner-placement regression also passed.
- [ ] Repeat on paired Windows hardware with YouTube, Safari and Firefox. Test ten desktop changes, sustained playback, short WebKit loops, locks, parent crashes and cable removal. The display helper stays out of installers.

- [x] Mac loopback test decoded two moving app frames concurrently, returned one, reused its slot and rejected a stale stop. Offscreen controls targeted the selected share. Simulated permission checks rejected an old sound approval and a view-only restore request.
- [x] In a muted Mac Chromium fixture, two seconds yielded 60 video frame callbacks with one pixel exposed, zero when covered, then 61 with the taller strip and the same obstruction. This measured rendering in the source app, not YouTube playback or receiver FPS.
- [ ] Verify actual external windows in each direction with two simultaneous shares, edge returns, different input permissions, audio requests, hidden-video behavior and disconnect recovery. Measure performance under load. No exclusive remote audio routing or general solution for hidden tabs.

## Hands-on follow-up and next paired build

- [x] On the physical pair at `7200a23`, the user reported smooth Mac-to-Windows control, improved Windows-to-Mac control with occasional jumps, and file transfers in both directions. These results predate the new file queue.
- [x] Verified independent file rows, duplicate basenames, both transfer directions, selected receipt and clearing with local TLS peers. The offscreen Electron check exercises selection, copy commands, link controls and arrangement exchange.
- [x] Added optional browser link handoff and a Windows release cue. Gesture tests cover restoration from maximized and outline movement.
- [x] Added Mac placement choice for video, Windows multi-stage restore handling and a last-drag diagnostic. Replayed the left-edge gesture through the display conversion and cue callbacks with synthetic samples.
- [x] Offscreen Electron tested dragging ready filenames and a selection, arrivals during a drag or copy, and removal during a hold. A simulated slow transfer verified that accepted siblings wait while untouched offers expire.
- [ ] Physically retest multi-item copy and drag, synchronization across re-pairing, Windows title dragging to Mac, and opening a public link. Browser playback can pause if the source is hidden. No general hidden-video fix has been verified.

## Two-computer retest at `7200a23`

- [x] The Mac and Windows PC discovered each other, paired with matching temporary codes and recovered from a deliberate socket disconnect with the same certificate pin. Across 50 round trips, median RTT was 5.5 ms and p95 was 7.2 ms. Each received a 512 KiB random file with a matching SHA-256 digest.
- [x] Both Node diagnostics received all 2,000 synthetic motion packets. The 1,999 gaps include all five phases, with varying reply patterns. The send rates differed between operating systems.

| Direction | Max send gap | Max arrival gap | Arrival minus send gap over 20 ms | Peak excess |
| --- | ---: | ---: | ---: | ---: |
| Mac → Windows | 11.2 ms | 73.8 ms | 137 of 1,999 | 64.6 ms |
| Windows → Mac | 23.85 ms | 68.88 ms | 5 of 1,999 | 53.43 ms |

Subtracting the matching send interval isolates changes in delay after the sender timestamp. These include OS scheduling, transport and receiver processing. This does not measure one-way latency. The longest simulated output gaps in timed replay were 62.7 ms on Windows and 54.6 ms on Mac. Actual cursor movement, native drops and live app playback still need paired desktop testing.

## Follow-up on Wi-Fi, fine movement and speaker output

- [x] Repeated each 2,000-packet terminal trial on the same physical Wi-Fi pair after temporarily turning off AirDrop receiving and restoring it on the Mac. The earlier run is below. No receiver code change was in use during the retest.

| Direction | Arrival gaps over 40 ms | Arrival p99 | Longest gap |
| --- | ---: | ---: | ---: |
| Windows → Mac | 6 of 1,999 | 29.6 ms | 119.3 ms |
| Mac → Windows | 7 of 1,999 | 31.3 ms | 71.2 ms |

The Mac separately sent 180 pings per condition to the local gateway. Replies over 40 ms fell from 16 to zero with AirDrop receiving off and stayed at zero immediately after restoration. The respective maxima were 91.5, 21.0 and 28.2 ms. This is an observation on one setup. Neither the cause nor a lasting improvement is established.

- [x] Settings flags a run of five stalls spaced roughly 524 ms apart. Replaying the earlier traces triggered the diagnostic in both directions. The latest Mac-to-Windows trace did not. Span changes no system settings.
- [x] Timed isolated 1.625-unit corrections at a 24 ms sender interval on the Mac receiver. The previous median was 21 ms. Two updated runs each measured 9 ms median and 10 ms p95 over 40 corrections. The 0.625-unit median stayed at 5 ms. The receiver test stops before OS injection. Replaying the earlier timed sweeps preserved the measured p99 step sizes and circle gaps.
- [x] In the local Mac speaker test, the listener confirmed five markers sounded synchronized on the expected output. Audio minus video at the software probes was +11, +14, +19, +17 and +12 ms. The test used synthetic PCM and video over local WebRTC. It excludes real app capture, network transit between computers and acoustic delay.
- [x] In matched one-minute local PCM trials the visible viewer and offscreen test both decoded 1080p H.264 at a median 60 fps with zero reported drops or freezes. Peak summed working set was 815 MiB visible and 2,297 MiB offscreen. Both include the sender, receiver and test fixture. Keep the two modes separate in performance comparisons.
- [x] Reproduced first-marker discrepancies. In three visible Mac runs, the pixel was sampled 514, 510 and 505 ms after the expected frame time. The tone followed the pixel observation by 69, 65 and 46 ms respectively. Report both offsets and retain all startup samples. Neither timestamp measures when the panel emitted light.
- [ ] Confirm the new receiver with a real mouse, test app audio across computers and retest headphone changes on physical devices after the Windows security review.

## Physical Wi-Fi checks and workspace exit

- [x] At `0816171`, both physical computers discovered each other in the terminal test. After comparing the temporary codes, the peers recovered from a deliberate socket disconnect with the same pin. Across 50 round trips, median RTT was 6.2 ms and p95 was 13.1 ms. Each received a 512 KiB random file with a matching SHA-256 digest.
- [x] Ran 2,000 synthetic pointer packets in each direction using Node timers and TLS. Neither test used a real cursor. Gap measurements cover the interval between consecutive packets at each end. The interval between stalls is measured only for arrival gaps over 40 ms.

| Sender → receiver | Max send gap | Arrival p99 | Max arrival gap | Arrivals over 40 ms | Median interval between stalls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows → Mac | 24.1 ms | 97.4 ms | 109.2 ms | 56 of 1,999 | 524.3 ms |
| Mac → Windows | 16.2 ms | 91.0 ms | 102.4 ms | 33 of 1,999 | 524.4 ms |

The runs lasted 29.1 and 17.3 seconds respectively. Both showed roughly two stalls per second. With Span closed, 12 of 128 Mac replies from the local gateway took over 40 ms, with a maximum of 94.4 ms. The traces include OS scheduling, network transit and the receiving event loop. They cannot isolate the cause or establish one-way latency.

- [x] A physical drag on the Mac delivered an identical PNG to a local file input. The transfer used a simulated delay and separate native windows on one Mac.
- [x] Choosing **Settings → Quit Span** on a temporary Mac workspace exited with status 0 and released TCP 47621.
- [x] Three physical Mac right-edge entries triggered recognition after 68, 68 and 69 ms from the first observed edge sample. The offline test intercepted the transition before controller startup. This excludes travel before the first sample and time to show a cursor on a peer.
- [ ] Check the new Settings → Quit Span on Windows after resolving the antivirus report. The X keeps the workspace in the tray. The Windows desktop build was not used for these packet tests.

## Audio diagnostics and build identification

- [x] In a Mac synthetic restart trial, the sound indicator detected tones and five complete markers lagged the picture by 48, 72, 53, 50 and 50 ms after restart. Unit tests distinguish silence, missing samples, old audio and a stopped stream. No physical speakers were involved.
- [x] Development package records fingerprint the executable and bundled Span code separately for comparison with future security alerts. This does not resolve the earlier Norton report.
- [ ] Compare native app audio, listener output and drift during paired playback. The Mac test runtime omitted estimated playout timestamps on both tracks. Buffering metrics alone cannot establish lip sync.

## Pointer response and file clipboard

- [x] Reduced scheduled travel for isolated tiny corrections from 8 to 4 ms. On the Mac, four alternating 40-correction trials measured the time from arrival to final intercepted helper command. The previous receiver took 10–11 ms median and 11 ms p95. The updated receiver took 5 ms median and 5 ms p95 in both trials. Replaying 2,000 Windows-to-Mac timestamps preserved 2.1 and 21.1 px p99 simulated steps for 150 and 1,500 px/s sweeps and a longest circle gap of 89.2 ms. This change does not remove network gaps.
- [x] Test 64 ms edge dwell, delayed probe rejection and cancellation of stale queued clicks in simulation. Previous entry required eight polls, nominally 112 ms after the first.
- [x] Added **Receive & copy** with a one-use clipboard version check. Local tests cover the button, cancelled and replaced transfers, folder completion and an isolated Mac pasteboard. One hosted Mac run skipped the overwrite correctly but could not read the other selection after its owner exited. The failure did not recur in 30 local trials with exit or 30 with both owners alive. The hosted check now keeps both running and reads the replacement before and after the guard.
- [ ] Verify edge entry, inadvertent crossings, Wi-Fi pointer feel and clipboard transfers on the physical pair. Confirm clipboard changes during slow transfers survive.

## Live shares and edge images

- [x] Mac offscreen TLS and WebRTC tests paused video for five stable frame-count samples, then observed a fresh frame and moving video. Automated tests also cover an interrupted connection while minimized and key repeats after focus loss.
- [x] Switch app sound during an existing share. In a Mac loopback trial, detaching audio between requests produced a 440 ms audio lead by the fifth marker after restart. Keeping the clock running with silence removed the growing lead. The initial test sometimes sent the tail of a tone that began before restart, so it could count a partial tone as a late onset. Two Mac reruns with complete tones measured +59, +45, +44, +29, +27 ms and +38, +41, +56, +44, +44 ms after restart. These are software measurements with synthetic audio.
- [x] A hosted Mac reported 1,805 ms of buffering and a late tone after switching sound off. The viewer now disables and re-enables its audio track on TLS messages. Mac loopback then measured +55, +53, +53, +53, +47 ms after restart with no detected tone in the silent interval. Hosted audio clocks can run well below real time.
- [x] The Mac edge target delivered an embedded 8 × 8 PNG byte for byte through the preload bridge. The test used a synthetic browser drop with no filesystem path.
- [ ] Verify the controls during actual window minimization, audio capture and output on the physical pair. Repeat a browser image drop at the edge in both directions. A separate receiving gesture is still required.

## Session lifecycle and input release

- [x] Defer the workspace helper and emergency shortcut until authentication. Simulated lifecycle tests cover shutdown, stale helper output and unexpected termination. A native Mac check confirmed the idle acknowledgment. A C++ fixture checked rejected releases, including a persistent failure during a target change.
- [x] Handle split native audio readiness lines and reject unrelated messages. Tested with simulated pipes.
- [ ] Verify first pairing and reconnection on both physical machines, including the shortcut, off-desktop return and real speaker output. Resolve any [security detections](docs/security.md) before resuming desktop testing. No detection cause has been established.

## Playback and pointer comparisons

- [x] Matched 1920 × 1080 H.264 flash and stripe runs on Mac loopback, offscreen. Both had 60 fps median, zero reported drops or freezes and 0 ms median video packet jitter. With PCM the receiver logged 3,876 frames, 69 ms median estimated capture-to-display delay, 49 ms video buffering and 1.1 ms decode. Without an audio track it logged 3,886 frames, 39 ms delay, 7.6 ms buffering and 1.2 ms decode. The 54 software audio markers lagged video by 28 ms median, with 73 ms p95 absolute error. No physical speakers, desktop capture or wireless link were involved.
- [x] Replay of 2,000 Windows-to-Mac timestamps with the Mac catch-up rate capped at 1.75×. The 99th percentile simulated step fell from 2.4 to 2.1 px at 150 px/s and from 24 to 21.1 px at 1,500 px/s. Relative lag rose from 13.3 to 14.1 ms median and 79.6 to 84.5 ms p95. The longest circle gap remained 89.2 ms. A 1.5× limit increased median lag to 35.6 ms and was rejected. Windows receiver pacing is unchanged.
- [ ] Validate physical pointer feel and check sound during confirmed drags in both directions. Repeat the paired test with and without audio before changing WebRTC buffering.

## Packaged Wi-Fi measurement with sparse audio

Both machines ran the same media code on the local network with disposable, pinned identities. Mac used the `2ebdbaa` package and Windows `de0cb07`. The first handshake failed. Both peers then verified the new identity and both logs ended in PASS. The 1920 × 1080 H.264 pattern ran simultaneously in both directions with `--av-test --pcm-test --background --measure`. Reported video metrics cover the last 60 valid samples. Frame totals and marker counts include startup.

| Receiver | Frames / drops / freezes | Median fps | Estimated video delay p50 / p95 | Median RTT / Mbps | Median CPU / working set | Audio minus video median / absolute p95 | Markers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mac | 3955 / 0 / 0 | 60 | 142 / 144 ms | 6 ms / 0.23 | 3.9% / 924 MiB | +54 / 129 ms | 54 |
| Windows | 3844 / 0 / 0 | 60 | 339 / 356 ms | 7 ms / 0.34 | 2.8% / 1042 MiB | −169 / 188 ms | 53 |

Windows audio led the picture by 185 ms at the final marker. A smooth frame count still left substantial latency. These are offscreen estimates with simulated PCM. The measurements exclude native audio capture, speaker output and visible application rendering.

- [ ] Separate network jitter, buffering and decode times. Repeat with and without audio under the same conditions. Compare visible playback and check real speaker sync.

## Local playback and drag fixtures

- [x] The muted playback fixture started silent, stopped its markers on pause and completed five markers after restart on the Mac. Actual speaker playback is still open.
- [x] On Mac, the offline file test reached **Ready** via **Receive**. **Clear** removed staging and exited. Computer Use did not start the held drag. The initial offer expired during testing, so the local fixture now renews the disposable offer until its five-minute deadline.
- [x] On Mac the user confirmed one continuous press in `npm run drag -- --receive-local`. The log confirmed native drag start and an identical PNG in the HTML file input. This test uses an offline sender with 75 ms delay each way.
- [ ] Repeat with a physical Windows pointer and then with the paired apps.

## Background checks

- [x] Compared three 4 MiB disposable transfers per version with 10 ms of simulated delay in each direction. Median acceptance to ready fell from 909 ms at `3b32507` to 223 ms with four paced requests. Each copy matched. This excluded TLS and real Wi-Fi.
- [x] Sent a 2 MiB plus 117 byte file in both directions over authenticated loopback. A marker arrived after the first chunk and before completion. Cancellation and malformed chunks were checked separately.
- [x] Simulated headset removal mid-switch, unavailable speakers and late device notifications after playback ends. These tests do not exercise physical outputs.
- [ ] Compare Wi-Fi file speeds during pointer use. Verify native dragging and physical speaker behavior on the updated pair.

## Dragging, pointer and media follow-up

- [x] The Mac offscreen workspace test checks that dragging a received offer starts acceptance, waits for new movement after staging, and stops on release, replacement or Escape. Desktop pointer events interfered with the original visible test. The offscreen test intercepts the native drag request.
- [ ] Repeat **Drag to receive** into Finder, Explorer and a browser. Confirm early release and Escape on physical devices. The sending edge and receiver still require separate gestures.
- [x] Replayed 2,000 Windows-to-Mac arrivals with smaller Mac receiver steps. At 1,500 px/s the simulated 99th percentile travel per frame fell from 25 to 24 px, and the longest circle gap from 92.8 to 89.2 ms. The Mac receiver-only test reported 20 ms median and 21 ms p95 for 40 untimed bursts. A delayed 96 ms batch drained in 27 steps over 68 ms. These tests omit the physical pointer.
- [ ] Check fine corrections, circles, click accuracy and delay on Wi-Fi. Network gaps remain.
- [x] Simulated interruption tests cover the four-second media deadline, input suspension and requiring a new viewer frame. Added receiver freeze duration and count where reported.
- [ ] Test transient media loss and full TLS loss separately with live content. Check that restoring a minimized viewer never replays a press.
- [x] The Windows Zig build at `aae5e04` opened a process loopback session on a silent WinForms fixture and stopped cleanly. Four PC tests rejected a local TLS certificate mismatch. No certificate checks were relaxed.
- [x] Reproduced offsets above 540 ms after quiet gaps in sparse synthetic PCM. Keeping silence on the audio clock gave five Mac loopback markers at +52 to +73 ms. A repeat had a +597 ms startup outlier followed by +49 to +61 ms. Hosted Windows at `2ce3259` measured +58 to +73 ms. The Mac offscreen run had a +66 ms median. Markers exclude native capture and physical output.
- [ ] Measure app filtering, output selection, duplicate playback and lip sync in both directions. Re-run the 65-sample LAN trial when the installed apps are idle and quit. No automatic suppression of the source speaker.

## Recent desktop checks

- [x] [Windows recovery build](https://github.com/Nirmit651/span/actions/runs/51831204068). The physical PC passed the WinForms minimize, click, cancellation, return and EOF exercise. The packaged test verified fresh decoded movement while moved aside and after restoring from minimized. This was local Windows capture.
- [x] The user paused the separate Mac Chrome fixture from Windows. The Windows observer confirmed **Paused · Clicks 1 · Space 0**. The viewer then disappeared without an explicit return. The separate Mac same-process test still rejected a focus request. Do not count a first click on a real streaming site as verified.
- [x] [Mac source tracking](https://github.com/Nirmit651/span/actions/runs/51832702893). The AppKit fixture passed hidden/visible detection and owner rejection. A hidden window can disappear from the normal picker. Keep checking the same ID and PID, reject hidden input and never substitute another window.
- [x] [File target checks](https://github.com/Nirmit651/span/actions/runs/51833914607). Both computers and both CI runners passed target visibility, no focus change, release timing and cancellation. This did not exercise native file delivery.
- [x] [Reproduced a failed return with a hidden AppKit window](https://github.com/Nirmit651/span/actions/runs/51835850197). Three runs on the Mac confirmed deferred return, same-window position after reappearance and preservation of a subsequent local move.
- [x] On the physical pair running `4dd995e`, the Mac shared a separate Chrome fixture view-only, moved it aside and entered full screen in Span. Windows displayed **Restore the original on the Mac**. Selecting **Return window** closed the viewer and queued restoration on Mac. After exiting full screen, the notice cleared and the user confirmed the same window returned to its original position. Both apps stayed paired. This exercise did not lock the screen.
- [ ] Repeat the return check after an actual screen lock and manual reconnect. Do not resume capture or control automatically.
- [x] Isolated native drops in Finder and Explorer. The user dragged a disposable text file to the right Mac edge and to the left Windows edge. Each diagnostic printed **Native file drop received** and exited successfully without opening or sharing the file. The first Windows test timed out without detecting a press. The repeat on `c8e9538` verified the helper response, press, target and drop. The cause of the first timeout is unknown.
- [x] [Paired development build](https://github.com/Nirmit651/span/actions/runs/51837067038) `4dd995e`. The user dragged a 22-byte file from Finder onto the right-edge target, accepted on Windows and dragged it from Span into an empty Explorer folder. SHA-256 matched the Mac original, which stayed intact. Desktop control and clipboard sync were off.
- [x] On the same pair, the user dragged a 20-byte file from Explorer to the left-edge target, accepted on the Mac and dragged the copy into Finder. Both the Windows original and the Mac copy matched the initial SHA-256 after clearing staging. These checks cover two small text files.
- [ ] Verify folders, cancellation and browser upload targets across the paired edge. A single continuous gesture still requires native integration.

## Distribution and website

- [x] [Build and verify both development installers in CI](https://github.com/Nirmit651/span/actions/runs/51730991342). The Mac also mounted the development DMG read-only and checked both signatures, the Applications link and the SHA-256 checksum. The Windows runner unpacked the MSIX and matched both executables and the main script.
- [x] Build a static website for GitHub Pages with a draggable browser demo, setup guide, limitations and GitHub release links. Exercise mouse and keyboard interactions in Chromium at five viewport sizes.
- [ ] Check signed and notarized Mac distribution with a Developer ID identity. Verify trusted Windows signatures, timestamping and clean installation on Windows. Check permissions, networking and updates on real computers. See [the distribution guide](docs/distribution.md).
- [ ] Approve public distribution separately and confirm the website matches the released features and actual download availability.

## Browser and clipboard feedback

- [x] The user observed live YouTube video in the Windows viewer from Mac. Space worked. Clicking the video was blocked while the Mac window was moved aside. Audio stayed on the Mac.
- [x] On `8502e31`, the Windows viewer controlled the separate Mac Chrome playback fixture while moved aside. A click paused it at **Clicks 1 · Space 0**. Entering full screen in the Mac workspace produced the hidden-source notice. After exiting, the same Windows viewer still showed the paused frame. One click resumed motion at **Clicks 2 · Space 0**, with control enabled and no warning. The Windows Return window button closed the viewer, both apps stayed connected and no restore warning appeared. This used a silent local test page.
- [ ] Repeat on a public video with a real browser session. Check motion after an extended Space switch, minimize recovery and return. Screen lock is a separate test that must end sharing.
- [x] The user confirmed shared clipboard and successful image copying. The direction and coverage of other file types were not reported.
- [ ] Direct cross-edge file dragging failed in the user trial. A receiving drag now accepts the offer. Keep continuous cross-computer dragging and app audio isolation checks open.

[Both hosted jobs for 956c107 passed](https://github.com/Nirmit651/span/actions/runs/51671177810). The physical Mac passed 56 tests with two hosted-only skips, including the helper coordinate remap check. The separate AppKit test detected a bare surface and verified checkbox state. A direct local click paused the silent browser fixture and Space resumed it. The staged Mac bundle passed signature verification and the Windows PC extracted all seven icon sizes. On the physical PC 50 tests passed, five failed and three were skipped. The native helper test passed separately on retry. Four local TLS tests rejected a certificate mismatch. Leave pinning and security protections enabled.

The physical pair on `956c107` displayed matching codes and connected. A Mac browser playback test was shared to Windows with the source moved aside. The user confirmed their four clicks and ten Space presses reached the test page. Minimizing the original froze the Windows picture. First-click behavior remains open because the counter does not establish the order and two local tests using a viewer in the same process rejected the first click. The follow-up tries to refocus the exact window, check its visibility and move it aside again after interaction.

## Completed checks

- [x] Review the reference implementations, licensing and supported capture and drag APIs. R-ShareMouse review was limited to available indexed source.
- [x] Launch the Mac development app, inspect diagnostics, disconnect and reconnect discovery, click the disposable fixture and quit.
- [x] Test confirmation, peer pinning, rejection, reconnection and failure detection with real TLS sockets on one host.
- [x] Exercise clipboard conflict logic, input mapping, file validation, cancellation and multi-chunk transfers in automated tests.
- [x] Build and package on hosted macOS and Windows. Check the OS file clipboard and verify a moving 1080p synthetic stream on each.
- [x] Verify decoded movement from a selected Windows fixture window and a macOS application-owned WebFrame on hosted runners.
- [x] On physical Mac and Windows computers, compare new pairing codes, reconnect automatically after a socket interruption and verify a 512 KiB random file by digest in each direction.
- [x] Run the packaged two-host diagnostic with simultaneous streams. Verify a real native click and X on Windows and application events on Mac, including visible confirmation in both decoded pictures.
- [x] Verify clean Mac startup in normal and temporary modes. See the actual Windows PC disappear and return when disconnecting and reconnecting discovery from the Mac interface.
- [x] Pair the packaged apps in temporary mode. Control a standalone Windows Forms counter from the Mac viewer. Check unsaved text, pointer mapping after resize, explicit return, repeat sharing and emergency release.
- [x] Stream a standalone Mac counter and TextEdit to Windows. Verify view-only rejection, an initial button click from an inactive Windows viewer, resizing, a second click and return on the counter.
- [x] Exercise native text and PNG reads and writes, echo suppression, file clipboard formats and Windows native resizing on hosted workers.
- [x] Interact with one playing, muted Windows Chrome window from macOS and confirm continued playback on Windows after return.
- [x] Observe simultaneous 1080p synthetic streams with audio markers on the physical pair and report timing separately from real application playback.
- [x] In a Mac settings preview with simulated displays, drag the peer tile to each side, switch to portrait and center the edges. A missed release was fixed by tracking the drag across the window.
- [x] On hosted Windows, verify that an approved click can activate a covered fixture and deliver a native keystroke over local TLS.

At `4eb3890` the user reported successful Mac-to-Windows sharing and cross-device typing after the drag change. Minimizing the Mac original interrupted its viewer. The network change in [eb706e5](https://github.com/Nirmit651/span/actions/runs/51515667071) passed both hosted runners and the Mac media test. The initial Windows PC smoke runs timed out before reporting media ports. The [974777d diagnostic](https://github.com/Nirmit651/span/actions/runs/51516247760) reported a certificate mismatch in the PC's loopback test. Mac-initiated LAN pairing with that same Windows build succeeded. A fresh authenticated view-only trial using `npm run viewer -- --ports WINDOWS_LAN_IPV4` verified the Mac sender's UDP 47622 and Windows receiver's UDP 47623 host candidates. The real Windows viewer acknowledged presentation of the first Mac test frame and the diagnostic exited with code 0. The source was the diagnostic's own WebFrame. This does not establish the cause or resolution of firewall alerts. No Norton rule was changed.

- [x] With the Mac original moved aside, observe Windows clicks and typing on a standalone AppKit counter, and confirm that **Return window** restores the starting position and unsaved edits.
- [ ] Repeat drag-out, off-screen interaction and physical drag-back in one uninterrupted trial with ordinary applications on each platform. Windows source placement is manual until it passes repeated end-to-end tests.

## Firewall and return checks

- [x] Reproduce the extra Mac UDP 5353 listener in an isolated stream. Decode a moving pattern without 5353 after the change. [Hosted checks for the installed build](https://github.com/Nirmit651/span/actions/runs/51524926789) passed on both systems.
- [x] Pair the two updated temporary sessions at `b67f350` and share a standalone Mac counter to Windows. The Mac app had UDP 47621 and 47622 open and no 5353 during the sample. Sender diagnostics showed 3024 × 1736, H.264 VideoToolbox, 57 fps, 10 ms RTT and 0 drops at one instant. This does not measure sustained performance or prove absence of future Norton alerts.
- [x] On the physical Windows viewer, the user saw **Release to return** and released the viewer. The Mac reported idle and connected, the same field and count were intact, and only UDP 47621 remained open. This trial used the picker with control off.
- [x] On hosted Windows, check moving the disposable WinForms counter aside, cancelling a click, clicking once, returning and restoring after the helper input pipe closes. The physical PC passed on retry at `80da096` after a timeout on the combined click and restore check.
- [x] At `3589976`, the physical PC passed the stricter WinForms test twice and decoded movement during a separate local Windows placement check. The 784 × 500 fixture reported 57–61 fps and 35–51 ms capture-to-display estimates while in the corner, with no reported drops. [Hosted Windows check with TLS](https://github.com/Nirmit651/span/actions/runs/51526570590) also verified movement and restoration.
- [x] At `b67f350`, observe live Windows → Mac control and check for UDP 5353 while receiving. The Mac had 47621 and 47623 only. With the Windows window back in view a denied key did not type, and a primary click followed by a fresh key worked.
- [ ] Resolve delayed Windows counter feedback while tucked away. One Mac viewer click changed 8 to 9, but the new count and field focus were first visible after unchecking placement. With automatic corner placement on Windows drops, compare the WinForms fixture and a real browser with simultaneous source and receiver events. Select Keep original visible to opt out.
- [x] Send Unicode text and PNG samples in both directions through the clipboard synchronizer over a confirmed TLS connection using in-memory clipboards. The separate OS clipboard tests run on disposable hosted machines.

## Desktop pointer

On `b67f350` at both ends, the user crossed the join in both directions and could click on the peer. The pointer jumped only when clicking. Both desktop-control directions were visible in the Mac status. The desktop portal omitted the button field on moves and the native command mapper refused the packet. At `f45dd24` the sender adds the field, and the receiver accepts an absent field on movement alone for compatibility. The regression test calls the real portal handlers and checks each generated movement before the first press. A separate test keeps control local when the peer leaves its pointer parked on the seam.

The next physical test with different builds on each end still required several Mac swipes to move a short distance on Windows. Crossing from Windows opened the controller but produced no visible Mac movement. Both senders now sample native cursor position while the controller is active. Travel uses the source display's dimensions and recenters only near the controller boundary. Tests cover proportional travel, command acceptance in both directions, recentering and cancellation. Physical acceptance requires both machines on the new build, continuous hover before clicking, comparable travel in each direction and reliable return.

On both physical computers, `abb26c5` launched, paired with matching codes and enabled keyboard and mouse control. The Mac confirmed both grants. In the [hosted controller check](https://github.com/Nirmit651/span/actions/runs/51531133912), macOS and Windows each forwarded eight consecutive pointer movements totaling 400 logical pixels before a click. The check opens the actual controller, drives each native helper and validates the serialized packets against the opposite platform's command mapper. It substitutes a local packet sink for the LAN. The separate Windows native test read back the destination after hover. Neither measures physical mouse latency or macOS cursor visibility.

In the physical retest of `abb26c5`, the user confirmed smoother short movements in both directions but reported jumps on long swipes and occasional jumps during fine Mac-to-Windows adjustments. The next test should include a full-width sweep, reversal mid-swipe, precision aiming at a small target and a click immediately after movement on both computers.

`5e5b94a` retains fractional Mac input, reduces amplification for small Mac corrections and spaces out large incoming jumps. The first hosted test exited when its popup closed and skipped its receiver assertions. `39f6980` fixed the test lifecycle. `15a6329` added repeated timing. The Windows 4 ms interval was often taking about 16 ms per step. `cc29ca6` uses a private timer on Windows.

The local `npm run pointer` diagnostic injected simulated packets into the Electron receiver on each physical computer and intercepted the commands before OS input. Times in ms cover one burst of eight packets per trial. Percentiles and maximum exclude the first burst. Network, OS injection, monitor refresh and human input are outside this measurement.

| Computer and build | First | Median of 40 | p95 | Max |
|---|---:|---:|---:|---:|
| Windows `15a6329` run 1 | 56 | 62 | 64 | 64 |
| Windows `15a6329` run 2 | 46 | 63 | 64 | 64 |
| Windows `cc29ca6` run 1 | 54 | 18 | 18 | 18 |
| Windows `cc29ca6` run 2 | 42 | 18 | 18 | 18 |
| Mac `cc29ca6` | 19 | 18 | 19 | 47 |

The first updated Windows run reported an Electron network-service restart. Both checks finished. [Hosted checks for cc29ca6](https://github.com/Nirmit651/span/actions/runs/51534229605) passed on Windows and macOS, including receiver pacing, click order and cancellation. Physical cross-device smoothness remains a separate acceptance gate.

The physical Mac running `5e5b94a` reported Screen Recording and Accessibility available after relaunch. It rediscovered the Windows PC running `cc29ca6`. Both temporary sessions displayed matching codes, connected and enabled keyboard and mouse with clipboard and window dragging off. The independent TLS loopback regression sends 160 motion updates per direction, including a reversal followed by a click and release, without moving an OS cursor.

### Mac to Windows movement under jitter

With the previous timer fix, the user reported smoother Windows-to-Mac movement and occasional jumps. Both small corrections and long sweeps still jumped in the other direction. A six-point Mac displacement was producing 10.16 Windows pixels in one sample but only 6 pixels in six samples. The linear map in `bd5b6d7` removed that dependency. A regression repeats an outward stroke and fractional return 30 times.

The first LAN diagnostic sent 750 synthetic packets. No Mac send gap exceeded 9.7 ms. On Windows, 409 arrival gaps were under 1 ms and the longest reached 163.4 ms. A 2,000-packet repeat showed gaps of roughly 90 ms recurring about every 524 ms. Immediate replies, periodic replies and a separate Mac responsive-data socket experiment did not consistently remove the gaps. The cause remains unconfirmed.

The following values are the largest simulated movement in one 120 Hz frame, in pixels. Both passes use the same 2,000-packet trace with synthetic sweeps and a 4.45 ms receiver tick. These numbers exclude the physical trackpad, native cursor and display.

| Sweep speed | Previous receiver | With sender intervals |
|---|---:|---:|
| 150 px/s | 16.0 | 2.7 |
| 1,500 px/s | 76.6 | 26.6 |

[Hosted checks](https://github.com/Nirmit651/span/actions/runs/51660391680) passed on both systems. A 96 ms synthetic burst was spread over 14 outputs. The receiver can still pause while it waits for fresh data. Retest fine aiming, long sweeps, quick reversals, stop latency and clicking after a sweep on the actual machines.

### Preserving turns

In physical testing of `bd5b6d7` the user reported a smoother Mac-to-Windows pointer but intermittent stops and difficulty tracing a large circle. A second trial on the same builds worked with some jitter. Windows-to-Mac remained smoother. A separate Mac window observer collected no usable timing samples, so the effect of recentering remains unverified.

The `20a3549` receiver preserves a bounded path. Replaying a 500 px radius circle every 800 ms through the same 2,000-packet timestamps reduced maximum simulated radial error from 65.8 px on `bd5b6d7` to 0.6 px. The longest simulated output gap remained 103 ms. Preserving the path alone cannot eliminate pauses. The replay tool's legacy mode simulates missing timestamps, which is different from the timed `bd5b6d7` receiver used for this comparison.

The physical Mac sender on `bd5b6d7` and Windows receiver on `20a3549` still had jitter and incomplete circles. The user thought latency might be lower. Windows counted 1,096 movement intervals, 50 sender pauses of at least 40 ms and 25 arrival delays over 20 ms. The peak excess was 112 ms. These counters cannot distinguish a hand stopping from a stalled sender.

With Mac `d7a1a86` and Windows `20a3549`, all 37 observed Mac recenter intervals reached 40 ms. The longest was 484 ms. Windows counted 46 source pauses in 1,416 intervals, with 31 excess arrival delays and an 89 ms peak excess. Small circles worked, but large ones still broke up. The reverse direction felt a little better with some jitter. The Mac recorded 69 arrival delays over 20 ms in 5,959 intervals, peaking at 106 ms.

- [x] With Mac `c10a8e7` and Windows `20a3549`, the user completed large circles and no longer noticed Mac-to-Windows jitter. None of 92 post-reset intervals reached 40 ms. The longest was 13 ms. Windows counted 5 source pauses and 31 arrival delays over 20 ms in 1,443 intervals, peaking at 96 ms of excess. The user could still feel latency.
- [ ] Check Windows-to-Mac precision. On the same pair, the user still noticed jitter. Mac counted 17 source pauses and 29 excess arrival delays in 2,540 intervals, with a 109 ms peak excess. This is a separate crossing from the Mac sender measurement.

In three alternating receiver-only trials on the physical Mac, a synthetic 0.625 point correction with a 24 ms sender interval took 22, 24 and 23 ms to finish on the previous receiver. Limiting this case to two timer ticks took 8, 9 and 8 ms. The check intercepts commands before OS injection. It excludes the network and the actual desktop.

### Windows to Mac stalls

On Mac `36c5bb6` with Windows `20a3549` the user still saw jitter. The Mac counted 45 source pauses and 142 excess arrival delays over 20 ms in 14,920 intervals. Peak excess reached 132 ms. [Both builds passed CI](https://github.com/Nirmit651/span/actions/runs/51666081685), including 57 tests on each runner. The isolated precision change did not close the physical acceptance gate.

The first reverse probe timed out without enough information to identify the cause. With `d7aac37`, both probes confirmed matching codes and completed 2,000 synthetic packets in 16.4 seconds over Wi-Fi. Windows used a native timer. Excess here means the arrival gap minus the corresponding sender gap. This does not measure one-way latency.

| Mean send interval (ms) | Largest send gap (ms) | Excess over 20 ms per 399 intervals | Peak excess (ms) |
|---:|---:|---:|---:|
| 4.60 | 5.1 | 5 | 98.1 |
| 9.09 | 9.8 | 7 | 91.5 |
| 13.66 | 16.0 | 10 | 88.2 |
| 9.09 | 10.7 | 7 | 89.6 |
| 4.58 | 6.7 | 3 | 89.6 |

The 32 excess delays had a median of 85.2 ms. The median time between them was 524.5 ms. Slower sends did not remove the recurring delay. Keep the normal rate. A fixed buffer large enough to cover a typical stall would impose substantial extra delay.

With Span closed on each computer, 128 pings to the local gateway at roughly 127 ms intervals returned without loss. On Mac, 32 replies took over 20 ms, every fourth sample, with an 82.3 ms maximum. On Windows one exceeded 20 ms, with a 24 ms maximum. A second Mac run at 111 ms spacing had 12 of 96 replies over 20 ms and peaked at 87.9 ms. These results show a problem outside the app on the Mac network path. They do not identify the radio, router or software responsible.

In a separate constant-speed simulation using those 2,000 timestamps and a 4.45 ms timer, keeping more motion queued shortened the longest output gap from 92.8 to 72.1 ms but added 14.3 ms to median lag. The experiment was discarded.

Both physical desktops then ran `36c5bb6` in temporary mode with matching comparison codes. During the Windows-to-Mac sweep none of 1,070 post-reset intervals reached 40 ms. The longest was 6 ms. The Mac measured 52 source pauses and 209 excess arrival delays over 20 ms in 15,466 intervals. Peak excess reached 234 ms. The user returned with Esc. This trial rules out long post-reset stalls on the Windows sender for this run. Smooth Windows-to-Mac movement remains open. Keep Wi-Fi enabled and repeat the gateway, reverse probe and physical checks under comparable conditions for future changes.

## Physical LAN results

At `af2eafa` the two computers discovered each other, matched both displayed codes and reconnected using the same in-memory pins. For 50 TLS round trips, p50 was 10.9 ms and p95 was 20.7 ms. An earlier Windows-initiated connection saw an unexpected Mac certificate and was rejected. The cause is unknown. Pairing now prefers Mac-initiated TLS in both UI directions. A UDP request carries no trust. No changes to firewall, system trust or security software were needed.

At `0f0f52f` both packaged builds ran `--measure` over the LAN. Each row summarizes 60 one-second receiver samples after warm-up. Both directions used H.264 and reported zero drops. The last two columns are summed process measurements on the receiver while it also sent video.

| Source → viewer | Decoded size | Median fps | Estimated capture to display p50 / p95 | Median video rate | Median CPU | Median working set |
|---|---|---:|---:|---:|---:|---:|
| Mac application frame → Windows | 1920 × 1080 | 60 | 81 / 107 ms | 0.24 Mbps | 1.4% | 722 MiB |
| Windows native fixture → Mac | 960 × 540 | 60 | 76 / 107 ms | 0.11 Mbps | 3.9% | 660.5 MiB |

Windows decoded 3,886 frames and Mac decoded 4,041 by test exit. The pattern has little motion compared with real video. The engine was unknown to the receiver. This check did not measure audio, GPU usage, physical click latency or 1080p capture from Windows. The macOS native capture check exited with code 2 for missing Screen Recording permission.

## Physical application tests

With a standalone Windows Forms counter and the standard window picker, a Mac viewer click changed the original count. A second click after resizing the Mac viewer reached the same button. **Return window** stopped transmission. The Windows instance retained the unsaved text and count through a restart of both Span processes. This test used a separate native application with no integration into Span.

At `46bc8b4`, enabling source resizing changed the received picture from 722 × 392 to 656 × 548 when dragging the Mac viewer corner. A subsequent click incremented the counter to 3. Shift-T followed by S produced an uppercase T and lowercase s. Command-Left moved to the start of the single word. Ctrl + Shift + F12 closed the viewer, cleared source control and resizing, and preserved the counter and edits. The first test field disabled edit shortcuts, so Select All required another test.

At `3271bad`, a Windows field with editing shortcuts enabled retained its single letter and zero count during view-only attempts from the Mac. After shared-window control was granted, Command-A visibly selected the single letter. Typing produced exactly `Span42` and clicking Count once produced 1. Return closed the viewer. Windows independently confirmed both values and the reset controls.

On the same build, an isolated Windows Chrome window playing [Big Buck Bunny](https://www.youtube.com/watch?v=aqz-KE-bpKQ) appeared in the Mac viewer via Choose window. A click paused playback at 0:50, L sought to 1:00, K resumed and the page scrolled in both directions. Playback resumed at 1:19 after a second pause. Windows observed the same process and window advance to 1:54 after return. No visible reload occurred. The test used a signed-out browser with audio muted. It did not establish perfect continuity, login preservation, lip sync or title-bar dragging.

The Mac received 1026 × 752 H.264 at roughly 30 fps while playing. A final sample reported 32 fps, 2.82 Mbps, 9 ms RTT, 148 ms estimated capture to display and zero reported drops. Paused samples fell to 1 fps and 0.01 Mbps. These are spot checks, below the 1080p60 goal.

### Mac source and Windows viewer

With both packaged apps at `3271bad`, macOS reported Screen Recording and Accessibility available. A second pairing attempt succeeded after one unreachable-host error. The Mac shared only the native counter. The view-only click and key left it unchanged. With control granted, one click after switching away from the Windows viewer changed the original count from 0 to 1. Resizing changed the received picture from 1440 × 704 to 1298 × 592. One more click changed the count to 2. Windows reported 57 fps, 0.17 Mbps and 9 ms RTT in one sample. The original stayed open after return with count 3 from a further click. Control and resize permissions reset. Audio, clipboard and whole-desktop input were off.

**Earlier keyboard test failed at `3271bad`.** Ctrl+A and individual keys did not produce the expected edit. The Mac sometimes reported blocked input while the viewer showed control enabled. Windows Computer Use supplied a key value without a physical code in the local test pattern. The fallback in [deb5d72](https://github.com/Nirmit651/span/actions/runs/51275273529) passed automated checks, but that Windows viewer paired with the original Mac package still failed on the counter and a disposable TextEdit file. A later button click also failed. Focus changed during some attempts. A physical keyboard remains untested.

The revised helper checks the focused application through [macOS Accessibility](https://developer.apple.com/documentation/applicationservices/1462095-axuielementcreatesystemwide) and still checks the selected window ID. A rejected key now has a distinct status for the viewer. The prior foreground check was inconclusive in a separate process. Repeat on both updated builds before attributing the failure to focus or claiming recovery.

## Window dragging and activation

At [`10d1b71`](https://github.com/Nirmit651/span/actions/runs/51495273899) both hosted builds passed. Tests cover four edges, scaling, partial overlaps, cancellation, resizing during a drag and placement in the destination work area. A session grant can authorize subsequent drops with input. A primary click can request focus. Hover and typing cannot. The original stays open and Span requests its pre-drag position. Verify this on both physical machines before treating it as seamless transfer.

On the Mac, the rebuilt app reported missing Screen Recording and Accessibility. Its app-owned frame showed motion but the native resize step was rejected. Computer Use incremented the standalone counter, yet a native poll counted zero primary-button samples in 1,477 probes during a click and drag trial. The counter frame stayed in place. Repeat with a physical mouse or trackpad using `npm run drag -- right`. The updated Mac and Windows builds still need paired tests.

The [first covered-window test](https://github.com/Nirmit651/span/actions/runs/51495637202) failed after a successful resize. [Waiting for foreground activation](https://github.com/Nirmit651/span/actions/runs/51495983156) still failed. At [`24c71bb`](https://github.com/Nirmit651/span/actions/runs/51496264967) both hosted builds passed. On Windows, exposing the original without activation, validating the target at the click point and letting the click activate the window succeeded. The test asserted that the viewer had focus first. It verified a click and an X on the test field. The input commands came from the local test harness over TLS. Physical keyboard input, an external application and a cross-device drag remain separate checks.

### Two-host input investigation

At `5e86ee5` the Windows PC and Mac paired using the packaged desktop UI. The Windows screen was 2560×1440 at 1× and the Mac was 1512×982 at 2×. With Windows Workspace foregrounded, one click in the Mac viewer followed by Command-A and individual keypresses produced `Span42`. Count changed from zero to one. After explicit return, a new view-only share of that same Windows application still showed both edits. The chooser was used. These were Computer Use events on physical hosts.

In reverse, the Windows viewer showed the standalone Mac counter. Input was blocked even after local activation. The active app had a 66×20 layer-zero surface listed ahead of its 720×352 window. The previous check required the first ID to match. The isolated Mac viewer diagnostic subsequently received the click, translated shortcut, six characters and all releases from the real Windows viewer. The first run reported success but exited with 1 during teardown. A repeat after guarding teardown exited with 0. No Mac OS input was injected by this diagnostic.

The Windows title-bar attempt with the test pattern did not start sharing. Windows Move positioned the window but the automation did not establish that the subsequent gesture moved the title bar. At `d28d158` a regression test covers Snap resizing the same window at release. Actual edge drops still require physical testing.

On [`d28d158`](https://github.com/Nirmit651/span/actions/runs/51510655028), after refreshing the ad hoc Mac app’s permissions, the Windows viewer displayed the standalone Mac counter. The first attempt produced `Spa` before focus changed. Span blocked subsequent input. After local activation, one Windows viewer click, Ctrl+A and individual keypresses produced `Span42`. One Count click changed 0 to 1. Inspection of the original AppKit controls independently confirmed both results. The Windows viewer then resized the actual Mac counter from 720×352 to 606×461. A subsequent click missed Count. Returning via the toolbar left the original with text and count intact. This used the chooser and Computer Use on the two physical hosts. The separate single-Mac Electron fixture test rejected resize before its click check.

A separate user-performed right-edge drop of the Mac counter with the picker closed produced no confirmation or viewer on `d28d158`. A local diagnostic saw the counter move, then lost the window under the pointer near the edge. Its release was outside the original two-pixel check. The original counter retained its size. The revised recognizer follows the window selected at press and allows bounded release jitter only after edge contact.

On the repeat, the `5cd4f6b` helper and recognizer ran separately on the Mac against the same physical gesture. They rejected the move toward screen center and accepted the right-edge drop with the original window ID, unchanged size and a three-point inward release. The older packaged app remained connected without opening a viewer. This verifies physical gesture recognition in the diagnostic. Verify the capture offer, remote viewer, control and return together in the updated package.

At `fea5f75` on Mac with `974777d` on Windows, a physical drag put the counter in the Windows viewer. Quartz reported the original at x=1511 on a 1512-point display. A separate picker trial with the original moved aside confirmed Ctrl+A and 735 from Windows. The native field and Windows viewer both showed 735. Count stayed at 1 after two clicks. Span checked the position too early, reported failure and lost the return location. The test required macOS Zoom to recover the original. The follow-up waits for matching Accessibility and Quartz bounds, retries restoration and uses Accessibility actions for standard controls. Test automatic return and button activation separately.

At [741a0c8](https://github.com/Nirmit651/span/actions/runs/51518636807) on Mac, paired to the Windows 974777d viewer, moving aside was acknowledged and left one point visible. A layout change coincided with one unexpected return and blocked click. After repositioning and focusing the counter, Windows replaced 735 with 846. **Return window** restored the original from (1511,871) to (0,33) and the text remained. A physical drag also opened the viewer and tucked the original away. Both the user's physical Windows click and Computer Use failed to increment the counter while tucked away. Unticking the placement checkbox with the stream open allowed the next Windows click to change 1 to 2. A separate disposable probe confirmed zero increments when tucked away, followed by one when restored. No Norton prompt was observed during the counter checks by the Windows tester. This is not proof that prompts have stopped.

The next source revision tries the selected Accessibility hierarchy first, limits queries to actual child counts, reports unsupported controls and avoids restoring the window for a work-area-only change. The self-contained AppKit check can observe a successful action despite an AX error, so the helper never automatically repeats a click. At [83b2182](https://github.com/Nirmit651/span/actions/runs/51520680850) on the physical Mac with Windows 974777d, the picker shared the original standalone AppKit counter and the Mac placement checkbox moved it to (1511,869) on a 1512-point-wide display. Computer Use in the Windows viewer clicked Count once, producing 2 → 3. After a different app became active on the Mac, a second Windows click produced 3 → 4. Clicking the field, Ctrl+A and individual number keys changed 846 to 927. The native Mac controls confirmed the final values while only one point of width remained on-screen. A source-side input warning was visible later despite the successful edits. The user confirmed additional physical clicks. Windows showed 16 and 927 before return and the Mac showed the same values afterward. This did not measure the exact number of physical clicks. The Return window button restored (0,33). Computer Use kept the title-bar drag within the viewer, so release at the configured edge remains unverified. No Norton alert was observed in the Span windows during this trial. These results cover this counter only.

## Synthetic audio and video

At `7439118`, [both CI jobs](https://github.com/Nirmit651/span/actions/runs/51245122975) detected generated tones and flashes. On Mac loopback the median audio-minus-video offset was +37 ms over five markers. A 200 ms injected delay moved the median to +232 ms. The first baseline marker was +592 ms. This tests software timing only.

On the LAN, both receivers detected markers at 1920 × 1080 H.264. The Windows receiver had a 60 fps median over its final 55 samples and a +4.5 ms median offset across 82 markers. The Mac receiver started at 60 fps, then fell to a 1 fps median, with only 246 frames decoded in about 100 seconds. Its 50 matches ranged from −867 to +141 ms. **This was a failed performance trial** despite successful marker detection. The generator used animation callbacks in a hidden window. The revised test requests each synthetic frame explicitly, records generated and encoded frame counts and rejects sustained stalls.

The [hosted clipboard run](https://github.com/Nirmit651/span/actions/runs/51242102749) used disposable OS clipboards. Physical session clipboard and system audio remained off. The [native fixture run](https://github.com/Nirmit651/span/actions/runs/51242867416) checked both standalone counters. The controlled Windows Forms applications above were separate test builds.

At [`fbdb748`](https://github.com/Nirmit651/span/actions/runs/51246383106) the rerun with explicit frame requests completed in both directions. All 68 intervals on the Windows sender added exactly 60 generated and encoded frames each. Both receivers used H.264 at 1920 × 1080. Video statistics cover the last 60 valid one-second samples. Frame and drop counts include startup. Audio offsets use all matched markers.

| Receiver | Decoded frames / drops | Median fps | Capture-to-display estimate p50 / p95 | Median Mbps | Median CPU / working set | Audio minus video p50 / p95 | Pairs |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mac | 4,036 / 14 | 60 | 161 / 201 ms | 0.23 | 3.9% / 689 MiB | +33 / +97 ms | 56 |
| Windows | 3,827 / 0 | 60 | 181 / 208 ms | 0.33 | 2.6% / 770 MiB | +4.5 / +103 ms | 54 |

All 14 reported drops on Mac were present by the first sample. Windows observed signed offsets from −21 to +106 ms, Mac from +13 to +106 ms. A positive offset means software observed the tone later than the corresponding flash. Physical speakers, microphones and external application audio were outside the test. The synthetic stripe compresses easily. Audio sync and sustained 1080p60 application playback remain open.

## Earlier single-host checks

[CI evidence for 7740e8f](https://github.com/Nirmit651/span/actions/runs/51231084498) includes 11 passing tests per OS. Windows reported 214 decoded frames at 784 × 500, 55–58 fps and 30–32 ms estimated capture-to-display in the last two samples. Hosted macOS frame capture reached 221 frames at 1600 × 1016, with estimates of 101–118 ms. The physical Mac also ran a short local application-frame trial at 3200 × 2032 with VideoToolbox, 243 decoded frames, 59–60 fps after warm-up and 50–68 ms estimates. These are same-machine samples, not a sustained LAN benchmark. Audio packets alone do not establish audible playback or sync.

## Next acceptance gates

1. **Interactive Windows and Mac capture.** Repeat keyboard and first-click tests with updated Mac and Windows builds on the native counter and TextEdit. Verify focus loss, rejection feedback and recovery with physical keys and Computer Use separately. Exercise ordinary editors on both ends and check protected content.
2. **Two-machine networking and safety.** Run the pair diagnostic both ways. Test unequal DPI and real external displays, sleep, lock, lost network, simultaneous input, cancellation, app termination and emergency release. Verify new permissions are never inferred from previous sessions.
3. **Window behavior.** Test the title-bar heuristic against snapping, custom browser frames and drag-back. Improve automatic restoration, resize propagation and input isolation. Add separate consent for child surfaces and check dialogs and menus.
4. **Clipboard and drag.** Verify fresh text and image copies across hosts and native drop into Finder, Explorer and a browser field. Implement single-gesture edge transfer using AppKit promises and Windows virtual objects, with staged compatibility for path-only receivers. Test cancellation before first read.
5. **Media.** Measure 60-second and long-running 1080p60 trials in both directions, including YouTube playback without reload. Verify resolution, audio offset, drift, duplicate sound, CPU, GPU, bandwidth, dropped frames and click-to-display latency. Investigate app-specific loopback and static capture cost.
6. **Distribution.** Independently review trust boundaries and recovery, sign, notarize, test clean installation and upgrades, then request approval for any release. [Release checklist](docs/security.md)

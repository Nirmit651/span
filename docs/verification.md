# Developer checks

These are repeatable procedures. Keep measurements, screenshots and diagnostics local. Use test content and a trusted network. Stop other shares before running desktop tests. Tests can move windows, play sounds, use the clipboard and change focus.

## Start here

Follow the [build instructions](../README.md#build) on each platform. Run `npm audit --audit-level=high`, `npm run verify:desktop` and `npm run site:test`. Run `npm run package` for a normal development copy or `npm run package -- --stage` for an isolated bundle. See [Desktop checks](../.github/workflows/build.yml) for the exact hosted tests.

For a disposable identity, start both packaged apps with `--temporary`. Quit from the tray or menu bar when done. Temporary mode skips saved pairing information. It does not isolate the system clipboard, change OS permissions or protect unrelated windows.

## Targeted tests

| Command after building | Check |
| --- | --- |
| `npm run smoke` and `npm run frame` | Launch and render an internal test frame. |
| `npm run check:windows -- --crash-viewer` | Open multiple streams, lose a viewer and check the others. |
| `npm run check:windows -- --lock-test` | Exercise the lock handlers and revocation without locking the computer. |
| `npm run check:audio -- --capture-burst --44100` | Deliver a synthetic tab signal unevenly and check audio timing. |
| `npm run av -- --switch-test --background` | Start, return and restart sound on the same share. |
| `npm run av -- --video-only --background --resume-test` | Resume a paused picture with fresh frames. |
| `npm run check:windows -- --edge-files` | Transfer nested files and handle duplicate names. |
| `npm run check:windows -- --windows-playback --browser=chrome` | On Windows, check Chrome playback when covered and minimized. |
| `npm run check:playback -- --auto-drop --browser=chrome --two --five` | On Mac, exercise multiple disposable windows on one temporary display. |

### Windows temporary display

Use a test desktop with one enabled, disconnected MikeTheTech monitor and a physical primary. With Chrome installed, run the following in an interactive session. It can change display topology.

```sh
npm run check:windows -- --windows-playback --playback-display --browser=chrome --ready-display
npm run check:windows -- --windows-playback --playback-display --browser=chrome --ready-display --short-browser
```

Compare with the same tests without `--ready-display`. Check that the original size and position return, the primary display stays selected and the extra monitor disconnects after the last return when dragging is off.

## Two-computer release pass

1. Install the exact candidate on clean profiles. Check permissions and first launch, pair by comparing the entire code, then restart to verify reconnection. Verify a declined pairing and **Forget device**.
2. On both computers share a test pattern. Click and type into each remote field, drag to select text and check that control stops when revoked. Cross the pointer while both streams are live. Return one window and keep the other running.
3. Share a playing browser in its own window. Request just that tab's audio. Listen for dropouts and check speech synchronization. Return sound and confirm playback at the source. Repeat after minimizing the source, covering it, opening a second browser window and returning to the viewer.
4. Test multiple windows under load. Check picture size after a display scale change. Check the original bounds on return and that unshared windows stay accessible.
5. Test clipboard text and images in both directions with disposable contents. Check opt-out and an incoming offer you decline. Verify file bytes and duplicate names. Confirm no file opens by itself.
6. Try the emergency shortcut, lock and unlock, sleep and wake, and a network interruption. Check that keys release, shares stop and control requires fresh consent. Test upgrades from the prior installed version.

For packaging tests and signing options see [distribution](distribution.md). Automated tests don't establish physical speaker quality, real monitor behavior or first-launch acceptance by a different computer.

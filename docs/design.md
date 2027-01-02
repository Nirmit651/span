# How Span works

A window stays on the computer that opened it. If you move a browser from the PC to the Mac, the PC still loads the page, runs the video and owns the cookies. The Mac shows a live picture and, when permitted, sends clicks and keystrokes back. Returning the window closes the viewer and brings the original back.

## Pairing

1. Span announces its platform and public certificate fingerprint to the local IPv4 network. Only peers on eligible private or link-local networks can connect.
2. The computers establish a TLS 1.3 connection with device certificates. Comparing the full short code on both screens verifies that the two people looking at those screens are approving the same connection.
3. Both sides must confirm. Each saves the other device's certificate fingerprint for reconnects. Clipboard, control and sharing have separate switches.

The [connection code](../src/link.ts) exchanges session setup over this channel. Each live window has its own WebRTC connection, sender or viewer and session identifier. Media travels directly between computers. Span doesn't configure an external STUN server or a relay.

## From a drag to a viewer

**Choose.** The picker and a title-bar drop identify a particular source window. The main process checks the source and limits capture to the selected window. The app doesn't migrate the process or open a second signed-in copy. A separate dialog may stay on the source.

**Place.** Many apps stop drawing when minimized. Span can leave the source partly visible, move it to an existing extended display or use temporary placement. It saves the original bounds for return. A new physical or virtual monitor can change the display scale. When a resizable Windows app adjusts to the temporary display’s scale, Span fits it to the new work area. It also gives unusually short browsers enough room below the toolbar. On return, it restores the normal window size before maximizing again.

- [Windows placement](../native/windows.cpp) can connect an existing, enabled MikeTheTech monitor. The optional ready setting keeps that monitor connected across drags. Span checks the display layout and leaves the physical primary in place. New, unshared browser windows can be brought back to the physical screen.
- [Mac temporary placement](../native/playback-display.mm) uses dynamically loaded, undocumented virtual display APIs. This is experimental. An OS update can change or remove them. Span can also use an existing extended display.

**Stream.** The [media renderer](../ui/media.ts) sends the changing picture. Each active window counts against a shared limit negotiated by the two computers. Frame rates can drop under load. A stalled or minimized viewer suspends input until it has a fresh picture.

**Control.** The viewer removes the empty borders around the picture when mapping a click. The native helper checks the target and maps to Windows pixels or Mac display points. Desktop pointer crossing uses the screen alignment set in Arrange, independently of a viewer. Input acts on the operating system and can change focus. See the [security limits](security.md).

With **Show original**, the Windows sender remembers whether it had moved that window aside or onto a temporary screen. A later minimize can put it back there. Closing the share or changing placement clears that choice. A hidden window on another desktop stays hidden. Span checks the original window and owning process before sending clicks, including clicks inside an embedded WebView2 control.

## Sound

By default sound stays at the source. For a browser tab, the sender opens a local chooser and the browser asks which tab to share. The chooser page uses a temporary loopback address and a single-use token. It sends audio from the selected tab to Span on that same computer.

On compatible builds, [buffered playback](../ui/tab-stream.ts) carries tab sound and desktop app sound moved to the viewer. It sends numbered 20 ms packets of 48 kHz stereo audio. The viewer briefly buffers them to smooth uneven delivery and adjusts picture timing for playback. This adds latency. Late packets and packets from a previous selection are discarded. **Return sound** stops the route while leaving the video running. App and system audio have broader capture scopes.

### Desktop audio

**Play on both** copies app audio. **Play on the other computer only** also asks the sender to silence the chosen app locally. On macOS 14.2 or later a private Core Audio process tap silences the selected process for the duration of the tap. On Windows 11, Span captures the selected process tree through WASAPI process loopback. The optional move uses the per-app output setting and a standard VB-CABLE playback device. The cable’s recording endpoint and the system audio mix are never used for app sound.

The Windows mixer interface is undocumented. Span checks for a compatible interface and an active player, saves the previous app output, requests the cable and checks the playback session. An unsuccessful move stops the stream and attempts to restore the setting. Other apps keep their original output. Windows can remember the preference if the app exits first. Return sound before quitting the player. Apps with a separate renderer, a fixed output device or protected media may not support a move.

## Files and clipboard

File offers include relative names and sizes. After acceptance, the receiver requests chunks over the authenticated connection and validates paths before writing copies. Files are staged separately and never run automatically. Automatic edge delivery is a separate permission. Clipboard sync sends supported new copies when enabled on both devices. See [what data is shared](privacy.md).

## Ending a session

Return one window to end just that stream. **Ctrl + Shift + F12** stops sharing and releases input. On lock or connection loss, Span ends active shares. A saved pairing can reconnect without restoring control or restarting the previous streams. A hidden Mac window may need its original desktop to become visible again before it can return.

[FAQ](faq.md) · [Developer checks](verification.md) · [Source](../README.md)

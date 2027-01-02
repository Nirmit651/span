# Span FAQ

[Get Span](../README.md#get-span) · [First share](../README.md#first-share) · [How it works](design.md) · [Privacy](privacy.md)

## How do I install the Mac preview?

1. On an Apple silicon Mac with macOS 14 or later, download the **DMG** from the [official GitHub release](https://github.com/Nirmit651/span/releases/tag/v0.1.1-preview.1). The optional SHA-256 check on the release page compares the file’s fingerprint with the published copy.
2. Open the DMG, drag **Span** into **Applications**, eject the disk image, then open Span from Applications.

**macOS may block this preview.** It is ad hoc signed, with no Developer ID or Apple notarization. If macOS can’t verify Span when you first open it, go to **System Settings → Privacy & Security**, scroll down to **Security**, click **Open Anyway** next to Span and confirm. Some managed Macs don't offer this option. See [Apple's guide](https://support.apple.com/en-us/102445).

## What do I need on Windows?

Use Windows 11 x64 and download the [MSI](../README.md#get-span). Quit any existing Span copy. Double-click the installer once and wait for Windows to finish. This preview is unsigned. Open **Span** from the desktop or Start menu. Its helpers and libraries stay together in the installation folder. Uninstall through **Settings → Apps → Installed apps**.

If you use the older portable ZIP, choose **Extract All**. Keep **Span.exe**, the DLLs and **resources** together. A shortcut can go on the desktop. Moving **Span.exe** by itself breaks the app.

## Can I keep the original out of the way?

**Return window** ends the share. **Show original** brings the source back into view while sharing continues. Some apps stop drawing when minimized or completely hidden. Keep the playing tab selected in its own window. For reliable background playback use **Settings → Window placement** on the sender.

- On Windows, ordinary placement can leave a small corner visible. A spare extended display can keep it out of sight. The optional temporary display needs an existing, enabled [MikeTheTech virtual display driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) with one disconnected MTT1337 monitor. Span doesn't install drivers. Choose **Check virtual display** before opting in.
- On Mac, temporary placement for dragged windows uses an experimental display. If the system can't create it, use an existing extended display or keep part of the source visible.

## Why does the Windows monitor blink?

Windows can briefly switch display modes when a monitor connects or disconnects. If using temporary placement, select **Keep the virtual display ready** when enabling **Window dragging**. Windows may blink at setup and teardown. Span reuses the display across drags. Turn dragging off and return the last window to release it.

## How do I get sound from only one tab?

Use Chrome, Edge or Brave. Click **Request sound** on the viewer or **Move one tab** on the sender. In **Span · Tab sound**, click **Choose tab**, select the playing tab in its browser profile and turn on **Share tab audio**. Leave the chooser running. If the browser can't find the tab, open the chooser in the profile that owns it.

For silence, check the video's mute button, viewer mute and output device, then try **Return sound** and request it again. During breakups, compare playback locally and check **Settings → Diagnostics**. Use matching builds and a stable network. **Also send this app** can include other tabs and processes. System audio can include notifications and other apps.

## How do I play a desktop app on just one computer?

Start playback and open Span Workspace on the computer running the player. Under **Play sound on**, choose a destination next to that app. On Windows choose **Mac** to move the sound or **This PC** to bring it back. Other apps keep playing on the sender. Choose **Both** to hear the player on both computers.

You can also click **Request sound** in the viewer and approve the request on the sender. Picking a destination directly on the sender skips the request. All windows of the selected app may share an audio process. Use **Move one tab** for a single browser tab.

- **From Windows 11** — Use **Settings → Optional Windows drivers → VB-CABLE setup**. Install the standard cable once from [VB-Audio](https://vb-audio.com/Cable/). If **CABLE Input** already appears in Windows Sound settings, skip installation. Leave your usual speakers as the default. Return sound before closing the player. If Windows kept the cable selected, start the player and set just that app’s output to **Default** in **Settings → System → Sound → Volume mixer**.
- **From Mac** — Moving sound needs macOS 14.2 or later and system audio permission. The player must produce audio in the process that owns the selected window.

When the viewer requests sound, the sender can choose **Keep here** to leave sound on the original computer or **Play on both** to send a copy. In the viewer, **Return sound** stops the audio share and leaves the picture open. **Mute** affects just the viewer. Some players use another process, force their own output or ignore changes while playing. In those cases a move may fail. Muting the app yourself can also silence the stream.

## What if the picture is tiny or frozen?

**Show original** brings the source back while sharing continues. If Span moved the window aside or to the temporary display on Windows, minimizing it after **Show original** lets Span move it back there. A window left visible or on another desktop may stop drawing when hidden. Restore the window and use **Settings → Window placement** on the sender to move it aside. Leave resizing off. For a browser, keep the playing tab selected in its own window. Some protected media, menus and separate dialogs can't be captured. Return to the original Mac desktop if the source is on another Space.

## Can I share in both directions?

Yes. Choose **Share another** or drag another title bar. The pair shares a limit of up to five live windows in total. The actual limit and frame rates depend on both computers and load. Check **Settings → Diagnostics**. Returning one window leaves the others open.

## Why can't I click or type?

If the viewer says **View only**, enable **Allow keyboard and mouse control** under **Sharing controls** on the sender. Wait for live video and click inside the viewer before typing. If the control grant is on but clicks fail, try **Show original** and focus the source. Some apps handle clicks in a separate process. On Mac, check Accessibility for the installed copy. Elevated Windows apps and secure prompts may block input. Keep those prompts local.

## Which files and clipboard contents are shared?

With **Shared clipboard** on at both ends, new supported text and images can cross. Password detection isn't exhaustive. **Send files** offers copies. Drag incoming items out when ready or use **Receive & copy**. The optional automatic edge-drop setting saves incoming edge drops to Downloads until you disconnect. **Send link** sends an address for the recipient to review before opening.

## What if the computers can't find one another?

Check that both are on the same trusted private IPv4 network, discovery is on, and local network access is allowed. Guest Wi-Fi and VPN settings may isolate computers. Check the private-network firewall rule for Span. Leave protections enabled. After sleep or lock, wait for reconnection and explicitly start sharing again. To remove saved trust use **Settings → Forget device** on both ends.

## What does it cost?

Span is free for uses allowed by the [PolyForm Noncommercial License](../LICENSE.md). Public source availability doesn't grant general commercial use rights.

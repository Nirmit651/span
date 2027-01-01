# Span FAQ

[Get Span](../README.md#get-span) · [First share](../README.md#first-share) · [How it works](design.md) · [Privacy](privacy.md)

## How do I install the Mac preview?

1. On an Apple silicon Mac with macOS 14 or later, download the **DMG** and the matching **.sha256** from the [official GitHub release](https://github.com/Nirmit651/span/releases/tag/v0.1.0-preview.1). The source archives are for developers.
2. A checksum is a fingerprint calculated from the file. To compare your download with the published copy, keep both filenames unchanged and run the following in Terminal.

```sh
cd ~/Downloads
shasum -a 256 -c Span-0.1.0-macOS-arm64-preview.dmg.sha256
```

3. Look for `OK` next to the DMG name. A match confirms that the bytes match the checksum. It can't establish that the publisher is trustworthy or that Apple reviewed the app. If the check fails, stop and get fresh copies from the release.
4. Open the DMG, drag **Span** into **Applications**, eject the disk image, then open Span from Applications.

**macOS may block this preview.** It is ad hoc signed, with no Developer ID or Apple notarization. If the warning says the developer can't be verified or Apple can't check the app, and you trust your copy, try opening Span once. Then go to **System Settings → Privacy & Security → Open Anyway**, confirm and open Span. Some managed Macs prohibit this. Don't proceed if macOS reports malware or damage, or if a security product quarantines a file. See [Apple's guide to these warnings](https://support.apple.com/en-us/102445).

## What do I need on Windows?

Use Windows 11 x64 with the [matching source build](../README.md#build). There is no published Microsoft Store listing yet. You can share a window without an extra display driver. Keep the computer awake and unlocked. Run Span as a normal user.

## Can I keep the original out of the way?

**Return window** ends the share. **Show original** brings the source back into view while sharing continues. Some apps stop drawing when minimized or completely hidden. Keep the playing tab selected in its own window. For reliable background playback use **Settings → Window placement** on the sender.

- On Windows, ordinary placement can leave a small corner visible. A spare extended display can keep it out of sight. The optional temporary display needs an existing, enabled [MikeTheTech virtual display driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) with one disconnected MTT1337 monitor. Span doesn't install drivers. Choose **Check virtual display** before opting in.
- On Mac, temporary placement for dragged windows uses an experimental display. If the system can't create it, use an existing extended display or keep part of the source visible.

## Why does the Windows monitor blink?

Windows can briefly switch display modes when a monitor connects or disconnects. If using temporary placement, select **Keep the virtual display ready** when enabling **Window dragging**. Windows may blink at setup and teardown. Span reuses the display across drags. Turn dragging off and return the last window to release it.

## How do I get sound from only one tab?

Use Chrome, Edge or Brave. Click **Request sound** on the viewer or **Move one tab** on the sender. In **Span · Tab sound**, click **Choose tab**, select the playing tab in its browser profile and turn on **Share tab audio**. Leave the chooser running. If the browser can't find the tab, open the chooser in the profile that owns it.

For silence, check the video's mute button, viewer mute and output device, then try **Return sound** and request it again. During breakups, compare playback locally and check **Settings → Diagnostics**. Use matching builds and a stable network. **Also send this app** can include other tabs and processes. System audio can include notifications and other apps.

## What if the picture is tiny or frozen?

Restore the source, choose **Show original**, resize it to a usable size and keep the video tab selected. Retry with a single window. Some protected media, menus and separate dialogs can't be captured. Return to the original Mac desktop if the source is on another Space.

## Can I share in both directions?

Yes. Choose **Share another** or drag another title bar. The pair shares a limit of up to five live windows in total. The actual limit and frame rates depend on both computers and load. Check **Settings → Diagnostics**. Returning one window leaves the others open.

## Why can't I click or type?

Enable control for that window on the sender, wait for a moving picture and click inside the viewer before typing. On Mac, check Accessibility for the installed copy. An update can require new permission or Keychain approval. Elevated Windows apps and secure prompts may block input. Keep those prompts local.

## Which files and clipboard contents are shared?

With **Shared clipboard** on at both ends, new supported text and images can cross. Password detection isn't exhaustive. **Send files** offers copies. Drag incoming items out when ready or use **Receive & copy**. The optional automatic edge-drop setting saves incoming edge drops to Downloads until you disconnect. **Send link** sends an address for the recipient to review before opening.

## What if the computers can't find one another?

Check that both are on the same trusted private IPv4 network, discovery is on, and local network access is allowed. Guest Wi-Fi and VPN settings may isolate computers. Check the private-network firewall rule for Span. Leave protections enabled. After sleep or lock, wait for reconnection and explicitly start sharing again. To remove saved trust use **Settings → Forget device** on both ends.

## What does it cost?

Span is free for uses allowed by the [PolyForm Noncommercial License](../LICENSE.md). Public source availability doesn't grant general commercial use rights.

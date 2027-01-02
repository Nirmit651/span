# Span privacy notice

This notice covers the Span desktop application. Span connects two computers over a local network. It doesn't require a Span account or send your session to a Span service. The app has no built-in advertising or usage analytics.

## What leaves your computer?

| Action | Data and destination |
| --- | --- |
| Look for a peer | Nearby devices on the local network can see a discovery message with the platform and a stable public certificate fingerprint. Network traffic also exposes local addresses. |
| Pair and arrange | The other computer receives the device's public identity, display dimensions, scale, edge and alignment. |
| Share a window | The paired computer receives the selected window's picture, including anything you display in it. Sound stays local unless you select a sound option. App or system sound can include other tabs, apps and notifications. |
| Allow control | Pointer, scroll, button and keyboard events go to the computer being controlled. Input can change focus and affect other apps. |
| Share clipboard or a link | With sync enabled on both ends, supported new text and images go to the peer. A link you send can contain private information in the address. Opening it contacts the destination in the recipient's browser. |
| Offer files | The peer gets offered names, relative paths and sizes. Contents transfer when the receiver accepts or has enabled automatic edge delivery. Completed files can remain on the receiving computer. |

Span uses encrypted peer connections. Discovery announcements are visible to the local network. The app does not need camera or microphone access. Mac screen recording and accessibility permissions allow window sharing and input. Browser tab audio uses a local chooser and the browser's own sharing prompt.

Moving desktop sound applies to the selected app. Its other windows and child processes may also be audible. The optional Windows move uses the VB-CABLE playback device. Span changes that app’s output preference and attempts to restore it on return. Windows can keep that preference if the player or helper exits unexpectedly. [See recovery steps](faq.md#how-do-i-play-a-desktop-app-on-just-one-computer). Driver setup links open third-party sites in your browser. Drivers are installed separately.

## What stays on the devices?

The app protects saved pairing keys, the trusted device fingerprint and layout using operating-system storage. It keeps local preferences. Temporary file transfers use local staging folders. Interrupted cleanup can leave staged files. The app doesn't save a recording of your session. The receiving computer or someone using it can still save what you share. Clipboard history and files saved elsewhere can outlive a session.

## Your controls

- Compare all pairing code groups. Decline unexpected requests. Use a network and peer you trust.
- Turn off clipboard sharing before copying passwords or tokens. Content filters can't identify every secret.
- Return individual windows, stop sound, disable input or disconnect. Quit Span to close network listeners.
- Use **Settings → Forget device** on both computers to remove the saved pairing. Remove downloaded files and clipboard history separately. You can revoke OS permissions in system settings.

GitHub hosts the project and website under its [own privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). Your operating system, browser and any websites or services you open have their own policies. For questions, use the [project issue tracker](https://github.com/Nirmit651/span/issues). Issues are public. Leave out personal data, network details, logs, private files and pairing codes.

[Security details](security.md) · [FAQ](faq.md)

# Beam 2.0 release review

## 01 · Application upgrade

The audit covered all seven files in commit bd1173d. Its Node HTTP server served two assets and paired a single recipient by URL. A second browser could claim the URL before the intended person. A single file crossed an ordered WebRTC channel in 16 KiB messages with half-MiB requests. The receiver checked byte count only. The original supported 64 MiB in memory or a disk picker, optional TURN with one-day credentials, and a narrow set of media previews. It had no reliable recovery after the page or connection closed. The temporary tunnel addressed HTTP reachability only.

The upgrade retains Node, ws, vanilla browser code, recipient storage and WebRTC. It separates pairing, signed device recognition, streaming and UI, adds local QR, guest approval, multiple queues, private rooms, file requests, optional local history and an offline app shell. See [feature tracker](TRACKER.md) for scoped results and gaps.

## 02 · Design review

[Before](evidence/before.png) · [Desktop](evidence/screen1366.png) · [Mobile](evidence/screen390.png) · [Dark](evidence/dark.png) · [Queue](evidence/queue.png) · [Offer](evidence/offer.png) · [Completed](evidence/result.png)

The starting view centered a generic upload tile under an unverified peer status. The new direction uses an illustrated laptop and phone passing a packet, with the original three slashes in the folder. Spacing uses an aligned content width and compact rows. Color concentrates on the transfer scene and primary action. Distinct line icons organize shortcuts. Copy starts with Send and Receive. System typography avoids font requests. The layout stacks on narrow screens. Native dialogs, keyboard controls, gated actions and reduced motion keep feedback usable. The device illustration is original inline SVG. No image generation prompt was used.

Chromium axe-core tests with WCAG 2.0/2.1 A and AA tags returned zero violations on home, theme, history, settings, help, receive, text, links, send and invite. The test browser bypasses CSP for local axe injection only. This is a partial automated audit. Keyboard-only flows, screen reader announcements, contrast in every state and all platform permission dialogs still need human review.

## 03 · Device compatibility

| Viewport | Evidence | Result |
|---|---|---|
| 320 × 640 and 390 × 844 portrait | [Phone layout](evidence/screen390.png) | Home and received view fit |
| 844 × 390 landscape | [Landscape](evidence/screen844.png) | Scrollable, no measured horizontal overflow |
| 768 × 1024 portrait | [Tablet](evidence/screen768.png) | Fits |
| 1024 × 768 landscape | [Tablet wide](evidence/screen1024.png) | Fits |
| 1366 × 768 laptop and 1440 × 900 desktop | [Sender](evidence/sent.png) | Fits |

Browser viewport tests included resizing after receipt. These are desktop simulations. Rotation during disk writes, real touch input, folding, background suspension and OS permission flows remain unverified.

## 04 · Browser matrix

| Browser environment | Result |
|---|---|
| Playwright Chromium 153 Windows | Smoke, room, QR, Drop, nested ZIP and performance tests passed |
| Chrome 159 Windows | Smoke passed · [receiver](evidence/chrome-received.png) |
| Edge 159 Windows | Smoke passed · [receiver](evidence/msedge-received.png) |
| Playwright Firefox 155 Windows | Smoke passed |
| Playwright WebKit 26.6 Windows | No RTCPeerConnection. Transfer blocked. This is not a Safari result |
| Safari macOS/iOS, iOS wrappers, Android Chrome, Samsung Internet, Firefox Android | Requires physical-device testing |

Smoke covers file selection, queue reorder, verification, empty and binary files, inert Unicode script-like text, recognition handshake, reverse URL offer, resizing and offline shell. Browser runs occurred during development. The final regression suite ran in Chromium.

| Capability | Detection and fallback |
|---|---|
| WebRTC, secure context | Required for transfer, unsupported view otherwise |
| Disk and folder writing | Save picker and directory picker feature checks, otherwise bounded preview with individual save or small ZIP |
| Folder reading | webkitdirectory or drop entry API, otherwise file selection |
| Camera, clipboard, native sharing | getUserMedia on explicit scan, clipboard on action, navigator.share when present. Manual code and paste remain available |
| Wake lock and notifications | Optional visible screen lock. In-app feedback only, no OS notifications |
| Install and share target | Manifest, shell worker, text POST target. Browser-controlled install and activation untested |
| Recovery | Same living channel only. Start over if the page or channel is lost |

## 05 · Performance

[Full measurements including CPU, sampled JS heap and reproduction](benchmark.md). The largest confirmed run used 1,000,000,000 bytes in 162.118 s with 91.1 MiB sampled combined JS heap. The 500 MB result was 14.18 MiB/s. Runs used synthetic non-confidential data and actual WebRTC on the same machine with a test picker returning an origin-private handle. Both SHA-256 agreement and independent streamed reads were checked. JS heap omits native buffers. The figure is not a memory guarantee. Browser origin quota prevented safe 5 and 10 GB runs.

## 06 · Network reliability

Local ICE and direct transfers passed. A forced signaling socket loss left an established channel usable for an additional test message. Explicit disconnect then removed the peer. A detached channel cannot refresh credentials or restart ICE. Both tabs must stay open. Recovery uses ordered reliable delivery, acknowledged offsets, bounded queues and ICE restart attempts on the original connection. A destroyed SCTP channel, closed page or expired permission requires fresh pairing and reselection. No durable checkpoint or automatic full-session resume.

Test across home Wi-Fi, cellular, restrictive corporate firewalls and TURN-only routing before release. These networks and a public relay were unavailable. Confirm selected candidate type, bytes, hashes, wake behavior and loss recovery on each path.

## 07 · Security and privacy

See [privacy disclosure](privacy.html). Verified password rejection, host approval, single-use replay rejection, revocation, receiver decline, fingerprint agreement, signed device proof exchange, inert text display and corruption rejection in a synthetic channel. The app verifies metadata plus bytes with incremental SHA-256 before completion. This protects against accidental corruption. It cannot establish a trustworthy sender. Compare the eight hexadecimal fingerprint characters independently. Names are self-asserted. Host approval releases metadata before receiver acceptance. Only enable persistent identity when comfortable sharing a stable public key with approved peers.

Signaling uses an origin allowlist, bounded rooms, HMAC password comparisons, per-source attempt budgets and a process-local PIN bitmap. A restart resets PIN history. TLS termination and the signaling operator are trusted. The credential and invitation are visible to the signaling service in memory. No application content logging. Disk cancellation may leave an empty newly created file. PDF rendering is sandboxed and may be blocked. Package audit reported zero known vulnerabilities during this run. This does not replace penetration testing, relay abuse controls or review of hosting logs.

## 08 · Team and tools

Four concurrent slots were available. The coordinator handled integration, sharing, identity, history, diagnostics, room controls, QA and reports. The networking agent owned server and RTC modules followed by benchmarks. The transfer agent implemented queues, integrity, disk writes and performance controls, then independently reviewed signaling and tested Chrome and Edge. The design agent owned responsive UI and PWA, performed the visual audit and independently reviewed the transfer and integration code. Review fixes included role-bound signatures, slab allocation for tiny packets, fragment validation, signaling loss and accessible labels.

Unslop by Damir Sokolovsky guided the design audit and redline passes. Astryx CLI supplied dashboard and FileInput guidance while preserving the existing native stack. Local Git, npm, Node, Playwright, axe-core and browser APIs supplied the implementation and checks. Available remote connectors did not supply a needed WebRTC test lab. No external design upload, purchased service, public push or deployment.

## 09 · Deployment

See [startup](README.md). Run a single Node process with a dedicated HTTPS origin and WebSocket forwarding at /signal. Set environment variables in the service manager. No .env loader is required. Keep credentials outside Git.

| Setting | Use |
|---|---|
| HOST / PORT | Default 127.0.0.1 and 8790 for this isolated upgrade |
| BEAM_ORIGIN | Exact public HTTPS origin without trailing slash, comma-separated if needed. Preserve the request Host. Defaults allow local HTTP only |
| TRUST_CLOUDFLARE | Set to 1 only when the origin is inaccessible except via a trusted Cloudflare proxy that sets the source header |
| STUN_URLS | Comma-separated STUN endpoints. Default Google STUN. Empty string disables STUN |
| TURN_URLS / TURN_SECRET | Matching coturn REST secret and comma-separated relay URIs. Both required to enable |

For an authorized test, point a separate Quick Tunnel at http://127.0.0.1:8790, set BEAM_ORIGIN to the resulting HTTPS URL and restart Beam. For an existing named tunnel, route the chosen owned hostname to that local service, preserve Host, enable HTTPS and WebSocket upgrades and use an idle timeout above the 25-second heartbeat. Keep the server supervised and avoid restarts during transfers. Increment the shell version in sw.js when releasing changes. Do not share the old and new app under one service-worker scope.

For a self-hosted relay use an independently reachable coturn host with a public address, matching realm, use-auth-secret, static-auth-secret supplied securely, TLS certificate, configured allocation port range and firewall. Example URI set uses turn:relay.example.org:3478?transport=udp, turn:relay.example.org:3478?transport=tcp and turns:relay.example.org:443?transport=tcp without spaces. Deny internal, loopback, link-local and multicast destinations. Set allocation and bandwidth quotas and monitor abuse. Approved peers receive 15-minute credentials, refreshed while signaling is live. Anonymous users could pair their own devices to obtain credentials. Require additional admission controls before exposing a relay. HTTP tunneling does not provide TURN. No domain, tunnel or TURN endpoint was provisioned.

## 10 · Readiness

**No-Go for unrestricted public production.** Suitable for supervised local trials with non-sensitive files. Release gates include independent security and load testing, verified TURN fallback, physical phone and Safari coverage, real network transitions, disk-full and interrupted-write tests, and a supervised HTTPS deployment. Product gaps include restartable transfers after losing the channel, persisted PIN retirement, full streamed ZIP fallback, installed-app checks and device discovery beyond private invitation rooms.

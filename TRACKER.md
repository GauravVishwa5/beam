# Master implementation tracker

01–02 · Coordinator owns the universal sharing objective and parallel work allocation. See report 08. Verified means the named test passed within the specified scope. Reports 03–04 contain browser results for each capability. Evidence marked — uses test output or review without a screenshot.

C = coordinator, D = design, N = networking, T = transfer. File stems name the project files. P0 covers safety, transport and release gates. P1 covers experience and feature coverage.

| ID | Scope | Owner | Status | Files | Test | Risk or remaining limitation | Evidence | Priority | Depends on |
|---|---|---|---|---|---|---|---|---|---|
|03|Baseline audit|C|Verified|Git bd1173d|Seven files clean|v1 link bearer risk|[View](evidence/before.png)|P0|Baseline|
|04|Redesign|D|Verified|HTML CSS|Axe and viewport checks|Reduced motion, manual review pending|[View](evidence/screen1366.png)|P1|03|
|05|Brand and theme|D|Implemented|CSS app|Dark capture|System preference change untested|[View](evidence/dark.png)|P1|03|
|06|Home actions|D|Verified|HTML CSS app|Smoke and axe|OS controls vary|[View](evidence/screen390.png)|P1|03|
|07|Multi-file queue|T|Verified|app transfer|Smoke reorder, empty, 1 KiB|100 per batch|[View](evidence/sent.png)|P0|03, WebRTC|
|08|Folder paths and archives|C|Verified|app transfer vendor|sessions.py ZIP byte match|Sanitized paths, 16 MiB ZIP only|[View](evidence/queue.png)|P1|03, WebRTC|
|09|QR create and decode|C|Verified|app vendor|sessions.py decode|No third-party URL calls|[View](evidence/invite.png)|P1|03, WebRTC|
|09b|Camera scan|C|Requires Physical-Device Testing|app|Permission flow pending|Explicit access only|[View](evidence/receive.png)|P1|03, WebRTC|
|10|Six-digit admission|N|Verified|server network|PIN pairing and denial|Process restart loses retired codes|[View](evidence/receive.png)|P0|03, WebRTC|
|11|Link limits and revocation|N|Verified|server app|Replay and revocation denied|Time expiry not soak tested|[View](evidence/invite.png)|P0|03, WebRTC|
|12|Consent and fingerprints|N|Verified|network identity|Matching SAS and approvals|Compare independently|[View](evidence/offer.png)|P0|03, WebRTC|
|13|Dashboard|T|Verified|transfer CSS|UI progress and completion|Stats are per batch|[View](evidence/sent.png)|P1|03, WebRTC|
|14|Streamed writes|T|Verified|transfer|1 GB OPFS pass|Native picker and disk-full pending|—|P0|03, WebRTC|
|15|Pause and surviving channel|T|Verified|transfer network|Pause and socket loss tested separately|No restored page|—|P0|03, WebRTC|
|15b|Durable resume|T|Pending|transfer|No test|File handles and permissions required|—|P0|03, WebRTC|
|16|Integrity|T|Verified|transfer vendor|SHA-256 and synthetic fault rejection|No identity guarantee|[View](evidence/result.png)|P0|03, WebRTC|
|17|Direct RTC|N|Verified|network server|Local ICE and WebRTC|WAN pending|[View](evidence/received.png)|P0|03, WebRTC|
|17b|TURN and network moves|N|Requires Infrastructure|network server|Configuration reviewed only|Relay quotas required|—|P0|03, WebRTC|
|18|Text and snippets|C|Verified|app|Inert Unicode HTML|Plain text only|[View](evidence/text.png)|P1|07, 12, 17|
|19|URL exchange|C|Verified|app|Reverse HTTPS link test|HTTP(S) only|[View](evidence/links.png)|P1|07, 12, 17|
|20|Clipboard|C|Implemented|app|Manual editor exercised|Permissions unverified|[View](evidence/text.png)|P1|07, 12, 17|
|21|Beam Drop|C|Verified|app network|Guest file and password test|Both tabs online|—|P1|07, 12, 17|
|22|Bidirectional|T|Verified|app transfer|Reverse smoke and concurrent synthetic queues|One queue per direction|[View](evidence/received.png)|P1|07, 12, 17|
|23|Multiple guests|N|Verified|server app|Two approvals and individual disconnect|Eight slots, concurrent load pending|—|P1|07, 12, 17|
|24|Invitation-only discovery|C|Implemented|app server|Room admission checked|No ambient scanning or public list|—|P1|07, 12, 17|
|25|Remembered devices|C|Implemented|identity app|Signature exchange smoke|Trust removal and return visit pending|[View](evidence/settings.png)|P1|07, 12, 17|
|26|Private rooms|C|Verified|server app|Two guests, revoke, disconnect|Anonymous guest slots, host-centered|—|P1|07, 12, 17|
|27|Previews|C|Implemented|app|Text preview smoke|Media, PDF, fullscreen pending|[View](evidence/result.png)|P1|07, 12, 17|
|28|Local history|C|Implemented|app|Empty view axe|Opt-in metadata, deletion test pending|[View](evidence/history.png)|P1|07, 12, 17|
|29|Offline shell|D|Verified|sw manifest app|Offline reload passed|No background guarantee|[View](evidence/screen390.png)|P1|04, 06|
|29b|Install, share target, wake lock|D|Requires Physical-Device Testing|sw manifest app|No OS test|Browser suspension possible|—|P1|04, 06|
|30|Responsive views|D|Verified|CSS HTML|320–1440 desktop emulation|Real devices pending|[View](evidence/screen844.png)|P1|04, 06|
|31|Motion|D|Implemented|CSS|Visual review|Reduced-motion CSS|[View](evidence/screen768.png)|P1|04, 06|
|32|Privacy and abuse controls|N|Implemented|server network privacy|Origin review, denial tests|External assessment pending|—|P0|03, integration|
|33|Stable domain|C|Requires Infrastructure|server README|Local only|External publishing requires approval|—|P0|03, integration|
|34|Diagnostics|C|Implemented|app network|Code review|HTTP probe only, no IP export|[View](evidence/help.png)|P1|03, integration|
|35|Performance|T|Verified|benchmark transfer|500 MB and 1 GB verified|Sampled heap excludes native memory|—|P0|03, integration|
|36|Browser coverage|C|Requires Physical-Device Testing|smoke|Four desktop engines/channels passed|Windows WebKit unavailable for RTC|[View](evidence/chrome-received.png)|P0|03, integration|
|37|5–10 GB and WAN|N|Requires Infrastructure|benchmark|Insufficient safe test quota|Use isolated test storage|—|P0|03, integration|
|38|Independent audit|D|Implemented|accessibility CSS|Ten axe views|Manual assistive tech pending|[View](evidence/settings.png)|P1|03, integration|
|39|Integration|C|Implemented|app|Smoke and sessions|Release gates open|[View](evidence/sent.png)|P1|03, integration|
|40|Tracker|C|Implemented|TRACKER|Evidence indexed|Review after changes|—|P1|03, integration|
|41|Reports|C|Implemented|REPORTS|Ten sections|No production sign-off|—|P1|03, integration|
|42|Restrictions|C|Verified|Git|Local branch only|Do not publish without approval|—|P0|03, integration|

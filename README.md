# Beam 2.0

Anything. Anywhere. Directly.

A local release candidate for browser-to-browser sharing. See [reports 01–10](REPORTS.md), the [feature tracker](TRACKER.md), [benchmark](benchmark.md) and [privacy notice](privacy.html).

## Start locally

Use Node 24. From this folder in PowerShell run the following commands.

```powershell
npm ci
$env:PORT = '8790'
npm start
```

Open http://localhost:8790 in two browsers. Select files or enter a note, create an invitation and enter its six digits under Receive. Approve the device you expect, compare the displayed code separately, then accept. A localhost link on a phone points at the phone itself. Cross-device sharing requires a reachable HTTPS origin.

Keep both devices awake. The sender may revoke the invitation without disconnecting approved guests. End session disconnects everyone on the host. Direct sharing sessions support up to eight separately approved guests, each using separate bandwidth. Rooms are host-centered. Only the host can see individual guest names and send to each guest. Drop lets the guest select files first.

Choose up to 100 files per batch. On compatible browsers use Save directly to disk or Save to folder for larger transfers. Otherwise receive up to 64 MiB total in memory and dismiss saved previews to free space. ZIP export is limited to 16 MiB and applies to retained files from one peer. Empty directories are omitted. File names must be portable between platforms.

## Verify

After building, install Python Playwright with its Chromium browser in a test environment. Run each command separately from the project folder.

```powershell
python smoke.py
python smoke.py firefox
python sessions.py
python accessibility.py
python benchmark.py
python benchmark.py --1gb
```

Firefox requires its own Playwright browser installation. Tests use loopback ports 8794 and 8796–8798. Benchmark runs write temporary test data to browser storage. See report 09 before changing the origin or running a relay.

The Git tag **baseline-v1** identifies the original source. To inspect the previous version without changing this checkout use `git worktree add ../beam-baseline baseline-v1`. The original v1 uses a different protocol and must run separately.

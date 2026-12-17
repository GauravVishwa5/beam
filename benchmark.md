# Local WebRTC measurements

Chromium 153.0.8010.12, two isolated browser contexts on a single Windows machine. Connection and SAS agreement in 0.057 s including automation. No STUN or TURN. Production network and transfer modules loaded independently of the page UI. Playwright supplies an origin-private file handle instead of the native save dialog. Both source and destination use OPFS, with repeated bytes varying by MiB block. Timed from acceptance through sender acknowledgement, including automation polling. Both endpoints must report verified SHA-256 and a separate streamed byte comparison must pass. JS heap is the peak sampled sum across tabs every ~150 ms, excluding native buffers and OS caches. CPU seconds across Chromium processes include instrumentation and may exceed elapsed time. Short samples have high measurement error.

| Bytes | Seconds | MiB/s | Sampled JS heap MiB | CPU s | Result |
|---:|---:|---:|---:|---:|---|
| 0 | 0.022 | 0.00 | 5.8 | 0.03 | Pass |
| 1,024 | 0.024 | 0.04 | 5.9 | 0.03 | Pass |
| 1,000,000 | 0.086 | 11.05 | 10.3 | 0.34 | Pass |
| 10,000,000 | 4.714 | 2.02 | 50.7 | 4.08 | Pass |
| 67,108,864 | 4.934 | 12.97 | 99.4 | 17.29 | Pass |
| 100,000,000 | 7.306 | 13.05 | 63.8 | 26.15 | Pass |
| 500,000,000 | 33.633 | 14.18 | 93.3 | 124.86 | Pass |

Private Chromium storage rejected creation of the 1 GB source with QuotaExceededError before transfer. Separate retry below uses two tabs within a temporary Chromium profile. The 5 and 10 GB runs exceed the benchmark time allowance at the observed speeds.

# Local WebRTC measurements

Chromium 153.0.8010.12, two tabs within a fresh persistent test profile on a single Windows machine. Connection and SAS agreement in 0.076 s including automation. No STUN or TURN. Production network and transfer modules loaded independently of the page UI. Playwright supplies an origin-private file handle instead of the native save dialog. Both source and destination use OPFS, with repeated bytes varying by MiB block. Timed from acceptance through sender acknowledgement, including automation polling. Both endpoints must report verified SHA-256 and a separate streamed byte comparison must pass. JS heap is the peak sampled sum across tabs every ~150 ms, excluding native buffers and OS caches. CPU seconds across Chromium processes include instrumentation and may exceed elapsed time. Short samples have high measurement error.

| Bytes | Seconds | MiB/s | Sampled JS heap MiB | CPU s | Result |
|---:|---:|---:|---:|---:|---|
| 1,000,000,000 | 162.118 | 5.88 | 91.1 | 363.03 | Pass |

## Storage limits and reproduction

The fresh profile reported 10 GiB of origin storage (10,737,418,240 bytes). Both tabs use this same quota. Storing a 5 GB source and its destination would leave under 704 MiB before working files and other overhead. A 10 GB pair would exceed the quota. Neither was attempted. The confirmed ceiling in this test is 1 GB decimal. This does not establish performance on phones, other networks, or the native file picker.

Install Python Playwright and its Chromium browser, install the Beam dependencies and build the vendor bundle. Run `python benchmark.py` for the private-context series through 500 MB and `python benchmark.py --1gb` separately for the temporary full-profile run. Results append to `benchmark-rerun.md`. The test starts its own server on localhost port 8794.

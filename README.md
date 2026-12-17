# Beam

Run npm ci and npm start with Node 24. Open http://localhost:8787 and test a link in another tab. Keep both devices awake. Anyone with the link can claim the single receiver slot. Restart interrupted transfers with a fresh link.

For internet access, put a public HTTPS reverse proxy in front of 127.0.0.1:8787, preserving Host and WebSocket upgrade headers with a timeout above 60 seconds. Open the public URL before choosing the file. Use one server process because pairing state lives in memory.

Set TURN_URLS to comma-separated TURN endpoints (include TURN over TLS on port 443 for restrictive networks) and TURN_SECRET to the matching coturn shared secret before starting Node. The default uses Google STUN only. TURN relays encrypted traffic and consumes bandwidth. Before public exposure add proxy rate limits and TURN quotas. No network path is guaranteed.

The server handles connection setup. File data travels over WebRTC. Browser receive mode holds up to 64 MiB in memory with previews for common images, audio and video. Larger files require a receiving browser with showSaveFilePicker on a secure origin. Saving needs free local disk space.

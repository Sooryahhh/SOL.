# SOL Web

SOL runs as a public HTTPS website. Film rooms use a six-digit admitting code and separate host authorization. The hosted catalogue starts empty until an authorized source is configured.

## Deploy on Render

Deploy the production image on the existing sol-web-cinema Docker service. Render supplies PORT, and SOL binds to 0.0.0.0. The Dockerfile defaults to the production target. Use /health as the Render health check. The public homepage requires no website password. Hosted movie rooms check participant membership for playback, room state and chat.

## Authorized provider configuration

- SOL_CATALOG_JSON accepts an array of authorized films with id, title, browser-playable HTTPS url and optional artwork and metadata. Browsers play these directly from the media origin. The origin should enforce any entitlement needed by the content.
- MOVIEBOX_ORIGIN (alias MOVIEBOX_BASE_URL) is optional. Set SOL_PROVIDER_AUTHORIZED=1 only after verifying that the operator and upstream allow the intended hosting and relay. Set MOVIEBOX_PASSWORD for Basic authentication if needed, and SOL_STREAM_HOSTS to the exact approved HTTPS media hostnames.
- To compile the pinned Linux MovieBox Web binary with SOL, build the unified Docker target. The launcher requires authorization and MBW_PASSWORD before starting it, binds MovieBox Web to 127.0.0.1:8787, and terminates both children on shutdown or process failure. Only SOL binds the public port. The default Render Docker build skips the Rust target.
- Set TURN_URL and TURN_SECRET for a TURN service that issues time-limited credentials. STUN is enabled by default and can be overridden with STUN_URL. Live cross-network calling depends on participants' networks and relay availability.

## Health and limits

/health reports SOL process liveness. /health/streaming reports configured direct titles, provider reachability and whether the provider returned a catalogue. It never treats a catalogue response as proof of playback. HTTP status codes can indicate denial or throttling. They cannot by themselves identify a geographic or datacenter restriction.

The relay streams incrementally, forwards byte ranges and limits active requests via SOL_STREAM_LIMIT. Around 5 Mbps uses about 2.25 GB per viewer-hour, or 9 GB for two viewers watching two hours. Check Render's current workspace usage before relaying video. Free instances can sleep and lose in-memory rooms upon restart. No TURN or media provider is provisioned by default.

Run npm test with Node.js 22 or newer before publishing. After deployment, check public HTTPS and both diagnostics, then test authorized playback, HTTP 206 seeking, room join, synchronization and calls from two networks.

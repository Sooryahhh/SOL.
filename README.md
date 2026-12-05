# SOL Web

SOL is a browser-only film catalogue and private watch room. The homepage uses catalogue artwork and metadata. Watch Together creates a six-digit admission code. Room codes expire with the room.

## Deployment

The Render Blueprint creates a separate Docker web service called sol-web-cinema. Render provides HTTPS and builds from commits on the production branch. The container starts the Node service and exposes /health. Sign in with username sol and the workspace's generated SOL_ACCESS_PASSWORD. Deliver the website and shared access password privately to invited viewers. Each party has its own six-digit code.

Configure at least one authorized cloud media source:

- SOL_CATALOG_JSON accepts an array of films you have permission to stream. Include id, title, a browser-playable HTTPS url, and optional poster_url, backdrop_url, year, release_date, description, language, genre and rating. Use a media origin that enforces any required entitlement. The browser obtains the playback URL for a film in the catalogue.
- MOVIEBOX_ORIGIN is optional. Configure a verified, authorized HTTPS MovieBox Web service only if its operator and upstream permit the intended playback and relay. Set MOVIEBOX_PASSWORD if the service uses Basic authentication. Set SOL_STREAM_HOSTS to the exact HTTPS media hostnames approved for relaying. The production container has no MovieBox process or local provider default.
- Use STUN_URL to override default STUN. For relay testing, configure TURN_URL and the matching TURN_SECRET from a TURN server that supports time-limited credentials. Configure credentials in Render environment settings.

The free service may sleep, and current rooms exist in memory on a single instance. A restart creates an empty room registry. Persistent rooms would require durable state designed for playback and signaling. Render free-tier availability and egress quotas apply. Test access, poster licensing, playback, and remote calls with two distinct network connections before production use.

## Verification

Run npm.cmd test on Windows or npm test where Node.js 22+ is installed. Open /health on the deployed URL, then verify the website and test two browsers with the same room code. Check remote microphone and camera permission using HTTPS. No sample film ships in catalog.json.

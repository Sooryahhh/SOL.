# SOL Web

SOL runs as a public HTTPS website. Film rooms use a six-digit admitting code and separate host authorization. The hosted catalogue starts empty until an authorized source is configured.

## Deploy on Render

The existing sol-web-cinema service uses the free Docker plan in Singapore and follows main. To deploy the tested image without recompiling, publish the exported Linux image to a registry accessible to Render. Set SOL_RELEASE_IMAGE to its full registry reference ending in @sha256 and the registry manifest digest. For a private registry, configure its read credentials in Render. Set the existing service's Dockerfile path to ./Dockerfile.render and HTTP health check path to /ready. Apply the prepared settings to this service after approval. Render supplies PORT and SOL binds to 0.0.0.0. The production image includes the provider and defaults to SOL_EMBEDDED_PROVIDER=0.

## Authorized provider configuration

- SOL_CATALOG_JSON accepts an array of authorized films with id, title, browser-playable HTTPS url and optional artwork and metadata. Browsers play these directly from the media origin. The origin should enforce any entitlement needed by the content.
- MOVIEBOX_ORIGIN (alias MOVIEBOX_BASE_URL) is optional. Set SOL_PROVIDER_AUTHORIZED=1 only after verifying that the operator and upstream allow the intended hosting and relay. Set MOVIEBOX_PASSWORD for Basic authentication if needed, and SOL_STREAM_HOSTS to the exact approved HTTPS media hostnames.
- For embedded activation, obtain written permission covering Render hosting, the catalogue and artwork, applicable titles and territories, and the intended two-viewer playback method. Ask for the supported API or SDK, approved media hosts and a test title. MovieBox directs agreement questions to My → Settings → Feedback. Its published terms specify written permission for additional rights. [MovieBox Terms of Use](https://h5-static.aoneroom.com/spa/html/moviebox-terms-of-use.html)
- If approval expressly covers the bundled adapter, set SOL_EMBEDDED_PROVIDER=1, SOL_PROVIDER_AUTHORIZED=1, a strong MBW_PASSWORD and the approved SOL_STREAM_HOSTS on Render. MBW_PASSWORD protects the internal adapter. Any separate provider API credential requires the integration specified in the grant. If MovieBox supplies a partner API, SDK or official player instead, integrate that mechanism according to its documentation. Confirm whether the allowed player supports host-controlled seeking and synchronization.
- Tini forwards termination to the launcher. The launcher lets SOL finish active requests for up to five seconds, then stops the loopback provider. Loss of either required child ends the container with failure. Only SOL binds the public port.
- Set TURN_URL and TURN_SECRET for a TURN service that issues time-limited credentials. STUN is enabled by default and can be overridden with STUN_URL. Live cross-network calling depends on participants' networks and relay availability.

## Health and limits

Set a unique, high-entropy SOL_ADMIN_TOKEN of at least 32 characters in Render to make /admin/providers available. Keep MBW_PASSWORD and any other upstream credentials in Render's environment. The administrator can toggle only the approved providers configured at startup. Changes apply to the running instance and reset to SOL_ENABLED_PROVIDERS when Render restarts it. Set SOL_ENABLED_PROVIDERS explicitly to the desired startup list, or leave it empty to boot with all approved providers switched off. The admin page does not save the token in browser storage. It cannot start the internal service if cloud authorization or the supervised service configuration is missing.

The Video Player provider list is the intersection of the embedded adapter's advertised providers and the server-side SOL_ALLOWED_PROVIDERS list. Hosted instances default to an empty list. Enable only the provider IDs named in a verified grant: moviebox, fourkhdhub, dramachi, bdix_circleftp or bdix_dhakaflix. The pinned adapter only exposes homepage rows for MovieBox. Other enabled providers use Search. Only configure SOL_SUBTITLE_HOSTS for approved HTTPS WebVTT hosts. The pinned adapter exposes external captions for MovieBox, and SOL serves those through an admitted room.

MovieBox Web's README documents self-hosting and describes the client as MIT-licensed. Its software terms and MovieBox-TUI's MIT/Apache-2.0 licenses do not license any upstream catalogue, artwork, or film. The README warns of possible MovieBox VPS restrictions and Bangladeshi ISP requirements for the two BDIX sources. Provider discovery proves adapter support only. A provider denial, an empty title result and an unsupported format are separate outcomes. Record live cloud evidence after approval before attributing a failure to datacenter routing.

/health reports SOL process liveness. Docker and Render use /ready. Enabled provider readiness checks the authenticated /api/providers route for the MovieBox adapter, with a bounded timeout and no media lookup. A dependency failure returns HTTP 503. /health/streaming separately reports catalogue diagnostics. After approval verify an authorized title from the Render service, HTTP 206 seeking, and synchronized two-viewer playback. Record the observed upstream response before diagnosing any datacenter restriction.

The relay streams incrementally, forwards byte ranges and limits active requests via SOL_STREAM_LIMIT. Around 5 Mbps uses about 2.25 GB per viewer-hour, or 9 GB for two viewers watching two hours. Check Render's current workspace usage before relaying video. Free instances can sleep and lose in-memory rooms upon restart. No TURN or media provider is provisioned by default.

Run npm test with Node.js 22 or newer before publishing. After deployment, check public HTTPS and both diagnostics, then test authorized playback, HTTP 206 seeking, room join, synchronization and calls from two networks.

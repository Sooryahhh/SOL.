# SOL Web

SOL runs as a public HTTPS website. Film rooms use a six-digit admitting code and separate host authorization. The hosted catalogue starts empty until an authorized source is configured.

## Watch from URL

Open Watch from URL and paste a direct HTTPS MP4, WebM, compatible MOV, HLS, or link to an embeddable YouTube video, Short, or live broadcast. Use the format selector for extensionless media. Cloud files need an official direct media URL. Sharing pages are not media URLs. HLS uses the native player where supported and HLS.js otherwise. HLS.js requires the media origin to permit cross-origin playlist and segment requests. Recent links are stored locally. Direct URLs containing query parameters, including signed links, are omitted from recent history.

Play Now opens the existing theatre player in solo mode. Watch Together creates a private room, with the source available only to members and no public catalogue entry. Render checks initial DNS answers and never retrieves or proxies the supplied video. Actual playback goes directly from each browser to the content host. Redirects and HLS subrequests are handled by the browser and the host. Send room codes only to people who may receive the selected link. The host uses SOL's shared transport for synchronized YouTube playback. YouTube's own player controls, branding and ads remain available. Ads and live streams can limit synchronization. Set playback speed while watching solo to preserve a shared clock in rooms.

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

### Private OMSS playback

SOL's production launcher runs a separate, supervised OMSS-compatible approved-source service at 127.0.0.1:8789. It uses an ephemeral 256-bit bearer token shared with SOL at startup. Render exposes SOL only. The service implements the OMSS web movie lookup and health routes used by SOL. /ready checks the internal service, and /health/streaming reports its readiness and configured source count independently of playback.

For authorized media, configure SOL_OMSS_PROVIDERS (comma-separated provider IDs), SOL_OMSS_MEDIA_HOSTS (comma-separated exact CDN hostnames), and SOL_OMSS_MOVIES_JSON (a JSON object keyed by numeric TMDB movie IDs). Each value is an OMSS v1.1 web response with id, sources, subtitles, and diagnostics. Supply explicitly permitted, browser-ready, stable HTTPS MP4 or HLS links, with consistent feature-length timelines across variants, no custom headers or URL credentials, and CORS-enabled WebVTT if provided. HLS requires native browser support in this release. Select the source and quality before creating a room. One resolved source remains fixed for every participant in that room. Media bytes flow from the approved CDN directly to browsers. Monitor delivery bandwidth at the CDN. The empty production manifest enables zero titles. A small in-memory cache suffices and requires no Redis service.

### Native CinePro Core

The production image compiles CinePro Core 1.0.0 at revision 98ba005f75d2675877774f5a676b3bc1c4150c27 with npm ci and the upstream TypeScript build on Node.js 22. The two local additions are signal handlers for the upstream stop method and a deliberately empty runtime provider directory. The image includes the upstream PolyForm Noncommercial license and required notice. That software license grants no upstream media rights.

CinePro's pinned launcher discovers every module in its provider directory. The image includes zero approved modules. Upstream module inventory, all excluded from SOL and with hosted use unverified:

- Movie and TV lookups enabled by upstream: CineSu, Icefy, Popr, VixSrc, MafiaEmbed, VidRock, VidApi, VidSrc, VidNest, Videasy, Peachify, VidZee and Tulnex.
- Movie lookups with an empty TV implementation: FshareTV.
- Movie and TV module entry points disabled by upstream: 02MovieDownloader, AnyEmbed and Fmovies4U.

Every module would require separate upstream approval and review of its service dependencies before inclusion. No media, ad, authentication, token or regional controls are bypassed by SOL. SOL sends only loopback health and vetted TMDB movie lookups to CinePro and never exposes its proxy. Only direct HTTPS media on approved hosts passes the browser delivery rules.

The [pinned provider source](https://github.com/cinepro-org/core/tree/98ba005f75d2675877774f5a676b3bc1c4150c27/src/providers) shows these format paths. These are implementation capabilities, not verified browser streams.

| Provider modules | Source formats relevant to SOL | Conditions for integration |
| --- | --- | --- |
| CineSu, Icefy, VidSrc, VidZee, VixSrc | HLS | Requires approval for the upstream service and a direct HTTPS stream whose manifest, segments, and any captions are browser-accessible. |
| Peachify, Popr, VidApi, Videasy, VidNest, VidRock, Tulnex | MP4 and/or HLS; some modules also detect formats SOL does not accept | Requires upstream authorization and end-to-end validation that the specific release is direct, uses an approved host, and permits browser and Watch Party access. |
| MafiaEmbed | HLS and inferred file formats | The source implementation depends on upstream session access. SOL's direct delivery requires a supported contract that works without relaying upstream credentials. |
| FshareTV | MP4 or the returned video MIME subtype; movie lookups | Requires authorization covering the specific hosted file and direct browser delivery. |
| 02MovieDownloader, AnyEmbed, Fmovies4U | MP4 or HLS paths depending on the module | Disabled by CinePro at this revision. Approval and a supported access path would be needed before any change. |

The public streaming diagnostic checks a fixed released Malayalam title (Premalu, TMDB 1149791) through CinePro's actual movie-source route only when CinePro reports zero registered providers. This uses the existing TMDB configuration and does not contact any media source. The sanitized result is cached for five minutes. NO_SOURCES_AVAILABLE with zero providers confirms that the request reached the source lookup after metadata validation. It makes no claim about availability from any upstream media service.

For native startup, securely set TMDB_API_KEY to a valid TMDB v3 API key and set SOL_CINEPRO_ENABLED=1. The launcher fixes HOST=127.0.0.1, PORT=8789, NODE_ENV=production, CACHE_TYPE=memory, PUBLIC_URL and CORS_ORIGIN to the loopback URL, and STREMIO_ADDON=false and MCP_ENABLED=false. Until the key and opt-in are present it retains the existing private service. No additional Redis service is required. After a provider grant and module review, configure SOL_OMSS_PROVIDERS, SOL_OMSS_MEDIA_HOSTS and SOL_CINEPRO_TMDB_IDS for the approved scope. CinePro's responseId and degraded health status are supported. Degraded health confirms an answering backend with no providers, not working media. For HLS playback SOL prefers native browser support and otherwise loads the pinned hls.js browser build.

SOL reads the nine public Malayalam movie feeds published by [Nuvio Regional Catalog](https://github.com/RohithSelvaraj/Nuvio-Regional-Catalog), with data and artwork from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. SOL uses the published metadata feeds for noncommercial discovery and lists both sources in its catalogue credits. It does not copy the upstream add-on code.

The catalogue refreshes on requests after six hours. A failed collection keeps its last good data and retries on access after one minute. For explicitly authorized playback, enter the exact TMDB ID (for example, the format `tmdb:123`) as `tmdbId` on an existing SOL catalogue item, or configure `SOL_REGIONAL_PLAYBACK_MAP` as an object mapping TMDB IDs to approved adapter movie IDs. The adapter's existing authorization gates still apply, and unmapped films stay metadata-only. The Nuvio feed does not supply playback URLs.

Set a unique, high-entropy SOL_ADMIN_TOKEN of at least 32 characters in Render to make /admin/providers available. Keep MBW_PASSWORD and any other upstream credentials in Render's environment. The administrator can toggle only the approved providers configured at startup. Changes apply to the running instance and reset to SOL_ENABLED_PROVIDERS when Render restarts it. Set SOL_ENABLED_PROVIDERS explicitly to the desired startup list, or leave it empty to boot with all approved providers switched off. The admin page does not save the token in browser storage. It cannot start the internal service if cloud authorization or the supervised service configuration is missing.

The Video Player provider list is the intersection of the embedded adapter's advertised providers and the server-side SOL_ALLOWED_PROVIDERS list. Hosted instances default to an empty list. Enable only the provider IDs named in a verified grant: moviebox, fourkhdhub, dramachi, bdix_circleftp or bdix_dhakaflix. The pinned adapter only exposes homepage rows for MovieBox. Other enabled providers use Search. Only configure SOL_SUBTITLE_HOSTS for approved HTTPS WebVTT hosts. The pinned adapter exposes external captions for MovieBox, and SOL serves those through an admitted room.

MovieBox Web's README documents self-hosting and describes the client as MIT-licensed. Its software terms and MovieBox-TUI's MIT/Apache-2.0 licenses do not license any upstream catalogue, artwork, or film. The README warns of possible MovieBox VPS restrictions and Bangladeshi ISP requirements for the two BDIX sources. Provider discovery proves adapter support only. A provider denial, an empty title result and an unsupported format are separate outcomes. Record live cloud evidence after approval before attributing a failure to datacenter routing.

/health reports SOL process liveness. Docker and Render use /ready. Enabled provider readiness checks the authenticated /api/providers route for the MovieBox adapter, with a bounded timeout and no media lookup. A dependency failure returns HTTP 503. /health/streaming separately reports catalogue diagnostics. After approval verify an authorized title from the Render service, HTTP 206 seeking, and synchronized two-viewer playback. Record the observed upstream response before diagnosing any datacenter restriction.

The relay streams incrementally, forwards byte ranges and limits active requests via SOL_STREAM_LIMIT. Around 5 Mbps uses about 2.25 GB per viewer-hour, or 9 GB for two viewers watching two hours. Check Render's current workspace usage before relaying video. Free instances can sleep and lose in-memory rooms upon restart. No TURN or media provider is provisioned by default.

Run npm test with Node.js 22 or newer before publishing. After deployment, check public HTTPS and both diagnostics, then test authorized playback, HTTP 206 seeking, room join, synchronization and calls from two networks.

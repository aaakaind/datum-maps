# Map servers: decision memo

**For:** the owner of Hachure Maps · **Decision needed before:** a public commercial launch
**Short answer:** self-host search and routing now (Canada first), self-host tiles at the same
time, keep the public servers only for development. Kit: [deploy/](../deploy/README.md).

## Where we are

The app calls three free community services (index.html `CONFIG`, Android `Config.kt`):

| Service | Used for | What its operators say |
|---|---|---|
| OpenFreeMap (`tiles.openfreemap.org`) | map tiles, label fonts | Free, "no limits on the number of map views or requests", donation-funded, no guarantees (OpenFreeMap README). Allowed, but a single volunteer-run dependency with no SLA. |
| Photon demo (`photon.komoot.io`) | search, tap-to-address | "okay to also use this server in projects where you have very occasional searches ... For anything else, please set up your own instance" and "no guarantees for availability" (Photon README). **A commercial app's load is not allowed.** |
| FOSSGIS Valhalla (`valhalla1.openstreetmap.de`) | routes, reachable areas, multi-stop order | A community demo server run by the FOSSGIS association; heavy or commercial use is not what it is for. *Terms (German): https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ (not re-read for this memo; the sandbox could not reach it).* |

Since this change, the addresses live in one optional file, `config.js` at the site root
(and bundled in the Android app). Empty, it changes nothing; filled in, the web app, the
Android app and Android Auto all switch. A browser test (`tests/e2e/servers.e2e.js`) and a
JVM test (`ServerOverridesTest.kt`) cover it.

## Options

| | 1. Stay on public servers | 2. Self-host (this kit) | 3. Paid providers |
|---|---|---|---|
| What | No change | Tiles, fonts, Photon, Valhalla on our own server(s) behind Caddy | MapTiler, Stadia Maps or Geoapify for some or all services |
| Monthly cost | €0 | Canada: about €65-80 (Hetzner) to US$590 (AWS); planet: about €110-140 to US$1,280. *Estimates*, see [deploy/README.md](../deploy/README.md#monthly-cost-estimates) | Usage-based; see below |
| Allowed for a commercial launch | No (search, routing) | Yes | Yes, on a commercial plan |
| Privacy promise ("no analytics", requests named in About) | Third parties see IPs and queries | Best: we see requests and keep no logs | A vendor sees IPs and queries; must be named in About and the privacy policy |
| Code changes | None | None (`config.js` only) | Tiles: none with MapTiler/Stadia (OpenMapTiles schema, key in the URL). Routing: Stadia's API is Valhalla-based, so likely small. Search: **none of the three speaks Photon's API**: an adapter is needed. API keys are visible in a web app: use each vendor's allowed-origin restrictions. |
| Effort to run | None | A few hours a month; weekly data refresh is scripted | Low |

Indicative public pricing (from memory at the time of writing, **not verified; check the
pages**): MapTiler Cloud, https://www.maptiler.com/cloud/pricing/ (a free non-commercial tier;
paid plans from about US$25/month, "Unlimited" around US$295/month). Stadia Maps,
https://stadiamaps.com/pricing/ (free for non-commercial; Starter about US$20, Standard about
US$80, Professional about US$250 a month, with credit allowances shared by tiles, geocoding and
routing). Geoapify, https://www.geoapify.com/pricing/ (3,000 free credits a day; paid plans
from roughly €50-60/month by daily credits). All three charge for overages; routing matrices
and isochrones cost more credits than single routes.

## Recommendation

1. **Now:** stand up setup A (Canada, one dedicated server, Hetzner or a Canadian host) with
   this kit; point `config.js` at it for the website and the next Android release. Use a domain
   you own (for example `maps-api.<company domain>`), so servers can move later without an
   app update.
2. **Before marketing outside Canada:** move to setup B (planet) or add regions; add a second
   server or a paid provider as fallback for search and routing.
3. **Keep** the public servers only for development and tests (the default when `config.js` is
   empty). Consider sponsoring OpenFreeMap, whose weekly planet builds the kit uses.

## Risks

- **Single server:** hardware failure or a bad weekly update means no search or routes
  (offline areas still work). Mitigate with a second server or a paid fallback.
- **Android lag:** the APK carries `config.js`; users on an old version keep the old
  addresses until they update. Choose the final domain before the first release that uses it.
- **Unverified inputs:** the Photon country-database file name and the OpenFreeMap font archive
  layout must be confirmed on first run (deploy/README.md, "What was and was not checked").
- **Upstream changes:** OpenFreeMap keeps only recent weekly builds and warns self-hosters it
  does not promise painless updates; the kit pins every image version for that reason.
- **Abuse:** a public API attracts scrapers. Rate limits are on by default; watch the metrics.
- **Cost surprises** apply to the cloud setups (egress); a CDN in front of tiles limits them.

## Must be true before a public launch

- **ODbL (OpenStreetMap data):** "© OpenStreetMap contributors" with a link to
  https://www.openstreetmap.org/copyright visible on the map (present today). The map, search
  and routes are Produced Works; if we ever distribute a modified *database* (for example our
  own extracts or packs built from OSM), it must stay under ODbL and we must offer the
  database or the changes. Offline region packs built from Overture also carry their licences.
- **OpenMapTiles schema:** "© OpenMapTiles" attribution is required by its licence (OpenFreeMap
  README, "Attribution"); keep it. "OpenFreeMap" attribution is optional when self-hosting
  their files, but courteous.
- **Attribution and privacy text match reality:** the About dialog's "Where your requests go"
  names the operator automatically once `config.js` is filled in, but the fixed sentences and
  the map attribution line ("Routing Valhalla by FOSSGIS", "Search Photon") and the README's
  request table must be edited to name our servers, and the privacy policy must name the
  hosting provider (and any CDN or paid vendor) as a processor of IP addresses.
- **No request logs** with search text or coordinates (the kit configures none); document the
  retention of anything that is kept (metrics only).
- **Monitoring and an on-call owner** for the weekly refresh and alerts.
- **Store listings and terms** say which regions are covered if launching with Canada only.

# Hachure Maps · self-hosted map servers

This folder runs everything Hachure needs from the network on servers you control: map tiles and
label fonts, search (Photon), and routing, reachable areas and travel-time matrices (Valhalla),
behind one HTTPS host with CORS, caching headers and per-IP rate limits (Caddy).

Nothing here has been deployed. It is a kit: read [docs/SERVERS.md](../docs/SERVERS.md) for the
decision (self-host, paid provider, or stay on the public servers for testing), then follow the
steps below. Figures marked *estimate* are this kit's guesses, not measurements; everything else
cites its source.

## What runs

| Service | Image | Data | Public path |
|---|---|---|---|
| Caddy 2.11 + [caddy-ratelimit](https://github.com/mholt/caddy-ratelimit) | built from `caddy/Dockerfile` | certificates | `https://DOMAIN/` |
| Vector tiles: [go-pmtiles](https://github.com/protomaps/go-pmtiles) `serve` | `ghcr.io/protomaps/go-pmtiles:v1.31.2` | `data/tiles/planet.pmtiles` | `/tiles/planet.json`, `/tiles/planet/{z}/{x}/{y}.mvt` |
| Label fonts | served by Caddy | `data/fonts/` | `/fonts/{fontstack}/{range}.pbf` |
| Search: [Photon](https://github.com/komoot/photon) 1.3.0 | built from `photon/Dockerfile` (release jar) | `data/photon/photon_data` | `/search/api`, `/search/reverse` |
| Routing: [Valhalla](https://github.com/valhalla/valhalla) 3.9.3 | `ghcr.io/valhalla/valhalla-scripted:3.9.3` | `data/valhalla/` | `/valhalla/route`, `/valhalla/isochrone`, `/valhalla/sources_to_targets` |

Only those paths are reachable; every other path (Photon's update API, Valhalla's other
actions, the services' admin ports) answers 404 or is not published.

### Why these choices

- **Valhalla image.** The Docker image moved into the Valhalla project itself:
  `ghcr.io/valhalla/valhalla-scripted` is built from `docker/Dockerfile-scripted` in
  valhalla/valhalla, whose header says it is "based on previous work in
  https://github.com/nilsnolde/docker-valhalla" (the old gis-ops image). Use the official one.
  Tags follow Valhalla's git tags; 3.9.3 is the newest release tag at the time of writing.
- **Photon.** komoot publishes release jars (`photon-<version>.jar`, Java 21+) and no Docker
  image, so `photon/Dockerfile` wraps the jar. The database is GraphHopper's weekly prebuilt
  export (Photon README, "Setting photon up with the release binaries and extracts").
- **Tiles: OpenFreeMap's weekly PMTiles planet, served by go-pmtiles from local disk.**
  Hachure's map style reads the **OpenMapTiles schema** (layers such as `transportation`,
  `poi`, `place`), which is what OpenFreeMap serves today. OpenFreeMap publishes each weekly
  planet build as `https://btrfs.openfreemap.com/areas/planet/<version>/tiles.pmtiles`
  (OpenFreeMap README, "Full planet downloads"), so the self-hosted map looks exactly like the
  current one, with no tile build of our own. Compared with the alternatives:

  | Option | Verdict |
  |---|---|
  | Self-host OpenFreeMap's own stack (Btrfs images + nginx) | Fastest serving, but it is Docker-free by design, needs root to mount disk images, and wants 200-400 GB for a planet (OpenFreeMap `docs/self_hosting.md`). More moving parts for us. |
  | Protomaps basemap PMTiles | **Different schema** (Protomaps layers, not OpenMapTiles): Hachure's style and its offline area builder would have to be rewritten. Rejected. |
  | PMTiles on object storage (R2/S3) + CDN | Cheap and serverless, but the browser would need the PMTiles JS library or a Worker to turn range requests into z/x/y; OpenFreeMap's author reports poor range-request latency on 90 GB files on R2 and surprise egress bills on AWS (OpenFreeMap README, "What about PMTiles and using the Cloud?"). Possible later: `pmtiles serve --bucket=...` serves the same URLs from a bucket. |
  | **go-pmtiles on the same server, local NVMe** (chosen) | One file, one small container, z/x/y URLs and a TileJSON the app already understands, a CDN can sit in front for caching. A region is a `pmtiles extract --bbox` of the planet file. |

  To build your own tiles instead (custom layers, fresher data), [Planetiler](https://github.com/onthegomap/planetiler)'s
  default profile is OpenMapTiles and writes `.pmtiles` directly; drop the output in
  `data/tiles/planet.pmtiles`.

## Hardware

Sources: Photon README (2026); Valhalla docs, `docs/contributing/architecture/mjolnir/index.md`;
Planetiler README and PLANET.md; OpenFreeMap `docs/self_hosting.md`.

| Service | Canada | Whole planet | Source |
|---|---|---|---|
| Tiles (serve) | disk 15-30 GB *estimate* (run `pmtiles extract ... --dry-run` to see the real size); RAM 1-2 GB | disk about 81 GB (Planetiler's OpenMapTiles planet, March 2026: "81GB pmtiles"); RAM 2-4 GB plus page cache | Planetiler README runtime table |
| Tiles (build, only if you build your own) | minutes | RAM at least 0.5x the `.osm.pbf` (planet pbf 92 GB in March 2026), disk 10x the pbf; 42 min on 64 CPU/128 GB, 3 h 35 min on 8 CPU/16 GB (2024) | Planetiler PLANET.md and README |
| Photon | disk 3-8 GB, RAM 4-8 GB *estimate* | "about 95GB disk space (as of 2026, grows by about 10% a year)", "At least 64GB RAM are recommended", SSD/NVMe strongly recommended | Photon README |
| Valhalla (build) | 30-90 min on 4-8 cores, RAM 8-16 GB, disk 25 GB *estimate* | "quad-cores ... 16 gigs of RAM utilizing a SSD ... around 15 hours" (with admins and time zones, no elevation) | Valhalla mjolnir docs |
| Valhalla (serve) | RAM 4-8 GB, disk 10-15 GB *estimate* | RAM 16-32 GB, disk 250-400 GB for pbf, graph and a second graph during the weekly swap *estimate* | — |
| Caddy | under 0.5 GB RAM | under 1 GB RAM | — |

Weekly updates (below) keep a second copy of each dataset while the new one is built, so plan
disk for about twice the totals above.

## Monthly cost (estimates)

**All prices here are estimates from public list prices as remembered at the time of writing,
not quotes; they were not checked against the providers' pages from this sandbox.** Check
https://www.hetzner.com/dedicated-rootserver, https://aws.amazon.com/ec2/pricing/on-demand/ and
https://cloud.google.com/compute/vm-instance-pricing before deciding. Excludes tax, a CDN, and
staff time (budget a few hours a month for updates and alerts).

| Setup | Hetzner dedicated (Germany/Finland) | AWS `ca-central-1` (Montréal), on-demand |
|---|---|---|
| **A. Canada**: 8 cores, 64 GB RAM, 2x 1 TB NVMe | AX52-class: about **€65-80/month**, traffic included (1 Gbit/s, no metering) | r7i.2xlarge (8 vCPU, 64 GB) about US$450 + 500 GB gp3 about US$45 + egress US$0.09/GB (1 TB about US$90): about **US$590/month** |
| **B. Planet**: 16 cores, 128 GB RAM, 2x 2 TB NVMe | AX102-class: about **€110-140/month**, traffic included | r7i.4xlarge (16 vCPU, 128 GB) about US$880 + 1.5 TB gp3 about US$130 + egress (3 TB about US$270): about **US$1,280/month** |

Notes on the estimates:
- A 1-year AWS Savings Plan cuts compute by roughly 30-40%; Google Cloud `northamerica-northeast1`
  (n2-highmem-8 / n2-highmem-16) lands in the same range as AWS.
- Egress dominates cloud bills as use grows: tiles are most of the bytes. *Estimate*: 2-5 MB of
  tiles per map session, so 1 million sessions a month is 2-5 TB. Hetzner does not meter it; on
  AWS a CDN in front (cached tiles) is the main saving.
- Latency: Hetzner's dedicated servers are in Europe (about 90-110 ms from eastern Canada).
  For Canadian users, a Canadian host (for example OVHcloud's Beauharnois, Québec data centre,
  similar specs in roughly the CA$150-300/month range, *estimate*) or a CDN in front of tiles
  narrows the gap; search and routing are one request each, so 100 ms matters less there.
- Run two servers (or one plus a paid fallback, see docs/SERVERS.md) before calling it
  production: a single box has no redundancy during hardware failure or the weekly swap.

## Step by step: Canada (launch region)

1. **A server.** Ubuntu 24.04 LTS with Docker Engine and the compose plugin; 8 cores, 64 GB RAM,
   1 TB NVMe is comfortable (setup A in the cost table above). Open ports 22,
   80 and 443 only.
2. **DNS.** Point an A (and AAAA) record such as `maps-api.example.com` at the server. Use a
   name you will keep: the Android app ships the address inside the APK (step 8).
3. **Get the kit.**
   ```sh
   git clone https://github.com/aaakaind/datum-maps /opt/datum && cd /opt/datum/deploy
   cp .env.example .env && nano .env    # DOMAIN, ACME_EMAIL; the Canada block is the default
   ```
4. **Search database.** Open https://download1.graphhopper.com/public/, find the Canada
   Photon database for format 1.0 (or the closest country export) and put its URL in
   `PHOTON_DB_URL`. Leave it empty to use the planet database (95 GB, 64 GB RAM).
   *The exact country file name could not be checked while writing this kit; copy it from the index.*
5. **Fetch data** (tiles cut from the newest weekly planet, fonts, search database):
   ```sh
   ./scripts/fetch-data.sh
   ```
6. **Start.** The first start downloads the Canada extract from Geofabrik and builds the routing
   graph before Valhalla answers (`docker compose logs -f valhalla`).
   ```sh
   docker compose up -d --build
   ./scripts/check.sh          # tiles, fonts, search, reverse, route, isochrone, matrix, CORS
   ```
7. **Point the website at it.** In the repository root, edit `config.js`:
   ```js
   window.DATUM_CONFIG = {
     tiles:     'https://maps-api.example.com/tiles/planet.json',
     glyphs:    'https://maps-api.example.com/fonts/{fontstack}/{range}.pbf',
     search:    'https://maps-api.example.com/search',
     route:     'https://maps-api.example.com/valhalla/route',
     isochrone: 'https://maps-api.example.com/valhalla/isochrone',
     matrix:    'https://maps-api.example.com/valhalla/sources_to_targets',
     operator:  'AK Industries',
   };
   ```
   Deploy the site as usual. Nothing else changes: index.html keeps the public defaults and
   copies over only these fields (https only). About › Where your requests go then says which
   servers this copy uses and who runs them. `tests/e2e/servers.e2e.js` checks all of this.
8. **Android.** The app bundles the site, `config.js` included (`SITE` list in
   `android/app/build.gradle.kts`); its native search, routing and Android Auto map read the
   same file (`ServerOverrides.kt`). Build and release a new version after changing `config.js`.
9. **Outside Canada** search, tiles and routes stop at the border of the extract. Say so in the
   store listing, or go to the planet.

## Step by step: whole planet

Same steps, with the planet block in `.env` (`REGION=planet`, empty `TILES_BBOX` and
`PHOTON_DB_URL`, `VALHALLA_PBF_URL=https://planet.openstreetmap.org/pbf/planet-latest.osm.pbf`
or a [mirror](https://wiki.openstreetmap.org/wiki/Planet.osm), `PHOTON_HEAP=32g`,
`VALHALLA_THREADS=16`) and a bigger machine: 16+ cores, 128 GB RAM, 2x 2 TB NVMe. Expect the
first routing graph build to take most of a day (Valhalla docs: about 15 hours on 4 cores).
You can split the services over two machines (Valhalla on one, tiles + Photon on the other) by
running this compose file on both with unused services removed and pointing Caddy's upstreams
at the other host over a private network.

## Weekly OpenStreetMap refresh

```sh
# crontab -e   (Monday 03:17 server time)
17 3 * * 1  cd /opt/datum/deploy && ./scripts/update.sh >> data/update.log 2>&1
```

`scripts/update.sh` fetches the newest tile build and search database (swapped in whole, a few
seconds of restart), then builds a fresh routing graph into `data/valhalla-next` while the live
graph keeps serving, swaps it in and runs `check.sh`. OpenFreeMap keeps the last 4 weekly runs
(OpenFreeMap README), so pin `OFM_VERSION` if you need to stay on one. Photon must be restarted
on a new database and never unpacked over the live one (Photon README); the script swaps folders.

## Monitoring

- `scripts/check.sh` exits non-zero when any endpoint fails; run it every 5 minutes from cron
  on another machine (`BASE=https://maps-api.example.com ./scripts/check.sh`), or copy its
  requests into an uptime monitor.
- Prometheus metrics: Caddy on `127.0.0.1:9180/metrics` (requests, status codes, latency,
  rate-limit hits); go-pmtiles on `tiles:9091/metrics` inside the compose network. Photon can
  expose `/metrics` with its `-metrics-enable` option (Photon `docs/usage.md`; check the exact
  syntax for your version and add it to `PHOTON_ARGS`).
- Alert on: disk above 80% (the weekly swap needs room), `update.log` errors, certificate
  renewal failures in `docker compose logs caddy`, Valhalla `/status` failing.
- **No access logs** are configured: search text and route points are personal data, and the
  app promises none are kept. Metrics are counts only.

## Rate limits and caching

Per client IP, per minute (edit in `.env`): tiles 1500, fonts 600, search 120, routing 60, of
which isochrones and matrices 20. These are *estimates* for one person panning a map quickly or
typing a search; tune them from the 429 counts in the metrics. Behind a CDN, set
`TRUSTED_PROXIES` to the CDN's ranges so limits apply to visitors rather than the CDN.

Caching headers: tiles 1 day plus a week stale-while-revalidate, TileJSON 1 hour, fonts 1 week
immutable, search `private, max-age=300` (browser only), routing `no-store`. A CDN in front
(Cloudflare, Bunny, CloudFront) can then cache tiles and fonts; keep search and routing
uncached at the edge.

## What was and was not checked

Checked while writing: `docker compose config` with `.env.example`; the Caddyfile with
`caddy validate` and `caddy fmt` on Caddy 2.11.9 built with caddy-ratelimit, then run against
mock upstreams: CORS allowed and refused origins, preflights, path allow-lists, 404s, cache
headers, fonts, a 429 with Retry-After, the metrics endpoint, and `scripts/check.sh` against
it. Shell scripts pass `bash -n`.

Not run: no images were pulled or built (no Docker daemon in the build sandbox), no data was
downloaded (OpenFreeMap's and GraphHopper's download hosts were not reachable from it), so the
Photon and Valhalla containers, `fetch-data.sh` and `update.sh` have not been executed. The
Photon country database file name, the OpenFreeMap font archive layout (checked by
`fetch-data.sh` at run time) and the `ghcr.io` tags should be confirmed on first run.

# Hachure Maps

A free, open map of the world. Search places, get walking, cycling and driving
directions with turn-by-turn navigation, and keep **any part of the world** on your
device to use with no connection. No account, no ads, no analytics.

`DTM-04 · v0.4 · build 2026-11-20` — an AI² Lab project by AKA IND Technologies Inc.

![Hachure: Louvre to Eiffel Tower walking route](docs/screenshots/paris-route.png)

| Globe | Region pack on a phone | 3D buildings |
|---|---|---|
| ![Opening globe](docs/screenshots/globe.png) | ![Ottawa region pack routing on-device](docs/screenshots/ottawa-phone.png) | ![Midtown Manhattan in 3D](docs/screenshots/nyc-3d.png) |

![Turn-by-turn navigation preview](docs/screenshots/navigation.png)

| Open World | Night Run | 8-Bit | Atlas Quest | Tactical HUD |
|---|---|---|---|---|
| ![Open World map style](docs/screenshots/mapstyle-open-world.png) | ![Night Run map style](docs/screenshots/mapstyle-night-run.png) | ![8-Bit map style](docs/screenshots/mapstyle-8-bit.png) | ![Atlas Quest map style](docs/screenshots/mapstyle-atlas-quest.png) | ![Tactical HUD map style](docs/screenshots/mapstyle-tactical-hud.png) |

## What works in v0.4

| Feature | How it works | Where the request goes |
|---|---|---|
| World map (globe at low zoom, 3D buildings) | OpenMapTiles vector tiles rendered with MapLibre GL JS 5.24.0 | OpenFreeMap, or the device for downloaded areas |
| Offline areas, anywhere on Earth | The Offline tab lists 242 countries and territories, 4,535 states and provinces and 7,324 cities, and can also download whatever is on screen. Tiles go into IndexedDB and are served back to the map through a `datum://` protocol, stored copy first | OpenFreeMap, once, at download |
| On-device directions (walk, bike, drive) | A road graph is built **in the browser** from the downloaded tiles, then searched with an edge-based A* with turn and junction costs, alternatives and avoid options (`js/graph.js`, `js/router.js`) | Nothing sent |
| On-device search | Places, streets, parks and water names collected from the same tiles (`js/search.js`) | Nothing sent |
| Turn-by-turn navigation | Follows your position along the route, speaks each turn, re-routes when you leave the route; "Preview drive" plays a route back without GPS (`js/nav.js`) | Position stays in the page |
| Emergency (SOS), opened from Settings | Your coordinates in large type, the country's emergency number (its call button is locked against pocket dials: shake the phone, or press and hold the button for 1.5 s, to unlock it; it locks again when you leave SOS), and the nearest hospitals, clinics, pharmacies, police, fire stations, shelters and fuel with one-tap directions. Inside a downloaded area it all works with no connection; elsewhere it asks Photon | Nothing sent inside a downloaded area. "Share position" uses the phone's own share sheet or SMS |
| Open in Google Maps / Apple Maps | Links on every place card and route hand the place or trip to another maps app | Opens that app; it needs its own connection |
| Typical traffic | A time-of-day and day-of-week congestion model by road type (`js/traffic.js`), applied to on-device driving times and to Valhalla driving routes. A model, not a feed | Nothing sent |
| Best time to leave | For a driving route with typical traffic, a chart of the predicted trip time for departures every 15 minutes over three hours; tap a bar to plan for that time | Nothing sent |
| Live traffic (optional) | With your own TomTom key: traffic-aware driving routes and a flow and incident overlay | TomTom, only once a key is saved |
| Search anywhere | Photon geocoder, biased to the map centre; falls back to downloaded areas and the city catalog when offline | Photon (komoot public server) |
| Type-ahead in address fields | In Find, From, To and stop fields the rest of the word being typed shows greyed (Tab, → or a tap takes it, and after a space it offers the next word, such as the street type or the city), up to three whole words or street names sit above the suggestions as chips, and a few places pop up under the field (↑↓ and Enter on a keyboard). Words come from the suggestions on screen, saved and recent places, the region pack and places seen this session (`js/predict.js`). Enter only takes a suggestion that fits what was typed; otherwise it searches the text first | Nothing extra: the words come from searches Hachure already makes |
| Settings | Gear button (or Settings in the footer): theme (follow the device, light or dark), kilometres or miles (screen and voice), world view (3D globe by default, or the flat Equal Earth map), 3D buildings and terrain on start, type-ahead switches, default travel mode and what to avoid, spoken directions, keeping the screen on, the pop-out window, Android Auto setup, and your data: remember or clear recent searches, saved places and trip history | Nothing: settings stay in the browser (`datum.settings`) |
| Map styles | Six looks for the map (the app around it keeps its own theme): **Classic** paper and ink (follows light and dark), and five original looks after game genres: **Open World** (sunny city, bold white roads), **Night Run** (neon streets with a glow), **8-Bit** (flat retro colours, square line ends), **Atlas Quest** (fantasy parchment, dashed paths) and **Tactical HUD** (vector lines on a dark grid). Routes keep a contrast of at least 3:1 against the land in every style. Pick one from the layers button (phones) or Settings › Map; the choice is kept | Nothing extra: the same OpenFreeMap tiles and Noto Sans glyphs |
| Phones near me, no signal (Android app, in SOS) | Phones within about 50–100 m share a name, an OK / Need help / SOS status and their position over a Bluetooth Low Energy beacon, with no network, pairing, account or Google services. Others show on the map and in a list with distance; tap one for directions. Off by default; turns itself off after an hour; a new random id each time | Nothing goes over the internet. The beacon is public by design: any Hachure phone in range can read it while it is on |
| Satellite photos | Cloud-free Sentinel-2 photos of the whole world under the roads and names (map button or Settings › Map; about 10 m per pixel). Kept on with the setting and in shared links (`layers=satellite`) | Satellite tiles are fetched from EOX (tiles.maps.eox.at) while the layer is on |
| Sync across devices (Settings › Account) | Home, Work, saved places, your parking spot and trips, merged between your phone, computer and car. A 26-character sync key is the account (no email or password); link a device by typing it or opening the share link. Removals and later changes win; nothing is lost when two devices change things at once | Only an AES-256-GCM sealed copy goes to `/api/sync` (a Vercel Function with a private Blob store). The server sees an id, a revision and ciphertext. Off by default |
| Road reports (Waze-style) | Drivers report police, crashes, hazards, traffic jams, construction and road closures with one tap (the Report button in the drive screen). Everyone nearby sees them as symbols on the map; tap one for its age, distance and **Still there** / **Not there**. During navigation a report on the route within about 1 km is spoken once ("Police reported ahead in 600 metres"). Each type has a lifetime (police 1 h, jam 45 min, hazard 2 h, crash 3 h, construction and closures 3 days); "still there" extends it, enough "not there" removes it. No free text. Settings › Directions › Road reports turns it off | `/api/reports` (a Vercel Function with the private Blob store sync uses): the map squares in view or along the route, about every 2 minutes while the app is open. Sending a report or vote adds its type, position, heading and a random per-install id. On by default; off sends nothing |
| Pop-out during a trip (Android app) | Leave the app while navigating and the next turn stays on screen in a small picture-in-picture window; the app also follows the phone's dark mode live, without restarting a trip | Nothing |
| Directions anywhere | Valhalla routing with turn-by-turn steps and alternatives, when the trip is not inside one downloaded area | Valhalla on the FOSSGIS public server |
| World view in the Equal Earth projection | Zoomed out, the world is drawn with d3-geo in Equal Earth, the area-true projection the UN General Assembly backed on 4 September 2026 | Hachure's own site (`data/world.json`) |
| When a service is slow or down | Every request to an outside service has a time limit (10–25 s). Search, directions and reachable areas then say which service did not answer and offer **Try again**; downloaded areas keep working. If the map library itself does not download, a card says so with **Try again** and **Hide**, and search, directions and offline areas still work | Nothing extra |
| Diagnostics for a bug report | Settings › Your data › Diagnostics counts the problems noted since the page opened (failed downloads, errors, services that did not answer) and **Copy** puts a short report on the clipboard: browser, screen, map state and those problems. Kept in this tab only | Nothing: it is only sent if you paste it somewhere |
| Installable, starts offline | Web app manifest and a service worker that keeps the app shell | Hachure's own site |
| Shareable links | The address bar holds the view, the open place, a route (with stops, mode and avoid options) or a search; **Share** copies it or opens the phone's share sheet. See [Link format](#link-format) | Nowhere, unless you send the link |
| Map point menu (right-click, or long-press on touch) | What's here, directions from or to here, add as a stop, reachable from here, measure, share, copy coordinates | Photon to name the point, or the device inside a downloaded area |
| Multi-stop routes (up to 5 stops) | Each leg goes through the same chain as any route (live traffic, on-device, Valhalla) and the legs are joined; navigation announces each stop and a reroute skips stops already reached | As for each leg |
| Best stop order | With 2 or more stops, measures the travel time between every pair of points and tries every order of the stops between a fixed start and destination (`js/optimize.js`) | Nothing sent inside one downloaded area; otherwise one Valhalla `sources_to_targets` request; straight lines with no connection |
| Public transit directions | A **Transit** mode next to Walk, Bike and Drive: up to five trips with leave and arrive times, line badges in each line's colour, platforms, transfers, walking, live delays where the operator shares them, and a later departure under **Leave**. Each leg is drawn on the map on its own (rides in the line colour, walks dotted). Planned from a MOTIS 2 server (`js/transit.js`); one origin and destination, no stops | Transitous (`api.transitous.org`), only when Transit is chosen; `CONFIG.transit` points it at a self-hosted MOTIS or turns the mode off |
| Place details: hours, phone, website, access | On a place card for an OpenStreetMap place found by search: **Open now · Closes 18:00** (or when it opens next) in the device's time, this week's hours, phone, website, wheelchair access, cuisine and **Edit on OpenStreetMap**. Opening hours are read on the device (`js/hours.js`: days, ranges, lists, overnight and week-wrapping times, `24/7`, `off`; public holidays left out with a note; anything else is shown as written). Map dots that are not OpenStreetMap objects in the tiles get no lookup | Overpass API (`overpass-api.de`): one read of that object's tags per place, kept in memory for the session |
| Speed limits and lane arrows in driving navigation | On a Valhalla driving route the posted limit of the road you are on shows as a round sign beside your speed, turning red when you are more than 5 km/h (3 mph) over; lane arrows show in the next-turn banner where OpenStreetMap maps turn lanes (`js/drive.js`). Follows the km / miles setting. Routes computed on the device (and TomTom routes) carry neither, and the Directions panel says so | Valhalla on the FOSSGIS server: lanes come with the route (`turn_lanes`); limits from one `trace_attributes` request when navigation starts |
| Reachable from here | Valhalla isochrones: 5/10/15 min on foot, 10/20/30 min by bike or car, honouring the avoid options | Valhalla (`/isochrone`); needs a connection |
| Measure distance | Great-circle distance along points you tap, with undo | Nothing sent |
| Phone layout | Full-screen map with a bottom navigation bar (Explore, Go, Saved, Offline) and a bottom sheet you drag between three heights; extra map tools fold behind one layers button. In the Android app, Back closes what is on top before leaving | Nothing sent |
| Saved lists and notes | Saved places sort into lists (Favourites, Want to go, and your own), each with a note; the Saved tab searches names and notes. Lists sync with the rest when sync is on | Nothing sent |
| Ideas and problems | Request a feature, report a problem or fix the map from the Saved tab: opens a prefilled issue on the public GitHub tracker, or copies the text | GitHub, only when you press Post |
| Saved places and recent searches | `localStorage` in this browser; listed on the search home and offered as quick picks in directions | Nothing sent |
| Trip history | The last 30 routes you planned, in `localStorage`; listed on the empty Directions tab, tap one to plan it again. After real navigation (not Preview drive) it also keeps how long the trip took against the estimate | Nothing sent |
| Terrain | Hillshade and 3D relief from Terrain Tiles (Terrarium encoding) | AWS Open Data (`elevation-tiles-prod`) |
| Region packs: Ottawa–Gatineau, Toronto, Montréal, Vancouver, New York (Manhattan), London, Paris (3.5–9.4 MB each) | City-centre places with phone and web details from Overture, street names and roads, routed by the same on-device router. Any number can be on the device at once (Offline tab); the Search tab offers the one nearest the map. The Android app carries Ottawa–Gatineau inside it and downloads the others from the website | Nothing sent after download |

## Run it

It is a static site: `index.html`, the `js/` engine, `data/`, `packs/` and a service
worker. `vercel.json` sets cache and security headers for Vercel; any static host works.

```sh
npm start          # python3 -m http.server 8080
npm ci             # once: the sync function's storage client and axe-core for the accessibility check
npm test           # engine tests, Node 20+
npm run test:e2e   # every browser test below, one after another; needs Playwright
node tests/e2e/plan.e2e.js   # browser test of traffic, stop order and history; needs Playwright
node tests/e2e/explore.e2e.js   # browser test of phone search, categories on the map, parking and the account; needs Playwright
node tests/e2e/predict.e2e.js   # browser test of type-ahead in the address fields; needs Playwright
node tests/e2e/settings.e2e.js  # browser test of the Settings screen; needs Playwright
node tests/e2e/sos.e2e.js       # browser test of the SOS call lock; needs Playwright
node tests/e2e/nearby.e2e.js    # browser test of Phones near me (app faked); needs Playwright
node tests/e2e/regions.e2e.js   # browser test of several region packs; needs Playwright
node tests/e2e/satellite.e2e.js # browser test of satellite photos; needs Playwright and the network
node tests/e2e/sync.e2e.js      # browser test of sync between devices; needs Playwright
node tests/e2e/reports.e2e.js   # browser test of road reports (server mocked); needs Playwright
node tests/e2e/shell.e2e.js     # browser test of the phone layout, Saved lists and Back; needs Playwright
node tests/e2e/places.e2e.js    # browser test of Home and Work; needs Playwright
node tests/e2e/mapstyle.e2e.js  # browser test of the map styles; needs Playwright and the network
node tests/e2e/transit.e2e.js   # browser test of transit trips, and of speed limits and lanes in navigation; the map part needs the network for MapLibre
node tests/e2e/details.e2e.js   # browser test of hours, contact and access on place cards
node tests/e2e/polish.e2e.js    # browser test of failures (map library, slow search, routing down), diagnostics, motion and accessibility
```

CI (`.github/workflows/ci.yml`) runs the engine tests and every browser test on each pull request and on `main`.

Offline storage, the service worker and geolocation need `https://` or `localhost`.

## Offline areas

An area is stored at one of three levels, chosen from its size:

| Level | Top zoom | Limit | What works offline |
|---|---|---|---|
| Streets | 14 | 2,500 tiles (a large city) | Map, search, and walk, bike and drive directions |
| Roads | 12 | 6,000 tiles (a region or small country) | Map to town level, driving directions on through roads |
| Map | ≤ 10 | 6,000 tiles | Map only. The largest countries and the whole world |

Measured on Ottawa (catalog entry, 38 km across): 762 tiles, 25 MB stored, graph of
347,000 road segments; download and build took 28 seconds on a fast connection, and a
10 km drive with two alternatives is found in under a second.

**How the road graph is built.** Tiles carry merged, simplified lines clipped at tile
edges, so `js/graph.js` clips each line to its tile, finds the junctions again (shared
vertices, T-junctions whose vertex was simplified away, crossings on the same layer and
bridge/tunnel state), stitches the pieces across tile borders, attaches names from the
separate `transportation_name` layer and contracts degree-2 nodes.

**How good are the routes.** Checked against Valhalla on random trips (device time ÷
Valhalla time, median): Ottawa streets level 0.96 drive, 1.01 walk, 0.95 bike; Ottawa
region at roads level 1.05 drive; Amsterdam 0.90 drive, 0.93 bike. Distances agree to
within 1% at the median.

**Known limits of on-device routing.** The tiles do not carry speed limits, turn
restrictions, roundabout tags, or access rules for one kind of vehicle (bus-only streets,
`motor_vehicle=no`), so speeds are set by road type and a route can occasionally use a
street a car may not enter. Ferries are kept for driving only where they land on roads
at both ends. Roads-level areas have no street names for minor streets.

**Size of the world.** The public tile server is donation-funded, so downloads are
capped per area rather than offering a whole continent at street level. Hosting our own
tiles (OpenFreeMap publishes the full planet) would lift that.

## Emergency use

![SOS tab with the network off](docs/screenshots/sos.png)

SOS is opened from Settings › Emergency. The point of it is that it keeps working when the network does not, so
**download the area you live or travel in before you need it** (SOS → "Download 25 km
around", or the Offline tab). Then, with no signal at all, the device still has the map,
your GPS position, the nearest emergency places and routes to them.

What it cannot do: it does not contact emergency services for you, and it does not send
your position anywhere. "Call" opens the phone dialler; "Share position" and "Text it"
hand a message to the phone's own apps, which need a mobile signal. Emergency numbers are
built in for 69 countries, each checked against a government or regulator page (`js/sos-numbers.js`, December 2026); elsewhere it shows 112, which mobile networks in most
countries connect to the local service. Places come from OpenStreetMap and can be
missing or out of date.

## Traffic

There is no free, keyless live traffic feed for the whole world, so Hachure is explicit
about what it shows:

- **Typical traffic** (default for driving): a rush-hour curve by time and
  weekday scaled by road type and by whether the road runs through a built-up area. Pick
  a departure time under Directions → Options, or tap a bar under **Best time to leave**.
  It is an estimate. The model is in `js/traffic.js`, shared by the on-device router and
  the page. Each driving route carries its *road mix* (free-flow seconds by road class and
  urban/rural, in driving order), so the page predicts the trip at other departure times
  without routing again. On-device routes know each road's class; Valhalla's public server
  returns none, so Hachure guesses the class of each manoeuvre from Valhalla's speed. Those
  times are rougher, and the panel says so. On a multi-stop route each leg is timed for
  when you reach it.
- **Live traffic**: paste a TomTom API key under Directions → Options. Driving routes
  then come from the TomTom Routing API with `traffic=true`, and the map gains flow and
  incident tiles. The key is stored in the browser's `localStorage`; restrict it to your
  domain in the TomTom dashboard. **This path was written from TomTom's documentation and
  has not been run against a real key yet.**
- The router also accepts per-road live speed ratios (`Router.live`), ready for a feed
  that is matched to the graph.

## Services and swapping them

Every external service is in the `CONFIG` block at the top of the script in
`index.html` (`tiles`, `glyphs`, `search`, `route`, `isochrone`, `terrain`, `traffic`, `transit`, `details`, `trace`).

- **OpenFreeMap** states it is free for any use, with no API keys and no limits on
  map views; attribution is required.
- **Photon** (komoot) public server: free within reasonable use; heavy use is
  throttled or banned; no availability guarantee.
- **Valhalla** on the FOSSGIS server: a community-run public instance. Read the
  FOSSGIS terms at <https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/>
  before sending real traffic.
- **Transitous** (`transit`, <https://transitous.org>): a community-run MOTIS server built from open
  GTFS feeds, run by volunteers with no availability guarantee. The apps it serves today are free and
  open-source ones (as Hachure is, AGPL); it asks API users to credit Transitous and the feed publishers
  and to keep traffic reasonable. **Check its current API policy at <https://transitous.org/api/> and
  ask the project before relying on it for a commercial product**: the page could not be fetched from
  the build machine, so this note is from the project's guidance as known when it was written. Set
  `transit.base` to a self-hosted MOTIS (open source, MIT) or `transit.enabled: false` to hide the mode.
- **Overpass API** on overpass-api.de (`details`): free for any purpose within its usage policy
  (roughly under 10,000 queries and 1 GB a day per user; <https://dev.overpass-api.de/overpass-doc/en/preface/commons.html>).
  Hachure asks for one object's tags when a place card opens and keeps the answer for the session.
  The OpenStreetMap editing API (api.openstreetmap.org) is not used: its usage policy reserves it for
  editing, not for reading data to display in another app.
- **Valhalla trace_attributes** (`trace`): the same FOSSGIS server and terms as routing; one request per
  driving navigation on a Valhalla route.
- **Terrain Tiles** on AWS Open Data (`terrain`): free to use with attribution
  (<https://github.com/tilezen/joerd/blob/master/docs/attribution.md>); only loaded while terrain is on.

OpenFreeMap, Photon, Valhalla, MOTIS and Overpass are all open source and can be self-hosted.
**Before a public launch with real traffic, point `tiles`, `search`, `route`, `transit` and `details` at our
own instances**; the public servers are not meant to carry another product's load.

To switch servers without editing `index.html`, fill in `config.js` at the site root
(`tiles`, `glyphs`, `search`, `route`, `isochrone`, `matrix`, `terrain`, `satellite`,
`operator`; https only). It loads before the main script and is empty by default, so the
public servers above stay in use until it is filled in. The Android app bundles the same file
and its native search, routing and Android Auto map read it too. A ready-to-run Docker kit for
our own tiles, fonts, Photon and Valhalla is in [`deploy/`](deploy/README.md); the options and
costs are in [docs/SERVERS.md](docs/SERVERS.md).

## Download catalog

`data/regions.json` (677 KB, 280 KB gzipped, loaded when the Offline tab opens) is built
from Natural Earth with `tools/build_regions.py`; the steps are in the file's header.
Entries follow Natural Earth's list of countries and territories; names and outlines do
not imply endorsement.

## Region packs

A pack is a quantized, delta-encoded JSON extract of Overture Maps data for one
bounding box: a routable road graph (`roads.json`), land, water and neighbourhood
names (`areas.json`) and places (`places.json`).

The list of regions is `tools/packs.json`. Build them all (or some, by id) with
`tools/build_packs.py`, which downloads the Overture extracts, runs `build_pack.py` for
each region and writes the list into `CONFIG.packs` in `index.html`:

```sh
pip install overturemaps shapely
python3 tools/build_packs.py               # every region not marked "keep"
python3 tools/build_packs.py lisbon        # one region, after adding it to tools/packs.json
```

Dense city centres set `minConf` so only the places Overture is most sure of are kept and
each pack stays under about 10 MB.

Or build one by hand with `tools/build_pack.py`:

```sh
pip install overturemaps shapely
B=-75.74,45.38,-75.65,45.445
for t in segment place water land_use land division; do
  overturemaps download --bbox=$B -f geojson --type=$t -o raw/$t.geojson
done
python3 tools/build_pack.py --bbox=$B --raw raw --out pack --release 2026-11-18.0
```

Sidewalks are mapped as unnamed footways; the builder gives each one the name of
the parallel street within 30 m (flag 256), so walking directions read
"Bank Street" instead of "footpath". On-device routing snaps endpoints to the
largest strongly connected component for each travel mode, so a route always
exists inside a pack.

Pack roads carry posted speed limits, which the router uses in place of the road-type
defaults. Turn restrictions and time-based access rules are not applied.

## World view

`data/world.json` (152 KB, 50 KB gzipped) is built from Natural Earth, which is in the
public domain, with `tools/build_world.py`:

```sh
pip install shapely
# https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
mkdir -p ne && for f in ne_50m_land ne_50m_admin_0_boundary_lines_land ne_50m_lakes ne_110m_admin_0_countries; do
  curl -sL -o ne/$f.geojson https://github.com/nvkelso/natural-earth-vector/raw/master/geojson/$f.geojson
done
python3 tools/build_world.py ne data/world.json
```

Borders are Natural Earth's de facto lines. Disputed, indefinite and line-of-control
segments are drawn dashed, and countries are not coloured individually. Two de facto
entities that OpenStreetMap does not map as countries (Somaliland, Northern Cyprus) are
left unlabelled for consistency with the rest of the map. The UN's own map images are
not used: the UN website licenses them for personal, non-commercial use only.

## Android app and Android Auto

`android/` builds Hachure for Android, package `ca.akaind.datum` (Android 8 and up).

- **On the phone** it is this web app, bundled in the APK and served to a WebView from
  `https://appassets.androidplatform.net`, a secure origin, so region packs and "locate
  me" work as in a browser. MapLibre GL JS, d3 and the fonts are bundled too
  (`tools/vendor_web.py`, checked against cdnjs's SRI hashes), so the app opens with no
  network and makes no requests to a CDN or to Google. Tiles, search and routing use the
  same servers as the web app. The build copies `index.html`, `data/` and `packs/` from
  the repository root, so the app always ships the current site.
- **In the car** it is a native Android Auto navigation app built on the Car App
  Library 1.7.0. The car screen draws Hachure's own map style (exported from the web app
  by `tools/export_car_style.py`) with MapLibre Native 13.6.1. It has search and five
  nearby categories (gas, EV charging, parking, food, coffee), read from the map tiles
  already on the phone with Photon as the fallback. Route preview offers up to three
  routes from Valhalla. Guidance is turn by turn, with spoken instructions on the
  navigation audio stream, rerouting when the car leaves the route, and arrival. Trip
  details go to the instrument cluster or head-up display where the car has one.
  "Navigate to…" from Assistant and other apps opens Hachure directly. Location comes
  from Android's own location service, with no Google Play services.

Build (JDK 17 or newer, Android SDK 36):

```sh
cd android
./gradlew testDebugUnitTest      # routing, guidance and car screen tests (Robolectric)
./gradlew assembleDebug          # app/build/outputs/apk/debug/app-debug.apk
```

Release builds are signed with the upload key named in `android/keystore.properties`
(or the file `DATUM_KEYSTORE_PROPERTIES` points to). Both that file and the key are
git-ignored and must never be committed. Then:

```sh
./gradlew assembleRelease   # APKs to sideload: one per CPU type plus a universal one
./gradlew bundleRelease     # AAB for Google Play (run on its own)
```

Most phones, a Galaxy Z Fold included, take `app-arm64-v8a-release.apk`. Enrol the app in
Play App Signing so the key in `keystore.properties` is only the upload key: Google
holds the app signing key, and a lost upload key can be reset from the Play Console.

Trying it in a car: Android Auto only lists apps installed from Google Play unless you
turn on Android Auto's developer settings (tap *Version* ten times) and enable *Unknown
sources*. On a computer, Google's Desktop Head Unit stands in for the car. Once
guidance has started, `adb shell dumpsys activity service
ca.akaind.datum/.car.DatumCarAppService AUTO_DRIVE` drives the route for you.

## iPhone

Not built yet. The phone interface is shared web code, so an iPhone version needs only a native shell; [docs/IOS.md](docs/IOS.md) lists what it must provide, the bridge contract it shares with Android, and the order of work.

## Link format

Everything after `#` is the state of the page, so any view can be bookmarked or shared:

| Key | Example | Meaning |
|---|---|---|
| `map` | `15.00/48.85840/2.29450[/bearing/pitch]` | zoom / latitude / longitude; bearing and pitch when tilted |
| `pin`, `name` | `pin=48.858400,2.294500&name=Eiffel+Tower` | open place card (no `name` for a dropped pin) |
| `reach` | `reach=walk` | show the reachable areas from that place |
| `r`, `mode`, `avoid`, `alt` | `r=LAT,LON,Label;LAT,LON,Label&mode=car&avoid=tolls&alt=1` | a route: start, stops and destination, travel mode, avoid options, chosen alternative |
| `q` | `q=coffee+ottawa` | a search |
| `layers` | `layers=terrain` | terrain relief on |

Without `map`, Hachure fits the map to the shared place or route. Inside the Android app the page
runs from `appassets.androidplatform.net`, so links shared from there do not open the public site yet.

## Attribution (required wherever the map is shown)

- Map: OpenFreeMap © OpenMapTiles. Data from © OpenStreetMap contributors (ODbL 1.0).
- Search: Photon by komoot, OpenStreetMap data.
- Routing: Valhalla, served by FOSSGIS e.V., OpenStreetMap data.
- World view: Natural Earth (public domain), drawn with d3-geo (ISC). Equal Earth projection by Šavrič, Patterson and Jenny (2018).
- Offline areas: the same OpenFreeMap tiles, © OpenStreetMap contributors (ODbL 1.0). Download catalog: Natural Earth (public domain).
- Live traffic, when a key is set: © TomTom.
- Terrain, while it is on: Terrain Tiles on AWS Open Data, made by Mapzen from SRTM, GMTED2010,
  ETOPO1 and other sources.
- Region packs: Overture Maps Foundation (Ottawa–Gatineau release 2026-09-23.1; the others 2026-11-18.0). Roads, buildings,
  land and water © OpenStreetMap contributors (ODbL 1.0). Places under
  CDLA-Permissive-2.0, including Foursquare Open Source Places (Apache-2.0) and
  AllThePlaces (CC0).

## Licences

- Code: GNU AGPL-3.0 (see `LICENSE`).
- Region pack files: a derivative database of ODbL data, available under ODbL 1.0.
- The Canada address points in Overture (source `ca/countrywide`) are tagged
  `LicenseRef-Proprietary` in the row data, while Overture's documentation lists the
  source as openly licensed. They are left out of packs until that is resolved.

## Sync server

`api/sync.mjs` is a Vercel Function; the rules are in `lib/sync-server.mjs` and the device side
(key, HKDF, AES-256-GCM, merging) in `js/sync.js`. It needs a **private** Vercel Blob store
connected to the project (Storage › Create › Blob › Private, or
`vercel blob create-store datum-sync --access private --yes`). Without one, `/api/sync`
answers 503 and the app says sync is not set up. Each sync key is one small JSON record:
`{v, w: sha256(write secret), rev, data, at}`.

## Road reports server

`api/reports.mjs` is a Vercel Function; the rules are in `lib/reports-server.mjs` (unit tests in
`tests/reports.test.js`). It uses the same **private** Blob store as sync, so once sync works,
reports work. Without a store it answers 503 and the app hides the Report button and says
"Not available on this server yet" in Settings.

```
GET  /api/reports?tiles=10/x/y,10/x/y        active reports in up to 40 zoom-10 tiles
POST /api/reports {type, lon, lat, heading?} type: police | crash | hazard | jam | construction | closure
POST /api/reports/<id>/vote {vote: "up" | "gone"}   (vercel.json rewrites it to ?id=<id>&action=vote)
GET  /api/reports?sweep=1                    daily clean-up, run by Vercel Cron (vercel.json)
```

- **Storage**: one JSON document per zoom-10 tile, `reports/t/<x>/<y>.json`, written with etags
  (a write that lost a race reads again and retries), so a client only reads the tiles it needs.
- **Lifetimes**: police 1 h, jam 45 min, hazard 2 h, crash 3 h, construction and closure 3 days.
  "Still there" sets the end to a full lifetime from now, never more than 4 h (police), 3 h (jam),
  8 h (hazard, crash) or 14 days (roadworks) after the first report. A second report of the same
  type within 150 m (and the same direction) counts as "still there". A report is removed once
  2 or more "not there" outnumber "still there"; the reporter's own "not there" removes it at once.
- **No free text.** A note field would need moderation (abuse, phone numbers, names, plates) and
  translation; type, position and direction carry what a driver needs. A `note` sent is ignored.
- **Abuse limits without tracking people**: writes carry `x-datum-install`, 32 random hex the app
  makes once (localStorage `datum.install`). The server stores only `HMAC(salt, utc-day + id)`
  (a new, unlinkable value each day) to allow 10 reports an hour and 30 a day and 60 votes an hour
  per install, and `HMAC(salt, report-id + id)` on each report so an install votes once on it.
  Per tile: 40 new reports and 240 votes an hour, 150 active reports. Positions outside
  ±180° / ±85.05° and unknown types are rejected; bodies are capped at 512 bytes. IP addresses
  are never read or stored.
- **Retention**: an ended report is dropped from every response at once and from storage at the
  next write to its tile; the daily sweep deletes ended reports, tiles with none left and rate
  records older than 2 days. Nothing else is kept.
- **Settings**: `REPORTS_SALT` (optional; without it the salt is derived from the Blob token),
  `CRON_SECRET` (optional; when set, Vercel Cron sends it and nobody else can start the sweep).

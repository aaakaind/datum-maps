# Hachure for iPhone

A thin native shell around the web app in this repository, the same way the Android app is
built. The map, search, offline areas, on-device routing, navigation, SOS and the whole phone
interface are the shared web code (`index.html`, `js/`, `data/`, `icons/`, the Ottawa region
pack), copied into the app at build time and run unchanged in a `WKWebView`. The plan is in
[`docs/IOS.md`](../docs/IOS.md); this folder is its step 1.

**Status: written, not yet compiled.** The Swift here was written without a Mac. The first
build happens in GitHub Actions (`.github/workflows/ios.yml`, simulator, unsigned). Expect that
first run to need small fixes.

## What is here

| File | What it does |
|---|---|
| `project.yml` | XcodeGen spec: one iOS 16+ app target `DATUM`, bundle id `ca.akaind.datum`, display name "Hachure", Info.plist keys (location usage text, `location` and `audio` background modes, launch colour). The `.xcodeproj` is generated from it and not committed. |
| `DATUM/DatumMapsApp.swift` | SwiftUI entry point; hosts the web view controller full screen. |
| `DATUM/WebViewController.swift` | The `WKWebView`, the `DatumApp` bridge, dark mode, the left-edge swipe for Back, links that open outside, JavaScript `alert`/`confirm`/`prompt`, trip mode. |
| `DATUM/SiteSchemeHandler.swift` | Serves the bundled site at `datum-app://app/site/index.html` with correct MIME types, and points the MapLibre, d3 and font tags at the bundled copies. |
| `DATUM/GeoBridge.swift` | `navigator.geolocation` for the page, answered by Core Location; background updates during a trip. |
| `DATUM/PlacesStore.swift` | Keeps Home, Work and saved places (from the `places` message) for CarPlay and widgets later. |
| `DATUM/Assets.xcassets` | App icon (made by `tools/make_ios_icons.py` from `icons/icon-512.png`) and the paper launch colour, light and dark. |
| `scripts/copy_web.sh` | Build phase: copies the web app and `android/app/src/main/assets/vendor` (made by `tools/vendor_web.py`) into `DATUM.app/web`. |

## Build it on a Mac

You need a Mac with Xcode 15 or later and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```sh
brew install xcodegen
cd ios
xcodegen generate          # writes DATUM.xcodeproj and DATUM/Info.plist
open DATUM.xcodeproj       # or build from the command line:
xcodebuild build -project DATUM.xcodeproj -scheme DATUM -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO
```

Run `xcodegen generate` again after pulling changes to `project.yml` or adding Swift files.
Edits to the web app need no regeneration: every build copies it afresh.

To run on a phone: in Xcode, select the DATUM target, Signing & Capabilities, choose your team
(or set `DEVELOPMENT_TEAM` in `project.yml`), plug in the iPhone and press Run. In Debug builds
the page can be inspected from Safari's Develop menu (iOS 16.4+).

If the icon changes: `python3 tools/make_ios_icons.py ios/DATUM/Assets.xcassets/AppIcon.appiconset`.

## How it fits together

- **Serving the site.** A `WKURLSchemeHandler` answers `datum-app://app/...` from
  `DATUM.app/web`. One fixed origin keeps localStorage and IndexedDB (saved places, settings,
  offline areas) in place across launches, and `fetch()` of relative files works offline.
  The page detects the app through `location.protocol === 'datum-app:'` only to fetch region
  packs that are not bundled from the website, as the Android app does.
- **Third-party files.** A scheme handler cannot intercept `https`, so `index.html` is rewritten
  as it is served to load MapLibre, d3 and the fonts from `web/vendor` (the same files and
  `vendor.json` the Android app ships, so nothing goes to a CDN or Google). The copies are
  byte-identical, so the SRI hashes in `index.html` still match.
- **Service worker.** WKWebView does not run service workers on custom schemes, and the page
  only registers `sw.js` over `https`, so none is registered. Nothing depends on it in the
  app: every file is already on the phone. The page's region-pack cache uses Cache Storage
  when WebKit offers it on this origin and falls back to plain `fetch()` otherwise; downloaded
  offline areas live in IndexedDB either way.
- **Location.** WebKit has no public delegate for web geolocation prompts (WKUIDelegate's
  iOS 15 permission methods cover only camera, microphone and motion), and left alone it would
  ask twice, for the app and again for the page's origin. So the app injects a small script at
  document start that replaces `navigator.geolocation` with calls to Core Location over the
  `DatumGeo` handler. The page sees the standard API and error codes. iOS asks once, with the
  When In Use text. Camera and microphone requests are denied; Hachure uses neither.
- **Trips.** `{trip: true}` turns on background location updates (with the blue indicator),
  keeps the screen awake and activates the audio session for spoken turns; `{trip: false}`
  turns them off. Always permission is never requested: background updates that start while
  the app is open continue with When In Use.
- **Bridge.** Exactly as `docs/IOS.md` section 2: `DatumApp` receives JSON strings (`trip`,
  `pip`, `openAuto`, `places`, `nearby`), only from Hachure's own page in the top frame. The app
  calls `datumSystemDark(bool)` at load and on appearance changes, and `datumBack()` on a swipe
  in from the left edge (nothing happens when it answers `false`).
- **Links.** Anything that is not the app's own page opens outside: Safari, the GitHub
  feedback form, Google Maps or Apple Maps, `tel:` and `sms:`. `geo:` links open in Apple Maps.

`tests/e2e/ios.e2e.js` runs the page against a fake bridge and the injected geolocation script
taken from `GeoBridge.swift`, so the web side of all this is tested on every CI run.

## Not done yet (later steps of docs/IOS.md)

- **Live Activity** for the next turn and ETA (step 2), fed by the `trip` message. The `pip`
  flag is received but has no iPhone equivalent until then.
- **Spoken turns in the background** (step 2). The page speaks with the Web Speech API inside
  the web view; whether WebKit keeps speaking with the app in the background has to be checked
  on a phone. The likely fix is to send each instruction to the app and speak it with
  `AVSpeechSynthesizer`, ducking other audio only while speaking.
- **Phones near me** over Core Bluetooth (step 3). Until then the app answers the page's
  `nearby` request with "not on iPhone yet".
- **CarPlay** (step 4), after Apple grants the CarPlay navigation entitlement. `openAuto` does
  nothing on iPhone for now; saved places are already stored for it.

## Check on a real iPhone before release

These are expected to work but could not be confirmed without a device:

- IndexedDB and localStorage persist across app restarts on the `datum-app://` origin.
- Offline areas download, survive a restart and route with the network off.
- The map renders (WebGL 2) and the bundled fonts load.
- Location: one prompt, the puck follows you, navigation keeps following with the screen locked.
- The left-edge swipe closes sheets and dialogs and does not fight the map's own pan.
- External links open in Safari, Google Maps, Apple Maps, Phone and Messages.

## What the owner needs

- **Apple Developer Program membership** for AKA IND (USD 99 a year), with the bundle id
  `ca.akaind.datum` registered.
- **A Mac with Xcode** to sign and upload builds (or a CI signing setup with a distribution
  certificate and provisioning profile stored as secrets; none is set up here).
- **A signing team** chosen in Xcode or set as `DEVELOPMENT_TEAM` in `project.yml`.
- **App Store Connect listing**: privacy labels (Hachure collects no data; location is used on the
  device), screenshots, and the export compliance answer. The app uses standard encryption
  (HTTPS, and Web Crypto for the optional end-to-end encrypted sync), which normally qualifies
  for the exemption; confirm that and then add `ITSAppUsesNonExemptEncryption` to `project.yml`.
- **Review note on background modes**: Apple checks that `location` and `audio` are used.
  `location` is used during navigation; `audio` is justified once spoken turns play in the
  background (step 2). If that is not ready for the first submission, remove `audio` from
  `UIBackgroundModes` in `project.yml` for that release.
- **App Group** `group.ca.akaind.datum`: only needed once a widget or Live Activity extension
  exists. `PlacesStore` already uses it when the entitlement is present.

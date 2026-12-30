# Bringing Hachure to iPhone

The Android app is a thin native shell around the web app in this repository
(`index.html` + `js/`), plus a native Android Auto app. That split is what makes an
iPhone version cheap: the map, search, offline areas, on-device routing, navigation, SOS
and the whole phone interface are shared web code, and only the shell is per-platform.

This page lists what the iPhone shell has to provide so the same web app runs unchanged.

**Status:** step 1 (below) is implemented in [`ios/`](../ios/README.md), pending its first CI
build (`.github/workflows/ios.yml`, simulator, unsigned). It was written without a Mac, so
nothing has been compiled or run on an iPhone yet.

## 1. The shell: WKWebView serving the bundled site

| Android (`android/app/…`) | iPhone equivalent |
|---|---|
| `web/SiteServer.kt` serves the bundled site at `https://appassets.androidplatform.net/site/` (a secure origin, so IndexedDB, the service worker and geolocation work) | `WKWebView` with a `WKURLSchemeHandler` serving the same files from the app bundle, or `loadFileURL` with read access to the bundle. Use a custom scheme such as `datum-app://` and test that IndexedDB persists across launches. |
| `MainActivity` edge-to-edge window, dark status bar following the page | `UIViewController` with the web view pinned to the safe area edges. The page already pads with `env(safe-area-inset-*)`. |
| Location permission prompt in `onGeolocationPermissionsShowPrompt` | `NSLocationWhenInUseUsageDescription` in `Info.plist`. For turn-by-turn with the screen off, also `NSLocationAlwaysAndWhenInUseUsageDescription` and the `location` background mode. |
| `car/nav/NavigationService.kt` (foreground service keeps guidance alive) | Background mode `location` + `audio` (for spoken turns), `CLLocationManager` with `allowsBackgroundLocationUpdates`. |
| Picture-in-picture during a trip | No direct equivalent for a web view; use a Live Activity (ActivityKit) showing the next turn and ETA, fed by the `trip` message below. |
| Android Auto (`car/`, native, Car App Library templates) | CarPlay (`CPTemplateApplicationScene`, `CPMapTemplate`, `CPListTemplate`), native Swift. Needs Apple's CarPlay navigation entitlement, which Apple grants on request. The routing logic in `car/nav` and `routing/` is plain Kotlin and ports line for line. |
| Phones near me (`nearby/`, Bluetooth LE beacons) | Core Bluetooth peripheral + central with the same service UUID and payload, so iPhones and Android phones see each other. |
| Back button (`OnBackPressedCallback` → `datumBack()`) | iPhone has no back button: use an edge-swipe gesture that calls `datumBack()` and does nothing when it returns `false`. |

## 2. The bridge contract (already shared)

The page finds the app under one name on both platforms:

```js
// index.html
const APP = window.DatumApp                                   // Android: WebMessageListener
  || window.webkit?.messageHandlers?.DatumApp;                // iPhone: WKScriptMessageHandler
```

So the iPhone shell registers a script message handler named `DatumApp`
(`contentController.add(handler, name: "DatumApp")`). Every message is one JSON string.

**Page → app** (`DatumApp.postMessage(json)`):

| Key | Meaning |
|---|---|
| `trip: bool, pip: bool` | A navigation trip started or ended; whether the user allows a pop-out. |
| `openAuto: true` | Open the car screen (Android Auto; on iPhone, a no-op or CarPlay hint). |
| `places: {home, work, saved[]}` | Home, Work and up to 30 saved places, each `{name, ll:[lon,lat], cat, addr, list, note}`, for the car screen. |
| `nearby: {...}` | Start or stop Phones near me (see `nearby/Nearby.kt` for the fields). |

**App → page** (call with `evaluateJavaScript`):

| Function | When |
|---|---|
| `datumSystemDark(bool)` | At load and whenever the system appearance changes. |
| `datumPip(bool)` | Entering or leaving the pop-out view. |
| `datumNearby({on, error, peers[]})` | Bluetooth state and the phones seen. |
| `datumBack()` → `true`/`false` | The user asked to go back; `true` means the page closed something. |

`HOST` in `index.html` is `'android'`, `'ios'` or `'web'`, for the rare place where the
interface needs to differ.

## 3. Order of work

1. Shell with the bundled site, location, dark mode and the bridge (a few hundred lines of Swift). The full phone interface works at this point. **Implemented in `ios/`, pending the first CI build.** Location goes through Core Location (an injected `navigator.geolocation` replacement), since WKWebView has no public geolocation prompt delegate; see `ios/README.md`.
2. Background guidance: location and audio background modes, a Live Activity for the next turn.
3. Phones near me over Core Bluetooth.
4. CarPlay, after Apple grants the entitlement.

## 4. Store requirements to plan for

- Apple developer account for AKA IND, bundle id (for example `ca.akaind.datum`), App Store Connect listing.
- Privacy labels: no data collected by Hachure; location used on device; optional sync stores only an encrypted copy.
- Apple guideline 4.2 (minimum functionality) is met because the app works offline with native location, background guidance and CarPlay, not as a wrapped website.

import CoreLocation
import Foundation

/// navigator.geolocation for the page, answered by Core Location.
///
/// WKWebView has no public delegate for web geolocation prompts (WKUIDelegate's iOS 15 permission
/// methods cover only the camera, microphone and motion sensors). Left alone, WebKit would ask
/// for location twice, once for the app and once more for the "datum-app://app" origin, and the
/// answer would not survive well across launches. So the app replaces navigator.geolocation with
/// the small script below, which forwards getCurrentPosition / watchPosition / clearWatch to this
/// class over the "DatumGeo" message handler. The page's own code is unchanged: it sees the
/// standard API, standard Position objects and standard error codes (1 denied, 2 unavailable,
/// 3 timeout).
///
/// During a trip (DatumApp message {trip: true}) updates continue in the background, using the
/// "location" background mode, with the blue location indicator shown. That works with
/// When In Use permission because updates start while the app is open; Always is not requested.
final class GeoBridge: NSObject, CLLocationManagerDelegate {
    /// Runs a line of JavaScript in the page. Set by the view controller.
    var send: ((String) -> Void)?

    private let manager = CLLocationManager()
    private var pendingOnce = Set<Int>() // getCurrentPosition calls waiting for a fix
    private var watches = Set<Int>()     // watchPosition ids
    private var inTrip = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
    }

    /// One message from the page: {op: "get" | "watch" | "clear", id, high, maxAge}.
    func handle(_ body: Any) {
        guard let m = body as? [String: Any],
              let op = m["op"] as? String,
              let id = (m["id"] as? NSNumber)?.intValue else { return }
        switch op {
        case "get":
            let maxAge = (m["maxAge"] as? NSNumber)?.doubleValue ?? 0
            if maxAge > 0, let last = manager.location, -last.timestamp.timeIntervalSinceNow * 1000 <= maxAge {
                reply(id, last)
                return
            }
            pendingOnce.insert(id)
            refresh()
        case "watch":
            watches.insert(id)
            refresh()
        case "clear":
            pendingOnce.remove(id)
            watches.remove(id)
            refresh()
        default:
            break
        }
    }

    /// A navigation trip started or ended.
    func setTrip(_ on: Bool) {
        inTrip = on
        manager.allowsBackgroundLocationUpdates = on // needs "location" in UIBackgroundModes
        manager.showsBackgroundLocationIndicator = on
        manager.pausesLocationUpdatesAutomatically = !on
        manager.activityType = on ? .otherNavigation : .other
        refresh()
    }

    /// Starts or stops Core Location to match what the page is waiting for.
    private func refresh() {
        let wanted = !pendingOnce.isEmpty || !watches.isEmpty || inTrip
        switch manager.authorizationStatus {
        case .notDetermined:
            if wanted { manager.requestWhenInUseAuthorization() }
        case .denied, .restricted:
            manager.stopUpdatingLocation()
            failAll(code: 1, message: "Location is off for Hachure. Turn it on in Settings, Hachure, Location.")
        default:
            if wanted { manager.startUpdatingLocation() } else { manager.stopUpdatingLocation() }
        }
    }

    // MARK: CLLocationManagerDelegate

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        refresh()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let fix = locations.last else { return }
        let ids = pendingOnce.union(watches)
        pendingOnce.removeAll()
        for id in ids { reply(id, fix) }
        if watches.isEmpty && !inTrip { manager.stopUpdatingLocation() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let code = (error as? CLError)?.code
        if code == .locationUnknown { return } // temporary: Core Location keeps trying
        if code == .denied {
            failAll(code: 1, message: "Location is off for Hachure. Turn it on in Settings, Hachure, Location.")
            return
        }
        for id in pendingOnce { fail(id, code: 2, message: "Your position is unavailable right now.") }
        pendingOnce.removeAll()
    }

    // MARK: Replies to the page

    private func failAll(code: Int, message: String) {
        for id in pendingOnce.union(watches) { fail(id, code: code, message: message) }
        pendingOnce.removeAll()
        watches.removeAll()
    }

    private func reply(_ id: Int, _ loc: CLLocation) {
        let position: [String: Any] = [
            "lat": loc.coordinate.latitude,
            "lon": loc.coordinate.longitude,
            "acc": max(loc.horizontalAccuracy, 0),
            "alt": orNull(loc.altitude, loc.verticalAccuracy >= 0),
            "altAcc": orNull(loc.verticalAccuracy, loc.verticalAccuracy >= 0),
            "heading": orNull(loc.course, loc.course >= 0 && loc.speed > 0),
            "speed": orNull(loc.speed, loc.speed >= 0),
            "t": (loc.timestamp.timeIntervalSince1970 * 1000).rounded(),
        ]
        call(id, ok: true, position)
    }

    /// The value, or JSON null when Core Location marks it invalid (a negative accuracy, course or speed).
    private func orNull(_ value: Double, _ valid: Bool) -> Any {
        if valid { return value }
        return NSNull()
    }

    private func fail(_ id: Int, code: Int, message: String) {
        call(id, ok: false, ["code": code, "message": message])
    }

    private func call(_ id: Int, ok: Bool, _ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        send?("window.__datumGeo && window.__datumGeo(\(id), \(ok), \(json))")
    }

    /// Injected at document start in the main frame, before the page's own scripts run.
    static let pageScript = """
    (function () {
      var h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.DatumGeo;
      if (!h) return;
      var next = 1, calls = {};
      function perr(d) { return { code: d.code, message: d.message || '', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }; }
      function pos(d) {
        return { timestamp: d.t, coords: { latitude: d.lat, longitude: d.lon, accuracy: d.acc, altitude: d.alt,
          altitudeAccuracy: d.altAcc, heading: d.heading, speed: d.speed } };
      }
      window.__datumGeo = function (id, ok, d) {
        var c = calls[id]; if (!c) return;
        if (c.once) { delete calls[id]; if (c.timer) clearTimeout(c.timer); }
        try { if (ok) c.ok(pos(d)); else if (c.err) c.err(perr(d)); }
        catch (e) { setTimeout(function () { throw e; }); }
      };
      function start(op, ok, fail, opts) {
        if (typeof ok !== 'function') throw new TypeError('geolocation: a success callback is required');
        opts = opts || {};
        var id = next++, once = op === 'get';
        var c = calls[id] = { ok: ok, err: typeof fail === 'function' ? fail : null, once: once };
        if (once && isFinite(opts.timeout) && opts.timeout >= 0) {
          c.timer = setTimeout(function () {
            if (!calls[id]) return;
            h.postMessage({ op: 'clear', id: id });
            window.__datumGeo(id, false, { code: 3, message: 'Timeout expired' });
          }, opts.timeout);
        }
        h.postMessage({ op: op, id: id, high: !!opts.enableHighAccuracy, maxAge: isFinite(opts.maximumAge) ? opts.maximumAge : 0 });
        return id;
      }
      var geo = {
        getCurrentPosition: function (ok, fail, opts) { start('get', ok, fail, opts); },
        watchPosition: function (ok, fail, opts) { return start('watch', ok, fail, opts); },
        clearWatch: function (id) { if (calls[id]) { delete calls[id]; h.postMessage({ op: 'clear', id: id }); } }
      };
      try { Object.defineProperty(Navigator.prototype, 'geolocation', { get: function () { return geo; }, configurable: true }); }
      catch (e) { try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }); } catch (e2) {} }
    })();
    """
}

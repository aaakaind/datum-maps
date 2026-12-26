import Foundation

/// Home, Work and up to 30 saved places, as the page sends them ({places: {home, work, saved[]}},
/// each place {name, ll: [lon, lat], cat, addr, list, note}), kept for native screens that cannot
/// read the web view's storage: the CarPlay screen (docs/IOS.md step 4) and later widgets or a
/// Live Activity. The Android app does the same in car/PhonePlaces.kt.
///
/// Stored in the App Group's shared defaults when the app has the group entitlement (needed only
/// once an extension such as a widget exists), otherwise in the app's own defaults. CarPlay runs
/// inside the app itself, so it can read either.
enum PlacesStore {
    static let appGroup = "group.ca.akaind.datum"
    static let placesKey = "datum.places"
    static let savedAtKey = "datum.places.savedAt"

    static var defaults: UserDefaults {
        if FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) != nil,
           let shared = UserDefaults(suiteName: appGroup) {
            return shared
        }
        return .standard
    }

    static func save(_ places: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(places),
              let data = try? JSONSerialization.data(withJSONObject: places) else { return }
        let store = defaults
        store.set(data, forKey: placesKey)
        store.set(Date().timeIntervalSince1970, forKey: savedAtKey)
    }

    /// The last places the page sent, as JSON data, or nil before the first message.
    static func load() -> [String: Any]? {
        guard let data = defaults.data(forKey: placesKey) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}

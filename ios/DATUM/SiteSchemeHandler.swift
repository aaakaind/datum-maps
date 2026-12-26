import Foundation
import WebKit

/// Serves the web app bundled in DATUM.app/web (copied there by scripts/copy_web.sh) to the
/// web view at datum-app://app/site/index.html. The iPhone counterpart of the Android app's
/// web/SiteServer.kt.
///
/// One fixed origin (datum-app://app) keeps localStorage and IndexedDB (saved places, settings,
/// offline areas) in the same place across launches, and fetch() of relative files such as
/// data/world.json and the bundled region pack is answered here, with no network.
///
/// The page loads MapLibre and d3 from cdnjs and its fonts from Google Fonts. A scheme handler
/// cannot intercept https, so instead index.html is rewritten as it is served to point those
/// tags at the local copies in web/vendor (listed in vendor/vendor.json, the same files and
/// mapping the Android app uses). The copies are byte-identical, so the pages' SRI hashes still
/// match. fonts.css carries the Android origin in its font URLs; that is rewritten too.
///
/// Service workers: WKWebView does not run service workers for custom schemes, and the page only
/// registers sw.js over https. Nothing is lost: every file of the app is already on the phone.
final class SiteSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "datum-app"
    static let host = "app"
    static let startURL = URL(string: "datum-app://app/site/index.html")!

    static func isLocal(_ url: URL) -> Bool {
        url.scheme?.lowercased() == scheme && url.host?.lowercased() == host
    }

    private static let androidOrigin = "https://appassets.androidplatform.net/"

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json",
        "geojson": "application/geo+json",
        "webmanifest": "application/manifest+json",
        "woff2": "font/woff2",
        "woff": "font/woff",
        "ttf": "font/ttf",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "svg": "image/svg+xml",
        "webp": "image/webp",
        "ico": "image/x-icon",
        "pbf": "application/x-protobuf",
        "wasm": "application/wasm",
        "txt": "text/plain; charset=utf-8",
        "md": "text/plain; charset=utf-8",
    ]

    /// DATUM.app/web
    private let root: URL
    /// CDN URL as written in index.html -> path under web/, e.g. "vendor/d3-7.9.0.min.js".
    private let vendor: [String: String]

    init(bundle: Bundle = .main) {
        let base = bundle.resourceURL ?? bundle.bundleURL
        root = base.appendingPathComponent("web", isDirectory: true).standardizedFileURL
        let mapFile = root.appendingPathComponent("vendor/vendor.json")
        if let data = try? Data(contentsOf: mapFile),
           let map = (try? JSONSerialization.jsonObject(with: data)) as? [String: String] {
            vendor = map
        } else {
            vendor = [:]
        }
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, Self.isLocal(url) else {
            urlSchemeTask.didFailWithError(URLError(.unsupportedURL))
            return
        }
        // url.path is percent-decoded and has no query: "/site/index.html".
        var path = url.path
        if path.isEmpty || path == "/" { path = "/site/index.html" }
        if path.hasSuffix("/") { path += "index.html" }

        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        // Never serve anything outside DATUM.app/web, whatever "../" the URL holds.
        guard file.path.hasPrefix(root.path + "/"), var data = try? Data(contentsOf: file) else {
            respond(urlSchemeTask, url: url, status: 404, type: "text/plain; charset=utf-8", body: Data("Not found".utf8))
            return
        }

        if path == "/site/index.html" {
            data = rewriteIndex(data)
        } else if path == "/vendor/fonts/fonts.css", let css = String(data: data, encoding: .utf8) {
            data = Data(css.replacingOccurrences(of: Self.androidOrigin, with: "/").utf8)
        }

        let ext = file.pathExtension.lowercased()
        respond(urlSchemeTask, url: url, status: 200, type: Self.mimeTypes[ext] ?? "application/octet-stream", body: data)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Every response is sent synchronously in start(), so there is nothing left to cancel.
    }

    /// Points the CDN script and stylesheet tags at the bundled copies.
    private func rewriteIndex(_ data: Data) -> Data {
        guard !vendor.isEmpty, var html = String(data: data, encoding: .utf8) else { return data }
        for (cdn, local) in vendor {
            let target = "/" + local
            html = html.replacingOccurrences(of: cdn, with: target)
            // The Google Fonts URL may be written with &amp; in the HTML.
            html = html.replacingOccurrences(of: cdn.replacingOccurrences(of: "&", with: "&amp;"), with: target)
        }
        return Data(html.utf8)
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, status: Int, type: String, body: Data) {
        let headers = [
            "Content-Type": type,
            "Content-Length": String(body.count),
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff",
        ]
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.cannotParseResponse))
            return
        }
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }
}

import AVFoundation
import UIKit
import WebKit

/// Shows the bundled web app full screen and connects it to the phone. The iPhone counterpart
/// of the Android app's MainActivity.kt; the bridge is the one described in docs/IOS.md:
///
/// Page -> app, `webkit.messageHandlers.DatumApp.postMessage(json)`, one JSON string each:
///   {trip, pip}   a navigation trip started or ended: keep location (and spoken turns) running
///                 in the background and the screen awake while it lasts
///   {openAuto}    open the car screen: nothing to open on iPhone until CarPlay (step 4)
///   {places}      Home, Work and saved places, kept in PlacesStore for CarPlay and widgets
///   {nearby}      Phones near me: not on iPhone yet (step 3), answered with an explanation
///
/// App -> page: datumSystemDark(bool) at load and when the appearance changes, datumBack() from
/// a swipe in from the left edge, datumNearby({...}).
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIGestureRecognizerDelegate {
    private var webView: WKWebView!
    private let site = SiteSchemeHandler()
    private let geo = GeoBridge()
    private var tripOn = false

    private static let paper = UIColor(named: "Paper") ?? UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x15 / 255, green: 0x13 / 255, blue: 0x0F / 255, alpha: 1)
            : UIColor(red: 0xF3 / 255, green: 0xEE / 255, blue: 0xE4 / 255, alpha: 1)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.paper

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(site, forURLScheme: SiteSchemeHandler.scheme)
        config.websiteDataStore = .default() // persistent: saved places, settings, offline areas
        config.allowsInlineMediaPlayback = true
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        // Keeps WebKit's usual "Mobile/…" token and adds DATUM's, as the Android app does.
        config.applicationNameForUserAgent = "Mobile/15E148 DATUM-iOS/\(version) (ca.akaind.datum; github.com/aaakaind/datum-maps)"

        let messages = config.userContentController
        let relay = WeakMessageRelay(self) // the controller holds handlers strongly; avoid a cycle
        messages.add(relay, name: "DatumApp")
        messages.add(relay, name: "DatumGeo")
        messages.addUserScript(WKUserScript(source: GeoBridge.pageScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = Self.paper
        webView.scrollView.backgroundColor = Self.paper
        webView.scrollView.contentInsetAdjustmentBehavior = .never // the page handles the safe area
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true } // Safari > Develop
        #endif
        view.addSubview(webView)

        geo.send = { [weak self] js in
            self?.webView.evaluateJavaScript(js, completionHandler: nil)
        }

        // iPhone has no Back button: a swipe in from the left edge asks the page to close what is on top.
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edgeSwipe(_:)))
        edge.edges = .left
        edge.delegate = self
        webView.addGestureRecognizer(edge)

        webView.load(URLRequest(url: SiteSchemeHandler.startURL))
    }

    // MARK: Dark mode

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) { sendSystemDark() }
    }

    private func sendSystemDark() {
        let dark = traitCollection.userInterfaceStyle == .dark
        webView.evaluateJavaScript("window.datumSystemDark && window.datumSystemDark(\(dark))", completionHandler: nil)
    }

    // MARK: Back

    @objc private func edgeSwipe(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard gesture.state == .ended else { return }
        let distance = gesture.translation(in: view).x
        let speed = gesture.velocity(in: view).x
        guard distance > 60 || speed > 600 else { return }
        // true: the page closed something. false: nothing left to close, and on iPhone that means do nothing.
        webView.evaluateJavaScript("(window.datumBack && window.datumBack()) === true") { result, _ in
            if (result as? Bool) == true { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true // the map keeps its own pan while the edge swipe is tracked
    }

    // MARK: Messages from the page

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only DATUM's own page, in the top frame, may talk to the app (Android limits it to its origin too).
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == SiteSchemeHandler.scheme else { return }
        switch message.name {
        case "DatumGeo":
            geo.handle(message.body)
        case "DatumApp":
            if let json = message.body as? String { onPageMessage(json) }
        default:
            break
        }
    }

    private func onPageMessage(_ json: String) {
        guard let data = json.data(using: .utf8),
              let m = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        if let trip = m["trip"] as? Bool { setTrip(trip) }
        if (m["openAuto"] as? Bool) == true {
            // CarPlay is docs/IOS.md step 4; until then there is no car screen to open.
        }
        if let places = m["places"] as? [String: Any] { PlacesStore.save(places) }
        if let nearby = m["nearby"] as? [String: Any] {
            let wantsOn = (nearby["on"] as? Bool) == true
            let reply = wantsOn
                ? "{on:false,error:'Phones near me is not on iPhone yet. It works between Android phones today.',peers:[]}"
                : "{on:false,peers:[]}"
            webView.evaluateJavaScript("window.datumNearby && window.datumNearby(\(reply))", completionHandler: nil)
        }
    }

    /// A trip keeps location running in the background, keeps the screen on, and readies audio
    /// for spoken turns. The Live Activity for the next turn is docs/IOS.md step 2.
    private func setTrip(_ on: Bool) {
        guard on != tripOn else { return }
        tripOn = on
        geo.setTrip(on)
        UIApplication.shared.isIdleTimerDisabled = on
        let audio = AVAudioSession.sharedInstance()
        if on {
            try? audio.setCategory(.playback, mode: .voicePrompt, options: [.mixWithOthers])
            try? audio.setActive(true)
        } else {
            try? audio.setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    // MARK: Navigation: the app's own pages stay here, everything else opens outside

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if SiteSchemeHandler.isLocal(url) || scheme == "about" || scheme == "blob" || scheme == "data" {
            decisionHandler(.allow)
            return
        }
        if let frame = navigationAction.targetFrame, !frame.isMainFrame {
            decisionHandler(.allow) // a sub-frame loads in place
            return
        }
        openOutside(url)
        decisionHandler(.cancel)
    }

    /// target="_blank" links and window.open(), e.g. the GitHub feedback form and the
    /// Google Maps / Apple Maps hand-off.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            if SiteSchemeHandler.isLocal(url) { webView.load(URLRequest(url: url)) } else { openOutside(url) }
        }
        return nil
    }

    /// Safari, the Maps or Google Maps app, Phone or Messages. geo: links (the "Other app" hand-off)
    /// have no handler on iPhone, so they open in Apple Maps.
    private func openOutside(_ url: URL) {
        var target = url
        if url.scheme?.lowercased() == "geo", let maps = Self.appleMapsURL(fromGeo: url) { target = maps }
        UIApplication.shared.open(target, options: [:], completionHandler: nil)
    }

    /// geo:45.42,-75.69?q=45.42,-75.69  ->  https://maps.apple.com/?ll=45.42,-75.69&q=45.42,-75.69
    static func appleMapsURL(fromGeo url: URL) -> URL? {
        let body = url.absoluteString.dropFirst("geo:".count)
        let parts = body.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        guard let ll = parts.first, !ll.isEmpty else { return nil }
        var comps = URLComponents(string: "https://maps.apple.com/")
        var items = [URLQueryItem(name: "ll", value: String(ll))]
        if parts.count > 1, let q = URLComponents(string: "x:?" + String(parts[1]))?.queryItems?.first(where: { $0.name == "q" })?.value {
            items.append(URLQueryItem(name: "q", value: q))
        }
        comps?.queryItems = items
        return comps?.url
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        sendSystemDark()
    }

    /// iOS may end the page's process under memory pressure; reload rather than show a blank screen.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: SiteSchemeHandler.startURL))
    }

    // MARK: Permissions and JavaScript dialogs

    /// DATUM uses neither camera nor microphone. Location goes through GeoBridge, not WebKit.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, orElse: completionHandler)
    }

    /// confirm(): "Clear your trip history on this device?", "Remove … from this device?"
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, orElse: { completionHandler(false) })
    }

    /// prompt(): "Name the new list"
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { field in field.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text ?? "")
        })
        present(alert, orElse: { completionHandler(nil) })
    }

    /// WebKit requires every dialog's completion handler to be called exactly once.
    private func present(_ alert: UIAlertController, orElse fallback: @escaping () -> Void) {
        guard view.window != nil, presentedViewController == nil else {
            fallback()
            return
        }
        present(alert, animated: true)
    }
}

/// Forwards script messages to the controller without the content controller keeping it alive.
private final class WeakMessageRelay: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
        super.init()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

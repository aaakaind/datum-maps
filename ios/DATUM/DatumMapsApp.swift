import SwiftUI

/// The iPhone app: DATUM's web app (index.html + js/), bundled in the app and shown full screen
/// in a WKWebView. See WebViewController for the bridge to the page, and docs/IOS.md for the plan.
@main
struct DatumMapsApp: App {
    var body: some Scene {
        WindowGroup {
            WebScreen()
                .ignoresSafeArea() // the page pads itself with env(safe-area-inset-*)
        }
    }
}

/// Hosts the UIKit view controller that owns the web view.
struct WebScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebViewController {
        WebViewController()
    }

    func updateUIViewController(_ uiViewController: WebViewController, context: Context) {}
}

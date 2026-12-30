package ca.akaind.datum

import android.Manifest
import android.app.PictureInPictureParams
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.webkit.GeolocationPermissions
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import ca.akaind.datum.nearby.BleRadio
import ca.akaind.datum.nearby.Nearby
import ca.akaind.datum.car.PhonePlaces
import ca.akaind.datum.web.SiteServer
import org.json.JSONObject

/**
 * The phone app: DATUM's web app, bundled in the APK and shown full screen in a
 * WebView. The car screen (Android Auto) is a separate native app, see car/.
 *
 * The page talks to the app through `DatumApp.postMessage(json)`, open only to the
 * app's own origin: {trip, pip} while navigating (leaving the app then pops the trip
 * out into a small picture-in-picture window), {openAuto} from Settings,
 * {places: {home, work, saved}} whenever those change, for the car screen, and
 * {nearby: {on, name, status, lat, lon, acc}} for "Phones near me" (Bluetooth, no network);
 * the phones heard come back through datumNearby(). The app
 * tells the page the phone's dark mode with datumSystemDark() and the pop-out state
 * with datumPip().
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var site: SiteServer
    private var geoOrigin: String? = null
    private var geoCallback: GeolocationPermissions.Callback? = null
    private var tripPip = false // a trip is running and the pop-out setting is on
    private val main = Handler(Looper.getMainLooper())
    private val nearby by lazy { Nearby(BleRadio(this)) { json -> main.post { web.evaluateJavascript("window.datumNearby && datumNearby($json)", null) } } }
    private var nearbyAsk: JSONObject? = null
    private val nearbyTick = object : Runnable { override fun run() { nearby.tick(); if (nearby.on) main.postDelayed(this, 15_000) } }

    // Android 12+: "Nearby devices" (scan + advertise). Earlier versions: Bluetooth needs location, asked for already.
    private val nearbyPerms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.ACCESS_FINE_LOCATION)
        else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
    private val askNearby = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val m = nearbyAsk; nearbyAsk = null
        if (m != null && result.values.all { it }) startNearby(m)
        else web.evaluateJavascript("window.datumNearby && datumNearby({on:false,error:'Allow Nearby devices for Hachure to use this',peers:[]})", null)
    }

    private val askLocation = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val granted = result.values.any { it }
        geoCallback?.invoke(geoOrigin, granted, false)
        geoCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ServerOverrides.apply(this)
        enableEdgeToEdge()
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        site = SiteServer(this)

        val root = FrameLayout(this).apply { setBackgroundColor(background()) }
        web = WebView(this).apply {
            setBackgroundColor(background())
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                setGeolocationEnabled(true)
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                userAgentString = "$userAgentString ${Config.USER_AGENT}"
            }
            webViewClient = Client()
            webChromeClient = Chrome()
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "DatumApp", setOf(Config.SITE_ORIGIN)) { _, message, _, isMainFrame, _ ->
                if (isMainFrame) onPageMessage(message.data ?: "")
            }
        }
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        // Keep the page clear of the status bar, navigation bar, cut-outs and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(Config.SITE_URL)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // The page closes what is on top first (a dialog, a place card, another tab, an open
            // sheet) and answers true; only when it has nothing left to close does Back leave.
            override fun handleOnBackPressed() {
                web.evaluateJavascript("(window.datumBack && window.datumBack()) === true") { handled ->
                    if (handled == "true") return@evaluateJavascript
                    if (web.canGoBack()) web.goBack() else { isEnabled = false; onBackPressedDispatcher.onBackPressed(); isEnabled = true }
                }
            }
        })
    }

    private fun onPageMessage(json: String) {
        val m = runCatching { JSONObject(json) }.getOrNull() ?: return
        if (m.has("trip")) { tripPip = m.optBoolean("trip") && m.optBoolean("pip", true); updatePip() }
        if (m.optBoolean("openAuto")) openAndroidAuto()
        m.optJSONObject("places")?.let { PhonePlaces(this).save(it) }
        m.optJSONObject("nearby")?.let { n ->
            if (!n.optBoolean("on")) { nearby.stop(); return@let }
            if (nearbyPerms.all { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }) startNearby(n)
            else { nearbyAsk = n; askNearby.launch(nearbyPerms) }
        }
    }

    private fun startNearby(n: JSONObject) {
        val was = nearby.on
        nearby.handle(n)
        if (!was && nearby.on) main.postDelayed(nearbyTick, 15_000)
    }

    private fun pipParams(): PictureInPictureParams =
        PictureInPictureParams.Builder().setAspectRatio(Rational(1, 1)).apply {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setAutoEnterEnabled(tripPip)
        }.build()

    private fun updatePip() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return
        runCatching { setPictureInPictureParams(pipParams()) }
    }

    // Android 12 and later pop out on their own (setAutoEnterEnabled); earlier versions here.
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (tripPip && Build.VERSION.SDK_INT < Build.VERSION_CODES.S && !isInPictureInPictureMode &&
            packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            runCatching { enterPictureInPictureMode(pipParams()) }
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        web.evaluateJavascript("window.datumPip && datumPip($isInPictureInPictureMode)", null)
    }

    // The activity handles dark mode changes itself, so a trip is not restarted at dusk.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        enableEdgeToEdge()
        (web.parent as? FrameLayout)?.setBackgroundColor(background())
        web.setBackgroundColor(background())
        sendNight()
    }

    private fun isNight() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private fun sendNight() = web.evaluateJavascript("window.datumSystemDark && datumSystemDark(${isNight()})", null)

    /** Android Auto's own settings, where developer mode and unknown sources are turned on. */
    private fun openAndroidAuto() {
        val gearhead = "com.google.android.projection.gearhead"
        val tries = listOfNotNull(
            packageManager.getLaunchIntentForPackage(gearhead),
            Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$gearhead")),
            Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$gearhead")),
        )
        for (i in tries) {
            try { startActivity(i); return } catch (_: ActivityNotFoundException) {}
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        if (nearby.on) nearby.stop() // the beacon never outlives the app
        main.removeCallbacks(nearbyTick)
        web.destroy()
        super.onDestroy()
    }

    private fun background(): Int {
        return Color.parseColor(if (isNight()) "#15130F" else "#F3EEE4")
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            site.intercept(request.url)

        override fun onPageFinished(view: WebView, url: String) = sendNight()

        /** The app's own pages stay in the WebView; every other link opens in the browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (site.isLocal(request.url)) return false
            try {
                startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE))
            } catch (_: ActivityNotFoundException) {
            }
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            if (!site.isLocal(android.net.Uri.parse(origin))) return callback.invoke(origin, false, false)
            val fine = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION)
            val coarse = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_COARSE_LOCATION)
            if (fine == PackageManager.PERMISSION_GRANTED || coarse == PackageManager.PERMISSION_GRANTED) {
                callback.invoke(origin, true, false)
            } else {
                geoOrigin = origin
                geoCallback = callback
                askLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
        }
    }
}

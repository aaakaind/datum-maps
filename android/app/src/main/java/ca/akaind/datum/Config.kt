package ca.akaind.datum

/**
 * Every external service the native code talks to, in one place. The defaults mirror the
 * CONFIG block in index.html (the public community servers). [ServerOverrides] replaces them
 * at start-up with the addresses in the bundled site's config.js, the same file the web page
 * reads, so moving to self-hosted servers (deploy/README.md) needs no code change.
 */
object Config {
    const val DEFAULT_SEARCH = "https://photon.komoot.io"
    const val DEFAULT_ROUTE = "https://valhalla1.openstreetmap.de/route"
    const val DEFAULT_TILES = "https://tiles.openfreemap.org/planet"
    const val DEFAULT_GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf"

    @Volatile var SEARCH = DEFAULT_SEARCH
    @Volatile var ROUTE = DEFAULT_ROUTE
    /** TileJSON of the vector tiles (OpenMapTiles schema) the Android Auto map draws. */
    @Volatile var TILES = DEFAULT_TILES
    @Volatile var GLYPHS = DEFAULT_GLYPHS

    /** The bundled web app, served from the APK's assets on a secure origin. */
    const val SITE_ORIGIN = "https://appassets.androidplatform.net"
    const val SITE_URL = "$SITE_ORIGIN/site/index.html"

    const val CAR_STYLE_LIGHT = "asset://car/style-light.json"
    const val CAR_STYLE_DARK = "asset://car/style-dark.json"

    val USER_AGENT = "DATUM-Android/${BuildConfig.VERSION_NAME} (ca.akaind.datum; github.com/aaakaind/datum-maps)"
}

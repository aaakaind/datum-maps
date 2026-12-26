package ca.akaind.datum

import android.content.Context
import ca.akaind.datum.routing.ValhallaRouting
import ca.akaind.datum.search.PhotonSearch

/**
 * Reads the server addresses from the bundled site's config.js (assets/site/config.js, copied
 * from the repository root at build time) and applies them to [Config] and [Datum]. The web page
 * reads the same file, so the phone app, its WebView and Android Auto all use the same servers.
 *
 * config.js is JavaScript, so this does not evaluate it: it removes comments and picks up
 * `key: 'https://…'` pairs for the known keys. Anything else is ignored, as on the web.
 */
object ServerOverrides {
    private val KEYS = setOf("tiles", "glyphs", "search", "route", "isochrone", "matrix", "terrain", "satellite")
    private val PAIR = Regex("""\b([A-Za-z]+)\s*:\s*(['"])([^'"\r\n]*)\2""")
    private val LOCAL = Regex("""^(localhost|127\.0\.0\.1|\[::1\])$""")

    private const val NONE = '\u0000'

    @Volatile private var applied = false

    /** The overrides in a config.js text: known keys with https URLs (http on localhost) only. */
    fun parse(js: String): Map<String, String> {
        val code = stripComments(js)
        val out = LinkedHashMap<String, String>()
        for (m in PAIR.findAll(code)) {
            val key = m.groupValues[1]
            val value = m.groupValues[3].trim()
            if (key in KEYS && allowed(value)) out[key] = if (key == "search") value.trimEnd('/') else value
        }
        return out
    }

    private fun allowed(url: String): Boolean {
        val m = Regex("""^(https?)://(\[[^\]]+\]|[^/:?#]+)""").find(url) ?: return false
        return m.groupValues[1] == "https" || LOCAL.matches(m.groupValues[2])
    }

    /** Removes line and block comments that are outside string literals. */
    internal fun stripComments(js: String): String {
        val sb = StringBuilder(js.length)
        var i = 0
        var quote = NONE
        while (i < js.length) {
            val c = js[i]
            val next = if (i + 1 < js.length) js[i + 1] else NONE
            when {
                quote != NONE -> { sb.append(c); if (c == '\\' && i + 1 < js.length) { sb.append(next); i++ } else if (c == quote) quote = NONE }
                c == '\'' || c == '"' || c == '`' -> { quote = c; sb.append(c) }
                c == '/' && next == '/' -> { while (i < js.length && js[i] != '\n') i++; continue }
                c == '/' && next == '*' -> { val end = js.indexOf("*/", i + 2); i = if (end < 0) js.length else end + 2; continue }
                else -> sb.append(c)
            }
            i++
        }
        return sb.toString()
    }

    /** Applies config.js once per process. Safe to call from every entry point. */
    fun apply(context: Context) {
        if (applied) return
        applied = true
        val js = runCatching { context.assets.open("site/config.js").bufferedReader().use { it.readText() } }.getOrNull() ?: return
        val o = parse(js)
        o["search"]?.let { Config.SEARCH = it; Datum.search = PhotonSearch(it) }
        o["route"]?.let { Config.ROUTE = it; Datum.routing = ValhallaRouting(it) }
        o["tiles"]?.let { Config.TILES = it }
        o["glyphs"]?.let { Config.GLYPHS = it }
    }

    /**
     * The Android Auto map style with the tile and font servers from config.js, or null when
     * they are the defaults (the style is then loaded from its asset URI as before).
     */
    fun carStyleJson(context: Context, dark: Boolean): String? {
        if (Config.TILES == Config.DEFAULT_TILES && Config.GLYPHS == Config.DEFAULT_GLYPHS) return null
        val asset = if (dark) "car/style-dark.json" else "car/style-light.json"
        val json = runCatching { context.assets.open(asset).bufferedReader().use { it.readText() } }.getOrNull() ?: return null
        return rewriteStyle(json)
    }

    internal fun rewriteStyle(json: String): String =
        json.replace("\"${Config.DEFAULT_GLYPHS}\"", "\"${Config.GLYPHS}\"")
            .replace("\"${Config.DEFAULT_TILES}\"", "\"${Config.TILES}\"")
}

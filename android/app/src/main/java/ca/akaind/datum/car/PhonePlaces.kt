package ca.akaind.datum.car

import android.content.Context
import ca.akaind.datum.search.Place
import org.json.JSONArray
import org.json.JSONObject

/**
 * Home, Work and saved places, as the phone app last sent them from the web app
 * (`{places: {home, work, saved}}`). Kept only on this phone, for the car screen.
 */
class PhonePlaces(context: Context) {
    private val prefs = context.getSharedPreferences("datum", Context.MODE_PRIVATE)

    /** Stores the page's message as sent; anything malformed is dropped. */
    fun save(places: JSONObject) {
        val clean = JSONObject()
        for (w in listOf("home", "work")) parse(places.optJSONObject(w))?.let { clean.put(w, places.getJSONObject(w)) }
        val saved = JSONArray()
        places.optJSONArray("saved")?.let { a -> for (i in 0 until minOf(a.length(), MAX_SAVED)) if (parse(a.optJSONObject(i)) != null) saved.put(a.getJSONObject(i)) }
        clean.put("saved", saved)
        prefs.edit().putString(KEY, clean.toString()).apply()
    }

    private fun stored(): JSONObject = runCatching { JSONObject(prefs.getString(KEY, "{}")!!) }.getOrDefault(JSONObject())

    /** Home or Work, named so on the car screen, with the place's own name and address below. */
    fun label(which: String): Place? {
        val p = parse(stored().optJSONObject(which)) ?: return null
        val title = if (which == "home") "Home" else "Work"
        val detail = listOf(p.name, p.address).filter { it.isNotBlank() && it != title }.joinToString(" · ")
        return p.copy(name = title, address = detail)
    }

    fun home() = label("home")
    fun work() = label("work")

    fun saved(): List<Place> {
        val a = stored().optJSONArray("saved") ?: return emptyList()
        return (0 until a.length()).mapNotNull { parse(a.optJSONObject(it)) }
    }

    companion object {
        private const val KEY = "phone_places"
        private const val MAX_SAVED = 30

        /** The web app's slim place: {name, ll: [lon, lat], addr, g}. */
        fun parse(o: JSONObject?): Place? {
            if (o == null) return null
            val ll = o.optJSONArray("ll") ?: return null
            val lon = ll.optDouble(0, Double.NaN)
            val lat = ll.optDouble(1, Double.NaN)
            val name = o.optString("name").take(120)
            if (lat.isNaN() || lon.isNaN() || lat !in -90.0..90.0 || lon !in -180.0..180.0 || name.isBlank()) return null
            return Place(name, o.optString("addr").take(200), lat, lon, o.optString("g", "place").ifBlank { "place" })
        }
    }
}

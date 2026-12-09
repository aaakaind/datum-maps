package ca.akaind.datum.nearby

import org.json.JSONArray
import org.json.JSONObject
import kotlin.random.Random

/** The Bluetooth side, kept behind an interface so the logic is testable without a radio. */
interface Radio {
    /** Null when it is running; otherwise why it could not start (Bluetooth off, no permission, not supported). */
    fun start(payload: ByteArray, onHeard: (ByteArray, Int) -> Unit): String?
    fun update(payload: ByteArray)
    fun stop()
}

/**
 * "Phones near me": broadcasts this phone's beacon and lists the DATUM phones it hears.
 * The page drives it with {nearby: {on, name, status, lat, lon, acc}} and gets the list back
 * as JSON (see [peersJson]). It turns itself off after [MAX_ON_MS] so it is never left on.
 */
class Nearby(private val radio: Radio, private val clock: () -> Long = System::currentTimeMillis,
             private val onChange: (String) -> Unit) {
    private var me: Beacon? = null
    private var since = 0L
    private val peers = LinkedHashMap<Int, Pair<Beacon, Pair<Long, Int>>>() // id -> beacon, (heard at, rssi)
    var error: String? = null; private set
    val on get() = me != null

    fun handle(m: JSONObject) {
        if (!m.optBoolean("on")) { stop(); return }
        val lat = m.optDouble("lat", Double.NaN); val lon = m.optDouble("lon", Double.NaN)
        if (lat.isNaN() || lon.isNaN()) { error = "Waiting for your location"; publish(); return }
        val status = when (m.optString("status")) { "sos" -> Beacon.Status.SOS; "help" -> Beacon.Status.HELP; else -> Beacon.Status.OK }
        val next = Beacon(me?.id ?: Random.nextInt(), lat, lon, m.optInt("acc", 50), status, m.optString("name").take(40))
        val was = me
        me = next
        if (was == null) {
            since = clock(); peers.clear()
            error = radio.start(next.encode()) { data, rssi -> heard(data, rssi) }
            if (error != null) me = null
        } else radio.update(next.encode())
        publish()
    }

    fun heard(data: ByteArray, rssi: Int) {
        val b = Beacon.decode(data) ?: return
        if (b.id == me?.id) return
        peers[b.id] = b to (clock() to rssi)
        publish()
    }

    /** Called about every 15 s: drops phones not heard for 2 minutes, and stops after an hour. */
    fun tick() {
        if (me == null) return
        if (clock() - since > MAX_ON_MS) { stop(); error = "Turned off after an hour"; publish(); return }
        val cut = clock() - STALE_MS
        if (peers.values.removeAll { it.second.first < cut }) publish()
    }

    fun stop() {
        if (me != null) radio.stop()
        me = null; peers.clear(); error = null; publish()
    }

    fun peersJson(): String = JSONObject().apply {
        put("on", on); error?.let { put("error", it) }
        put("peers", JSONArray().apply {
            for ((b, seen) in peers.values.sortedByDescending { it.second.first }) put(JSONObject()
                .put("id", Integer.toHexString(b.id)).put("name", b.name).put("lat", b.lat).put("lon", b.lon)
                .put("acc", b.accuracyM).put("status", b.status.name.lowercase())
                .put("ago", ((clock() - seen.first) / 1000).toInt()).put("rssi", seen.second))
        })
    }.toString()

    private fun publish() = onChange(peersJson())

    companion object {
        const val MAX_ON_MS = 60 * 60 * 1000L
        const val STALE_MS = 2 * 60 * 1000L
    }
}

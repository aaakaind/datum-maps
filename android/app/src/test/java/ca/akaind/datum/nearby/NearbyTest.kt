package ca.akaind.datum.nearby

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class NearbyTest {
    @Test fun beaconRoundTripsAndFitsALegacyAdvert() {
        val b = Beacon(0x12345678, 45.4215296, -75.6971931, 23, Beacon.Status.SOS, "Ajani")
        val bytes = b.encode()
        assertEquals(23, bytes.size)
        assertTrue("fits 31-byte legacy advert with flags and the manufacturer header", 3 + 4 + bytes.size <= 31)
        val d = Beacon.decode(bytes)!!
        assertEquals(0x12345678, d.id)
        assertEquals(45.4215296, d.lat, 1e-7); assertEquals(-75.6971931, d.lon, 1e-7)
        assertEquals(30, d.accuracyM) // rounded up to 10 m
        assertEquals(Beacon.Status.SOS, d.status)
        assertEquals("Ajani", d.name)
    }

    @Test fun namesAreCutAtAWholeCharacter() {
        assertEquals("Montré", Beacon.decode(Beacon(1, 0.0, 0.0, 0, Beacon.Status.OK, "Montréal Team").encode())!!.name) // é is 2 bytes: 7 bytes hold "Montré"
        assertEquals("日本", Beacon.decode(Beacon(1, 0.0, 0.0, 0, Beacon.Status.OK, "日本語").encode())!!.name) // 3 bytes each: 2 fit in 7
        assertEquals("", Beacon.decode(Beacon(1, 0.0, 0.0, 0, Beacon.Status.OK, "").encode())!!.name)
        assertEquals(630, Beacon.decode(Beacon(1, 0.0, 0.0, 5000, Beacon.Status.OK, "x").encode())!!.accuracyM)
    }

    @Test fun anythingElseIsIgnored() {
        assertNull(Beacon.decode(null))
        assertNull(Beacon.decode(ByteArray(23)))
        assertNull(Beacon.decode(byteArrayOf('D'.code.toByte(), 'T'.code.toByte(), 1)))
        val bad = Beacon(1, 10.0, 10.0, 0, Beacon.Status.OK, "").encode().also { it[2] = 9 }
        assertNull("unknown version", Beacon.decode(bad))
        val far = Beacon(1, 10.0, 10.0, 0, Beacon.Status.OK, "").encode().also { java.nio.ByteBuffer.wrap(it).putInt(7, 1_000_000_000) }
        assertNull("latitude out of range", Beacon.decode(far))
    }

    private class FakeRadio(var refuse: String? = null) : Radio {
        var started: ByteArray? = null; var updates = mutableListOf<ByteArray>(); var stopped = 0
        var hear: ((ByteArray, Int) -> Unit)? = null
        override fun start(payload: ByteArray, onHeard: (ByteArray, Int) -> Unit): String? { if (refuse != null) return refuse; started = payload; hear = onHeard; return null }
        override fun update(payload: ByteArray) { updates += payload }
        override fun stop() { stopped++ }
    }
    private fun msg(on: Boolean, status: String = "ok", lat: Double? = 45.42, lon: Double? = -75.70) =
        JSONObject().put("on", on).put("name", "Me").put("status", status).put("acc", 12).apply { lat?.let { put("lat", it) }; lon?.let { put("lon", it) } }

    @Test fun broadcastsHearsOthersAndTurnsItselfOff() {
        var now = 1_000_000L
        val radio = FakeRadio(); val sent = mutableListOf<JSONObject>()
        val n = Nearby(radio, { now }) { sent += JSONObject(it) }
        n.handle(msg(true))
        assertTrue(n.on)
        val mine = Beacon.decode(radio.started)!!
        assertEquals("Me", mine.name); assertEquals(Beacon.Status.OK, mine.status)

        // moving or asking for help updates the same broadcast (same id)
        n.handle(msg(true, "help", 45.43, -75.71))
        val upd = Beacon.decode(radio.updates.last())!!
        assertEquals(mine.id, upd.id); assertEquals(Beacon.Status.HELP, upd.status); assertEquals(45.43, upd.lat, 1e-7)

        // another phone, and our own echo (ignored)
        radio.hear!!(Beacon(42, 45.425, -75.705, 8, Beacon.Status.SOS, "Sam").encode(), -60)
        radio.hear!!(radio.updates.last(), -30)
        radio.hear!!(byteArrayOf(1, 2, 3), -50)
        var last = sent.last()
        assertEquals(1, last.getJSONArray("peers").length())
        val p = last.getJSONArray("peers").getJSONObject(0)
        assertEquals("Sam", p.getString("name")); assertEquals("sos", p.getString("status")); assertEquals(-60, p.getInt("rssi"))

        // not heard for 2 minutes: gone
        now += 121_000; n.tick()
        assertEquals(0, sent.last().getJSONArray("peers").length())

        // never left on: off after an hour
        now += 60 * 60 * 1000L; n.tick()
        assertFalse(n.on); assertEquals(1, radio.stopped)
        last = sent.last(); assertFalse(last.getBoolean("on")); assertEquals("Turned off after an hour", last.getString("error"))
    }

    @Test fun waitsForALocationAndReportsWhyItCannotStart() {
        val sent = mutableListOf<JSONObject>()
        val n = Nearby(FakeRadio(), { 0L }) { sent += JSONObject(it) }
        n.handle(msg(true, lat = null, lon = null))
        assertFalse(n.on); assertEquals("Waiting for your location", sent.last().getString("error"))

        val off = Nearby(FakeRadio(refuse = "Turn on Bluetooth first"), { 0L }) { sent += JSONObject(it) }
        off.handle(msg(true))
        assertFalse(off.on); assertEquals("Turn on Bluetooth first", sent.last().getString("error"))
    }

    @Test fun eachTimeItIsTurnedOnItGetsANewId() {
        val radio = FakeRadio()
        val n = Nearby(radio, { 0L }) {}
        n.handle(msg(true)); val a = Beacon.decode(radio.started)!!.id
        n.handle(msg(false)); n.handle(msg(true)); val b = Beacon.decode(radio.started)!!.id
        assertNotEquals("not trackable from one session to the next", a, b)
    }
}

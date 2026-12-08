package ca.akaind.datum.nearby

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/**
 * What a DATUM phone broadcasts over Bluetooth Low Energy when "Phones near me" is on:
 * who (a random id that changes each time it is turned on, and a short name), where, how
 * sure, and a status (OK, need help, SOS). It fits a legacy BLE advertisement, so every
 * Bluetooth phone can hear it with no network, no pairing and no Google services.
 *
 * Manufacturer data, company 0xFFFF (the Bluetooth SIG's id for testing and internal use),
 * 23 bytes: "DT" · version · id(4) · lat(4) · lon(4) · status+accuracy(1) · name(7, UTF-8).
 * Anyone nearby can read it: it is not encrypted, by design, so help can find you.
 */
data class Beacon(val id: Int, val lat: Double, val lon: Double, val accuracyM: Int, val status: Status, val name: String) {
    enum class Status { OK, HELP, SOS }

    fun encode(): ByteArray {
        val b = ByteBuffer.allocate(SIZE).order(ByteOrder.BIG_ENDIAN)
        b.put(MAGIC).put(VERSION).putInt(id)
        b.putInt((lat * 1e7).roundToInt()).putInt((lon * 1e7).roundToInt())
        b.put(((status.ordinal and 3) or (accBucket(accuracyM) shl 2)).toByte())
        b.put(nameBytes(name))
        return b.array()
    }

    companion object {
        const val COMPANY_ID = 0xFFFF
        val MAGIC = byteArrayOf('D'.code.toByte(), 'T'.code.toByte())
        const val VERSION: Byte = 1
        const val SIZE = 23
        const val NAME_BYTES = 7

        /** Accuracy in steps of 10 m, 0..630 m (63 means "630 m or worse"). */
        private fun accBucket(m: Int) = (maxOf(0, m) + 9).div(10).coerceAtMost(63)

        /** UTF-8, cut at a whole character, zero-padded. */
        fun nameBytes(name: String): ByteArray {
            val out = ByteArray(NAME_BYTES)
            var n = 0
            for (ch in name.trim().codePoints().toArray()) {
                val c = String(Character.toChars(ch)).toByteArray(Charsets.UTF_8)
                if (n + c.size > NAME_BYTES) break
                c.copyInto(out, n); n += c.size
            }
            return out
        }

        /** Null for anything that is not a DATUM beacon of a version this app reads. */
        fun decode(data: ByteArray?): Beacon? {
            if (data == null || data.size < SIZE || data[0] != MAGIC[0] || data[1] != MAGIC[1] || data[2] != VERSION) return null
            val b = ByteBuffer.wrap(data).order(ByteOrder.BIG_ENDIAN)
            b.position(3)
            val id = b.int
            val lat = b.int / 1e7
            val lon = b.int / 1e7
            if (lat !in -90.0..90.0 || lon !in -180.0..180.0) return null
            val sa = b.get().toInt() and 0xFF
            val status = Status.entries.getOrNull(sa and 3) ?: return null
            val raw = ByteArray(NAME_BYTES).also { b.get(it) }
            val end = raw.indexOf(0).let { if (it < 0) NAME_BYTES else it }
            val name = String(raw, 0, end, Charsets.UTF_8).filter { !it.isISOControl() && it != '�' }
            return Beacon(id, lat, lon, (sa ushr 2) * 10, status, name)
        }
    }
}

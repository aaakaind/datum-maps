package ca.akaind.datum.nearby

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertisingSet
import android.bluetooth.le.AdvertisingSetCallback
import android.bluetooth.le.AdvertisingSetParameters
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context

/** Bluetooth Low Energy: one advertising set (updated in place as you move) and a filtered scan. */
@SuppressLint("MissingPermission") // MainActivity asks for the Nearby devices permission before turning this on
class BleRadio(context: Context) : Radio {
    private val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    private var set: AdvertisingSet? = null
    private var pending: ByteArray? = null
    private var scan: ScanCallback? = null

    private val adCallback = object : AdvertisingSetCallback() {
        override fun onAdvertisingSetStarted(s: AdvertisingSet?, txPower: Int, status: Int) {
            set = s; pending?.let { p -> pending = null; update(p) }
        }
    }

    private fun data(payload: ByteArray) = AdvertiseData.Builder().setIncludeDeviceName(false)
        .addManufacturerData(Beacon.COMPANY_ID, payload).build()

    override fun start(payload: ByteArray, onHeard: (ByteArray, Int) -> Unit): String? {
        val a = adapter ?: return "This phone has no Bluetooth"
        if (!a.isEnabled) return "Turn on Bluetooth first"
        val adv = a.bluetoothLeAdvertiser ?: return "This phone cannot broadcast over Bluetooth"
        val scanner = a.bluetoothLeScanner ?: return "This phone cannot scan over Bluetooth"
        return runCatching {
            adv.startAdvertisingSet(AdvertisingSetParameters.Builder().setLegacyMode(true).setConnectable(false).setScannable(false)
                .setInterval(AdvertisingSetParameters.INTERVAL_MEDIUM).setTxPowerLevel(AdvertisingSetParameters.TX_POWER_HIGH).build(),
                data(payload), null, null, null, adCallback)
            val cb = object : ScanCallback() {
                override fun onScanResult(type: Int, r: ScanResult) {
                    r.scanRecord?.getManufacturerSpecificData(Beacon.COMPANY_ID)?.let { onHeard(it, r.rssi) }
                }
                override fun onBatchScanResults(results: MutableList<ScanResult>) { results.forEach { onScanResult(0, it) } }
            }
            scanner.startScan(listOf(ScanFilter.Builder().setManufacturerData(Beacon.COMPANY_ID, Beacon.MAGIC, byteArrayOf(-1, -1)).build()),
                ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), cb)
            scan = cb
            null
        }.getOrElse { it.message ?: "Bluetooth refused" }
    }

    override fun update(payload: ByteArray) {
        val s = set ?: run { pending = payload; return }
        runCatching { s.setAdvertisingData(data(payload)) }
    }

    override fun stop() {
        val a = adapter ?: return
        runCatching { a.bluetoothLeAdvertiser?.stopAdvertisingSet(adCallback) }
        scan?.let { cb -> runCatching { a.bluetoothLeScanner?.stopScan(cb) } }
        set = null; scan = null; pending = null
    }
}

package ca.akaind.datum.car.screens

import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.model.ItemList
import androidx.car.app.model.Template
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import ca.akaind.datum.R
import ca.akaind.datum.car.DatumSession
import ca.akaind.datum.car.Templates
import ca.akaind.datum.geo.Geo
import ca.akaind.datum.geo.LatLon
import ca.akaind.datum.search.Place

/** The places saved in DATUM on the phone, nearest first, marked on the car map. */
class SavedScreen(ctx: CarContext, private val session: DatumSession) : Screen(ctx) {
    private fun from(): LatLon? = session.location?.let { LatLon(it.latitude, it.longitude) }

    private fun places(): List<Place> {
        val from = from()
        val all = session.places.saved()
        return (if (from == null) all else all.sortedBy { Geo.distance(from, it.latLon) }).take(6)
    }

    init {
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onResume(owner: LifecycleOwner) = session.map.showPlaces(places())
        })
    }

    override fun onGetTemplate(): Template {
        val from = from()
        val places = places()
        val list = ItemList.Builder().apply {
            places.forEachIndexed { i, p -> addItem(placeRow(carContext, p, i, from) { screenManager.push(RoutePreviewScreen(carContext, session, p)) }) }
            if (places.isEmpty()) setNoItemsMessage(carContext.getString(R.string.car_saved_none))
        }.build()
        return Templates.placeList(carContext, carContext.getString(R.string.car_saved), list, Templates.mapStrip(carContext, session.map::recenter, session.map::zoomBy)) { }
    }
}

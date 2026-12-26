// DATUM · server addresses. Optional: leave DATUM_CONFIG empty to use the public community
// servers written into index.html's CONFIG (fine for testing, not for a commercial launch).
//
// To move the app onto your own servers (see deploy/README.md and docs/SERVERS.md), uncomment
// and fill in the fields below. The page loads this file before its main script and copies any
// field listed here over the built-in value; nothing else in the app needs to change. The
// Android app ships this same file (android/app/build.gradle.kts copies it with the site), and
// its native search, routing and Android Auto map read the same fields.
//
// Rules: only the fields shown are read; each must be an https:// URL (http:// is accepted for
// localhost while testing). Anything else is ignored, so a typo falls back to the default.
// Keep the {fontstack}/{range} placeholders in glyphs. Keep this file as plain
// `key: 'value',` lines: the Android app reads it with a small parser, not a JS engine.
window.DATUM_CONFIG = {
  // tiles:     'https://maps-api.example.com/tiles/planet.json',            // TileJSON (OpenMapTiles schema)
  // glyphs:    'https://maps-api.example.com/fonts/{fontstack}/{range}.pbf', // label fonts
  // search:    'https://maps-api.example.com/search',                       // Photon (no trailing /api)
  // route:     'https://maps-api.example.com/valhalla/route',               // Valhalla
  // isochrone: 'https://maps-api.example.com/valhalla/isochrone',
  // matrix:    'https://maps-api.example.com/valhalla/sources_to_targets',
  // terrain:   'https://maps-api.example.com/terrain/{z}/{x}/{y}.png',      // Terrarium-encoded elevation
  // satellite: 'https://maps-api.example.com/satellite/{z}/{y}/{x}.jpg',
  // operator:  'AK Industries',  // who runs these servers; named in About › Where your requests go
};

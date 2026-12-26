package ca.akaind.datum

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ServerOverridesTest {
    @After fun reset() { Config.TILES = Config.DEFAULT_TILES; Config.GLYPHS = Config.DEFAULT_GLYPHS }

    @Test fun shippedConfigChangesNothing() {
        // The repository's config.js has every field commented out: the public defaults stay.
        val js = listOf(File("../../config.js"), File("../config.js"), File("config.js")).first { it.exists() }.readText()
        assertTrue(ServerOverrides.parse(js).isEmpty())
    }

    @Test fun readsKnownHttpsFieldsOnly() {
        val js = """
            // tiles: 'https://commented.example/planet.json',
            /* route: 'https://also-commented.example/route', */
            window.DATUM_CONFIG = {
              tiles:  'https://maps.example.com/tiles/planet.json',
              glyphs: "https://maps.example.com/fonts/{fontstack}/{range}.pbf", // fonts
              search: 'https://maps.example.com/search/',
              route:  'http://maps.example.com/valhalla/route',
              matrix: 'http://localhost:8002/sources_to_targets',
              operator: 'AK Industries',
              junk: 'https://ignored.example',
            };
        """.trimIndent()
        assertEquals(
            mapOf(
                "tiles" to "https://maps.example.com/tiles/planet.json",
                "glyphs" to "https://maps.example.com/fonts/{fontstack}/{range}.pbf",
                "search" to "https://maps.example.com/search",
                "matrix" to "http://localhost:8002/sources_to_targets",
            ),
            ServerOverrides.parse(js),
        )
    }

    @Test fun rewritesTheCarStyle() {
        Config.TILES = "https://maps.example.com/tiles/planet.json"
        Config.GLYPHS = "https://maps.example.com/fonts/{fontstack}/{range}.pbf"
        val style = """{"glyphs":"${Config.DEFAULT_GLYPHS}","sources":{"omt":{"type":"vector","url":"${Config.DEFAULT_TILES}"}}}"""
        assertEquals(
            """{"glyphs":"https://maps.example.com/fonts/{fontstack}/{range}.pbf","sources":{"omt":{"type":"vector","url":"https://maps.example.com/tiles/planet.json"}}}""",
            ServerOverrides.rewriteStyle(style),
        )
    }
}

package com.descontobom.manager

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ImagePickerTest {
    private fun product(api: String = "", og: String = "", shot: String = "") = Product(
        id = "1", name = "Produto", fullPrice = 100.0, discountedPrice = 80.0, picture = "",
        url = "https://loja.com/p", originalUrl = "https://loja.com/p", description = "", rating = 0.0, ratingCount = 0, storeDomain = "loja.com",
        imageApi = api, imageOpenGraph = og, imageScreenshot = shot,
    )

    @Test fun firstSourceWithImageWins() = runBlocking {
        val p = product(api = "https://cdn/api.jpg", og = "https://cdn/og.jpg", shot = "file:///print.jpg")
        assertEquals(ImageSource.API to "https://cdn/api.jpg", ImagePicker.choose(ImageSource.default, p, { null }))
        assertEquals(ImageSource.OPEN_GRAPH to "https://cdn/og.jpg", ImagePicker.choose(listOf(ImageSource.OPEN_GRAPH, ImageSource.API), p, { null }))
        assertEquals(ImageSource.SCREENSHOT to "file:///print.jpg", ImagePicker.choose(listOf(ImageSource.SCREENSHOT, ImageSource.API), p, { null }))
    }

    @Test fun skipsSourcesWithoutImage() = runBlocking {
        val p = product(og = "https://cdn/og.jpg")
        assertEquals(ImageSource.OPEN_GRAPH to "https://cdn/og.jpg", ImagePicker.choose(ImageSource.default, p, { null }))
    }

    @Test fun disabledSourcesAreNotUsed() = runBlocking {
        val p = product(api = "https://cdn/api.jpg", og = "https://cdn/og.jpg")
        assertEquals(ImageSource.OPEN_GRAPH to "https://cdn/og.jpg", ImagePicker.choose(listOf(ImageSource.OPEN_GRAPH), p, { null }))
        assertNull(ImagePicker.choose(emptyList(), p, { null }))
    }

    @Test fun screenshotIsOnlyTakenWhenItsTurnComes() = runBlocking {
        var shots = 0
        val shoot: suspend () -> String? = { shots++; "file:///novo.jpg" }
        assertEquals(ImageSource.API to "https://cdn/api.jpg", ImagePicker.choose(ImageSource.default, product(api = "https://cdn/api.jpg"), shoot))
        assertEquals(0, shots)
        assertEquals(ImageSource.SCREENSHOT to "file:///novo.jpg", ImagePicker.choose(ImageSource.default, product(), shoot))
        assertEquals(1, shots)
    }

    @Test fun nullWhenNothingServes() = runBlocking {
        assertNull(ImagePicker.choose(ImageSource.default, product(), { null }))
    }

    @Test fun parsesManagerKeys() {
        assertEquals(listOf(ImageSource.SCREENSHOT, ImageSource.API), ImageSource.fromKeys(listOf("screenshot", "x", "api", "screenshot")))
        assertEquals(emptyList<ImageSource>(), ImageSource.fromKeys(emptyList()))
    }
}

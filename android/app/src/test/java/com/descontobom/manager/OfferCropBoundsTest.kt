package com.descontobom.manager

import org.junit.Assert.*
import org.junit.Test

class OfferCropBoundsTest {
    @Test fun combinesProductAndPriceInSameScreenshot() {
        val photo = OfferCropBounds.Box(1, 100, 330, 560, 540)
        val price = OfferCropBounds.Box(1, 650, 300, 900, 390)
        assertEquals(OfferCropBounds.Box(1, 100, 300, 900, 540), OfferCropBounds.combined(photo, price))
    }
    @Test fun refusesDifferentScreensAndUnsafeAreas() {
        val photo = OfferCropBounds.Box(1, 100, 330, 560, 540)
        assertNull(OfferCropBounds.combined(photo, OfferCropBounds.Box(2, 650, 300, 900, 390)))
        assertNull(OfferCropBounds.combined(photo, OfferCropBounds.Box(1, 650, -1, 900, 390)))
        assertNull(OfferCropBounds.combined(OfferCropBounds.Box(1, 0, 0, 1000, 1000), photo))
        assertNull(OfferCropBounds.combined(photo, OfferCropBounds.Box(1, 200, 500, 100, 600)))
    }
}

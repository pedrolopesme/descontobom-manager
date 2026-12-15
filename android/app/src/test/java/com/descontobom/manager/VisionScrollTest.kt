package com.descontobom.manager

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class VisionScrollTest {
    @Test fun defaultsAndLimits() {
        assertEquals(2, VisionImport.scrollCount(null))
        assertEquals(0, VisionImport.scrollCount(VisionTimingOverrides(visionScrollCount = 0)))
        assertEquals(10, VisionImport.scrollCount(VisionTimingOverrides(visionScrollCount = 50)))
        assertEquals(0, VisionImport.scrollCount(VisionTimingOverrides(visionScrollCount = -1)))
    }
    @Test fun deserializesExistingAndNewStoreSettings() {
        val json = Json { ignoreUnknownKeys = true }
        assertEquals(2, VisionImport.scrollCount(json.decodeFromString<VisionTimingOverrides>("""{"settleMinMs":25000}""")))
        assertEquals(6, VisionImport.scrollCount(json.decodeFromString<VisionTimingOverrides>("""{"visionScrollCount":6}""")))
    }
}

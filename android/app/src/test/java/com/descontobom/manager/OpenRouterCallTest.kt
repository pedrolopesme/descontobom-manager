package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OpenRouterCallTest {
    @Test fun retriesOnlyTemporaryErrors() {
        assertTrue(OpenRouterCall.isRetryable(429))
        assertTrue(OpenRouterCall.isRetryable(503))
        assertFalse(OpenRouterCall.isRetryable(401))
        assertFalse(OpenRouterCall.isRetryable(400))
        assertFalse(OpenRouterCall.isRetryable(200))
    }

    @Test fun backoffGrowsAndHonorsRetryAfter() {
        assertEquals(3000, OpenRouterCall.waitMs(1, null, 0))
        assertEquals(6000, OpenRouterCall.waitMs(2, null, 0))
        assertEquals(12000, OpenRouterCall.waitMs(3, null, 0))
        assertEquals(5000, OpenRouterCall.waitMs(1, 5, 0))
        assertEquals(30000, OpenRouterCall.waitMs(1, 600, 0))   // Retry-After enorme é limitado a 30 s
    }
}

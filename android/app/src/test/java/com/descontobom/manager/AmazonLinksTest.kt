package com.descontobom.manager

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AmazonLinksTest {
    @Test fun followsIntentFallbackAndReturnsCanonicalProduct() = runBlocking {
        val start = "https://link.amazon/B05gEzKTT"
        val middle = "https://amzlinks.in/B05gEzKTT"
        val intent = "intent://www.amazon.com.br/foo/dp/B0CYM8T19D#Intent;scheme=https;package=com.amazon.mShop.android.shopping;S.browser_fallback_url=https%3A%2F%2Fwww.amazon.com.br%2Ffoo%2Fdp%2FB0CYM8T19D%3Ftag%3Doutro-20;end"
        val visited = mutableListOf<String>()
        val result = AmazonLinks.follow(start) { url ->
            visited += url
            when (url) { start -> AmazonLinks.Hop(302, middle); middle -> AmazonLinks.Hop(302, intent); else -> error("destino inesperado") }
        }
        assertEquals("https://www.amazon.com.br/dp/B0CYM8T19D", result)
        assertEquals(listOf(start, middle), visited)
    }
    @Test fun rejectsForeignDestinationsAndRedirectLoops() = runBlocking {
        assertNull(AmazonLinks.follow("https://link.amazon/abc") { AmazonLinks.Hop(302, "https://evil.example/dp/B0CYM8T19D") })
        assertNull(AmazonLinks.follow("https://link.amazon/abc") { AmazonLinks.Hop(302, "/abc") })
        assertNull(AmazonLinks.follow("https://link.amazon/abc") { AmazonLinks.Hop(302, "intent://evil.example/dp/B0CYM8T19D#Intent;scheme=https;end") })
    }
    @Test fun preservesShortLinkParametersAndUsesAmazonStore() {
        val url = "https://link.amazon/B05gEzKTT?ref=abc%2Bdef"
        assertEquals(url, UrlUtils.sanitize(url))
        val amazon = LocalConfig.knownStores.first { it.domain == "amazon.com.br" }
        assertTrue(amazon.matches("link.amazon"))
        assertTrue(amazon.matches("amzlinks.in"))
    }
}

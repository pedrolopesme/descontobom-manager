package com.descontobom.manager

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class LiveStoreConfigTest {
    private val product = Product(
        id="1", name="Produto", fullPrice=100.0, discountedPrice=80.0, picture="",
        url="https://www.amazon.com.br/dp/B000000001", originalUrl="https://amzn.to/abc",
        description="", rating=0.0, ratingCount=0, storeDomain="amazon.com.br"
    )
    @Test fun changingStoreStateAppliesToAlreadyExtractedProduct() {
        val active = LocalConfig(stores=listOf(StoreEntry("Amazon", "amazon.com.br", aliases=listOf("amzn.to"))))
        val disabled = active.withStore("amazon.com.br") { it.copy(enabled=false) }
        assertTrue(active.allowsProduct(product))
        assertFalse(disabled.allowsProduct(product))
        assertTrue(active.allowsProduct(product))
    }
    @Test fun publisherBlocksBeforeNetworkForDisabledStore() = runBlocking {
        val publisher = Publisher("https://example.invalid", "key")
        val error = publisher.publish(product, isAllowed={ false })
        assertTrue(error!!.contains("desativada"))
    }
}

package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShopeeShortLinkTest {
    @Test fun identifiesShopeeShortDomains() {
        val store = LocalConfig.knownStores.first { it.domain == "shopee.com.br" }
        assertTrue(store.matches("br.shp.ee"))
        assertTrue(ShopeeApi.handles("br.shp.ee"))
        assertTrue(ShopeeApi.handles("s.shopee.com.br"))
        assertFalse(ShopeeApi.handles("shp.ee.example.com"))
        assertEquals("58223995715", ShopeeApi.itemId("https://shopee.com.br/product/941406181/58223995715"))
    }
}

package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShopeeShortLinkTest {
    @Test fun shortDomainPublishesAsShopee() {
        assertEquals("shopee.com.br", LocalConfig.canonicalDomain("br.shp.ee"))
        assertEquals("shopee.com.br", LocalConfig.canonicalDomain("shopee.com.br"))
        assertEquals("amazon.com.br", LocalConfig.canonicalDomain("www.amazon.com.br"))
        assertEquals("loja-desconhecida.com", LocalConfig.canonicalDomain("loja-desconhecida.com"))
    }

    @Test fun identifiesShopeeShortDomains() {
        val store = LocalConfig.knownStores.first { it.domain == "shopee.com.br" }
        assertTrue(store.matches("br.shp.ee"))
        assertTrue(ShopeeApi.handles("br.shp.ee"))
        assertTrue(ShopeeApi.handles("s.shopee.com.br"))
        assertFalse(ShopeeApi.handles("shp.ee.example.com"))
        assertEquals("58223995715", ShopeeApi.itemId("https://shopee.com.br/product/941406181/58223995715"))
    }
}

class ShopeeAffiliateGuardTest {
    @Test fun productDefaultsToUnverified() {
        val p = Product(id = "", name = "x", fullPrice = 10.0, discountedPrice = 10.0, picture = "", url = "https://br.shp.ee/abc", originalUrl = "https://br.shp.ee/abc", description = "", rating = 0.0, ratingCount = 0, storeDomain = "br.shp.ee")
        assertFalse(p.affiliateVerified)
        assertTrue(p.copy(affiliateVerified = true).affiliateVerified)
    }
}

class ShopeeAffiliateGuardTest {
    @Test fun productDefaultsToUnverified() {
        val p = Product(id = "", name = "x", fullPrice = 10.0, discountedPrice = 10.0, picture = "", url = "https://br.shp.ee/abc", originalUrl = "https://br.shp.ee/abc", description = "", rating = 0.0, ratingCount = 0, storeDomain = "br.shp.ee")
        assertFalse(p.affiliateVerified)
        assertTrue(p.copy(affiliateVerified = true).affiliateVerified)
    }
}

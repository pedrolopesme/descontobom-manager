package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ShopeeVisionTest {
    @Test fun preservesAffiliateLinkAndUsesVisiblePriceAndDescription() {
        val api = Product(id = "", name = "Tênis", fullPrice = 100.0, discountedPrice = 80.0, picture = "img", url = "https://s.shopee.com.br/afiliado", originalUrl = "https://shp.ee/exemplo", description = "Tênis", rating = 4.5, ratingCount = 0, storeDomain = "shopee.com.br", imageApi = "img", affiliateVerified = true)
        val visual = api.copy(fullPrice = 90.0, discountedPrice = 60.0, url = "https://shopee.com.br/produto", description = "Descrição detalhada do produto", coupon = "Cupom de 10%", affiliateVerified = false)
        val result = StoreApiVision.merge(api, visual)
        assertEquals(60.0, result.discountedPrice, 0.0)
        assertEquals(90.0, result.fullPrice, 0.0)
        assertEquals("Descrição detalhada do produto", result.description)
        assertEquals("Cupom de 10%", result.coupon)
        assertEquals(api.url, result.url)
        assertEquals(api.imageApi, result.imageApi)
        assertTrue(result.affiliateVerified)
    }
    @Test fun doesNotMixApiOriginalPriceWithDifferentVisibleOffer() {
        val api = Product(id = "", name = "Produto", fullPrice = 100.0, discountedPrice = 80.0, picture = "", url = "a", originalUrl = "b", description = "Descrição da API", rating = 0.0, ratingCount = 0, storeDomain = "shopee.com.br")
        val result = StoreApiVision.merge(api, api.copy(fullPrice = 60.0, discountedPrice = 60.0, description = ""))
        assertEquals(60.0, result.fullPrice, 0.0)
        assertEquals("Descrição da API", result.description)
    }
}

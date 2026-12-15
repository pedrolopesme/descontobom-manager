package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AliExpressVisionTest {
    @Test fun usesPagePriceAndKeepsAffiliateLinkAndImage() {
        val api = Product(id = "", name = "Produto", fullPrice = 200.0, discountedPrice = 150.0, picture = "foto", url = "https://s.click.aliexpress.com/afiliado", originalUrl = "https://aliexpress.com/item/1234567890.html", description = "Produto", rating = 4.5, ratingCount = 0, storeDomain = "aliexpress.com", imageApi = "foto")
        val visual = api.copy(fullPrice = 100.0, discountedPrice = 75.0, url = "https://aliexpress.com/produto", description = "Descrição mais completa do produto", coupon = "Cupom de desconto")
        val result = StoreApiVision.merge(api, visual)
        assertEquals(75.0, result.discountedPrice, 0.0)
        assertEquals(100.0, result.fullPrice, 0.0)
        assertEquals(api.url, result.url)
        assertEquals(api.imageApi, result.imageApi)
        assertEquals(visual.description, result.description)
        assertEquals(visual.coupon, result.coupon)
    }
    @Test fun recognizesAffiliateSubdomains() {
        assertTrue(AliExpressApi.handles("s.click.aliexpress.com"))
        assertTrue(AliExpressApi.handles("aliexpress.com"))
    }
}

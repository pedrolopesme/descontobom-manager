package com.descontobom.manager

import org.jsoup.Jsoup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AmazonPriceTest {
    // Layout "Compra única": o preço por unidade vem num span.a-price (sem a-text-price) antes do preço do produto.
    private val html = """<html><body><div id="corePrice_feature_div">
        <span class="a-size-small">(<span class="a-price" data-a-size="b"><span class="a-offscreen">R${'$'}0,03</span><span aria-hidden="true">R${'$'}0,03</span></span> / milímetro)</span>
        <span class="a-price"><span class="a-offscreen">R${'$'}22,90</span></span>
        </div></body></html>"""

    @Test fun ignoresUnitPrice() {
        val data = AmazonPage.read(Jsoup.parse(html))
        assertEquals(22.90, data.price!!, 0.001)
    }

    @Test fun priceToPayStillWins() {
        val page = """<div id="corePriceDisplay_desktop_feature_div"><span class="priceToPay"><span class="a-offscreen">R${'$'}22,90</span></span></div>"""
        assertEquals(22.90, AmazonPage.read(Jsoup.parse(page)).price!!, 0.001)
    }

    private fun product(price: Double, full: Double) = Product(id = "", name = "x", fullPrice = full, discountedPrice = price, picture = "", url = "u", originalUrl = "u", description = "", rating = 0.0, ratingCount = 0, storeDomain = "amazon.com.br")

    @Test fun rejectsAbsurdPrices() {
        assertFalse(priceLooksValid(product(0.03, 36.90)))
        assertFalse(priceLooksValid(product(0.50, 0.50)))
        assertFalse(priceLooksValid(product(5.0, 200.0)))
        assertTrue(priceLooksValid(product(22.90, 36.90)))
        assertTrue(priceLooksValid(product(10.0, 10.0)))
    }
    @Test fun amazonHtmlCorrectsHallucinatedOriginalPrice() {
        val html = """<div id="corePriceDisplay_desktop_feature_div"><span class="priceToPay"><span class="a-offscreen">R${'$'} 4.776,67</span></span><span class="basisPrice"><span class="a-price a-text-price"><span class="a-offscreen">R${'$'} 6.799,00</span></span></span></div>"""
        val data = AmazonPage.read(Jsoup.parse(html))
        val (current, full) = amazonOfferPrices(4776.67, 56799.0, data.price, data.fullPrice)
        assertEquals(4776.67, current, 0.001)
        assertEquals(6799.0, full, 0.001)
    }
    @Test fun doesNotCombinePricesFromDifferentOffers() {
        assertEquals(5000.0 to 5000.0, amazonOfferPrices(5000.0, 8000.0, 4776.67, 6799.0))
        assertEquals(4776.67 to 4776.67, amazonOfferPrices(4776.67, 56799.0, 4776.67, null))
    }
}

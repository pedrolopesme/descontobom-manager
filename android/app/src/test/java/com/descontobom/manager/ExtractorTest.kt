package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ExtractorTest {
    private val settings = Defaults.settings

    @Test fun readsJsonLdProduct() {
        val html = """<html><head><script type="application/ld+json">
          {"@type":"Product","name":"Fone X","image":["https://img/x.jpg"],
           "offers":{"@type":"Offer","price":"199.90"},
           "aggregateRating":{"ratingValue":"4.5","reviewCount":"12"}}
          </script></head></html>"""
        val p = ProductExtractor.parse(html, "https://www.kabum.com.br/produto/1?utm_source=a", "orig", settings)
        assertNotNull(p)
        assertEquals("Fone X", p!!.name)
        assertEquals(199.90, p.discountedPrice, 0.001)
        assertEquals("kabum.com.br", p.storeDomain)
        assert(p.url.startsWith("https://www.awin1.com/cread.php?awinmid=17729"))
    }

    @Test fun readsGraphWithAggregateOffer() {
        val html = """<script type="application/ld+json">{"@graph":[{"@type":"Product","name":"A","image":"https://i/a.jpg",
          "offers":{"@type":"AggregateOffer","lowPrice":80,"highPrice":100}}]}</script>"""
        val p = ProductExtractor.parse(html, "https://loja.com/a", "o", settings)!!
        assertEquals(100.0, p.fullPrice, 0.001)
        assertEquals(0.2, p.discountPercentage, 0.001)
    }

    @Test fun rejectsPageWithoutPrice() {
        assertNull(ProductExtractor.parse("<html><title>x</title></html>", "https://a.com/x", "o", settings))
    }

    @Test fun amazonUrlIsReducedToAsinAndTagged() {
        assertEquals("https://www.amazon.com.br/dp/B0ABCDEFGH", UrlUtils.sanitize("https://www.amazon.com.br/Nome/dp/B0ABCDEFGH/ref=x?tag=y"))
        assertEquals("https://www.amazon.com.br/dp/B0ABCDEFGH?tag=descontobom06-20",
            Affiliate.apply("https://www.amazon.com.br/dp/B0ABCDEFGH", "amazon.com.br", settings))
    }

    @Test fun priceParsing() {
        assertEquals(1299.90, UrlUtils.parsePrice("R$ 1.299,90")!!, 0.001)
        assertEquals(199.9, UrlUtils.parsePrice("199.90")!!, 0.001)
    }

    @Test fun fnvMatchesGoImplementation() {
        // FNV-1a 32 bits de "a" = e40c292c
        assertEquals("e40c292c", UrlUtils.fnv1a("a"))
    }

    @Test fun readsAmazonHtmlWithoutJsonLd() {
        val html = """<html><body>
          <span id="productTitle"> Echo Dot 5a geração </span>
          <img id="landingImage" src="https://m.media-amazon.com/images/I/x.jpg" data-old-hires="https://m.media-amazon.com/images/I/big.jpg">
          <span class="a-price a-text-price"><span class="a-offscreen">R$ 449,00</span></span>
          <span class="a-price priceToPay"><span class="a-offscreen">R$ 349,00</span></span>
          <span id="acrPopover" title="4,6 de 5 estrelas"></span>
          <span id="acrCustomerReviewText">1.234 avaliações</span>
        </body></html>"""
        val p = ProductExtractor.parse(html, "https://www.amazon.com.br/dp/B08KJG4NPW", "o", settings)!!
        assertEquals("Echo Dot 5a geração", p.name)
        assertEquals(349.0, p.discountedPrice, 0.001)
        assertEquals(449.0, p.fullPrice, 0.001)
        assertEquals("https://m.media-amazon.com/images/I/big.jpg", p.picture)
        assertEquals(4.6, p.rating, 0.001)
        assertEquals(1234, p.ratingCount)
        assertEquals("https://www.amazon.com.br/dp/B08KJG4NPW?tag=descontobom06-20", p.url)
    }
}

package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlUtilsTest {
    @Test fun mercadoLivreAffiliateListingRetainsSelectionParameters() {
        val url = "https://lista.mercadolivre.com.br/_Container_aff-list-26?is_affiliate=true&matt_tool=56979161&utm_source=telegram&glk=e04c03"
        assertTrue(UrlUtils.isMercadoLivreAffiliateListing(url))
        assertEquals(url, UrlUtils.sanitize(url))
        assertFalse(UrlUtils.isMercadoLivreAffiliateListing("https://evil.com/_Container_aff-list-26"))
        assertFalse(UrlUtils.isMercadoLivreAffiliateListing("https://www.mercadolivre.com.br/product/p/MLB123"))
    }
    @Test fun mercadoLivreProductKeepsSelectedVariation() {
        val url = "https://produto.mercadolivre.com.br/MLB-7223217402-produto-_JM?searchVariation=197875949874&utm_source=telegram"
        assertEquals("https://produto.mercadolivre.com.br/MLB-7223217402-produto-_JM?searchVariation=197875949874", UrlUtils.sanitize(url))
    }
    @Test fun mercadoLivreProductRetainsListingIdFromFragment() {
        val url = "https://www.mercadolivre.com.br/produto/p/MLB64105340?pdp_filters=deal%3AMLB1717799-1#position=9&wid=MLB123456789&sid=search"
        assertEquals("https://www.mercadolivre.com.br/produto/p/MLB64105340?pdp_filters=deal%3AMLB1717799-1&pdp_filters=item_id%3AMLB123456789", UrlUtils.sanitize(url))
    }
    @Test fun magaluAffiliateLinkIsDetectedEvenAfterSanitize() {
        val raw = "https://www.magazineluiza.com.br/conjunto-palmeiras-avanti-alviverde-dourado-d-italia-panelas/divulgador/oferta/kf95j02965/pb/ofer/"
        assertTrue(UrlUtils.isMagaluAffiliatePage(raw))
        assertTrue(UrlUtils.isMagaluAffiliatePage(UrlUtils.sanitize(raw + "?utm_source=x")!!))
    }

    @Test fun magaluProductPageIsNotAffiliateLink() {
        assertFalse(UrlUtils.isMagaluAffiliatePage("https://www.magazineluiza.com.br/conjunto-palmeiras/p/kf95j02965/cj/cjpn/"))
        assertFalse(UrlUtils.isMagaluAffiliatePage("https://www.amazon.com.br/dp/B0ABCDEFGH"))
        assertFalse(UrlUtils.isMagaluAffiliatePage(""))
    }

    @Test fun magaluAffiliatePageBecomesProductUrl() {
        val raw = "https://www.magazineluiza.com.br/churrasqueira-galvanizada-c-grelha-portatil-aco-anti-corte-maga-prime/divulgador/oferta/hd770j64jh/fj/lhas?promoter_id=3032777&partner_id=3440"
        val expected = "https://www.magazineluiza.com.br/churrasqueira-galvanizada-c-grelha-portatil-aco-anti-corte-maga-prime/p/hd770j64jh/fj/lhas/"
        assertEquals(expected, UrlUtils.magaluProductUrl(raw))
        assertEquals(expected, UrlUtils.sanitize(raw))
        assertNull(UrlUtils.magaluProductUrl("https://www.magazineluiza.com.br/x/p/hd770j64jh/fj/lhas/"))
    }

    @Test fun magaluShortLinkIsDetected() {
        assertTrue(UrlUtils.isMagaluShortLink("https://divulgadormagalu.com/d04vqpu"))
        assertFalse(UrlUtils.isMagaluShortLink("https://www.magazineluiza.com.br/x/p/a/b/c/"))
    }
}

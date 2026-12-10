package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlUtilsTest {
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

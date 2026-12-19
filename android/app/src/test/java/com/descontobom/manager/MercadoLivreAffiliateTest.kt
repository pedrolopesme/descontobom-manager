package com.descontobom.manager

import org.junit.Assert.*
import org.junit.Test

class MercadoLivreAffiliateTest {
    @Test fun removesTrackingButKeepsListingSelection() {
        assertEquals("https://www.mercadolivre.com.br/item/p/MLB12345678?pdp_filters=item_id%3AMLB123456789", MercadoLivreAffiliate.cleanProductUrl("https://www.mercadolivre.com.br/item/p/MLB12345678?pdp_filters=item_id%3AMLB123456789&utm_source=other&ref=partner"))
    }
    @Test fun rejectsPartnerAndOtherDomains() {
        assertNull(MercadoLivreAffiliate.cleanProductUrl("https://www.mercadolivre.com.br/social/alguem?ref=abc"))
        assertNull(MercadoLivreAffiliate.cleanProductUrl("https://mercadolivre.com.br.evil.example/item/p/MLB12345678"))
    }
    @Test fun acceptsOnlyGeneratedHttpsShortLink() {
        assertEquals("https://meli.la/1BYPTq1", MercadoLivreAffiliate.generatedUrl("https://meli.la/1BYPTq1"))
        assertNull(MercadoLivreAffiliate.generatedUrl("https://meli.la.evil.example/1BYPTq1"))
        assertNull(MercadoLivreAffiliate.generatedUrl("http://meli.la/1BYPTq1"))
    }
}

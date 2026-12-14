package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Test

class MagaluAffiliateTest {
    private val s = Defaults.settings

    @Test fun matchesOfficialGeneratorOutput() {
        // Saída real de POST /api/v1/links/generate (web_affiliate_url) para a loja magazinedescontobomon, com utm do gerador.
        val settings = s + mapOf("magalu_utm_source" to "instagram", "magalu_utm_medium" to "stories", "magalu_utm_campaign" to "divulgacao_influencer")
        assertEquals(
            "https://www.magazineluiza.com.br/smartphone-samsung-galaxy-s24/p/238478200/te/s245/?seller_id=abc&partner_id=3440&promoter_id=5026011&utm_campaign=divulgacao_influencer&utm_source=instagram&utm_medium=stories",
            Affiliate.magalu("https://www.magazineluiza.com.br/smartphone-samsung-galaxy-s24/p/238478200/te/s245/?utm_source=x&seller_id=abc", settings),
        )
    }

    @Test fun addsPartnerToCleanUrl() {
        assertEquals(
            "https://www.magazineluiza.com.br/tv/p/abc123/ev/?partner_id=3440&promoter_id=5026011&utm_campaign=ofertas&utm_source=descontobom&utm_medium=site",
            Affiliate.apply("https://www.magazineluiza.com.br/tv/p/abc123/ev/", "magazineluiza.com.br", s),
        )
    }

    @Test fun replacesForeignPromoterAndIsIdempotent() {
        val once = Affiliate.magalu("https://www.magazineluiza.com.br/x/p/1/ab/?promoter_id=999&partner_id=1", s)
        assertEquals(once, Affiliate.magalu(once, s))
        assertEquals(true, "promoter_id=5026011" in once && "promoter_id=999" !in once)
    }
}

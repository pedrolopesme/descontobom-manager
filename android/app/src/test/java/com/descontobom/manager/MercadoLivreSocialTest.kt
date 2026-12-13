package com.descontobom.manager

import org.junit.Assert.*
import org.junit.Test

class MercadoLivreSocialTest {
    @Test fun recognizesSocialButNotProduct() {
        assertTrue(UrlUtils.isMercadoLivrePartnerPage("https://www.mercadolivre.com.br/social/pp20250311151339?matt_tool=123"))
        assertFalse(UrlUtils.isMercadoLivrePartnerPage("https://www.mercadolivre.com.br/tablet/p/MLB47832146"))
    }

    @Test fun rejectsPartnerAndVerificationAsTheProduct() {
        assertNull(VisionImport.productFromClick("https://www.mercadolivre.com.br/social/abc"))
        assertNull(VisionImport.productFromClick("https://www.mercadolivre.com.br/account-verification"))
        assertEquals("https://www.mercadolivre.com.br/tablet/p/MLB47832146", VisionImport.productFromClick("https://www.mercadolivre.com.br/tablet/p/MLB47832146"))
    }
}

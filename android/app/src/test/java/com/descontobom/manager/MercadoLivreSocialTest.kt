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
    @Test fun preservesAllEncodedParametersOfSocialOffer() {
        val url = "https://www.mercadolivre.com.br/social/pp20250311151339?matt_word=pp20250311151339&matt_tool=70540603&forceInApp=true&ref=BBf4f7%2BuACHMZ4aLPOmgQVUmZcYksYMCqOiz%2BPs7X90Qb9hHzx0WUzcRRxGucgHjc7CfAH17gltDweMWV1DVnSXkMiVqnTTz%2FgS0HXqSHD%2BQssPkWLzd950oCoo8xCAwXQK4HoqO1Q7T%2BdGP4aHVhprvstHL3xMs3Z%2B7mySreFmCVhSHys%2BVp2cG82Y25AxrgqKW6GHPE%2BTkhIX%2FoUDWQRhJjkXjlbgXuZ1f1o8YHOyYwVTXsgqptdRRtLAE8mSu%2F3WzMg%3D%3D"
        assertEquals(url, UrlUtils.sanitize(url))
        assertEquals(url, UrlUtils.sanitize("$url#fragmento"))
    }

    @Test fun productUrlsStillRemoveTrackingButKeepItemId() {
        val url = "https://www.mercadolivre.com.br/tablet/p/MLB47832146?utm_source=test&wid=MLB123&ref=affiliate"
        assertEquals("https://www.mercadolivre.com.br/tablet/p/MLB47832146?wid=MLB123", UrlUtils.sanitize(url))
    }
}

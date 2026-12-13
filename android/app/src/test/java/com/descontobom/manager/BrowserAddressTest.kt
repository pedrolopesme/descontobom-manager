package com.descontobom.manager

import org.junit.Assert.*
import org.junit.Test

class BrowserAddressTest {
    @Test fun recognizesFirefoxComposeUrlBox() {
        assertTrue(BrowserAddress.isFirefoxUrlBox("ADDRESSBAR_URL_BOX"))
        assertTrue(BrowserAddress.isFirefoxUrlBox("org.mozilla.firefox:id/ADDRESSBAR_URL_BOX"))
        assertFalse(BrowserAddress.isFirefoxUrlBox("ADDRESSBAR_HORIZONTAL_DIVIDER"))
    }
    @Test fun readsFullAddressAndRejectsTruncatedOrNonUrls() {
        val url = "https://www.mercadolivre.com.br/relogio/p/MLB12345678?wid=MLB123"
        assertEquals(url, BrowserAddress.normalize(url))
        assertEquals("https://mercadolivre.com.br/relogio/p/MLB12345678", BrowserAddress.normalize(" mercadolivre.com.br/relogio/p/MLB12345678 "))
        assertNull(BrowserAddress.normalize("mercadolivre.com.br/relo…"))
        assertNull(BrowserAddress.normalize("Pesquisar ou digitar endereço"))
    }
}

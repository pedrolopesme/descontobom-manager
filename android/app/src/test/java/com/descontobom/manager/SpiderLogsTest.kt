package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SpiderLogsTest {
    @Test fun preservesCompleteOfferUrlOnlyForUnregisteredStore() {
        val url = "https://minhaloja.natura.com/p?variant=123&tracking=123e4567-e89b-42d3-a456-426614174000#detalhes"
        val msg = "ERRO ao publicar: loja minhaloja.natura.com não cadastrada no site; URL da promoção: $url (lojas conhecidas: natura.com.br)"
        assertTrue(SpiderLogs.redactMessage(msg).contains(url))
        assertEquals("GET https://minhaloja.natura.com/p", SpiderLogs.redactMessage("GET $url"))
    }
}

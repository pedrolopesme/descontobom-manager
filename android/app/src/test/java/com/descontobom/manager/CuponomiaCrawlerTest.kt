package com.descontobom.manager

import com.descontobom.manager.crawlers.CuponomiaCrawler
import org.junit.Assert.*
import org.junit.Test

class CuponomiaCrawlerTest {
    private val html = """<html><body><li data-test-id="coupon-list-item" data-type="code"><div class="item-desc">15% em itens selecionados</div><span class="js-itemCode">TESTE15</span><script>ignore</script></li><li data-test-id="coupon-list-item" data-type="offer">Sem código</li></body></html>"""
    @Test fun extractsOnlyCouponCardsAndChecksAiCodes() {
        val cards = CuponomiaCrawler.cards(html)
        assertEquals(1, cards.size)
        assertFalse(cards[0].contains("<script"))
        val result = CuponomiaCrawler.parse("""{"cupons":[{"codigo":"TESTE15","descricao":"15% em itens selecionados"},{"codigo":"INVENTADO"}]}""", cards)
        assertEquals(1, result.size)
        assertTrue(result[0].toString().contains("15% em itens selecionados"))
    }
    @Test fun rejectsOtherDomains() {
        assertTrue(CuponomiaCrawler.allowedUrl("https://www.cuponomia.com.br/desconto/mercado-livre"))
        assertFalse(CuponomiaCrawler.allowedUrl("https://cuponomia.com.br.exemplo.com/"))
        assertFalse(CuponomiaCrawler.allowedUrl("http://cuponomia.com.br/"))
    }
}

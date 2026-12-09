package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TaggingTest {
    private fun slugs(price: Double, full: Double) = Tagging.static(price, full).map { it.slug }

    @Test fun halfPriceGetsBigDiscountTag() {
        assertTrue("50-porcento-off" in slugs(50.0, 100.0))
        assertTrue("50-porcento-off" in slugs(29.99, 59.98))     // a divisão dá 0,4999…: ainda é metade
        assertTrue("50-porcento-off" in slugs(40.0, 100.0))
    }

    @Test fun lessThanHalfDoesNotGetIt() {
        assertTrue("50-porcento-off" !in slugs(51.0, 100.0))
        assertTrue("50-porcento-off" !in slugs(100.0, 100.0))     // sem preço original
    }

    @Test fun cheapItemsAreFindings() {
        assertTrue("achadinhos" in slugs(19.9, 19.9))
        assertTrue("achadinhos" !in slugs(20.5, 30.0))
    }

    @Test fun bigDiscountSurvivesTheTagCap() {
        val page = (1..8).map { Tag("T$it", "t$it") }
        val merged = Tagging.merge(Tagging.static(40.0, 100.0), page)
        assertEquals("50-porcento-off", merged.first().slug)
        assertEquals(8, merged.size)
    }

    @Test fun amazonTags() {
        assertEquals(listOf("amazon-prime", "frete-gratis"), Tagging.amazon(true, true, emptyList()).map { it.slug })
        assertEquals(listOf("amazon-prime"), Tagging.amazon(false, false, listOf("Entrega GRÁTIS para membros Prime")).map { it.slug })
        assertEquals(emptyList<String>(), Tagging.amazon(false, false, listOf("Mais vendido")).map { it.slug })
    }
}

package com.descontobom.manager

import org.junit.Assert.*
import org.junit.Test

class DecisionCategoriesTest {
    private val categories = listOf(SiteCategory(1, "Eletrônicos", "eletronicos", "Telefones"), SiteCategory(2, "Casa", "casa"), SiteCategory(3, "Moda", "moda"))
    @Test fun selectsAtMostTwoConfidentCategories() {
        val body = """{"answers":{"category_1":{"noul":0.92},"category_2":{"noul":0.81},"category_3":{"noul":0.99}}}"""
        assertEquals(listOf(3, 1), Editor.parseDecisionCategories(body, categories))
    }
    @Test fun rejectsIncompleteOrInvalidAnswers() {
        assertNull(Editor.parseDecisionCategories("""{"answers":{"category_1":{"noul":0.99}}}""", categories))
        assertNull(Editor.parseDecisionCategories("not json", categories))
    }
    @Test fun preservesUncertainty() {
        val body = """{"answers":{"category_1":{"noul":0.3},"category_2":{"noul":0.5},"category_3":{"noul":0.79}}}"""
        assertEquals(emptyList<Int>(), Editor.parseDecisionCategories(body, categories))
    }
    @Test fun identifiesJevAliases() {
        assertTrue(Editor.isDecisionModel("typesafe/jev-1.14"))
        assertTrue(Editor.isDecisionModel("~typesafe/jev-latest"))
        assertFalse(Editor.isDecisionModel("google/gemini-2.5-flash-lite"))
    }
}

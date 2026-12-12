package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CategoryClassificationTest {
    private val categories = listOf(SiteCategory(1, "Eletrônicos", "eletronicos"), SiteCategory(2, "Casa", "casa"))

    @Test fun onlyKnownCategoriesAreAcceptedAndDeduplicated() {
        val result = Editor.parseClassification("""{"response":{"categories":[1,"2",1,999],"tags":["Notebook"]}}""", categories, true)!!
        assertEquals(listOf(1, 2), result.categoryIds)
        assertEquals(listOf("Notebook"), result.tags.map { it.name })
    }

    @Test fun missingCategoryArrayIsNotASuccessfulClassification() {
        assertNull(Editor.parseClassification("""{"response":{"tags":["Notebook"]}}""", categories, true))
    }

    @Test fun tagsAreNotMistakenForCategories() {
        val result = Editor.parseClassification("""{"response":{"categories":[999],"tags":["Casa"]}}""", categories, false)!!
        assertEquals(emptyList<Int>(), result.categoryIds)
        assertEquals(emptyList<Tag>(), result.tags)
    }
}

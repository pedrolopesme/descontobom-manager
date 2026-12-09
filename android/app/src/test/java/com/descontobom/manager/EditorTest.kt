package com.descontobom.manager

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EditorTest {
    @Test fun readsResponseArrayAndString() {
        val arr = Editor.responseOf("```json\n{ \"response\": [\"Fritadeira\", \"Eletroportátil\"] }\n```")
        assertEquals(2, (arr as JsonArray).size)
        assertEquals("oi", (Editor.responseOf("texto { \"response\": \"oi\" } fim") as JsonPrimitive).content)
        assertNull(Editor.responseOf("sem json"))
    }

    @Test fun cleanHtmlKeepsAllowedTagsOnly() {
        val html = Editor.cleanHtml("```html\n<h2 onclick=\"x()\">Título</h2><script>alert(1)</script><p>Texto <strong>forte</strong></p><iframe src=\"https://x\"></iframe>\n```")
        assertTrue("<h2>Título</h2>" in html)
        assertTrue("<strong>forte</strong>" in html)
        assertTrue("script" !in html && "iframe" !in html && "onclick" !in html && "alert" !in html)
    }
}

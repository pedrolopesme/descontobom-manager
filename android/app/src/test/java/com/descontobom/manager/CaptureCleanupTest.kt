package com.descontobom.manager

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CaptureCleanupTest {
    @get:Rule val temp = TemporaryFolder()

    @Test fun removesOnlyBrowserCapturesAndPreservesVisiblePreview() {
        val dir = temp.newFolder("captures")
        val raw = File(dir, "chrome-123-1.jpg").apply { writeText("raw") }
        val preview = File(dir, "chrome-123-1-oferta.jpg").apply { writeText("preview") }
        val button = File(dir, "botao.jpg").apply { writeText("button") }
        val whatsapp = File(dir, "wa-message.jpg").apply { writeText("wa") }
        val other = File(dir, "document.txt").apply { writeText("other") }
        val result = CaptureCleanup.clean(dir, listOf("file://${preview.absolutePath}"))
        assertEquals(2, result.files)
        assertFalse(raw.exists())
        assertFalse(button.exists())
        assertTrue(preview.exists())
        assertTrue(whatsapp.exists())
        assertTrue(other.exists())
        assertEquals(1, CaptureCleanup.clean(dir).files)
        assertFalse(preview.exists())
    }

    @Test fun rawCleanupDoesNotRemoveOfferCrop() {
        val dir = temp.newFolder("raw")
        val raw = File(dir, "chrome-a-1.jpg").apply { writeText("raw") }
        val page = File(dir, "chrome-a-1-page.jpg").apply { writeText("page") }
        val crop = File(dir, "chrome-a-1-oferta.jpg").apply { writeText("crop") }
        CaptureCleanup.removeRaw(listOf(raw), page)
        assertFalse(raw.exists())
        assertFalse(page.exists())
        assertTrue(crop.exists())
    }
}

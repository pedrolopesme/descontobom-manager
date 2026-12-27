package com.descontobom.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExtensionConfirmationTest {
    @Test fun detectsConfirmedAndDuplicateSubmissions() {
        assertEquals(99L, extensionSubmissionId("Oferta enviada! Acompanhe no Manager. Envio #99"))
        assertEquals(25L, extensionSubmissionId("Este produto já estava na fila de processamento. Envio #25"))
    }
    @Test fun ignoresHistoryAndIncompleteMessages() {
        assertNull(extensionSubmissionId("Envio #99"))
        assertNull(extensionSubmissionId("Oferta enviada!"))
        assertNull(extensionSubmissionId("Falha ao enviar. Envio #99"))
    }
}

package com.descontobom.manager

import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** A extensão faz a captura; o Manager prepara e publica a oferta de forma assíncrona. */
internal object BrowserExtension {
    data class Outcome(val queueId: Long? = null, val error: String? = null)

    suspend fun publish(ctx: Context, url: String): Outcome {
        val svc = ChromeControlService.instance ?: return Outcome(error = "Acessibilidade indisponível")
        val submission = VisionImport.browser.withLock {
            ChromeControlService.browserPkg = ChromeControlService.FIREFOX
            try {
                val settings = AppSettings.load(ctx)
                val timings = LocalConfig.load(ctx).storeFor(UrlUtils.host(url))?.visionTimingOverrides?.applyTo(settings.visionTimings) ?: settings.visionTimings
                ChromeCapture.openAndSettle(svc, url, timings)?.let { return@withLock Outcome(error = it) }
                if (!svc.clickByText("Mais opções", true) && !svc.clickByText("More options", true)) return@withLock Outcome(error = "Menu do Firefox não encontrado")
                delay(700)
                if (!svc.clickByText("Extensões", true) && !svc.clickByText("Extensions", true)) return@withLock Outcome(error = "Menu de extensões não encontrado")
                delay(700)
                if (!svc.clickLastExactText("Enviar oferta para o DescontoBom")) return@withLock Outcome(error = "Extensão DescontoBom não encontrada no Firefox")
                delay(1200)
                ChromeControlService.resetExtensionConfirmation()
                if (!svc.clickByText("Ler e enviar oferta")) return@withLock Outcome(error = "Botão da extensão não encontrado")
                PipelineState.log("Extensão: capturando e enviando a oferta")
                val result = withTimeoutOrNull(240_000L) {
                    while (true) {
                        delay(1000)
                        val active = ChromeControlService.instance ?: continue
                        val text = withTimeoutOrNull(2_000L) { active.extensionSubmissionText() }.orEmpty()
                        val id = extensionSubmissionId(text)
                        if (id != null) return@withTimeoutOrNull Outcome(queueId = id)
                        val error = extensionSubmissionError(text)
                        if (error != null) return@withTimeoutOrNull Outcome(error = error)
                    }
                    @Suppress("UNREACHABLE_CODE") Outcome(error = "Extensão não respondeu")
                }
                result ?: Outcome(error = "Tempo de captura esgotado; confira a fila antes de reenviar")
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) { Outcome(error = "Extensão: ${e.message}") }
            finally {
                ChromeControlService.stopExtensionConfirmation()
                withContext(NonCancellable) {
                    val active = ChromeControlService.instance ?: svc
                    runCatching { active.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK); delay(400) }
                    runCatching { withTimeoutOrNull(12_000) { active.closeFirefoxTabs() } }
                    runCatching { ctx.startActivity(Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
                }
            }
        }
        return submission
    }
}

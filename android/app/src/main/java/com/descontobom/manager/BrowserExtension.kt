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
import okhttp3.Request
import org.json.JSONObject

/** A extensão faz a captura; o Manager prepara e publica a oferta de forma assíncrona. */
internal object BrowserExtension {
    data class Outcome(val siteUrl: String? = null, val error: String? = null)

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
                if (!svc.clickByText("Ler e enviar oferta")) return@withLock Outcome(error = "Botão da extensão não encontrado")
                PipelineState.log("Extensão: capturando e enviando a oferta")
                val result = withTimeoutOrNull(240_000L) {
                    while (true) {
                        delay(1000)
                        val text = svc.collectText()
                        val id = Regex("Envio #(\\d+)").find(text)?.groupValues?.get(1)
                        if (id != null) return@withTimeoutOrNull Outcome(siteUrl = id)
                        if (text.contains("Não foi possível enviar", true) || text.contains("Falha ao enviar", true)) return@withTimeoutOrNull Outcome(error = "Extensão não conseguiu enviar a oferta")
                    }
                    @Suppress("UNREACHABLE_CODE") Outcome(error = "Extensão não respondeu")
                }
                result ?: Outcome(error = "Tempo de captura esgotado; confira a fila antes de reenviar")
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) { Outcome(error = "Extensão: ${e.message}") }
            finally {
                withContext(NonCancellable) {
                    runCatching { svc.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK); delay(400) }
                    runCatching { withTimeoutOrNull(12_000) { svc.closeFirefoxTabs() } }
                    runCatching { svc.startActivity(Intent(svc, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
                }
            }
        }
        val id = submission.siteUrl ?: return submission
        PipelineState.log("Extensão: envio #$id recebido; aguardando publicação no Manager")
        return withTimeoutOrNull(15 * 60_000L) {
            while (true) {
                delay(5000)
                val response = try { status(ctx, id) } catch (e: CancellationException) { throw e } catch (e: Exception) {
                    PipelineState.log("Extensão: consulta temporariamente indisponível: ${e.message}")
                    continue
                }
                when (response.optString("status")) {
                    "done" -> return@withTimeoutOrNull Outcome(siteUrl = response.optString("site_url").takeIf { it.isNotBlank() })
                    "failed" -> return@withTimeoutOrNull Outcome(error = response.optString("error").ifBlank { "Falha ao publicar no Manager" })
                }
            }
            @Suppress("UNREACHABLE_CODE") Outcome(error = "Sem resposta do Manager")
        } ?: Outcome(error = "Publicação ainda pendente no Manager (envio #$id); confira antes de reenviar")
    }

    private suspend fun status(ctx: Context, id: String): JSONObject = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("https://manager.descontobom.com/api/spider/extension-status?id=$id")
            .header("x-api-key", SpiderClient.key(ctx)).build()
        Http.client.newCall(req).execute().use { response ->
            if (!response.isSuccessful) error("HTTP ${response.code}")
            JSONObject(response.body?.string().orEmpty()).getJSONObject("item")
        }
    }
}

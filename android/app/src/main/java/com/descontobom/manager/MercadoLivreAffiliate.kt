package com.descontobom.manager

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.net.URI
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Gera o link oficial usando a sessão do Firefox dedicada ao Spider. */
internal object MercadoLivreAffiliate {
    private const val BUILDER = "https://www.mercadolivre.com.br/afiliados/linkbuilder#hub"
    private val productPath = Regex("(?:/p/MLB|/up/MLBU|/MLB-?)[A-Za-z0-9-]+", RegexOption.IGNORE_CASE)

    internal fun cleanProductUrl(url: String): String? {
        val clean = UrlUtils.sanitize(url) ?: return null
        val host = UrlUtils.host(clean).lowercase()
        val path = runCatching { URI(clean).path.orEmpty() }.getOrDefault("")
        if (!(host == "mercadolivre.com.br" || host.endsWith(".mercadolivre.com.br"))) return null
        if (!productPath.containsMatchIn(path) || UrlUtils.isMercadoLivrePartnerPage(clean)) return null
        return clean
    }

    internal fun generatedUrl(value: String): String? {
        val candidate = value.trim()
        val u = runCatching { URI(candidate) }.getOrNull() ?: return null
        return candidate.takeIf { u.scheme == "https" && u.host.equals("meli.la", true) && !u.path.isNullOrBlank() && u.path != "/" }
    }

    suspend fun generate(ctx: Context, rawUrl: String): String? {
        val url = cleanProductUrl(rawUrl) ?: run { PipelineState.log("ML afiliados: endereço do produto não identificado; oferta não publicada"); return null }
        return VisionImport.browser.withLock {
            val svc = ChromeControlService.instance ?: run {
                PipelineState.log("ML afiliados: aguardando reconexão da acessibilidade")
                withTimeoutOrNull(25_000) {
                    while (ChromeControlService.instance == null) delay(500)
                    ChromeControlService.instance
                }
            } ?: run { PipelineState.log("ML afiliados: acessibilidade indisponível"); return@withLock null }
            try {
                withTimeoutOrNull(180_000) {
                    ChromeControlService.browserPkg = ChromeControlService.FIREFOX
                    val timings = AppSettings.load(ctx).visionTimings
                    ChromeCapture.openAndSettle(svc, url, timings)?.let { PipelineState.log("ML afiliados: $it"); return@withTimeoutOrNull null }
                    delay(2000)
                    if (!clickAffiliateShare(svc) && !tapVision(ctx, svc, "botão Compartilhar na barra preta de Afiliados no topo da página")) {
                        PipelineState.log("ML afiliados: botão Compartilhar da barra de afiliados não encontrado; confira se o Firefox está conectado")
                        return@withTimeoutOrNull null
                    }
                    PipelineState.log("ML afiliados: painel de compartilhamento aberto")
                    for (i in 1..30) {
                        delay(1000)
                        readGenerated(svc)?.let { PipelineState.log("ML afiliados: link oficial gerado"); return@withTimeoutOrNull it }
                        if (i == 8 || i == 16) svc.scrollDown(browserPage = true)
                    }
                    PipelineState.log("ML afiliados: gerador não retornou um link; confira login ou eventuais verificações")
                    null
                } ?: run { PipelineState.log("ML afiliados: geração não concluída; oferta não publicada"); null }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { PipelineState.log("ML afiliados: falha na geração: ${e.message}"); null }
            finally {
                withContext(NonCancellable) {
                    runCatching { withTimeoutOrNull(12_000) { svc.closeFirefoxTabs() } }
                    runCatching { svc.startActivity(Intent(svc, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
                }
            }
        }
    }

    private fun readGenerated(svc: ChromeControlService): String? {
        var result: String? = null
        var visits = 0
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || result != null || depth > 60 || ++visits > 5000) return
            for (s in listOf(n.text, n.contentDescription)) generatedUrl(s?.toString().orEmpty())?.let { result = it; return }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(svc.rootInActiveWindow, 0)
        return result
    }

    private suspend fun clickAffiliateShare(svc: ChromeControlService): Boolean {
        var found: AccessibilityNodeInfo? = null
        var visits = 0
        fun walk(n: AccessibilityNodeInfo?, depth: Int, inPage: Boolean) {
            if (n == null || found != null || depth > 60 || ++visits > 5000) return
            val page = inPage || n.className?.toString() == "android.webkit.WebView"
            val text = (n.text ?: n.contentDescription)?.toString()?.trim().orEmpty()
            if (page && text.equals("Compartilhar", true) && n.isEnabled) { found = n; return }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1, page)
        }
        walk(svc.rootInActiveWindow, 0, false)
        val n = found ?: return false
        if (n.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
        val rect = android.graphics.Rect().also(n::getBoundsInScreen)
        return !rect.isEmpty && svc.tapAt(rect.exactCenterX(), rect.exactCenterY())
    }

    private suspend fun tapVision(ctx: Context, svc: ChromeControlService, visionLabel: String): Boolean {
        if (svc.foregroundPackage() != ChromeControlService.FIREFOX) return false
        delay(1100)
        val bmp = svc.screenshot()
        val file = File(ctx.cacheDir, "ml-affiliate-screen.jpg")
        try { file.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) } } finally { bmp.recycle() }
        val point = try { VisionCrawler.locate(ctx, file, visionLabel, BUILDER) } finally { file.delete() }
        if (point == null) { PipelineState.log("ML afiliados: elemento não encontrado: $visionLabel"); return false }
        val dm = ctx.resources.displayMetrics
        return svc.tapAt(point.first * dm.widthPixels, point.second * dm.heightPixels)
    }
}

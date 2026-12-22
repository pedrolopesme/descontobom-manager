package com.descontobom.manager.crawlers

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import com.descontobom.manager.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/** Lista de afiliado: abre o endereço original no Firefox, inclusive quando é curto. */
internal object MercadoLivreCouponListing {
    private data class Card(val title: String, val top: Int, val left: Int, val x: Float, val y: Float)

    suspend fun collect(ctx: Context, sourceUrl: String, limit: Int): List<String> = VisionImport.browser.withLock {
        val svc = ChromeControlService.instance ?: error("Ative a acessibilidade da Spider")
        val settings = AppSettings.load(ctx)
        if (settings.visionBrowser != "firefox") error("Configure o Firefox para coletar a lista")
        ChromeControlService.browserPkg = ChromeControlService.FIREFOX
        val out = mutableListOf<String>()
        val attempted = mutableSetOf<String>()
        try {
            val failure = ChromeCapture.openAndSettle(svc, sourceUrl, settings.visionTimings)
            if (failure != null) error("Não foi possível abrir a lista: $failure")
            val resolved = svc.readUrl(settings.visionTimings.urlBarMs.toLong()) ?: error("Não foi possível identificar o destino do link")
            if (!UrlUtils.isMercadoLivreAffiliateListing(resolved)) error("O link não abriu uma lista de afiliados do Mercado Livre")
            PipelineState.log("Cupom: lista resolvida no Firefox: ${resolved.take(180)}")
            repeat(8) { svc.scrollUp(browserPage = true); delay(200) }
            delay(1200)
            var previous = ""
            var stagnant = 0
            for (screen in 0 until 80) {
                if (svc.foregroundPackage() != ChromeControlService.FIREFOX) error("Firefox saiu da lista")
                val visible = cards(svc)
                val signature = visible.joinToString("|") { it.title }
                stagnant = if (signature == previous) stagnant + 1 else 0
                previous = signature
                if (visible.isEmpty() && screen % 5 == 0) PipelineState.log("Cupom: procurando produtos após rolagem ${screen + 1}")
                for (card in visible) {
                    if (out.size >= limit) break
                    if (!attempted.add(card.title)) continue
                    if (!longPress(svc, card.x, card.y)) {
                        PipelineState.log("Cupom: não foi possível selecionar ${card.title.take(80)}; passando ao próximo")
                        continue
                    }
                    delay(700)
                    val (menuOpen, link) = menuUrl(svc)
                    if (menuOpen) { svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK); delay(700) }
                    if (link == null) {
                        PipelineState.log("Cupom: não foi possível ler o link de ${card.title.take(80)}; passando ao próximo")
                        continue
                    }
                    if (link !in out) {
                        out.add(link)
                        PipelineState.log("Cupom: produto ${out.size}: ${link.take(180)}")
                    }
                }
                // A primeira tela pode ter vários cartões patrocinados e imagens altas;
                // eles não contam como produtos, mas ainda é necessário avançar pela página.
                if (out.size >= limit || stagnant >= 24) break
                if (!svc.scrollDown(browserPage = true)) break
                delay(maxOf(1200L, settings.visionTimings.scrollMs.toLong()))
            }
            if (out.isEmpty()) error("Nenhum produto elegível encontrado na lista")
            out
        } catch (e: CancellationException) { throw e }
        finally {
            withContext(NonCancellable) {
                runCatching { withTimeoutOrNull(12_000) { svc.closeFirefoxTabs() } }
                runCatching { svc.startActivity(Intent(svc, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
            }
        }
    }

    private fun cards(svc: ChromeControlService): List<Card> {
        val page = svc.pageRect() ?: return emptyList()
        val root = svc.rootInActiveWindow ?: return emptyList()
        root.refresh()
        val result = mutableListOf<Card>()
        var visits = 0
        var candidates = 0
        var sponsored = 0
        var titleNodes = 0
        var matchingTitles = 0
        var sample = ""
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 60 || ++visits > 6000) return
            val aggregate = n.text?.toString().orEmpty()
            if (aggregate.contains("produtos vendidos", true)) {
                candidates++
                if (aggregate.contains("Patrocinado", true)) { sponsored++; return }
                val box = Rect().also(n::getBoundsInScreen)
                fun title(node: AccessibilityNodeInfo?, level: Int) {
                    if (node == null || level > 25 || ++visits > 6000) return
                    val label = node.contentDescription?.toString()?.trim().orEmpty()
                    val r = Rect().also(node::getBoundsInScreen)
                    if (label.length >= 12) { titleNodes++; if (aggregate.contains(label)) { matchingTitles++; if (sample.isEmpty()) sample="${node.isClickable}:$r:${label.take(25)}" } }
                    if (node.isClickable && label.length >= 12 && aggregate.contains(label) && r.width() > 0 && r.height() > 0 && r.top >= page.top && r.bottom <= page.bottom) {
                        result.add(Card(label, box.top, box.left, r.exactCenterX(), r.exactCenterY()))
                        return
                    }
                    for (i in 0 until node.childCount) title(node.getChild(i), level + 1)
                }
                title(n, 0)
                return
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        PipelineState.log("Cupom: cartões=$candidates, patrocinados=$sponsored, títulos=$titleNodes, compatíveis=$matchingTitles, links visíveis=${result.size}, área=$page, exemplo=$sample")
        return result.distinctBy { it.title }.sortedWith(compareBy<Card> { it.top / 100 }.thenBy { it.left })
    }

    private fun menuUrl(svc: ChromeControlService): Pair<Boolean, String?> {
        var found: String? = null
        var menu = false
        var visits = 0
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 45 || ++visits > 2000 || n.className?.toString() == "android.webkit.WebView") return
            for (value in listOf(n.text, n.contentDescription)) {
                val text = value?.toString().orEmpty()
                if (text.contains("Copy link", true) || text.contains("Copiar link", true)) menu = true
                if (text.startsWith("https://", true)) {
                    val host = UrlUtils.host(text).lowercase()
                    if ((host == "mercadolivre.com.br" || host.endsWith(".mercadolivre.com.br")) && Regex("MLBU?[-_]?\\d+", RegexOption.IGNORE_CASE).containsMatchIn(text)) found = text
                }
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(svc.rootInActiveWindow, 0)
        return menu to found.takeIf { menu }
    }

    private suspend fun longPress(svc: ChromeControlService, x: Float, y: Float): Boolean = suspendCancellableCoroutine { c ->
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 900)).build()
        if (!svc.dispatchGesture(gesture, object : AccessibilityService.GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) { if (c.isActive) c.resume(true) }
            override fun onCancelled(gestureDescription: GestureDescription?) { if (c.isActive) c.resume(false) }
        }, null) && c.isActive) c.resume(false)
    }
}

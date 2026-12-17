package com.descontobom.manager.crawlers

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.accessibilityservice.GestureDescription
import android.view.accessibility.AccessibilityNodeInfo
import com.descontobom.manager.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/** Leitura dos cartões da listagem pelo navegador, sem baixar páginas de produto durante a descoberta. */
internal class AmazonListingCrawler(private val ctx: Context) : Crawler {
    override val name = "amazon_listagens"
    private data class Card(val title: String, val row: Int, val left: Int, val x: Float, val y: Float)
    private val asin = Regex("/dp/([A-Z0-9]{10})(?:[/?#]|$)", RegexOption.IGNORE_CASE)

    override suspend fun crawl(config: CrawlerConfig, log: (String) -> Unit, emit: suspend (Promotion) -> Unit) {
        val quota = CrawlQuota(config.maxOffersPerRun, config.addressLimits)
        for (listing in config.urls) {
            if (!quota.sourceAvailable()) break
            val found = VisionImport.browser.withLock { collect(listing, config, quota, log) }
            // A leitura das ofertas também usa o navegador; só entrega depois de liberar a trava.
            for (url in found) emit(Promotion(url, listing, name))
        }
    }

    private suspend fun collect(listing: String, config: CrawlerConfig, quota: CrawlQuota, log: (String) -> Unit): List<String> {
        val svc = ChromeControlService.instance ?: run { log("$name: acessibilidade desligada"); return emptyList() }
        val settings = AppSettings.load(ctx)
        ChromeControlService.browserPkg = if (settings.visionBrowser == "firefox") ChromeControlService.FIREFOX else ChromeControlService.CHROME
        if (ChromeControlService.browserPkg != ChromeControlService.FIREFOX) {
            log("$name: a leitura de listagens requer Firefox configurado como navegador do Vision")
            return emptyList()
        }
        val out = mutableListOf<String>()
        try {
            // A limpeza evita que o Firefox restaure a posição anterior da mesma listagem.
            if (svc.foregroundPackage() == ChromeControlService.FIREFOX) withTimeoutOrNull(12_000) { svc.closeFirefoxTabs() }
            val error = ChromeCapture.openAndSettle(svc, listing, settings.visionTimings)
            if (error != null) { log("$name: falha ao abrir $listing: $error"); return out }
            // Em uma aba reutilizada, garantir o começo antes de buscar a primeira linha.
            repeat(8) { svc.scrollUp(browserPage = true); delay(250) }
            delay(1200)
            val attempted = mutableSetOf<String>()
            var stagnant = 0
            var last = ""
            for (screen in 0 until 80) {
                if (!quota.addressAvailable(listing)) break
                if (svc.foregroundPackage() != ChromeControlService.FIREFOX) { log("$name: navegador saiu da listagem"); break }
                val cards = withContext(Dispatchers.IO) { cards(svc) }
                val signature = cards.joinToString("|") { it.title }
                if (signature == last) stagnant++ else stagnant = 0
                last = signature
                for (card in cards) {
                    if (!quota.addressAvailable(listing)) break
                    if (!attempted.add(card.title)) continue
                    if (!longPress(svc, card.x, card.y)) { log("$name: não consegui selecionar ${card.title.take(100)}"); return out }
                    delay(700)
                    val url = withContext(Dispatchers.IO) { menuUrl(svc) }
                    if (url == null) {
                        log("$name: não consegui ler o link de ${card.title.take(100)}; interrompendo para preservar a ordem")
                        return out
                    }
                    svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
                    delay(1500)
                    if (quota.take(listing, url)) {
                        out.add(url)
                        log("$name: oferta ${out.size}: $url")
                    }
                }
                if (stagnant >= if (cards.isEmpty()) 8 else 3) { log("$name: fim da listagem ou sem novos cartões visíveis"); break }
                if (!quota.addressAvailable(listing)) break
                if (!svc.scrollDown(browserPage = true)) { log("$name: não consegui rolar a listagem"); break }
                delay(maxOf(1500L, settings.visionTimings.scrollMs.toLong()))
            }
            log("$name: ${out.size} links encontrados em $listing")
            return out
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { log("$name: erro na listagem $listing: ${e.message}"); return out }
        finally {
            withContext(NonCancellable) {
                runCatching { withTimeoutOrNull(12_000) { svc.closeFirefoxTabs() } }
                runCatching { svc.startActivity(Intent(svc, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
            }
        }
    }

    /** Nós visíveis dos títulos; agrupa por posição de linha e preserva a ordem da esquerda para a direita. */
    private fun cards(svc: ChromeControlService): List<Card> {
        val page = svc.pageRect() ?: return emptyList()
        val root = svc.rootInActiveWindow ?: return emptyList()
        val results = mutableListOf<Card>()
        var visits = 0
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 60 || ++visits > 5000) return
            val label = n.contentDescription?.toString().orEmpty()
            if (label.contains("Preço da Oferta:") || label.contains("Com oferta especial:")) {
                val box = Rect().also(n::getBoundsInScreen)
                val choices = mutableListOf<Pair<Int, Card>>()
                fun findTitle(child: AccessibilityNodeInfo?, level: Int) {
                    if (child == null || level > 20 || ++visits > 5000) return
                    val text = child.text?.toString()?.trim().orEmpty()
                    val r = Rect().also(child::getBoundsInScreen)
                    if (text.length >= 8 && label.endsWith(text) && !child.isClickable && r.width() > 0 && r.height() > 0 && r.top >= page.top && r.bottom <= page.bottom) {
                        choices.add(r.height() to Card(text, box.top, box.left, r.exactCenterX(), r.exactCenterY()))
                    }
                    for (i in 0 until child.childCount) findTitle(child.getChild(i), level + 1)
                }
                findTitle(n, 0)
                choices.minByOrNull { it.first }?.second?.let(results::add)
                return
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        val ordered = results.distinctBy { it.title }.sortedBy { it.row }
        val rows = mutableListOf<MutableList<Card>>()
        for (card in ordered) {
            val row = rows.lastOrNull()
            if (row == null || card.row - row.first().row > 60) rows.add(mutableListOf(card)) else row.add(card)
        }
        return rows.flatMap { row -> row.sortedBy { it.left } }
    }

    private fun menuUrl(svc: ChromeControlService): String? {
        val root = svc.rootInActiveWindow ?: return null
        var result: String? = null
        var menu = false
        var visits = 0
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 45 || ++visits > 2000) return
            if (n.className?.toString() == "android.webkit.WebView") return
            for (text in listOf(n.text, n.contentDescription)) {
                val s = text?.toString().orEmpty()
                if (s.contains("Copy link", true) || s.contains("Copiar link", true)) menu = true
                if (s.startsWith("https://www.amazon.com.br/", true) || s.startsWith("https://amazon.com.br/", true)) {
                    asin.find(s)?.groupValues?.get(1)?.uppercase()?.let { result = "https://www.amazon.com.br/dp/$it" }
                }
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        return result.takeIf { menu }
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

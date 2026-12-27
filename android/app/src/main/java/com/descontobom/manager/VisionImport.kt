package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import org.jsoup.Jsoup

/**
 * Importação de uma oferta pelo Vision Crawler: abre o link no navegador, tira prints, lê com o modelo
 * de visão e monta o [Product]. O navegador e a tela são um só, então só a fase do navegador entra na fila
 * ([browser]); o robô HTTP, o modelo de visão e o download da imagem rodam em paralelo com as outras ofertas.
 */
object VisionImport {
    internal val browser = Mutex()
    internal fun scrollCount(overrides: VisionTimingOverrides?) = (overrides?.visionScrollCount ?: 2).coerceIn(0, 10)
    /** Teto para uma coleta no navegador; passou disso a vez é liberada para a próxima URL. */
    private const val BROWSER_TIMEOUT_MS = 150_000L

    private fun browserTimeout(ctx: Context, url: String, scrolls: Int = 2): Long {
        val global = AppSettings.load(ctx).visionTimings
        val t = LocalConfig.load(ctx).storeFor(UrlUtils.host(url))?.visionTimingOverrides?.applyTo(global) ?: global
        return maxOf(BROWSER_TIMEOUT_MS, 60_000L + 2L * t.openChromeMs + maxOf(t.settleMinMs, t.settleMaxMs) + (scrolls + 2L) * t.scrollMs + ChromeCapture.sourceTimeoutMs(t))
    }

    suspend fun fetch(ctx: Context, promo: Promotion): Product? {
        if (!ChromeCapture.enabled()) {
            PipelineState.log("Vision: serviço de acessibilidade desligado (Ajustes do Android > Acessibilidade > DescontoBom Spider)")
            return null
        }
        val bot = botMeta(promo.url)
        if (isMercadoLivre(promo.url)) PipelineState.log("Vision: ML robô=${bot?.bot}, parceiro=${bot?.partner}, link do produto no HTML=${bot?.productUrl != null}")
        // robô de pré-visualização (HTTP, paralelo): se a loja barrar, lê o fonte pelo navegador
        if (browser.isLocked) PipelineState.log("Vision: aguardando o navegador: ${promo.url.take(70)}")
        val scrolls = scrollCount(LocalConfig.load(ctx).storeFor(UrlUtils.host(promo.url))?.visionTimingOverrides)
        PipelineState.log("Vision: $scrolls rolagem(ns), ${scrolls + 1} captura(s)")
        val browserTimeoutMs = browserTimeout(ctx, promo.url, scrolls)
        val cap = browser.withLock {
            withTimeoutOrNull(browserTimeoutMs) { ChromeCapture.capture(ctx, promo.url, scrolls + 1, wantSource = bot == null || bot.partner || UrlUtils.isMercadoLivrePartnerPage(promo.url), followText = if (isMercadoLivre(promo.url, bot?.finalUrl)) "Ir para produto" else null, followAlways = bot?.partner == true || UrlUtils.isMercadoLivrePartnerPage(promo.url) || (bot?.finalUrl?.let { UrlUtils.isMercadoLivrePartnerPage(it) } == true)) }
        }
        if (cap == null) { PipelineState.log("Vision: o navegador passou de ${browserTimeoutMs / 1000} s em ${promo.url.take(70)}; desistindo desta"); return null }
        try {
        if (cap.error != null || cap.files.isEmpty()) { PipelineState.log("Vision: sem prints (${cap.error})"); return null }

        val v = VisionCrawler.extract(ctx, cap.files, storeUrl = cap.pageUrl ?: promo.url)
        val data = v.data ?: run { PipelineState.log("Vision: ${v.error}"); return null }
        if ((data["is_product_page"] as? JsonPrimitive)?.booleanOrNull == false) {
            PipelineState.log("Vision: não é página de produto: ${(data["page_issues"] as? JsonPrimitive)?.contentOrNull}")
            return null
        }
        val product = VisionCrawler.toProduct(data, promo.url) ?: run { PipelineState.log("Vision: sem nome ou preço no JSON"); return null }

        PipelineState.log("Vision: frete='${(data["shipping"] as? JsonPrimitive)?.contentOrNull.orEmpty().take(60)}', cupom='${product.coupon.take(80)}', tags da página: ${product.tags.joinToString { it.slug }.ifEmpty { "nenhuma" }}")

        // A imagem social pode pertencer ao parceiro. Depois de clicar, busca metadados
        // da página efetiva do produto, e nunca reutiliza a foto da landing page.
        val productUrl = (productFromClick(cap.clickedUrl) ?: bot?.productUrl)?.let { UrlUtils.sanitize(it) }
        if (productUrl == null && (cap.partner || bot?.partner == true)) {
            PipelineState.log("Vision: página de parceiro sem o endereço do produto; não publicada")
            return null
        }
        val productMeta = if (cap.partner && productUrl != null) {
            PipelineState.log("Vision: buscando imagem original na página do produto")
            botMeta(productUrl)?.takeUnless { it.partner }
        } else null
        val meta = (if (cap.partner) productMeta else bot) ?: cap.source?.get("og:image")?.takeIf { it.startsWith("http") }?.let {
            BotMeta(cap.source?.get("og:url") ?: cap.pageUrl ?: promo.url, ProductExtractor.bigImage(it), cap.source?.get("og:title"), "view-source")
        }
        val finalUrl = meta?.finalUrl ?: cap.pageUrl ?: promo.url
        var host = UrlUtils.host(finalUrl)
        if (host.endsWith("meli.la")) host = "mercadolivre.com.br"       // não conseguiu resolver o endereço final
        // Amazon: o og:image sai pequeno; a foto boa está no HTML da página (#landingImage), lida por HTTP como no extrator comum.
        val amz = if (isAmazon(host, promo.url)) amazonPage(ctx, promo.url) else null
        val amazonImage = amz?.image
        val imageUrl = amazonImage ?: meta?.image
        val okImage = imageUrl?.takeIf { Http.getImageBytes(it) != null }
        if (imageUrl != null && okImage == null) PipelineState.log("Vision: a loja não deixa baixar ${imageUrl.take(80)}")
        // As duas origens ficam no produto; quem escolhe é o Pipeline, pela ordem configurada na loja (Manager > Lojas).
        val picture = okImage.orEmpty()
        val screenshot = VisionCrawler.cropOffer(cap.files, data)?.let { "file://${it.absolutePath}" }.orEmpty()
        if (screenshot.isEmpty()) PipelineState.log("Vision: print não usado: foto e preço não foram identificados com segurança no mesmo quadro")
        PipelineState.log("Vision: foto ${if (okImage != null) (if (amazonImage != null) "da página da Amazon" else "do og:image (${meta?.bot})") else "NÃO encontrada no HTML"}, print da tela=${screenshot.isNotEmpty()}; endereço final ${finalUrl.take(90)}")

        // Amazon: a descrição também vem da página (itens de #feature-bullets), como no extrator comum.
        // Mercado Livre: a descrição completa vem do HTML da página do anúncio (o print só mostra o começo).
        val mlPage = productUrl ?: finalUrl.takeIf { UrlUtils.host(it).endsWith("mercadolivre.com.br") && !UrlUtils.isMercadoLivrePartnerPage(it) }
        val mlDescription = if (mlPage != null) mercadoLivreDescription(mlPage) else null
        if (mlDescription != null) PipelineState.log("Vision: descrição pelo HTML do ML: ${mlDescription.length} caracteres (pela visão: ${product.description.length})")
        val description = amz?.details?.takeIf { it.length > product.description.length }
            ?: amz?.description?.trim()?.take(600)?.takeIf { it.isNotEmpty() }
            ?: mlDescription?.takeIf { it.length > product.description.length }
            ?: product.description
        if (productUrl != null) PipelineState.log("Vision: endereço do produto ${productUrl.take(90)}")
        // Amazon: Prime, frete, cupom e selos pelo HTML (confiável) somados ao que a visão leu no print.
        var tags = product.tags
        var coupon = product.coupon
        if (amz != null) {
            val visionBadges = (data["badges"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull } +
                listOfNotNull((data["shipping"] as? JsonPrimitive)?.contentOrNull)
            tags = Tagging.merge(Tagging.amazon(amz.prime, amz.freeShipping, visionBadges), tags)
            if (coupon.isBlank() && !amz.coupon.isNullOrBlank()) { coupon = amz.coupon; tags = Tagging.merge(tags, listOf(Tagging.COUPON)) }
            PipelineState.log("Vision: Amazon HTML: prime=${amz.prime}, frete grátis=${amz.freeShipping}, cupom='${amz.coupon.orEmpty().take(60)}', selos=${amz.badges}, descrição=${amz.details?.length ?: 0} caracteres (pela visão: ${product.description.length}); tags: ${tags.joinToString { it.slug }}")
        }
        // Só combina o preço cheio do HTML com o preço atual quando ambos descrevem a mesma oferta.
        val (price, full) = amazonOfferPrices(product.discountedPrice, product.fullPrice, amz?.price, amz?.fullPrice)
        if (amz?.price != null && kotlin.math.abs(price - amz.price) > 0.01) PipelineState.log("Vision: preço da visão R$ $price difere do HTML R$ ${amz.price}; preço cheio não confirmado")
        if (full != product.fullPrice && amz?.fullPrice != null) PipelineState.log("Vision: preço cheio ajustado após comparação com o HTML da Amazon")
        return product.copy(discountedPrice = price, fullPrice = full, picture = picture, imageOpenGraph = picture, imageScreenshot = screenshot, description = description, tags = tags, coupon = coupon, url = productUrl ?: promo.url, originalUrl = promo.url, storeDomain = host)
        } finally { CaptureCleanup.removeRaw(cap.files, cap.pageShot) }
    }

    /**
     * Print da primeira posição da tela de [url], para lojas que usam a origem "Print da tela" sem passar pelo Vision Crawler.
     * Usa o mesmo navegador (uma coleta por vez). Devolve file://..., ou null se o serviço de acessibilidade estiver desligado.
     */
    suspend fun screenshotOf(ctx: Context, url: String): String? {
        if (!ChromeCapture.enabled()) {
            PipelineState.log("Print da tela: serviço de acessibilidade desligado (Ajustes do Android > Acessibilidade > DescontoBom Spider)")
            return null
        }
        if (browser.isLocked) PipelineState.log("Print da tela: aguardando o navegador: ${url.take(70)}")
        val cap = browser.withLock { withTimeoutOrNull(browserTimeout(ctx, url)) { ChromeCapture.capture(ctx, url, 1) } }
        if (cap == null) { PipelineState.log("Print da tela: tempo esgotado"); return null }
        try {
        if (cap.error != null) { PipelineState.log("Print da tela: sem print (${cap.error})"); return null }
        val analysis = VisionCrawler.extract(ctx, cap.files, storeUrl = cap.pageUrl ?: url).data ?: run { PipelineState.log("Print da tela: não foi possível identificar produto e preço"); return null }
        if ((analysis["is_product_page"] as? JsonPrimitive)?.booleanOrNull == false) return null
        return VisionCrawler.cropOffer(cap.files, analysis)?.let { "file://${it.absolutePath}" }.also {
            if (it == null) PipelineState.log("Print da tela: foto e preço não foram identificados com segurança no mesmo quadro")
        }
        } finally { CaptureCleanup.removeRaw(cap.files, cap.pageShot) }
    }

    private fun isAmazon(host: String, originalUrl: String): Boolean {
        val h = UrlUtils.host(originalUrl)
        return host.endsWith("amazon.com.br") || h.endsWith("amazon.com.br") || h == "amzn.to" || h == "a.co"
    }

    /**
     * Dados da página da Amazon (foto, descrição, Prime...) pelo HTML, com o mesmo leitor do extrator comum.
     * A Amazon costuma barrar o OkHttp (503/captcha); então, se o HTTP não trouxer foto e descrição, lê pela WebView.
     */
    private suspend fun amazonPage(ctx: Context, url: String): AmazonPage.Data? {
        fun usable(d: AmazonPage.Data?) = d != null && d.image != null && !d.details.isNullOrBlank()
        val p = runCatching { Http.get(url) }.getOrNull()
        var d: AmazonPage.Data? = null
        if (p != null && p.code in 200..299 && !p.body.contains("captcha", true)) d = AmazonPage.read(Jsoup.parse(p.body, p.finalUrl))
        else PipelineState.log("Vision: Amazon por HTTP não serviu (${p?.code ?: "falhou"}${if (p?.body?.contains("captcha", true) == true) ", captcha" else ""}); tentando pela WebView")
        if (usable(d)) return d
        if (p != null && p.code in 200..299 && d != null) PipelineState.log("Vision: Amazon por HTTP sem foto/descrição completas (foto=${d.image != null}, descrição=${d.details?.length ?: 0}); tentando pela WebView")
        val w = WebViewHtml.read(ctx, p?.finalUrl?.takeIf { p.code in 200..299 } ?: url)
        val html = w.html
        if (html == null) { PipelineState.log("Vision: Amazon pela WebView falhou (${w.error}); usando og:image/recorte e a descrição do modelo"); return d }
        if (html.contains("captcha", true) && !html.contains("productTitle")) { PipelineState.log("Vision: Amazon pediu captcha também na WebView"); return d }
        val wd = AmazonPage.read(Jsoup.parse(html, w.finalUrl ?: url))
        PipelineState.log("Vision: Amazon pela WebView: foto=${wd.image != null}, descrição=${wd.details?.length ?: 0}, prime=${wd.prime}")
        return if (wd.image != null || !wd.details.isNullOrBlank()) wd else d
    }

    class BotMeta(val finalUrl: String, val image: String?, val title: String?, val bot: String, val productUrl: String? = null, val partner: Boolean = false)

    private val BOTS = listOf(
        "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        "Twitterbot/1.0",
        "WhatsApp/2.23.20.0 A",
        "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    )

    /** Para onde o botão levou: o anúncio, ou (se o ML pediu verificação de conta) o destino guardado no parâmetro go=. */
    internal fun productFromClick(url: String?): String? {
        if (url == null) return null
        val go = Regex("""[?&]go=([^&]+)""").find(url)?.groupValues?.get(1)?.let { runCatching { java.net.URLDecoder.decode(it, "UTF-8") }.getOrNull() }
        val cand = go ?: url
        return cand.takeIf { it.startsWith("http") && "mercadolivre" in it && "/social/" !in it && "account-verification" !in it }
    }

    private val mlAnyUrl = Regex("""https?://(?:www\.)?mercadolivre\.com\.br[^"'\s<>\\()]*""")
    private val assetUrl = Regex("""\.(?:png|jpe?g|webp|gif|svg|js|css|ico|woff2?)(?:\?|$)""", RegexOption.IGNORE_CASE)

    /**
     * O meli.la responde com uma página curta que redireciona por script/meta, sem o HTTP seguir: acha o destino
     * (a página de parceiro ou do produto) no corpo e baixa essa, com o mesmo robô.
     */
    private suspend fun followShortLink(p: Http.Page, ua: String): Http.Page? {
        if (!UrlUtils.host(p.finalUrl).endsWith("meli.la")) return null
        val flat = p.body.replace("\\u002F", "/").replace("\\/", "/").replace("&amp;", "&")
        val all = mlAnyUrl.findAll(flat).map { it.value }.filter { !assetUrl.containsMatchIn(it) }.toList()
        val target = all.firstOrNull { "/social/" in it } ?: all.firstOrNull()
        if (target == null) {
            PipelineState.log("Vision: meli.la sem destino no HTML (${p.body.length} B): ${p.body.take(240).replace("\n", " ")}")
            return null
        }
        PipelineState.log("Vision: meli.la leva a ${target.take(100)}")
        return runCatching { Http.get(target, mapOf("User-Agent" to ua)) }.getOrNull()
    }

    /** Descrição completa do anúncio pelo HTML (robô de pré-visualização): o bloco da descrição, o JSON-LD ou o og:description, o que for maior. */
    private suspend fun mercadoLivreDescription(url: String): String? {
        val p = runCatching { Http.get(url, mapOf("User-Agent" to BOTS.first())) }.getOrNull() ?: return null
        if (p.code !in 200..299 || "account-verification" in p.finalUrl) return null
        val doc = Jsoup.parse(p.body, p.finalUrl)
        val dom = doc.select(".ui-pdp-description__content").joinToString("\n\n") { it.wholeText().trim() }
        val ld = doc.select("script[type=application/ld+json]").firstNotNullOfOrNull { sc ->
            runCatching { firstDescription(Json.parseToJsonElement(sc.data())) }.getOrNull()
        }
        val og = doc.selectFirst("meta[property=og:description]")?.attr("content")
        return listOf(dom, ld.orEmpty(), og.orEmpty()).map { it.trim() }.filter { it.isNotEmpty() }.maxByOrNull { it.length }?.take(2000)
    }

    private fun firstDescription(e: JsonElement): String? = when (e) {
        is JsonObject -> (e["description"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: e.values.firstNotNullOfOrNull { firstDescription(it) }
        is JsonArray -> e.firstNotNullOfOrNull { firstDescription(it) }
        else -> null
    }

    private fun isMercadoLivre(vararg urls: String?): Boolean = urls.any {
        val h = it?.let { u -> UrlUtils.host(u) }.orEmpty()
        h.endsWith("mercadolivre.com.br") || h.endsWith("mercadolivre.com") || h.endsWith("meli.la")
    }

    private fun isPartnerPage(url: String): Boolean {
        val h = UrlUtils.host(url)
        return (h.endsWith("mercadolivre.com.br") || h.endsWith("mercadolivre.com")) && "/social/" in url
    }

    private val mlCodeContext = Regex("""[^"'<>\s]{0,50}MLBU?-?\d{6,}[^"'<>\s]{0,30}""")

    private val mlProductLink = Regex("""https?://(?:www\.|produto\.)?mercadolivre\.com\.br/[^"'\s<>\\]*?(?:/p/MLBU?\d+|/up/MLBU?\d+|MLBU?-?\d{6,})[^"'\s<>\\]*""")

    /** Endereço do produto em destaque de uma página de parceiro: o botão "Ir para produto", senão o primeiro link de anúncio. */
    internal fun findProductLink(doc: org.jsoup.nodes.Document, html: String): String? {
        fun ok(u: String) = u.startsWith("http") && "/social/" !in u && "/lists/" !in u && "account-verification" !in u
        doc.select("a[href]").firstOrNull { it.text().contains("Ir para produto", ignoreCase = true) }
            ?.attr("abs:href")?.takeIf { ok(it) }?.let { return it }
        doc.select("a[href]").map { it.attr("abs:href") }.firstOrNull { ok(it) && mlProductLink.containsMatchIn(it) }?.let { return it }
        // Páginas montadas por script: o endereço aparece dentro do JSON embutido.
        val flat = html.replace("\\u002F", "/").replace("\\/", "/").replace("&amp;", "&")
        return mlProductLink.findAll(flat).map { it.value }.firstOrNull { ok(it) }
    }

    /** Primeiro robô que receber a página de verdade (sem verificação) e trouxer og:image. */
    suspend fun botMeta(url: String): BotMeta? {
        for (ua in BOTS) {
            var p = runCatching { Http.get(url, mapOf("User-Agent" to ua)) }.getOrNull() ?: continue
            p = followShortLink(p, ua) ?: p
            if ("account-verification" in p.finalUrl || "captcha" in p.finalUrl) continue
            val doc = Jsoup.parse(p.body, p.finalUrl)
            val img = doc.selectFirst("meta[property=og:image], meta[name=twitter:image]")?.attr("content")?.takeIf { it.startsWith("http") } ?: continue
            // Página de parceiro do Mercado Livre (/social/...): o produto em destaque tem o próprio endereço, é ele que interessa.
            val product = if (isPartnerPage(p.finalUrl)) findProductLink(doc, p.body) else null
            val partner = isPartnerPage(p.finalUrl)
            if (partner) {
                PipelineState.log(
                    if (product != null) "Vision: página de parceiro; produto em ${product.take(90)}"
                    else "Vision: página de parceiro, sem link do produto no HTML [${p.body.length} B; códigos: ${mlCodeContext.findAll(p.body).map { it.value }.distinct().take(4).toList()}] (${doc.select("a[href]").size} links; ${doc.select("a[href]").map { it.attr("abs:href") }.filter { "mercadolivre" in it }.take(4).map { it.take(70) }})",
                )
            }
            return BotMeta(p.finalUrl, ProductExtractor.bigImage(img), doc.selectFirst("meta[property=og:title]")?.attr("content"), ua.substringBefore('/').substringBefore(' '), product, partner)
        }
        PipelineState.log("Vision: nenhum robô de pré-visualização trouxe og:image")
        return null
    }
}

/** Concilia preços apenas quando a visão e o HTML se referem ao mesmo preço atual. */
internal fun amazonOfferPrices(visionPrice: Double, visionFull: Double, htmlPrice: Double?, htmlFull: Double?): Pair<Double, Double> {
    if (htmlPrice == null || !htmlPrice.isFinite() || htmlPrice < 1.0) return visionPrice to visionFull
    val price = if (visionPrice < htmlPrice * 0.1) htmlPrice else visionPrice
    if (kotlin.math.abs(price - htmlPrice) > 0.01) return price to price
    val full = htmlFull?.takeIf { it.isFinite() && it > price } ?: price
    return price to full
}

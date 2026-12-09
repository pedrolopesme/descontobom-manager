package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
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
    private val browser = Mutex()
    private const val SCREENS = 3
    /** Teto para uma coleta no navegador; passou disso a vez é liberada para a próxima URL. */
    private const val BROWSER_TIMEOUT_MS = 150_000L

    suspend fun fetch(ctx: Context, promo: Promotion): Product? {
        if (!ChromeCapture.enabled()) {
            PipelineState.log("Vision: serviço de acessibilidade desligado (Ajustes do Android > Acessibilidade > Descontobom Manager)")
            return null
        }
        val bot = botMeta(promo.url)     // robô de pré-visualização (HTTP, paralelo): se a loja barrar, lê o fonte pelo navegador
        if (browser.isLocked) PipelineState.log("Vision: aguardando o navegador: ${promo.url.take(70)}")
        val cap = browser.withLock {
            withTimeoutOrNull(BROWSER_TIMEOUT_MS) { ChromeCapture.capture(ctx, promo.url, SCREENS, wantSource = bot == null) }
        }
        if (cap == null) { PipelineState.log("Vision: o navegador passou de ${BROWSER_TIMEOUT_MS / 1000} s em ${promo.url.take(70)}; desistindo desta"); return null }
        if (cap.error != null || cap.files.isEmpty()) { PipelineState.log("Vision: sem prints (${cap.error})"); return null }

        val v = VisionCrawler.extract(ctx, cap.files)
        val data = v.data ?: run { PipelineState.log("Vision: ${v.error}"); return null }
        if ((data["is_product_page"] as? JsonPrimitive)?.booleanOrNull == false) {
            PipelineState.log("Vision: não é página de produto: ${(data["page_issues"] as? JsonPrimitive)?.contentOrNull}")
            return null
        }
        val product = VisionCrawler.toProduct(data, promo.url) ?: run { PipelineState.log("Vision: sem nome ou preço no JSON"); return null }

        // Endereço final e foto: HTML baixado como robô de pré-visualização (og:image original, em boa resolução).
        val meta = bot ?: cap.source?.get("og:image")?.takeIf { it.startsWith("http") }?.let {
            BotMeta(cap.source?.get("og:url") ?: cap.pageUrl ?: promo.url, ProductExtractor.bigImage(it), cap.source?.get("og:title"), "view-source")
        }
        val finalUrl = meta?.finalUrl ?: cap.pageUrl ?: promo.url
        var host = UrlUtils.host(finalUrl)
        if (host.endsWith("meli.la")) host = "mercadolivre.com.br"       // não conseguiu resolver o endereço final
        // Amazon: o og:image sai pequeno; a foto boa está no HTML da página (#landingImage), lida por HTTP como no extrator comum.
        val amz = if (isAmazon(host, promo.url)) amazonPage(promo.url) else null
        val amazonImage = amz?.image
        val imageUrl = amazonImage ?: meta?.image
        val okImage = imageUrl?.takeIf { Http.getImageBytes(it) != null }
        if (imageUrl != null && okImage == null) PipelineState.log("Vision: a loja não deixa baixar ${imageUrl.take(80)}; usando o recorte do print")
        val picture = okImage ?: VisionCrawler.cropMainImage(cap.files, data)?.let { "file://${it.absolutePath}" }.orEmpty()
        PipelineState.log("Vision: foto ${if (okImage != null) (if (amazonImage != null) "da página da Amazon" else "do og:image (${meta?.bot})") else if (picture.isNotEmpty()) "recortada do print" else "NÃO encontrada"}; endereço final ${finalUrl.take(90)}")

        // Amazon: a descrição também vem da página (itens de #feature-bullets), como no extrator comum.
        val description = amz?.description?.trim()?.take(600)?.takeIf { it.isNotEmpty() } ?: product.description
        return product.copy(picture = picture, description = description, url = promo.url, originalUrl = promo.url, storeDomain = host)
    }

    private fun isAmazon(host: String, originalUrl: String): Boolean {
        val h = UrlUtils.host(originalUrl)
        return host.endsWith("amazon.com.br") || h.endsWith("amazon.com.br") || h == "amzn.to" || h == "a.co"
    }

    /** Dados da página da Amazon (foto, descrição) pelo HTML, com o mesmo leitor do extrator comum. Null se a página não vier. */
    private suspend fun amazonPage(url: String): AmazonPage.Data? {
        val p = runCatching { Http.get(url) }.getOrNull() ?: return null
        if (p.code !in 200..299) { PipelineState.log("Vision: página da Amazon veio com HTTP ${p.code}; usando og:image/recorte e a descrição do modelo"); return null }
        val d = AmazonPage.read(Jsoup.parse(p.body, p.finalUrl))
        if (d.image == null) PipelineState.log("Vision: Amazon sem foto no HTML; usando og:image/recorte")
        return d
    }

    class BotMeta(val finalUrl: String, val image: String?, val title: String?, val bot: String)

    private val BOTS = listOf(
        "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        "Twitterbot/1.0",
        "WhatsApp/2.23.20.0 A",
        "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    )

    /** Primeiro robô que receber a página de verdade (sem verificação) e trouxer og:image. */
    suspend fun botMeta(url: String): BotMeta? {
        for (ua in BOTS) {
            val p = runCatching { Http.get(url, mapOf("User-Agent" to ua)) }.getOrNull() ?: continue
            if ("account-verification" in p.finalUrl || "captcha" in p.finalUrl) continue
            val doc = Jsoup.parse(p.body, p.finalUrl)
            val img = doc.selectFirst("meta[property=og:image], meta[name=twitter:image]")?.attr("content")?.takeIf { it.startsWith("http") } ?: continue
            return BotMeta(p.finalUrl, ProductExtractor.bigImage(img), doc.selectFirst("meta[property=og:title]")?.attr("content"), ua.substringBefore('/').substringBefore(' '))
        }
        PipelineState.log("Vision: nenhum robô de pré-visualização trouxe og:image")
        return null
    }
}

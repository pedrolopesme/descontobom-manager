package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import org.jsoup.Jsoup

/**
 * Importação de uma oferta pelo Vision Crawler: abre o link no Chrome, tira prints, lê com o modelo
 * de visão e monta o [Product]. Só uma por vez (o Chrome e a tela são um só).
 */
object VisionImport {
    private val lock = Mutex()
    private const val SCREENS = 3

    suspend fun fetch(ctx: Context, promo: Promotion): Product? = lock.withLock {
        if (!ChromeCapture.enabled()) {
            PipelineState.log("Vision: serviço de acessibilidade desligado (Ajustes do Android > Acessibilidade > Descontobom Manager)")
            return null
        }
        val bot = botMeta(promo.url)     // robô de pré-visualização: rápido; se a loja barrar, lê o fonte pelo Chrome
        val cap = ChromeCapture.capture(ctx, promo.url, SCREENS, wantSource = bot == null)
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
        val okImage = meta?.image?.takeIf { Http.getImageBytes(it) != null }
        if (meta?.image != null && okImage == null) PipelineState.log("Vision: a loja não deixa baixar ${meta.image.take(80)}; usando o recorte do print")
        val picture = okImage ?: VisionCrawler.cropMainImage(cap.files, data)?.let { "file://${it.absolutePath}" }.orEmpty()
        PipelineState.log("Vision: foto ${if (okImage != null) "do og:image (${meta?.bot})" else if (picture.isNotEmpty()) "recortada do print" else "NÃO encontrada"}; endereço final ${finalUrl.take(90)}")

        product.copy(picture = picture, url = promo.url, originalUrl = promo.url, storeDomain = host)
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

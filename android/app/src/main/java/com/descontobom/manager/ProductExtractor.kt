package com.descontobom.manager

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element

/**
 * Lê nome, preço, imagem e nota de qualquer página de produto usando JSON-LD (schema.org/Product),
 * com OpenGraph como alternativa. Substitui os 15 crawlers de loja do products-retriever.
 */
object ProductExtractor {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    suspend fun extract(promo: Promotion, settings: Map<String, String>): Product? {
        if (ShopeeApi.handles(UrlUtils.host(promo.url))) return ShopeeApi.fetch(promo)
        if (AliExpressApi.handles(UrlUtils.host(promo.url))) return AliExpressApi.fetch(promo)
        val page = Http.getOk(promo.url)
        return parse(page.body, page.finalUrl, promo.url, settings)
    }

    fun parse(html: String, pageUrl: String, originalUrl: String, settings: Map<String, String>): Product? {
        val doc = Jsoup.parse(html, pageUrl)
        val ld = findProduct(doc)
        val domain = UrlUtils.host(pageUrl)
        // A Amazon não publica JSON-LD: lê os elementos próprios da página.
        val amz = if (domain.endsWith("amazon.com.br")) AmazonPage.read(doc) else null

        // Mercado Livre (inclusive as páginas /social/ dos links meli.la): sem JSON-LD, o preço vem no fim do og:title ("... - R$ 38,90").
        val ogTitle = meta(doc, "og:title")
        val ogPrice = ogTitle?.let { ogTitlePrice.find(it)?.groupValues?.get(1) }?.let { UrlUtils.parsePrice(it.replace(".", "").replace(",", ".")) }
        val name = amz?.name ?: ld?.str("name") ?: ogTitle?.replace(ogTitlePrice, "")?.trim()?.ifBlank { null } ?: doc.title()
        val picture = (amz?.image ?: imageOf(ld?.get("image")) ?: meta(doc, "og:image"))?.let { bigImage(it) }
        val offers = ld?.get("offers")
        val price = amz?.price ?: offerPrice(offers, "price", "lowPrice")
            ?: UrlUtils.parsePrice(meta(doc, "product:price:amount") ?: meta(doc, "og:price:amount"))
            ?: ogPrice
        val high = amz?.fullPrice ?: offerPrice(offers, "highPrice")
        if (name.isNullOrBlank() || price == null || price <= 0.0) {   // sem imagem não descarta: o Pipeline tenta as outras origens da loja
            PipelineState.log(
                "Descartado ${pageUrl.take(80)}: JSON-LD=${ld != null}, amazon=${amz != null}, nome=${!name.isNullOrBlank()}, " +
                    "imagem=${!picture.isNullOrBlank()}, preço=$price",
            )
            return null
        }

        val rating = ld?.get("aggregateRating") as? JsonObject
        val canonical = UrlUtils.sanitize(pageUrl) ?: pageUrl

        return Product(
            id = "",                                   // definido na publicação, quando a loja do site é conhecida
            name = name.trim().take(250),
            fullPrice = if (high != null && high > price) high else price,
            discountedPrice = price,
            picture = picture.orEmpty(),
            imageOpenGraph = picture.orEmpty(),
            url = Affiliate.apply(canonical, domain, settings),
            originalUrl = originalUrl,
            coupon = amz?.coupon.orEmpty(),
            description = (amz?.description ?: ld?.str("description") ?: meta(doc, "og:description")).orEmpty().trim().take(12000),
            rating = amz?.rating ?: UrlUtils.parsePrice(rating.str("ratingValue")) ?: 0.0,
            ratingCount = amz?.ratingCount ?: rating.str("ratingCount")?.toIntOrNull() ?: rating.str("reviewCount")?.toIntOrNull() ?: 0,
            storeDomain = domain,
        )
    }

    /** " - R$ 1.234,56" no fim do título. */
    private val ogTitlePrice = Regex("""\s*[-–|]\s*R\$\s*([\d.]+,\d{2})\s*$""")

    /** Fotos do Mercado Livre (mlstatic.com): o og:image vem em miniatura (-P, 183x250); o sufixo -F dá a versão grande (879x1200). */
    internal fun bigImage(url: String): String =
        if ("mlstatic.com" in url) url.replace(Regex("""-[A-Z]\.(webp|jpg)$"""), "-F.$1") else url

    private fun meta(doc: Document, prop: String): String? =
        doc.selectFirst("meta[property=$prop], meta[name=$prop]")?.attr("content")?.takeIf { it.isNotBlank() }

    private fun JsonElement?.str(key: String): String? =
        (this as? JsonObject)?.get(key)?.let { (it as? JsonPrimitive)?.content }

    private fun findProduct(doc: Document): JsonObject? {
        for (script in doc.select("script[type=application/ld+json]")) {
            val root = runCatching { json.parseToJsonElement(script.data()) }.getOrNull() ?: continue
            findProductIn(root)?.let { return it }
        }
        return null
    }

    private fun findProductIn(el: JsonElement): JsonObject? = when (el) {
        is JsonArray -> el.firstNotNullOfOrNull { findProductIn(it) }
        is JsonObject -> {
            val type = el["@type"]
            val isProduct = (type as? JsonPrimitive)?.content == "Product" ||
                (type as? JsonArray)?.any { (it as? JsonPrimitive)?.content == "Product" } == true
            if (isProduct) el else (el["@graph"]?.let { findProductIn(it) })
        }
        else -> null
    }

    private fun imageOf(el: JsonElement?): String? = when (el) {
        null -> null
        is JsonPrimitive -> el.content.takeIf { it.startsWith("http") }
        is JsonArray -> el.firstNotNullOfOrNull { imageOf(it) }
        is JsonObject -> (el["url"] as? JsonPrimitive)?.content
        else -> null
    }

    private fun offerPrice(offers: JsonElement?, vararg keys: String): Double? = when (offers) {
        null -> null
        is JsonArray -> offers.firstNotNullOfOrNull { offerPrice(it, *keys) }
        is JsonObject -> keys.firstNotNullOfOrNull { k -> UrlUtils.parsePrice((offers[k] as? JsonPrimitive)?.content) }
            ?: offers["offers"]?.let { offerPrice(it, *keys) }
        else -> null
    }
}

/** Seletores da página de produto da Amazon Brasil. */
internal object AmazonPage {
    class Data(
        val name: String?, val image: String?, val price: Double?, val fullPrice: Double?,
        val description: String?, val rating: Double?, val ratingCount: Int?,
        /** Extras lidos só pelo Vision Crawler: Prime, frete, cupom, selos e a descrição longa. */
        val prime: Boolean = false, val freeShipping: Boolean = false, val coupon: String? = null,
        val badges: List<String> = emptyList(), val details: String? = null,
    )

    private fun first(doc: Document, vararg selectors: String): String? =
        selectors.firstNotNullOfOrNull { sel -> doc.selectFirst(sel)?.text()?.trim()?.takeIf { it.isNotEmpty() } }

    /** "(R$ 0,03 / milímetro)": o preço por unidade vem num span.a-price seguido de um texto que começa com "/". */
    internal fun isUnitPrice(offscreen: Element): Boolean {
        val box = offscreen.closest("span.a-price") ?: return false
        fun slash(n: org.jsoup.nodes.Node?) = (n as? org.jsoup.nodes.TextNode)?.text()?.trim()?.startsWith("/") == true
        return slash(box.nextSibling()) || slash(box.parent()?.nextSibling()) || box.closest(".pricePerUnit, [class*=unitPrice]") != null
    }

    /** Primeiro preço dos seletores que não seja preço por unidade. */
    private fun firstPrice(doc: Document, vararg selectors: String): String? =
        selectors.firstNotNullOfOrNull { sel ->
            doc.select(sel).firstOrNull { !isUnitPrice(it) && it.text().isNotBlank() }?.text()?.trim()
        }

    fun read(doc: Document): Data {
        val name = first(doc, "#productTitle", "#title span")
        var price = UrlUtils.parsePrice(
            firstPrice(
                doc,
                "#corePriceDisplay_desktop_feature_div span.priceToPay span.a-offscreen",
                "span.priceToPay span.a-offscreen",
                "#corePrice_feature_div span.a-price:not(.a-text-price) span.a-offscreen",
                "span.a-price:not(.a-text-price) span.a-offscreen",
            ),
        )
        // Alternativas: qualquer "R$ ..." em a-offscreen, parte inteira + centavos, ou o JSON embutido.
        if (price == null) {
            price = doc.select("span.a-offscreen").filterNot { isUnitPrice(it) }.map { it.text() }.firstOrNull { it.contains("R$") }
                ?.let { UrlUtils.parsePrice(it) }
        }
        if (price == null) {
            val whole = doc.selectFirst("span.a-price-whole")?.text()?.replace(Regex("[^0-9]"), "")
            val frac = doc.selectFirst("span.a-price-fraction")?.text()?.replace(Regex("[^0-9]"), "") ?: "00"
            if (!whole.isNullOrEmpty()) price = "$whole.$frac".toDoubleOrNull()
        }
        if (price == null) {
            price = Regex("\"priceAmount\"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)").find(doc.html())
                ?.groupValues?.get(1)?.toDoubleOrNull()
        }
        if (price == null) {
            val offs = doc.select("span.a-offscreen").map { it.text() }.take(5)
            PipelineState.log(
                "  Amazon sem preço: título='${doc.title().take(50)}', a-offscreen=$offs, " +
                    "disponibilidade='${doc.selectFirst("#availability")?.text()?.take(60)}', " +
                    "a-price=${doc.select("span.a-price").size}, captcha=${doc.html().contains("captcha", true)}",
            )
        }
        val full = UrlUtils.parsePrice(
            first(doc, "span.basisPrice span.a-offscreen", "span.a-price.a-text-price span.a-offscreen"),
        )

        val img = doc.selectFirst("#landingImage, #imgBlkFront, #main-image")
        val dynamic = img?.attr("data-a-dynamic-image")?.takeIf { it.isNotBlank() }?.let {
            runCatching { Json.parseToJsonElement(it) as JsonObject }.getOrNull()?.keys?.firstOrNull()
        }
        val image = img?.attr("data-old-hires")?.takeIf { it.startsWith("http") }
            ?: dynamic
            ?: img?.attr("src")?.takeIf { it.startsWith("http") }

        val bullets = doc.select("#feature-bullets li span.a-list-item").map { it.text().trim() }
            .filter { it.isNotEmpty() }.joinToString(" ")
        val ratingText = doc.selectFirst("#acrPopover")?.attr("title")
            ?: doc.selectFirst("span.a-icon-alt")?.text()
        val rating = ratingText?.let { Regex("""(\d+[.,]?\d*)""").find(it)?.value }?.replace(",", ".")?.toDoubleOrNull()
        val count = doc.selectFirst("#acrCustomerReviewText")?.text()?.replace(Regex("[^0-9]"), "")?.toIntOrNull()


        // ---- extras para o Vision Crawler ----
        val buy = doc.select("#buybox, #desktop_buybox, #rightCol, #apex_desktop, #corePrice_feature_div, #mir-layout-DELIVERY_BLOCK, #deliveryBlockMessage")
        val buyText = buy.text()
        val prime = buy.any { it.selectFirst("i.a-icon-prime, [aria-label*=Prime], .a-icon-prime") != null } ||
            Regex("""\bprime\b""", RegexOption.IGNORE_CASE).containsMatchIn(doc.select("#mir-layout-DELIVERY_BLOCK, #deliveryBlockMessage").text())
        val delivery = doc.select("#mir-layout-DELIVERY_BLOCK, #deliveryBlockMessage, #exports_desktop_qualifiedBuybox_deliveryBlockMessage").text()
        val freeShipping = Regex("gr[áa]tis", RegexOption.IGNORE_CASE).containsMatchIn(delivery.ifBlank { buyText })
        val coupon = doc.select("#promoPriceBlockMessage_feature_div, [id^=couponTextpct], [id^=couponBadge], #couponFeature, label[id^=couponText]")
            .map { it.text().replace(Regex("\\s+"), " ").trim() }.firstOrNull { it.contains("cupom", true) || it.contains("coupon", true) }
            ?.take(160)
        val badges = listOf("#acBadge_feature_div" to "Escolha da Amazon", "#zeitgeistBadge_feature_div" to "Mais vendido", "#dealBadge_feature_div" to "Oferta")
            .mapNotNull { (sel, fallback) -> doc.selectFirst(sel)?.text()?.trim()?.takeIf { it.isNotEmpty() }?.take(60) ?: if (doc.selectFirst(sel)?.text()?.isNotBlank() == true) fallback else null }
        val overview = doc.select("#productOverview_feature_div tr").mapNotNull { tr ->
            val k = tr.select("td").getOrNull(0)?.text()?.trim().orEmpty(); val v = tr.select("td").getOrNull(1)?.text()?.trim().orEmpty()
            if (k.isNotEmpty() && v.isNotEmpty()) "$k: $v" else null
        }.take(12)
        val bulletList = doc.select("#feature-bullets li span.a-list-item").map { it.text().trim() }.filter { it.isNotEmpty() }
        val longText = doc.selectFirst("#productDescription")?.text()?.trim().orEmpty()
        val details = buildList {
            if (bulletList.isNotEmpty()) add(bulletList.joinToString("\n\n"))
            if (longText.isNotEmpty()) add(longText)
            if (overview.isNotEmpty()) add(overview.joinToString("; "))
        }.joinToString("\n\n").take(2000).takeIf { it.isNotBlank() }

        return Data(name, image, price, full, bullets.takeIf { it.isNotEmpty() }, rating, count, prime, freeShipping, coupon, badges, details)
    }
}

/** Links de afiliado. As IDs vêm dos settings da API (padrões em Defaults). */
object Affiliate {
    private val awinMerchants = mapOf("kabum.com.br" to "17729", "cea.com.br" to "17648")

    /** Parâmetros que o gerador oficial da Magalu remove do link antes de aplicar o do parceiro. */
    private val magaluStripped = setOf(
        "partner_id", "promoter_id", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id",
        "utm_ad_id", "utm_creative_id", "gclid", "fbclid", "ads", "patrocinado", "force",
    )

    /**
     * Link de afiliado da Magalu, igual ao "web_affiliate_url" do gerador oficial (POST /api/v1/links/generate):
     * endereço do produto sem rastreio + partner_id, promoter_id e utm_*. Se já tem o nosso promoter_id, devolve como está; o de outro divulgador é trocado.
     */
    fun magalu(url: String, settings: Map<String, String>): String {
        val partner = settings["magalu_partner_id"].orEmpty()
        val promoter = settings["magalu_promoter_id"].orEmpty()
        if (partner.isBlank() || promoter.isBlank()) return url
        val base = url.substringBefore('#')
        if (Regex("[?&]promoter_id=${Regex.escape(promoter)}(&|$)").containsMatchIn(base)) return url
        val path = base.substringBefore('?')
        val kept = base.substringAfter('?', "").split("&").filter { it.isNotBlank() && it.substringBefore('=').lowercase() !in magaluStripped }
        fun enc(v: String) = java.net.URLEncoder.encode(v, "UTF-8")
        val added = listOf(
            "partner_id=${enc(partner)}", "promoter_id=${enc(promoter)}",
            "utm_campaign=${enc(settings["magalu_utm_campaign"] ?: "ofertas")}",
            "utm_source=${enc(settings["magalu_utm_source"] ?: "descontobom")}",
            "utm_medium=${enc(settings["magalu_utm_medium"] ?: "site")}",
        )
        return "$path?" + (kept + added).joinToString("&")
    }

    fun apply(url: String, domain: String, settings: Map<String, String>): String {
        if (domain.endsWith("magazineluiza.com.br")) return magalu(url, settings)
        if (domain.endsWith("amazon.com.br")) {
            val tag = settings["amazon_tag"].orEmpty()
            return if (tag.isBlank()) url else "$url?tag=$tag"
        }
        val mid = awinMerchants.entries.firstOrNull { domain.endsWith(it.key) }?.value
        val aff = settings["awin_publisher_id"].orEmpty()
        if (mid != null && aff.isNotBlank()) {
            val encoded = java.net.URLEncoder.encode(url, "UTF-8")
            return "https://www.awin1.com/cread.php?awinmid=$mid&awinaffid=$aff&ued=$encoded"
        }
        return url
    }
}

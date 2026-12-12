package com.descontobom.manager.crawlers

import com.descontobom.manager.CrawlerConfig
import com.descontobom.manager.Http
import com.descontobom.manager.Promotion
import com.descontobom.manager.UrlUtils
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.jsoup.Jsoup

/** Um site agregador de ofertas. Entrega cada link de loja em [emit] assim que o encontra (ainda sem dados de produto). */
interface Crawler {
    val name: String
    suspend fun crawl(config: CrawlerConfig, log: (String) -> Unit, emit: suspend (Promotion) -> Unit)
}

object Crawlers {
    val all: List<Crawler> = listOf(Promobit, Pelando, Pechinchou, Achadinhos, DivulgadorInteligente)
}

internal val lenientJson = Json { ignoreUnknownKeys = true; isLenient = true }

internal fun JsonElement?.str(key: String): String? =
    (this as? JsonObject)?.get(key)?.let { runCatching { it.jsonPrimitive.content }.getOrNull() }

/** Máximo de ofertas de detalhe visitadas por página de listagem (os sites HTML têm centenas). */
private const val MAX_DETAILS_PER_LISTING = 25

/** Parte comum de Promobit e Pelando: listagem HTML -> página da oferta -> redirecionamento -> URL da loja. */
internal abstract class HtmlAggregator : Crawler {
    abstract fun detailLinks(listingHtml: String, baseUrl: String): List<String>
    abstract suspend fun storeUrlFromDetail(detailUrl: String, detailHtml: String): String?
    internal open suspend fun fetchBody(url: String): String = Http.getOk(url).body

    override suspend fun crawl(config: CrawlerConfig, log: (String) -> Unit, emit: suspend (Promotion) -> Unit): Unit = coroutineScope {
        val quota = CrawlQuota(config.maxOffersPerRun, config.addressLimits)
        val http = Semaphore(3)   // no máximo 3 requisições ao agregador ao mesmo tempo
        for (listing in config.urls) {
            if (!quota.sourceAvailable()) { log("$name: limite da fonte atingido nesta execução"); break }
            val links = try {
                http.withPermit { detailLinks(fetchBody(listing), listing) }.distinct().take(MAX_DETAILS_PER_LISTING)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                log("$name: falha na listagem $listing: ${e.message}")
                continue
            }
            log("$name: ${links.size} ofertas em $listing")
            // Cada oferta vira produto para as lojas assim que o link da loja é descoberto, sem esperar o resto.
            for (detail in links) {
                if (!quota.addressAvailable(listing)) break
                if (!quota.take(listing, detail)) continue
                launch {
                    try {
                        val storeUrl = http.withPermit {
                            delay(config.callIntervalMs)
                            val page = fetchBody(detail)
                            storeUrlFromDetail(detail, page)
                        } ?: return@launch
                        val clean = UrlUtils.sanitize(storeUrl) ?: return@launch
                        emit(Promotion(clean, detail, name))
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) {
                        log("$name: erro em $detail: ${e.message}")
                    }
                }
            }
            if (!quota.sourceAvailable()) log("$name: limite da fonte (${config.maxOffersPerRun}) atingido nesta execução")
            else if (!quota.addressAvailable(listing)) log("$name: limite do endereço (${config.addressLimits[listing]}) atingido nesta execução: $listing")
        }
    }
}

internal object Promobit : HtmlAggregator() {
    override val name = "promobit"
    private const val BASE = "https://www.promobit.com.br"

    override fun detailLinks(listingHtml: String, baseUrl: String): List<String> =
        Jsoup.parse(listingHtml, baseUrl).select("a[href^=/oferta/]")
            .map { BASE + it.attr("href").substringBefore("#") }

    override suspend fun storeUrlFromDetail(detailUrl: String, detailHtml: String): String? {
        val redirect = Jsoup.parse(detailHtml, detailUrl).select("a[href*=/Redirect/to/]")
            .map { it.attr("href").trim() }.firstOrNull { it.isNotEmpty() } ?: return null
        val abs = if (redirect.startsWith("http")) redirect else BASE + redirect
        val page = Http.get(if (abs.endsWith("/")) abs else "$abs/")
        // Algumas ofertas passam por uma página intermediária ("vai ser redirecionado a loja...").
        if (page.body.contains("redirecionado a loja")) {
            val next = Jsoup.parse(page.body, page.finalUrl).select("p a[href]").firstOrNull()?.attr("href")?.trim()
            if (!next.isNullOrEmpty()) return Http.get(next).finalUrl
        }
        return page.finalUrl.takeIf { UrlUtils.host(it) != "promobit.com.br" }
    }
}

internal object Pelando : HtmlAggregator() {
    override val name = "pelando"
    private const val BASE = "https://www.pelando.com.br"

    private fun abs(href: String) = if (href.startsWith("http")) href else BASE + href

    override fun detailLinks(listingHtml: String, baseUrl: String): List<String> =
        Jsoup.parse(listingHtml, baseUrl).select("a[href*=/d/]")
            .map { abs(it.attr("href")).substringBefore("#") }

    override suspend fun storeUrlFromDetail(detailUrl: String, detailHtml: String): String? {
        val offer = Jsoup.parse(detailHtml, detailUrl).select("[href*=/api/offers/]")
            .map { it.attr("href").trim() }.firstOrNull { it.isNotEmpty() } ?: return null
        return Http.get(abs(offer)).finalUrl.takeIf { UrlUtils.host(it) != "pelando.com.br" }
    }
}

/** Fontes que já devolvem JSON com o link da loja. */
internal abstract class JsonAggregator : Crawler {
    abstract fun pageUrl(base: String, page: Int): String
    abstract fun items(root: JsonElement): List<Pair<String, String>>   // (link da loja, URL de origem)
    internal open suspend fun fetchBody(url: String): String = Http.getOk(url).body
    open fun hasNext(root: JsonElement, itemCount: Int): Boolean = false

    override suspend fun crawl(config: CrawlerConfig, log: (String) -> Unit, emit: suspend (Promotion) -> Unit) {
        val quota = CrawlQuota(config.maxOffersPerRun, config.addressLimits)
        var count = 0
        for (base in config.urls) {
            if (!quota.sourceAvailable()) { log("$name: limite da fonte atingido nesta execução"); break }
            for (page in 1..config.maxPages) {
                if (!quota.addressAvailable(base)) { log("$name: limite atingido para $base nesta execução"); break }
                val url = pageUrl(base, page)
                val root = try {
                    lenientJson.parseToJsonElement(fetchBody(url))
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) {
                    log("$name: falha em $url: ${e.message}")
                    break
                }
                val items = items(root)
                for ((link, origin) in items) {
                    if (!quota.addressAvailable(base)) break
                    val clean = UrlUtils.sanitize(link) ?: continue
                    if (quota.take(base, clean)) { count++; emit(Promotion(clean, origin, name)) }
                }
                if (!quota.addressAvailable(base)) {
                    if (!quota.sourceAvailable()) log("$name: limite da fonte (${config.maxOffersPerRun}) atingido nesta execução")
                    else log("$name: limite do endereço (${config.addressLimits[base]}) atingido nesta execução: $base")
                    break
                }
                if (!hasNext(root, items.size)) break
                delay(config.callIntervalMs)
            }
        }
        log("$name: $count ofertas")
    }
}

internal object Pechinchou : JsonAggregator() {
    override val name = "pechinchou"
    override fun pageUrl(base: String, page: Int) = "$base?page=$page"
    override fun items(root: JsonElement) =
        (root.jsonObject["results"] as? JsonArray).orEmpty().mapNotNull { r ->
            val link = r.str("long_url") ?: return@mapNotNull null
            link to "https://pechinchou.com.br/oferta/${r.str("slug").orEmpty()}"
        }
    override fun hasNext(root: JsonElement, itemCount: Int) = !root.str("next").isNullOrBlank()
}

internal object Achadinhos : JsonAggregator() {
    override val name = "achadinhos"
    override fun pageUrl(base: String, page: Int) = "$base?page=$page"
    override fun items(root: JsonElement) =
        (root.jsonObject["dailyProducts"] as? JsonArray).orEmpty().mapNotNull { r ->
            val link = r.str("link") ?: return@mapNotNull null
            link to "https://achadinhosimperdiveis.com.br/produto/${r.str("slug").orEmpty()}"
        }
    override fun hasNext(root: JsonElement, itemCount: Int) = itemCount > 0
}

internal object DivulgadorInteligente : JsonAggregator() {
    override val name = "divulgadorinteligente"
    override fun pageUrl(base: String, page: Int) = base
    override fun items(root: JsonElement) =
        (root.jsonObject["data"] as? JsonArray).orEmpty().mapNotNull { r ->
            val link = (r as? JsonObject)?.get("attributes").str("link") ?: return@mapNotNull null
            link to "https://www.divulgadorinteligente.com"
        }
}

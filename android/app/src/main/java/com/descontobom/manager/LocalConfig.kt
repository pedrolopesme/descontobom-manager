package com.descontobom.manager

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** Um endereço de listagem de um site de desconto. [custom] = adicionado à mão (pode ser removido). */
@Serializable
data class SourceUrl(val url: String, val enabled: Boolean = true, val custom: Boolean = false, val maxOffers: Int = 0, val storeDomain: String = "")

/** Um site de desconto (crawler) e seus endereços. */
@Serializable
data class SourceEntry(val name: String, val enabled: Boolean = true, val urls: List<SourceUrl> = emptyList(), val maxOffers: Int = 0) {
    val activeUrls get() = urls.filter { it.enabled }.map { it.url }
}

@Serializable
data class VisionTimingOverrides(
    val openChromeMs: Int? = null,
    val settleMinMs: Int? = null,
    val settleQuietMs: Int? = null,
    val settleMaxMs: Int? = null,
    val scrollMs: Int? = null,
    val urlBarMs: Int? = null,
    val aiTimeoutMs: Int? = null,
    val visionScrollCount: Int? = null,
) {
    fun applyTo(base: VisionTimings) = VisionTimings(
        openChromeMs = openChromeMs ?: base.openChromeMs,
        settleMinMs = settleMinMs ?: base.settleMinMs,
        settleQuietMs = settleQuietMs ?: base.settleQuietMs,
        settleMaxMs = settleMaxMs ?: base.settleMaxMs,
        scrollMs = scrollMs ?: base.scrollMs,
        urlBarMs = urlBarMs ?: base.urlBarMs,
        aiTimeoutMs = aiTimeoutMs ?: base.aiTimeoutMs,
    ).coerced()
}

/** Uma loja (e-commerce) de onde aceitamos ofertas. [domain] casa com o host do link da oferta. */
@Serializable
data class StoreEntry(
    val name: String,
    val domain: String,
    val enabled: Boolean = true,
    /** Máximo de produtos lidos nesta loja a cada [windowMinutes]; 0 = sem limite. */
    val maxProducts: Int = 0,
    val windowMinutes: Int = 60,
    /** Outros domínios da mesma loja (encurtadores de afiliado, ex.: meli.la, amzn.to). */
    val aliases: List<String> = emptyList(),
    /** Escolha do usuário para o Vision Crawler (Chrome + IA) nesta loja; null = usa o padrão da loja. */
    val visionMode: Boolean? = null,
    val readingMethod: String? = null,
    /** Padrão do app para esta loja (vem do código, não do que está salvo). */
    val visionByDefault: Boolean = false,
    /** Origens da imagem da publicação, só as habilitadas e na ordem de tentativa (a primeira que entregar vence). */
    val imageSources: List<ImageSource> = ImageSource.default,
    val visionTimingOverrides: VisionTimingOverrides? = null,
) {
    /** Lê os produtos pelo Chrome do aparelho (prints + modelo de visão) em vez de baixar a página. */
    val useVision get() = visionMode ?: visionByDefault
    val throttled get() = maxProducts > 0 && windowMinutes > 0

    fun matches(host: String): Boolean {
        val h = host.lowercase().removePrefix("www.")
        return (listOf(domain) + aliases).any { d -> h == d || h.endsWith(".$d") || h.startsWith("$d.") || ".$h.".contains(".$d.") }
    }
}

/**
 * Ajustes feitos no aparelho: quais endereços e quais lojas estão ligados.
 * Vale por cima da configuração da API; novos padrões do app entram sem apagar as escolhas já feitas.
 */
@Serializable
data class LocalConfig(val sources: List<SourceEntry> = emptyList(), val stores: List<StoreEntry> = emptyList()) {

    fun storeEnabled(host: String): Boolean = stores.firstOrNull { it.matches(host) }?.enabled ?: true
    fun storeFor(host: String): StoreEntry? = stores.firstOrNull { it.matches(host) }
    fun allowsProduct(product: Product): Boolean = listOf(product.storeDomain, UrlUtils.host(product.url), UrlUtils.host(product.originalUrl))
        .filter { it.isNotBlank() }.all(::storeEnabled)

    fun withSource(name: String, change: (SourceEntry) -> SourceEntry) =
        copy(sources = sources.map { if (it.name == name) change(it) else it })

    fun withStore(domain: String, change: (StoreEntry) -> StoreEntry) =
        copy(stores = stores.map { if (it.domain == domain) change(it) else it })

    companion object {
        private const val FILE = "manager_local_config"
        private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

        /** Domínio principal da loja para um host de encurtador ou variante (br.shp.ee -> shopee.com.br); sem loja conhecida, o próprio host. */
        fun canonicalDomain(host: String): String {
            val h = host.lowercase().removePrefix("www.")
            return knownStores.firstOrNull { it.matches(h) }?.domain ?: h
        }

        /** Lojas que o site já conhece (GET /api/stores). */
        val knownStores = listOf(
            StoreEntry("Amazon", "amazon.com.br", aliases = listOf("amzn.to", "a.co", "link.amazon", "amzlinks.in"), visionByDefault = true) /* o preço pelo HTML confundia o preço por unidade */,
            StoreEntry("AliExpress", "aliexpress.com"),
            StoreEntry("Casas Bahia", "casasbahia.com.br"),
            StoreEntry("Nike", "nike.com.br"),
            StoreEntry("Magazine Luiza", "magazineluiza.com.br", enabled = false, aliases = listOf("magazinevoce.com.br", "influenciadormagalu.com.br", "magalu.com")) /* bloqueia o crawler */,
            StoreEntry("Kabum", "kabum.com.br"),
            StoreEntry("Shopee", "shopee.com.br", aliases = listOf("shp.ee")),
            StoreEntry("Mercado Livre", "mercadolivre.com", enabled = false, aliases = listOf("meli.la", "mercadolibre.com"), visionByDefault = true) /* bloqueia o crawler */,
            StoreEntry("Netshoes", "netshoes.com.br"),
            StoreEntry("Centauro", "centauro.com.br"),
            StoreEntry("CEA", "cea.com.br"),
            StoreEntry("Renner", "lojasrenner.com.br"),
            StoreEntry("Natura", "natura.com.br"),
            StoreEntry("LG", "lg.com"),
        )

        fun defaults() = LocalConfig(
            sources = Defaults.sources.map { (name, urls) -> SourceEntry(name, true, urls.map { SourceUrl(it.first, it.second) }) },
            stores = knownStores,
        )

        /** Junta o que está salvo com os padrões: mantém as escolhas, acrescenta o que é novo. */
        fun merge(saved: LocalConfig, base: LocalConfig): LocalConfig {
            val sources = base.sources.map { b ->
                val s = saved.sources.firstOrNull { it.name == b.name } ?: return@map b
                val known = s.urls.map { it.url }.toSet()
                b.copy(enabled = s.enabled, urls = s.urls + b.urls.filter { it.url !in known }, maxOffers = s.maxOffers)
            }
            val stores = base.stores.map { b -> saved.stores.firstOrNull { it.domain == b.domain }?.let { b.copy(enabled = it.enabled, maxProducts = it.maxProducts, windowMinutes = it.windowMinutes, visionMode = it.visionMode, readingMethod = it.readingMethod, imageSources = it.imageSources, visionTimingOverrides = it.visionTimingOverrides) } ?: b }
            return LocalConfig(sources, stores)
        }

        fun load(ctx: Context): LocalConfig {
            val raw = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("config", null)
            val saved = raw?.let { runCatching { json.decodeFromString<LocalConfig>(it) }.getOrNull() }
            return if (SpiderClient.key(ctx).isNotBlank()) saved ?: LocalConfig() else if (saved == null) defaults() else merge(saved, defaults())
        }

        fun save(ctx: Context, config: LocalConfig) {
            ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString("config", json.encodeToString(config)).apply()
        }
    }
}

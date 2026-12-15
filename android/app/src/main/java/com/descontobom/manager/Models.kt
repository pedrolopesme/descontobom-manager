package com.descontobom.manager

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Configuração vinda da API (manager/api). */
@Serializable
data class RemoteConfig(
    val crawlers: List<CrawlerConfig> = emptyList(),
    val settings: Map<String, String> = emptyMap(),
)

@Serializable
data class CrawlerConfig(
    val name: String,
    val enabled: Boolean = true,
    val urls: List<String> = emptyList(),
    @SerialName("call_interval_ms") val callIntervalMs: Long = 1000,
    @SerialName("max_pages") val maxPages: Int = 10,
    val maxOffersPerRun: Int = 0,
    val addressLimits: Map<String, Int> = emptyMap(),
)

/** Link de oferta encontrado num site agregador. */
data class Promotion(val url: String, val originUrl: String, val crawler: String)

data class TechnicalSpec(val label: String, val value: String)
data class SellingPoint(val title: String, val description: String)
data class UsageStep(val text: String, val couponCode: String = "")
data class StructuredDetails(val technicalSpecs: List<TechnicalSpec>, val sellingPoints: List<SellingPoint>, val usageSteps: List<UsageStep>)

/** Produto lido da página da loja. */
data class Product(
    val id: String,
    val name: String,
    val fullPrice: Double,
    val discountedPrice: Double,
    val picture: String,
    val url: String,
    val originalUrl: String,
    val description: String,
    val rating: Double,
    val ratingCount: Int,
    val storeDomain: String,
    /** Tags da oferta (o site recebe os slugs). */
    val tags: List<Tag> = emptyList(),
    /** Cupom de desconto lido na página, se houver. */
    val coupon: String = "",
    /** Escritos pelo Editor de IA (vazio = usa o texto da própria loja). */
    val descriptionHtml: String = "",
    val seoTitle: String = "",
    val seoDescription: String = "",
    val categoryIds: List<Int> = emptyList(),
    /** Imagem de cada origem (vazio = a origem não trouxe); [picture] é a escolhida entre elas pela ordem da loja. */
    val imageApi: String = "",
    val imageOpenGraph: String = "",
    val imageScreenshot: String = "",
    val structuredDetails: StructuredDetails? = null,
    /** true quando a url é o link de afiliado gerado pela nossa conta (hoje: offerLink da API da Shopee). */
    val affiliateVerified: Boolean = false,
) {
    val discountPercentage: Double
        get() = if (fullPrice > discountedPrice && fullPrice > 0) (fullPrice - discountedPrice) / fullPrice else 0.0
}

/** Loja cadastrada no site (GET /api/stores). */
data class SiteStore(val id: Int, val name: String, val domain: String, val slug: String)

/** Categoria existente no catálogo do site. */
data class SiteCategory(val id: Int, val name: String, val slug: String, val description: String = "")

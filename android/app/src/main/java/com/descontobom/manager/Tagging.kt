package com.descontobom.manager

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Tag de uma oferta. O site recebe só o slug; o nome serve para o log e para a lista de tags. */
data class Tag(val name: String, val slug: String)

/**
 * Tags das ofertas, no mesmo espírito do TaggingService do crawler original (Go): tags da loja (frete grátis),
 * estáticas (50% OFF, Achadinhos) e as sugeridas pela IA. Aqui a IA é o próprio modelo de visão, que já está lendo a página.
 */
object Tagging {
    val FREE_SHIPPING = Tag("Frete Grátis", "frete-gratis")
    val BIG_DISCOUNT = Tag("50 Porcento OFF", "50-porcento-off")
    val CHEAP_FINDINGS = Tag("Achadinhos", "achadinhos")
    val FULL = Tag("Full", "full")
    val COUPON = Tag("Cupom", "cupom")
    val AMAZON_PRIME = Tag("Amazon Prime", "amazon-prime")

    private const val MAX_TAGS = 8
    private const val MAX_AI_TAGS = 5

    /** Regras que dependem só do preço (valem para qualquer loja). */
    fun static(price: Double, fullPrice: Double): List<Tag> = buildList {
        // 50% ou mais (com meio centavo de folga: R$ 59,98 por R$ 29,99 é metade, mesmo que a divisão dê 0,4999…).
        if (fullPrice > 0 && price > 0 && price <= fullPrice * 0.5 + 0.005) add(BIG_DISCOUNT)
        if (price in 0.01..20.0) add(CHEAP_FINDINGS)
    }

    /** Tags que o modelo de visão enxerga na página: frete, Full, cupom e as sugeridas por ele. */
    fun fromVision(data: JsonObject): List<Tag> = buildList {
        val shipping = (data["shipping"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val badges = (data["badges"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        val all = (listOf(shipping) + badges).joinToString(" | ").lowercase()
        if ("grátis" in all || "gratis" in all) add(FREE_SHIPPING)
        if (Regex("""\bfull\b""").containsMatchIn(all)) add(FULL)
        if (couponText(data) != null) add(COUPON)
        val ai = (data["tags"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        ai.map { it.trim() }.filter { it.length in 2..30 }.take(MAX_AI_TAGS).forEach { name ->
            val slug = UrlUtils.slugify(name)
            if (slug.length >= 2) add(Tag(name, slug))
        }
    }

    /** Tags da Amazon: Prime e frete grátis, lidos do HTML da página e dos selos que a visão enxerga. */
    fun amazon(prime: Boolean, freeShipping: Boolean, texts: List<String>): List<Tag> = buildList {
        val all = texts.joinToString(" | ")
        if (prime || Regex("""\bprime\b""", RegexOption.IGNORE_CASE).containsMatchIn(all)) add(AMAZON_PRIME)
        if (freeShipping) add(FREE_SHIPPING)
    }

    /** Une as listas, sem repetir slug e com teto. */
    fun merge(vararg lists: List<Tag>): List<Tag> =
        lists.flatMap { it }.distinctBy { it.slug }.take(MAX_TAGS)

    /** Texto do cupom da página ("Cupom ABC: 10% OFF acima de R$ 100"), ou null se não houver. */
    fun couponText(data: JsonObject): String? {
        val c = data["coupon"] as? JsonObject ?: return null
        fun s(k: String) = (c[k] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() && it != "null" }
        val code = s("code"); val desc = s("description")
        if (code == null && desc == null) return null
        return listOfNotNull(code?.let { "Cupom $it" }, desc).joinToString(": ")
    }
}

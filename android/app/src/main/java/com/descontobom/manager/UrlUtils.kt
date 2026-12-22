package com.descontobom.manager

import java.net.URI
import java.text.Normalizer

object UrlUtils {
    private val trackingPrefixes = listOf("utm_", "ref", "tag", "aff", "awc", "gclid", "fbclid", "sid", "src", "pf_rd", "pd_rd", "psc", "th")

    fun host(url: String): String = runCatching { URI(url).host.orEmpty().removePrefix("www.") }.getOrDefault("")

    /** Listas de afiliados dependem da URL completa para identificar a seleção original. */
    fun isMercadoLivreAffiliateListing(url: String): Boolean {
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return (host == "lista.mercadolivre.com.br" || host == "www.mercadolivre.com.br") &&
            uri.path.orEmpty().startsWith("/_Container_aff-list-", ignoreCase = true)
    }

    /** Página de parceiro/afiliado do Mercado Livre (/social/...): nunca é a página de um produto. */
    fun isMercadoLivrePartnerPage(url: String): Boolean {
        val u = url.lowercase()
        val h = host(u)
        return (h.endsWith("mercadolivre.com.br") || h.endsWith("mercadolivre.com") || h.endsWith("mercadolibre.com")) &&
            (runCatching { URI(u).path.orEmpty() }.getOrDefault(u).contains("/social/") || "/social/" in u)
    }

    /** Link de divulgador da Magalu (/divulgador/oferta/...): é a página de um parceiro, não a do produto. */
    fun isMagaluAffiliatePage(url: String): Boolean {
        val u = url.lowercase()
        val h = host(u)
        val path = runCatching { URI(u).path.orEmpty() }.getOrDefault(u)
        return (h.endsWith("magazineluiza.com.br") || h.endsWith("magalu.com")) && "/divulgador/" in "$path/"
    }

    /** Link curto de divulgador da Magalu (divulgadormagalu.com/<código>): só redireciona para a página do parceiro. */
    fun isMagaluShortLink(url: String): Boolean = host(url.lowercase()).let { it == "divulgadormagalu.com" || it.endsWith(".divulgadormagalu.com") }

    private val magaluAffiliatePath = Regex("^/([^/]+)/divulgador/oferta/([^/]+)((?:/[^/]+)*)/?$", RegexOption.IGNORE_CASE)

    /**
     * Página do parceiro (/<slug>/divulgador/oferta/<sku>/<a>/<b>) -> página do produto (/<slug>/p/<sku>/<a>/<b>/),
     * o mesmo endereço do botão "Ver produto". Devolve null se não for uma página de parceiro da Magalu.
     */
    fun magaluProductUrl(url: String): String? {
        if (!isMagaluAffiliatePage(url)) return null
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return null
        val m = magaluAffiliatePath.matchEntire(uri.path.orEmpty()) ?: return null
        val (slug, sku, rest) = m.destructured
        return "https://www.magazineluiza.com.br/$slug/p/$sku$rest/"
    }

    /**
     * Remove parâmetros de rastreio e normaliza links de lojas conhecidas.
     * Devolve null para URL vazia/inválida.
     */
    fun sanitize(raw: String): String? {
        val url = raw.trim()
        if (url.isEmpty()) return null
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        if (uri.scheme != "http" && uri.scheme != "https") return null
        val host = uri.host?.lowercase() ?: return null

        // Os encurtadores podem precisar da consulta para resolver o destino correto.
        if (AmazonLinks.handles(url)) return "${uri.scheme}://${uri.rawAuthority}${uri.rawPath.orEmpty()}${uri.rawQuery?.let { "?$it" }.orEmpty()}"

        if (host.endsWith("amazon.com.br") || host.endsWith("amazon.com")) {
            val asin = Regex("/(?:dp|gp/product|gp/aw/d)/([A-Z0-9]{10})").find(uri.path.orEmpty())?.groupValues?.get(1)
            return if (asin != null) "https://www.amazon.com.br/dp/$asin" else null
        }
        if (host.endsWith("mercadolivre.com.br") || host.endsWith("mercadolivre.com")) {
            if (isMercadoLivreAffiliateListing(url)) {
                val query = uri.rawQuery?.let { "?$it" }.orEmpty()
                return "${uri.scheme}://${uri.rawAuthority}${uri.rawPath.orEmpty()}$query"
            }
            // Em /social/ a consulta identifica a oferta exibida. Não é só rastreamento:
            // remover ref e os demais parâmetros pode abrir a lista geral do parceiro.
            if (isMercadoLivrePartnerPage(url)) {
                val query = uri.rawQuery?.let { "?$it" }.orEmpty()
                return "${uri.scheme}://${uri.rawAuthority}${uri.rawPath.orEmpty()}$query"
            }
            // O anúncio vem no parâmetro (pdp_filters=item_id:MLB… ou wid=MLB…): mantém só ele.
            val keep = uri.rawQuery?.split("&")?.filter {
                it.substringBefore('=').lowercase() in setOf("pdp_filters", "wid", "searchvariation", "variation", "variation_id", "attributes")
            }.orEmpty().toMutableList()
            // Em listagens do ML, o identificador do anúncio também pode aparecer só no fragmento.
            val fragmentWid = Regex("(?:^|&)wid=(MLB[0-9]+)(?:&|$)", RegexOption.IGNORE_CASE).find(uri.rawFragment.orEmpty())?.groupValues?.get(1)
            if (fragmentWid != null && keep.none { it.startsWith("wid=", true) || it.contains("item_id%3a", true) || it.contains("item_id:", true) }) {
                keep.add("pdp_filters=item_id%3A$fragmentWid")
            }
            val q = if (keep.isEmpty()) "" else "?" + keep.joinToString("&")
            return "${uri.scheme}://${uri.host}${uri.path.orEmpty()}$q"
        }
        magaluProductUrl(url)?.let { return it }
        if (host.endsWith("magazineluiza.com.br") || host.endsWith("kabum.com.br") ||
            host.endsWith("casasbahia.com.br") || host.endsWith("netshoes.com.br") || host.endsWith("centauro.com.br")
        ) {
            return "${uri.scheme}://${uri.host}${uri.path.orEmpty()}"
        }
        if (host.endsWith("shopee.com.br") || host.endsWith("aliexpress.com")) {
            return "${uri.scheme}://${uri.host}${uri.path.orEmpty()}"
        }

        val query = uri.rawQuery?.split("&")?.filter { p ->
            val k = p.substringBefore("=").lowercase()
            trackingPrefixes.none { k.startsWith(it) }
        }.orEmpty()
        val q = if (query.isEmpty()) "" else "?" + query.joinToString("&")
        return "${uri.scheme}://${uri.host}${uri.path.orEmpty()}$q"
    }

    fun slugify(input: String): String {
        val n = Normalizer.normalize(input.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{Mn}+"), "")
        return n.replace(" ", "-").replace(Regex("[^a-z0-9-]+"), "")
    }

    fun truncate(s: String, max: Int) = if (s.length <= max) s else s.substring(0, max) + "..."

    /** FNV-1a de 32 bits em hexadecimal — mesmo algoritmo do ID de produto em Go. */
    fun fnv1a(text: String): String {
        var h = 0x811c9dc5.toInt()
        for (b in text.toByteArray(Charsets.UTF_8)) {
            h = h xor (b.toInt() and 0xff)
            h *= 0x01000193
        }
        return Integer.toHexString(h)
    }

    /** Normaliza "R$ 1.299,90" ou "1299.90" para Double. */
    fun parsePrice(raw: String?): Double? {
        if (raw.isNullOrBlank()) return null
        var s = raw.replace(Regex("[^0-9.,]"), "")
        if (s.isEmpty()) return null
        s = if (s.contains(",")) s.replace(".", "").replace(",", ".") else s
        return s.toDoubleOrNull()
    }
}

package com.descontobom.manager

/** Links de divulgador da Magalu: segue o link curto até a página do parceiro e devolve o endereço do produto. */
object MagaluLinks {
    private val magaluUrl = Regex("https?:(?:\\\\?/){2}(?:www\\.)?magazineluiza\\.com\\.br[^\"'\\s<>]*", RegexOption.IGNORE_CASE)

    /** Resolve divulgadormagalu.com/<código> para o endereço já limpo; null se não achar. */
    suspend fun resolveShort(url: String): String? {
        val page = runCatching { Http.get(url) }.getOrNull() ?: return null
        val candidates = buildList {
            add(page.finalUrl)
            magaluUrl.findAll(page.body).forEach { add(it.value.replace("\\/", "/").replace("\\u0026", "&")) }
        }
        for (c in candidates) {
            if (UrlUtils.host(c).endsWith("magazineluiza.com.br")) UrlUtils.sanitize(c)?.let { return it }
        }
        PipelineState.log("Magalu: não achei o endereço do produto em ${url.take(60)} (final: ${page.finalUrl.take(90)}, ${page.code})")
        return null
    }
}

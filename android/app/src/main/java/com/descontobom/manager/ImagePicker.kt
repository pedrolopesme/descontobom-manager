package com.descontobom.manager

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * De onde pode vir a imagem de uma publicação. Cada loja liga/desliga e ordena as origens no Manager;
 * a primeira que entregar uma imagem define a foto da oferta.
 */
@Serializable
enum class ImageSource(val key: String, val label: String) {
    /** Imagem devolvida pela integração com a loja (Shopee, AliExpress...), quando existir. */
    @SerialName("api") API("api", "API da loja"),
    /** og:image / JSON-LD da página. */
    @SerialName("opengraph") OPEN_GRAPH("opengraph", "OpenGraph"),
    /** Print da primeira posição da tela, tirado pelo app. */
    @SerialName("screenshot") SCREENSHOT("screenshot", "Print da tela");

    companion object {
        val default = listOf(API, OPEN_GRAPH, SCREENSHOT)

        /** Chaves do Manager (já só as habilitadas, na ordem de tentativa). Desconhecidas são ignoradas. */
        fun fromKeys(keys: List<String>): List<ImageSource> = keys.mapNotNull { k -> entries.firstOrNull { it.key == k } }.distinct()
    }
}

object ImagePicker {
    /**
     * Tenta as origens de [order] na ordem; a primeira com imagem vence. O print só é tirado (o que custa abrir o navegador)
     * se chegar a vez dele e o produto ainda não trouxer um. Devolve a origem e o endereço da imagem, ou null se nenhuma servir.
     */
    suspend fun choose(order: List<ImageSource>, p: Product, shoot: suspend () -> String?, log: (String) -> Unit = {}): Pair<ImageSource, String>? {
        for (source in order.distinct()) {
            val url = when (source) {
                ImageSource.API -> p.imageApi
                ImageSource.OPEN_GRAPH -> p.imageOpenGraph
                ImageSource.SCREENSHOT -> p.imageScreenshot.ifBlank { shoot().orEmpty() }
            }
            if (url.isNotBlank()) return source to url
            log("imagem: ${source.label} não trouxe imagem; tentando a próxima origem")
        }
        return null
    }
}

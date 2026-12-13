package com.descontobom.manager

import java.net.URI

/** Identificadores de diferentes versões da barra Compose do Firefox. */
internal object BrowserAddress {
    fun isFirefoxUrlBox(id: String?): Boolean = id?.substringAfterLast('/')?.substringAfterLast(':') == "ADDRESSBAR_URL_BOX"

    fun normalize(value: String): String? {
        val text = value.trim()
        if (text.isEmpty() || text.any { it.isWhitespace() } || text.contains('…') || text.endsWith("...")) return null
        val url = if (text.startsWith("http://", true) || text.startsWith("https://", true)) text else "https://$text"
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        if (uri.host.isNullOrBlank() || !uri.host.contains('.')) return null
        return url
    }
}

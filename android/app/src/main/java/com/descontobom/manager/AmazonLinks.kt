package com.descontobom.manager

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.net.URI
import java.net.URLDecoder

/** Resolve encurtadores da Amazon inclusive os que redirecionam para intent:// do aplicativo. */
internal object AmazonLinks {
    private val shortDomains = setOf("link.amazon", "amzlinks.in", "amzn.to", "a.co")
    fun handles(url: String): Boolean = UrlUtils.host(url).lowercase() in shortDomains
    private fun productHost(host: String): Boolean = listOf("amazon.com.br", "amazon.com").any { host == it || host.endsWith(".$it") }
    data class Hop(val status: Int, val location: String?)

    internal fun webDestination(location: String): String? {
        if (!location.startsWith("intent://", true)) return location
        val fallback = Regex("(?:^|;)S\\.browser_fallback_url=([^;]+)").find(location)?.groupValues?.get(1)
        if (fallback != null) return runCatching { URLDecoder.decode(fallback, "UTF-8") }.getOrNull()
        val path = location.substringBefore("#Intent;").removePrefix("intent://")
        val scheme = Regex("(?:^|;)scheme=(https?)(?:;|$)", RegexOption.IGNORE_CASE).find(location.substringAfter("#Intent;", ""))?.groupValues?.get(1) ?: return null
        return "$scheme://$path"
    }

    internal suspend fun follow(start: String, get: suspend (String) -> Hop): String? {
        var url = start
        val visited = HashSet<String>()
        repeat(8) {
            val uri = runCatching { URI(url) }.getOrNull() ?: return null
            if (uri.scheme !in listOf("http", "https") || uri.host == null || uri.userInfo != null) return null
            val host = uri.host.lowercase().removePrefix("www.")
            if (productHost(host)) return UrlUtils.sanitize(url)
            if (host !in shortDomains || !visited.add(url)) return null
            val hop = get(url)
            if (hop.status !in 300..399) return null
            val location = hop.location?.let(::webDestination) ?: return null
            url = runCatching { uri.resolve(location).toString() }.getOrNull() ?: return null
        }
        return null
    }

    suspend fun resolve(url: String): String? = withContext(Dispatchers.IO) {
        val noRedirect = Http.client.newBuilder().followRedirects(false).followSslRedirects(false).build()
        try {
            val result = follow(url) { next ->
                val request = Request.Builder().url(next).header("User-Agent", Http.USER_AGENT).header("Accept-Language", "pt-BR,pt;q=0.9").build()
                noRedirect.newCall(request).execute().use { Hop(it.code, it.header("Location")) }
            }
            if (result == null) PipelineState.log("Amazon: não foi possível resolver o link curto para um produto: ${url.take(90)}")
            else PipelineState.log("Amazon: link curto resolvido para ${result.take(100)}")
            result
        } catch (e: CancellationException) { throw e }
          catch (e: Exception) { PipelineState.log("Amazon: falha ao resolver link curto (${e.javaClass.simpleName}: ${e.message})"); null }
    }
}

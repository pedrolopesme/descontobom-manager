package com.descontobom.manager

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

object Http {
    const val USER_AGENT =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    class Page(val finalUrl: String, val body: String, val code: Int)

    private fun build(url: String, headers: Map<String, String>): Request.Builder {
        val b = Request.Builder().url(url)
            .header("User-Agent", USER_AGENT)
            .header("Accept-Language", "pt-BR,pt;q=0.9")
        headers.forEach { (k, v) -> b.header(k, v) }
        return b
    }

    /** GET que segue redirecionamentos e informa a URL final. Não lança em HTTP != 2xx. */
    suspend fun get(url: String, headers: Map<String, String> = emptyMap()): Page = withContext(Dispatchers.IO) {
        val t0 = System.currentTimeMillis()
        try {
            client.newCall(build(url, headers).build()).execute().use { r ->
                val p = Page(r.request.url.toString(), r.body?.string().orEmpty(), r.code)
                val moved = if (p.finalUrl != url) " -> ${p.finalUrl.take(90)}" else ""
                PipelineState.log("GET ${url.take(90)}$moved [${p.code}, ${p.body.length}B, ${System.currentTimeMillis() - t0}ms]")
                p
            }
        } catch (e: Exception) {
            PipelineState.log("GET ${url.take(90)} falhou: ${e.javaClass.simpleName} ${e.message}")
            throw e
        }
    }

    /** Como [get], mas lança se não vier 2xx. */
    suspend fun getOk(url: String, headers: Map<String, String> = emptyMap()): Page {
        val p = get(url, headers)
        if (p.code !in 200..299) error("HTTP ${p.code} em $url")
        return p
    }

    class Bytes(val bytes: ByteArray, val type: String, val code: Int)

    suspend fun getBytes(url: String, headers: Map<String, String> = emptyMap()): Bytes = withContext(Dispatchers.IO) {
        client.newCall(build(url, headers).build()).execute().use { r ->
            Bytes(r.body?.bytes() ?: ByteArray(0), r.header("Content-Type").orEmpty(), r.code)
        }
    }

    /**
     * Baixa uma imagem tentando, em ordem: o pedido comum; com Referer e Accept de imagem (CDNs que barram hotlink);
     * como robô de pré-visualização. Devolve null se nenhuma variante trouxer uma imagem.
     */
    suspend fun getImageBytes(url: String): Bytes? {
        val accept = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
        var blocked = false   // só vale insistir pelo WebView quando o CDN barrou (401/403/429), não quando a imagem não existe (404)
        for (candidate in imageAlternatives(url)) {
            val origin = runCatching { java.net.URI(candidate).let { "${it.scheme}://${it.host}/" } }.getOrDefault("")
            val variants = listOf(
                emptyMap(),
                mapOf("Referer" to origin, "Accept" to accept),
                mapOf("User-Agent" to "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Accept" to accept),
            )
            for ((i, h) in variants.withIndex()) {
                val r = runCatching { getBytes(candidate, h) }.getOrNull() ?: continue
                if (r.code in 200..299 && r.bytes.isNotEmpty() && r.type.startsWith("image/")) {
                    if (candidate != url) PipelineState.log("  imagem obtida pelo espelho ${candidate.take(80)}")
                    return r
                }
                if (r.code in listOf(401, 403, 429)) blocked = true
                PipelineState.log("  imagem ${candidate.take(60)} variante ${i + 1} -> HTTP ${r.code} ${r.type.take(30)}")
            }
        }
        // Último recurso: a pilha de rede do Chrome (WebView), que CDNs com antibot costumam aceitar.
        val ctx = ChromeControlService.instance
        if (ctx != null && blocked) {
            for (candidate in imageAlternatives(url).take(2)) {
                val r = runCatching { WebViewImage.fetch(ctx, candidate) }.getOrNull()
                if (r != null) {
                    PipelineState.log("  imagem obtida pelo WebView (${r.bytes.size / 1024} KB, ${r.type}) ${candidate.take(70)}")
                    return r
                }
            }
        }
        return null
    }

    /**
     * URLs que servem a mesma imagem. O CDN da Magalu (a-static.mlcdn.com.br) barra clientes que não são
     * navegador, mas o mesmo caminho existe no domínio da loja: m.magazineluiza.com.br/a-static/<tamanho>/...
     */
    internal fun imageAlternatives(url: String): List<String> {
        val m = Regex("""^https?://a-static\.mlcdn\.com\.br/(\d+x\d+)/(.+)$""").find(url) ?: return listOf(url)
        val (size, rest) = m.destructured
        val mirror = "https://m.magazineluiza.com.br/a-static"
        return listOf(url, "$mirror/$size/$rest", "$mirror/800x800/$rest", "$mirror/420x420/$rest").distinct()
    }

    suspend fun postJson(url: String, json: String, headers: Map<String, String> = emptyMap()): Page =
        withContext(Dispatchers.IO) {
            val body = json.toRequestBody("application/json; charset=utf-8".toMediaType())
            val t0 = System.currentTimeMillis()
            client.newCall(build(url, headers).post(body).build()).execute().use { r ->
                val p = Page(r.request.url.toString(), r.body?.string().orEmpty(), r.code)
                PipelineState.log("POST ${url.take(90)} [${p.code}, ${System.currentTimeMillis() - t0}ms] ${p.body.take(200).replace("\n", " ")}")
                p
            }
        }
    suspend fun manage(url: String, method: String, payload: String? = null, headers: Map<String, String>): Page =
        withContext(Dispatchers.IO) {
            val requestBody = payload?.toRequestBody("application/json; charset=utf-8".toMediaType())
            client.newCall(build(url, headers).method(method, requestBody).build()).execute().use { r ->
                Page(r.request.url.toString(), r.body?.string().orEmpty(), r.code)
            }
        }

}

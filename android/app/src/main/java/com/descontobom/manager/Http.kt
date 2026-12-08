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

    suspend fun getBytes(url: String): Bytes = withContext(Dispatchers.IO) {
        client.newCall(build(url, emptyMap()).build()).execute().use { r ->
            Bytes(r.body?.bytes() ?: ByteArray(0), r.header("Content-Type").orEmpty(), r.code)
        }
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

package com.descontobom.manager

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlin.coroutines.resume

/**
 * HTML de uma página pela WebView do app (motor do Chrome, JavaScript ligado), para lojas que barram o OkHttp
 * (Amazon devolve 503/captcha) mas aceitam um navegador de verdade. Não usa prints nem o Chrome controlado,
 * então roda em paralelo com a fila do navegador.
 */
object WebViewHtml {
    class Out(val html: String?, val finalUrl: String?, val error: String?)

    private val gate = Semaphore(2)
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private const val CHUNK = 300_000
    private const val MAX = 4_000_000

    @SuppressLint("SetJavaScriptEnabled")
    suspend fun read(ctx: Context, url: String): Out = gate.withPermit {
        withContext(Dispatchers.Main) {
            val t = AppSettings.load(ctx).visionTimings
            val wv = WebView(ctx.applicationContext)
            try {
                wv.settings.javaScriptEnabled = true
                wv.settings.domStorageEnabled = true
                wv.settings.userAgentString = Http.USER_AGENT
                var last = SystemClock.elapsedRealtime()
                var status = 0
                val loaded = CompletableDeferred<Unit>()
                wv.webViewClient = object : WebViewClient() {
                    override fun onPageStarted(view: WebView?, u: String?, favicon: android.graphics.Bitmap?) { last = SystemClock.elapsedRealtime() }
                    override fun onReceivedHttpError(view: WebView?, req: android.webkit.WebResourceRequest?, resp: android.webkit.WebResourceResponse?) {
                        if (req?.isForMainFrame == true) status = resp?.statusCode ?: 0
                    }
                    override fun shouldOverrideUrlLoading(view: WebView?, req: android.webkit.WebResourceRequest?): Boolean {
                        val sch = req?.url?.scheme
                        return sch != "http" && sch != "https"
                    }
                    override fun onPageFinished(view: WebView?, u: String?) { last = SystemClock.elapsedRealtime(); loaded.complete(Unit) }
                }
                val t0 = SystemClock.elapsedRealtime()
                wv.loadUrl(url)
                if (withTimeoutOrNull(t.settleMaxMs.toLong()) { loaded.await() } == null) PipelineState.log("WebView HTML: a página não terminou de carregar em ${t.settleMaxMs / 1000.0} s")
                delay(t.settleMinMs.toLong())
                while (SystemClock.elapsedRealtime() - t0 < t.settleMaxMs && SystemClock.elapsedRealtime() - last < t.settleQuietMs) delay(200)

                suspend fun js(code: String): String? = suspendCancellableCoroutine { c -> wv.evaluateJavascript(code) { c.resume(it) } }
                fun unquote(raw: String?): String? = raw?.let { runCatching { (json.parseToJsonElement(it) as? JsonPrimitive)?.contentOrNull }.getOrNull() }

                val len = js("document.documentElement.outerHTML.length")?.trim()?.toIntOrNull() ?: return@withContext Out(null, null, "o script não devolveu nada")
                val sb = StringBuilder()
                var i = 0
                while (i < minOf(len, MAX)) {
                    sb.append(unquote(js("document.documentElement.outerHTML.substr($i,$CHUNK)")) ?: break)
                    i += CHUNK
                }
                val finalUrl = unquote(js("location.href"))
                PipelineState.log("WebView HTML: ${sb.length}/$len caracteres em ${(SystemClock.elapsedRealtime() - t0) / 1000.0} s (HTTP ${status.takeIf { it != 0 } ?: "?"}), ${finalUrl?.take(80)}")
                Out(sb.toString().takeIf { it.isNotBlank() }, finalUrl, null)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                PipelineState.log("WebView HTML: erro ${e.javaClass.simpleName} ${e.message}")
                Out(null, null, "${e.javaClass.simpleName}: ${e.message}")
            } finally {
                wv.destroy()
            }
        }
    }
}

package com.descontobom.manager

import android.annotation.SuppressLint
import android.content.Context
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * Baixa uma imagem pela rede do WebView (a mesma pilha do Chrome), para CDNs que barram o OkHttp mas aceitam navegador.
 * Abre a URL da imagem como página (origem = o próprio CDN), então um fetch(location.href) é mesma origem, sem CORS,
 * e devolve os bytes originais em base64.
 */
object WebViewImage {
    private const val JS = """(function(){fetch(location.href).then(function(r){return r.blob()}).then(function(b){
        var f=new FileReader();f.onload=function(){Android.done(String(f.result))};f.readAsDataURL(b)
    }).catch(function(e){Android.fail(String(e))})})()"""

    private class Bridge(val cont: kotlinx.coroutines.CancellableContinuation<Http.Bytes?>, val status: () -> Int) {
        @JavascriptInterface fun done(data: String) {
            val comma = data.indexOf(',')
            val type = data.substringAfter("data:", "").substringBefore(';')
            if (comma < 0 || !type.startsWith("image/")) {
                PipelineState.log("  WebView: não veio imagem (tipo '${type.take(30)}', HTTP ${status()})")
                if (cont.isActive) cont.resume(null)
                return
            }
            val bytes = runCatching { Base64.decode(data.substring(comma + 1), Base64.DEFAULT) }.getOrNull()
            if (cont.isActive) cont.resume(bytes?.takeIf { it.isNotEmpty() }?.let { Http.Bytes(it, type, 200) })
        }
        @JavascriptInterface fun fail(msg: String) {
            PipelineState.log("  WebView: fetch falhou: ${msg.take(80)} (HTTP ${status()})")
            if (cont.isActive) cont.resume(null)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    suspend fun fetch(ctx: Context, url: String, timeoutMs: Long = 20_000): Http.Bytes? =
        withContext(Dispatchers.Main) {
            var view: WebView? = null
            try {
                withTimeoutOrNull(timeoutMs) {
                    suspendCancellableCoroutine<Http.Bytes?> { cont ->
                        var status = 0
                        val wv = WebView(ctx.applicationContext).also { view = it }
                        wv.settings.javaScriptEnabled = true
                        wv.settings.userAgentString = Http.USER_AGENT
                        wv.addJavascriptInterface(Bridge(cont) { status }, "Android")
                        wv.webViewClient = object : WebViewClient() {
                            override fun onReceivedHttpError(v: WebView, req: WebResourceRequest, resp: WebResourceResponse) {
                                if (req.isForMainFrame) status = resp.statusCode
                            }
                            override fun onPageFinished(v: WebView, u: String?) { v.evaluateJavascript(JS, null) }
                        }
                        wv.loadUrl(url)
                    }
                }
            } finally {
                view?.destroy()
            }
        }
}

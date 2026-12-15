package com.descontobom.manager

import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Chamada ao OpenRouter com nova tentativa para limite de taxa (429) e erros temporários do provedor.
 * O modelo (ex.: gemini-2.5-flash-lite) pode ficar "rate-limited upstream" por alguns segundos; esperar e repetir costuma resolver.
 * Também limita as chamadas simultâneas, para o próprio Spider não provocar o 429.
 */
object OpenRouterCall {
    /** Chamadas ao mesmo tempo (Vision das 3 filas + Editor de IA). */
    private val gate = Semaphore(2)
    private val retryable = setOf(429, 500, 502, 503, 504, 529)
    internal const val MAX_ATTEMPTS = 4

    /** Espera antes da tentativa [attempt] (1 = depois da primeira falha): o Retry-After do servidor (até 30 s) ou 3, 6, 12 s, com folga aleatória. */
    internal fun waitMs(attempt: Int, retryAfterSeconds: Long?, jitter: Long = (0..800L).random()): Long {
        val base = retryAfterSeconds?.coerceIn(1, 30)?.times(1000) ?: (3000L shl (attempt - 1).coerceAtMost(3))
        return base + jitter
    }

    internal fun isRetryable(code: Int) = code in retryable

    /** Devolve (código HTTP, corpo). A espera entre tentativas fica fora do semáforo, para não travar as outras chamadas. */
    suspend fun execute(client: OkHttpClient, label: String, build: () -> Request): Pair<Int, String> {
        var attempt = 1
        while (true) {
            var retryAfter: Long? = null
            val (code, text) = gate.withPermit {
                client.newCall(build()).execute().use { resp ->
                    retryAfter = resp.header("Retry-After")?.trim()?.toLongOrNull()
                    resp.code to resp.body?.string().orEmpty()
                }
            }
            if (!isRetryable(code) || attempt >= MAX_ATTEMPTS) return code to text
            val wait = waitMs(attempt, retryAfter)
            PipelineState.log("$label: HTTP $code, nova tentativa ${attempt + 1}/$MAX_ATTEMPTS em ${wait / 1000.0} s")
            delay(wait)
            attempt++
        }
    }
}

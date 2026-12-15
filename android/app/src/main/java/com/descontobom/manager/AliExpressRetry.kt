package com.descontobom.manager

import kotlinx.coroutines.delay
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A API pode retornar HTTP 200 com ApiCallLimit no corpo. */
object AliExpressRetry {
    fun rateLimited(status: Int, body: String): Boolean = status == 429 || runCatching {
        Json.parseToJsonElement(body).jsonObject["error_response"]?.jsonObject?.get("code")?.jsonPrimitive?.content == "ApiCallLimit"
    }.getOrDefault(false)

    suspend fun call(
        request: suspend () -> Pair<Int, String>,
        wait: suspend (Long) -> Unit = { delay(it) },
        onRetry: (Int, Long) -> Unit = { _, _ -> },
    ): Pair<Int, String> {
        var result = request()
        for ((index, pause) in listOf(2_000L, 4_000L).withIndex()) {
            if (!rateLimited(result.first, result.second)) return result
            onRetry(index + 1, pause)
            wait(pause)
            result = request()
        }
        return result
    }
}

package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/** Chamada de texto (sem imagem) ao OpenRouter, com a mesma chave do Vision Crawler. */
object Llm {
    private const val ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    class Result(val text: String?, val error: String?)

    /**
     * Modelos de raciocínio (DeepSeek, etc.) gastam parte de max_tokens pensando e podem devolver content vazio,
     * ou não aceitar response_format. Por isso: folga grande de tokens e, se vier vazio, uma 2ª tentativa sem json_object.
     */
    suspend fun complete(
        ctx: Context, model: String, prompt: String, asJson: Boolean, maxTokens: Int, label: String, timeoutMs: Long = 90_000,
    ): Result {
        val budget = maxOf(maxTokens * 6, 3000)
        val first = attempt(ctx, model, prompt, asJson, budget, label, timeoutMs)
        if (first.text != null || !asJson || first.error?.startsWith("resposta vazia") != true) return first
        PipelineState.log("Editor IA: $label veio vazio; repetindo sem json_object")
        return attempt(ctx, model, prompt, false, budget * 2, label, timeoutMs)
    }

    /** A API de decisões usa uma pergunta sim/não por categoria, permitindo múltiplas categorias. */
    suspend fun decideCategories(ctx: Context, model: String, state: String, categories: List<SiteCategory>): Result = withContext(Dispatchers.IO) {
        val key = AppSettings.load(ctx).visionApiKey
        if (key.isBlank()) return@withContext Result(null, "falta a API Key do OpenRouter")
        val start = System.currentTimeMillis()
        try {
            val body = buildJsonObject {
                put("model", model)
                put("state", state.take(12000))
                putJsonObject("questions") {
                    categories.forEach { category ->
                        putJsonObject("category_${category.id}") {
                            put("type", "noul")
                            put("instructions", PromptSettings.get(ctx, "promptDecision", "Este produto pertence à categoria {{category}}? {{description}}").replace("{{category}}", category.name).replace("{{description}}", category.description.take(2000)))
                        }
                    }
                }
            }.toString()
            val req = Request.Builder().url("https://openrouter.ai/api/alpha/decisions")
                .header("Authorization", "Bearer $key").header("X-Title", "DescontoBom Spider")
                .post(body.toRequestBody("application/json".toMediaType())).build()
            val (code, text) = Http.client.newCall(req).execute().use { it.code to it.body?.string().orEmpty() }
            if (code !in 200..299) return@withContext Result(null, "OpenRouter HTTP $code: ${text.take(160).replace("\n", " ")}")
            val root = json.parseToJsonElement(text).jsonObject
            val cost = (root["usage"] as? JsonObject)?.get("cost")?.jsonPrimitive?.doubleOrNull
            PipelineState.log("Editor IA: categorias · $model" + (cost?.let { " · US$ " + "%.6f".format(it) } ?: "") + " · ${(System.currentTimeMillis()-start)/1000.0} s")
            Result(text, null)
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
          catch (e: Exception) { Result(null, "${e.javaClass.simpleName}: ${e.message}") }
    }

    private suspend fun attempt(
        ctx: Context, model: String, prompt: String, asJson: Boolean, maxTokens: Int, label: String, timeoutMs: Long,
    ): Result = withContext(Dispatchers.IO) {
        val key = AppSettings.load(ctx).visionApiKey
        if (key.isBlank()) return@withContext Result(null, "falta a API Key do OpenRouter")
        val t0 = System.currentTimeMillis()
        try {
            val body = buildJsonObject {
                put("model", model)
                put("temperature", 0.4)
                put("max_tokens", maxTokens)
                if (asJson) putJsonObject("response_format") { put("type", "json_object") }
                putJsonObject("usage") { put("include", true) }
                put("messages", buildJsonArray {
                    add(buildJsonObject { put("role", "user"); put("content", prompt) })
                })
            }.toString()
            val client = Http.client.newBuilder().readTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
            val req = Request.Builder().url(ENDPOINT)
                .header("Authorization", "Bearer $key")
                .header("X-Title", "DescontoBom Spider")
                .post(body.toRequestBody("application/json".toMediaType())).build()
            val (code, text) = client.newCall(req).execute().use { it.code to it.body?.string().orEmpty() }
            if (code !in 200..299) return@withContext Result(null, "OpenRouter HTTP $code: ${text.take(160).replace("\n", " ")}")
            val root = json.parseToJsonElement(text).jsonObject
            root["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull?.let { return@withContext Result(null, "OpenRouter: $it") }
            val content = root["choices"]?.jsonArray?.firstOrNull()?.jsonObject?.get("message")?.jsonObject?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
            val choice = root["choices"]?.jsonArray?.firstOrNull()?.jsonObject
            val finish = choice?.get("finish_reason")?.jsonPrimitive?.contentOrNull
            val reasoning = choice?.get("message")?.jsonObject?.let { m -> (m["reasoning"] ?: m["reasoning_content"])?.jsonPrimitive?.contentOrNull }.orEmpty()
            val usage = root["usage"] as? JsonObject
            val cost = usage?.get("cost")?.jsonPrimitive?.doubleOrNull
            PipelineState.log("Editor IA: $label · $model" + (cost?.let { " · US$ " + "%.6f".format(it) } ?: "") + " · ${(System.currentTimeMillis() - t0) / 1000.0} s")
            if (content.isBlank()) PipelineState.log("Editor IA: $label sem content (finish=$finish, raciocínio=${reasoning.length} caracteres, json=$asJson, max_tokens=$maxTokens)")
            Result(content.takeIf { it.isNotBlank() }, if (content.isBlank()) "resposta vazia (finish=$finish)" else null)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Result(null, "${e.javaClass.simpleName}: ${e.message}")
        }
    }
}

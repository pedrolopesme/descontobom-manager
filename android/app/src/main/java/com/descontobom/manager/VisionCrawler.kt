package com.descontobom.manager

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Vision Crawler: manda os prints da página (tirados pelo Chrome) para um modelo de visão do OpenRouter
 * e recebe os dados do produto em JSON. Chave, modelo e tamanho da imagem vêm de "Vision Crawler Settings".
 */
object VisionCrawler {
    private const val ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; prettyPrint = true }

    class Result(
        val data: JsonObject?,        // dados do produto extraídos
        val error: String?,
        val model: String = "",
        val promptTokens: Int = 0,
        val completionTokens: Int = 0,
        val costUsd: Double? = null,
        val millis: Long = 0,
    ) {
        fun pretty(): String = data?.let { json.encodeToString(JsonObject.serializer(), it) }.orEmpty()
        fun summary(): String = "$model · ${promptTokens} tok entrada + ${completionTokens} saída" +
            (costUsd?.let { " · US$ " + "%.6f".format(it) } ?: "") + " · ${millis / 1000.0} s"
    }

    private val prompt = """
Você recebe prints consecutivos (rolagem de cima para baixo) da MESMA página de produto de uma loja brasileira. Extraia tudo o que for visível e devolva SOMENTE um objeto JSON, sem texto fora dele.

Regras:
- Use só o que está visível nos prints. Não invente. Campo desconhecido = null.
- Números com ponto decimal e sem símbolo de moeda (R$ 1.234,56 -> 1234.56).
- Os prints se sobrepõem: una as informações e não repita itens.
- "price_current" é o menor preço que o comprador paga pela condição mais simples e destacada; liste TODOS os preços vistos em "prices", cada um com a condição (ex.: "no Pix com cupom", "sem cupom, outros métodos", "parcelado").
- Se a página não for de produto (captcha, login, erro, página inicial), use is_product_page=false e explique em page_issues.

Formato:
{
  "is_product_page": true,
  "page_issues": null,
  "store": "nome da loja",
  "seller": "vendedor ou loja oficial",
  "name": "título completo do produto",
  "brand": null,
  "price_current": 0.0,
  "price_original": null,
  "discount_percent": null,
  "prices": [{"label": "...", "value": 0.0, "condition": "..."}],
  "coupon": {"required": false, "code": null, "description": null},
  "installments": null,
  "shipping": null,
  "rating": null,
  "rating_count": null,
  "sold_count": null,
  "availability": null,
  "variants": [{"type": "cor/tamanho/...", "options": ["..."]}],
  "description": "descrição longa visível",
  "specs": {"característica": "valor"},
  "badges": ["Oficial", "Frete grátis", "..."]
}
""".trim()

    /** Reduz o print (lado maior = [maxPx]) e devolve JPEG em base64: menos pixels = menos tokens = mais barato. */
    private fun encode(file: File, maxPx: Int): String {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxPx) sample *= 2
        val bmp = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("não consegui abrir ${file.name}")
        val longSide = maxOf(bmp.width, bmp.height)
        val scaled = if (longSide > maxPx) {
            val f = maxPx.toFloat() / longSide
            Bitmap.createScaledBitmap(bmp, (bmp.width * f).toInt(), (bmp.height * f).toInt(), true)
        } else bmp
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 80, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    suspend fun extract(ctx: Context, files: List<File>): Result = withContext(Dispatchers.IO) {
        val cfg = AppSettings.load(ctx)
        if (cfg.visionApiKey.isBlank()) return@withContext Result(null, "Configure a API Key em Configurações > Vision Crawler Settings")
        if (files.isEmpty()) return@withContext Result(null, "Nenhum print para ler")
        val t0 = System.currentTimeMillis()
        try {
            val images = files.map { encode(it, cfg.visionImageMaxPx) }
            val body = buildJsonObject {
                put("model", cfg.visionModel)
                put("temperature", 0)
                put("max_tokens", 2500)
                putJsonObject("response_format") { put("type", "json_object") }
                putJsonObject("usage") { put("include", true) }   // pede o custo em dólares na resposta
                putJsonArray("messages") {
                    add(buildJsonObject {
                        put("role", "user")
                        put("content", buildJsonArray {
                            add(buildJsonObject { put("type", "text"); put("text", prompt) })
                            images.forEach { b64 ->
                                add(buildJsonObject {
                                    put("type", "image_url")
                                    putJsonObject("image_url") { put("url", "data:image/jpeg;base64,$b64") }
                                })
                            }
                        })
                    })
                }
            }.toString()
            PipelineState.log("Vision: ${cfg.visionModel}, ${files.size} print(s), ${images.sumOf { it.length } / 1024} KB enviados")

            val client = Http.client.newBuilder().readTimeout(120, TimeUnit.SECONDS).build()
            val req = Request.Builder().url(ENDPOINT)
                .header("Authorization", "Bearer ${cfg.visionApiKey}")
                .header("X-Title", "Descontobom Manager")
                .post(body.toRequestBody("application/json".toMediaType())).build()
            val (code, text) = client.newCall(req).execute().use { it.code to it.body?.string().orEmpty() }
            val ms = System.currentTimeMillis() - t0
            if (code !in 200..299) {
                PipelineState.log("Vision: HTTP $code ${text.take(300).replace("\n", " ")}")
                return@withContext Result(null, "OpenRouter HTTP $code: ${text.take(200)}", cfg.visionModel, millis = ms)
            }

            val root = json.parseToJsonElement(text).jsonObject
            val err = root["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
            if (err != null) return@withContext Result(null, "OpenRouter: $err", cfg.visionModel, millis = ms)
            val content = root["choices"]?.jsonArray?.firstOrNull()?.jsonObject?.get("message")?.jsonObject?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
            val usage = root["usage"]?.jsonObject
            val pt = usage?.get("prompt_tokens")?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0
            val ct = usage?.get("completion_tokens")?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0
            val cost = usage?.get("cost")?.jsonPrimitive?.doubleOrNull

            val start = content.indexOf('{'); val end = content.lastIndexOf('}')
            val data = if (start >= 0 && end > start) runCatching { json.parseToJsonElement(content.substring(start, end + 1)).jsonObject }.getOrNull() else null
            val r = Result(data, if (data == null) "O modelo não devolveu JSON válido: ${content.take(200)}" else null, cfg.visionModel, pt, ct, cost, ms)
            PipelineState.log("Vision: ${r.summary()}")
            r
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            PipelineState.log("Vision: erro ${e.javaClass.simpleName} ${e.message}")
            Result(null, "${e.javaClass.simpleName}: ${e.message}", cfg.visionModel, millis = System.currentTimeMillis() - t0)
        }
    }

    /** Monta o Product a partir do JSON extraído. A imagem fica vazia: o print não tem a URL da foto do produto. */
    fun toProduct(data: JsonObject, link: String): Product? {
        fun str(k: String) = (data[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it != "null" }.orEmpty()
        fun num(k: String) = (data[k] as? JsonPrimitive)?.doubleOrNull
        val name = str("name").ifBlank { return null }
        val price = num("price_current") ?: return null
        val full = num("price_original")?.takeIf { it > price } ?: price
        return Product(
            id = "", name = name.take(250), fullPrice = full, discountedPrice = price, picture = "",
            url = link, originalUrl = link, description = str("description").take(600),
            rating = num("rating") ?: 0.0, ratingCount = num("rating_count")?.toInt() ?: 0,
            storeDomain = UrlUtils.host(link),
        )
    }
}

package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.FormBody
import okhttp3.Request
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * O AliExpress também bloqueia leitura da página, então usamos a API de afiliados
 * (aliexpress.affiliate.productdetail.get), igual ao crawler em Go.
 * Credenciais sincronizadas pelo Manager, com fallback para a instalação anterior.
 */
object AliExpressApi {
    private class Creds(val key: String, val secret: String, val tracking: String)
    private var creds: Creds? = null
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private const val ENDPOINT = "https://api-sg.aliexpress.com/sync"
    private const val METHOD = "aliexpress.affiliate.productdetail.get"

    fun init(ctx: Context) {
        creds = runCatching {
            val managed = ctx.getSharedPreferences("store_credentials", Context.MODE_PRIVATE).getString("config", null)
            val fromManager = managed?.let { runCatching { json.parseToJsonElement(it).jsonObject["aliexpress.com"]?.jsonObject }.getOrNull() }
            val o = if (managed != null) requireNotNull(fromManager) else json.parseToJsonElement(ctx.assets.open("aliexpress.json").bufferedReader().use { it.readText() }).jsonObject
            Creds(o["app_key"]!!.jsonPrimitive.content, o["app_secret"]!!.jsonPrimitive.content, o["tracking_id"]?.jsonPrimitive?.content ?: "descontobom")
        }.getOrNull()
    }

    fun handles(host: String) = host.endsWith("aliexpress.com") || host.endsWith("aliexpress.us")

    private val idRegex = Regex("(\\d{10,})\\.html")
    fun productId(url: String): String? = idRegex.find(url)?.groupValues?.get(1)

    private fun hmacSha256(secret: String, data: String): String {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(secret.toByteArray(), "HmacSHA256")) }
        return mac.doFinal(data.toByteArray()).joinToString("") { "%02X".format(it) }
    }

    suspend fun fetch(promo: Promotion): Product? {
        val c = creds ?: run { PipelineState.log("AliExpress: sem credenciais; configure a loja no Manager"); return null }
        var id = productId(promo.url)
        if (id == null) {                                       // link curto (a.aliexpress.com, s.click...): segue o redirecionamento
            val final = Http.get(promo.url).finalUrl
            id = productId(final)
        }
        if (id == null) { PipelineState.log("AliExpress: não achei o id do produto em ${promo.url}"); return null }

        val (code, body) = AliExpressRetry.call(
            request = {
                val params = sortedMapOf(
                    "app_key" to c.key, "sign_method" to "sha256", "timestamp" to System.currentTimeMillis().toString(),
                    "partner_id" to "iop-sdk-python-20220609", "method" to METHOD, "simplify" to "false", "format" to "json",
                    "fields" to "commission_rate,sale_price", "product_ids" to id, "target_currency" to "BRL", "target_language" to "PT",
                    "tracking_id" to c.tracking, "country" to "BR",
                )
                params["sign"] = hmacSha256(c.secret, params.entries.joinToString("") { it.key + it.value })
                val form = FormBody.Builder().also { b -> params.forEach { (k, v) -> b.add(k, v) } }.build()
                withContext(Dispatchers.IO) {
                    Http.client.newCall(Request.Builder().url(ENDPOINT).post(form).build()).execute().use { it.code to it.body?.string().orEmpty() }
                }
            },
            onRetry = { attempt, waitMs -> PipelineState.log("AliExpress: limite temporário da API; nova tentativa $attempt em ${waitMs / 1000} s") },
        )
        PipelineState.log("AliExpress API produto $id [$code] ${body.take(160).replace("\n", " ")}")
        if (code !in 200..299) return null
        if (AliExpressRetry.rateLimited(code, body)) {
            PipelineState.log("AliExpress: limite de chamadas persistiu após as tentativas; oferta não publicada")
            return null
        }

        val node = runCatching {
            val result = json.parseToJsonElement(body).jsonObject["aliexpress_affiliate_productdetail_get_response"]!!
                .jsonObject["resp_result"]!!.jsonObject["result"]!!.jsonObject
            (result["products"]!!.jsonObject["product"] as JsonArray).firstOrNull() as? JsonObject
        }.getOrNull() ?: run { PipelineState.log("AliExpress: produto $id não encontrado (resposta: ${body.take(240)})"); return null }

        fun s(k: String) = (node[k] as? JsonElement)?.let { runCatching { it.jsonPrimitive.content }.getOrNull() }.orEmpty()
        val price = UrlUtils.parsePrice(s("target_sale_price")) ?: UrlUtils.parsePrice(s("sale_price")) ?: return null
        val full = UrlUtils.parsePrice(s("target_original_price")) ?: price
        val name = s("product_title").ifBlank { return null }
        val rating = s("evaluate_rate").removeSuffix("%").toDoubleOrNull()?.let { it / 100 * 5 } ?: 0.0
        return Product(
            id = "",
            name = name.trim().take(250),
            fullPrice = if (full > price) full else price,
            discountedPrice = price,
            picture = s("product_main_image_url"),
            imageApi = s("product_main_image_url"),
            url = s("promotion_link").ifBlank { UrlUtils.sanitize(promo.url) ?: promo.url },   // link de afiliado
            originalUrl = promo.url,
            description = name.trim().take(600),
            rating = rating,
            ratingCount = 0,
            storeDomain = "aliexpress.com",
        )
    }
}

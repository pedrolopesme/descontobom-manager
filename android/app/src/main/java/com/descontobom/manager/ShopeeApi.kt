package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.security.MessageDigest

/**
 * A página da Shopee é um shell de JavaScript (sem nome, preço nem imagem no HTML), então usamos
 * a API de afiliados deles (GraphQL), como o crawler em Go: productOfferV2(itemId).
 * Credenciais em assets/shopee.json (fora do git).
 */
object ShopeeApi {
    private class Creds(val endpoint: String, val key: String, val secret: String)
    private var creds: Creds? = null
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun init(ctx: Context) {
        creds = runCatching {
            val o = json.parseToJsonElement(ctx.assets.open("shopee.json").bufferedReader().use { it.readText() }).jsonObject
            Creds(o["endpoint"]!!.jsonPrimitive.content, o["app_key"]!!.jsonPrimitive.content, o["app_secret"]!!.jsonPrimitive.content)
        }.getOrNull()
    }

    fun handles(host: String) = host.endsWith("shopee.com.br")

    private val longUrl = Regex("-i\\.\\d+\\.(\\d+)")
    private val shortUrl = Regex("/product/\\d+/(\\d+)")

    fun itemId(url: String): String? = longUrl.find(url)?.groupValues?.get(1) ?: shortUrl.find(url)?.groupValues?.get(1)

    private fun sha256(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    suspend fun fetch(promo: Promotion): Product? {
        val c = creds ?: run { PipelineState.log("Shopee: sem credenciais (assets/shopee.json)"); return null }
        var url = promo.url
        var id = itemId(url)
        if (id == null) {                                   // link curto s.shopee.com.br: resolve o redirecionamento
            url = Http.get(url).finalUrl
            id = itemId(url)
        }
        if (id == null) { PipelineState.log("Shopee: não achei o id do produto em $url"); return null }

        val query = "{ productOfferV2(itemId:$id){ nodes { productName itemId priceMin imageUrl shopName productLink offerLink ratingStar priceDiscountRate shopId } } }"
        val payload = buildJsonObject { put("query", query) }.toString()
        val ts = System.currentTimeMillis() / 1000
        val auth = "SHA256 Credential=${c.key}, Signature=${sha256("${c.key}$ts$payload${c.secret}")}, Timestamp=$ts"

        val (code, body) = withContext(Dispatchers.IO) {
            val req = Request.Builder().url(c.endpoint).header("Authorization", auth)
                .post(payload.toRequestBody("application/json".toMediaType())).build()
            Http.client.newCall(req).execute().use { it.code to it.body?.string().orEmpty() }
        }
        PipelineState.log("Shopee API item $id [$code] ${body.take(160).replace("\n", " ")}")
        if (code !in 200..299) return null

        val node = runCatching {
            json.parseToJsonElement(body).jsonObject["data"]!!.jsonObject["productOfferV2"]!!.jsonObject["nodes"]!!.jsonArray.firstOrNull() as? JsonObject
        }.getOrNull() ?: run { PipelineState.log("Shopee: produto $id não encontrado na API (resposta: ${body.take(200)})"); return null }

        fun s(k: String) = node[k]?.jsonPrimitive?.content.orEmpty()
        val price = UrlUtils.parsePrice(s("priceMin")) ?: return null
        val rate = s("priceDiscountRate").toDoubleOrNull() ?: 0.0
        val full = if (rate in 1.0..95.0) price / (1 - rate / 100) else price
        val name = s("productName").ifBlank { return null }
        return Product(
            id = "",
            name = name.trim().take(250),
            fullPrice = Math.round(full * 100) / 100.0,
            discountedPrice = price,
            picture = s("imageUrl"),
            url = s("offerLink").ifBlank { UrlUtils.sanitize(url) ?: url },     // offerLink já é o link de afiliado
            originalUrl = promo.url,
            description = name.trim().take(600),
            rating = s("ratingStar").toDoubleOrNull() ?: 0.0,
            ratingCount = 0,
            storeDomain = "shopee.com.br",
        )
    }
}

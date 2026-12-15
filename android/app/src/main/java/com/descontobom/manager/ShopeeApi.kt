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
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.security.MessageDigest

/**
 * A página da Shopee é um shell de JavaScript (sem nome, preço nem imagem no HTML), então usamos
 * a API de afiliados deles (GraphQL), como o crawler em Go: productOfferV2(itemId).
 * Credenciais sincronizadas pelo Manager, com fallback para a instalação anterior.
 */
object ShopeeApi {
    private class Creds(val endpoint: String, val key: String, val secret: String)
    private var creds: Creds? = null
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun init(ctx: Context) {
        creds = runCatching {
            val managed = ctx.getSharedPreferences("store_credentials", Context.MODE_PRIVATE).getString("config", null)
            val fromManager = managed?.let { runCatching { json.parseToJsonElement(it).jsonObject["shopee.com.br"]?.jsonObject }.getOrNull() }
            val o = if (managed != null) requireNotNull(fromManager) else json.parseToJsonElement(ctx.assets.open("shopee.json").bufferedReader().use { it.readText() }).jsonObject
            Creds(o["endpoint"]?.jsonPrimitive?.content ?: "https://open-api.affiliate.shopee.com.br/graphql", o["app_key"]!!.jsonPrimitive.content, o["app_secret"]!!.jsonPrimitive.content)
        }.getOrNull()
    }

    fun handles(host: String): Boolean {
        val domain = host.lowercase().removePrefix("www.")
        return domain == "shopee.com.br" || domain.endsWith(".shopee.com.br") || domain == "shp.ee" || domain.endsWith(".shp.ee")
    }

    private val longUrl = Regex("-i\\.\\d+\\.(\\d+)")
    private val shortUrl = Regex("/(?:product|opaanlp)/\\d+/(\\d+)")

    fun itemId(url: String): String? = longUrl.find(url)?.groupValues?.get(1) ?: shortUrl.find(url)?.groupValues?.get(1)

    private val noRedirect by lazy { Http.client.newBuilder().followRedirects(false).followSslRedirects(false).build() }

    /** Procura o itemId num texto, também em versões URL-encoded e com barras escapadas (JSON/JS). */
    private fun findId(text: String): String? {
        var t = text.replace("\\/", "/").replace("\\u002F", "/")
        repeat(4) {                                         // decodifica em camadas (%252F -> %2F -> /)
            itemId(t)?.let { return it }
            val d = runCatching { java.net.URLDecoder.decode(t, "UTF-8") }.getOrDefault(t)
            if (d == t) return null
            t = d
        }
        return itemId(t)
    }

    private fun decodeUrl(u: String): String {
        var t = u.replace("&amp;", "&")
        repeat(3) { if (t.startsWith("http%")) t = runCatching { java.net.URLDecoder.decode(t, "UTF-8") }.getOrDefault(t) }
        return t
    }

    /**
     * Link curto: percorre os redirecionamentos um a um (como o crawler em Go, que para no primeiro),
     * olhando o Location de cada salto e, se a resposta for 200, o corpo (meta refresh / JS / og:url).
     * Tenta primeiro sem User-Agent de navegador (o Go usa o padrão) e depois com o de celular.
     */
    private suspend fun resolveShort(start: String): String? = withContext(Dispatchers.IO) {
        for (ua in listOf<String?>(null, Http.USER_AGENT)) {
            var cur = start
            for (hop in 1..6) {
                val b = runCatching { Request.Builder().url(cur) }.getOrNull() ?: run { PipelineState.log("Shopee: URL inválida ${cur.take(120)}"); null } ?: break
                if (ua != null) b.header("User-Agent", ua).header("Accept-Language", "pt-BR,pt;q=0.9")
                val result = runCatching {
                    noRedirect.newCall(b.build()).execute().use { r ->
                        Triple(r.code, r.header("Location"), if (r.code in 300..399) "" else r.body?.string().orEmpty())
                    }
                }.getOrElse { PipelineState.log("Shopee: salto $hop falhou: ${it.javaClass.simpleName} ${it.message}"); null } ?: break
                val (code, loc, body) = result
                PipelineState.log("Shopee salto $hop [${if (ua == null) "sem UA" else "UA mobile"}] $code ${loc?.take(140).orEmpty()} ${body.length}B")
                findId(loc.orEmpty())?.let { return@withContext it }
                if (body.isNotEmpty()) {
                    findId(body)?.let { return@withContext it }
                    val meta = Regex("(?i)url=([^\"'>]+)").find(body)?.groupValues?.get(1)
                    val js = Regex("location(?:\\.href)?\\s*=\\s*[\"']([^\"']+)").find(body)?.groupValues?.get(1)
                    val next = (meta ?: js)?.let { decodeUrl(it) }
                    if (next != null && next.startsWith("http") && next != cur) { PipelineState.log("Shopee: seguindo ${next.take(140)}"); cur = next; continue }
                    val encoded = Regex("https?(?:%3A|:)(?:%2F|/)[^\"'<>\\s]{0,200}").findAll(body).take(3).joinToString(" | ") { it.value.take(160) }
                    PipelineState.log("Shopee: sem id no corpo. URLs: $encoded")
                    break
                }
                if (loc.isNullOrBlank()) break
                cur = runCatching { r2(cur, loc) }.getOrNull() ?: break
            }
        }
        null
    }

    private fun r2(base: String, loc: String): String = base.toHttpUrl().resolve(loc)!!.toString()

    private fun sha256(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    suspend fun fetch(promo: Promotion): Product? {
        val c = creds ?: run { PipelineState.log("Shopee: sem credenciais; configure a loja no Manager"); return null }
        var url = promo.url
        var id = itemId(url)
        if (id == null) {                                   // link curto s.shopee.com.br: resolve o redirecionamento
            id = resolveShort(url)
        }
        if (id == null) { PipelineState.log("Shopee: não achei o id do produto em $url"); return null }

        val query = "{ productOfferV2(itemId:$id){ nodes { productName itemId price priceMin priceMax imageUrl shopName productLink offerLink ratingStar priceDiscountRate shopId } } }"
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

        PipelineState.log("Shopee nó: ${node.toString().take(500)}")
        fun s(k: String) = node[k]?.jsonPrimitive?.content.orEmpty()
        val price = UrlUtils.parsePrice(s("priceMin")) ?: return null
        val rate = s("priceDiscountRate").toDoubleOrNull() ?: 0.0
        val full = if (rate in 1.0..95.0) price / (1 - rate / 100) else price
        val name = s("productName").ifBlank { return null }
        val offerLink = s("offerLink").ifBlank {
            PipelineState.log("Shopee: a API não devolveu offerLink para o item $id; oferta não publicada (sem o link de afiliado da nossa conta)")
            return null
        }
        return Product(
            id = "",
            name = name.trim().take(250),
            fullPrice = Math.round(full * 100) / 100.0,
            discountedPrice = price,
            picture = s("imageUrl"),
            imageApi = s("imageUrl"),
            url = offerLink,                                                    // offerLink já é o link de afiliado da nossa conta
            affiliateVerified = true,
            originalUrl = promo.url,
            description = name.trim().take(600),
            rating = s("ratingStar").toDoubleOrNull() ?: 0.0,
            ratingCount = 0,
            storeDomain = "shopee.com.br",
        )
    }
}

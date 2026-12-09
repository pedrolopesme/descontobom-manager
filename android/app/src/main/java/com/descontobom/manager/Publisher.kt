package com.descontobom.manager

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.time.Instant

/** Envia produtos para o site: POST {site}/api/promotions com o cabeçalho x-api-key. */
class Publisher(private val site: String, private val apiKey: String, private val images: ImageStorage? = null) {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private var stores: List<SiteStore>? = null

    /** Slug da última oferta enviada; a página fica em {site}/promocao/{slug}. */
    var lastSlug: String? = null
        private set

    private val headers get() = mapOf("x-api-key" to apiKey)

    suspend fun loadStores(): List<SiteStore> {
        stores?.let { return it }
        val body = Http.getOk("$site/api/stores").body
        val root = json.parseToJsonElement(body)
        val arr = when (root) {
            is JsonArray -> root
            is JsonObject -> (root["stores"] ?: root["data"]) as? JsonArray ?: JsonArray(emptyList())
            else -> JsonArray(emptyList())
        }
        val list = arr.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            val id = o.p("id")?.toIntOrNull() ?: return@mapNotNull null
            SiteStore(id, o.p("name").orEmpty(), o.p("domain").orEmpty(), o.p("slug").orEmpty())
        }
        stores = list
        return list
    }

    private fun JsonObject.p(k: String) = (get(k) as? JsonPrimitive)?.content

    /** Casa o host do produto com a loja cadastrada no site, também quando só muda o final (mercadolivre.com.br x mercadolivre.com). */
    fun storeFor(domain: String): SiteStore? {
        val d = domain.lowercase().removePrefix("www.")
        return stores.orEmpty().firstOrNull {
            val sd = it.domain.lowercase().removePrefix("www.")
            sd.isNotBlank() && (d.endsWith(sd) || d.startsWith("$sd.") || sd.contains(d) || ".$d.".contains(".$sd."))
        }
    }

    /** Devolve null se publicou, ou a mensagem de erro. */
    suspend fun publish(product: Product, onStep: (ItemStatus) -> Unit = {}): String? {
        // Trava: página de parceiro do Mercado Livre (/social/) nunca vai para o site, qualquer que seja o caminho que a trouxe até aqui.
        if (UrlUtils.isMercadoLivrePartnerPage(product.url)) {
            PipelineState.log("  BLOQUEADO: o endereço é uma página de parceiro do Mercado Livre (/social/): ${product.url.take(90)}")
            return "bloqueado: o endereço é a página de um parceiro do Mercado Livre (/social/), não a do produto"
        }
        val store = storeFor(product.storeDomain) ?: return "loja ${product.storeDomain} não cadastrada no site (lojas conhecidas: ${stores.orEmpty().joinToString { it.domain }})"
        PipelineState.log("  loja do site: ${store.name} (id ${store.id})")
        val id = UrlUtils.fnv1a("${product.name}-${store.name}")
        val slug = UrlUtils.slugify("${UrlUtils.truncate(product.name, 80)}-$id")
        val now = Instant.now().toString()
        lastSlug = slug

        // A CDN da loja não pode ser servida pelo site: copia a imagem para o Firebase Storage.
        val picture = if (product.picture.isBlank()) "" else {
            onStep(ItemStatus.Uploading)
            val storage = images ?: return "sem credencial do Firebase nas Configurações: não dá para copiar a imagem"
            try { storage.mirror(id, product.picture) } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { return "falha copiando a imagem: ${e.javaClass.simpleName}: ${e.message}" }
        }

        val payload = buildJsonObject {
            put("publishing_id", (System.currentTimeMillis() / 1000).toInt())
            put("promotion_id", id)
            put("name", product.name)
            put("description", "<p>${escapeHtml(product.description.ifBlank { product.name })}</p>")
            put("discount_info", "")
            put("full_price", product.fullPrice)
            put("discounted_price", product.discountedPrice)
            put("discount_percentage", product.discountPercentage)
            put("slug", slug)
            put("store_url", product.url)
            put("store_affiliate_url", product.url)
            put("created_at", now)
            put("updated_at", now)
            putJsonObject("store") {
                put("id", store.id); put("name", store.name); put("domain", store.domain); put("slug", store.slug)
            }
            putJsonArray("images") {
                add(buildJsonObject { put("name", "$id.jpg"); put("url", picture) })
            }
            put("video", "")
            put("tags", buildJsonArray { })
            put("categories", buildJsonArray { })
            putJsonObject("seo") {
                put("title", UrlUtils.truncate(product.name, 50))
                put("description", UrlUtils.truncate(product.description.ifBlank { product.name }, 155))
                put("picture", picture)
                put("rating", product.rating)
                put("rating_count", product.ratingCount)
            }
        }

        onStep(ItemStatus.Publishing)
        var last = ""
        repeat(3) {
            val r = Http.postJson("$site/api/promotions", payload.toString(), headers)
            if (r.code == 201 || r.code == 200) return null
            last = "HTTP ${r.code}: ${r.body.take(160)}"
            if (r.code != 500) return last          // só repete erro de servidor
        }
        return last
    }

    fun productId(product: Product, store: SiteStore) = UrlUtils.fnv1a("${product.name}-${store.name}")

    private fun escapeHtml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}

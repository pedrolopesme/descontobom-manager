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

    /** Carrega as categorias reais do catálogo para restringir as escolhas da IA. */
    suspend fun loadCategories(): List<SiteCategory> {
        val root = json.parseToJsonElement(Http.getOk("$site/api/categories").body) as? JsonArray ?: error("Lista de categorias inválida")
        return root.mapNotNull { item ->
            val obj = item as? JsonObject ?: return@mapNotNull null
            val id = obj.p("id")?.toIntOrNull()?.takeIf { it > 0 } ?: return@mapNotNull null
            val name = obj.p("name")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val slug = obj.p("slug")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            SiteCategory(id, name, slug, obj.p("description").orEmpty())
        }.distinctBy { it.id }
    }

    private fun JsonObject.p(k: String) = (get(k) as? JsonPrimitive)?.content

    /** Casa o host do produto com a loja cadastrada no site, também quando só muda o final (mercadolivre.com.br x mercadolivre.com). */
    fun storeFor(domain: String): SiteStore? {
        // Encurtadores e variantes (br.shp.ee) valem como a loja de origem (shopee.com.br).
        val d = LocalConfig.canonicalDomain(domain)
        return stores.orEmpty().firstOrNull {
            val sd = it.domain.lowercase().removePrefix("www.")
            sd.isNotBlank() && (d.endsWith(sd) || d.startsWith("$sd.") || sd.contains(d) || ".$d.".contains(".$sd."))
        }
    }

    /** Devolve null se publicou, ou a mensagem de erro. */
    suspend fun publish(product: Product, isAllowed: () -> Boolean = { true }, onStep: (ItemStatus) -> Unit = {}): String? {
        if (!isAllowed()) return "loja desativada no Manager; oferta ignorada"
        // Trava: página de parceiro do Mercado Livre (/social/) nunca vai para o site, qualquer que seja o caminho que a trouxe até aqui.
        if (UrlUtils.isMercadoLivrePartnerPage(product.url)) {
            PipelineState.log("  BLOQUEADO: o endereço é uma página de parceiro do Mercado Livre (/social/): ${product.url.take(90)}")
            return "bloqueado: o endereço é a página de um parceiro do Mercado Livre (/social/), não a do produto"
        }
        if (UrlUtils.isMagaluAffiliatePage(product.url)) {
            PipelineState.log("  BLOQUEADO: o endereço é um link de divulgador da Magalu (/divulgador/): ${product.url.take(90)}")
            return "bloqueado: o endereço é um link de divulgador da Magalu (/divulgador/), não a página do produto"
        }
        // Trava: a Shopee só vai ao site com o offerLink da nossa conta (API); o link curto colado pode ser de outro afiliado.
        if (LocalConfig.canonicalDomain(product.storeDomain) == "shopee.com.br" && !product.affiliateVerified) {
            PipelineState.log("  BLOQUEADO: link da Shopee sem o offerLink da nossa conta: ${product.url.take(90)}")
            return "bloqueado: link da Shopee não veio do offerLink da API (pode ser afiliado de outra pessoa)"
        }
        val store = storeFor(product.storeDomain) ?: return "loja ${product.storeDomain} não cadastrada no site; URL da promoção: ${product.url.ifBlank { product.originalUrl }} (lojas conhecidas: ${stores.orEmpty().joinToString { it.domain }})"
        PipelineState.log("  loja do site: ${store.name} (id ${store.id})")
        val id = UrlUtils.fnv1a("${product.name}-${store.name}")
        val slug = UrlUtils.slugify("${UrlUtils.truncate(product.name, 80)}-$id")
        val now = Instant.now().toString()
        lastSlug = slug

        // A CDN da loja não pode ser servida pelo site: copia a imagem para o Firebase Storage.
        val pictures = if (product.picture.isBlank()) null else {
            onStep(ItemStatus.Uploading)
            val storage = images ?: return "sem credencial do Firebase nas Configurações: não dá para copiar a imagem"
            try { storage.mirror(id, product.picture) } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { return "falha copiando a imagem: ${e.javaClass.simpleName}: ${e.message}" }
        }

        // Tags: as estáticas de preço (50% OFF, Achadinhos) primeiro, para o teto de tags nunca cortá-las, e depois as da loja/visão.
        val tags = Tagging.merge(Tagging.static(product.discountedPrice, product.fullPrice), product.tags)
        PipelineState.log("  tags: ${tags.joinToString { it.slug }.ifEmpty { "nenhuma" }}")

        val payload = buildJsonObject {
            put("publishing_id", (System.currentTimeMillis() / 1000).toInt())
            put("promotion_id", id)
            put("name", product.name)
            put("description", descriptionHtml(product))
            put("discount_info", product.coupon)
            product.structuredDetails?.let { details ->
                putJsonArray("technical_specs") { details.technicalSpecs.forEach { spec -> add(buildJsonObject { put("label", spec.label); put("value", spec.value) }) } }
                putJsonArray("selling_points") { details.sellingPoints.forEach { point -> add(buildJsonObject { put("title", point.title); put("description", point.description) }) } }
                putJsonArray("usage_steps") { details.usageSteps.forEach { step -> add(buildJsonObject { put("text", step.text); if (step.couponCode.isNotBlank()) put("coupon_code", step.couponCode) }) } }
            }
            put("full_price", product.fullPrice)
            put("discounted_price", product.discountedPrice)
            put("discount_percentage", product.discountPercentage)
            put("slug", slug)
            put("store_url", product.url)
            put("store_affiliate_url", product.url)
            put("source_url", product.originalUrl.ifBlank { product.url })
            put("created_at", now)
            put("updated_at", now)
            putJsonObject("store") {
                put("id", store.id); put("name", store.name); put("domain", store.domain); put("slug", store.slug)
            }
            putJsonArray("images") {
                pictures?.let { variants ->
                    add(buildJsonObject { put("name", "thumb"); put("url", variants.thumb) })
                    add(buildJsonObject { put("name", "cover"); put("url", variants.cover) })
                }
            }
            put("video", "")
            put("tags", buildJsonArray { tags.forEach { add(JsonPrimitive(it.slug)) } })
            // Nomes das tags: o site cria as que ainda não existem (precisa do nome além do slug).
            put("tags_detail", buildJsonArray { tags.forEach { t -> add(buildJsonObject { put("name", t.name); put("slug", t.slug) }) } })
            put("categories", buildJsonArray { product.categoryIds.distinct().forEach { categoryId -> add(buildJsonObject { put("id", categoryId) }) } })
            putJsonObject("seo") {
                put("title", product.seoTitle.ifBlank { UrlUtils.truncate(product.name, 50) })
                put("description", product.seoDescription.ifBlank { UrlUtils.truncate(product.description.ifBlank { product.name }, 155) })
                put("picture", pictures?.cover.orEmpty())
                put("rating", product.rating)
                put("rating_count", product.ratingCount)
            }
        }

        onStep(ItemStatus.Publishing)
        var last = ""
        repeat(3) {
            if (!isAllowed()) return "loja desativada no Manager; oferta ignorada"
            val r = Http.postJson("$site/api/promotions", payload.toString(), headers)
            if (r.code == 201 || r.code == 200) {
                val actual = runCatching { (json.parseToJsonElement(r.body) as? JsonObject)?.p("slug") }.getOrNull()
                if (actual != null && Regex("^[a-z0-9-]{1,240}$").matches(actual)) lastSlug = actual
                return null
            }
            last = "HTTP ${r.code}: ${r.body.take(160)}"
            if (r.code != 500) return last          // só repete erro de servidor
        }
        return last
    }

    fun productId(product: Product, store: SiteStore) = UrlUtils.fnv1a("${product.name}-${store.name}")

    /** Descrição em parágrafos (linha em branco separa) e, se houver, o cupom da página em destaque. */
    private fun descriptionHtml(product: Product): String {
        val coupon = if (product.coupon.isBlank()) "" else "<p><strong>${escapeHtml(product.coupon)}</strong></p>"
        if (product.descriptionHtml.isNotBlank()) return product.descriptionHtml + coupon   // escrita pelo Editor de IA (já limpa)
        val body = product.description.ifBlank { product.name }
            .split(Regex("\\n\\s*\\n")).map { it.trim() }.filter { it.isNotEmpty() }
            .joinToString("") { "<p>${escapeHtml(it)}</p>" }
        return body + coupon
    }

    private fun escapeHtml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}

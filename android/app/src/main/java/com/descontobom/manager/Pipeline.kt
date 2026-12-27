package com.descontobom.manager

import android.content.Context
import com.descontobom.manager.crawlers.Crawlers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.Json
import org.json.JSONObject
import java.io.File

/** Etapas de um produto, na ordem. */
enum class ItemStatus(val label: String, val progress: Float) {
    Reading("Lendo a página da loja", 0.15f),
    Read("Lido", 0.4f),
    Uploading("Copiando a imagem", 0.6f),
    Publishing("Publicando no site", 0.85f),
    Done("Publicado", 1f),
    Failed("Falhou", 1f),
}

/** Um produto em andamento, para o cartão de prévia. */
data class ItemState(
    val key: String,
    val store: String,
    val name: String = "",
    val price: Double? = null,
    val fullPrice: Double? = null,
    val picture: String? = null,
    val status: ItemStatus = ItemStatus.Reading,
    val detail: String = "",
    /** Página da oferta no site, depois de publicada. */
    val siteUrl: String? = null,
)

data class RunState(
    val running: Boolean = false,
    /** Progresso geral de 0 a 1; null = indeterminado. */
    val progress: Float? = null,
    val items: List<ItemState> = emptyList(),
    val stage: String = "Parado",
    val promotions: Int = 0,
    val products: Int = 0,
    val published: Int = 0,
    val failed: Int = 0,
    val log: List<String> = emptyList(),
)

/** Estado observado pela tela. Vive no processo, não sobrevive a reinício do app. */
object PipelineState {
    val state = MutableStateFlow(RunState())
    const val TAG = "DBManager"

    /** Vai para a tela e para o Logcat (filtre por "DBManager"). */
    fun log(msg: String) {
        SpiderLogs.record(msg)
        android.util.Log.i(TAG, msg)
        val time = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        state.update { it.copy(log = (it.log + "$time $msg").takeLast(500)) }
    }

    /** Cria ou atualiza o cartão de um produto (máx. 100 na tela). */
    fun item(key: String, store: String = "", change: (ItemState) -> ItemState) {
        state.update { st ->
            val i = st.items.indexOfFirst { it.key == key }
            val items = if (i >= 0) st.items.toMutableList().also { it[i] = change(it[i]) }
            else (st.items + change(ItemState(key, store))).takeLast(100)
            st.copy(items = items)
        }
    }

    fun progress(p: Float?) = state.update { it.copy(progress = p) }

    fun logError(msg: String, e: Throwable) {
        android.util.Log.e(TAG, msg, e)
        log("ERRO $msg: ${e.javaClass.simpleName} ${e.message}")
    }
}

/** URLs já vistas, com data, para não reprocessar a mesma oferta dentro de `dedupe_days`. */
class SeenStore(ctx: Context) {
    private val file = File(ctx.filesDir, "seen.json")
    private val map: MutableMap<String, Long> = HashMap<String, Long>().also { m ->
        runCatching { JSONObject(file.readText()).let { o -> o.keys().forEach { k -> m[k] = o.getLong(k) } } }
    }

    fun isRecent(url: String, days: Int) = map[url]?.let { System.currentTimeMillis() - it < days * 86_400_000L } == true
    fun mark(url: String) { map[url] = System.currentTimeMillis() }

    fun save() {
        val cutoff = System.currentTimeMillis() - 60 * 86_400_000L
        map.entries.removeAll { it.value < cutoff }
        file.writeText(JSONObject(map as Map<*, *>).toString())
    }
}

class Pipeline(private val ctx: Context) {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private suspend fun loadConfig(s: AppSettings): RemoteConfig {
        if (s.configApiUrl.isBlank()) {
            PipelineState.log("API de configuração não definida: usando padrões do app")
            return RemoteConfig(Defaults.crawlers, Defaults.settings)
        }
        return try {
            val remote = json.decodeFromString<RemoteConfig>(
                Http.getOk("${s.configApiUrl}/config", mapOf("x-api-key" to s.configApiKey)).body,
            )
            PipelineState.log("Configuração carregada da API (${remote.crawlers.size} crawlers)")
            remote.copy(settings = Defaults.settings + remote.settings)
        } catch (e: Exception) {
            PipelineState.log("API de configuração falhou (${e.message}): usando padrões do app")
            RemoteConfig(Defaults.crawlers, Defaults.settings)
        }
    }

    private fun stage(text: String) { PipelineState.state.update { it.copy(stage = text) }; PipelineState.log(text) }

    private suspend fun buildPublisher(app: AppSettings): Publisher {
        val firebaseJson = app.firebaseKey
        val storage = if (firebaseJson.isBlank()) null else try { ImageStorage(firebaseJson, app.firebaseBucket) }
            catch (e: Exception) { PipelineState.logError("credencial do Firebase inválida", e); null }
        val publisher = Publisher(app.siteUrl, app.siteApiKey, storage)
        try {
            val st = publisher.loadStores()
            PipelineState.log("Lojas do site: ${st.size} (${st.joinToString { it.domain }})")
        } catch (e: Exception) { PipelineState.logError("não consegui ler as lojas do site", e) }
        return publisher
    }

    /**
     * @param singleUrl se informado, publica só essa oferta (pula os crawlers e a deduplicação).
     * @param limit se informado, para assim que tiver essa quantidade de produtos prontos.
     */
    suspend fun run(singleUrl: String? = null, limit: Int? = null, selectedSources: Set<String>? = null, couponProduct: Boolean = false) {
        PipelineState.state.value = RunState(running = true, stage = "Iniciando")
        withContext(Dispatchers.IO) { CaptureCleanup.clean(File(ctx.filesDir, "captures")) }
        val app = AppSettings.load(ctx)
        PipelineState.log("Início: modo=${if (singleUrl != null) "link" else if (limit != null) "1 oferta" else "tudo"}, site=${app.siteUrl}, chave do site=${if (app.siteApiKey.isBlank()) "NÃO definida" else "definida"}, API de config=${if (app.configApiUrl.isBlank()) "não" else app.configApiUrl}")
        val seen = SeenStore(ctx)
        ShopeeApi.init(ctx)
        AliExpressApi.init(ctx)
        try {
            val cfg = loadConfig(app)
            val local = LocalConfig.load(ctx)
            PipelineState.log("Fontes ativas: ${local.sources.filter { it.enabled }.joinToString { "${it.name} (${it.activeUrls.size})" }}")
            PipelineState.log("Lojas ativas: ${local.stores.filter { it.enabled }.joinToString { it.name }.ifBlank { "nenhuma" }}")
            val dedupeDays = cfg.settings["dedupe_days"]?.toIntOrNull() ?: 7
            val maxProducts = cfg.settings["max_products_per_run"]?.toIntOrNull() ?: 200
            val publish = cfg.settings["publish_enabled"] != "false"
            PipelineState.log("Config: dedupe=${dedupeDays}d, máx=$maxProducts, publicar=$publish")

            // Fluxo contínuo: cada etapa começa a trabalhar assim que a anterior entrega o primeiro item.
            //   crawlers (em paralelo) -> fila de ofertas -> leitura nas lojas (4 em paralelo) -> fila de produtos -> publicação
            val publisher: Publisher? = when {
                !publish -> { PipelineState.log("Publicação desativada nas configurações"); null }
                app.siteApiKey.isBlank() -> { PipelineState.log("Sem chave da API do site: nada será publicado"); null }
                else -> buildPublisher(app)
            }
            val categories = if (publisher == null) emptyList() else try {
                publisher.loadCategories().also { PipelineState.log("Categorias do site: ${it.size}") }
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) { PipelineState.logError("não consegui ler as categorias do site", e); emptyList() }
            stage(if (limit != null) "Procurando $limit oferta nova" else "Buscando ofertas, lendo lojas e publicando")
            PipelineState.progress(null)

            val queueCap = limit?.times(8) ?: maxProducts
            val queued = java.util.concurrent.atomic.AtomicInteger(0)
            val finished = java.util.concurrent.atomic.AtomicInteger(0)
            val extracted = java.util.concurrent.atomic.AtomicInteger(0)
            val found = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
            val skippedStores = java.util.concurrent.ConcurrentHashMap<String, Int>()
            val throttled = java.util.concurrent.ConcurrentHashMap<String, Int>()
            val throttle = Throttle(ctx)
            val candidates = FairQueue<Promotion>()
            val ready = Channel<Product>(Channel.UNLIMITED)

            fun oneDone() {
                val total = queued.get().coerceAtLeast(1)
                PipelineState.progress((finished.incrementAndGet().toFloat() / total).coerceAtMost(0.99f))
            }

            coroutineScope {
                var crawlJob: Job? = null

                suspend fun resolveStoreLink(url: String): String? = when {
                    AmazonLinks.handles(url) -> {
                        if (!LocalConfig.load(ctx).storeEnabled("amazon.com.br")) {
                            skippedStores.merge("amazon.com.br", 1, Int::plus)
                            PipelineState.log("Amazon: link ignorado, loja desativada no Manager")
                            null
                        } else AmazonLinks.resolve(url)
                    }
                    UrlUtils.isMagaluShortLink(url) -> MagaluLinks.resolveShort(url)
                    else -> url
                }

                // Recebe cada link de loja assim que um crawler o descobre.
                suspend fun accept(raw: Promotion) {
                    // Igual ao modo por link: limpa o endereço (Amazon vira /dp/ASIN, tira rastreio) antes de ler a loja.
                    val resolved = resolveStoreLink(raw.url) ?: return
                    val p = raw.copy(url = UrlUtils.sanitize(resolved) ?: resolved)
                    if (!found.add(p.url)) {
                        PipelineState.log("${p.crawler}: oferta repetida nesta execução, ignorada: ${p.url.take(160)}")
                        return
                    }
                    if (UrlUtils.isMagaluAffiliatePage(p.url)) {
                        PipelineState.log("ignorado (link de divulgador da Magalu sem produto): ${p.url.take(90)}")
                        return
                    }
                    PipelineState.state.update { it.copy(promotions = it.promotions + 1) }
                    val host = UrlUtils.host(p.url)
                    if (!LocalConfig.load(ctx).storeEnabled(host)) {
                        skippedStores.merge(host, 1, Int::plus)
                        PipelineState.log("${p.crawler}: oferta ignorada, loja desativada ($host): ${p.url.take(160)}")
                        return
                    }
                    if (synchronized(seen) { seen.isRecent(p.url, dedupeDays) }) {
                        PipelineState.log("${p.crawler}: oferta ignorada, URL já processada nos últimos $dedupeDays dias (pode ter falhado): ${p.url.take(160)}")
                        return
                    }
                    if (queued.incrementAndGet() > queueCap) {
                        queued.decrementAndGet()
                        PipelineState.log("${p.crawler}: fila cheia (limite $queueCap); oferta não encaminhada: ${p.url.take(160)}")
                        crawlJob?.cancel()   // já há ofertas de sobra: para de rastrear
                        return
                    }
                    PipelineState.log("${p.crawler}: oferta encaminhada para leitura da loja ($host): ${p.url.take(160)}")
                    candidates.send(local.storeFor(host)?.name ?: host, p)
                }

                crawlJob = launch {
                    try {
                        if (singleUrl != null) {
                            val target = resolveStoreLink(singleUrl)
                            val clean = target?.let { UrlUtils.sanitize(it) }
                            if (clean == null) { PipelineState.log("Link inválido"); return@launch }
                            queued.incrementAndGet()
                            candidates.send(UrlUtils.host(clean), Promotion(clean, singleUrl, "manual"))
                        } else coroutineScope {
                            val coupons = local.sources.firstOrNull { it.name == com.descontobom.manager.crawlers.CuponomiaCrawler.name }
                            if (coupons != null && coupons.enabled && (selectedSources == null || coupons.name in selectedSources)) {
                                launch {
                                    com.descontobom.manager.crawlers.CuponomiaCrawler.crawl(ctx, coupons) { PipelineState.log(it) }
                                }
                            }
                            for (crawler in Crawlers.all + com.descontobom.manager.crawlers.AmazonListingCrawler(ctx)) {
                                if (selectedSources != null && crawler.name !in selectedSources) { PipelineState.log("${crawler.name}: fora das fontes desta agenda"); continue }
                                val src = local.sources.firstOrNull { it.name == crawler.name }
                                if (src == null || !src.enabled) { PipelineState.log("${crawler.name}: desativado"); continue }
                                if (src.activeUrls.isEmpty()) { PipelineState.log("${crawler.name}: nenhum endereço ativo"); continue }
                                val base = cfg.crawlers.firstOrNull { it.name == crawler.name }
                                val c = CrawlerConfig(crawler.name, true, src.activeUrls, base?.callIntervalMs ?: 1000, base?.maxPages ?: 10, src.maxOffers, src.urls.associate { it.url to it.maxOffers })
                                launch {
                                    try {
                                        crawler.crawl(c, { PipelineState.log(it) }) { accept(it) }
                                    } catch (e: CancellationException) { throw e }
                                    catch (e: Exception) { PipelineState.log("${crawler.name}: erro ${e.message}") }
                                }
                            }
                        }
                    } finally {
                        candidates.close()
                    }
                }

                // Leitura das páginas. Lojas comuns: 4 leitores em paralelo. Lojas do Vision Crawler vão para uma fila própria
                // (3 em andamento; só a fase do navegador é uma por vez, ver VisionImport), para não prender os leitores
                // comuns enquanto esperam o navegador.
                suspend fun handle(promo: Promotion) {
                            if (limit != null && extracted.get() >= limit) { oneDone(); return }
                            val host = UrlUtils.host(promo.url)
                            val current = LocalConfig.load(ctx)
                            if (!current.storeEnabled(host)) {
                                skippedStores.merge(host, 1, Int::plus)
                                PipelineState.log("Loja desativada no Manager: oferta ignorada ($host)")
                                oneDone(); return
                            }
                            val storeEntry = if (singleUrl == null) current.storeFor(host) else null
                            // Limite por loja: passou do máximo na janela, descarta (sem marcar como visto, volta numa próxima rodada).
                            if (storeEntry != null) {
                                val ok = synchronized(throttle) { throttle.allows(storeEntry).also { if (it) throttle.record(storeEntry) } }
                                if (!ok) { throttled.merge(storeEntry.name, 1, Int::plus); oneDone(); return }
                            }
                            val storeName = storeEntry?.name ?: current.storeFor(host)?.name ?: host
                            PipelineState.item(promo.url, storeName) { it.copy(name = host, status = ItemStatus.Reading) }
                            try {
                                if (current.storeFor(host)?.readingMethod == "extension") {
                                    if (limit != null && extracted.incrementAndGet() > limit) { oneDone(); return }
                                    if (limit == null) extracted.incrementAndGet()
                                    val outcome = BrowserExtension.publish(ctx, promo.url)
                                    val success = outcome.error == null && !outcome.siteUrl.isNullOrBlank()
                                    PipelineState.item(promo.url) { it.copy(status = if (success) ItemStatus.Done else ItemStatus.Failed, detail = outcome.error.orEmpty(), siteUrl = outcome.siteUrl) }
                                    PipelineState.state.update { if (success) it.copy(products = it.products + 1, published = it.published + 1) else it.copy(failed = it.failed + 1) }
                                    if (success) {
                                        DailyStats.increment(ctx)
                                        if (singleUrl == null) synchronized(seen) { seen.mark(promo.url) }
                                    }
                                    PipelineState.log(if (success) "Extensão: oferta publicada ${outcome.siteUrl}" else "Extensão: ${outcome.error ?: "publicação sem URL"}")
                                    oneDone()
                                    return
                                }
                                // Shopee e AliExpress combinam o link de afiliado da API com o preço visual da página.
                                val shopee = ShopeeApi.handles(host)
                                val aliexpress = AliExpressApi.handles(host)
                                val affiliateApi = shopee || aliexpress
                                val useVision = affiliateApi || current.storeFor(host)?.useVision == true
                                if (useVision) PipelineState.log("Vision Crawler: ${storeName} (${promo.url.take(60)})")
                                val fetched = (if (affiliateApi) {
                                    val api = if (shopee) ShopeeApi.fetch(promo) else AliExpressApi.fetch(promo)
                                    if (api == null) {
                                        PipelineState.log("${storeName}: API sem dados do produto; oferta não publicada")
                                        null
                                    } else {
                                        val visual = VisionImport.fetch(ctx, promo)
                                        if (visual == null) {
                                            PipelineState.log("${storeName}: preço da página não confirmado pelo Vision; oferta não publicada")
                                            null
                                        } else {
                                            PipelineState.log("${storeName}: preço da página R$ ${visual.discountedPrice}; API R$ ${api.discountedPrice}")
                                            StoreApiVision.merge(api, visual)
                                        }
                                    }
                                } else if (useVision) VisionImport.fetch(ctx, promo) else ProductExtractor.extract(promo, cfg.settings))?.let { raw ->
                                    // O selo de afiliado da lista é dado interno; as regras do cupom ficam no Manager.
                                    val f = if (couponProduct) raw.copy(coupon = "", tags = raw.tags.filterNot { it.slug == "cupom" }) else raw
                                    if (priceLooksValid(f)) {
                                        // O Vision não passa pelo ProductExtractor: o link de afiliado da Magalu é aplicado aqui (idempotente).
                                        if (useVision && host.endsWith("magazineluiza.com.br")) f.copy(url = Affiliate.magalu(f.url, cfg.settings)) else f
                                    }
                                    else { PipelineState.log("preço suspeito (R$ ${f.discountedPrice} de R$ ${f.fullPrice}); oferta não publicada: ${promo.url.take(80)}"); null }
                                }
                                // Imagem: tenta as origens da loja (API, OpenGraph, print da tela) na ordem do Manager; a primeira que servir vence.
                                var noImage = false
                                val p = fetched?.let { f ->
                                    val order = current.storeFor(host)?.imageSources ?: ImageSource.default
                                    val pick = ImagePicker.choose(order, f, { VisionImport.screenshotOf(ctx, promo.url) }) { PipelineState.log(it) }
                                    if (pick == null) { noImage = true; PipelineState.log("sem imagem em nenhuma origem habilitada (${order.joinToString { it.label }.ifBlank { "nenhuma" }}): ${promo.url.take(80)}"); null }
                                    else { PipelineState.log("imagem: ${pick.first.label}"); f.copy(picture = pick.second) }
                                }
                                if (p == null) {
                                    val why = if (noImage) "sem imagem nas origens habilitadas da loja" else if (affiliateApi) "$storeName: API ou preço da página indisponível" else "sem dados de produto na página"
                                    if (!noImage) PipelineState.log("sem dados de produto: ${promo.url}")
                                    PipelineState.item(promo.url) { it.copy(status = ItemStatus.Failed, detail = why) }
                                    if (singleUrl == null) synchronized(seen) { seen.mark(promo.url) }
                                    oneDone()
                                } else if (limit != null && extracted.incrementAndGet() > limit) {
                                    oneDone()
                                } else {
                                    if (limit == null) extracted.incrementAndGet()
                                    PipelineState.item(promo.url) { it.copy(name = p.name, price = p.discountedPrice, fullPrice = p.fullPrice, picture = p.picture.ifBlank { null }, status = ItemStatus.Read) }
                                    PipelineState.state.update { s -> s.copy(products = s.products + 1) }
                                    val isMl = LocalConfig.canonicalDomain(p.storeDomain) == "mercadolivre.com" || LocalConfig.canonicalDomain(host) == "mercadolivre.com"
                                    val affiliate = if (isMl) MercadoLivreAffiliate.generate(ctx, p.url) else null
                                    if (isMl && affiliate == null) {
                                        PipelineState.item(promo.url) { it.copy(status = ItemStatus.Failed, detail = "Não foi possível gerar o link de afiliado do Mercado Livre") }
                                        PipelineState.state.update { it.copy(failed = it.failed + 1) }
                                        oneDone()
                                        return
                                    }
                                    val publishProduct = if (affiliate != null) p.copy(url = affiliate, affiliateVerified = true) else p
                                    ready.send(Editor.enrich(ctx, publishProduct, storeName, categories))
                                    if (limit != null && extracted.get() >= limit) crawlJob?.cancel()
                                }
                            } catch (e: CancellationException) { throw e }
                            catch (e: Exception) {
                                PipelineState.item(promo.url) { it.copy(status = ItemStatus.Failed, detail = "${e.javaClass.simpleName}: ${e.message}".take(120)) }
                                PipelineState.logError("falha lendo ${promo.url}", e)
                                PipelineState.state.update { it.copy(failed = it.failed + 1) }
                                oneDone()
                            }
                            if (singleUrl == null) kotlinx.coroutines.delay(300)
                }
                val visionQueue = FairQueue<Promotion>()   // também intercalada por loja (Amazon, ML, Amazon, ML...)
                val readers = List(4) {
                    launch {
                        while (true) {
                            val promo = candidates.receive() ?: break
                            val h = UrlUtils.host(promo.url)
                            val st = LocalConfig.load(ctx).storeFor(h)
                            if (st?.readingMethod == "extension" || ShopeeApi.handles(h) || AliExpressApi.handles(h) || st?.useVision == true) visionQueue.send(st?.name ?: h, promo) else handle(promo)
                        }
                    }
                }
                val visionWorkers = List(3) { launch { while (true) handle(visionQueue.receive() ?: break) } }

                // Publicação: um produto por vez, assim que ele fica pronto.
                val publishJob = launch {
                    for (p in ready) {
                        if (publisher == null) {
                            PipelineState.item(p.originalUrl) { it.copy(status = ItemStatus.Failed, detail = "não publicado: falta a chave do site (Configurações > Conexões)") }
                            oneDone(); continue
                        }
                        PipelineState.log("Publicando: ${p.name.take(60)} | R$ ${p.discountedPrice} | ${p.storeDomain}")
                        val err = try { publisher.publish(p, isAllowed = { LocalConfig.load(ctx).allowsProduct(p) }) { st -> PipelineState.item(p.originalUrl) { it.copy(status = st) } } } catch (e: CancellationException) { throw e } catch (e: Exception) { "${e.javaClass.simpleName}: ${e.message}" }
                        if (err == null) { PipelineState.log("  publicado"); DailyStats.increment(ctx) }
                        PipelineState.item(p.originalUrl) { it.copy(status = if (err == null) ItemStatus.Done else ItemStatus.Failed, detail = err.orEmpty().take(140), siteUrl = if (err == null) publisher.lastSlug?.let { s -> "${app.siteUrl}/promocao/$s" } else null) }
                        if (err == null) {
                            PipelineState.state.update { it.copy(published = it.published + 1) }
                            if (singleUrl == null) synchronized(seen) { seen.mark(p.originalUrl) }
                        } else {
                            PipelineState.state.update { it.copy(failed = it.failed + 1) }
                            PipelineState.log("ERRO ao publicar \"${p.name.take(40)}\": $err")
                        }
                        oneDone()
                    }
                }

                readers.joinAll()
                visionQueue.close()
                visionWorkers.joinAll()
                ready.close()
                publishJob.join()
            }

            if (skippedStores.isNotEmpty()) PipelineState.log("Ofertas de lojas desativadas ignoradas: ${skippedStores.entries.joinToString { "${it.key} (${it.value})" }}")
            if (throttled.isNotEmpty()) PipelineState.log("Limite por loja atingido, descartadas: ${throttled.entries.joinToString { "${it.key} (${it.value})" }}")
            PipelineState.log("${found.size} ofertas únicas, ${queued.get()} novas")

            PipelineState.progress(1f)
            stage("Concluído")
        } catch (e: CancellationException) {
            PipelineState.log("Interrompido")
            throw e
        } catch (e: Exception) {
            PipelineState.logError("pipeline", e)
        } finally {
            seen.save()
            withContext(NonCancellable + Dispatchers.IO) {
                val result = CaptureCleanup.clean(File(ctx.filesDir, "captures"), PipelineState.state.value.items.map { it.picture })
                if (result.files > 0) PipelineState.log("Limpeza: ${result.files} capturas removidas (${result.bytes / 1024} KB)")
            }
            PipelineState.state.update { it.copy(running = false, stage = if (it.stage.startsWith("Concl")) it.stage else "Parado") }
        }
    }
}


/**
 * Trava contra leitura errada de preço (ex.: preço por unidade "R$ 0,03 / ml" no lugar do preço do produto):
 * abaixo de R$ 1 ou com 95% de desconto ou mais, a oferta não é publicada.
 */
internal fun priceLooksValid(p: Product): Boolean {
    if (p.discountedPrice < 1.0) return false
    return !(p.fullPrice > p.discountedPrice && p.discountedPrice < p.fullPrice * 0.05)
}

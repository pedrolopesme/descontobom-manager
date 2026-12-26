package com.descontobom.manager

import android.content.Context
import kotlinx.serialization.decodeFromString
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import org.json.JSONObject

/** A chave é o único ajuste local; demais valores vêm do Manager após autenticação. */
object SpiderClient {
    private const val URL = "https://manager.descontobom.com/api/spider/config"
    private val mutex = Mutex()
    private val controlMutex = Mutex()
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("spider_auth", Context.MODE_PRIVATE)
    fun key(ctx: Context): String = prefs(ctx).getString("key", "").orEmpty()
    fun saveKey(ctx: Context, key: String) { val normalized = key.trim().lowercase(); if (normalized != key(ctx)) prefs(ctx).edit().remove("control_ack").apply(); prefs(ctx).edit().putString("key", normalized).apply() }

    suspend fun sync(ctx: Context): Result<String> = mutex.withLock {
        withContext(Dispatchers.IO) {
            try {
                val key = key(ctx)
                if (!key.matches(Regex("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"))) error("Informe uma chave de Spider válida nas configurações.")
                val request = Request.Builder().url(URL).header("x-api-key", key).header("Cache-Control", "no-store").build()
                Http.client.newBuilder().followRedirects(false).followSslRedirects(false).build().newCall(request).execute().use { response ->
                    if (response.code == 401) error("Chave de Spider inválida.")
                    if (response.code == 403) error("Spider desativada no Manager.")
                    if (!response.isSuccessful) error("Manager indisponível (HTTP ${response.code}).")
                    val root = JSONObject(response.body?.string() ?: error("Resposta vazia."))
                    if (!root.getJSONObject("spider").getBoolean("active")) error("Spider desativada no Manager.")
                    val v = root.getJSONObject("settings")
                    fun str(key: String, fallback: String = "") = v.optString(key, fallback).ifBlank { fallback }
                    fun num(key: String, fallback: Int) = v.optString(key).toIntOrNull() ?: fallback
                    fun flag(key: String) = v.optString(key) == "1"
                    val defaults = VisionTimings()
                    val app = AppSettings(siteUrl=str("siteUrl", "https://descontobom.com"), siteApiKey=str("siteApiKey"), firebaseKey=str("firebaseKey"), firebaseBucket=str("firebaseBucket", "amadeus-632a3.appspot.com"), visionApiKey=str("visionApiKey"), visionModel=str("visionModel", AppSettings.DEFAULT_VISION_MODEL), visionImageMaxPx=num("visionImageMaxPx",1280), visionBrowser=str("visionBrowser","chrome"), visionTimings=VisionTimings(num("openChromeMs",defaults.openChromeMs),num("settleMinMs",defaults.settleMinMs),num("settleQuietMs",defaults.settleQuietMs),num("settleMaxMs",defaults.settleMaxMs),num("scrollMs",defaults.scrollMs),num("urlBarMs",defaults.urlBarMs),num("aiTimeoutMs",defaults.aiTimeoutMs)).coerced(), editorTags=flag("editorTags"), editorDescription=flag("editorDescription"), editorSeoTitle=flag("editorSeoTitle"), editorSeoDescription=flag("editorSeoDescription"), editorModel=str("editorModel",AppSettings.DEFAULT_VISION_MODEL), categoryModel=str("categoryModel"), categoryEnabled=v.optString("categoryEnabled", "1") != "0", editorStructured=v.optString("editorStructured", "1") != "0")
                    val urls = root.getJSONArray("urls")
                    val src = root.getJSONArray("sources")
                    val sources = (0 until src.length()).map { i -> val s=src.getJSONObject(i); val name=s.getString("name"); SourceEntry(name,s.getInt("enabled")==1,(0 until urls.length()).map { urls.getJSONObject(it) }.filter { it.getString("source")==name }.map { SourceUrl(it.getString("url"),it.getInt("enabled")==1,maxOffers=it.optInt("max_offers",0).coerceAtLeast(0),storeDomain=it.optString("store_domain", "").let { d -> if (d == "null") "" else d }) },maxOffers=s.optInt("max_offers",0).coerceAtLeast(0)) }
                    val storeList=root.getJSONArray("stores")
                    val stores=(0 until storeList.length()).map { i -> val s=storeList.getJSONObject(i); val domain=s.getString("domain"); val base=LocalConfig.knownStores.firstOrNull { it.domain==domain } ?: StoreEntry(s.getString("name"),domain); base.copy(name=s.getString("name"),enabled=s.getInt("enabled")==1,maxProducts=if(s.isNull("max_products")) 0 else s.getInt("max_products"),windowMinutes=if(s.isNull("window_minutes")) 60 else s.getInt("window_minutes"),visionMode=if(s.isNull("vision_mode")) null else s.getInt("vision_mode")==1,readingMethod=s.optString("reading_method", "").takeIf { it == "extension" },visionTimingOverrides=if(s.isNull("vision_timings")) null else runCatching { kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString<VisionTimingOverrides>(s.getString("vision_timings")) }.getOrNull(),imageSources=s.optJSONArray("image_sources")?.let { a -> ImageSource.fromKeys((0 until a.length()).map { a.getString(it) }) } ?: ImageSource.default) }
                    val promptKeys = listOf("promptVision","promptVisionSource","promptLocate","promptDescription","promptSeoTitle","promptSeoDescription","promptStructured","promptCategories","promptTags","promptDecision","promptWhatsText","promptWhatsImage","promptWhatsControl")
                    val promptPrefs = ctx.getSharedPreferences("spider_prompts", Context.MODE_PRIVATE).edit()
                    promptKeys.forEach { key -> if (v.has(key) && v.optString(key).isNotBlank()) promptPrefs.putString(key, v.optString(key)) else promptPrefs.remove(key) }
                    promptPrefs.apply()
                    root.optJSONObject("store_credentials")?.let { credentials ->
                        ctx.getSharedPreferences("store_credentials", Context.MODE_PRIVATE).edit()
                            .putString("config", credentials.toString()).apply()
                    }
                    AppSettings.save(ctx,app)
                    LocalConfig.save(ctx,LocalConfig(sources,stores))
                    Result.success(root.getJSONObject("spider").getString("name"))
                }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
              catch (e: Exception) { Result.failure(IllegalStateException(e.message ?: "Não foi possível conectar ao Manager.")) }
        }
    }
    /** Serializa as consultas da tela e do serviço para executar cada comando uma única vez. */
    suspend fun pollControl(ctx: Context, running: Boolean, handle: (String, List<String>?) -> Boolean): Result<Unit> = controlMutex.withLock {
        withContext(Dispatchers.IO) {
            try {
                val key = key(ctx)
                if (key.isBlank()) return@withContext Result.success(Unit)
                val savedAck = prefs(ctx).getString("control_ack", null)
                val body = JSONObject().put("state", if (running) "running" else "stopped").put("source_filter", true).put("amazon_listings", true)
                if (savedAck != null) body.put("ack", savedAck)
                val request = Request.Builder().url("https://manager.descontobom.com/api/spider/control")
                    .header("x-api-key", key).post(body.toString().toRequestBody("application/json".toMediaType())).build()
                Http.client.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) error("Controle remoto indisponível (HTTP ${response.code}).")
                    if (savedAck != null) prefs(ctx).edit().remove("control_ack").commit()
                    val command = JSONObject(response.body?.string() ?: "{}").optJSONObject("command")
                    if (command != null) {
                        val id = command.getString("id")
                        val action = command.getString("action")
                        // A execução e o registro local são protegidos pelo mesmo mutex.
                        val sourceArray = command.optJSONArray("sources")
                        val selectedSources = sourceArray?.let { a -> (0 until a.length()).map { a.getString(it) } }
                        val accepted = withContext(Dispatchers.Main) { handle(action, selectedSources) }
                        if (accepted) prefs(ctx).edit().putString("control_ack", id).commit()
                    }
                }
                Result.success(Unit)
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
              catch (e: Exception) { Result.failure(e) }
        }
    }

}

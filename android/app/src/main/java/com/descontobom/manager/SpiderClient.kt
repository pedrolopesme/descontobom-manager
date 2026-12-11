package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject

/** A chave é o único ajuste local; demais valores vêm do Manager após autenticação. */
object SpiderClient {
    private const val URL = "https://manager.descontobom.com/api/spider/config"
    private val mutex = Mutex()
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("spider_auth", Context.MODE_PRIVATE)
    fun key(ctx: Context): String = prefs(ctx).getString("key", "").orEmpty()
    fun saveKey(ctx: Context, key: String) { prefs(ctx).edit().putString("key", key.trim().lowercase()).apply() }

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
                    val app = AppSettings(siteUrl=str("siteUrl", "https://descontobom.com"), siteApiKey=str("siteApiKey"), firebaseKey=str("firebaseKey"), firebaseBucket=str("firebaseBucket", "amadeus-632a3.appspot.com"), visionApiKey=str("visionApiKey"), visionModel=str("visionModel", AppSettings.DEFAULT_VISION_MODEL), visionImageMaxPx=num("visionImageMaxPx",1280), visionBrowser=str("visionBrowser","chrome"), visionTimings=VisionTimings(num("openChromeMs",defaults.openChromeMs),num("settleMinMs",defaults.settleMinMs),num("settleQuietMs",defaults.settleQuietMs),num("settleMaxMs",defaults.settleMaxMs),num("scrollMs",defaults.scrollMs),num("urlBarMs",defaults.urlBarMs),num("aiTimeoutMs",defaults.aiTimeoutMs)).coerced(), editorTags=flag("editorTags"), editorDescription=flag("editorDescription"), editorSeoTitle=flag("editorSeoTitle"), editorSeoDescription=flag("editorSeoDescription"), editorModel=str("editorModel",AppSettings.DEFAULT_VISION_MODEL))
                    val urls = root.getJSONArray("urls")
                    val src = root.getJSONArray("sources")
                    val sources = (0 until src.length()).map { i -> val s=src.getJSONObject(i); val name=s.getString("name"); SourceEntry(name,s.getInt("enabled")==1,(0 until urls.length()).map { urls.getJSONObject(it) }.filter { it.getString("source")==name }.map { SourceUrl(it.getString("url"),it.getInt("enabled")==1) }) }
                    val storeList=root.getJSONArray("stores")
                    val stores=(0 until storeList.length()).map { i -> val s=storeList.getJSONObject(i); val domain=s.getString("domain"); val base=LocalConfig.knownStores.firstOrNull { it.domain==domain } ?: StoreEntry(s.getString("name"),domain); base.copy(name=s.getString("name"),enabled=s.getInt("enabled")==1,maxProducts=if(s.isNull("max_products")) 0 else s.getInt("max_products"),windowMinutes=if(s.isNull("window_minutes")) 60 else s.getInt("window_minutes"),visionMode=if(s.isNull("vision_mode")) null else s.getInt("vision_mode")==1) }
                    AppSettings.save(ctx,app)
                    LocalConfig.save(ctx,LocalConfig(sources,stores))
                    Result.success(root.getJSONObject("spider").getString("name"))
                }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
              catch (e: Exception) { Result.failure(IllegalStateException(e.message ?: "Não foi possível conectar ao Manager.")) }
        }
    }
}

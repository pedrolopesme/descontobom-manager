package com.descontobom.manager

import android.content.Context

/** Tempos de espera do Vision Crawler, em milissegundos. */
data class VisionTimings(
    val openChromeMs: Int = 10_000,   // máximo esperando o Chrome ir para a frente
    val settleMinMs: Int = 1_500,     // espera mínima depois de abrir, antes de olhar se a página parou
    val settleQuietMs: Int = 2_000,   // tempo sem mudanças na janela para considerar a página carregada
    val settleMaxMs: Int = 20_000,    // máximo esperando a página carregar
    val scrollMs: Int = 1_200,        // espera depois de cada rolagem (o print tem limite de ~1 por segundo)
    val urlBarMs: Int = 700,          // espera depois de tocar na barra de endereço
    val aiTimeoutMs: Int = 120_000,   // tempo limite da resposta do modelo
) {
    fun coerced() = VisionTimings(
        openChromeMs.coerceIn(2_000, 60_000), settleMinMs.coerceIn(0, 60_000), settleQuietMs.coerceIn(500, 10_000),
        settleMaxMs.coerceIn(3_000, 60_000), scrollMs.coerceIn(1_000, 10_000), urlBarMs.coerceIn(200, 3_000), aiTimeoutMs.coerceIn(15_000, 300_000),
    )
}

/** Credenciais e endereços, guardados só no aparelho. */
data class AppSettings(
    val configApiUrl: String = "",   // ex.: https://descontobom-manager-api.<conta>.workers.dev
    val configApiKey: String = "",
    val siteUrl: String = "https://descontobom.com",
    val siteApiKey: String = "",
    val firebaseKey: String = "",     // JSON da conta de serviço (Storage das imagens)
    val firebaseBucket: String = "amadeus-632a3.appspot.com",
    // Vision Crawler Settings (OpenRouter)
    val visionApiKey: String = "",
    val visionModel: String = DEFAULT_VISION_MODEL,
    val visionImageMaxPx: Int = 1280,   // lado maior do print enviado; menor = menos tokens = mais barato
    val visionTimings: VisionTimings = VisionTimings(),
    val visionBrowser: String = "chrome",   // "chrome" ou "firefox": navegador que o Vision Crawler controla
    // Editor de IA (prompts do crawler/publisher originais), para qualquer loja; usa a chave do OpenRouter acima.
    val editorTags: Boolean = false,
    val editorDescription: Boolean = false,
    val editorSeoTitle: Boolean = false,
    val editorSeoDescription: Boolean = false,
    val editorModel: String = DEFAULT_VISION_MODEL,
    val categoryModel: String = "",
    val categoryEnabled: Boolean = true,
    val editorStructured: Boolean = true,
) {
    companion object {
        private const val FILE = "manager_settings"
        const val DEFAULT_VISION_MODEL = "google/gemini-2.5-flash-lite"

        /** Chave do site embutida no APK (assets/site.json, fora do git), usada quando nenhuma foi digitada nas configurações. */
        private fun embeddedSiteKey(ctx: Context): String = runCatching {
            kotlinx.serialization.json.Json.parseToJsonElement(ctx.assets.open("site.json").bufferedReader().use { it.readText() })
                .let { (it as kotlinx.serialization.json.JsonObject)["api_key"] as kotlinx.serialization.json.JsonPrimitive }.content
        }.getOrDefault("")

        fun load(ctx: Context): AppSettings {
            val p = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)
            return AppSettings(
                p.getString("configApiUrl", "") ?: "",
                p.getString("configApiKey", "") ?: "",
                p.getString("siteUrl", "https://descontobom.com") ?: "",
                p.getString("siteApiKey", "") ?: "",
                p.getString("firebaseKey", "") ?: "",
                p.getString("firebaseBucket", "amadeus-632a3.appspot.com") ?: "",
                p.getString("visionApiKey", "") ?: "",
                p.getString("visionModel", DEFAULT_VISION_MODEL)?.ifBlank { DEFAULT_VISION_MODEL } ?: DEFAULT_VISION_MODEL,
                p.getInt("visionImageMaxPx", 1280),
                VisionTimings().let { d ->
                    VisionTimings(
                        p.getInt("vt_openChrome", d.openChromeMs), p.getInt("vt_settleMin", d.settleMinMs), p.getInt("vt_settleQuiet", d.settleQuietMs),
                        p.getInt("vt_settleMax", d.settleMaxMs), p.getInt("vt_scroll", d.scrollMs), p.getInt("vt_urlBar", d.urlBarMs), p.getInt("vt_ai", d.aiTimeoutMs),
                    ).coerced()
                },
                p.getString("visionBrowser", "chrome") ?: "chrome",
                p.getBoolean("editorTags", false),
                p.getBoolean("editorDescription", false),
                p.getBoolean("editorSeoTitle", false),
                p.getBoolean("editorSeoDescription", false),
                p.getString("editorModel", DEFAULT_VISION_MODEL)?.ifBlank { DEFAULT_VISION_MODEL } ?: DEFAULT_VISION_MODEL,
                p.getString("categoryModel", "").orEmpty(),
                p.getBoolean("categoryEnabled", true),
                p.getBoolean("editorStructured", true),
            )
        }

        fun save(ctx: Context, s: AppSettings) {
            ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit()
                .putString("configApiUrl", s.configApiUrl.trim().trimEnd('/'))
                .putString("configApiKey", s.configApiKey.trim())
                .putString("siteUrl", s.siteUrl.trim().trimEnd('/'))
                .putString("siteApiKey", s.siteApiKey.trim())
                .putString("firebaseKey", s.firebaseKey.trim())
                .putString("firebaseBucket", s.firebaseBucket.trim())
                .putString("visionApiKey", s.visionApiKey.trim())
                .putString("visionModel", s.visionModel.trim().ifBlank { DEFAULT_VISION_MODEL })
                .putInt("visionImageMaxPx", s.visionImageMaxPx.coerceIn(480, 2400))
                .putString("visionBrowser", if (s.visionBrowser == "firefox") "firefox" else "chrome")
                .putBoolean("editorTags", s.editorTags).putBoolean("editorDescription", s.editorDescription)
                .putBoolean("editorSeoTitle", s.editorSeoTitle).putBoolean("editorSeoDescription", s.editorSeoDescription)
                .putString("editorModel", s.editorModel.trim().ifBlank { DEFAULT_VISION_MODEL })
                .putString("categoryModel", s.categoryModel.trim())
                .putBoolean("categoryEnabled", s.categoryEnabled)
                .putBoolean("editorStructured", s.editorStructured)
                .putInt("vt_openChrome", s.visionTimings.coerced().openChromeMs).putInt("vt_settleMin", s.visionTimings.coerced().settleMinMs)
                .putInt("vt_settleQuiet", s.visionTimings.coerced().settleQuietMs).putInt("vt_settleMax", s.visionTimings.coerced().settleMaxMs)
                .putInt("vt_scroll", s.visionTimings.coerced().scrollMs).putInt("vt_urlBar", s.visionTimings.coerced().urlBarMs)
                .putInt("vt_ai", s.visionTimings.coerced().aiTimeoutMs)
                .apply()
        }
    }
}

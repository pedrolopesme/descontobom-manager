package com.descontobom.manager

import android.content.Context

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
) {
    companion object {
        private const val FILE = "manager_settings"
        const val DEFAULT_VISION_MODEL = "google/gemini-2.5-flash-lite"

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
                .apply()
        }
    }
}

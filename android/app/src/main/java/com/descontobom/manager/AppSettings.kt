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
) {
    companion object {
        private const val FILE = "manager_settings"

        fun load(ctx: Context): AppSettings {
            val p = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)
            return AppSettings(
                p.getString("configApiUrl", "") ?: "",
                p.getString("configApiKey", "") ?: "",
                p.getString("siteUrl", "https://descontobom.com") ?: "",
                p.getString("siteApiKey", "") ?: "",
                p.getString("firebaseKey", "") ?: "",
                p.getString("firebaseBucket", "amadeus-632a3.appspot.com") ?: "",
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
                .apply()
        }
    }
}

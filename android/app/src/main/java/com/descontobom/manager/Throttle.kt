package com.descontobom.manager

import android.content.Context

/**
 * Limite de produtos lidos por loja numa janela de tempo deslizante (ex.: 10 a cada 60 min).
 * Os horários ficam gravados no aparelho, então o limite vale entre execuções do app.
 */
class Throttle(ctx: Context, private val now: () -> Long = System::currentTimeMillis) {
    private val prefs = ctx.getSharedPreferences("manager_throttle", Context.MODE_PRIVATE)

    private fun stamps(domain: String, windowMs: Long): List<Long> {
        val cutoff = now() - windowMs
        return prefs.getString(domain, "").orEmpty().split(',').mapNotNull { it.toLongOrNull() }.filter { it > cutoff }
    }

    /** Quantos produtos desta loja já foram lidos dentro da janela. */
    fun used(store: StoreEntry) = stamps(store.domain, store.windowMinutes * 60_000L).size

    /** Ainda cabe mais um produto desta loja? Sem limite configurado, sempre sim. */
    fun allows(store: StoreEntry): Boolean = !store.throttled || used(store) < store.maxProducts

    fun record(store: StoreEntry) {
        if (!store.throttled) return
        val list = stamps(store.domain, store.windowMinutes * 60_000L) + now()
        prefs.edit().putString(store.domain, list.joinToString(",")).apply()
    }
}

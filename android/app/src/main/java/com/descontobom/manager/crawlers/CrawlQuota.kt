package com.descontobom.manager.crawlers

/** Contador efêmero de uma execução de uma fonte; zero significa sem limite. */
internal class CrawlQuota(private val sourceLimit: Int, private val addressLimits: Map<String, Int>) {
    private val seen = HashSet<String>()
    private val counts = HashMap<String, Int>()
    private var total = 0

    @Synchronized fun sourceAvailable(): Boolean = sourceLimit <= 0 || total < sourceLimit
    @Synchronized fun addressAvailable(address: String): Boolean =
        sourceAvailable() && ((addressLimits[address] ?: 0) <= 0 || (counts[address] ?: 0) < (addressLimits[address] ?: 0))

    /** Conta cada oferta uma vez por fonte, mesmo que apareça em vários endereços. */
    @Synchronized fun take(address: String, offer: String): Boolean {
        if (!addressAvailable(address) || !seen.add(offer)) return false
        total++
        counts[address] = (counts[address] ?: 0) + 1
        return true
    }
}

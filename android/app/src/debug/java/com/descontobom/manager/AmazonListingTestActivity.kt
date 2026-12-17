package com.descontobom.manager

import android.app.Activity
import android.os.Bundle
import android.util.Log
import com.descontobom.manager.crawlers.AmazonListingCrawler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Exercita somente a descoberta, sem enviar ofertas à fila de publicação. */
class AmazonListingTestActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val source = LocalConfig.load(this).sources.firstOrNull { it.name == "amazon_listagens" }
        val url = intent.getStringExtra("url") ?: source?.activeUrls?.firstOrNull()
        if (url == null) { Log.e("AmazonListingTest", "Nenhuma listagem ativa configurada"); finish(); return }
        val config = CrawlerConfig("amazon_listagens", true, listOf(url), 1000, 1, intent.getIntExtra("limit", source?.maxOffers ?: 10), source?.urls?.associate { it.url to it.maxOffers } ?: emptyMap())
        CoroutineScope(SupervisorJob() + Dispatchers.Main).launch {
            try {
                AmazonListingCrawler(this@AmazonListingTestActivity).crawl(config, { Log.i("AmazonListingTest", it) }) { Log.i("AmazonListingTest", "Resultado: ${it.url}") }
                Log.i("AmazonListingTest", "Teste concluído")
            } catch (e: Exception) { Log.e("AmazonListingTest", "Teste falhou", e) }
            finish()
        }
    }
}

package com.descontobom.manager.crawlers

import com.descontobom.manager.CrawlerConfig
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.*
import org.junit.Test
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class CrawlQuotaTest {
    @Test fun limitsAreIndependentAndDuplicateOffersAreNotCountedTwice() {
        val q = CrawlQuota(3, mapOf("a" to 2, "b" to 2))
        assertTrue(q.take("a", "one")); assertFalse(q.take("b", "one"))
        assertTrue(q.take("a", "two")); assertFalse(q.addressAvailable("a"))
        assertTrue(q.take("b", "three")); assertFalse(q.sourceAvailable()); assertFalse(q.take("b", "four"))
        val nextRun = CrawlQuota(3, mapOf("a" to 2)); assertTrue(nextRun.take("a", "one"))
    }
    @Test fun zeroMeansUnlimitedAndConcurrentAcquisitionNeverExceedsSourceLimit() {
        val q = CrawlQuota(37, emptyMap()); val pool = Executors.newFixedThreadPool(8)
        val accepted = java.util.concurrent.atomic.AtomicInteger()
        repeat(500) { i -> pool.submit { if (q.take("url", "offer$i")) accepted.incrementAndGet() } }
        pool.shutdown(); assertTrue(pool.awaitTermination(10, TimeUnit.SECONDS)); assertEquals(37, accepted.get())
        val unlimited = CrawlQuota(0, mapOf("url" to 0)); repeat(150) { assertTrue(unlimited.take("url", "offer$it")) }
    }
    @Test fun jsonCrawlerStopsPaginatingAndSkipsRemainingAddressesAtLimits() = runBlocking {
        val requests = mutableListOf<String>(); val emitted = mutableListOf<String>()
        val crawler = object : JsonAggregator() {
            override val name = "teste"
            override fun pageUrl(base: String, page: Int) = "$base?page=$page"
            override suspend fun fetchBody(url: String): String { requests.add(url); return "{}" }
            override fun items(root: JsonElement) = (1..4).map { "https://store.example/${requests.last().substringBefore('?').substringAfterLast('/')}/$it" to "origin" }
            override fun hasNext(root: JsonElement, itemCount: Int) = true
        }
        val config = CrawlerConfig("teste", true, listOf("https://source/a", "https://source/b", "https://source/c"), 0, 10, 3, mapOf("https://source/a" to 2))
        crawler.crawl(config, {}) { emitted.add(it.url) }
        assertEquals(3, emitted.size); assertEquals(listOf("https://source/a?page=1", "https://source/b?page=1"), requests)
        requests.clear(); emitted.clear(); crawler.crawl(config, {}) { emitted.add(it.url) }; assertEquals(3, emitted.size)
    }
    @Test fun htmlCrawlerDoesNotFetchDetailsBeyondTheSourceLimit() = runBlocking {
        val requests = Collections.synchronizedList(mutableListOf<String>()); val emitted = Collections.synchronizedList(mutableListOf<String>())
        val crawler = object : HtmlAggregator() {
            override val name = "teste"
            override fun detailLinks(listingHtml: String, baseUrl: String) = (1..5).map { "$baseUrl/detail$it" }
            override suspend fun fetchBody(url: String): String { requests.add(url); return "" }
            override suspend fun storeUrlFromDetail(detailUrl: String, detailHtml: String) = "https://store.example/" + detailUrl.substringAfterLast('/')
        }
        crawler.crawl(CrawlerConfig("teste", true, listOf("https://source/a", "https://source/b"), 0, 10, 2, emptyMap()), {}) { emitted.add(it.url) }
        assertEquals(2, emitted.size); assertEquals(3, requests.size); assertFalse(requests.contains("https://source/b"))
    }
}

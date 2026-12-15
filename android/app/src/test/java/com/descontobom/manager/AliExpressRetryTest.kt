package com.descontobom.manager

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AliExpressRetryTest {
    private val limited = 200 to """{"error_response":{"code":"ApiCallLimit","msg":"ban will last 1 seconds"}}"""
    @Test fun retriesRateLimitThenReturnsSuccess() = runBlocking {
        var calls = 0; val waits = mutableListOf<Long>()
        val result = AliExpressRetry.call(request = { if (++calls == 1) limited else 200 to "{}" }, wait = { waits += it })
        assertEquals(2, calls); assertEquals(listOf(2000L), waits); assertEquals("{}", result.second)
    }
    @Test fun limitsRetriesAndRecognizesHttp429() = runBlocking {
        var calls = 0
        val result = AliExpressRetry.call(request = { calls++; 429 to "" }, wait = {})
        assertEquals(3, calls); assertEquals(429, result.first)
    }
    @Test fun doesNotRetryUnrelatedErrors() = runBlocking {
        var calls = 0
        AliExpressRetry.call(request = { calls++; 200 to """{"error_response":{"code":"InvalidAppKey"}}""" }, wait = { fail("unexpected retry") })
        assertEquals(1, calls)
    }
}

package com.descontobom.manager

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class FairQueueTest {
    @Test fun alternatesBetweenStoresKeepingOrderInsideEach() = runBlocking {
        val q = FairQueue<String>()
        listOf("a1", "a2", "a3", "a4").forEach { q.send("amazon", it) }
        listOf("m1", "m2").forEach { q.send("ml", it) }
        q.send("magalu", "g1")
        q.close()
        val out = buildList { while (true) add(q.receive() ?: break) }
        assertEquals(listOf("a1", "m1", "g1", "a2", "m2", "a3", "a4"), out)
    }

    @Test fun newStoreJoinsTheRound() = runBlocking {
        val q = FairQueue<String>()
        q.send("amazon", "a1"); q.send("amazon", "a2"); q.send("amazon", "a3")
        assertEquals("a1", q.receive())
        q.send("ml", "m1")
        assertEquals("a2", q.receive())
        assertEquals("m1", q.receive())
        assertEquals("a3", q.receive())
    }
}

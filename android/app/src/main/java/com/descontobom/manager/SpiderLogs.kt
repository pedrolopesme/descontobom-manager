package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.BufferOverflow
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

/** Envio assíncrono e limitado: falhas de rede nunca bloqueiam o crawler. */
object SpiderLogs {
    private data class Entry(val key:String,val id:String,val at:String,val message:String)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val queue = Channel<Entry>(capacity=1000, onBufferOverflow=BufferOverflow.DROP_OLDEST)
    @Volatile private var context:Context? = null
    @Synchronized fun start(ctx:Context) {
        if(context!=null)return
        context=ctx.applicationContext
        scope.launch {
            var pending:Entry?=null
            while(isActive) {
                val first=pending ?: queue.receive(); pending=null
                delay(2000)
                val batch=mutableListOf(first)
                while(batch.size<10) {
                    val next=queue.tryReceive().getOrNull() ?: break
                    if(next.key!=first.key){pending=next;break}
                    batch.add(next)
                }
                val payload=JSONObject().put("events",JSONArray().apply { batch.forEach { put(JSONObject().put("id",it.id).put("occurred_at",it.at).put("message",it.message)) } }).toString()
                var delivered=false
                while(isActive && !delivered) {
                    try {
                        val req=Request.Builder().url("https://manager.descontobom.com/api/spider/logs").header("x-api-key",first.key).post(payload.toRequestBody("application/json".toMediaType())).build()
                        Http.client.newBuilder().followRedirects(false).followSslRedirects(false).build().newCall(req).execute().use { r ->
                            delivered=r.isSuccessful || (r.code in 400..499 && r.code != 408 && r.code != 429)
                        }
                    } catch (e:Exception) { if(e is CancellationException)throw e }
                    if(!delivered)delay(15000)
                }
            }
        }
    }
    fun record(message:String) {
        val ctx=context ?: return
        val key=SpiderClient.key(ctx)
        if(key.isBlank() || message.isBlank())return
        val clean = redactMessage(message)
        queue.trySend(Entry(key,UUID.randomUUID().toString(),Instant.now().toString(),clean))
    }
    internal fun redactMessage(message: String): String {
        val fullOfferUrl = if (message.contains("não cadastrada no site; URL da promoção: "))
            Regex("URL da promoção: (https?://[^\\s<>\"']+)", RegexOption.IGNORE_CASE).find(message)?.groupValues?.get(1)
        else null
        val protected = if (fullOfferUrl != null) message.replace(fullOfferUrl, "[URL_PROMOCAO_COMPLETA]") else message
        return protected.replace(Regex("https?://[^\\s<>\"']+",RegexOption.IGNORE_CASE)) { result ->
            try { val u=java.net.URI(result.value); java.net.URI(u.scheme,null,u.host,u.port,u.path,null,null).toString() } catch (_:Exception) { "[URL]" }
        }.replace(Regex("(?i)Bearer\\s+\\S+"),"Bearer [removido]")
         .replace(Regex("(?i)\\b(sk-or-v1-|AIza)[A-Za-z0-9_-]+"),"[credencial removida]")
         .replace(Regex("(?i)\\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\b"),"[identificador removido]")
         .replace("[URL_PROMOCAO_COMPLETA]", fullOfferUrl.orEmpty())
         .take(4000)
    }

}

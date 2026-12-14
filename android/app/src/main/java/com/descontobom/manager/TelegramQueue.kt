package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/** Fila persistente no Manager; cada item tem uma reserva exclusiva por Spider. */
object TelegramQueue {
    data class Item(val id: Long, val url: String, val token: String)
    private const val ENDPOINT = "https://manager.descontobom.com/api/spider/telegram-queue"
    private suspend fun post(ctx: Context, body: JSONObject): JSONObject = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(ENDPOINT).header("x-api-key", SpiderClient.key(ctx))
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        Http.client.newCall(request).execute().use { r ->
            if (!r.isSuccessful) error("fila Telegram HTTP ${r.code}")
            JSONObject(r.body?.string().orEmpty())
        }
    }
    suspend fun claim(ctx: Context): Item? {
        val item = post(ctx, JSONObject().put("action", "claim")).optJSONObject("item") ?: return null
        return Item(item.getLong("id"), item.getString("url"), item.getString("lease_token"))
    }
    suspend fun finish(ctx: Context, item: Item, success: Boolean, error: String, siteUrl: String?) {
        post(ctx, JSONObject().put("action", "finish").put("id",item.id).put("lease_token",item.token)
            .put("status",if(success) "done" else "failed").put("error",error.take(500)).put("site_url",siteUrl.orEmpty()))
    }
}

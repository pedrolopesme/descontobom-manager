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
    data class Item(val id: Long, val url: String, val token: String, val chatId: String = "")
    private const val ENDPOINT = "https://manager.descontobom.com/api/spider/telegram-queue"
    private suspend fun post(ctx: Context, body: JSONObject): JSONObject = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(ENDPOINT).header("x-api-key", SpiderClient.key(ctx))
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        Http.client.newCall(request).execute().use { r ->
            val raw = r.body?.string().orEmpty()
            if (!r.isSuccessful) { val detail = runCatching { JSONObject(raw).optString("error") }.getOrDefault(""); error(detail.ifBlank { "fila Telegram HTTP ${r.code}" }) }
            JSONObject(raw)
        }
    }
    suspend fun claim(ctx: Context): Item? {
        // Listas e produtos do cupom exigem o navegador controlado pela acessibilidade.
        // Sem o serviço, deixa os itens na fila até que o Android o reconecte.
        val item = post(ctx, JSONObject().put("action", "claim").put("coupon_lists", ChromeControlService.instance != null).put("coupon_input", true)).optJSONObject("item") ?: return null
        return Item(item.getLong("id"), item.getString("url"), item.getString("lease_token"), item.optString("chat_id"))
    }
    suspend fun input(ctx: Context, item: Item): String = post(ctx, JSONObject().put("action", "coupon_input_get").put("id",item.id).put("lease_token",item.token)).getString("text")
    suspend fun submitInput(ctx: Context, item: Item, coupon: JSONObject): Boolean =
        !post(ctx, JSONObject().put("action", "coupon_input_submit").put("id",item.id).put("lease_token",item.token).put("coupon",coupon)).optBoolean("ignored")
    suspend fun discovered(ctx: Context, item: Item, urls: List<String>) {
        post(ctx, JSONObject().put("action", "coupon_discovered").put("id",item.id).put("lease_token",item.token).put("urls",org.json.JSONArray(urls)))
    }
    suspend fun handoff(ctx: Context, item: Item, extensionId: Long) {
        post(ctx, JSONObject().put("action", "extension_handoff").put("id",item.id).put("lease_token",item.token).put("extension_id",extensionId))
    }
    suspend fun finish(ctx: Context, item: Item, success: Boolean, error: String, siteUrl: String?) {
        post(ctx, JSONObject().put("action", "finish").put("id",item.id).put("lease_token",item.token)
            .put("status",if(success) "done" else "failed").put("error",error.take(500)).put("site_url",siteUrl.orEmpty()))
    }
}

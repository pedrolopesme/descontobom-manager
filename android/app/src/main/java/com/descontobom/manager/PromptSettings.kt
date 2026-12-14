package com.descontobom.manager
import android.content.Context
object PromptSettings {
    fun get(ctx: Context, key: String, fallback: String): String = ctx.getSharedPreferences("spider_prompts", Context.MODE_PRIVATE).getString(key, null)?.takeIf { it.isNotBlank() } ?: fallback
}

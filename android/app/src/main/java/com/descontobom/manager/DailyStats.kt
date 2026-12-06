package com.descontobom.manager

import android.content.Context
import java.time.LocalDate

data class DayCount(val date: LocalDate, val count: Int)

/** Produtos publicados por dia, gravados no aparelho (gráfico da tela inicial). */
object DailyStats {
    private const val FILE = "manager_stats"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun increment(ctx: Context, today: LocalDate = LocalDate.now()) {
        val p = prefs(ctx)
        val key = today.toString()
        p.edit().putInt(key, p.getInt(key, 0) + 1).apply()
    }

    /** Os últimos [days] dias, do mais antigo (esquerda) até hoje. */
    fun last(ctx: Context, days: Int = 7, today: LocalDate = LocalDate.now()): List<DayCount> {
        val p = prefs(ctx)
        return (days - 1 downTo 0).map { back ->
            val d = today.minusDays(back.toLong())
            DayCount(d, p.getInt(d.toString(), 0))
        }
    }
}

package com.descontobom.manager

import android.app.ActivityManager
import android.content.Context
import android.os.Debug

internal data class MemorySnapshot(
    val availableBytes: Long,
    val totalBytes: Long,
    val spiderBytes: Long,
    val firefoxBytes: Long?,
    val lowMemory: Boolean,
)

internal object MemoryMonitor {
    fun read(context: Context): MemorySnapshot {
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val info = ActivityManager.MemoryInfo().also(manager::getMemoryInfo)
        val spider = Debug.getPss().coerceAtLeast(0L) * 1024L
        // Android pode limitar a lista e os dados de processos de outros aplicativos.
        val firefox = runCatching {
            val processes = manager.runningAppProcesses.orEmpty().filter {
                it.processName == "org.mozilla.firefox" || it.processName.startsWith("org.mozilla.firefox:")
            }
            if (processes.isEmpty()) null else {
                val sizes = manager.getProcessMemoryInfo(processes.map { it.pid }.toIntArray()).map { it.totalPss.toLong() }
                if (sizes.size != processes.size || sizes.any { it <= 0L }) null else sizes.sum() * 1024L
            }
        }.getOrNull()
        return MemorySnapshot(info.availMem, info.totalMem, spider, firefox, info.lowMemory)
    }
}

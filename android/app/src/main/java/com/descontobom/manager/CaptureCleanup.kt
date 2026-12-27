package com.descontobom.manager

import java.io.File

/** Remove apenas arquivos temporários produzidos pelo navegador da Spider. */
internal object CaptureCleanup {
    data class Result(val files: Int, val bytes: Long)

    fun removeRaw(files: List<File>, pageShot: File?) {
        (files + listOfNotNull(pageShot)).distinct().forEach { it.delete() }
    }

    /** Chamado somente quando não há coletas em andamento; conserva imagens exibidas na tela. */
    fun clean(directory: File, keep: Collection<String?> = emptyList()): Result {
        val retained = keep.filterNotNull().filter { it.startsWith("file://") }
            .mapNotNull { runCatching { File(it.removePrefix("file://")).canonicalPath }.getOrNull() }.toSet()
        var count = 0
        var bytes = 0L
        directory.listFiles()?.forEach { file ->
            if (!file.isFile || !(file.name.startsWith("chrome-") && file.name.endsWith(".jpg") || file.name == "botao.jpg")) return@forEach
            if (runCatching { file.canonicalPath }.getOrNull() in retained) return@forEach
            val size = file.length()
            if (file.delete()) { count++; bytes += size }
        }
        return Result(count, bytes)
    }
}

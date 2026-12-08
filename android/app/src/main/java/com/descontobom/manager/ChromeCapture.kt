package com.descontobom.manager

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Importação alternativa: abre o link no Chrome do aparelho e tira print da página que abrir. */
object ChromeCapture {
    class Result(val files: List<File>, val error: String?)

    fun enabled() = ChromeControlService.instance != null

    /** [screens] = quantos prints tirar; entre um e outro a página rola para baixo. */
    suspend fun capture(ctx: Context, rawUrl: String, screens: Int = 1): Result {
        val svc = ChromeControlService.instance ?: return Result(emptyList(), "Serviço de acessibilidade desligado")
        val url = if (rawUrl.startsWith("http")) rawUrl else "https://$rawUrl"
        try {
            ChromeControlService.lastChromeEvent = SystemClock.elapsedRealtime()
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(ChromeControlService.CHROME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            PipelineState.log("Chrome: abrindo ${url.take(90)}")

            // 1) espera o Chrome ficar na frente
            val t0 = SystemClock.elapsedRealtime()
            while (svc.foregroundPackage() != ChromeControlService.CHROME) {
                if (SystemClock.elapsedRealtime() - t0 > 10_000) return Result(emptyList(), "O Chrome não abriu em 10 s (instalado? tela bloqueada?)")
                delay(300)
            }
            // 2) espera a página assentar: 2 s sem mudanças na janela, no máximo 20 s
            val t1 = SystemClock.elapsedRealtime()
            delay(1500)
            while (SystemClock.elapsedRealtime() - t1 < 20_000 && SystemClock.elapsedRealtime() - ChromeControlService.lastChromeEvent < 2000) delay(250)
            PipelineState.log("Chrome: página assentou em ${(SystemClock.elapsedRealtime() - t0) / 1000.0} s, tirando print")

            // 3) prints, rolando a página entre eles
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
            val files = mutableListOf<File>()
            for (i in 1..screens) {
                if (i > 1) {
                    val ok = svc.scrollDown()
                    PipelineState.log("Chrome: rolagem $i/$screens ${if (ok) "ok" else "cancelada"}")
                    delay(1200)   // deixa a rolagem terminar e o conteúdo carregar; o print tem limite de ~1 por segundo
                }
                val bmp = svc.screenshot()
                val file = withContext(Dispatchers.IO) {
                    val dir = File(ctx.filesDir, "captures").apply { mkdirs() }
                    File(dir, "chrome-$stamp-$i.jpg").also { f -> f.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) } }
                }
                PipelineState.log("Chrome: print $i/$screens (${bmp.width}x${bmp.height}, ${file.length() / 1024} KB) ${file.name}")
                files += file
            }
            return Result(files, null)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            PipelineState.log("Chrome: erro ${e.javaClass.simpleName} ${e.message}")
            return Result(emptyList(), "${e.javaClass.simpleName}: ${e.message}")
        } finally {
            // Volta para o Manager (melhor esforço: o Android pode bloquear abrir tela vindo do segundo plano).
            runCatching { svc.startActivity(Intent(svc, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
        }
    }
}

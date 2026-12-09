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
    class Result(val files: List<File>, val error: String?, val pageUrl: String? = null)

    fun enabled() = ChromeControlService.instance != null

    /** [screens] = quantos prints tirar; entre um e outro a página rola para baixo. */
    suspend fun capture(ctx: Context, rawUrl: String, screens: Int = 1): Result {
        val svc = ChromeControlService.instance ?: return Result(emptyList(), "Serviço de acessibilidade desligado")
        val t = AppSettings.load(ctx).visionTimings
        val url = if (rawUrl.startsWith("http")) rawUrl else "https://$rawUrl"
        try {
            val t0 = SystemClock.elapsedRealtime()
            openAndSettle(svc, url, t)?.let { return Result(emptyList(), it) }
            PipelineState.log("Chrome: página assentou em ${(SystemClock.elapsedRealtime() - t0) / 1000.0} s, tirando print")

            // 3) prints, rolando a página entre eles
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
            val files = mutableListOf<File>()
            for (i in 1..screens) {
                if (i > 1) {
                    val ok = svc.scrollDown()
                    PipelineState.log("Chrome: rolagem $i/$screens ${if (ok) "ok" else "cancelada"}")
                    delay(t.scrollMs.toLong())   // deixa a rolagem terminar e o conteúdo carregar; o print tem limite de ~1 por segundo
                }
                val bmp = svc.screenshot()
                val file = withContext(Dispatchers.IO) {
                    val dir = File(ctx.filesDir, "captures").apply { mkdirs() }
                    File(dir, "chrome-$stamp-$i.jpg").also { f -> f.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) } }
                }
                PipelineState.log("Chrome: print $i/$screens (${bmp.width}x${bmp.height}, ${file.length() / 1024} KB) ${file.name}")
                files += file
            }
            // O Chrome esconde a barra de endereço quando a página rola: sobe um pouco para ela voltar antes de ler a URL.
            svc.scrollUp(); delay(t.scrollMs.toLong())
            val pageUrl = svc.readUrl(t.urlBarMs.toLong())
            return Result(files, null, pageUrl)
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

    /** Abre [url] no Chrome e espera ele ficar na frente e a página assentar. Devolve a mensagem de erro, ou null se deu certo. */
    private suspend fun openAndSettle(svc: ChromeControlService, url: String, t: VisionTimings): String? {
        ChromeControlService.lastChromeEvent = SystemClock.elapsedRealtime()
        svc.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(ChromeControlService.CHROME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        PipelineState.log("Chrome: abrindo ${url.take(90)}")
        val t0 = SystemClock.elapsedRealtime()
        while (svc.foregroundPackage() != ChromeControlService.CHROME) {
            if (SystemClock.elapsedRealtime() - t0 > t.openChromeMs) return "O Chrome não abriu em ${t.openChromeMs / 1000.0} s (instalado? tela bloqueada?)"
            delay(300)
        }
        settle(t)
        return null
    }

    /** Espera a janela do Chrome ficar sem mudanças pelo tempo configurado (ou o máximo). */
    private suspend fun settle(t: VisionTimings) {
        val t1 = SystemClock.elapsedRealtime()
        delay(t.settleMinMs.toLong())
        while (SystemClock.elapsedRealtime() - t1 < t.settleMaxMs && SystemClock.elapsedRealtime() - ChromeControlService.lastChromeEvent < t.settleQuietMs) delay(250)
    }
}

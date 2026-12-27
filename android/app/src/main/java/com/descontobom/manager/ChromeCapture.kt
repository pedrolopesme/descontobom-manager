package com.descontobom.manager

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.Uri
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Importação alternativa: abre o link no Chrome do aparelho e tira print da página que abrir. */
object ChromeCapture {
    /** Inclui as duas tentativas de abertura, espera da página e leitura das telas do fonte. */
    internal fun sourceTimeoutMs(t: VisionTimings): Long =
        2L * maxOf(t.settleMinMs, t.settleMaxMs) + 65_000L + 5L * t.scrollMs + 2L * t.urlBarMs
    /** Telas do fonte lidas no máximo (as metatags ficam no começo do HTML). */
    private const val SOURCE_MAX_SCREENS = 3

    class Result(
        val files: List<File>, val error: String?, val pageUrl: String? = null, val source: Map<String, String>? = null,
        /** Endereço da barra depois de tocar em [followText] (para onde o botão leva). */
        val clickedUrl: String? = null,
        /** A tela era uma página de parceiro (botão "Ir para produto"). */
        val partner: Boolean = false,
        /** Print da primeira posição da tela já recortado só na página (sem status, endereço e navegação); null se não deu para saber onde ela está. */
        val pageShot: File? = null,
    )

    fun enabled() = ChromeControlService.instance != null

    /** [screens] = quantos prints tirar; entre um e outro a página rola para baixo. */
    suspend fun capture(ctx: Context, rawUrl: String, screens: Int = 1, wantSource: Boolean = false, followText: String? = null, followAlways: Boolean = false): Result {
        val svc = ChromeControlService.instance ?: return Result(emptyList(), "Serviço de acessibilidade desligado")
        val settings = AppSettings.load(ctx)
        val t = LocalConfig.load(ctx).storeFor(UrlUtils.host(rawUrl))?.visionTimingOverrides?.applyTo(settings.visionTimings) ?: settings.visionTimings
        ChromeControlService.browserPkg = if (settings.visionBrowser == "firefox") ChromeControlService.FIREFOX else ChromeControlService.CHROME
        PipelineState.log("Navegador: ${ChromeControlService.browserPkg}")
        val url = if (rawUrl.startsWith("http")) rawUrl else "https://$rawUrl"
        var browserRequested = false
        try {
            val t0 = SystemClock.elapsedRealtime()
            browserRequested = true
            openAndSettle(svc, url, t)?.let { return Result(emptyList(), it) }
            val partnerPage = followText != null && (followAlways || svc.collectText().contains(followText, ignoreCase = true))
            var clickedUrl: String? = null
            if (followText != null && partnerPage) {
                PipelineState.log("Navegador: página de parceiro; procurando '$followText' antes de ler o produto")
                val after = followButton(ctx, svc, followText, t, rawUrl)
                if (after == null || VisionImport.productFromClick(after) == null || after.contains("account-verification", ignoreCase = true)) {
                    PipelineState.log("Navegador: não foi possível abrir a página do produto; oferta ignorada")
                    return Result(emptyList(), "Não foi possível abrir o produto pela página de parceiro", partner = true)
                }
                clickedUrl = after
                PipelineState.log("Navegador: produto aberto; capturando a página ${after.take(100)}")
            }
            PipelineState.log("Chrome: página assentou em ${(SystemClock.elapsedRealtime() - t0) / 1000.0} s, tirando print")

            // 3) prints, rolando a página entre eles
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date()) + "-" + java.util.UUID.randomUUID().toString()
            val files = mutableListOf<File>()
            var pageShot: File? = null
            for (i in 1..screens) {
                if (i > 1) {
                    val ok = svc.scrollDown(browserPage = true)
                    PipelineState.log("Chrome: gesto de rolagem $i/$screens pela margem ${if (ok) "concluído" else "cancelado"}")
                    delay(t.scrollMs.toLong())   // deixa a rolagem terminar e o conteúdo carregar; o print tem limite de ~1 por segundo
                }
                val pageArea = if (i == 1) svc.pageRect() else null   // antes de rolar: a barra de endereço ainda está visível
                val bmp = try {
                    svc.screenshot()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (files.isEmpty()) throw e
                    PipelineState.log("Chrome: print $i/$screens falhou (${e.javaClass.simpleName}); usando ${files.size} captura(s) anterior(es)")
                    return Result(files, null, clickedUrl, clickedUrl = clickedUrl, partner = partnerPage, pageShot = pageShot)
                }
                val file = withContext(Dispatchers.IO) {
                    val dir = File(ctx.filesDir, "captures").apply { mkdirs() }
                    File(dir, "chrome-$stamp-$i.jpg").also { f -> f.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) } }
                }
                PipelineState.log("Chrome: print $i/$screens (${bmp.width}x${bmp.height}, ${file.length() / 1024} KB) ${file.name}")
                files += file
                if (i == 1) pageShot = withContext(Dispatchers.IO) { cropToPage(bmp, pageArea, File(file.parentFile, "chrome-$stamp-1-page.jpg")) }
                bmp.recycle()
            }
            // O Chrome esconde a barra de endereço quando a página rola: sobe um pouco para ela voltar antes de ler a URL.
            svc.scrollUp(browserPage = true); delay(t.scrollMs.toLong())
            if (wantSource) {
                val sourceTimeoutMs = sourceTimeoutMs(t)
                val sourceStart = android.os.SystemClock.elapsedRealtime()
                val src = try {
                    withTimeoutOrNull(sourceTimeoutMs) { viewSource(ctx, svc, clickedUrl ?: url, t) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    PipelineState.log("Navegador: erro ao ler fonte (${e.javaClass.simpleName})")
                    null
                }
                val sourceMs = android.os.SystemClock.elapsedRealtime() - sourceStart
                if (src == null) PipelineState.log("Navegador: fonte indisponível ou passou de ${sourceTimeoutMs / 1000}s (${sourceMs} ms); continuando com os prints: ${url.take(80)}")
                else PipelineState.log("Navegador: fonte lido em $sourceMs ms")
                return Result(files, null, src?.get("og:url") ?: clickedUrl, src, clickedUrl = clickedUrl, partner = partnerPage, pageShot = pageShot)
            }
            val pageUrl = svc.readUrl(t.urlBarMs.toLong())
            return Result(files, null, pageUrl, clickedUrl = clickedUrl, partner = partnerPage, pageShot = pageShot)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            PipelineState.log("Chrome: erro ${e.javaClass.simpleName} ${e.message}")
            return Result(emptyList(), "${e.javaClass.simpleName}: ${e.message}")
        } finally {
            // A limpeza também deve ocorrer quando o limite da coleta cancela a coroutine.
            withContext(NonCancellable) {
                if (browserRequested && ChromeControlService.browserPkg == ChromeControlService.FIREFOX) {
                    val cleaned = runCatching { withTimeoutOrNull(12_000) { svc.closeFirefoxTabs() } == true }.getOrDefault(false)
                    if (!cleaned) PipelineState.log("Firefox: não foi possível limpar as abas após a coleta")
                }
                runCatching { svc.startActivity(Intent(svc, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
            }
        }
    }

    /** Recorta [bmp] na área da página; sem a área (ou se ela for pequena demais) não há como tirar o navegador do print e devolve null. */
    private fun cropToPage(bmp: Bitmap, area: Rect?, out: File): File? {
        if (area == null) { PipelineState.log("Chrome: não achei a área da página; sem print recortado"); return null }
        val l = area.left.coerceIn(0, bmp.width - 1); val t = area.top.coerceIn(0, bmp.height - 1)
        val r = area.right.coerceIn(l + 1, bmp.width); val b = area.bottom.coerceIn(t + 1, bmp.height)
        if (r - l < 200 || b - t < 200) { PipelineState.log("Chrome: área da página pequena demais (${r - l}x${b - t}); sem print recortado"); return null }
        val crop = Bitmap.createBitmap(bmp, l, t, r - l, b - t)
        out.outputStream().use { crop.compress(Bitmap.CompressFormat.JPEG, 92, it) }
        PipelineState.log("Chrome: print da página recortado ${crop.width}x${crop.height} (sem status/endereço/navegação) ${out.name}")
        return out
    }

    /** Abre [url] no Chrome e espera ele ficar na frente e a página assentar. Devolve a mensagem de erro, ou null se deu certo. */
    internal suspend fun openAndSettle(svc: ChromeControlService, url: String, t: VisionTimings): String? {
        ChromeControlService.lastChromeEvent = SystemClock.elapsedRealtime()
        svc.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(ChromeControlService.browserPkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        PipelineState.log("Chrome: abrindo ${url.take(90)}")
        val t0 = SystemClock.elapsedRealtime()
        while (svc.foregroundPackage() != ChromeControlService.browserPkg) {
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

    /** Toca no botão [label] e devolve o endereço para onde a página foi, ou null se não saiu da página de parceiro. */
    private suspend fun followButton(ctx: Context, svc: ChromeControlService, label: String, t: VisionTimings, storeUrl: String): String? {
        suspend fun urlAfter(): String? {
            settle(t)
            return svc.readUrl(t.urlBarMs.toLong())?.takeIf { "/social/" !in it }
        }
        // 1) Visão: print novo (as coordenadas valem para a tela de agora) e a caixa do botão.
        runCatching {
            delay(1100)   // o Android limita os prints a ~1 por segundo
            val bmp = svc.screenshot()
            val f = withContext(Dispatchers.IO) {
                File(File(ctx.filesDir, "captures").apply { mkdirs() }, "botao.jpg").also { out -> out.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) } }
            }
            val at = VisionCrawler.locate(ctx, f, label, storeUrl)
            if (at != null) {
                val m = ctx.resources.displayMetrics
                val ok = svc.tapAt(at.first * m.widthPixels, at.second * m.heightPixels)
                PipelineState.log("Navegador: toque em '$label' (pela visão) = $ok")
                delay(2500)
                svc.describeScreen("depois do toque")
                urlAfter()?.let { return it }
                PipelineState.log("Navegador: o toque pela visão não saiu da página de parceiro")
            } else PipelineState.log("Navegador: a visão não achou '$label'")
        }.onFailure { if (it is CancellationException) throw it; PipelineState.log("Navegador: erro no toque pela visão: ${it.javaClass.simpleName} ${it.message}") }
        // 2) Acessibilidade: elemento com o texto do botão.
        if (svc.clickByText(label)) {
            PipelineState.log("Navegador: toque em '$label' (pelo texto)")
            urlAfter()?.let { return it }
        }
        return null
    }

    /** Abre view-source:<url> (tocando na sugestão da barra), lê o texto renderizado pela acessibilidade rolando um pouco e extrai as metatags. */
    private suspend fun viewSource(ctx: android.content.Context, svc: ChromeControlService, url: String, t: VisionTimings): Map<String, String>? {
        val firefox = ChromeControlService.browserPkg == ChromeControlService.FIREFOX
        if (firefox) {
            // Caminho curto: o Firefox entende view-source: vindo de um intent, sem mexer na barra de endereço.
            val opened = runCatching {
                ctx.startActivity(
                    android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("view-source:$url"))
                        .setPackage(ChromeControlService.FIREFOX)
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }.onFailure { PipelineState.log("Navegador: intent view-source falhou: ${it.javaClass.simpleName}") }.isSuccess
            PipelineState.log("Navegador: view-source por intent = $opened")
            if (opened) {
                settle(t)
                val viaIntent = readSource(svc, t)
                if (viaIntent != null) return viaIntent
                PipelineState.log("Navegador: intent não mostrou o fonte; tentando pela barra")
            }
            svc.scrollUp(browserPage = true); delay(t.scrollMs.toLong()); svc.scrollUp(browserPage = true); delay(t.scrollMs.toLong())
        }
        if (!svc.openViaSuggestion("view-source:$url", t.urlBarMs.toLong(), enter = ChromeControlService.browserPkg == ChromeControlService.FIREFOX)) return null
        settle(t)
        return readSource(svc, t)
    }

    private suspend fun readSource(svc: ChromeControlService, t: VisionTimings): Map<String, String>? {
        val sb = StringBuilder()
        val maxSourceChars = 120_000
        for (i in 1..SOURCE_MAX_SCREENS) {
            val remaining = maxSourceChars - sb.length
            if (remaining <= 0) break
            val txt = withTimeoutOrNull(36_000) { svc.collectSourceText(maxChars = minOf(80_000, remaining)) }
            if (txt == null) { PipelineState.log("Chrome: leitura do fonte interrompida; usando metadados disponíveis"); break }
            if (txt.isBlank()) break
            if (sb.isNotEmpty() && txt.startsWith(sb.take(80).toString())) {
                if (txt.length > sb.length) { sb.clear(); sb.append(txt) }
            } else if (!sb.contains(txt.take(80))) sb.append(txt)
            PipelineState.log("Chrome: fonte, tela $i: ${txt.length} caracteres")
            val found = parseMeta(sb.toString())
            if (found["og:image"] != null) return found
            if (i == 1 && txt.length < 80_000) {
                PipelineState.log("Chrome: limite de leitura atingido; sem repetir o mesmo início do fonte")
                break
            }
            svc.scrollDown(browserPage = true); delay(t.scrollMs.toLong())
        }
        val found = parseMeta(sb.toString())
        PipelineState.log("Chrome: fonte lido (${sb.length} caracteres), metatags: ${found.keys}; início: ${sb.take(160)}")
        return found.takeIf { it.isNotEmpty() }
    }

    private fun attr(raw: String, prop: String): String? {
        val q = Regex.escape(prop)
        val a = Regex("""(?:property|name)\s*=\s*["']$q["'][^>]*?content\s*=\s*["']([^"']+)""").find(raw)?.groupValues?.get(1)
        val b = Regex("""content\s*=\s*["']([^"']+)["'][^>]*?(?:property|name)\s*=\s*["']$q["']""").find(raw)?.groupValues?.get(1)
        return (a ?: b)?.replace("&amp;", "&")?.trim()?.takeIf { it.isNotBlank() }
    }

    internal fun parseMeta(raw: String): Map<String, String> =
        listOf("og:title", "og:image", "og:url", "og:description", "twitter:image", "product:price:amount")
            .mapNotNull { k -> attr(raw, k)?.let { k to it } }.toMap()
}

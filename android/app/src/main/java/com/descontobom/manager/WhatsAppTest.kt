package com.descontobom.manager

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.MediaStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.contentOrNull
import java.io.File

/**
 * Teste (mockado) do envio de uma oferta para um grupo pelo APP do WhatsApp (com.whatsapp, ou o Business).
 *
 * O app abre o WhatsApp pelo ícone (sem compartilhamento) e um laço "olha a tela → decide o próximo toque" guiado pelo
 * modelo de visão acha o grupo [GROUP] na lista de conversas, abre o chat, cola a mensagem pronta no campo e envia.
 * Depois repete com uma imagem anexada pela galeria, com legenda. Só cola o texto depois de o modelo confirmar que o
 * chat aberto é o grupo de teste.
 *
 * Pré-requisito: o WhatsApp instalado e logado no aparelho/emulador, e o grupo [GROUP] existindo.
 */
object WhatsAppTest {
    const val GROUP = "DescontoBomTeste"
    private val PACKAGES = listOf("com.whatsapp", "com.whatsapp.w4b")
    private const val MAX_STEPS = 30
    private const val STEP_DELAY_MS = 1800L

    const val MESSAGE = "🔥 *TESTE – Oferta mockada*\n\n" +
        "Fritadeira Air Fryer 4L Digital\n" +
        "~R$ 399,90~ por *R$ 249,90* (-38%)\n" +
        "🚚 Frete grátis\n\n" +
        "👉 https://descontobom.com/"

    const val CAPTION = "🔥 *TESTE – Fritadeira Air Fryer 4L*\nR\$ 249,90 (-38%)\n👉 https://descontobom.com/"

    private class PhaseResult(val ok: Boolean, val note: String)

    suspend fun run(ctx: Context) {
        val svc = ChromeControlService.instance
        if (svc == null) { PipelineState.log("WhatsApp teste: serviço de acessibilidade desligado"); return }
        val settings = AppSettings.load(ctx)
        if (settings.visionApiKey.isBlank()) { PipelineState.log("WhatsApp teste: configure a API Key em Configurações > Vision Crawler Settings"); return }

        VisionImport.browser.withLock {
            try {
                val text = phase(ctx, svc, "TEXTO", textGoal(ctx), MESSAGE)
                PipelineState.log("WhatsApp teste [texto]: ${if (text.ok) "OK" else "FALHOU"} - ${text.note}")
                if (!text.ok) return

                val img = withContext(Dispatchers.IO) { createMockImage(ctx) }
                if (img == null) { PipelineState.log("WhatsApp teste: não consegui criar a imagem de teste (Android 10+ necessário); pulando a imagem"); return }
                delay(2_000)
                val pic = phase(ctx, svc, "IMAGEM", imageGoal(ctx), CAPTION)
                PipelineState.log("WhatsApp teste [imagem]: ${if (pic.ok) "OK" else "FALHOU"} - ${pic.note}")
            } finally {
                withContext(Dispatchers.IO) {
                    File(ctx.filesDir, "captures").listFiles { f -> f.name.startsWith("wa-") }?.forEach { it.delete() }
                }
            }
        }
    }

    private fun textGoal(ctx: Context) = PromptSettings.get(ctx, "promptWhatsText", """
Objetivo: enviar UMA mensagem de texto no grupo "$GROUP" usando o app do WhatsApp, que acabou de ser aberto.
Passos esperados: (1) se estiver dentro de algum chat, ou em outra aba (Status, Chamadas, Comunidades), volte (back) ou toque na aba "Conversas" até ver a lista de conversas; (2) se o grupo "$GROUP" estiver visível na lista, toque nele; senão toque na lupa e use type_search para buscar "$GROUP" e toque no resultado de nome idêntico; (3) com o chat aberto (cabeçalho "$GROUP"), toque no campo "Mensagem"; (4) use type_message (o app cola o texto pronto); (5) toque no botão verde de enviar (aparece no lugar do microfone); (6) quando a mensagem aparecer no chat com o relógio/visto de enviada, responda done.
""".trim()).replace("{{group}}", GROUP)

    private fun imageGoal(ctx: Context) = PromptSettings.get(ctx, "promptWhatsImage", """
Objetivo: no chat do grupo "$GROUP" (app do WhatsApp), enviar UMA imagem com legenda. A imagem é a foto mais recente da galeria: um cartão roxo com o título "OFERTA TESTE".
Passos esperados: (1) se o chat do grupo não estiver aberto, abra-o (lista de conversas ou lupa + type_search "$GROUP"); (2) toque no clipe (anexar) ao lado do campo de mensagem; (3) escolha "Galeria"; (4) na galeria do WhatsApp, abra "Recentes"/"Todas" se preciso e toque na imagem mais recente (cartão "OFERTA TESTE"; a primeira da grade); toque em "OK"/seta para avançar se houver; (5) na prévia, toque no campo "Adicionar legenda" e use type_message (o app cola a legenda pronta); (6) toque no botão verde de enviar; (7) quando a imagem aparecer no chat como enviada, responda done.
Se aparecer um pedido de permissão do Android para acessar fotos/mídia, toque em permitir.
""".trim()).replace("{{group}}", GROUP)

    private suspend fun phase(ctx: Context, svc: ChromeControlService, name: String, goal: String, payload: String): PhaseResult {
        val dir = File(ctx.filesDir, "captures").apply { mkdirs() }
        val history = ArrayDeque<String>()
        if (!openApp(svc)) return PhaseResult(false, "o WhatsApp não abriu (instalado? tela bloqueada?)")
        var typedMessage = false
        var tapsAfterTyped = 0
        var failures = 0
        for (step in 1..MAX_STEPS) {
            val bmp = try { svc.screenshot() } catch (e: Exception) { return PhaseResult(false, "print falhou: ${e.message}") }
            val file = File(dir, "wa-$name-$step.jpg")
            withContext(Dispatchers.IO) { file.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 85, it) } }
            val w = bmp.width; val h = bmp.height
            bmp.recycle()

            val r = VisionCrawler.extract(ctx, listOf(file), prompt(ctx, goal, history.toList(), typedMessage))
            val d = r.data
            if (d == null) {
                failures++
                PipelineState.log("WhatsApp teste [$name] passo $step: modelo sem resposta (${r.error?.take(120)}) $failures/3")
                if (failures >= 3) return PhaseResult(false, "o modelo de visão falhou 3 vezes seguidas")
                delay(STEP_DELAY_MS); continue
            }
            failures = 0
            val action = str(d, "action")
            val title = str(d, "chat_title")
            val reason = str(d, "reason")
            val x = num(d, "x"); val y = num(d, "y")
            PipelineState.log("WhatsApp teste [$name] passo $step: $action${if (x != null && y != null) " (${x.toInt()},${y.toInt()})" else ""} chat='${title.take(40)}' - ${reason.take(110)}")
            val chatOk = title.contains(GROUP, ignoreCase = true)

            var note = ""
            when (action) {
                "tap" -> {
                    if (x == null || y == null) note = "tap sem coordenadas"
                    else {
                        val ok = svc.tapAt((x / 1000f * w).coerceIn(0f, w - 1f), (y / 1000f * h).coerceIn(0f, h - 1f))
                        if (typedMessage) tapsAfterTyped++
                        if (!ok) note = "toque cancelado"
                    }
                }
                "type_search" -> note = if (svc.typeIntoFocused(GROUP)) "" else "nenhum campo com foco: toque na busca antes"
                "type_message" -> {
                    if (!chatOk) note = "recusado: o chat aberto não é $GROUP; abra o grupo antes de colar"
                    else if (svc.typeIntoFocused(payload)) { typedMessage = true; tapsAfterTyped = 0 }
                    else note = "nenhum campo com foco: toque no campo da mensagem/legenda antes"
                }
                "scroll_down" -> svc.scrollDown()
                "scroll_up" -> svc.scrollUp()
                "back" -> svc.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK)
                "wait" -> {}
                "login_needed" -> return PhaseResult(false, "o WhatsApp não está logado: conclua o login no app e rode de novo")
                "failed" -> return PhaseResult(false, "o modelo desistiu: $reason")
                "done" -> {
                    if (typedMessage && tapsAfterTyped >= 1 && chatOk) return PhaseResult(true, "enviado ($step passos)")
                    note = "done recusado: ainda não colei e enviei no grupo $GROUP"
                }
                else -> note = "ação desconhecida '$action'"
            }
            if (note.isNotEmpty()) PipelineState.log("WhatsApp teste [$name] passo $step: $note")
            history.addLast("passo $step: $action${if (x != null && y != null) " (${x.toInt()},${y.toInt()})" else ""}${if (note.isNotEmpty()) " -> $note" else ""}")
            while (history.size > 6) history.removeFirst()
            file.delete()
            delay(STEP_DELAY_MS)
        }
        return PhaseResult(false, "limite de $MAX_STEPS passos sem concluir")
    }

    /** Abre o WhatsApp pelo ícone (ação MAIN/LAUNCHER) e espera o app ir para a frente. */
    private suspend fun openApp(svc: ChromeControlService): Boolean {
        for (pkg in PACKAGES) {
            val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            try { svc.startActivity(intent) } catch (e: Exception) { PipelineState.log("WhatsApp teste: $pkg não abriu (${e.javaClass.simpleName})"); continue }
            val t0 = SystemClock.elapsedRealtime()
            while (svc.foregroundPackage() != pkg) {
                if (SystemClock.elapsedRealtime() - t0 > 12_000) break
                delay(300)
            }
            val fg = svc.foregroundPackage()
            if (fg == pkg) { PipelineState.log("WhatsApp teste: $pkg aberto"); delay(2_500); return true }
            // O serviço só enxerga os apps do filtro de pacotes (accessibility_service_config.xml). Se o filtro novo ainda não valeu
            // (serviço não foi desligado e ligado depois de reinstalar), a janela da frente vem vazia: segue pelo print, que não depende disso.
            PipelineState.log("WhatsApp teste: $pkg iniciado, mas a janela da frente é '${fg ?: "(invisível ao serviço)"}'; seguindo mesmo assim. " +
                "Se for 'invisível', desligue e ligue o DescontoBom Spider em Acessibilidade para valer o filtro novo.")
            delay(4_000)
            return true
        }
        return false
    }

    private fun prompt(ctx: Context, goal: String, history: List<String>, typed: Boolean) = PromptSettings.get(ctx, "promptWhatsControl", """
Você controla a tela de um celular Android (app do WhatsApp) olhando uma captura de tela por vez.
$goal

Estado: o texto pronto ${if (typed) "JÁ foi colado; falta tocar em enviar e confirmar" else "ainda NÃO foi colado"}.
Últimas ações:
${if (history.isEmpty()) "(nenhuma)" else history.joinToString("\n")}

Regras:
- Só um passo por resposta. Nunca invente o texto: use type_message, só depois de tocar no campo de mensagem/legenda do chat "$GROUP". type_search só com a busca aberta.
- Nunca toque em enviar se o chat mostrado não for "$GROUP". Se for outro, volte (back) e escolha o certo.
- Se o WhatsApp pedir login/verificação de número, responda login_needed.
- Se o passo anterior não surtiu efeito, tente outra coisa (ex.: esperar, rolar, outro ponto do botão).
Responda só com JSON:
{"screen": "o que a tela mostra em poucas palavras", "chat_title": "nome do chat aberto no cabeçalho (também na prévia de imagem), ou null se for a lista de conversas", "action": "tap | type_search | type_message | scroll_down | scroll_up | back | wait | done | login_needed | failed", "x": n, "y": n, "reason": "por que"}
x e y só para tap: centro do alvo, normalizados de 0 a 1000 na imagem (0,0 = canto superior esquerdo).
""".trim()).replace("{{goal}}", goal).replace("{{group}}", GROUP).replace("{{state}}", if (typed) "JÁ foi colado; falta tocar em enviar e confirmar" else "ainda NÃO foi colado").replace("{{history}}", if (history.isEmpty()) "(nenhuma)" else history.joinToString("\n"))

    private fun str(d: JsonObject, k: String) = (d[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it != "null" }.orEmpty()
    private fun num(d: JsonObject, k: String) = (d[k] as? JsonPrimitive)?.doubleOrNull?.toFloat()

    /** Grava um cartão de oferta na galeria (Pictures/DescontoBom) para o seletor do WhatsApp achar. Android 10+. */
    private fun createMockImage(ctx: Context): Uri? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val bmp = Bitmap.createBitmap(1080, 1080, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.parseColor("#6D28D9"))
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textAlign = Paint.Align.CENTER }
        p.textSize = 120f; p.isFakeBoldText = true
        c.drawText("OFERTA TESTE", 540f, 330f, p)
        p.textSize = 80f; p.isFakeBoldText = false
        c.drawText("Air Fryer 4L Digital", 540f, 520f, p)
        p.textSize = 180f; p.isFakeBoldText = true
        c.drawText("R$ 249,90", 540f, 760f, p)
        p.textSize = 70f; p.isFakeBoldText = false
        c.drawText("descontobom.com", 540f, 940f, p)
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "descontobom-teste-${System.currentTimeMillis()}.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/DescontoBom")
        }
        val uri = ctx.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return null
        ctx.contentResolver.openOutputStream(uri)?.use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) } ?: return null
        PipelineState.log("WhatsApp teste: imagem de teste gravada em Pictures/DescontoBom")
        return uri
    }
}

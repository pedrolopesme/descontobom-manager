package com.descontobom.manager

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.SystemClock
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Serviço de acessibilidade: só observa o Chrome (ver accessibility_service_config.xml) e tira
 * print da tela quando o app pede. Não lê nem guarda o conteúdo das páginas.
 */
class ChromeControlService : AccessibilityService() {
    companion object {
        const val CHROME = "com.android.chrome"
        @Volatile var instance: ChromeControlService? = null
        /** Último evento de janela do Chrome (SystemClock.elapsedRealtime), para saber quando a página parou de mudar. */
        @Volatile var lastChromeEvent = 0L
    }

    override fun onServiceConnected() {
        instance = this
        PipelineState.log("Acessibilidade: serviço conectado")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.packageName == CHROME) lastChromeEvent = SystemClock.elapsedRealtime()
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    /** Pacote do app que está na frente (só enxerga o Chrome, por causa do filtro de pacotes). */
    fun foregroundPackage(): String? = rootInActiveWindow?.packageName?.toString()

    /** Print da tela inteira. Exige Android 11+ e canTakeScreenshot. */
    suspend fun screenshot(): Bitmap = suspendCancellableCoroutine { cont ->
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            cont.resumeWithException(UnsupportedOperationException("Print por acessibilidade exige Android 11+"))
            return@suspendCancellableCoroutine
        }
        takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : TakeScreenshotCallback {
            override fun onSuccess(result: ScreenshotResult) {
                try {
                    val hw = Bitmap.wrapHardwareBuffer(result.hardwareBuffer, result.colorSpace)
                    val bmp = hw?.copy(Bitmap.Config.ARGB_8888, false)
                    hw?.recycle()
                    result.hardwareBuffer.close()
                    if (bmp == null) cont.resumeWithException(IllegalStateException("print veio vazio")) else cont.resume(bmp)
                } catch (e: Exception) {
                    cont.resumeWithException(e)
                }
            }

            override fun onFailure(errorCode: Int) {
                cont.resumeWithException(IllegalStateException("takeScreenshot falhou (código $errorCode)"))
            }
        })
    }

    /** Desliza o dedo de baixo para cima no meio da tela (rola a página para baixo). Devolve se o gesto completou. */
    suspend fun scrollDown(): Boolean = swipe(down = true)

    /** Desliza de cima para baixo (rola a página para cima): faz o Chrome mostrar de novo a barra de endereço. */
    suspend fun scrollUp(): Boolean = swipe(down = false)

    private suspend fun swipe(down: Boolean): Boolean = suspendCancellableCoroutine { cont ->
        val m = resources.displayMetrics
        val x = m.widthPixels / 2f
        val from = if (down) 0.75f else 0.30f
        val to = if (down) 0.30f else 0.75f
        val path = Path().apply { moveTo(x, m.heightPixels * from); lineTo(x, m.heightPixels * to) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 350)).build()
        val sent = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { if (cont.isActive) cont.resume(true) }
            override fun onCancelled(g: GestureDescription?) { if (cont.isActive) cont.resume(false) }
        }, null)
        if (!sent && cont.isActive) cont.resume(false)
    }

    private fun urlBar(): AccessibilityNodeInfo? =
        rootInActiveWindow?.findAccessibilityNodeInfosByViewId("$CHROME:id/url_bar")?.firstOrNull()

    /**
     * Endereço final da aba atual. Com a barra fora de foco o Chrome mostra só o domínio; ao tocar nela
     * ela passa a mostrar a URL completa. Chamar depois dos prints (deixa a barra em edição).
     */
    suspend fun readUrl(waitMs: Long = 700): String? {
        val bar = urlBar() ?: run { PipelineState.log("Chrome: barra de endereço (url_bar) não encontrada"); return null }
        PipelineState.log("Chrome: barra antes do toque: texto='${bar.text?.toString()?.take(80)}', mostrandoDica=${bar.isShowingHintText}, editável=${bar.isEditable}")
        bar.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        var text = ""
        for (attempt in 1..3) {
            delay(waitMs)
            val node = urlBar()
            val shown = node?.text?.toString()?.trim().orEmpty()
            PipelineState.log("Chrome: barra (tentativa $attempt) = '${shown.take(120)}', dica=${node?.isShowingHintText}")
            if (shown.isNotBlank() && node?.isShowingHintText != true && !shown.contains(' ')) { text = shown; break }
        }
        if (text.isBlank()) return null
        return if (text.startsWith("http")) text else "https://$text"
    }

    /** Digita [text] na barra de endereço do Chrome e confirma com Enter. */
    suspend fun navigateOmnibox(text: String, waitMs: Long): Boolean {
        val bar = urlBar() ?: run { PipelineState.log("Chrome: barra de endereço não encontrada"); return false }
        bar.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        delay(waitMs)
        val node = urlBar() ?: return false
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        val set = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        delay(400)
        val enter = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            (urlBar() ?: node).performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        PipelineState.log("Chrome: barra <- '${text.take(60)}…' (digitou=$set, enter=$enter)")
        return set && enter
    }

    /** Texto de todas as folhas da janela do Chrome, na ordem do documento e sem separador (trechos de uma mesma linha se juntam). */
    fun collectText(maxChars: Int = 300_000): String {
        val sb = StringBuilder()
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || sb.length > maxChars || depth > 80) return
            if (n.childCount == 0) n.text?.let { sb.append(it) } else for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(rootInActiveWindow, 0)
        return sb.toString()
    }
}

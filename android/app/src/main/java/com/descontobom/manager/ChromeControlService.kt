package com.descontobom.manager

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.SystemClock
import android.view.Display
import android.view.accessibility.AccessibilityEvent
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
    suspend fun scrollDown(): Boolean = suspendCancellableCoroutine { cont ->
        val m = resources.displayMetrics
        val x = m.widthPixels / 2f
        val path = Path().apply { moveTo(x, m.heightPixels * 0.75f); lineTo(x, m.heightPixels * 0.30f) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 350)).build()
        val sent = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { if (cont.isActive) cont.resume(true) }
            override fun onCancelled(g: GestureDescription?) { if (cont.isActive) cont.resume(false) }
        }, null)
        if (!sent && cont.isActive) cont.resume(false)
    }
}

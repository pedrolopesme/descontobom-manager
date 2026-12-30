package com.descontobom.manager

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.graphics.Path
import android.os.Bundle
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.SystemClock
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.graphics.Rect
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Serviço de acessibilidade: só observa o Chrome (ver accessibility_service_config.xml) e tira
 * print da tela quando o app pede. Não lê nem guarda o conteúdo das páginas.
 */
class ChromeControlService : AccessibilityService() {
    companion object {
        const val CHROME = "com.android.chrome"
        const val FIREFOX = "org.mozilla.firefox"
        /** Navegador que o Vision Crawler está controlando (definido por [ChromeCapture.capture] a partir das configurações). */
        private val sourceReader = Executors.newSingleThreadExecutor { task -> Thread(task, "vision-source-reader").apply { isDaemon = true } }
        private val sourceReaderBusy = AtomicBoolean(false)
        private val extensionReader = Executors.newSingleThreadExecutor { task -> Thread(task, "extension-status-reader").apply { isDaemon = true } }
        private val extensionReaderBusy = AtomicBoolean(false)
        @Volatile private var extensionConfirmation: String? = null
        @Volatile private var trackingExtensionConfirmation = false
        fun resetExtensionConfirmation() { extensionConfirmation = null; trackingExtensionConfirmation = true }
        fun stopExtensionConfirmation() { trackingExtensionConfirmation = false; extensionConfirmation = null }
        @Volatile var browserPkg = CHROME
        @Volatile var instance: ChromeControlService? = null
        /** Último evento de janela do Chrome (SystemClock.elapsedRealtime), para saber quando a página parou de mudar. */
        @Volatile var lastChromeEvent = 0L

        /** Se o serviço está ligado nos Ajustes de acessibilidade (vale mesmo antes de o Android conectá-lo ao processo). */
        fun isEnabled(ctx: Context): Boolean {
            val flat = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            val me = ComponentName(ctx, ChromeControlService::class.java)
            return flat.split(':').any { ComponentName.unflattenFromString(it) == me }
        }
    }

    override fun onServiceConnected() {
        instance = this
        PipelineState.log("Acessibilidade: serviço conectado")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.packageName == CHROME || event?.packageName == FIREFOX) {
            lastChromeEvent = SystemClock.elapsedRealtime()
            if (trackingExtensionConfirmation) {
                val labels = event.text.map { it.toString() } + listOfNotNull(event.contentDescription?.toString())
                labels.firstOrNull { extensionSubmissionId(it) != null || extensionSubmissionError(it) != null }?.let { extensionConfirmation = it }
            }
        }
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
    /** Diagnóstico: de quem é a janela da frente e o que ela mostra (fora da WebView). */
    fun describeScreen(tag: String) {
        PipelineState.log("Navegador ($tag): janela de ${foregroundPackage()}")
        rootInActiveWindow?.let { dumpTop(it) }
    }

    fun foregroundPackage(): String? = rootInActiveWindow?.packageName?.toString()

    /** Limpa as abas normais do Firefox dedicado ao crawler. */
    suspend fun closeFirefoxTabs(): Boolean {
        if (browserPkg != FIREFOX || foregroundPackage() != FIREFOX) return false
        scrollUp(browserPage = true)
        delay(400)
        var counter: AccessibilityNodeInfo? = null
        fun findCounter(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || counter != null || depth > 60 || node.className?.toString() == "android.webkit.WebView") return
            if (node.viewIdResourceName?.substringAfterLast('/') == "ADDRESSBAR_TABS_COUNTER") { counter = node; return }
            for (i in 0 until node.childCount) findCounter(node.getChild(i), depth + 1)
        }
        findCounter(rootInActiveWindow, 0)
        val tabs = counter ?: run { PipelineState.log("Firefox: seletor de abas não encontrado"); return false }
        val rect = Rect().also { tabs.getBoundsInScreen(it) }
        if (!tabs.performAction(AccessibilityNodeInfo.ACTION_CLICK) && !tapAt(rect.exactCenterX(), rect.exactCenterY())) return false
        delay(500)
        if (foregroundPackage() != FIREFOX) return false
        if (!clickByText("Menu de abas abertas", browserControlsOnly = true) && !clickByText("Tab menu", browserControlsOnly = true)) return false
        delay(400)
        if (!clickByText("Fechar todas as abas", browserControlsOnly = true) && !clickByText("Close all tabs", browserControlsOnly = true)) return false
        delay(400)
        // A confirmação pode não aparecer em todas as versões do Firefox.
        if (clickByText("Fechar abas", browserControlsOnly = true) || clickByText("Close tabs", browserControlsOnly = true)) delay(500)
        PipelineState.log("Firefox: limpeza das abas solicitada")
        return true
    }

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

    /** Desliza para rolar; a captura usa a margem para evitar a galeria do produto. */
    suspend fun scrollDown(browserPage: Boolean = false): Boolean = swipe(down = true, browserPage = browserPage)

    /** Desliza de cima para baixo (rola a página para cima): faz o Chrome mostrar de novo a barra de endereço. */
    suspend fun scrollUp(browserPage: Boolean = false): Boolean = swipe(down = false, browserPage = browserPage)

    private suspend fun swipe(down: Boolean, browserPage: Boolean): Boolean = suspendCancellableCoroutine { cont ->
        val m = resources.displayMetrics
        val x = m.widthPixels * if (browserPage) 0.95f else 0.5f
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

    suspend fun tapAt(x: Float, y: Float): Boolean = tap(x, y)

    /**
     * Escreve [text] no campo que está com o foco: primeiro colando (dispara os eventos de entrada que páginas React como o
     * WhatsApp Web esperam), depois por ACTION_SET_TEXT. Devolve se alguma das duas pegou.
     */
    fun typeIntoFocused(text: String): Boolean {
        val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("descontobom", text))
        if (node.performAction(AccessibilityNodeInfo.ACTION_PASTE)) { PipelineState.log("Navegador: texto colado (${text.length} caracteres)"); return true }
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        PipelineState.log("Navegador: SET_TEXT = $ok (${text.length} caracteres)")
        return ok
    }

    private suspend fun tap(x: Float, y: Float): Boolean = suspendCancellableCoroutine { cont ->
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 60)).build()
        val sent = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { if (cont.isActive) cont.resume(true) }
            override fun onCancelled(g: GestureDescription?) { if (cont.isActive) cont.resume(false) }
        }, null)
        if (!sent && cont.isActive) cont.resume(false)
    }

    /**
     * Toca na tecla Enter do teclado na tela (canto inferior direito da janela do teclado). Só age se o teclado estiver
     * visível: sem ele o toque cairia no conteúdo da página.
     */
    suspend fun tapImeEnter(): Boolean {
        val ime = windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
        if (ime == null) { PipelineState.log("Navegador: teclado não está visível; sem toque no Enter"); return false }
        val b = Rect().also { ime.getBoundsInScreen(it) }
        val x = b.right - b.width() * 0.09f
        val y = b.bottom - b.height() * 0.125f
        PipelineState.log("Navegador: teclado em ${b.toShortString()}; tocando no Enter em (${x.toInt()}, ${y.toInt()})")
        return tap(x, y)
    }

    /**
     * Área da página na tela (sem a barra de status, a barra de endereço e a de navegação), em pixels do print.
     * Vem da view da página (WebView); se o navegador não a expuser, calcula pela base da barra de endereço. Null se não achar nada.
     */
    fun pageRect(): Rect? {
        val root = rootInActiveWindow ?: return null
        var best: Rect? = null
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 30) return
            if (n.className?.toString() == "android.webkit.WebView") {
                val r = Rect().also { n.getBoundsInScreen(it) }
                val cur = best
                if (r.width() > 0 && r.height() > 0 && (cur == null || r.height() > cur.height())) best = r
                return   // não desce na página
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        best?.let { return it }
        val bar = urlBar() ?: return null
        val b = Rect().also { bar.getBoundsInScreen(it) }
        val dm = resources.displayMetrics
        // A barra de endereço é uma pílula dentro da barra de ferramentas: a página começa um pouco abaixo dela.
        val top = b.bottom + (10 * dm.density).toInt()
        return if (top < dm.heightPixels) Rect(0, top, dm.widthPixels, dm.heightPixels) else null
    }

    private fun urlBar(): AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        if (browserPkg != FIREFOX) return root.findAccessibilityNodeInfosByViewId("$CHROME:id/url_bar")?.firstOrNull()
        // Firefox: campo de edição (depois do toque) ou o texto da barra; senão, o primeiro campo editável da tela.
        for (id in listOf("$FIREFOX:id/mozac_browser_toolbar_edit_url_view", "$FIREFOX:id/mozac_browser_toolbar_url_view", "$FIREFOX:id/url_bar_title")) {
            root.findAccessibilityNodeInfosByViewId(id)?.firstOrNull()?.let { return it }
        }
        root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }?.let { return it }
        // O Firefox recente usa IDs sem prefixo de pacote na barra Compose.
        // Retorna o nó de texto, não seu ancestral clicável, para não perder a URL.
        var composeBox: AccessibilityNodeInfo? = null
        fun findComposeBox(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || composeBox != null || depth > 60 || n.className?.toString() == "android.webkit.WebView") return
            if (BrowserAddress.isFirefoxUrlBox(n.viewIdResourceName)) { composeBox = n; return }
            for (i in 0 until n.childCount) findComposeBox(n.getChild(i), depth + 1)
        }
        findComposeBox(root, 0)
        composeBox?.let { return it }
        // A barra do Firefox não tem id (é Compose). Ela fica FORA da WebView da página: procura o campo editável ali
        // (modo de edição) ou o texto clicável com cara de endereço (modo normal). Nunca desce na WebView.
        var editable: AccessibilityNodeInfo? = null
        var urlLike: AccessibilityNodeInfo? = null
        val domain = Regex("""[a-z0-9-]+\.[a-z]{2,}""", RegexOption.IGNORE_CASE)
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || editable != null || depth > 60) return
            if (n.className?.toString() == "android.webkit.WebView") return
            if (n.isEditable) { editable = n; return }
            val label = (n.text ?: n.contentDescription)?.toString().orEmpty()
            if (urlLike == null && label.length < 200 && domain.containsMatchIn(label)) {
                urlLike = n
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        val found = editable ?: urlLike
        if (found == null) dumpTop(root)
        return found
    }

    /** Diagnóstico: loga os primeiros nós com id da janela, para descobrir onde está a barra de endereço. */
    private fun dumpTop(root: AccessibilityNodeInfo) {
        var count = 0
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || count >= 40 || depth > 40) return
            if (n.className?.toString() == "android.webkit.WebView") return
            if (n.viewIdResourceName != null || n.text != null || n.contentDescription != null || n.isEditable) {
                count++
                val r = Rect().also { n.getBoundsInScreen(it) }
                PipelineState.log("Navegador nó: id=${n.viewIdResourceName} classe=${n.className} texto='${(n.text ?: n.contentDescription)?.toString()?.take(40)}' editável=${n.isEditable} clicável=${n.isClickable} em ${r.toShortString()}")
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
    }

    /**
     * Endereço final da aba atual. Com a barra fora de foco o Chrome mostra só o domínio; ao tocar nela
     * ela passa a mostrar a URL completa. Chamar depois dos prints (deixa a barra em edição).
     */
    suspend fun readUrl(waitMs: Long = 700): String? {
        val bar = urlBar() ?: run { PipelineState.log("Chrome: barra de endereço (url_bar) não encontrada"); return null }
        PipelineState.log("Chrome: barra antes do toque: texto='${bar.text?.toString()?.take(80)}', mostrandoDica=${bar.isShowingHintText}, editável=${bar.isEditable}")
        activate(bar)
        var text = ""
        for (attempt in 1..3) {
            delay(waitMs)
            val node = urlBar()
            val shown = node?.text?.toString()?.trim().orEmpty()
            PipelineState.log("Chrome: barra (tentativa $attempt) = '${shown.take(120)}', dica=${node?.isShowingHintText}")
            if (node?.isShowingHintText != true && BrowserAddress.normalize(shown) != null) { text = shown; break }
        }
        val result = BrowserAddress.normalize(text)
        // A barra pode estar em edição com o teclado aberto; feche-a antes de capturar a página.
        if (rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.isEditable == true) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            delay(300)
        }
        return result
    }

    /**
     * Toca no elemento da página cujo texto contém [needle] (botão ou link), subindo até o ancestral clicável; se a ação de
     * clique não pegar, toca no centro dele. Devolve se conseguiu tocar.
     */
    suspend fun clickByText(needle: String, browserControlsOnly: Boolean = false): Boolean {
        val root = rootInActiveWindow ?: return false
        var target: AccessibilityNodeInfo? = null
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || target != null || depth > 90 || (browserControlsOnly && n.className?.toString() == "android.webkit.WebView")) return
            val label = (n.text ?: n.contentDescription)?.toString().orEmpty()
            if (label.length < 80 && label.contains(needle, ignoreCase = true)) {
                var c: AccessibilityNodeInfo? = n
                var hops = 0
                while (c != null && !c.isClickable && hops < 6) { c = c.parent; hops++ }
                target = c ?: n
                return
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        val t = target ?: run { PipelineState.log("Navegador: '$needle' não encontrado na tela"); return false }
        if (t.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
        val r = Rect().also { t.getBoundsInScreen(it) }
        return !r.isEmpty && tap(r.exactCenterX(), r.exactCenterY())
    }

    /** Aciona a última ocorrência exata: no menu do Firefox o resumo e a extensão têm o mesmo nome. */
    suspend fun clickLastExactText(label: String): Boolean {
        var target: AccessibilityNodeInfo? = null
        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 70 || node.className?.toString() == "android.webkit.WebView") return
            if (node.text?.toString()?.trim() == label) target = node
            for (i in 0 until node.childCount) walk(node.getChild(i), depth + 1)
        }
        walk(rootInActiveWindow, 0)
        var node = target ?: return false
        while (!node.isClickable && node.parent != null) node = node.parent
        if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
        val rect = Rect().also { node.getBoundsInScreen(it) }
        return !rect.isEmpty && tapAt(rect.exactCenterX(), rect.exactCenterY())
    }

    /** Primeira linha de sugestão da barra cujo texto começa com [prefix] (ou o ancestral clicável dela). */
    private fun findSuggestion(prefix: String): AccessibilityNodeInfo? {
        var found: AccessibilityNodeInfo? = null
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || found != null || depth > 60) return
            val label = (n.text ?: n.contentDescription)?.toString().orEmpty()
            if (!n.isEditable && label.startsWith(prefix, ignoreCase = true)) {
                var c: AccessibilityNodeInfo? = n
                var hops = 0
                while (c != null && !c.isClickable && hops < 5) { c = c.parent; hops++ }
                PipelineState.log("Chrome: sugestão '${label.take(50)}' id=${n.viewIdResourceName} clicável=${c != null && c.isClickable}")
                found = if (c != null && c.isClickable) c else n
                return
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(rootInActiveWindow, 0)
        return found
    }

    /**
     * Digita [text] na barra e TOCA na sugestão correspondente (o Enter faria o Chrome buscar no Google
     * quando o texto começa com view-source:). Devolve se tocou.
     */
    /** Ativa a barra: clique de acessibilidade quando o nó aceita; senão (Firefox/Compose, nó não clicável) um toque no centro dele. */
    private suspend fun activate(bar: AccessibilityNodeInfo) {
        if (bar.isEditable || bar.isClickable) { if (bar.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return }
        val r = Rect().also { bar.getBoundsInScreen(it) }
        if (!r.isEmpty) {
            val ok = tap(r.exactCenterX(), r.exactCenterY())
            PipelineState.log("Navegador: toque na barra em (${r.centerX()}, ${r.centerY()}) = $ok")
        }
    }

    suspend fun openViaSuggestion(text: String, waitMs: Long, enter: Boolean = false): Boolean {
        val bar = urlBar() ?: run { PipelineState.log("Chrome: barra de endereço não encontrada"); return false }
        activate(bar)
        delay(waitMs)
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        var node: AccessibilityNodeInfo = urlBar() ?: return false
        // Digita e CONFERE o que ficou na barra: no Firefox o campo às vezes volta ao endereço da página (ou ainda não existe) e o texto se perde.
        for (attempt in 1..3) {
            node = urlBar() ?: return false
            node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            val set = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            delay(350)
            val shown = (urlBar()?.text ?: "").toString()
            PipelineState.log("Navegador: barra (tentativa $attempt) digitou=$set, mostra='${shown.take(70)}'")
            if (shown.startsWith(text.take(25), ignoreCase = true)) break
            urlBar()?.let { activate(it) }
            delay(waitMs)
        }
        if (browserPkg == FIREFOX && !(urlBar()?.text ?: "").toString().startsWith(text.take(25), ignoreCase = true)) {
            rootInActiveWindow?.let { dumpTop(it) }
        }
        if (enter && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            delay(400)
            val target = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: urlBar() ?: node
            val ok = target.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
            PipelineState.log("Navegador: Enter = $ok")
            if (ok) return true
            delay(300)
            if (tapImeEnter()) return true
        }
        PipelineState.log("Chrome: procurando a sugestão")
        var row: AccessibilityNodeInfo? = null
        for (attempt in 1..4) {
            delay(waitMs)
            row = findSuggestion(text.substringBefore(':') + ":")
            if (row != null) break
        }
        if (row == null) { PipelineState.log("Chrome: a sugestão não apareceu"); return false }
        val clicked = row.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        PipelineState.log("Chrome: toque na sugestão = $clicked")
        return clicked
    }

    /** Leitura limitada do fonte fora da coroutine: um nó de acessibilidade pode bloquear por tempo indeterminado. */
    suspend fun collectSourceText(maxChars: Int = 80_000, maxNodes: Int = 30_000, maxMillis: Long = 35_000): String? =
        suspendCancellableCoroutine { cont ->
            if (!sourceReaderBusy.compareAndSet(false, true)) {
                cont.resume(null)
                return@suspendCancellableCoroutine
            }
            sourceReader.execute {
                try {
                    val out = StringBuilder()
                    val deadline = SystemClock.elapsedRealtime() + maxMillis
                    var visited = 0
                    var checkedAt = 0
                    var imageFound = false
                    fun walk(node: AccessibilityNodeInfo?, depth: Int) {
                        if (node == null || !cont.isActive || imageFound || out.length >= maxChars || visited >= maxNodes || depth > 80 || SystemClock.elapsedRealtime() >= deadline) return
                        visited++
                        if (node.childCount == 0) {
                            node.text?.let { text -> out.append(text, 0, minOf(text.length, maxChars - out.length)) }
                            if (out.length - checkedAt >= 1024) {
                                checkedAt = out.length
                                imageFound = ChromeCapture.parseMeta(out.toString())["og:image"] != null
                            }
                        } else {
                            for (i in 0 until node.childCount) {
                                if (!cont.isActive || imageFound || out.length >= maxChars || visited >= maxNodes || SystemClock.elapsedRealtime() >= deadline) break
                                walk(node.getChild(i), depth + 1)
                            }
                        }
                    }
                    walk(rootInActiveWindow, 0)
                    if (cont.isActive) cont.resume(out.toString())
                } catch (e: Exception) {
                    if (cont.isActive) cont.resume(null)
                } finally {
                    sourceReaderBusy.set(false)
                }
            }
        }

    /** A busca nativa por texto do Gecko pode não retornar nós de páginas de extensão. */
    suspend fun extensionSubmissionText(): String? = suspendCancellableCoroutine { cont ->
        extensionConfirmation?.let { cont.resume(it); return@suspendCancellableCoroutine }
        if (!extensionReaderBusy.compareAndSet(false, true)) { cont.resume(null); return@suspendCancellableCoroutine }
        extensionReader.execute {
            try {
                var found: String? = null
                var visited = 0
                val deadline = SystemClock.elapsedRealtime() + 1500
                fun walk(node: AccessibilityNodeInfo?, depth: Int) {
                    if (node == null || found != null || !cont.isActive || depth > 60 || ++visited > 1000 || SystemClock.elapsedRealtime() >= deadline) return
                    for (value in listOf(node.text, node.contentDescription)) {
                        val text = value?.toString().orEmpty()
                        if (extensionSubmissionId(text) != null || extensionSubmissionError(text) != null) { found = text; return }
                    }
                    for (i in 0 until node.childCount) {
                        if (found != null || !cont.isActive || visited >= 1000 || SystemClock.elapsedRealtime() >= deadline) break
                        walk(node.getChild(i), depth + 1)
                    }
                }
                walk(ChromeControlService.instance?.rootInActiveWindow, 0)
                if (cont.isActive) cont.resume(found ?: extensionConfirmation)
            } catch (_: Exception) {
                if (cont.isActive) cont.resume(extensionConfirmation)
            } finally { extensionReaderBusy.set(false) }
        }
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

/** Aceita apenas a confirmação da ação, não itens antigos do histórico do popup. */
internal fun extensionSubmissionId(text: String): Long? {
    if (!text.contains("Oferta enviada", ignoreCase = true) && !text.contains("já estava na fila", ignoreCase = true)) return null
    return Regex("Envio #(\\d+)", RegexOption.IGNORE_CASE).find(text)?.groupValues?.get(1)?.toLongOrNull()
}

/** Reconhece falhas explícitas do envio atual, sem confundir o histórico de envios. */
internal fun extensionSubmissionError(text: String): String? {
    if (!text.contains("Oferta não enviada", ignoreCase = true)) return null
    return text.trim().take(500)
}

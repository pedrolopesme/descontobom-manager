package com.descontobom.manager

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Sessão visível de monitoramento e execução, iniciada pelo usuário ao abrir a Spider. */
class PipelineService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    @Volatile private var job: Job? = null
    private var monitor: Job? = null
    private var startupCleanup: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    @Volatile private var connection = "Conectando ao Manager…"

    override fun onCreate() {
        super.onCreate()
        SpiderLogs.start(applicationContext)
        // Sobras de uma execução encerrada pelo Android; nenhuma coleta iniciou neste processo ainda.
        startupCleanup = scope.launch(Dispatchers.IO) {
            val result = CaptureCleanup.clean(java.io.File(filesDir, "captures"))
            if (result.files > 0) PipelineState.log("Limpeza inicial: ${result.files} capturas removidas (${result.bytes / 1024} KB)")
        }
    }
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
            startForeground(1, notification(connection), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(1, notification(connection))
        startMonitor()
        when (intent?.action) {
            ACTION_STOP -> stopPipeline()
            ACTION_MONITOR -> Unit
            null -> if (intent != null) startPipeline(intent)
            else -> startPipeline(intent)
        }
        return START_STICKY
    }

    private fun refreshNotification() {
        val text = if (job?.isActive == true) "Crawlers em execução" else connection
        getSystemService(NotificationManager::class.java).notify(1, notification(text))
    }

    @Synchronized private fun startMonitor() {
        if (monitor?.isActive == true) return
        monitor = scope.launch {
            var previousError: String? = null
            var lastSync = 0L
            while (true) {
                if (SpiderClient.key(applicationContext).isBlank()) {
                    connection = "Configure a chave da Spider"
                } else {
                    val running = job?.isActive == true || PipelineState.state.value.running
                    val result = SpiderClient.pollControl(applicationContext, running) { action, sources ->
                        when (action) {
                            "start" -> { startPipeline(Intent(applicationContext, PipelineService::class.java).apply { if (sources != null) putStringArrayListExtra("schedule_sources", ArrayList(sources)) }); true }
                            "stop" -> { stopPipeline(); true }
                            else -> false
                        }
                    }
                    val error = result.exceptionOrNull()?.message
                    if (error != previousError) {
                        if (error != null) PipelineState.log("Spider: conexão com Manager falhou: $error")
                        else if (previousError != null) PipelineState.log("Spider: conexão com Manager restabelecida")
                        previousError = error
                    }
                    connection = if (error == null) "Conectada · aguardando agendamento" else "Sem conexão com o Manager · tentando novamente"
                    if (error == null && job?.isActive != true && !PipelineState.state.value.running) {
                        try {
                            val item = TelegramQueue.claim(applicationContext)
                            if (item != null) {
                                PipelineState.log("Telegram: processando link da fila: ${item.url.take(150)}")
                                startPipeline(Intent(applicationContext, PipelineService::class.java).putExtra(EXTRA_URL,item.url).putExtra("telegram_id",item.id).putExtra("telegram_token",item.token).putExtra("queue_chat_id",item.chatId))
                            }
                        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                          catch (e: Exception) { PipelineState.log("Telegram: fila indisponível: ${e.message}") }
                    }
                    if (!running && System.currentTimeMillis() - lastSync >= 5 * 60_000L) {
                        lastSync = System.currentTimeMillis()
                        SpiderClient.sync(applicationContext).onFailure { PipelineState.log("Spider: ${it.message}") }
                    }
                }
                refreshNotification()
                delay(15_000L)
            }
        }
    }

    @Synchronized private fun stopPipeline() { job?.cancel() }

    @Synchronized private fun startPipeline(intent: Intent) {
        if (job?.isCompleted == false) return
        // LAZY garante que o job esteja registrado antes de executar e receber outro comando.
        val next = scope.launch(start = CoroutineStart.LAZY) {
            try {
                startupCleanup?.join()
                wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "descontobom:pipeline").apply { acquire(60 * 60 * 1000L) }
                if (intent?.getBooleanExtra(EXTRA_WHATSAPP_TEST, false) == true) {
                    PipelineState.state.update { it.copy(running = true, stage = "Teste do WhatsApp", progress = null) }
                    try { WhatsAppTest.run(applicationContext) }
                    finally { PipelineState.state.update { it.copy(running = false, stage = "Parado") } }
                    return@launch
                }
                val authorization = SpiderClient.sync(applicationContext)
                if (authorization.isFailure) {
                    val message = authorization.exceptionOrNull()?.message ?: "Não foi possível autorizar a Spider."
                    PipelineState.log("Spider: $message")
                    PipelineState.state.update { it.copy(running = false, stage = message) }
                } else if (intent.getStringExtra("queue_chat_id") == "__coupon_input__") {
                    val item = TelegramQueue.Item(intent.getLongExtra("telegram_id",0), intent.getStringExtra(EXTRA_URL).orEmpty(), intent.getStringExtra("telegram_token").orEmpty(), "__coupon_input__")
                    PipelineState.state.update { it.copy(running = true, stage = "Interpretando cupom") }
                    try {
                        val message = TelegramQueue.input(applicationContext,item)
                        val settings = AppSettings.load(applicationContext)
                        val prompt = """Extraia de UMA mensagem de cupom do Mercado Livre um objeto JSON com campos code, url, title, discount, minimum, maximum, expiration, conditions. Use apenas valores presentes no texto, sem inventar. O campo url deve ser o link HTTPS literal da lista de produtos na mensagem (sem alterar ou expandir); não use links explicitamente identificados como destino do cupom ou link da loja. code deve ser o código literal do cupom. Se houver vários cupons ou links de lista sem associação inequívoca, devolva code e url vazios. Campos desconhecidos devem ser strings vazias. Não inclua publicidade de afiliado em title ou conditions. Mensagem:
$message"""
                        val result = Llm.complete(applicationContext,settings.visionModel,prompt,true,1000,"interpretação de cupom")
                        val raw = result.text ?: error(result.error ?: "A IA não retornou dados")
                        val start=raw.indexOf('{'); val end=raw.lastIndexOf('}')
                        if(start<0 || end<=start) error("A IA não retornou JSON válido")
                        val parsed=org.json.JSONObject(raw.substring(start,end+1))
                        val queued = TelegramQueue.submitInput(applicationContext,item,parsed)
                        PipelineState.log(if (queued) "Cupom interpretado; lista encaminhada para coleta" else "Cupom já ativo ou em revisão; envio ignorado")
                    } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                      catch (e: Exception) {
                        PipelineState.log("Cupom: falha ao interpretar: ${e.message}")
                        runCatching { TelegramQueue.finish(applicationContext,item,false,e.message ?: "Falha ao interpretar cupom",null) }
                    } finally { PipelineState.state.update { it.copy(running = false, stage = "Parado") } }
                } else if (intent.getStringExtra("queue_chat_id")?.startsWith("__coupon_list__:") == true) {
                    val item = TelegramQueue.Item(intent.getLongExtra("telegram_id",0), intent.getStringExtra(EXTRA_URL).orEmpty(), intent.getStringExtra("telegram_token").orEmpty(), intent.getStringExtra("queue_chat_id").orEmpty())
                    PipelineState.state.update { it.copy(running = true, stage = "Lendo lista do cupom") }
                    try {
                        val urls = com.descontobom.manager.crawlers.MercadoLivreCouponListing.collect(applicationContext,item.url,10)
                        TelegramQueue.discovered(applicationContext,item,urls)
                        PipelineState.log("Cupom: ${urls.size} produtos enviados para publicação")
                    } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                      catch (e: Exception) {
                        PipelineState.log("Cupom: falha ao ler lista: ${e.message}")
                        runCatching { TelegramQueue.finish(applicationContext,item,false,e.message ?: "Falha na lista",null) }
                    } finally { PipelineState.state.update { it.copy(running = false, stage = "Parado") } }
                } else coroutineScope {
                    val pipeline = launch {
                        Pipeline(applicationContext).run(
                            singleUrl = intent.getStringExtra(EXTRA_URL)?.takeIf { it.isNotBlank() },
                            limit = intent.getIntExtra(EXTRA_LIMIT, 0).takeIf { it > 0 },
                            selectedSources = intent.getStringArrayListExtra("schedule_sources")?.toSet(),
                            couponProduct = intent.getStringExtra("queue_chat_id")?.startsWith("__coupon_product__:") == true,
                        )
                    }
                    val sync = launch {
                        while (pipeline.isActive) {
                            delay(15_000L)
                            val previous = LocalConfig.load(applicationContext)
                            val check = SpiderClient.sync(applicationContext)
                            if (check.isFailure) {
                                PipelineState.log("Spider: ${check.exceptionOrNull()?.message}; execução interrompida.")
                                pipeline.cancel()
                                break
                            }
                            val current = LocalConfig.load(applicationContext)
                            if (previous.stores != current.stores) PipelineState.log("Spider: configurações de lojas atualizadas do Manager.")
                        }
                    }
                    pipeline.join()
                    sync.cancel()
                    val telegramId = intent.getLongExtra("telegram_id", 0)
                    val telegramToken = intent.getStringExtra("telegram_token").orEmpty()
                    if (telegramId > 0 && telegramToken.isNotBlank() && pipeline.isCompleted && !pipeline.isCancelled) {
                        val result = PipelineState.state.value.items.lastOrNull()
                        val success = result?.status == ItemStatus.Done
                        val item = TelegramQueue.Item(telegramId, intent.getStringExtra(EXTRA_URL).orEmpty(), telegramToken)
                        try {
                            if (result?.status == ItemStatus.Queued && result.extensionQueueId != null) {
                                TelegramQueue.handoff(applicationContext, item, result.extensionQueueId)
                                PipelineState.log("Telegram: item enviado ao Manager (#${result.extensionQueueId})")
                            } else {
                                TelegramQueue.finish(applicationContext, item, success, result?.detail ?: "Produto não foi publicado", result?.siteUrl)
                                PipelineState.log("Telegram: item ${if (success) "publicado" else "falhou"}")
                            }
                        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                          catch (e: Exception) { PipelineState.log("Telegram: não foi possível confirmar o item: ${e.message}") }
                    }
                }
            } finally {
                wakeLock?.takeIf { it.isHeld }?.release()
                wakeLock = null
                // O monitor continua ativo mesmo se o navegador permanecer em primeiro plano.
                getSystemService(NotificationManager::class.java).notify(1, notification(connection))
            }
        }
        job = next
        next.start()
        refreshNotification()
    }

    override fun onDestroy() {
        scope.cancel()
        wakeLock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    private fun createChannel() {
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Spider conectada", NotificationManager.IMPORTANCE_LOW))
    }
    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("DescontoBom Spider").setContentText(text).setContentIntent(open).setOngoing(true).build()
    }
    companion object {
        const val ACTION_MONITOR = "com.descontobom.manager.MONITOR"
        const val ACTION_STOP = "com.descontobom.manager.STOP"
        const val EXTRA_URL = "url"
        const val EXTRA_LIMIT = "limit"
        const val EXTRA_WHATSAPP_TEST = "whatsapp_test"
        private const val CHANNEL = "pipeline"
    }
}

package com.descontobom.manager

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/** Mantém o pipeline vivo com a tela apagada (serviço em primeiro plano + wake lock). */
class PipelineService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var job: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onCreate() { super.onCreate(); SpiderLogs.start(applicationContext) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            job?.cancel()
            return START_NOT_STICKY
        }
        if (job?.isActive == true) return START_NOT_STICKY

        createChannel()
        startForeground(1, notification("Rodando…"), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "descontobom:pipeline").apply { acquire(60 * 60 * 1000L) }

        job = scope.launch {
            try {
                val authorization = SpiderClient.sync(applicationContext)
                if (authorization.isFailure) {
                    val message = authorization.exceptionOrNull()?.message ?: "Não foi possível autorizar a Spider."
                    PipelineState.log("Spider: $message")
                    PipelineState.state.update { it.copy(running = false, stage = message) }
                } else coroutineScope {
                    val pipeline = launch {
                        Pipeline(applicationContext).run(
                            singleUrl = intent?.getStringExtra(EXTRA_URL)?.takeIf { it.isNotBlank() },
                            limit = intent?.getIntExtra(EXTRA_LIMIT, 0)?.takeIf { it > 0 },
                        )
                    }
                    val monitor = launch {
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
                    val control = launch {
                        while (pipeline.isActive) {
                            delay(15_000L)
                            var stopRequested = false
                            SpiderClient.pollControl(applicationContext, true) { action ->
                                when (action) {
                                    "stop" -> { stopRequested = true; true }
                                    "start" -> true // Já está em execução.
                                    else -> false
                                }
                            }
                            if (stopRequested) {
                                PipelineState.log("Spider: parada solicitada pelo Manager.")
                                pipeline.cancel()
                                break
                            }
                        }
                    }
                    pipeline.join()
                    control.cancel()
                    monitor.cancel()
                }
            } finally {
                withContext(NonCancellable) {
                    SpiderClient.pollControl(applicationContext, false) { false }
                }
                wakeLock?.takeIf { it.isHeld }?.release()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        wakeLock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    private fun createChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Execução", NotificationManager.IMPORTANCE_LOW))
    }

    private fun notification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("DescontoBom Spider")
            .setContentText(text)
            .setOngoing(true)
            .build()

    companion object {
        const val ACTION_STOP = "com.descontobom.manager.STOP"
        const val EXTRA_URL = "url"
        const val EXTRA_LIMIT = "limit"
        private const val CHANNEL = "pipeline"
    }
}

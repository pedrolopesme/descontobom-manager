package com.descontobom.manager

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalWindowInfo
import java.time.format.TextStyle
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import coil.compose.AsyncImage
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.delay


class MainActivity : ComponentActivity() {
    private var pendingStart: Intent? = null
    private var accessibilityOk by mutableStateOf(true)
    private var accessibilityAsked by mutableStateOf(false)

    private val notificationPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            // Com ou sem permissão o serviço roda; sem ela só não aparece a notificação.
            pendingStart?.let { ContextCompat.startForegroundService(this, it) }
            pendingStart = null
        }

    /** A cada vez que o app abre ou volta para a frente (inclusive vindo dos Ajustes), confere a acessibilidade. */
    override fun onResume() {
        super.onResume()
        accessibilityOk = ChromeControlService.isEnabled(this)
        accessibilityAsked = false
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        SpiderLogs.start(applicationContext)
        ContextCompat.startForegroundService(this, Intent(this, PipelineService::class.java).setAction(PipelineService.ACTION_MONITOR))
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        enableEdgeToEdge()
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    if (SpiderClient.key(this@MainActivity).isNotBlank()) {
                        val result = SpiderClient.sync(this@MainActivity)
                        result.onFailure { PipelineState.log("Spider: ${it.message}") }
                    }
                    delay(5 * 60 * 1000L)
                }
            }
        }
        setContent {
            ManagerTheme {
                if (!accessibilityOk && !accessibilityAsked) AlertDialog(
                    onDismissRequest = { accessibilityAsked = true },
                    title = { Text("Ativar a acessibilidade") },
                    text = {
                        Text(
                            "O Vision Crawler usa o serviço de acessibilidade do DescontoBom Spider para abrir o Chrome, " +
                                "tirar os prints e ler o código-fonte das lojas que bloqueiam a leitura automática.\n\n" +
                                "Em Ajustes > Acessibilidade > Apps instalados, ligue o \"DescontoBom Spider\". " +
                                "Se o Android disser \"Configuração restrita\", abra Ajustes > Apps > DescontoBom Spider, " +
                                "toque nos três pontos e escolha \"Permitir configurações restritas\"."
                        )
                    },
                    confirmButton = {
                        TextButton(onClick = {
                            accessibilityAsked = true
                            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                        }) { Text("Abrir ajustes") }
                    },
                    dismissButton = { TextButton(onClick = { accessibilityAsked = true }) { Text("Agora não") } },
                )
                var showSettings by rememberSaveable { mutableStateOf(false) }
                if (showSettings) SettingsScreen(onClose = { showSettings = false })
                else HomeScreen(
                    onOpenSettings = { showSettings = true },
                    onRunAll = { launch() },
                    onRunOne = { launch(limit = 1) },
                    onRunUrl = { launch(url = it) },
                    onRunWhatsApp = { launch(whatsappTest = true) },
                    onStop = { stop() },
                )
            }
        }
    }

    private fun launch(url: String? = null, limit: Int? = null, whatsappTest: Boolean = false) {
        val intent = Intent(this, PipelineService::class.java).apply {
            if (url != null) putExtra(PipelineService.EXTRA_URL, url)
            if (limit != null) putExtra(PipelineService.EXTRA_LIMIT, limit)
            if (whatsappTest) putExtra(PipelineService.EXTRA_WHATSAPP_TEST, true)
        }
        if (Build.VERSION.SDK_INT >= 33) {
            pendingStart = intent
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            ContextCompat.startForegroundService(this, intent)
        }
    }

    private fun stop() {
        startService(Intent(this, PipelineService::class.java).setAction(PipelineService.ACTION_STOP))
    }
}

@Composable
private fun ManagerTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val scheme = if (dark) darkColorScheme(
        primary = Color(0xFFD3BBFF), onPrimary = Color(0xFF38106E),
        primaryContainer = Color(0xFF512B87), onPrimaryContainer = Color(0xFFEEDFFF),
        secondary = Color(0xFFFFB3CE), tertiary = Color(0xFFBDE6AA),
    ) else lightColorScheme(
        primary = Color(0xFF7133D8), onPrimary = Color.White,
        primaryContainer = Color(0xFFF0E7FF), onPrimaryContainer = Color(0xFF30115F),
        secondary = Color(0xFFB71B59), tertiary = Color(0xFF426B32),
        background = Color(0xFFFAF8FD), surface = Color(0xFFFAF8FD),
    )
    MaterialTheme(colorScheme = scheme, content = content)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HomeScreen(
    onOpenSettings: () -> Unit,
    onRunAll: () -> Unit,
    onRunOne: () -> Unit,
    onRunUrl: (String) -> Unit,
    onRunWhatsApp: () -> Unit,
    onStop: () -> Unit,
) {
    val state by PipelineState.state.collectAsStateWithLifecycle()
    var url by rememberSaveable { mutableStateOf("") }
    val context = LocalContext.current
    var selectedTab by rememberSaveable { mutableIntStateOf(0) }

    // Limpa o campo quando a execução termina.
    var wasRunning by remember { mutableStateOf(state.running) }
    LaunchedEffect(state.running) {
        if (wasRunning && !state.running) url = ""
        wasRunning = state.running
    }

    // Ao abrir (ou voltar para) o app com um link de loja na área de transferência, pergunta se quer importar.
    val clipboard = LocalClipboardManager.current
    val focused = LocalWindowInfo.current.isWindowFocused
    var clipUrl by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(focused) {
        if (!focused || state.running) return@LaunchedEffect
        // O Android pode recusar clipes grandes demais; isso não deve impedir a abertura do app.
        val text = try { clipboard.getText()?.text?.trim().orEmpty() } catch (e: Exception) {
            PipelineState.log("Área de transferência indisponível: ${e.javaClass.simpleName}")
            ""
        }
        val prefs = context.getSharedPreferences("manager_ui", android.content.Context.MODE_PRIVATE)
        val looksLikeStore = text.startsWith("http") && !text.contains(' ') && !text.contains('\n') &&
            LocalConfig.load(context).storeFor(UrlUtils.host(text)) != null
        if (looksLikeStore && prefs.getString("lastClipAsked", "") != text) {
            prefs.edit().putString("lastClipAsked", text).apply()
            clipUrl = text
        }
    }
    clipUrl?.let { link ->
        AlertDialog(
            onDismissRequest = { clipUrl = null },
            title = { Text("Importar este link?") },
            text = { Text("Você copiou um link de produto:\n${link.removePrefix("https://").take(90)}") },
            confirmButton = { TextButton(onClick = { clipUrl = null; url = link; selectedTab = 1; onRunUrl(link) }) { Text("Importar") } },
            dismissButton = { TextButton(onClick = { clipUrl = null }) { Text("Agora não") } },
        )
    }
    val daily = remember(state.published, state.running) { DailyStats.last(context) }

    Scaffold(
        topBar = {
            Column {
                CenterAlignedTopAppBar(
                    title = { Text("DescontoBom Spider", style = MaterialTheme.typography.titleLarge) },
                    actions = {
                        IconButton(onClick = onOpenSettings, enabled = !state.running) {
                            Icon(Icons.Filled.Settings, contentDescription = "Configurações")
                        }
                    },
                )
                TabRow(selectedTabIndex = selectedTab.coerceIn(0, 1), containerColor = MaterialTheme.colorScheme.surface) {
                    listOf("Crawlers", "Manual").forEachIndexed { index, label ->
                        Tab(selected = selectedTab == index, onClick = { selectedTab = index }, text = { Text(label, maxLines = 1) })
                    }
                }
            }
        },
    ) { padding ->
        run {
            val controls: @Composable () -> Unit = {
                MemoryCard()
                if (selectedTab == 0) StatusCard(state, daily)
                if (selectedTab == 0) {
                    Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text("Crawlers", style = MaterialTheme.typography.titleLarge)
                            Text("Busque e publique ofertas automaticamente nas fontes e lojas configuradas.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Button(onClick = onRunAll, enabled = !state.running, modifier = Modifier.fillMaxWidth()) {
                                Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.size(8.dp)); Text("Executar todos os crawlers")
                            }
                            FilledTonalButton(onClick = onRunOne, enabled = !state.running, modifier = Modifier.fillMaxWidth()) { Text("Publicar uma oferta automática") }
                            if (state.running) OutlinedButton(onClick = onStop, modifier = Modifier.fillMaxWidth()) {
                                Icon(Icons.Filled.Close, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.size(6.dp)); Text("Parar execução")
                            }
                        }
                    }
                } else {
                    Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text("Publicar por link", style = MaterialTheme.typography.titleLarge)
                            Text("Cole o endereço de um produto para buscar os dados e publicar a oferta no site.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            OutlinedTextField(value = url, onValueChange = { url = it }, label = { Text("Link do produto") },
                                singleLine = true, enabled = !state.running, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
                            Button(onClick = { onRunUrl(url.trim()) }, enabled = !state.running && url.isNotBlank(), modifier = Modifier.fillMaxWidth()) { Text("Publicar oferta") }
                            FilledTonalButton(onClick = onRunWhatsApp, enabled = !state.running, modifier = Modifier.fillMaxWidth()) { Text("Teste: enviar oferta no WhatsApp (grupo DescontoBomTeste)") }
                            if (state.running) OutlinedButton(onClick = onStop, modifier = Modifier.fillMaxWidth()) { Text("Parar execução") }
                        }
                    }
                }
            }
            if (isWideScreen()) {
                Row(Modifier.fillMaxSize().padding(padding).padding(20.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                    Column(Modifier.weight(0.42f).fillMaxHeight().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) { controls() }
                    ActivityCard(state, onRetry = onRunUrl, modifier = Modifier.weight(0.58f).fillMaxHeight())
                }
            } else {
                Column(Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    controls()
                    ActivityCard(state, onRetry = onRunUrl, modifier = Modifier.height(420.dp))
                }
            }
        }
    }
}

@Composable
private fun MemoryCard() {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var snapshot by remember { mutableStateOf<MemorySnapshot?>(null) }
    LaunchedEffect(context, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                snapshot = withContext(Dispatchers.IO) { runCatching { MemoryMonitor.read(context) }.getOrNull() }
                delay(10_000)
            }
        }
    }
    fun mb(bytes: Long) = "${bytes / 1024 / 1024} MB"
    Card(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Memória", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(
                    snapshot?.let { "${mb(it.availableBytes)} livres" } ?: "Atualizando…",
                    style = MaterialTheme.typography.labelLarge,
                    color = if (snapshot?.lowMemory == true) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                    maxLines = 1,
                )
            }
            snapshot?.let { memory ->
                LinearProgressIndicator(
                    progress = { (memory.availableBytes.toFloat() / memory.totalBytes.coerceAtLeast(1L)).coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(50)),
                    color = if (memory.lowMemory) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                    trackColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f),
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Spider  ${mb(memory.spiderBytes)}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                    Text("Firefox  ${memory.firefoxBytes?.let(::mb) ?: "—"}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                }
                if (memory.firefoxBytes == null) Text("Firefox: leitura indisponível no Android", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun StatusCard(state: RunState, daily: List<DayCount>) {
    Card(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(state.stage, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
            val p = state.progress
            if (state.running && p != null) LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth())
            else if (state.running) LinearProgressIndicator(Modifier.fillMaxWidth())
            else Spacer(Modifier.height(4.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Stat("Ofertas", state.promotions)
                Stat("Produtos", state.products)
                Stat("Publicados", state.published)
                Stat("Falhas", state.failed)
            }
            DailyChart(daily)
        }
    }
}

@Composable
private fun Stat(label: String, value: Int) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value.toString(), style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onPrimaryContainer)
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
    }
}

@Composable
private fun ActivityCard(state: RunState, onRetry: (String) -> Unit, modifier: Modifier = Modifier) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    Card(modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
        Column(Modifier.fillMaxSize()) {
            TabRow(selectedTabIndex = tab, containerColor = androidx.compose.ui.graphics.Color.Transparent) {
                Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text("Produtos (${state.items.size})") })
                Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text("Log") })
            }
            if (tab == 0) ProductList(state.items, state.running, onRetry) else LogPane(state.log)
        }
    }
}

@Composable
private fun ProductList(items: List<ItemState>, running: Boolean, onRetry: (String) -> Unit) {
    if (items.isEmpty()) {
        Text("Nenhum produto ainda. Toque em Start ou publique um link.", style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
        return
    }
    LazyColumn(
        Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        items(items.asReversed(), key = { it.key }) { ProductRow(it, running, onRetry) }
    }
}

private val brl = java.text.NumberFormat.getCurrencyInstance(java.util.Locale("pt", "BR"))

@Composable
private fun ProductRow(item: ItemState, running: Boolean, onRetry: (String) -> Unit) {
    val failed = item.status == ItemStatus.Failed
    val done = item.status == ItemStatus.Done
    val barColor = when { failed -> MaterialTheme.colorScheme.error; done -> MaterialTheme.colorScheme.tertiary; else -> MaterialTheme.colorScheme.primary }
    val animated by androidx.compose.animation.core.animateFloatAsState(item.status.progress, label = "progress")
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Row(Modifier.padding(10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(64.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceVariant),
                contentAlignment = Alignment.Center,
            ) {
                if (item.picture != null) AsyncImage(
                    model = item.picture, contentDescription = item.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize(),
                ) else Text(item.store.take(1), style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(item.name.ifBlank { "Lendo…" }, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(item.store, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    item.price?.let { Text(brl.format(it), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary) }
                    if (item.price != null && item.fullPrice != null && item.fullPrice > item.price) {
                        Text(brl.format(item.fullPrice), style = MaterialTheme.typography.labelSmall,
                            textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                LinearProgressIndicator(progress = { animated }, modifier = Modifier.fillMaxWidth(), color = barColor)
                if (done && item.siteUrl != null) {
                    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
                    FilledTonalButton(onClick = { uriHandler.openUri(item.siteUrl) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 0.dp)) {
                        Text("Abrir no Descontobom", style = MaterialTheme.typography.labelMedium)
                    }
                }
                Text(
                    if (failed && item.detail.isNotBlank()) "Falhou: ${item.detail}" else item.status.label + if (done) " ✓" else if (!failed) "…" else "",
                    style = MaterialTheme.typography.labelSmall, color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                if (failed && (item.key.startsWith("https://", ignoreCase = true) || item.key.startsWith("http://", ignoreCase = true))) {
                    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
                    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        FilledTonalButton(
                            onClick = { onRetry(item.key) },
                            enabled = !running,
                            modifier = Modifier.fillMaxWidth(),
                            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                        ) { Text("Tentar novamente", style = MaterialTheme.typography.labelMedium) }
                        OutlinedButton(
                            onClick = { runCatching { uriHandler.openUri(item.key) } },
                            enabled = !running,
                            modifier = Modifier.fillMaxWidth(),
                            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                        ) { Text("Abrir URL", style = MaterialTheme.typography.labelMedium) }
                        if (running) Text("Aguarde a execução atual terminar para usar estas ações.", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
private fun LogPane(log: List<String>) {
    Column(Modifier.padding(12.dp)) {
        val clipboard = LocalClipboardManager.current
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Detalhes técnicos", style = MaterialTheme.typography.titleSmall)
            TextButton(onClick = { clipboard.setText(AnnotatedString(log.joinToString("\n"))) }, enabled = log.isNotEmpty()) { Text("Copiar") }
        }
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        if (log.isEmpty()) {
            Text("Nada rodou ainda.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items(log.asReversed()) { Text(it, fontFamily = FontFamily.Monospace, fontSize = 12.sp) }
            }
        }
    }
}

/** Produtos publicados por dia nos últimos 7 dias, em linha. */
@Composable
private fun DailyChart(days: List<DayCount>) {
    val ink = MaterialTheme.colorScheme.onPrimaryContainer
    val max = (days.maxOfOrNull { it.count } ?: 0).coerceAtLeast(1)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Importados por dia", style = MaterialTheme.typography.labelLarge, color = ink)
            Text("${days.sumOf { it.count }} em 7 dias", style = MaterialTheme.typography.labelMedium, color = ink.copy(alpha = 0.8f))
        }
        Canvas(Modifier.fillMaxWidth().height(64.dp)) {
            val n = days.size
            val padV = 8.dp.toPx()
            fun x(i: Int) = size.width * (i + 0.5f) / n
            fun y(v: Int) = padV + (size.height - 2 * padV) * (1f - v.toFloat() / max)
            val line = Path().apply { days.forEachIndexed { i, d -> if (i == 0) moveTo(x(i), y(d.count)) else lineTo(x(i), y(d.count)) } }
            val area = Path().apply {
                addPath(line); lineTo(x(n - 1), size.height); lineTo(x(0), size.height); close()
            }
            drawPath(area, Brush.verticalGradient(listOf(ink.copy(alpha = 0.25f), Color.Transparent)))
            drawLine(ink.copy(alpha = 0.2f), Offset(0f, size.height - 1f), Offset(size.width, size.height - 1f), strokeWidth = 1.dp.toPx())
            drawPath(line, ink, style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            days.forEachIndexed { i, d ->
                drawCircle(ink, radius = if (i == n - 1) 4.5.dp.toPx() else 3.dp.toPx(), center = Offset(x(i), y(d.count)))
            }
        }
        Row(Modifier.fillMaxWidth()) {
            days.forEachIndexed { i, d ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(d.count.toString(), style = MaterialTheme.typography.labelSmall, color = ink)
                    Text(
                        if (i == days.lastIndex) "hoje" else d.date.dayOfWeek.getDisplayName(TextStyle.SHORT, java.util.Locale("pt", "BR")).removeSuffix(".").take(3),
                        style = MaterialTheme.typography.labelSmall, color = ink.copy(alpha = 0.7f),
                    )
                }
            }
        }
    }
}

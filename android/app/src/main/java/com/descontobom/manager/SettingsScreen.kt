package com.descontobom.manager

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

private enum class Section(val label: String) { Connections("Conexões"), Sources("Endereços"), Stores("Lojas") }

/** Telas a partir de 600dp (tablet, dobrável aberto) usam menu lateral e várias colunas. */
@Composable
fun isWideScreen() = LocalConfiguration.current.screenWidthDp >= 600

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(onClose: () -> Unit) {
    val context = LocalContext.current
    var section by rememberSaveable { mutableIntStateOf(0) }
    var config by remember { mutableStateOf(LocalConfig.load(context)) }
    val update: (LocalConfig) -> Unit = { config = it; LocalConfig.save(context, it) }
    val wide = isWideScreen()

    Scaffold(
        topBar = {
            CenterAlignedTopAppBar(
                title = { Text("Configurações") },
                navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Voltar") } },
            )
        },
    ) { padding ->
        val content: @Composable (Modifier) -> Unit = { mod ->
            Box(mod) {
                when (Section.entries[section]) {
                    Section.Connections -> ConnectionsPane(onClose)
                    Section.Sources -> SourcesPane(config, update)
                    Section.Stores -> StoresPane(config, update)
                }
            }
        }
        if (wide) {
            Row(Modifier.fillMaxSize().padding(padding)) {
                NavigationRail {
                    Section.entries.forEachIndexed { i, s ->
                        NavigationRailItem(
                            selected = section == i, onClick = { section = i }, label = { Text(s.label) },
                            icon = { Icon(when (s) { Section.Connections -> Icons.Filled.Settings; Section.Sources -> Icons.Filled.Refresh; Section.Stores -> Icons.Filled.Home }, contentDescription = s.label) },
                        )
                    }
                }
                content(Modifier.weight(1f).fillMaxHeight())
            }
        } else {
            Column(Modifier.fillMaxSize().padding(padding)) {
                TabRow(selectedTabIndex = section) {
                    Section.entries.forEachIndexed { i, s -> Tab(selected = section == i, onClick = { section = i }, text = { Text(s.label) }) }
                }
                content(Modifier.weight(1f).fillMaxWidth())
            }
        }
    }
}

// ---------------------------------------------------------------- Conexões

@Composable
private fun ConnectionsPane(onClose: () -> Unit) {
    val context = LocalContext.current
    val saved = remember { AppSettings.load(context) }
    var configUrl by remember { mutableStateOf(saved.configApiUrl) }
    var configKey by remember { mutableStateOf(saved.configApiKey) }
    var siteUrl by remember { mutableStateOf(saved.siteUrl) }
    var siteKey by remember { mutableStateOf(saved.siteApiKey) }
    var fbKey by remember { mutableStateOf(saved.firebaseKey) }
    var fbBucket by remember { mutableStateOf(saved.firebaseBucket) }
    var visionKey by remember { mutableStateOf(saved.visionApiKey) }
    var visionModel by remember { mutableStateOf(saved.visionModel) }
    var visionPx by remember { mutableStateOf(saved.visionImageMaxPx.toString()) }
    var visionBrowser by remember { mutableStateOf(saved.visionBrowser) }
    var edTags by remember { mutableStateOf(saved.editorTags) }
    var edDescription by remember { mutableStateOf(saved.editorDescription) }
    var edSeoTitle by remember { mutableStateOf(saved.editorSeoTitle) }
    var edSeoDescription by remember { mutableStateOf(saved.editorSeoDescription) }
    var edModel by remember { mutableStateOf(saved.editorModel) }
    val vt0 = saved.visionTimings
    var tOpen by remember { mutableStateOf(secText(vt0.openChromeMs)) }
    var tSettleMin by remember { mutableStateOf(secText(vt0.settleMinMs)) }
    var tQuiet by remember { mutableStateOf(secText(vt0.settleQuietMs)) }
    var tSettleMax by remember { mutableStateOf(secText(vt0.settleMaxMs)) }
    var tScroll by remember { mutableStateOf(secText(vt0.scrollMs)) }
    var tUrlBar by remember { mutableStateOf(secText(vt0.urlBarMs)) }
    var tAi by remember { mutableStateOf(secText(vt0.aiTimeoutMs)) }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 720.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            SettingsGroup("Site", "Para onde as ofertas são publicadas.") {
                OutlinedTextField(siteUrl, { siteUrl = it }, label = { Text("URL do site") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(siteKey, { siteKey = it }, label = { Text("Chave da API (x-api-key)") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("Se ficar vazia, vale a chave embutida no app. Sem nenhuma chave o app só lê os produtos, sem publicar.") })
            }
            SettingsGroup("Imagens (Firebase Storage)", "As imagens das lojas são copiadas para o bucket do DescontoBom antes de publicar.") {
                OutlinedTextField(fbBucket, { fbBucket = it }, label = { Text("Bucket") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(fbKey, { fbKey = it }, label = { Text("Chave de serviço (JSON)") }, minLines = 3, maxLines = 5,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("Opcional: sem ela vale a chave embutida no app.") })
            }
            SettingsGroup("Vision Crawler Settings", "Lê os prints do Chrome com um modelo de visão do OpenRouter e extrai os dados do produto.") {
                OutlinedTextField(visionKey, { visionKey = it }, label = { Text("API Key do OpenRouter") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("Crie em openrouter.ai/keys. Fica só no aparelho.") })
                OutlinedTextField(visionModel, { visionModel = it }, label = { Text("Modelo") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("Qualquer modelo com visão do OpenRouter. Padrão: ${AppSettings.DEFAULT_VISION_MODEL}.") })
                OutlinedTextField(visionPx, { visionPx = it.filter(Char::isDigit) }, label = { Text("Tamanho máximo do print (px)") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("O lado maior do print é reduzido a este valor antes de enviar: menos tokens, custo menor. Entre 480 e 2400.") })
                Text("Navegador controlado", style = MaterialTheme.typography.titleSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((id, label) in listOf("chrome" to "Chrome", "firefox" to "Firefox")) {
                        if (visionBrowser == id) Button(onClick = {}) { Text(label) } else OutlinedButton(onClick = { visionBrowser = id }) { Text(label) }
                    }
                }
                Text("O Firefox abre o view-source com Enter. Se trocar de navegador, desligue e ligue de novo a acessibilidade do app.", style = MaterialTheme.typography.bodySmall)
                Text("Tempos de espera (em segundos)", style = MaterialTheme.typography.titleSmall)
                SecField("Chrome abrir (máx.)", tOpen, { tOpen = it }, "Quanto esperar o Chrome ir para a frente. 2 a 60.")
                SecField("Espera mínima após abrir", tSettleMin, { tSettleMin = it }, "Antes de verificar se a página parou de carregar. 0 a 15.")
                SecField("Página parada por", tQuiet, { tQuiet = it }, "Tempo sem mudanças na janela para considerar a página carregada. 0,5 a 10.")
                SecField("Carregamento da página (máx.)", tSettleMax, { tSettleMax = it }, "Depois disso tira o print mesmo que ainda esteja carregando. 3 a 60.")
                SecField("Após cada rolagem", tScroll, { tScroll = it }, "Deixa a rolagem terminar e o conteúdo carregar. Mínimo 1 (o print tem limite de ~1 por segundo). Até 10.")
                SecField("Após tocar na barra de endereço", tUrlBar, { tUrlBar = it }, "Para ler a URL completa. 0,2 a 3.")
                SecField("Resposta da IA (máx.)", tAi, { tAi = it }, "Tempo limite da chamada ao OpenRouter. 15 a 300.")
            }
            SettingsGroup("Editor de IA", "Os prompts do crawler e do publisher originais, para as ofertas de qualquer loja. Usam a API Key do OpenRouter acima; se a IA falhar, a oferta é publicada com o texto da loja.") {
                EditorSwitch("Tags", "Até 5 tags genéricas para a busca do site, somadas às tags de frete, preço e cupom.", edTags) { edTags = it }
                EditorSwitch("Descrição em HTML (SEO)", "Reescreve a descrição com títulos e listas. Só roda se a descrição original tiver 300 caracteres ou mais.", edDescription) { edDescription = it }
                EditorSwitch("Título SEO", "Título de até 60 caracteres para o resultado de busca.", edSeoTitle) { edSeoTitle = it }
                EditorSwitch("Descrição SEO", "Meta descrição de até 160 caracteres.", edSeoDescription) { edSeoDescription = it }
                OutlinedTextField(edModel, { edModel = it }, label = { Text("Modelo") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("Qualquer modelo de texto do OpenRouter. Padrão: ${AppSettings.DEFAULT_VISION_MODEL}.") })
            }
            SettingsGroup("API de configuração", "Opcional. Ajusta intervalos e limites. Os endereços e as lojas são escolhidos nas outras abas.") {
                OutlinedTextField(configUrl, { configUrl = it }, label = { Text("URL da API") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(configKey, { configKey = it }, label = { Text("Chave da API") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    AppSettings.save(context, AppSettings(configUrl, configKey, siteUrl, siteKey, fbKey, fbBucket, visionKey, visionModel, visionPx.toIntOrNull() ?: 1280,
                        VisionTimings(
                            msOf(tOpen, vt0.openChromeMs), msOf(tSettleMin, vt0.settleMinMs), msOf(tQuiet, vt0.settleQuietMs), msOf(tSettleMax, vt0.settleMaxMs),
                            msOf(tScroll, vt0.scrollMs), msOf(tUrlBar, vt0.urlBarMs), msOf(tAi, vt0.aiTimeoutMs),
                        ), visionBrowser,
                        editorTags = edTags, editorDescription = edDescription, editorSeoTitle = edSeoTitle, editorSeoDescription = edSeoDescription, editorModel = edModel))
                    onClose()
                }) { Text("Salvar") }
                OutlinedButton(onClick = onClose) { Text("Cancelar") }
            }
        }
    }
}

private fun secText(ms: Int) = (ms / 1000.0).toString().removeSuffix(".0")
private fun msOf(text: String, fallback: Int) = text.replace(',', '.').toDoubleOrNull()?.let { (it * 1000).toInt() } ?: fallback

@Composable
private fun EditorSwitch(title: String, hint: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(hint, style = MaterialTheme.typography.bodySmall)
        }
        Switch(checked, onChange)
    }
}

@Composable
private fun SecField(label: String, value: String, onChange: (String) -> Unit, hint: String) {
    OutlinedTextField(value, { v -> onChange(v.filter { it.isDigit() || it == '.' || it == ',' }.take(6)) }, label = { Text(label) }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(),
        supportingText = { Text(hint) })
}

@Composable
private fun SettingsGroup(title: String, subtitle: String, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            content()
        }
    }
}

// ---------------------------------------------------------------- Endereços

@Composable
private fun SourcesPane(config: LocalConfig, update: (LocalConfig) -> Unit) {
    val wide = isWideScreen()
    LazyVerticalGrid(
        columns = GridCells.Adaptive(if (wide) 420.dp else 320.dp),
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items(config.sources, key = { it.name }) { src -> SourceCard(src) { name, change -> update(config.withSource(name, change)) } }
    }
}

@Composable
private fun SourceCard(src: SourceEntry, change: (String, (SourceEntry) -> SourceEntry) -> Unit) {
    var expanded by rememberSaveable(src.name) { mutableStateOf(false) }
    var newUrl by rememberSaveable(src.name + "new") { mutableStateOf("") }
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(src.name.replaceFirstChar { it.uppercase() }, style = MaterialTheme.typography.titleMedium)
                    Text("${src.activeUrls.size} de ${src.urls.size} endereços ativos", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Switch(src.enabled, { on -> change(src.name) { it.copy(enabled = on) } })
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Ocultar endereços" else "Ver endereços") }
                if (expanded) {
                    TextButton(onClick = { change(src.name) { s -> s.copy(urls = s.urls.map { it.copy(enabled = true) }) } }) { Text("Todos") }
                    TextButton(onClick = { change(src.name) { s -> s.copy(urls = s.urls.map { it.copy(enabled = false) }) } }) { Text("Nenhum") }
                }
            }
            if (expanded) {
                HorizontalDivider()
                src.urls.forEach { u ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Switch(u.enabled, { on -> change(src.name) { s -> s.copy(urls = s.urls.map { if (it.url == u.url) it.copy(enabled = on) else it }) } })
                        Text(
                            u.url.removePrefix("https://").removePrefix("http://"),
                            style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).padding(horizontal = 12.dp),
                        )
                        if (u.custom) IconButton(onClick = { change(src.name) { s -> s.copy(urls = s.urls.filterNot { it.url == u.url }) } }) {
                            Icon(Icons.Filled.Delete, contentDescription = "Remover")
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(newUrl, { newUrl = it }, label = { Text("Novo endereço") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.weight(1f))
                    val ok = newUrl.trim().startsWith("http") && src.urls.none { it.url == newUrl.trim() }
                    IconButton(enabled = ok, onClick = {
                        change(src.name) { s -> s.copy(urls = s.urls + SourceUrl(newUrl.trim(), enabled = true, custom = true)) }
                        newUrl = ""
                    }) { Icon(Icons.Filled.Add, contentDescription = "Adicionar") }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- Lojas

@Composable
private fun StoresPane(config: LocalConfig, update: (LocalConfig) -> Unit) {
    val active = config.stores.count { it.enabled }
    var version by remember { mutableIntStateOf(0) }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(300.dp),
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                Row(Modifier.padding(16.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("$active de ${config.stores.size} lojas ativas", style = MaterialTheme.typography.titleMedium)
                        Text("Ofertas de lojas desativadas são ignoradas nas buscas automáticas.", style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton(onClick = { update(config.copy(stores = config.stores.map { it.copy(enabled = true) })) }) { Text("Todas") }
                    TextButton(onClick = { update(config.copy(stores = config.stores.map { it.copy(enabled = false) })) }) { Text("Nenhuma") }
                }
            }
        }
        item(span = { GridItemSpan(maxLineSpan) }) { BulkThrottle(config, update) { version++ } }
        items(config.stores, key = { it.domain }) { st ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(st.name, style = MaterialTheme.typography.titleMedium)
                            Text(st.domain, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Switch(st.enabled, { on -> update(config.withStore(st.domain) { it.copy(enabled = on) }) })
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Vision Crawler", style = MaterialTheme.typography.titleSmall)
                            Text("Abre o link no Chrome, tira prints e lê com IA (precisa da acessibilidade e da chave em Conexões).", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Switch(st.useVision, { on -> update(config.withStore(st.domain) { it.copy(visionMode = on) }) })
                    }
                    ThrottleFields(st, version) { max, mins -> update(config.withStore(st.domain) { it.copy(maxProducts = max, windowMinutes = mins) }) }
                }
            }
        }
    }
}

/** Limite de produtos por janela de tempo, de uma loja. Máximo 0 = sem limite. */
@Composable
private fun ThrottleFields(st: StoreEntry, version: Int, onChange: (max: Int, minutes: Int) -> Unit) {
    var max by rememberSaveable(st.domain, version, key = st.domain + "max") { mutableStateOf(if (st.maxProducts > 0) st.maxProducts.toString() else "") }
    var mins by rememberSaveable(st.domain, version, key = st.domain + "min") { mutableStateOf(st.windowMinutes.toString()) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(max, { v -> max = v.filter(Char::isDigit).take(5); onChange(max.toIntOrNull() ?: 0, mins.toIntOrNull() ?: 60) },
                label = { Text("Máx. produtos") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.weight(1f))
            OutlinedTextField(mins, { v -> mins = v.filter(Char::isDigit).take(5); onChange(max.toIntOrNull() ?: 0, mins.toIntOrNull() ?: 60) },
                label = { Text("a cada (min)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.weight(1f))
        }
        Text(
            if (st.throttled) "Limite: ${st.maxProducts} produtos a cada ${st.windowMinutes} min; o excedente é descartado." else "Sem limite (deixe vazio ou 0).",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Aplica o mesmo limite a todas as lojas de uma vez. */
@Composable
private fun BulkThrottle(config: LocalConfig, update: (LocalConfig) -> Unit, onApplied: () -> Unit) {
    var max by rememberSaveable { mutableStateOf("") }
    var mins by rememberSaveable { mutableStateOf("60") }
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Limite de produtos (throttling)", style = MaterialTheme.typography.titleMedium)
            Text("Máximo de produtos lidos por loja numa janela de tempo. Ao atingir, o resto é descartado até a janela andar.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(max, { max = it.filter(Char::isDigit).take(5) }, label = { Text("Máx. produtos") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.weight(1f))
                OutlinedTextField(mins, { mins = it.filter(Char::isDigit).take(5) }, label = { Text("a cada (min)") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.weight(1f))
            }
            OutlinedButton(onClick = {
                val m = max.toIntOrNull() ?: 0; val w = mins.toIntOrNull()?.takeIf { it > 0 } ?: 60
                update(config.copy(stores = config.stores.map { it.copy(maxProducts = m, windowMinutes = w) }))
                onApplied()
            }) { Text("Aplicar a todas as lojas") }
        }
    }
}

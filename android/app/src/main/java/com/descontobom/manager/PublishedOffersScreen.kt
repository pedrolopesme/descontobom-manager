package com.descontobom.manager

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.net.URLEncoder
import java.text.NumberFormat
import java.util.Locale

@Serializable
private data class ManagedOffer(val id: Long, val slug: String, val name: String,
    @SerialName("discounted_price") val price: Double, @SerialName("full_price") val fullPrice: Double? = null,
    val picture: String? = null, @SerialName("store_name") val store: String? = null)
@Serializable private data class OfferPage(val promotions: List<ManagedOffer>, @SerialName("has_more") val hasMore: Boolean)
@Serializable private data class EditOffer(val name: String, @SerialName("discounted_price") val price: Double, @SerialName("full_price") val fullPrice: Double)

private class OffersClient(private val settings: AppSettings) {
    private val json = Json { ignoreUnknownKeys = true }
    private val base = settings.siteUrl.trimEnd('/') + "/api/manage/promotions"
    private val headers = mapOf("x-api-key" to settings.siteApiKey)
    private fun checked(page: Http.Page): String {
        if (page.code !in 200..299) {
            val detail = runCatching { json.parseToJsonElement(page.body).let { it as kotlinx.serialization.json.JsonObject }["error"].toString().trim('"') }.getOrNull()
            error(if (page.code == 401) "Chave do site inválida. Confira as configurações." else detail?.takeIf { it.isNotBlank() && it != "null" } ?: "Falha na solicitação (HTTP ${page.code}).")
        }
        return page.body
    }
    suspend fun list(query: String, offset: Int): OfferPage = json.decodeFromString(checked(Http.get("$base?q=${URLEncoder.encode(query, "UTF-8")}&offset=$offset", headers)))
    suspend fun edit(id: Long, value: EditOffer) { checked(Http.manage("$base/$id", "PATCH", json.encodeToString(value), headers)) }
    suspend fun disable(id: Long) { checked(Http.manage("$base/$id", "DELETE", headers = headers)) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PublishedOffersScreen() {
    val settings = AppSettings.load(LocalContext.current)
    val client = remember(settings.siteUrl, settings.siteApiKey) { OffersClient(settings) }
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var activeQuery by rememberSaveable { mutableStateOf("") }
    var offers by remember { mutableStateOf<List<ManagedOffer>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<ManagedOffer?>(null) }
    var disabling by remember { mutableStateOf<ManagedOffer?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load(reset: Boolean) {
        if (loading || busy) return
        scope.launch {
            loading = true; error = null
            try {
                val page = client.list(activeQuery, if (reset) 0 else offers.size)
                offers = if (reset) page.promotions else offers + page.promotions
                more = page.hasMore
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message ?: "Não foi possível carregar as ofertas." }
            finally { loading = false }
        }
    }
    LaunchedEffect(activeQuery) { load(true) }
    Scaffold(contentWindowInsets = WindowInsets(0, 0, 0, 0)) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Ofertas publicadas", style = MaterialTheme.typography.headlineSmall)
            Text("Encontre, edite ou desative uma oferta do site.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(value = query, onValueChange = { query = it }, label = { Text("Buscar oferta") }, singleLine = true, modifier = Modifier.weight(1f))
                Button(onClick = { val next = query.trim(); if (activeQuery == next) load(true) else activeQuery = next }, enabled = !loading && !busy) { Text("Buscar") }
            }
            Text("Alterações podem levar até alguns minutos para aparecer no site.", style = MaterialTheme.typography.bodySmall)
            message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error); TextButton(onClick = { load(true) }) { Text("Tentar novamente") } }
            if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (!loading && error == null && offers.isEmpty()) Text("Nenhuma oferta encontrada.", modifier = Modifier.padding(vertical = 16.dp))
            LazyVerticalGrid(columns = GridCells.Adaptive(320.dp), modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                items(offers, key = { it.id }) { offer ->
                    Card(Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            AsyncImage(model = offer.picture, contentDescription = null, modifier = Modifier.size(64.dp))
                            Column(Modifier.weight(1f)) {
                                Text(offer.name, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                                Text(offer.store.orEmpty(), style = MaterialTheme.typography.bodySmall)
                                Text(NumberFormat.getCurrencyInstance(Locale("pt", "BR")).format(offer.price), color = MaterialTheme.colorScheme.primary)
                                Row { TextButton(enabled = !busy, onClick = { editing = offer }) { Text("Editar") }; TextButton(enabled = !busy, onClick = { disabling = offer }) { Text("Desativar") } }
                            }
                        }
                    }
                }
                if (more) item(span = { GridItemSpan(maxLineSpan) }) { TextButton(onClick = { load(false) }, enabled = !loading && !busy, modifier = Modifier.fillMaxWidth()) { Text("Carregar mais") } }
            }
        }
    }
    editing?.let { offer ->
        var name by remember(offer.id) { mutableStateOf(offer.name) }
        var price by remember(offer.id) { mutableStateOf(offer.price.toString().replace('.', ',')) }
        var fullPrice by remember(offer.id) { mutableStateOf((offer.fullPrice ?: 0.0).toString().replace('.', ',')) }
        var validation by remember(offer.id) { mutableStateOf<String?>(null) }
        fun money(value: String) = value.trim().replace(',', '.').toDoubleOrNull()
        AlertDialog(onDismissRequest = { if (!busy) editing = null }, title = { Text("Editar oferta") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Nome") })
                OutlinedTextField(value = price, onValueChange = { price = it }, label = { Text("Preço da oferta (R$)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true)
                OutlinedTextField(value = fullPrice, onValueChange = { fullPrice = it }, label = { Text("Preço original (R$; 0 se desconhecido)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true)
                validation?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        }, confirmButton = { TextButton(enabled = !busy, onClick = {
            val p = money(price); val f = money(fullPrice)
            if (name.isBlank() || name.trim().length > 300 || p == null || !p.isFinite() || p <= 0 || f == null || !f.isFinite() || f < 0 || (f > 0 && f < p)) validation = "Confira o nome e os preços informados."
            else scope.launch {
                busy = true; validation = null
                try { client.edit(offer.id, EditOffer(name.trim(), p, f)); editing = null; message = "Oferta atualizada."; offers = offers.map { if (it.id == offer.id) it.copy(name = name.trim(), price = p, fullPrice = f) else it } }
                catch (e: CancellationException) { throw e } catch (e: Exception) { validation = e.message ?: "Não foi possível salvar." } finally { busy = false }
            }
        }) { Text(if (busy) "Salvando…" else "Salvar") } }, dismissButton = { TextButton(enabled = !busy, onClick = { editing = null }) { Text("Cancelar") } })
    }
    disabling?.let { offer ->
        AlertDialog(onDismissRequest = { if (!busy) disabling = null }, title = { Text("Desativar oferta?") },
            text = { Text("A oferta ‘${offer.name}’ deixará de aparecer no site. O histórico será preservado.") },
            confirmButton = { TextButton(enabled = !busy, onClick = { scope.launch {
                busy = true; error = null
                try { client.disable(offer.id); offers = offers.filterNot { it.id == offer.id }; disabling = null; message = "Oferta desativada." }
                catch (e: CancellationException) { throw e } catch (e: Exception) { disabling = null; error = e.message ?: "Não foi possível desativar." } finally { busy = false }
            } }) { Text(if (busy) "Desativando…" else "Desativar") } }, dismissButton = { TextButton(enabled = !busy, onClick = { disabling = null }) { Text("Cancelar") } })
    }
}

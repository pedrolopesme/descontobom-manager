package com.descontobom.manager

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var key by remember { mutableStateOf(SpiderClient.key(context)) }
    var status by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    Scaffold(topBar = { CenterAlignedTopAppBar(title={ Text("Configurar Spider") }, navigationIcon={ IconButton(onClick=onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription="Voltar") } }) }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(20.dp), verticalArrangement=Arrangement.spacedBy(16.dp)) {
            Text("Conecte este aplicativo", style=MaterialTheme.typography.headlineSmall)
            Text("Cadastre uma Spider no Manager web e cole a chave gerada. As demais configurações são carregadas automaticamente.")
            OutlinedTextField(value=key,onValueChange={key=it},label={Text("Chave da Spider")},singleLine=true,visualTransformation=PasswordVisualTransformation(),modifier=Modifier.fillMaxWidth())
            if(status.isNotBlank()) Text(status)
            Button(enabled=!busy && key.isNotBlank(),onClick={scope.launch { busy=true; SpiderClient.saveKey(context,key); val result=SpiderClient.sync(context); status=result.fold({"Spider conectada: $it"},{it.message ?: "Não foi possível conectar."}); busy=false }}) { Text(if(busy) "Conectando…" else "Salvar e conectar") }
        }
    }
}

@Composable
fun isWideScreen() = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 600

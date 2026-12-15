package com.descontobom.manager

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Vision Crawler: manda os prints da página (tirados pelo Chrome) para um modelo de visão do OpenRouter
 * e recebe os dados do produto em JSON. Chave, modelo e tamanho da imagem vêm de "Vision Crawler Settings".
 */
object VisionCrawler {
    private const val ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; prettyPrint = true }

    class Result(
        val data: JsonObject?,        // dados do produto extraídos
        val error: String?,
        val model: String = "",
        val promptTokens: Int = 0,
        val completionTokens: Int = 0,
        val costUsd: Double? = null,
        val millis: Long = 0,
    ) {
        fun pretty(): String = data?.let { json.encodeToString(JsonObject.serializer(), it) }.orEmpty()
        fun summary(): String = "$model · ${promptTokens} tok entrada + ${completionTokens} saída" +
            (costUsd?.let { " · US$ " + "%.6f".format(it) } ?: "") + " · ${millis / 1000.0} s"
    }

    /** Para prints do CÓDIGO-FONTE (view-source): copiar, sem interpretar, os metadados da página. */
    val sourcePrompt = """
Você recebe prints consecutivos do CÓDIGO-FONTE HTML (view-source do Chrome) de uma página de produto de uma loja brasileira. Devolva SOMENTE um objeto JSON.

Procure e COPIE EXATAMENTE, caractere por caractere, sem corrigir nem completar:
{
  "og_title": null, "og_description": null, "og_image": null, "og_url": null, "twitter_image": null,
  "price": null, "currency": null,
  "ld_name": null, "ld_image": null, "ld_description": null, "ld_brand": null, "ld_rating": null, "ld_review_count": null, "ld_availability": null,
  "canonical": null
}
- price: valor numérico do preço nos metadados (product:price:amount, og:price:amount ou "price" do JSON-LD), com ponto decimal.
- URLs: copie todos os dígitos e letras, na ordem. Se algum trecho estiver cortado, borrado ou ilegível, use null em vez de adivinhar.
- Campo que não aparece nos prints = null.
""".trim()

    private val prompt = """
Você recebe prints consecutivos (rolagem de cima para baixo) da MESMA página de produto de uma loja brasileira. Extraia tudo o que for visível e devolva SOMENTE um objeto JSON, sem texto fora dele.

Regras:
- Use só o que está visível nos prints. Não invente. Campo desconhecido = null.
- Números com ponto decimal e sem símbolo de moeda (R$ 1.234,56 -> 1234.56).
- Os prints se sobrepõem: una as informações e não repita itens.
- "price_current" é o preço total que o comprador paga pelo produto na condição mais simples e destacada (na Amazon, a opção "Compra única"). NUNCA use preço por unidade ou medida (ex.: "R$ 0,03 / ml", "/ kg", "/ unidade", "/ 100 g"), valor de parcela nem preço de assinatura recorrente ("Assine e Poupe"); esses entram em "prices" com a condição, mas não em price_current; liste TODOS os preços vistos em "prices", cada um com a condição (ex.: "no Pix com cupom", "sem cupom, outros métodos", "parcelado").
- Se a página não for de produto (captcha, login, erro, página inicial), use is_product_page=false e explique em page_issues.

Formato:
{
  "is_product_page": true,
  "page_issues": null,
  "store": "nome da loja",
  "seller": "vendedor ou loja oficial",
  "name": "título completo do produto",
  "brand": null,
  "price_current": 0.0,
  "price_original": null,
  "discount_percent": null,
  "prices": [{"label": "...", "value": 0.0, "condition": "..."}],
  "coupon": {"required": false, "code": null, "description": null},
  "installments": null,
  "shipping": null,
  "rating": null,
  "rating_count": null,
  "sold_count": null,
  "availability": null,
  "variants": [{"type": "cor/tamanho/...", "options": ["..."]}],
  "description": "descrição longa visível",
  "specs": {"característica": "valor"},
  "badges": ["Oficial", "Frete grátis", "..."],
  "tags": ["Tag", "Tag"],
  "main_image": {"screen": 1, "left": 0, "top": 0, "right": 1000, "bottom": 1000},
  "price_area": {"screen": 1, "left": 0, "top": 0, "right": 1000, "bottom": 1000}
}

coupon: só se a página mostra um cupom de desconto (um selo "Cupom", "Aplicar cupom", código ou "R$ X OFF com cupom"). Em "description" escreva o benefício e a condição (ex.: "10% OFF acima de R$ 100"); em "code", o código se estiver visível.
shipping: o que a página diz do frete (ex.: "Frete grátis", "Chegará grátis amanhã", "Frete R$ 19,90"). badges: selos da oferta ("Full", "Mais vendido", "Oferta do dia", "Loja oficial", ...).
Amazon: em badges inclua "Prime" se houver o selo/logo Prime ou "Entrega GRÁTIS para membros Prime"; também "Escolha da Amazon", "Mais vendido", "Oferta relâmpago" e "Oferta do dia" quando aparecerem. Em coupon, use o "Economize X% com cupom" ou "Aplicar cupom R$ X" da área de preço.
description: copie o texto da descrição do produto que estiver visível, sem resumir e sem inventar.
tags: de 0 a 5 tags em português para ajudar a busca do site: relevantes, genéricas e abrangentes, para serem reaproveitadas entre produtos da mesma categoria (ex.: "Fritadeira", "Eletroportátil"). Só use tags com alto grau de certeza; no singular, com a primeira letra de cada palavra maiúscula, no padrão do português do Brasil.
main_image: retângulo da foto principal do PRODUTO: a foto grande da galeria, normalmente no topo da página, no print 1. Ignore vídeos, miniaturas, banners, avisos do navegador (ex.: barra de tradução) e fotos de pessoas; se o primeiro item da galeria for vídeo, use a primeira foto do produto sozinho. "screen" é o número do print (1, 2 ou 3). left/top/right/bottom são coordenadas normalizadas de 0 a 1000 dentro desse print (0,0 = canto superior esquerdo; 1000,1000 = canto inferior direito); o retângulo deve conter só a foto. Use null se a foto principal não estiver visível.
price_area: retângulo apertado contendo o preço atual destacado do produto, no mesmo print da foto principal. Não inclua barras de navegador, sistema, abas, menus, botões ou outros produtos. Use as mesmas coordenadas de 0 a 1000 e informe screen. Se o preço não estiver visível no mesmo print, use null.
""".trim()

    /** Reduz o print (lado maior = [maxPx]) e devolve JPEG em base64: menos pixels = menos tokens = mais barato. */
    private fun encode(file: File, maxPx: Int): String {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxPx) sample *= 2
        val bmp = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("não consegui abrir ${file.name}")
        val longSide = maxOf(bmp.width, bmp.height)
        val scaled = if (longSide > maxPx) {
            val f = maxPx.toFloat() / longSide
            Bitmap.createScaledBitmap(bmp, (bmp.width * f).toInt(), (bmp.height * f).toInt(), true)
        } else bmp
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 80, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    suspend fun extract(ctx: Context, files: List<File>, promptText: String? = null, storeUrl: String? = null): Result = withContext(Dispatchers.IO) {
        val base = AppSettings.load(ctx)
        val timings = storeUrl?.let { LocalConfig.load(ctx).storeFor(UrlUtils.host(it))?.visionTimingOverrides?.applyTo(base.visionTimings) } ?: base.visionTimings
        val cfg = base.copy(visionTimings = timings)
        if (cfg.visionApiKey.isBlank()) return@withContext Result(null, "Configure a API Key em Configurações > Vision Crawler Settings")
        if (files.isEmpty()) return@withContext Result(null, "Nenhum print para ler")
        val t0 = System.currentTimeMillis()
        try {
            val images = files.map { encode(it, cfg.visionImageMaxPx) }
            val body = buildJsonObject {
                put("model", cfg.visionModel)
                put("temperature", 0)
                put("max_tokens", 2500)
                putJsonObject("response_format") { put("type", "json_object") }
                putJsonObject("usage") { put("include", true) }   // pede o custo em dólares na resposta
                putJsonArray("messages") {
                    add(buildJsonObject {
                        put("role", "user")
                        put("content", buildJsonArray {
                            add(buildJsonObject { put("type", "text"); put("text", (promptText ?: PromptSettings.get(ctx, "promptVision", prompt)) + if (promptText == null) "\n\nNesta coleta há ${files.size} capturas numeradas de 1 a ${files.size}. Para screen, considere todos esses números, mesmo que o texto acima cite outro limite." else "") })
                            images.forEach { b64 ->
                                add(buildJsonObject {
                                    put("type", "image_url")
                                    putJsonObject("image_url") { put("url", "data:image/jpeg;base64,$b64") }
                                })
                            }
                        })
                    })
                }
            }.toString()
            PipelineState.log("Vision: ${cfg.visionModel}, ${files.size} print(s), ${images.sumOf { it.length } / 1024} KB enviados")

            val client = Http.client.newBuilder().readTimeout(cfg.visionTimings.aiTimeoutMs.toLong(), TimeUnit.MILLISECONDS).build()
            val (code, text) = OpenRouterCall.execute(client, "Vision") {
                Request.Builder().url(ENDPOINT)
                    .header("Authorization", "Bearer ${cfg.visionApiKey}")
                    .header("X-Title", "DescontoBom Spider")
                    .post(body.toRequestBody("application/json".toMediaType())).build()
            }
            val ms = System.currentTimeMillis() - t0
            if (code !in 200..299) {
                PipelineState.log("Vision: HTTP $code ${text.take(300).replace("\n", " ")}")
                return@withContext Result(null, "OpenRouter HTTP $code: ${text.take(200)}", cfg.visionModel, millis = ms)
            }

            val root = json.parseToJsonElement(text).jsonObject
            val err = root["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
            if (err != null) return@withContext Result(null, "OpenRouter: $err", cfg.visionModel, millis = ms)
            val content = root["choices"]?.jsonArray?.firstOrNull()?.jsonObject?.get("message")?.jsonObject?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
            val usage = root["usage"]?.jsonObject
            val pt = usage?.get("prompt_tokens")?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0
            val ct = usage?.get("completion_tokens")?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0
            val cost = usage?.get("cost")?.jsonPrimitive?.doubleOrNull

            val start = content.indexOf('{'); val end = content.lastIndexOf('}')
            val data = if (start >= 0 && end > start) runCatching { json.parseToJsonElement(content.substring(start, end + 1)).jsonObject }.getOrNull() else null
            val r = Result(data, if (data == null) "O modelo não devolveu JSON válido: ${content.take(200)}" else null, cfg.visionModel, pt, ct, cost, ms)
            PipelineState.log("Vision: ${r.summary()}")
            r
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            PipelineState.log("Vision: erro ${e.javaClass.simpleName} ${e.message}")
            Result(null, "${e.javaClass.simpleName}: ${e.message}", cfg.visionModel, millis = System.currentTimeMillis() - t0)
        }
    }

    /** Monta o Product a partir do JSON extraído. A imagem fica vazia: o print não tem a URL da foto do produto. */
    fun toProduct(data: JsonObject, link: String): Product? {
        fun str(k: String) = (data[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it != "null" }.orEmpty()
        fun num(k: String) = (data[k] as? JsonPrimitive)?.doubleOrNull
        val name = str("name").ifBlank { return null }
        val price = num("price_current") ?: return null
        val full = num("price_original")?.takeIf { it > price } ?: price
        return Product(
            id = "", name = name.take(250), fullPrice = full, discountedPrice = price, picture = "",
            url = link, originalUrl = link, description = str("description").take(2000),
            rating = num("rating") ?: 0.0, ratingCount = num("rating_count")?.toInt() ?: 0,
            storeDomain = UrlUtils.host(link),
            tags = Tagging.fromVision(data),
            coupon = Tagging.couponText(data).orEmpty(),
        )
    }

    /** Recorta a foto principal do print original (resolução cheia) usando a caixa devolvida pelo modelo. */
    suspend fun cropMainImage(files: List<File>, data: JsonObject): File? = withContext(Dispatchers.IO) {
        runCatching {
            val mi = data["main_image"] as? JsonObject ?: return@runCatching null
            val idx = ((mi["screen"] as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 1) - 1
            fun n(k: String) = (mi[k] as? JsonPrimitive)?.doubleOrNull
            val (l0, t0, r0, b0) = listOf(n("left"), n("top"), n("right"), n("bottom"))
            if (l0 == null || t0 == null || r0 == null || b0 == null) return@runCatching null
            val box = listOf(t0, l0, b0, r0)   // [ymin, xmin, ymax, xmax]
            val src = files.getOrNull(idx) ?: return@runCatching null
            val bmp = BitmapFactory.decodeFile(src.path) ?: return@runCatching null
            fun c(v: Double) = v.coerceIn(0.0, 1000.0) / 1000.0
            val l = (c(box[1]) * bmp.width).toInt(); val t = (c(box[0]) * bmp.height).toInt()
            val r = (c(box[3]) * bmp.width).toInt(); val b = (c(box[2]) * bmp.height).toInt()
            if (r - l < 80 || b - t < 80) return@runCatching null
            val crop = Bitmap.createBitmap(bmp, l, t, r - l, b - t)
            File(src.parentFile, src.nameWithoutExtension + "-main.jpg").also { f ->
                f.outputStream().use { crop.compress(Bitmap.CompressFormat.JPEG, 92, it) }
                PipelineState.log("Vision: foto principal recortada ${crop.width}x${crop.height} de ${src.name} (${f.length() / 1024} KB)")
            }
        }.getOrNull()
    }

    /** Recorta somente a união da foto principal e do preço no mesmo print. */
    suspend fun cropOffer(files: List<File>, data: JsonObject): File? = withContext(Dispatchers.IO) {
        fun box(name: String): OfferCropBounds.Box? {
            val obj = data[name] as? JsonObject ?: return null
            fun value(key: String): Int? = (obj[key] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() && it >= 0 && it <= 1000 }?.toInt()
            return OfferCropBounds.Box(value("screen") ?: return null, value("left") ?: return null, value("top") ?: return null, value("right") ?: return null, value("bottom") ?: return null)
        }
        try {
            val bounds = OfferCropBounds.combined(box("main_image") ?: return@withContext null, box("price_area") ?: return@withContext null)
                ?: return@withContext null
            val src = files.getOrNull(bounds.screen - 1) ?: return@withContext null
            val bmp = BitmapFactory.decodeFile(src.path) ?: return@withContext null
            val l = bounds.left * bmp.width / 1000; val t = bounds.top * bmp.height / 1000
            val r = bounds.right * bmp.width / 1000; val b = bounds.bottom * bmp.height / 1000
            if (r - l < 80 || b - t < 80) return@withContext null
            val crop = Bitmap.createBitmap(bmp, l, t, r - l, b - t)
            File(src.parentFile, src.nameWithoutExtension + "-oferta.jpg").also { file ->
                file.outputStream().use { crop.compress(Bitmap.CompressFormat.JPEG, 92, it) }
                PipelineState.log("Vision: print da oferta recortado ${crop.width}x${crop.height}, com produto e preço")
            }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            PipelineState.log("Vision: não foi possível recortar produto e preço: ${e.message}")
            null
        }
    }

    /**
     * Pede ao modelo a posição de um botão/link com o texto [label] num print. Devolve o centro dele como fração da imagem
     * (x, y entre 0 e 1), ou null se o modelo não o encontrar.
     */
    suspend fun locate(ctx: Context, file: File, label: String, storeUrl: String? = null): Pair<Float, Float>? {
        val ask = """
Esta é uma captura de tela de um celular. Localize o botão ou link com o texto "$label".
Responda só com JSON: {"found": true ou false, "left": n, "top": n, "right": n, "bottom": n}.
As coordenadas são normalizadas de 0 a 1000 dentro da imagem (0,0 = canto superior esquerdo; 1000,1000 = canto inferior direito); o retângulo deve conter só o botão. Se o botão não estiver visível, found=false.
""".trim()
        val instruction = PromptSettings.get(ctx, "promptLocate", ask.replace(label, "{{label}}")).replace("{{label}}", label)
        val d = extract(ctx, listOf(file), instruction, storeUrl).data ?: return null
        if ((d["found"] as? JsonPrimitive)?.booleanOrNull == false) return null
        fun n(k: String) = (d[k] as? JsonPrimitive)?.doubleOrNull
        val l = n("left") ?: return null; val t = n("top") ?: return null
        val r = n("right") ?: return null; val b = n("bottom") ?: return null
        if (r <= l || b <= t) return null
        val x = (((l + r) / 2) / 1000.0).coerceIn(0.0, 1.0).toFloat()
        val y = (((t + b) / 2) / 1000.0).coerceIn(0.0, 1.0).toFloat()
        PipelineState.log("Vision: botão '$label' em (${(x * 100).toInt()}%, ${(y * 100).toInt()}%)")
        return x to y
    }
}

package com.descontobom.manager

import android.content.Context
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import org.jsoup.Jsoup
import org.jsoup.safety.Safelist
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Editor de IA, os prompts do crawler/publisher originais (Go) trazidos para o app e valendo para a publicação de qualquer loja:
 * tags (TagsOne), descrição em HTML para SEO (DescriptionTwo), título SEO (SeoTitleTwo) e descrição SEO (SeoDescription).
 * Cada um liga/desliga nas configurações; o modelo é o mesmo para todos. Falha de IA nunca impede a publicação.
 */
object Editor {
    private val gate = Semaphore(4)
    private val warnedNoKey = AtomicBoolean(false)
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** Como no original: só reescreve a descrição se a original tiver conteúdo suficiente. */
    private const val MIN_DESCRIPTION = 300

    suspend fun enrich(ctx: Context, p: Product, storeName: String, allCategories: List<SiteCategory> = emptyList()): Product {
        val s = AppSettings.load(ctx)
        val categories = if (s.categoryEnabled) allCategories else emptyList()
        if (!(categories.isNotEmpty() || s.editorTags || s.editorDescription || s.editorSeoTitle || s.editorSeoDescription || s.editorStructured)) return p
        if (s.visionApiKey.isBlank()) {
            if (warnedNoKey.compareAndSet(false, true)) PipelineState.log("Editor IA ligado, mas falta a API Key do OpenRouter (Configurações > Vision Crawler Settings)")
            return p
        }
        val base = preBuild(p, storeName)
        val model = s.editorModel
        return coroutineScope {
            val categoryModel = s.categoryModel.ifBlank { model }
            val combined = categoryModel == model && !isDecisionModel(categoryModel)
            val classification = if ((combined && (s.editorTags || categories.isNotEmpty())) || (!combined && categories.isNotEmpty())) async {
                gate.withPermit { if (isDecisionModel(categoryModel)) classifyDecision(ctx, categoryModel, base, categories) else classify(ctx, categoryModel, base, categories, combined && s.editorTags) }
            } else null
            val tagClassification = if (!combined && s.editorTags) async { gate.withPermit { classify(ctx, model, base, emptyList(), true) } } else null
            val html = if (s.editorDescription) {
                if (p.description.trim().length >= MIN_DESCRIPTION) async { gate.withPermit { htmlDescription(ctx, model, base) } }
                else { PipelineState.log("Editor IA: descrição original curta demais (${p.description.trim().length} < $MIN_DESCRIPTION); mantida"); null }
            } else null
            val title = if (s.editorSeoTitle) async { gate.withPermit { oneLine(ctx, model, base + PromptSettings.get(ctx, "promptSeoTitle", SEO_TITLE), "título SEO", 70) } } else null
            val desc = if (s.editorSeoDescription) async { gate.withPermit { oneLine(ctx, model, base + PromptSettings.get(ctx, "promptSeoDescription", SEO_DESCRIPTION), "descrição SEO", 160) } } else null
            val details = if (s.editorStructured) async { gate.withPermit { structured(ctx, model, p) } } else null
            val classified = classification?.await()
            p.copy(
                structuredDetails = details?.await() ?: p.structuredDetails,
                tags = Tagging.merge(p.tags, classified?.tags.orEmpty() + tagClassification?.await()?.tags.orEmpty()),
                categoryIds = (p.categoryIds + classified?.categoryIds.orEmpty()).distinct(),
                descriptionHtml = html?.await() ?: p.descriptionHtml,
                seoTitle = title?.await() ?: p.seoTitle,
                seoDescription = desc?.await() ?: p.seoDescription,
            )
        }
    }

    // ---- prompts -------------------------------------------------------------------------------------------------

    /** Mesmo cabeçalho do original (preBuild em Go), com o cupom e a avaliação como informações adicionais. */
    private fun preBuild(p: Product, storeName: String): String {
        val slugs = Tagging.merge(Tagging.static(p.discountedPrice, p.fullPrice), p.tags).map { it.slug }
        val extra = buildList {
            if (p.coupon.isNotBlank()) add(p.coupon)
            if ("frete-gratis" in slugs) add("Frete Grátis")
            if ("amazon-prime" in slugs) add("É Amazon Prime")
            if ("achadinhos" in slugs) add("É um achadinho")
            if ("50-porcento-off" in slugs) add("Metade (ou menos) do preço original")
            if (p.rating > 0 && p.ratingCount > 0) add("Avaliação ${"%.1f".format(p.rating)} de 5, com ${p.ratingCount} avaliações")
        }
        return buildString {
            append("Eu tenho uma promoção de um produto com as seguintes informações:\n")
            append("# Título:\n${p.name}\n")
            append("# Descrição original:\n\"${p.description}\"\n")
            append("# Loja do Desconto:\n$storeName\n")
            if (extra.isNotEmpty()) append("#  Informações Adicionais:\n${extra.joinToString("") { "\t•\t$it\n" }}\n")
        }
    }

    private val DESCRIPTION = """

Preciso que você gere um texto alternativo focado em SEO para essa promoção, utilizando as seguintes tags HTML:
	1.	Utilize <h2> e <h3> para títulos e subtítulos, focando em termos relevantes para SEO e que correspondam a buscas comuns dos usuários.
	2.	Destaque pontos importantes usando <strong> e <i>.
	3.	Crie listas organizadas usando <ul> ou <ol>, com itens estruturados em <li>.
	4.	Se for necessário apresentar definições, utilize a tag <dl> para listas de descrição.
	5.	O texto deve ter entre 300 a 3000 palavras, dividido em seções e com uma estrutura otimizada para SEO.
	6.	Evite copiar o conteúdo da descrição original, mas utilize as informações de base. Não adicione informações que não existam na descrição original.
	7.	O texto deve ser informal, parecendo ser escrito por uma pessoa. Alguns emojis podem ser adicionados ao longo do texto para aumentar a humanização.
	8.	Ao final do texto, convide o leitor a participar do grupo de promoções do DescontoBom no Telegram, usando o link https://t.me/DescontoBomOnline. Destaque as promoções são liberadas em tempo real nos grupos do DescontoBom.
A estrutura ideal do texto deve conter:
	•	Título principal com palavras-chave relevantes para o produto.
	•	Subtítulos que correspondam a buscas comuns dos usuários.
	•	Descrição detalhada do produto, destacando seus benefícios e diferenciais.
	•	Tom de voz informacional
	•	Ponto de vista na segunda pessoa do singular. Exemplo: Você, seu, sua
	•	O público alvo devem ser Brasileiros, falantes de português
	•	Caso a oferta seja de um produto comprado principalmente por mulheres, escreva um texto mais emocional, otimista e intimista.
	•	Caso a oferta seja de um produto comprado principalmente por homens, escreva um texto mais racional, destacando aspectos técnicos.
A estrutura ideal do texto não deve conter:
	•	A mesma informação repetida diversas vezes (ex: nome da loja ou textos apelativos do tipo "compre agora", "oportunidade única", etc)
	•	Links para outros sites, exceto os mencionados nesse prompt.
	•	Outras tags HTML
	•	Terminar com uma seção de "Conclusão" ou "Chamada para Ação"
O objetivo é criar um texto otimizado para motores de busca e atrair tráfego orgânico, além de aumentar as chances de conversão. A resposta deve ser apenas o HTML do texto gerado.
"""

    private val SEO_TITLE = """

Com base nas informações acima crie um título de meta SEO para uma página de produto em um site de descontos.
Mantenha-o conciso, com menos de 60 caracteres. Liste o máximo de características do produto que você conseguir.
O titulo deve chamar a atenção dos consumidores que estão na fase de pesquisa e ainda não estão decididos pela compra.
Não adicione informações que não existam nas informações do produto acima.
O output deve ser um objeto JSON com o campo "response" recebendo como valor o texto gerado. Exemplo:
{ "response": "titulo gerado" }
"""

    private val SEO_DESCRIPTION = """

Com base nas informações acima, sugira uma descrição curta e envolvente (com até 160 caracteres) para ser utilizada como Meta descrição uma página de desconto.
A descrição deve destacar a loja onde o produto está disponível, a avaliação dos consumidores e algum benefício importante do produto.
O objetivo é atrair cliques e otimizar para SEO.
Você pode usar alguns caracteres especiais com moderação, como por exemplo: ✓, » , « , ✅ e ➤
A descrição deve ser envolvente e clara, destacando o alto rating do produto e qualquer vantagem com base nas informações fornecidas.
Caso hajam avaliações, mencione o número de avaliações e a nota dos produtos, criando confiança no produto.
Mencione também outros benefícios importantes, como frete grátis, disponibilidade no Amazon Prime, ou avaliações positivas dos usuários.
Não adicione informações que não existam nas informações do produto acima.
O output deve ser um objeto JSON com o campo "response" recebendo como valor o texto gerado. Exemplo:
{ "response": "descrição gerada" }
"""

    // ---- execução -------------------------------------------------------------------------------------------------

    internal data class Classification(val tags: List<Tag>, val categoryIds: List<Int>)

    internal fun isDecisionModel(model: String): Boolean = model.removePrefix("~").startsWith("typesafe/jev", ignoreCase = true)

    private suspend fun classifyDecision(ctx: Context, model: String, base: String, categories: List<SiteCategory>): Classification? {
        val result = Llm.decideCategories(ctx, model, base, categories)
        val parsed = parseDecisionCategories(result.text, categories)
        if (parsed == null) PipelineState.log("Editor IA: categorias sem resposta válida (${result.error ?: "formato"}); oferta seguirá sem novas categorias")
        else PipelineState.log("Editor IA: categorias " + parsed.joinToString { id -> categories.first { it.id == id }.name }.ifEmpty { "nenhuma acima do limiar" })
        return parsed?.let { Classification(emptyList(), it) }
    }

    /** Limiar provisório: validar com exemplos revisados antes de interpretá-lo como precisão. */
    internal fun parseDecisionCategories(raw: String?, categories: List<SiteCategory>): List<Int>? {
        val root = runCatching { json.parseToJsonElement(raw ?: return null) as? JsonObject }.getOrNull() ?: return null
        val answers = root["answers"] as? JsonObject ?: return null
        val scores = categories.map { category ->
            val answer = answers["category_${category.id}"] as? JsonObject ?: return null
            val score = (answer["noul"] as? JsonPrimitive)?.doubleOrNull ?: return null
            if (!score.isFinite() || score !in 0.0..1.0) return null
            category.id to score
        }
        return scores.filter { it.second >= 0.8 }.sortedByDescending { it.second }.take(2).map { it.first }
    }

    private suspend fun classify(ctx: Context, model: String, base: String, categories: List<SiteCategory>, generateTags: Boolean): Classification? {
        val options = categories.joinToString("\n") { "- ${it.id}: ${it.name}" + if (it.description.isNotBlank()) " — ${it.description}" else "" }
        val prompt = buildString {
            append(base)
            if (categories.isNotEmpty()) {
                append("\n" + PromptSettings.get(ctx, "promptCategories", "Classifique o produto em até duas categorias da lista abaixo. Escolha apenas IDs existentes e apropriados; se não houver correspondência confiável, devolva uma lista vazia.") + "\n")
                append(options)
            }
            if (generateTags) append("\n" + PromptSettings.get(ctx, "promptTags", "Sugira até 5 tags curtas, relevantes e reutilizáveis para o produto."))
            append("\nResponda somente com JSON neste formato: {\"response\": {\"categories\": [1], \"tags\": [\"Tag\"]}}. Use arrays vazios quando não houver opção confiável.")
        }
        val result = Llm.complete(ctx, model, prompt, asJson = true, maxTokens = 400, label = "categorias e tags")
        val parsed = parseClassification(result.text, categories, generateTags)
        if (parsed == null) PipelineState.log("Editor IA: classificação sem resposta válida (${result.error ?: "formato"}); oferta seguirá sem novas categorias")
        else if (categories.isNotEmpty()) PipelineState.log("Editor IA: categorias " + parsed.categoryIds.joinToString { id -> categories.first { it.id == id }.name }.ifEmpty { "nenhuma" })
        return parsed
    }

    internal fun parseClassification(raw: String?, categories: List<SiteCategory>, includeTags: Boolean): Classification? {
        val response = responseOf(raw) as? JsonObject ?: return null
        if (categories.isNotEmpty() && response["categories"] !is JsonArray) return null
        if (includeTags && response["tags"] !is JsonArray) return null
        val validIds = categories.map { it.id }.toSet()
        val ids = (response["categories"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.toIntOrNull() }
            .filter { it in validIds }.distinct().take(2)
        val tags = if (!includeTags) emptyList() else (response["tags"] as? JsonArray).orEmpty()
            .mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.length in 2..30 }.take(5)
            .mapNotNull { name -> UrlUtils.slugify(name).takeIf { it.length >= 2 }?.let { Tag(name, it) } }
        if (response["categories"] !is JsonArray && response["tags"] !is JsonArray) return null
        return Classification(tags, ids)
    }

    private suspend fun structured(ctx: Context, model: String, p: Product): StructuredDetails? {
        val instructions = PromptSettings.get(ctx, "promptStructured", """Extraia apenas fatos explícitos do título, descrição e condições da oferta. Na ficha técnica, use características objetivas e valores curtos: por exemplo, Chip | A18; Armazenamento | 128 GB; Tela | 6,1 polegadas. Não use o título como item, frases promocionais ou parágrafos. Limite cada valor a 100 caracteres. Nos destaques use títulos objetivos e descrições curtas, sem linguagem publicitária. Em instruções use somente condições explicitamente extraídas; não invente cupons, vantagens ou restrições.""")
        val prompt = instructions + """
Use somente fatos explícitos nas fontes; não invente. Em technical_specs, value deve ser uma cópia literal curta do título ou descrição. Em usage_steps, text deve ser um trecho literal das condições extraídas e coupon_code opcional deve aparecer nelas. Responda somente JSON: {"response":{"technical_specs":[{"label":"...","value":"..."}],"selling_points":[{"title":"...","description":"..."}],"usage_steps":[{"text":"...","coupon_code":"..."}]}}.
Título: ${p.name}
Descrição: ${p.description}
Condições extraídas: ${p.coupon}"""
        val r = Llm.complete(ctx, model, prompt, asJson = true, maxTokens = 2500, label = "detalhes estruturados")
        val result = parseStructured(r.text, p)
        if (result == null) PipelineState.log("Editor IA: detalhes estruturados sem resposta válida; dados existentes preservados")
        return result
    }

    internal fun parseStructured(raw: String?, p: Product): StructuredDetails? {
        val obj = responseOf(raw) as? JsonObject ?: return null
        if (listOf("technical_specs", "selling_points", "usage_steps").any { obj[it] !is JsonArray }) return null
        fun field(o: JsonObject, key: String) = (o[key] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty().take(1000)
        fun normalized(s: String) = s.lowercase().replace(Regex("\\s+"), " ").trim()
        val source = normalized(p.name + " " + p.description)
        val conditions = normalized(p.coupon)
        val specs = (obj["technical_specs"] as JsonArray).mapNotNull { it as? JsonObject }.mapNotNull {
            val label = field(it, "label"); val value = field(it, "value")
            if (label.isNotBlank() && value.isNotBlank() && value.length <= 100 && label.length <= 80 && !label.equals("título", true) && source.contains(normalized(value))) TechnicalSpec(label, value) else null
        }.take(20)
        val points = (obj["selling_points"] as JsonArray).mapNotNull { it as? JsonObject }.mapNotNull {
            val title = field(it, "title"); val description = field(it, "description")
            if (title.isNotBlank() && description.isNotBlank()) SellingPoint(title, description) else null
        }.take(5)
        val steps = (obj["usage_steps"] as JsonArray).mapNotNull { it as? JsonObject }.mapNotNull {
            val text = field(it, "text"); val code = field(it, "coupon_code")
            val validCode = code.isBlank() || (code.matches(Regex("[A-Za-z0-9_-]{1,64}")) && Regex("(?i)(?<![A-Za-z0-9_-])" + Regex.escape(code) + "(?![A-Za-z0-9_-])").containsMatchIn(p.coupon))
            if (text.isNotBlank() && conditions.contains(normalized(text)) && validCode) UsageStep(text, code) else null
        }.take(10)
        return StructuredDetails(specs, points, steps)
    }

    private suspend fun htmlDescription(ctx: Context, model: String, base: String): String? {
        val r = Llm.complete(ctx, model, base + PromptSettings.get(ctx, "promptDescription", DESCRIPTION), asJson = false, maxTokens = 6000, label = "descrição HTML", timeoutMs = 150_000)
        val html = cleanHtml(r.text.orEmpty())
        if (html.length < 200) { PipelineState.log("Editor IA: descrição HTML inválida ou curta (${r.error ?: "${html.length} caracteres"}); mantida a original"); return null }
        return html
    }

    private suspend fun oneLine(ctx: Context, model: String, prompt: String, label: String, max: Int): String? {
        val r = Llm.complete(ctx, model, prompt, asJson = true, maxTokens = 300, label = label)
        val text = (responseOf(r.text) as? JsonPrimitive)?.contentOrNull?.trim()?.trim('"')
        if (text.isNullOrBlank()) { PipelineState.log("Editor IA: $label sem resposta válida (${r.error ?: "formato"})"); return null }
        return text.take(max)
    }

    /** {"response": ...} do modelo, mesmo com texto ou ``` em volta. */
    internal fun responseOf(raw: String?): kotlinx.serialization.json.JsonElement? {
        val t = raw ?: return null
        val a = t.indexOf('{'); val b = t.lastIndexOf('}')
        if (a < 0 || b <= a) return null
        return runCatching { (json.parseToJsonElement(t.substring(a, b + 1)) as JsonObject)["response"] }.getOrNull()
    }

    /** Fica só com as tags de texto que o prompt permite; sem script, estilo, atributos nem links soltos. */
    internal fun cleanHtml(raw: String): String {
        var t = raw.trim()
        Regex("```(?:html)?\\s*([\\s\\S]*?)```").find(t)?.let { t = it.groupValues[1] }
        val safe = Safelist().addTags("h2", "h3", "h4", "p", "br", "strong", "b", "i", "em", "u", "ul", "ol", "li", "dl", "dt", "dd", "a")
            .addAttributes("a", "href").addProtocols("a", "href", "https", "http")
        return Jsoup.clean(t, "", safe, org.jsoup.nodes.Document.OutputSettings().prettyPrint(false)).trim()
    }
}

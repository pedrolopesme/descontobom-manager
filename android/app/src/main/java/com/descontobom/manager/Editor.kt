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

    suspend fun enrich(ctx: Context, p: Product, storeName: String): Product {
        val s = AppSettings.load(ctx)
        if (!(s.editorTags || s.editorDescription || s.editorSeoTitle || s.editorSeoDescription)) return p
        if (s.visionApiKey.isBlank()) {
            if (warnedNoKey.compareAndSet(false, true)) PipelineState.log("Editor IA ligado, mas falta a API Key do OpenRouter (Configurações > Vision Crawler Settings)")
            return p
        }
        val base = preBuild(p, storeName)
        val model = s.editorModel
        return coroutineScope {
            val tags = if (s.editorTags) async { gate.withPermit { aiTags(ctx, model, base) } } else null
            val html = if (s.editorDescription) {
                if (p.description.trim().length >= MIN_DESCRIPTION) async { gate.withPermit { htmlDescription(ctx, model, base) } }
                else { PipelineState.log("Editor IA: descrição original curta demais (${p.description.trim().length} < $MIN_DESCRIPTION); mantida"); null }
            } else null
            val title = if (s.editorSeoTitle) async { gate.withPermit { oneLine(ctx, model, base + SEO_TITLE, "título SEO", 70) } } else null
            val desc = if (s.editorSeoDescription) async { gate.withPermit { oneLine(ctx, model, base + SEO_DESCRIPTION, "descrição SEO", 160) } } else null
            p.copy(
                tags = Tagging.merge(p.tags, tags?.await().orEmpty()),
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

    private val TAGS = """

Com base nas informações acima, sugira uma ou mais tags para o produto descrito.
As tags devem servir para destacar características do produto que servirão para melhora o mecanismo de busca.
Utilize tags que sejam relevantes, genéricas e abrangentes para maximar o reaproveitamento de tags entre produtos da mesma categoria.
Somente utilize tags com um alto grau de confiança e assertividade com o produto e sua categoria.
O nome da tag deve sempre ser no singular, exceto caso não seja possível semanticamente.
O nome da tag deve ser capitalizado, respeitando o padrão de capitalização de palavras do Português Brasileiro.

O output deve ser um objeto JSON com um array de até 5 strings contendo as tags selecionadas. Exemplo:

{ "response": [ "Tag",  "Tag" ] }
"""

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

    private suspend fun aiTags(ctx: Context, model: String, base: String): List<Tag> {
        val r = Llm.complete(ctx, model, base + TAGS, asJson = true, maxTokens = 400, label = "tags")
        val resp = responseOf(r.text) as? JsonArray ?: run { PipelineState.log("Editor IA: tags sem resposta válida (${r.error ?: "formato"})"); return emptyList() }
        return resp.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }
            .filter { it.length in 2..30 }.take(5)
            .mapNotNull { name -> UrlUtils.slugify(name).takeIf { it.length >= 2 }?.let { Tag(name, it) } }
    }

    private suspend fun htmlDescription(ctx: Context, model: String, base: String): String? {
        val r = Llm.complete(ctx, model, base + DESCRIPTION, asJson = false, maxTokens = 6000, label = "descrição HTML", timeoutMs = 150_000)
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

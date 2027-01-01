# Backoffice do DescontoBom Manager

Worker com interface web protegida por autenticação HTTP Basic e D1 próprio. Gerencia o estado das lojas, das fontes e dos endereços de cada fonte. O Android sincroniza sua configuração com o backoffice usando uma chave de Spider. Os padrões iniciais vêm do código do Android, não das escolhas eventualmente salvas no aparelho.

O banco de produção `descontobom-manager-backoffice` é inicializado por `schema.sql`. O script é idempotente: acrescenta padrões ausentes sem sobrescrever as escolhas salvas. A rota personalizada é `manager.descontobom.com`.

## Desenvolvimento local

```sh
cd backoffice
npm ci
printf 'BASIC_USER=admin\nBASIC_PASSWORD=uma-senha-local\n' > .dev.vars
npx wrangler d1 execute descontobom-manager-backoffice --local --file=schema.sql
npm run dev
```

Nunca versione `.dev.vars` ou credenciais. Antes de utilizar em produção configure os segredos do repositório GitHub Actions: `CLOUDFLARE_API_TOKEN` (permissões de publicação de Workers, D1 e domínio), `BACKOFFICE_USER` e `BACKOFFICE_PASSWORD`. O workflow em `main` inicializa o D1 sem apagar alterações, publica o Worker e aplica os segredos de autenticação. Enquanto estes não estiverem configurados, o Worker nega acesso. Os segredos só são enviados para a Cloudflare pelo workflow e não devem aparecer nos logs.

## Publicações

A seção **Publicações** usa o D1 do catálogo do site para buscar e paginar as ofertas ativas, editar nome, preços, imagem, link, descrição e metadados SEO e desativá-las mediante confirmação. A desativação mantém o histórico da publicação e remove sua entrada do catálogo ativo; uma publicação posterior do produto pode voltar a aparecer. Alterações podem demorar até cinco minutos para aparecer por causa do cache do site. O banco do catálogo é separado do banco de configurações do Manager.

O editor de publicações mostra a descrição formatada e a prévia da imagem. Para habilitar o envio ao Firebase, cadastre o JSON da conta de serviço na secret `FIREBASE_SERVICE_ACCOUNT` do repositório. A credencial é aplicada como secret do Worker pelo workflow e nunca é enviada ao navegador.

## Origem da imagem por loja

Em **Lojas → (loja)** é possível ligar/desligar e ordenar as origens da imagem das publicações: API da loja (quando existir a integração, ex.: Shopee e AliExpress), OpenGraph (og:image da página) e Print da tela (primeira posição da tela, tirado pelo app Android). O app tenta as origens ligadas de cima para baixo e a primeira que entregar uma imagem define a foto. O padrão é API → OpenGraph → Print, todas ligadas, e pelo menos uma precisa ficar ligada. A Spider recebe a lista já filtrada em `stores[].image_sources`.

## Configurações do aplicativo

A tela **Spiders → Configurações do app** gerencia valores correspondentes a `AppSettings`: conexão com o site, Firebase Storage, OpenRouter, Vision Crawler, tempos e editor de IA. As credenciais são cifradas com AES-GCM antes de serem gravadas no D1 e não são exibidas após o salvamento. A chave de criptografia é a secret `SETTINGS_ENCRYPTION_KEY` (32 bytes em base64), disponibilizada ao Worker pelo workflow. Ela deve ser mantida estável; substituí-la impede recuperar as credenciais antigas.

Na área **Lojas** é possível configurar limite, janela e modo Vision de cada loja. Em **Fontes de ofertas**, é possível ativar/desativar endereços em lote e adicionar/remover endereços personalizados. Os padrões e intervalos acompanham o aplicativo. Os dados são sincronizados para as Spiders autenticadas; escolhas antigas dos aparelhos não são importadas automaticamente.

## Spiders

Cadastre uma Spider em **Spiders**, escolha se ela está ativa e copie a chave UUID gerada. Ela fica armazenada criptografada e pode ser consultada novamente por usuários autenticados. Spiders antigas podem ter a chave original associada após verificação. O app Android usa a chave no cabeçalho `x-api-key` de `GET /api/spider/config`; a rota devolve configurações, lojas e fontes somente para Spiders ativas. A resposta não é armazenada em cache. Desativar uma Spider impede novas sincronizações e encerra uma execução Android na próxima verificação periódica.

O Android sincroniza na abertura, antes de uma execução e a cada 15 segundos durante uma execução (a cada cinco minutos enquanto apenas a tela estiver aberta). Se a validação falhar ou o Manager estiver indisponível, a execução não começa ou é interrompida. A ativação das lojas e seus limites são consultados durante a execução; ofertas de lojas desativadas são ignoradas antes da leitura e verificadas novamente antes do envio ao site. Uma publicação já enviada ou em trânsito não pode ser cancelada. As listas e os endereços das fontes, e os demais ajustes da execução, são aplicados na próxima execução.

## Logs das Spiders

Cada Spider ativa pode enviar lotes autenticados com sua chave em `POST /api/spider/logs`. Os registros ficam no D1 separado `descontobom-spider-logs` e são consultados em **Spiders → Ver logs**, com filtros por Spider, período em UTC, tipo e texto, além de streaming com atualização a cada 10 segundos. Como os registros antigos não possuem severidade estruturada, ERROR é inferido pelas palavras erro/error/falha/falhou e INFO corresponde aos demais. Um agendamento diário remove eventos recebidos há mais de 90 dias. A consulta oculta eventos fora desse período mesmo antes da limpeza diária. URLs têm parâmetros removidos e credenciais comuns são mascaradas.

O Android envia os registros de forma assíncrona, em lotes, com fila limitada em memória e tentativas após falhas temporárias. Logs podem ser perdidos se o aplicativo for encerrado ou se a fila atingir seu limite; falhas no envio não param o crawler. A exclusão de uma Spider revoga o acesso; seus registros permanecem no D1 até expirarem.

## Controle remoto dos crawlers

Em **Spiders**, os botões **Iniciar crawlers** e **Parar crawlers** enviam um comando à Spider selecionada. A API autenticada `POST /api/spider/control` informa o último estado observado e entrega comandos pendentes; o comando é confirmado pelo aplicativo na consulta seguinte. Uma nova ordem substitui a anterior. O estado e sua data são os últimos informados, e não garantem que o aparelho ainda esteja conectado. Desativar a Spider descarta comandos pendentes.

O Android consulta a cada 15 segundos enquanto a tela estiver aberta ou o serviço de coleta estiver em execução. Uma Spider parada com o app fechado não recebe o comando até o app ser aberto; o Android pode impedir a execução em segundo plano. O botão local continua disponível. A API permite acrescentar regras de execução futuramente.

A lista de Spiders mostra **Rodando**, **Parada** ou **Desconectada** e atualiza o indicador a cada 15 segundos. O estado é considerado desconectado após um minuto sem relato do aplicativo; Spiders sem o aplicativo atualizado também aparecem como desconectadas. Spiders com acesso desativado são identificadas separadamente.

A página da chave exibe um QR Code gerado no próprio Manager. No Android, abra **Configurar Spider → Ler QR Code**, aponte a câmera e confirme em **Salvar e conectar**. Também é possível digitar a chave.

## Lojas: leitura e vitrine no site

A gestão de cada loja (`/loja?domain=…`) tem duas abas. **Leitura (Spiders)** são os limites e o método de leitura de sempre.
**Vitrine no site** é a cara da loja em `descontobom.com/lojas` e na página dela: categoria de loja, posição em "Lojas em destaque"
(1 a 6; escolher uma posição ocupada tira a outra loja), cor da marca, frase de destaque (até 80 caracteres), texto "Sobre a loja"
(até 1.500), ícone quadrado, logo horizontal e banner. A aba acha a loja do catálogo do site pelo domínio (sem `www.`); se a loja
ainda não tem oferta publicada no site, a aba avisa. Os arquivos são validados pelo conteúdo (tipo, dimensão e peso, ver
`src/store-media.ts`) e vão para o mesmo bucket R2 da mídia das categorias (`CATEGORY_MEDIA`), na pasta `lojas/`; o site serve em
`/midia/lojas/<arquivo>`. A página `/lojas` ganhou a aba **Categorias de loja** (`/lojas/categorias`): são os filtros do topo de
`descontobom.com/lojas`; o slug fica fixo depois de criado e remover uma categoria deixa as lojas dela sem categoria.

A migração `0003_store_identity.sql` (aplicada pelo deploy) cria `store_categories` (Marketplaces, Moda e Esporte, Eletrônicos, Beleza), adiciona `category_id`, `featured_rank`, `tagline`,
`about` e `banner_url` em `stores`, classifica as 15 lojas atuais e destaca Amazon, Mercado Livre e Shopee.

## Tags

Em **Tags** (`/tags`) ficam todas as tags do catálogo com o total de produtos, a busca e o filtro por tema. Como as tags são muitas
e pulverizadas, só as marcadas como **principais** aparecem em `descontobom.com/tags` (em "Tags em alta", por tema e de A a Z); as
demais continuam com página própria e saem na busca de tags do site. Na edição de cada tag: principal, tema, posição em "Tags em
alta" (1 a 6), nome de exibição (ex.: "50% OFF"), cor, emoji, subtítulo (até 120), texto "Sobre a tag" (até 1.500) e até 6 tags
relacionadas. A aba **Temas** (`/tags/temas`) cria os grupos de "Explore por tema". A migração `0004_tag_identity.sql` é aplicada pelo
deploy (passo "Apply catalog migrations"): ela cria os 7 temas, marca 51 tags principais entre as com mais produtos e preenche os textos
das 6 em alta. **Não rode migrações deste diretório à mão com `d1 execute`**: elas não ficam registradas e o deploy seguinte falha.

## Especiais

Em **Especiais** (`/especiais`) ficam as páginas temáticas do site, em `descontobom.com/especiais/<slug>`. A listagem mostra
título, endereço, status, data da última alteração e **quantos itens estão sem oferta ativa** (sem publicação, publicação
removida do catálogo ou oferta expirada). Toda página nasce **rascunho**: no site ela responde 404 e só abre pelo botão
**Abrir prévia** (`?previa=<token>`, sem indexação e sem cache). Publicar exige título, endereço, descrição e ao menos 1 item;
"Voltar para rascunho" tira a página do ar sem apagar nada (não existe exclusão). Trocar o endereço de uma página publicada
pede confirmação: o link antigo deixa de funcionar.

Cada página é montada com **componentes**, que podem ser adicionados, reordenados, removidos e repetidos à vontade. A **Lista de
compras** tem grupos de itens, cada item com nome curto, descrição opcional e, se quiser, uma publicação fixada — buscada por nome
ou colando a URL `/promocao/<slug>`, mostrando foto, nome, loja, preço e estado da oferta. Dá para trocar a publicação sem perder
o item, e itens com publicação expirada ou removida aparecem destacados. **Ofertas selecionadas** é uma vitrine com título próprio
(obrigatório) e subtítulo opcional: até 12 publicações escolhidas à mão, cada uma com nome curto opcional (vazio usa o nome do
produto) e o motivo da escolha em até 80 caracteres. A mesma publicação não entra duas vezes; as ofertas são adicionadas pela
busca ou pela seleção múltipla e reordenadas pelas setas ou arrastando. Publicar exige ao menos 1 item de lista ou 1 oferta de
vitrine. Os identificadores de grupo, item e oferta **nunca mudam** ao editar ou reordenar: o site guarda o "já tenho" de cada
visitante por esses ids. Imagens (topo e Open Graph, 1200×630) vão para o R2 `CATEGORY_MEDIA` na pasta `especiais/`, servidas em
`/midia/especiais/<arquivo>`.

O bloco **Na página Especiais**, na coluna lateral do editor, decide como a página entra na home `/especiais` do site:
**Mostrar na página** (`listed`; desligado, a página continua no ar e no sitemap, só sai da lista), **Seção** (`list_section`:
Colégios `school`, Datas e presentes `date`, Por tema `theme` — o padrão de quem não escolhe), **Em alta** (`list_rank`: 1 é o
destaque, 2 e 3 completam o bloco "Em alta agora"; vazio fica de fora), **Nome curto** (`card_title`, até 40 caracteres, vazio
usa o título) e **Linha de apoio** (`card_note`, até 40). A **imagem do card** (`card_image_url`) é quadrada, 480×480 e até 40 KB:
o editor recorta no centro, reduz e converte para WebP no navegador antes de enviar, preservando fundo transparente.

**Como a imagem aparece no card** tem duas opções: *Foto (ocupa a lateral)* preenche a direita do card inteira, cortando as
bordas — deixe o produto no centro —, e *Ilustração (solta no canto)* mantém a arte de fundo transparente solta no canto de
baixo, sem corte. O tipo é detectado pela transparência do arquivo (sem canal alfa é foto) e pode ser trocado à mão; trocar sem
enviar outra imagem copia o arquivo no R2 com o nome novo e só então apaga o antigo. Como o card não tem coluna para isso, o
tipo vive no **nome do arquivo**: `<slug>-card-foto-<hash>.<ext>` é foto, `<slug>-card-<hash>.<ext>` é ilustração. Uma prévia
mostra o card como ele vai ficar nos dois casos. Duas páginas publicadas na mesma posição de "Em alta" rendem um aviso dizendo
quem já ocupa o lugar, mas não impedem de salvar. A listagem mostra a seção e a posição de cada página.

Ao **publicar** uma página listada sem nome curto, sem seção ou sem imagem do card, o editor mostra um aviso com o que falta —
a página vai ao ar do mesmo jeito. `publicar_pagina_especial` e `criar_pagina_especial` devolvem esse mesmo texto no campo
`warning` da resposta.

A migração `0008_special_pages.sql` (aplicada pelo deploy) cria `special_pages` e `special_components` no D1 do catálogo, e a
`0009_special_pages_home.sql` acrescenta as colunas da home (`list_section`, `list_rank`, `card_title`, `card_note`,
`card_image_url` e `listed`, que nasce em 1 para as páginas que já existiam);
o formato do JSON de configuração está em `site/docs/SCHEMA.md`.

## Canais e agendamento de envios

A seção **Canais** (`/canais`) substitui o antigo publicador em Go. Cada canal tem um tipo (hoje só Telegram), um destino (`@canal` ou ID do chat) e uma credencial (token do bot), cifrada com AES-GCM como as demais credenciais e nunca exibida depois de salva. O bot precisa ser administrador do canal.

Cada canal tem **agendamentos recorrentes**: dias da semana, horários (HH:MM, fuso de Brasília) e quantas ofertas enviar por horário. A tela do canal mostra uma agenda semanal. Cada agendamento escolhe a oferta **mais recente** ou **filtra** por categorias, tags, lojas, faixa de preço, desconto mínimo e ordem (mais recentes, maior desconto, menor preço). A idade máxima da oferta (padrão 48 h) evita enviar ofertas antigas quando não há novidades.

Um cron a cada minuto (`* * * * *`, no mesmo Worker) lê os agendamentos ativos e dispara os horários vencidos. `schedule_runs` garante um único disparo por horário, mesmo se o cron atrasar (tolerância de 10 minutos) ou rodar duas vezes. Uma oferta já enviada a um canal, ou que falhou duas vezes, não é escolhida de novo. O histórico (`send_log`, 90 dias) aparece na tela do canal. A mensagem segue o modelo do publicador antigo (foto da oferta, legenda e botão “Pegar Oferta”), sem o overlay de logo; se a imagem for recusada, o texto é enviado sozinho. As ofertas vêm do D1 do catálogo.

Para acrescentar outro canal (WhatsApp, por exemplo), implemente `ChannelAdapter` em `src/adapters.ts` e registre em `adapters`; agendamento, filtros e histórico não mudam.

Um horário só dispara se o cron rodar até 10 minutos depois dele no mesmo dia; horários perto da meia-noite não atravessam o dia.

### Fontes de cupons

As fontes usam `sources.type` (`descontos` ou `cupons`). Em um banco anterior a essa coluna, aplicar uma única vez `scripts/add-coupon-source.sql` antes do deploy do Manager. A Cuponomia começa desativada. O Spider coleta os cartões, usa o modelo de texto do OpenRouter e envia os resultados a `/api/spider/cupons` com sua chave. Cupons são guardados no D1 do catálogo (`CATALOG_DB`), no esquema `scripts/add-coupons.sql` do site; novos registros aguardam revisão em `/cupons`. O contador registra cópias no site, não resgates confirmados. Coletas posteriores preservam o estado de revisão e o contador.

Cada endereço de uma fonte de cupons tem uma loja escolhida pelo administrador (`source_urls.store_domain`). Para bancos anteriores à coluna, aplicar uma vez `scripts/add-source-url-store.sql`. Endereços sem loja são ignorados pelo Spider, e o recebimento confere a configuração atual para evitar atribuição incorreta durante alterações concorrentes.

## Fonte: Extensão do Chrome

Em **Fontes → Extensão do Chrome** (`/fontes/extensao-chrome`) cadastre quantas instalações quiser, cada uma com uma chave UUID própria que pode ser ativada/desativada independentemente; a chave fica criptografada no D1 e pode ser consultada de novo em "Ver chave". Cole a chave em Opções da extensão (`../chrome-extension/`, neste mesmo repositório) para conectá-la a este Manager.

A extensão captura, da aba ativa quando o usuário clica em "Ler oferta": o HTML renderizado (`document.documentElement.outerHTML`), um print PNG da página inteira (rola e cola os pedaços quando não cabe na tela), a própria imagem do produto (abre a URL do `og:image` como uma aba própria do navegador e lê os bytes com `fetch(location.href)` ali dentro — mesma origem, sem CORS; funciona mesmo em CDNs com antibot, ex.: Akamai, que bloqueiam qualquer requisição de servidor; mesma ideia do WebView da Spider no Android, só que com um navegador de verdade) e os itens relevantes do OpenGraph (`og:title`, `og:description`, `og:image`, `og:price:amount`, `product:price:amount` etc.) — antes de enviar, a extensão mostra uma prévia (imagem e título editável) para o usuário confirmar ou cancelar — e envia para `POST /api/extension/capture` com a chave no cabeçalho `x-api-key`. O link entra em uma fila própria (`discount_queue`, independente do Telegram/envio manual), processada pelo próprio Worker (`offer-pipeline.ts`, a cada minuto, até 2 itens por vez), sem depender de uma Spider conectada: lê o print com um modelo de visão do OpenRouter, valida preço e loja, classifica categorias/tags (igual `classify.ts::reclassify`, inclusive o endpoint de decisões quando `categoryModel` é um modelo Jev), gera descrição/SEO e detalhes estruturados (ficha técnica, destaques e instruções de uso — mesmo filtro anti-alucinação do Editor da Spider: só aceita valor/texto que apareça literalmente no título/descrição/condições extraídas) reaproveitando os prompts de `classify.ts`, resolve a imagem igual `ProductExtractor.kt::picture` (mesma ordem de prioridade, com uma exceção pra AliExpress — ver abaixo): usa a imagem já buscada pelo navegador do usuário (`image_key`) quando ela veio no envio — só sobe os bytes pro Firebase, sem baixar de novo; senão extrai do HTML capturado (a Amazon não tem `og:image` na página de produto; nesse caso extrai a foto real do `#landingImage`, mesma prioridade de atributos do extrator da Spider — `data-old-hires` > `data-a-dynamic-image` > `src`; outras lojas: lê o JSON-LD schema.org/Product da própria página — várias, ex. Natura, têm um `og:image` genérico de toda a marca, o logo, não o produto, mas o JSON-LD pensado pra rich snippets de busca tem a foto certa); AliExpress é uma exceção à ordem acima — roda antes até de confiar no `image_key`: og:type vem "activity" (não "product") e o `og:image` é um logo genérico fixo pra todo produto, sem JSON-LD, então um `image_key` capturado por uma extensão antiga (antes desse fix) podia ser o mesmo logo (publicação 2000037681, Smartwatch D20); como o CDN de imagem da AliExpress não bloqueia fetch de servidor (diferente da Magalu), extrai sempre do HTML capturado a primeira `<img class="aec-image mainImage--xxxxx">` do carrossel principal (sufixo de build que muda a cada deploy do front-end, casa só pela presença das duas classes) — só cai pro `image_key`/`og:image` se isso não achar nada; por último, se nada disso achou nada, espelha a URL do `og:image` no Firebase — e publica com `POST {siteUrl}/api/promotions` — o mesmo endpoint que a Spider usa, nunca grava direto no banco do catálogo. Todo link de afiliado segue a mesma regra do `ProductExtractor.kt`/`Publisher.kt` da Spider: **Shopee** e **AliExpress** não têm nada de útil no HTML (Shopee é um shell de JavaScript; AliExpress também bloqueia a leitura), então o Worker chama as mesmas APIs de afiliados da Spider com as credenciais de **Loja → Credenciais** (criptografadas): Shopee (`productOfferV2` via GraphQL, assinatura SHA256) devolve o `offerLink`; sem credenciais ou sem a API devolver um `offerLink` válido, a oferta **não é publicada** (fica com erro na fila) — nunca com o link de outro afiliado. AliExpress (`aliexpress.affiliate.productdetail.get`, assinatura HMAC-SHA256, com até duas tentativas em limite de chamadas transitório) devolve o `promotion_link`; aqui **sem bloqueio** — sem credenciais ou sem link, publica com a própria URL original, igual ao Android pra essa loja. Para as demais lojas é só transformação de texto, sem API (`Affiliate.apply()`): **Amazon** tem o ASIN extraído e canonizado pra `/dp/<asin>` antes de receber `?tag=` (`amazon_tag`); as demais lojas cadastradas na rede **Awin** (hoje KaBuM e C&A) têm a URL embrulhada no redirecionador `awin1.com/cread.php` com o `awinmid` do parceiro e o nosso `awinaffid`. Esses IDs (`amazon_tag`, `awin_publisher_id` etc.) não têm tela própria no Manager ainda — usam os mesmos valores-padrão hardcoded que a Spider usa quando `app_settings` não os sobrescreve (`Defaults.kt`). Exceções: **Mercado Livre** e **Magazine Luiza** não passam por aqui — o link de afiliado do Mercado Livre só uma Spider conectada consegue gerar (sessão logada + automação do navegador), e o CDN de imagens da Magalu (`a-static.mlcdn.com.br`/`m.magazineluiza.com.br`) é protegido por Akamai Bot Manager, que bloqueia qualquer requisição de servidor — confirmado direto no Worker, inclusive os domínios espelho que a própria Spider conhece; a extensão poderia buscar a imagem pelo navegador como faz para as demais lojas, mas o link de afiliado do Mercado Livre continua exigindo a Spider de qualquer forma, e a Magalu ficou na mesma fila por simplicidade (reavaliar se fizer sentido no futuro). Produtos dessas duas lojas entram direto na fila do Telegram/Spider (`telegram_source_queue`, `chat_id='__ext__:<id>'`) em vez do `discount_queue`; aparecem igual no histórico do popup e na tela de **Fontes → Extensão do Chrome**, só sem print/HTML/botão de tentar de novo (a Spider recrawleia a página sozinha). Simplificação atual: sem variantes thumb/cover de imagem (usa a mesma imagem nos dois slots). O HTML, o print e a imagem do produto ficam na própria `discount_queue` (chaves no bucket dedicado `DISCOUNT_UPLOADS`, prefixo `extensoes/` — separado do `CATEGORY_MEDIA` usado pela mídia de categorias/lojas/cupons, já que não é a mesma coisa) só para conferência em **Fontes → Extensão do Chrome**; nunca são expostos publicamente, só por uma rota autenticada do Manager, e são apagados automaticamente 30 dias após o item ser concluído (publicado ou com falha).

Desativar uma extensão específica impede que seus próximos envios sejam reservados para processamento (os já em processamento continuam até o fim); excluir exige desativar primeiro, como nas Spiders.

## Servidor MCP

Em **Integrações MCP** (`/integracoes/mcp`), dê um nome ao cliente, gere a chave e copie-a no momento da criação: o Manager guarda apenas o hash (tabela `mcp_api_keys`), e o texto não volta a ser exibido. Valem até 20 chaves ao mesmo tempo, uma por cliente; a tela lista nome, quando foi criada e o último uso (registrado no máximo a cada 5 minutos, para não escrever no D1 a cada requisição). Gerar uma chave não mexe nas outras, e revogar derruba só aquela. A conexão é `https://manager.descontobom.com/mcp` por Streamable HTTP, com `Authorization: Bearer <chave>`. Use um cliente MCP que aceite esse cabeçalho; a integração não implementa OAuth. São aceitas as versões 2025-03-26, 2025-06-18, 2025-11-25 e 2026-07-28.

- `criar_pagina_especial`: recebe título, descrição, personalização, SEO, grupos e itens, incluindo opcionalmente URLs de publicações do site, e os campos da home (`list_section`, `list_rank`, `card_title`, `card_note`, `listed`). Cria um rascunho com link de prévia; `publish: true` publica após as mesmas validações do editor. Imagens devem ser referências a arquivos já existentes em `/midia/especiais/`.
- `adicionar_publicacao_pagina_especial`: recebe ID da página, nome do grupo e URL ou slug de uma publicação do DescontoBom. Cria o grupo se necessário e evita repetir o mesmo produto no grupo.

Fora das páginas especiais:

- `enviar_desconto_para_fila`: recebe o endereço público de uma oferta na loja e o põe na mesma fila da tela **Envios** (`telegram_source_queue`, `chat_id = __manager__`), de onde uma Spider conectada o retira, abre a página e publica. A publicação não acontece na chamada. Recusa link do próprio DescontoBom, endereço interno ou malformado. O mesmo endereço aguardando ou em processamento não entra duas vezes: a resposta traz `duplicate: true` com o envio que já existe.

A chave dá permissão para alterar páginas especiais, inclusive publicadas. Revogue-a na mesma tela se não for mais necessária ou tiver sido exposta.

A chave única anterior (`app_settings.mcp_api_key_sha256`) foi migrada pelo `schema.sql` para `mcp_api_keys` com o nome "Chave anterior" e continua valendo.

A edição de páginas especiais também está disponível pelas ferramentas:

- `obter_pagina_especial`: lista as páginas ou retorna dados, grupos, itens e ofertas por ID ou slug.
- `atualizar_pagina_especial`: modifica parcialmente textos, nota, cor, SEO e os campos da home (`list_section`, `list_rank`, `card_title`, `card_note`, `listed`); o campo que não vier fica como está e `list_rank: null` tira a página de "Em alta agora". Seção fora da lista, posição fora de 1–3 ou texto acima de 40 caracteres são recusados sem gravar nada. `expected_updated_at` protege contra alterações concorrentes. Slug e status não são alterados — o status é trabalho de `publicar_pagina_especial`.
- `enviar_imagem_especial`: envia `content` em base64, sem `data:`, para o topo (`hero`), o Open Graph (`og`), o card da home (`card`, 480×480, até 40 KB) ou o fundo da página (`background`, até 500 KB). Aplica os mesmos limites de formato e dimensões do editor; `alt` é aceito somente para `hero`. No `card`, `tipo` (`foto` ou `ilustracao`, somente para esse `kind`) decide se a imagem ocupa a lateral do card ou fica solta no canto; sem ele vale a transparência do arquivo, e a resposta traz o `tipo` usado.
- `salvar_item_pagina_especial`: cria ou edita um item; conserva `item_id` e permite vincular ou desvincular a publicação. Age apenas em listas de compras.
- `salvar_ofertas_selecionadas_pagina_especial`: cria ou edita uma vitrine **Ofertas selecionadas**. Recebe `page_id`, `title`, `subtitle` opcional, `layout` opcional e `offers` (até 12 itens `{publication, name?, note?}`, sem repetir publicação). Sem `component_id` cria o componente no fim da página ou na `position` pedida, e `title` e `offers` são obrigatórios. Com `component_id` edita a vitrine existente: **o campo que não vier fica como está** — `{page_id, component_id, layout}` troca só a diagramação —, `subtitle` vazio limpa o subtítulo e `offers`, quando vem, substitui a lista inteira na ordem enviada, preservando o `id` das ofertas que continuam na vitrine. `layout` aceita `cards`, `highlight`, `grid`, `ranking`, `single` e `band`; valor fora da lista é recusado sem gravar nada. A resposta traz `layout` e um `warning` quando a quantidade foge da faixa ideal da diagramação. Se alguma publicação não existir, nada é gravado e a mensagem diz quais faltaram. `expected_updated_at` protege contra alterações concorrentes.
- `salvar_ofertas_dinamicas_pagina_especial`: cria ou edita um componente **Ofertas dinâmicas** — em vez de ofertas escolhidas à mão, ele guarda um filtro (`term`, `tags` + `tags_mode`, `category`) e mostra o que atende a ele no momento em que a página é montada. Aceita ainda `sort` (`recent`, `discount`, `price`), `limit` (1 a 12), `layout` (os seis das ofertas selecionadas) e `position`. Sem `component_id` cria e exige `title` e ao menos um filtro; com `component_id` edita, e o campo ausente fica como está — `term: ""`, `tags: []` ou `category: ""` limpam aquele filtro, e ficar sem nenhum é recusado. Slug de tag ou categoria inexistente é recusado sem gravar, com sugestões parecidas. A resposta traz a config gravada, as ofertas que entrariam agora (sem descontar as que já aparecem em outro componente da página) e um `warning` quando não há nenhuma, quando a quantidade foge do ideal da diagramação ou quando o filtro sai caro para o banco.
- `buscar_tags_categorias`: procura tags e categorias por nome ou slug e devolve `slug`, `name` e `total_products`, até 20. É como descobrir o slug certo antes de montar o filtro de um componente dinâmico.
- `publicar_pagina_especial`: põe no ar uma página que já existe, ou tira dela. Recebe `page_id` **ou** `slug` e `status` (`published` ou `draft`). Publicar aplica as mesmas conferências do editor (título, endereço válido, descrição e ao menos 1 item ou oferta) e recusa sem gravar quando falta algo; `published_at` guarda a primeira publicação e não muda ao republicar. Pedir o status atual devolve `changed: false` sem tocar no banco. A resposta traz `url` (publicada) ou `preview_url` (rascunho). `expected_updated_at` protege contra alterações concorrentes.
- `remover_componente_pagina_especial`: apaga um componente inteiro (`page_id` + `component_id`) e renumera os que sobram a partir de 0. A remoção leva junto tudo o que o componente guardava e **não tem desfazer**: um componente que ainda tem itens ou ofertas só sai com `force: true`, e a recusa diz quantos seriam perdidos. Devolve o que foi removido, os componentes restantes e um `warning` quando a página publicada fica sem item nenhum. `expected_updated_at` protege contra alterações concorrentes.
- `buscar_publicacoes`: pesquisa ofertas por texto ou endereço, com loja e limite opcionais (até 20).
- `buscar_publicacoes_catalogo`: lista as publicações atuais, com filtros opcionais combináveis `q` (nome), `category` (slug ou ID), `tags` (até 8 slugs, todas obrigatórias) e `status` (`active` ou `expired`, valor gravado). A resposta traz `state` calculado pela validade e pela última conferência, que pode diferir de `status`. `limit` vai de 1 a 20; envie `next_cursor` como `cursor` com os mesmos filtros para continuar. Busca textual usa FTS e os demais filtros aproveitam os índices existentes, sem criar tabelas.

Somente o envio de imagem aceita requisições de até 750 KiB; as demais continuam limitadas a 128 KiB. As ferramentas de consulta são marcadas como somente leitura.

O fundo da página especial pode ser definido na criação ou atualização com `page_background_color` (#RRGGBB), `page_background_image_url` (mídia em `/midia/especiais/`), `page_background_repeat` (`repeat` ou `no-repeat`), `page_background_position_x` (`left`, `center`, `right`) e `page_background_position_y` (`top`, `center`, `bottom`). Estes campos são independentes de `background_color`, usado no topo e no card. A imagem também pode ser enviada com `enviar_imagem_especial`, usando `kind: background`.

O cabeçalho aceita na criação e edição os campos `hero_content_background_color` (#RRGGBB), `hero_content_background_image_url` (mídia em `/midia/especiais/`), `hero_content_background_style` (`ruled`, `solid` ou `fade` (transição suave para a imagem)) e `hero_image_placement` (`right`, `left`, `top`, `bottom`). A imagem de fundo do texto pode ser enviada por `enviar_imagem_especial` com `kind: hero_background` (JPG, PNG ou WebP, até 500 KB). A imagem recebe uma camada de contraste; campos omitidos mantêm o desenho padrão.

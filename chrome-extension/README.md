# Extensão do Chrome — DescontoBom

Extensão privada (Manifest V3), instalada manualmente, que envia o produto da aba atual para o DescontoBom Manager processar e publicar. Diretório deste mesmo repositório (`manager/chrome-extension/`); não é publicada na Chrome Web Store.

## O que ela faz

Ao clicar no ícone da extensão em uma página de produto e depois em **Ler e enviar oferta**, ela captura, só daquela aba:

- o HTML renderizado (`document.documentElement.outerHTML`, até 2 MB);
- um print PNG da página inteira, não só o que está visível: o service worker (`src/background.js`) rola a página em pedaços, tira um print de cada um (`chrome.tabs.captureVisibleTab`, respeitando o limite do Chrome de ~2 capturas por segundo — por isso páginas longas levam alguns segundos a mais) e cola tudo num canvas único; se a imagem final passar do limite de envio, ela é reduzida até caber. A altura coberta por cada print é medida do próprio PNG (largura/altura em pixels ÷ `devicePixelRatio`), não de `window.innerHeight`: no Firefox for Android a captura ignora o zoom da página e pega menos do que o navegador exibe, e confiar na medida da página deixava faixas inteiras sem captura. Pelo mesmo motivo, quando o conteúdo é mais largo do que cabe num print a página é encolhida com `transform: scale` durante a captura. O cabeçalho fixo é escondido enquanto os prints são tirados (ele cobriria a mesma faixa em toda parada da rolagem), com exceção de barras que mostram preço — em algumas lojas é ali que o preço fica;
- a própria imagem do produto (`og:image`): o service worker abre a URL da imagem numa aba própria em segundo plano e injeta um `fetch(location.href)` ali dentro — mesma origem, sem CORS — lendo os bytes direto como a página os vê. Isso existe porque algumas CDNs de imagem (ex.: a da Magazine Luiza, Akamai Bot Manager) bloqueiam qualquer requisição feita de um servidor (inclusive deste Manager), mas aceitam um navegador de verdade; é a mesma ideia do WebView que o app Android usa para isso, só que num navegador em vez de escondido dentro do app. Essa etapa é o motivo das permissões `tabs` e `<all_urls>` abaixo;
- os itens relevantes do OpenGraph/Twitter Card (`og:title`, `og:description`, `og:image`, `og:price:amount`, `product:price:amount`, `twitter:*`, até 20 itens).

e envia tudo para `POST {Manager}/api/extension/capture`, autenticada por uma chave UUID própria desta instalação (cabeçalho `x-api-key`). Nenhum outro dado da navegação é lido ou enviado; a captura da página (HTML/print/OpenGraph) só acontece quando o usuário clica no ícone e depois em "Ler e enviar oferta" (permissão `activeTab`). As permissões `tabs` e `host_permissions: <all_urls>` existem só para a busca da imagem do produto (abrir a aba da URL da imagem em segundo plano e injetar o `fetch` nela, de qualquer domínio) — não são usadas para ler ou monitorar outras abas/sites.

Ler e enviar são a mesma ação: a prévia (imagem, título e, no Mercado Livre, o link de afiliado) aparece assim que a leitura termina e fica na tela durante o envio.

No Mercado Livre o envio exige o link de afiliado, que é gerado pela API da barra de afiliados da própria loja (`POST /affiliate-program/api/v2/stripe/user/links`, com a sessão de afiliado do navegador). Sem esse link a oferta não é enviada — publicar com a URL crua perderia a comissão.

## Configurar

1. No Manager, abra **Fontes → Extensão do Chrome** e cadastre uma nova extensão (um nome, ex.: o notebook ou a pessoa que vai usá-la). Copie a chave UUID gerada.
2. Instale a extensão (veja abaixo) e abra **Opções** (clique com o botão direito no ícone → Opções, ou pelo link no popup).
3. Cole a chave e salve. O endereço do Manager já vem preenchido com a produção; só altere se estiver testando um ambiente próprio.

Várias instalações podem usar chaves diferentes; cada uma pode ser ativada/desativada independentemente em **Fontes → Extensão do Chrome**, sem afetar as demais.

## Instalar manualmente

Baixe o zip mais recente em [Releases do repositório](../../../releases) (tags `ext-v*`) ou no artefato do último workflow "Distribuir extensão do Chrome" em Actions:

1. Extraia o zip em uma pasta.
2. Abra `chrome://extensions`.
3. Ative o **Modo de desenvolvedor** (canto superior direito).
4. Clique em **Carregar sem compactação** e selecione a pasta extraída.

(Em versões recentes do Chrome também é possível arrastar o `.zip` direto para `chrome://extensions` com o Modo de desenvolvedor ativado.)

## Desenvolvimento local

Não há build: é JavaScript puro. Para testar mudanças, edite os arquivos e clique em **Recarregar** no card da extensão em `chrome://extensions`. Para apontar para um Manager local, configure o endereço em Opções (ex.: `http://localhost:8787`).

## CI/CD

`.github/workflows/distribute-chrome-extension.yml` (na raiz do repositório `manager`) roda a cada push em `main` que toque `chrome-extension/**`: grava a versão `1.0.<número da execução>` em `manifest.json`, empacota `manifest.json`, `icons/` e `src/` em um zip, publica o zip como artefato do workflow e cria uma Release no GitHub (tag `ext-v<versão>`) com o mesmo zip anexado.

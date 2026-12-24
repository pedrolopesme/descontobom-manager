# Extensão do Chrome — DescontoBom

Extensão privada (Manifest V3), instalada manualmente, que envia o produto da aba atual para o DescontoBom Manager processar e publicar. Diretório deste mesmo repositório (`manager/chrome-extension/`); não é publicada na Chrome Web Store.

## O que ela faz

Ao clicar no ícone da extensão em uma página de produto e depois em **Enviar oferta**, ela captura, só daquela aba:

- o HTML renderizado (`document.documentElement.outerHTML`, até 2 MB);
- um print PNG da página inteira, não só o que está visível: o service worker (`src/background.js`) rola a página em pedaços, tira um print de cada um (`chrome.tabs.captureVisibleTab`, respeitando o limite do Chrome de ~2 capturas por segundo — por isso páginas longas levam alguns segundos a mais) e cola tudo num canvas único; se a imagem final passar do limite de envio, ela é reduzida até caber. Elementos fixos/sticky (ex.: cabeçalho fixo) podem aparecer repetidos em cada pedaço — limitação conhecida dessa técnica sem usar o Chrome DevTools Protocol;
- os itens relevantes do OpenGraph/Twitter Card (`og:title`, `og:description`, `og:image`, `og:price:amount`, `product:price:amount`, `twitter:*`, até 20 itens).

e envia tudo para `POST {Manager}/api/extension/capture`, autenticada por uma chave UUID própria desta instalação (cabeçalho `x-api-key`). Nenhum outro dado da navegação é lido ou enviado; a extensão só age quando o usuário clica no ícone (permissão `activeTab`, sem acesso amplo a todos os sites).

No Manager, o produto entra numa fila própria (não a do Telegram/envio manual) e é processado pelo próprio Worker (sem precisar de uma Spider conectada): classificação por IA, descrição/SEO e publicação direto em `descontobom.com/api/promotions`. Exceção: Mercado Livre precisa de uma Spider conectada (o link de afiliado só ela consegue gerar), então esses produtos entram na fila do Telegram/Spider em vez disso. Veja `../backoffice/README.md`, seção "Fonte: Extensão do Chrome".

O popup mostra a versão instalada (`vX.Y.Z`, no canto superior direito) e, logo abaixo do botão, uma lista rápida com os últimos envios feitos por esta chave: título/loja, status (Aguardando, Processando, Publicado, Falhou) e um link para a oferta publicada quando já houver uma (`GET /api/extension/submissions`, mesma autenticação por `x-api-key`). A lista atualiza sozinha após cada envio e tem um botão "⟳" para atualizar na hora.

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

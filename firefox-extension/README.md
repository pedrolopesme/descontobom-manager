# Extensão do Firefox — DescontoBom

Porte do Manifest V3 de `../chrome-extension/` para o Firefox. Mesmo código-fonte (`src/*.js`, `src/*.html` são cópias idênticas, exceto o texto do próprio título em `options.html`), só muda o `manifest.json` (chaves específicas do Firefox) — ver "Manutenção" abaixo. Privada, instalada manualmente; não é publicada na loja de complementos da Mozilla (AMO) de forma listada.

## Por que dá pra portar sem reescrever nada

A extensão já só usa APIs padrão do WebExtensions (`tabs`, `scripting`, `storage`, `runtime`) chamadas via `chrome.*` com `await`/Promise — o Firefox expõe `chrome.*` como alias de `browser.*` por compatibilidade, então o mesmo código roda sem adaptação. Conferido contra a base de compatibilidade oficial (MDN/browser-compat-data): `tabs.captureVisibleTab`, `tabs.create/update/onUpdated` e `scripting.executeScript` são suportados no Firefox (desktop e Android) desde versões bem antigas — nada do que esta extensão faz depende de API só-Chrome.

## Diferenças do manifest.json em relação ao Chrome

- **`background`**: tem `"scripts": ["src/background.js"]` **e** `"service_worker": "src/background.js"` ao mesmo tempo — é o padrão cross-browser oficial (ver [MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background#cross-browser_manifest_v3_background_scripts)). O Firefox não suporta `service_worker` de verdade (roda como "event page" normal usando `scripts`); o Chrome ignora `scripts` em MV3 e usa `service_worker`. Mesmo arquivo nos dois casos.
- **`browser_specific_settings.gecko`**: `id` (identificador próprio do complemento, exigido pelo Firefox) e `strict_min_version: "109.0"` (primeira versão com MV3). `gecko_android` replica o mesmo mínimo pro Firefox for Android.
- Sem `minimum_chrome_version` (só faz sentido no Chrome).

## O que ela faz

Igual ao `../chrome-extension/README.md` descreve — print da página inteira, busca da imagem do produto numa aba própria em segundo plano (bypassa CDNs com antibot, ex.: Akamai), OpenGraph + JSON-LD schema.org/Product, prévia antes de enviar. Nenhuma lógica mudou no porte.

## Instalar manualmente

### Desktop (teste rápido, não persiste)

1. Abra `about:debugging#/runtime/this-firefox`.
2. Clique em **Carregar complemento temporário** e selecione `manager/firefox-extension/manifest.json` direto do repositório (sem baixar nem extrair nada — igual o "Carregar sem compactação" do Chrome, só que apontando pro arquivo `manifest.json` em vez da pasta).
3. Some ao fechar o Firefox — repita o passo 2 depois de reabrir. Pra testar o zip publicado em vez do código local (ex.: conferir o que vai pra release), baixe-o em [Releases do repositório](../../../releases) (tags `ext-ff-v*`), extraia e selecione o `manifest.json` de dentro da pasta extraída.

### Android

Diferente do desktop, o Firefox for Android **não tem um jeito de carregar uma pasta solta direto no aparelho**. Duas opções:

- **Para desenvolvimento**: `web-ext run -t firefox-android` (pacote `web-ext` da Mozilla), conectado ao aparelho via ADB/USB a partir de um computador — instala temporariamente pra uma sessão de depuração.
- **Para uso contínuo**: submeter o `.zip` como complemento "unlisted" (não listado) em [addons.mozilla.org](https://addons.mozilla.org/developers/) — validação automática leve, gratuita, devolve um `.xpi` assinado que se instala normalmente (via link, ou "Instalar complemento de arquivo") tanto no desktop quanto no Android, sem precisar do Modo de desenvolvedor. **Ainda não automatizado neste repositório** (precisaria de credenciais de API da AMO, `JWT issuer`/`secret`, configuradas como secrets do GitHub).

Na interface do Firefox for Android o ícone não fica numa barra de ferramentas — aparece dentro do menu "Extras"/Add-ons, e o popup abre como uma camada cobrindo a tela inteira em vez de um menu pequeno ancorado no ícone.

## Configurar

Igual ao Chrome: no Manager, abra **Fontes → Extensão do Chrome** (mesma fila/tabela pras duas extensões — o backend não distingue por navegador) e cadastre uma chave; cole em Opções desta extensão.

## Desenvolvimento local

Sem build. Edite os arquivos e clique em **Recarregar** no `about:debugging` (ou em `chrome://extensions` pro lado Chrome). Para apontar pra um Manager local, configure o endereço em Opções (ex.: `http://localhost:8787`).

## Manutenção: manter em sincronia com `../chrome-extension/`

`src/background.js`, `src/popup.js`, `src/popup.html`, `src/options.js` e `src/shared.js` são **cópias idênticas** dos arquivos equivalentes em `../chrome-extension/src/` (só `src/options.html` tem uma linha diferente, o nome do navegador no próprio título da página). Não há build nem symlink — ao mudar algo em um dos dois diretórios que não seja específico de um navegador só, replique a mesma mudança no outro. `diff -rq chrome-extension firefox-extension` deve mostrar só `manifest.json` e `src/options.html` como diferentes; qualquer outra diferença é sinal de que ficaram fora de sincronia.

## CI/CD

`.github/workflows/distribute-firefox-extension.yml` (na raiz do repositório `manager`) roda a cada push em `main` que toque `firefox-extension/**`: grava a versão `1.0.<número da execução>` em `manifest.json`, empacota `manifest.json`, `icons/` e `src/` em um zip, publica o zip como artefato do workflow e cria uma Release no GitHub (tag `ext-ff-v<versão>`) com o mesmo zip anexado. Não assina o pacote — só gera o `.zip` pra carregar manualmente (ver "Instalar manualmente" acima).

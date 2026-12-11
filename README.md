# Descontobom Manager

Monorepo que substitui os serviços Go (`promotions-finder`, `products-retriever`, `publisher`) por um app Android de uso próprio e uma API mínima de configuração.

```
manager/
├── android/   App Kotlin + Compose. Botão Start: busca ofertas → lê produtos → publica no site
└── api/       Cloudflare Worker + D1. Guarda configurações (crawlers ligados/desligados, URLs, tags de afiliado)
```

## Como o app funciona

1. **Crawlers** (Promobit, Pelando, Pechinchou, Achadinhos, Divulgador Inteligente) devolvem links de lojas. Cada um pode ser desligado na API.
2. **Leitura do produto**: um extrator único lê JSON-LD (schema.org/Product) ou OpenGraph da página da loja. Ele troca os 15 crawlers de loja do Go. Aplica o link de afiliado (Amazon tag, Awin para Kabum e C&A).
3. **Publicação**: `POST {site}/api/promotions` com `x-api-key`. A loja é achada em `GET {site}/api/stores`, pelo domínio.

Roda como serviço em primeiro plano, então continua com a tela apagada. URLs já vistas ficam em arquivo local e são ignoradas por `dedupe_days` dias.

### Simplificações em relação ao Go

- Sem ChatGPT: descrição e SEO vêm da própria página da loja. Tags e categorias seguem vazias.
- Sem Firebase nem imagem com overlay: o site recebe a URL original da imagem.
- Sem Telegram (ainda).
- APIs de Amazon, AliExpress e Shopee não são usadas; essas lojas dependem de o HTML trazer JSON-LD. Pode falhar em algumas.

## Rodando

### API
```bash
cd api && npm install
npx wrangler d1 create descontobom-manager     # copie o database_id para wrangler.jsonc
npm run db:init
npx wrangler secret put API_KEY
npm run deploy
```
Local: crie `.dev.vars` com `API_KEY=...`, rode `npm run db:init:local` e `npm run dev`.

Rotas (todas em `/config` exigem `x-api-key`):

| Método | Rota | Corpo |
|---|---|---|
| GET | `/health` | — |
| GET | `/config` | — |
| PUT | `/config/crawlers/:name` | `{enabled?, urls?, call_interval_ms?, max_pages?}` |
| PUT | `/config/settings` | `{ "chave": "valor" }` |

Settings: `dedupe_days`, `max_products_per_run`, `amazon_tag`, `awin_publisher_id`, `publish_enabled`.

### App
Abra `android/` no Android Studio, ou:
```bash
cd android && ./gradlew test assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
No app, as abas **Crawlers** e **Manual** separam a execução automática da publicação por link. A gestão de publicações é feita no Manager web.

No app, **Configurar**: URL e chave da API de configuração, URL do site e chave `x-api-key` do site. Sem a API de configuração, o app usa os padrões de `Defaults.kt`.

## Conexão de Spiders

No Manager web, cadastre uma Spider em **Spiders** e copie a chave exibida. No app Android, informe-a em **Configurar Spider**. O app busca as configurações ao abrir, antes de executar e a cada 15 segundos durante a execução; Spider desativada, chave inválida ou falha de conexão impedem o processamento. Configure as credenciais e opções de lojas e fontes no backoffice antes de executar.

## Distribuição Android

O workflow `.github/workflows/distribute-android.yml` compila e assina o APK a cada push na `main` e o distribui pelo Firebase App Distribution ao grupo `spider`. Ele também pode ser executado manualmente no Actions. O código de versão cresce com o número da execução.

A distribuição usa a chave exclusiva em `~/.android/descontobom-spider-release.jks`; a senha foi salva no Chaves do macOS como `descontobom-spider-release-signing`. Guarde um backup seguro da chave e da senha: versões assinadas com outra chave não atualizam as instalações existentes. A primeira instalação da versão distribuída substitui a versão de desenvolvimento somente após desinstalá-la, e a Spider precisará ser configurada novamente.

Configure no GitHub Actions os secrets `SPIDER_KEYSTORE_BASE64`, `SPIDER_KEYSTORE_PASSWORD`, `SPIDER_KEY_ALIAS`, `SPIDER_KEY_PASSWORD` e `SPIDER_FIREBASE_SERVICE_ACCOUNT`; a conta de serviço precisa ter permissão para distribuir versões no projeto Firebase. Nunca versione os valores nem o keystore.

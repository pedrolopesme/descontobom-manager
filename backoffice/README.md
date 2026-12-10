# Backoffice do DescontoBom Manager

Worker com interface web protegida por autenticação HTTP Basic e D1 próprio. Gerencia o estado das lojas, das fontes e dos endereços de cada fonte. O Android continua usando sua configuração local: a integração com o backoffice será feita posteriormente. Os padrões iniciais vêm do código do Android, não das escolhas eventualmente salvas no aparelho.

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

CREATE TABLE IF NOT EXISTS stores (domain TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
CREATE TABLE IF NOT EXISTS sources (name TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), type TEXT NOT NULL DEFAULT 'descontos' CHECK(type IN ('descontos','cupons')));
CREATE TABLE IF NOT EXISTS source_urls (source TEXT NOT NULL REFERENCES sources(name), url TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), store_domain TEXT REFERENCES stores(domain), PRIMARY KEY(source,url));

-- Padrões iniciais do aplicativo; nunca sobrescrevem ajustes salvos.
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('amazon.com.br','Amazon',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('aliexpress.com','AliExpress',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('casasbahia.com.br','Casas Bahia',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('nike.com.br','Nike',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('magazineluiza.com.br','Magazine Luiza',0);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('kabum.com.br','Kabum',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('shopee.com.br','Shopee',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('mercadolivre.com','Mercado Livre',0);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('netshoes.com.br','Netshoes',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('centauro.com.br','Centauro',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('cea.com.br','CEA',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('lojasrenner.com.br','Renner',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('natura.com.br','Natura',1);
INSERT OR IGNORE INTO stores(domain,name,enabled) VALUES('lg.com','LG',1);
-- Fonte de cupons permanece desativada até ser habilitada no Manager.
INSERT OR IGNORE INTO sources(name,enabled,type) VALUES('cuponomia',0,'cupons');
INSERT OR IGNORE INTO source_urls(source,url,enabled,store_domain) VALUES('cuponomia','https://www.cuponomia.com.br/desconto/mercado-livre',1,'mercadolivre.com');
INSERT OR IGNORE INTO sources(name,enabled) VALUES('promobit',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/aliexpress/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/amazon/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/casas-bahia/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/cea/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/centauro/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/kabum/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/magazine-luiza/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/mercado-livre/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/natura/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/netshoes/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/nike/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/lojas-renner/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/loja/shopee/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/eletronicos-audio-e-video/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/cameras-filmadoras-e-drones/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/smartphones-tablets-e-telefones/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/informatica/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/games/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/aplicativos-e-software//',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/eletroportateis/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/moveis-e-decoracao/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/cama-mesa-e-banho/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/livros/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/eletrodomesticos/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/utensilios-domesticos/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/bebes-e-criancas/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/brinquedos-e-hobbies/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/perfumes-e-beleza/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/saude-e-higiene/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/esporte-e-lazer/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/suplementos-e-fitness/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/supermercado-e-delivery/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/livros-ebooks-e-ereaders/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/ferramentas-e-jardim/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/casa-e-construcao/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/pecas-e-acessorios-para-automoveis/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/viagem/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/petshop/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/selecao/doubleeleven/',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('promobit','https://www.promobit.com.br/promocoes/papelaria-e-material-de-escritorio/',0);
INSERT OR IGNORE INTO sources(name,enabled) VALUES('pelando',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/recentes',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/comentadas',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/mais-quentes',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/pt.aliexpress.com?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/amazon.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/casasbahia.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/cea.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/centauro?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/kabum.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/magazineluiza.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/mercadolivre.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/netshoes.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/nike.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/lojasrenner.com.br?tab=deals',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pelando','https://www.pelando.com.br/cupons-de-descontos/shopee.com.br?tab=deals',0);
INSERT OR IGNORE INTO sources(name,enabled) VALUES('pechinchou',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('pechinchou','http://admin2.pechinchou.com.br/api/v2/produto/listar_produtos_por_opcao_cliente_v3/home/',1);
INSERT OR IGNORE INTO sources(name,enabled) VALUES('achadinhos',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('achadinhos','https://achadinhosimperdiveis.com.br/api/site/products',1);
INSERT OR IGNORE INTO sources(name,enabled) VALUES('divulgadorinteligente',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=amagadaspromos&start=1&limit=20',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=promosdamylla&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=euquerosuperofertas&start=1&limit=20',1);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=ofertaseachadosdaweb&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=dicasdaaviih&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=grazinr&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=megaofertaxpres&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=achadinhoshomedecor&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=promosdafamilia&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=promosdodanilo&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=eessentialsstore&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=melhoresofertasdalully&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=achadinhosdricka&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=minhastopofertas&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=Casa_enxuta&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=cacaofertas&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=megaachadinhosnobre&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=achadinhosdiversosdaglaci&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=ofertinhas&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=portobusca&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=pegarofertaa&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=nanibabybaby&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=tabaratotalita&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=descontopremiado&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=acheiofertasonline&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=hojetempromocao&start=1&limit=20',0);
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('divulgadorinteligente','https://api.divulgadorinteligente.com/api/products?sitename=promosdehojebr&start=1&limit=20',1);

-- Configurações do Android no backoffice. Segredos são criptografados no Worker.
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Chaves de acesso ao servidor MCP (/mcp). Várias ao mesmo tempo, uma por cliente: só o SHA-256 é guardado,
-- o texto da chave aparece uma única vez na tela que a gerou. Revogar apaga a linha.
CREATE TABLE IF NOT EXISTS mcp_api_keys (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used TEXT);
-- Migração da chave única anterior (app_settings.mcp_api_key_sha256): continua valendo, agora com nome.
INSERT OR IGNORE INTO mcp_api_keys(id,name,key_hash,created_at) SELECT 'legada','Chave anterior',value,strftime('%Y-%m-%dT%H:%M:%SZ','now') FROM app_settings WHERE key='mcp_api_key_sha256';
DELETE FROM app_settings WHERE key='mcp_api_key_sha256';
CREATE TABLE IF NOT EXISTS store_options (domain TEXT PRIMARY KEY REFERENCES stores(domain), max_products INTEGER NOT NULL DEFAULT 0, window_minutes INTEGER NOT NULL DEFAULT 60, vision_mode INTEGER CHECK(vision_mode IN (0,1) OR vision_mode IS NULL), vision_timings TEXT);
-- Origem da imagem das publicações por loja (ordem e liga/desliga); sem linhas = padrão api > opengraph > screenshot.
CREATE TABLE IF NOT EXISTS store_image_sources (domain TEXT NOT NULL REFERENCES stores(domain), source TEXT NOT NULL CHECK(source IN ('api','opengraph','screenshot')), position INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), PRIMARY KEY(domain,source));
CREATE TABLE IF NOT EXISTS custom_source_urls (source TEXT NOT NULL, url TEXT NOT NULL, PRIMARY KEY(source,url), FOREIGN KEY(source,url) REFERENCES source_urls(source,url));
CREATE TABLE IF NOT EXISTS spiders (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at TEXT NOT NULL, last_seen TEXT);

CREATE TABLE IF NOT EXISTS spider_keys (spider_id TEXT PRIMARY KEY REFERENCES spiders(id), encrypted_key TEXT NOT NULL);

-- Comandos persistentes e último estado informado pelo aplicativo.
CREATE TABLE IF NOT EXISTS spider_control (spider_id TEXT PRIMARY KEY REFERENCES spiders(id), command_id TEXT, command TEXT CHECK(command IN ('start','stop') OR command IS NULL), reported_state TEXT, reported_at TEXT);

-- Canais de envio de ofertas (hoje só Telegram; o campo kind permite acrescentar WhatsApp etc. sem migração).
CREATE TABLE IF NOT EXISTS channels (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, target TEXT NOT NULL, credential TEXT, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at TEXT NOT NULL);
-- Agendamento recorrente: dias da semana (0=domingo) e horários HH:MM no fuso America/Sao_Paulo. filters é JSON.
CREATE TABLE IF NOT EXISTS send_schedules (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE, name TEXT NOT NULL, days TEXT NOT NULL, times TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'latest' CHECK(mode IN ('latest','filtered')), filters TEXT NOT NULL DEFAULT '{}', item_count INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_send_schedules_channel ON send_schedules(channel_id);
-- Garante que cada horário dispare uma única vez, mesmo se o cron atrasar ou rodar duas vezes.
CREATE TABLE IF NOT EXISTS schedule_runs (schedule_id INTEGER NOT NULL, slot TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(schedule_id, slot));
CREATE TABLE IF NOT EXISTS send_log (id INTEGER PRIMARY KEY AUTOINCREMENT, schedule_id INTEGER, channel_id INTEGER NOT NULL, product_id TEXT, slug TEXT, name TEXT, status TEXT NOT NULL, detail TEXT, sent_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_send_log_channel ON send_log(channel_id, id DESC);
-- Exclusões feitas no painel: impedem que os padrões iniciais acima voltem a cada deploy.
CREATE TABLE IF NOT EXISTS deleted_source_urls (source TEXT NOT NULL, url TEXT NOT NULL, PRIMARY KEY(source,url));
CREATE TABLE IF NOT EXISTS deleted_sources (name TEXT PRIMARY KEY);
DELETE FROM custom_source_urls WHERE EXISTS (SELECT 1 FROM deleted_source_urls d WHERE d.source=custom_source_urls.source AND d.url=custom_source_urls.url) OR source IN (SELECT name FROM deleted_sources);
DELETE FROM source_urls WHERE EXISTS (SELECT 1 FROM deleted_source_urls d WHERE d.source=source_urls.source AND d.url=source_urls.url) OR source IN (SELECT name FROM deleted_sources);
DELETE FROM sources WHERE name IN (SELECT name FROM deleted_sources);

-- Limites de ofertas identificadas por execução da Spider (zero = sem limite).
CREATE TABLE IF NOT EXISTS source_limits (source TEXT PRIMARY KEY REFERENCES sources(name) ON DELETE CASCADE, max_offers INTEGER NOT NULL DEFAULT 0 CHECK(max_offers BETWEEN 0 AND 100000));
CREATE TABLE IF NOT EXISTS source_url_limits (source TEXT NOT NULL, url TEXT NOT NULL, max_offers INTEGER NOT NULL DEFAULT 0 CHECK(max_offers BETWEEN 0 AND 100000), PRIMARY KEY(source,url), FOREIGN KEY(source,url) REFERENCES source_urls(source,url) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS spider_schedules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, days TEXT NOT NULL, time TEXT NOT NULL, creation_key TEXT UNIQUE, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)));
CREATE TABLE IF NOT EXISTS spider_schedule_spiders (schedule_id INTEGER NOT NULL REFERENCES spider_schedules(id) ON DELETE CASCADE, spider_id TEXT NOT NULL REFERENCES spiders(id) ON DELETE CASCADE, PRIMARY KEY(schedule_id,spider_id));
CREATE TABLE IF NOT EXISTS spider_schedule_runs (schedule_id INTEGER NOT NULL REFERENCES spider_schedules(id) ON DELETE CASCADE, spider_id TEXT NOT NULL REFERENCES spiders(id) ON DELETE CASCADE, slot TEXT NOT NULL, command_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(schedule_id,spider_id,slot));
CREATE TABLE IF NOT EXISTS spider_schedule_recurrence (schedule_id INTEGER PRIMARY KEY REFERENCES spider_schedules(id) ON DELETE CASCADE, end_time TEXT NOT NULL, interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 1 AND 1440));

CREATE TABLE IF NOT EXISTS telegram_source (id INTEGER PRIMARY KEY CHECK(id=1), chat_id TEXT NOT NULL, secret TEXT NOT NULL, token TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS telegram_source_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, message_id INTEGER NOT NULL, url TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', lease_token TEXT, lease_spider TEXT, lease_until TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, completed_at TEXT, UNIQUE(chat_id,message_id,url));
CREATE INDEX IF NOT EXISTS idx_telegram_source_queue_status ON telegram_source_queue(status,id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_source_pending_url ON telegram_source_queue(url) WHERE status IN ('pending','leased');

CREATE TABLE IF NOT EXISTS telegram_source_notices (queue_id INTEGER PRIMARY KEY, status TEXT NOT NULL, site_url TEXT NOT NULL DEFAULT '', error TEXT);

-- Fontes selecionadas por agenda: ausência de linhas mantém todas as fontes ativas.
CREATE TABLE IF NOT EXISTS spider_schedule_sources (schedule_id INTEGER NOT NULL REFERENCES spider_schedules(id) ON DELETE CASCADE, source TEXT NOT NULL REFERENCES sources(name) ON DELETE CASCADE, PRIMARY KEY(schedule_id,source));
INSERT OR IGNORE INTO sources(name,enabled) SELECT 'amazon_listagens',0 WHERE NOT EXISTS (SELECT 1 FROM deleted_sources WHERE name='amazon_listagens');

-- Nome opcional para identificar um endereço na interface.
CREATE TABLE IF NOT EXISTS source_url_names (source TEXT NOT NULL, url TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(source,url), FOREIGN KEY(source,url) REFERENCES source_urls(source,url) ON DELETE CASCADE);

-- Fonte "Extensão do Chrome": fila própria (discount_queue), independente do Telegram/envio manual — processada pelo
-- próprio Worker (offer-pipeline.ts, cron por minuto), sem precisar de uma Spider conectada.
CREATE TABLE IF NOT EXISTS extensions (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at TEXT NOT NULL, last_seen TEXT);
CREATE TABLE IF NOT EXISTS extension_keys (extension_id TEXT PRIMARY KEY REFERENCES extensions(id), encrypted_key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS discount_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, extension_id TEXT NOT NULL REFERENCES extensions(id), url TEXT NOT NULL, opengraph TEXT NOT NULL DEFAULT '{}', html_key TEXT, screenshot_key TEXT, image_key TEXT, page_title TEXT, affiliate_url TEXT, status TEXT NOT NULL DEFAULT 'pending', lease_token TEXT, lease_until TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, site_url TEXT, created_at TEXT NOT NULL, completed_at TEXT);
CREATE INDEX IF NOT EXISTS idx_discount_queue_status ON discount_queue(status,id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discount_queue_pending_url ON discount_queue(url) WHERE status IN ('pending','leased');
CREATE INDEX IF NOT EXISTS idx_discount_queue_extension ON discount_queue(extension_id, id DESC);

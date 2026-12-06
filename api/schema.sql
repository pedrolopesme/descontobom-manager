-- Configuração do DescontoBom Manager. Idempotente: pode rodar de novo sem apagar dados.

CREATE TABLE IF NOT EXISTS crawlers (
  name          TEXT PRIMARY KEY,
  enabled       INTEGER NOT NULL DEFAULT 1,
  urls          TEXT    NOT NULL DEFAULT '[]',   -- JSON: lista de URLs/APIs de listagem
  call_interval_ms INTEGER NOT NULL DEFAULT 1000,
  max_pages     INTEGER NOT NULL DEFAULT 10,
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('dedupe_days',          '7'),
  ('max_products_per_run', '200'),
  ('amazon_tag',           'descontobom06-20'),
  ('awin_publisher_id',    '1705131'),
  ('publish_enabled',      'true');

INSERT OR IGNORE INTO crawlers (name, enabled, urls, call_interval_ms, max_pages) VALUES
  ('promobit', 1, '["https://www.promobit.com.br/","https://www.promobit.com.br/promocoes/loja/amazon/","https://www.promobit.com.br/promocoes/loja/magazine-luiza/","https://www.promobit.com.br/promocoes/loja/kabum/","https://www.promobit.com.br/promocoes/loja/mercado-livre/","https://www.promobit.com.br/promocoes/loja/shopee/","https://www.promobit.com.br/promocoes/loja/aliexpress/"]', 1000, 1),
  ('pelando', 1, '["https://www.pelando.com.br/","https://www.pelando.com.br/recentes","https://www.pelando.com.br/mais-quentes"]', 1000, 1),
  ('pechinchou', 1, '["http://admin2.pechinchou.com.br/api/v2/produto/listar_produtos_por_opcao_cliente_v3/home/"]', 1000, 10),
  ('achadinhos', 1, '["https://achadinhosimperdiveis.com.br/api/site/products"]', 1000, 10),
  ('divulgadorinteligente', 1, '["https://api.divulgadorinteligente.com/api/products?sitename=amagadaspromos&start=1&limit=20","https://api.divulgadorinteligente.com/api/products?sitename=euquerosuperofertas&start=1&limit=20","https://api.divulgadorinteligente.com/api/products?sitename=promosdehojebr&start=1&limit=20"]', 1000, 1);

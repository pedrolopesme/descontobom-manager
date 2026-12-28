-- Páginas especiais (/especiais/<slug>) e seus componentes.
-- Aplicada pelo deploy do Manager (wrangler migrations). Banco: CATALOG_DB
-- (descontobom-catalogo-mongo-2025), lido pelo site e escrito pelo Manager.
-- Regras e campos: site/docs/SCHEMA.md, seção "Páginas especiais".

CREATE TABLE IF NOT EXISTS special_pages (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  slug             TEXT NOT NULL,                 -- endereço /especiais/<slug>
  status           TEXT NOT NULL DEFAULT 'draft', -- draft | published (validado no código)
  label            TEXT,                          -- etiqueta do topo ("Volta às aulas")
  title            TEXT NOT NULL DEFAULT '',      -- H1
  description      TEXT,                          -- parágrafo do topo
  notice           TEXT,                          -- aviso ("Página independente, sem vínculo...")
  hero_image_url   TEXT,                          -- /midia/especiais/<arquivo>
  hero_image_alt   TEXT,
  background_color TEXT,                          -- #RRGGBB, fundo da área da imagem do topo
  seo_title        TEXT,
  seo_description  TEXT,
  og_title         TEXT,
  og_description   TEXT,
  og_image         TEXT,                          -- /midia/especiais/<arquivo>, 1200x630
  preview_token    TEXT NOT NULL,                 -- prévia do rascunho: ?previa=<token>
  published_at     TEXT,                          -- ISO UTC; nulo enquanto nunca publicada
  created_at       TEXT NOT NULL,                 -- ISO UTC
  updated_at       TEXT NOT NULL                  -- ISO UTC
);

CREATE UNIQUE INDEX IF NOT EXISTS special_pages_slug ON special_pages(slug);
CREATE UNIQUE INDEX IF NOT EXISTS special_pages_preview_token ON special_pages(preview_token);
CREATE INDEX IF NOT EXISTS special_pages_status ON special_pages(status, updated_at);

-- Um componente por linha, na ordem de `position`. Hoje só existe o tipo 'shopping_list';
-- `type` não tem CHECK para que um tipo novo não exija migração.
CREATE TABLE IF NOT EXISTS special_components (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id    INTEGER NOT NULL REFERENCES special_pages(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  position   INTEGER NOT NULL,
  config     TEXT NOT NULL DEFAULT '{}',          -- JSON; formato por tipo em site/docs/SCHEMA.md
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Índice comum (não único): reordenar grava posições novas sem passo intermediário.
CREATE INDEX IF NOT EXISTS special_components_page ON special_components(page_id, position);

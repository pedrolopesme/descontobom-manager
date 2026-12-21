-- Vitrine das lojas no site: categoria da loja, destaque, frase, texto "sobre" e banner.
-- Tudo opcional: sem valor, o site usa o visual padrão (ícone atual e cor da loja).
-- Banner, logo e ícone enviados pelo Manager guardam o caminho público (/midia/lojas/<arquivo>), servido do R2 pelo Worker do site.
CREATE TABLE IF NOT EXISTS store_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE stores ADD COLUMN category_id INTEGER;
ALTER TABLE stores ADD COLUMN tagline TEXT;
ALTER TABLE stores ADD COLUMN about TEXT;
ALTER TABLE stores ADD COLUMN banner_url TEXT;
ALTER TABLE stores ADD COLUMN featured_rank INTEGER;
CREATE INDEX IF NOT EXISTS idx_stores_category ON stores(category_id);

-- Categorias iniciais (as mesmas do desenho da página /lojas).
INSERT OR IGNORE INTO store_categories(name,slug,position) VALUES
  ('Marketplaces','marketplaces',1),('Moda e Esporte','moda-e-esporte',2),('Eletrônicos','eletronicos',3),('Beleza','beleza',4);
UPDATE stores SET category_id=(SELECT id FROM store_categories WHERE slug='marketplaces')
  WHERE category_id IS NULL AND name IN ('Amazon','MercadoLivre','Mercado Livre','Shopee','AliExpress','Magazine Luiza','Casas Bahia');
UPDATE stores SET category_id=(SELECT id FROM store_categories WHERE slug='moda-e-esporte')
  WHERE category_id IS NULL AND name IN ('CEA','C&A','Renner','Netshoes','Nike','Puma','Centauro');
UPDATE stores SET category_id=(SELECT id FROM store_categories WHERE slug='eletronicos')
  WHERE category_id IS NULL AND name IN ('Kabum','KaBuM!','LG');
UPDATE stores SET category_id=(SELECT id FROM store_categories WHERE slug='beleza')
  WHERE category_id IS NULL AND name IN ('Natura');

-- Lojas em destaque iniciais (ordem do desenho).
UPDATE stores SET featured_rank=1 WHERE name='Amazon' AND featured_rank IS NULL;
UPDATE stores SET featured_rank=2 WHERE name IN ('MercadoLivre','Mercado Livre') AND featured_rank IS NULL;
UPDATE stores SET featured_rank=3 WHERE name='Shopee' AND featured_rank IS NULL;

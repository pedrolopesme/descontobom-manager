-- Migração única para bancos do Manager anteriores ao tipo de fonte.
ALTER TABLE sources ADD COLUMN type TEXT NOT NULL DEFAULT 'descontos' CHECK(type IN ('descontos','cupons'));
INSERT OR IGNORE INTO sources(name,enabled,type) VALUES('cuponomia',0,'cupons');
INSERT OR IGNORE INTO source_urls(source,url,enabled) VALUES('cuponomia','https://www.cuponomia.com.br/desconto/mercado-livre',1);

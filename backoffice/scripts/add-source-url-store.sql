-- Migração única: loja configurada individualmente por endereço de fonte.
ALTER TABLE source_urls ADD COLUMN store_domain TEXT REFERENCES stores(domain);
UPDATE source_urls SET store_domain='mercadolivre.com' WHERE source='cuponomia' AND url='https://www.cuponomia.com.br/desconto/mercado-livre' AND store_domain IS NULL;

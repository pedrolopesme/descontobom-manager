-- Home das páginas especiais (/especiais no site): seção, bloco "Em alta agora" e dados do card.
-- Aplicada pelo deploy do Manager (wrangler migrations). Banco: CATALOG_DB
-- (descontobom-catalogo-mongo-2025), lido pelo site e escrito pelo Manager.
-- Uma instrução por coluna: o SQLite do D1 não aceita várias colunas no mesmo ALTER TABLE.

ALTER TABLE special_pages ADD COLUMN list_section TEXT;     -- school | date | theme; vazio ou desconhecido = theme
ALTER TABLE special_pages ADD COLUMN list_rank INTEGER;     -- 1, 2 ou 3 em "Em alta agora" (1 é o destaque); NULL = fora
ALTER TABLE special_pages ADD COLUMN card_title TEXT;       -- nome curto do card, até 40 ("Colégio Santo Agostinho"); vazio usa title
ALTER TABLE special_pages ADD COLUMN card_note TEXT;        -- linha de apoio do card, até 40 ("1º ao 6º ano", "9 de maio")
ALTER TABLE special_pages ADD COLUMN card_image_url TEXT;   -- /midia/especiais/<arquivo>, 480x480
-- As páginas que já existem entram na home: o DEFAULT vale para as linhas atuais.
ALTER TABLE special_pages ADD COLUMN listed INTEGER NOT NULL DEFAULT 1; -- 0 tira da home (a página segue no ar e no sitemap)

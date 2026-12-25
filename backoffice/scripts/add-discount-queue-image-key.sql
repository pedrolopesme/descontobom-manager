-- Migração única para bancos do Manager anteriores ao campo image_key (imagem do produto buscada pela própria
-- extensão do Chrome, para CDNs que bloqueiam fetch de servidor; ver extension-source.ts/background.js).
ALTER TABLE discount_queue ADD COLUMN image_key TEXT;

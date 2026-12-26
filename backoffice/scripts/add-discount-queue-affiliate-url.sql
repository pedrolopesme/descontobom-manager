-- Migração única para bancos do Manager anteriores ao campo affiliate_url (link de afiliado do Mercado Livre já
-- montado pela extensão, clicando no componente "Compartilhar" da barra de afiliados — não dá pra montar por
-- código/API; ver extension-source.ts/popup.js::extractMercadoLivreAffiliateLink).
ALTER TABLE discount_queue ADD COLUMN affiliate_url TEXT;

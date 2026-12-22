-- Índice de busca por texto (FTS5) sobre o nome dos produtos, no mesmo banco do catálogo.
-- Troca o `LOWER(p.name) LIKE '%termo%'` (varredura da tabela inteira) por `MATCH`, que usa o índice.
-- `unicode61 remove_diacritics 2`: ignora maiúsculas e acentos (tênis = TENIS = Tênis).
-- O rowid do índice é o rowid de `products`; as triggers mantêm os dois iguais. Não rode VACUUM em `products`:
-- ele pode renumerar os rowids e dessincronizar o índice (se acontecer, reconstrua: ver docs/SCHEMA.md do site).
CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(name, tokenize = 'unicode61 remove_diacritics 2');

INSERT INTO products_fts(rowid, name) SELECT rowid, name FROM products WHERE name IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS products_fts_ai AFTER INSERT ON products BEGIN
  INSERT INTO products_fts(rowid, name) VALUES (new.rowid, COALESCE(new.name, ''));
END;

CREATE TRIGGER IF NOT EXISTS products_fts_ad AFTER DELETE ON products BEGIN
  DELETE FROM products_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS products_fts_au AFTER UPDATE OF name ON products BEGIN
  DELETE FROM products_fts WHERE rowid = old.rowid;
  INSERT INTO products_fts(rowid, name) VALUES (new.rowid, COALESCE(new.name, ''));
END;

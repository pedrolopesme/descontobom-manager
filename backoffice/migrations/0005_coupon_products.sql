-- A ausência de produtos não significa que o cupom seja geral: o tipo é explícito.
ALTER TABLE coupons ADD COLUMN eligibility_type TEXT NOT NULL DEFAULT 'general'
  CHECK (eligibility_type IN ('general', 'specific'));

CREATE TABLE IF NOT EXISTS coupon_products (
  coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL DEFAULT '',
  discovered_at TEXT NOT NULL,
  PRIMARY KEY (coupon_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_coupon_products_product ON coupon_products(product_id, coupon_id);
